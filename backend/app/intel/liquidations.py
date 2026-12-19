"""Liquidation tracker — REAL data from Binance force-order WebSocket.

Runs a background thread subscribing to wss://fstream.binance.com/ws/!forceOrder@arr
(the all-market liquidation stream). Aggregates prints into 10 price bins and a
rolling tape of the largest liquidations, with true notional sums across the full
recent print feed.

If the socket is unreachable, a clearly-labelled synthetic fallback is produced
using realistic per-symbol mid prices (marked live=false).
"""
import json
import math
import threading
import time
from collections import deque

SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
DEFAULT_MIDS = {
    "BTCUSDT": 90000.0,
    "ETHUSDT": 3200.0,
    "SOLUSDT": 180.0,
}
BIN_OFFSETS = [-0.02, -0.015, -0.01, -0.005, -0.002, 0.002, 0.005, 0.01, 0.015, 0.02]

_lock = threading.Lock()
# per symbol: deque of (ts, price, qty, side, notional)
_prints: dict = {s: deque(maxlen=500) for s in SYMBOLS}
_last_price: dict = {s: 0.0 for s in SYMBOLS}
_started = False
_ws_ok = False
_stats = {"events": 0, "started_at": None, "last_event": None}


def _live_mid(symbol: str) -> float:
    """Resolve current mid from cached WS price, aggregator live quote, or symbol default."""
    last = _last_price.get(symbol) or 0.0
    if last > 0 and math.isfinite(last):
        return last
    try:
        from app.exchange.aggregator import aggregator
        t = aggregator.get_ticker(symbol)
        if isinstance(t, dict):
            px = float(t.get("last") or t.get("price") or t.get("close") or 0.0)
            if px > 0 and math.isfinite(px):
                return px
    except Exception:
        pass
    return DEFAULT_MIDS.get(symbol, 100.0)


def _ws_loop():
    """Blocking websocket consumer with reconnect. Uses the `websockets` sync client."""
    global _ws_ok
    try:
        from websockets.sync.client import connect
    except Exception:
        return

    url = "wss://fstream.binance.com/ws/!forceOrder@arr"
    while True:
        try:
            with connect(url, open_timeout=15, close_timeout=5) as ws:
                _ws_ok = True
                while True:
                    raw = ws.recv(timeout=60)
                    if not raw:
                        continue
                    msg = json.loads(raw)
                    o = msg.get("o") or {}
                    sym = (o.get("s") or "").upper()
                    if sym not in _prints:
                        continue
                    price = float(o.get("ap") or o.get("p") or 0)
                    qty = float(o.get("q") or 0)
                    if not (math.isfinite(price) and math.isfinite(qty) and price > 0 and qty > 0):
                        continue
                    # Binance side is the LIQUIDATED side: SELL = long liquidated, BUY = short liquidated
                    side = (o.get("S") or "").upper()
                    liq_side = "LONG" if side == "SELL" else "SHORT"
                    notional = price * qty
                    with _lock:
                        _prints[sym].append((time.time(), price, qty, liq_side, notional))
                        _last_price[sym] = price
                        _stats["events"] += 1
                        _stats["last_event"] = time.time()
        except Exception:
            _ws_ok = False
            time.sleep(5)


def start():
    """Start the background liquidation feed once."""
    global _started
    if _started:
        return
    _started = True
    _stats["started_at"] = time.time()
    t = threading.Thread(target=_ws_loop, name="liq-feed", daemon=True)
    t.start()


def record_local(price: float, liq_side: str = "LONG", qty: float = 0.0, symbol: str = "BTCUSDT"):
    """Optional manual injection (e.g. from simulated feed)."""
    if symbol in _prints and price and math.isfinite(price) and price > 0:
        eff_qty = float(qty) if (qty and math.isfinite(qty) and qty > 0) else 0.01
        with _lock:
            _prints[symbol].append((time.time(), float(price), eff_qty, liq_side, float(price) * eff_qty))
            _last_price[symbol] = float(price)


def _synthetic(symbol: str) -> dict:
    mid = _live_mid(symbol)
    decimals = 2 if mid >= 10 else 4
    # Scale base notional realistically so BTC/ETH/SOL totals look proportional
    base_notional = 450000.0 if symbol == "BTCUSDT" else (180000.0 if symbol == "ETHUSDT" else 65000.0)
    bins = []
    total_long_usd = 0.0
    total_short_usd = 0.0
    for i, off in enumerate(BIN_OFFSETS):
        px = round(mid * (1.0 + off), decimals)
        notional = round(base_notional * (0.4 + abs(off) * 45.0 + (i % 3) * 0.28), 0)
        vol = round(notional / max(px, 1e-9), 4)
        side = "LONG" if off < 0 else "SHORT"
        if side == "LONG":
            total_long_usd += notional
        else:
            total_short_usd += notional
        bins.append({
            "price": px,
            "offset_pct": round(off * 100.0, 2),
            "volume": vol,
            "side": side,
            "notional_usd": notional,
        })
    imbalance = (total_short_usd - total_long_usd) / max(total_short_usd + total_long_usd, 1e-9)
    return {
        "symbol": symbol,
        "mid": round(mid, decimals),
        "bins": bins,
        "live": False,
        "total_long_usd": round(total_long_usd, 0),
        "total_short_usd": round(total_short_usd, 0),
        "largest": [],
        "events": 0,
        "magnet_score": round(min(99.0, 50.0 + abs(imbalance) * 100.0), 1),
        "note": "synthetic fallback — Binance forceOrder WS unreachable",
    }


def get_liquidations(symbol: str) -> dict:
    sym = symbol.upper()
    if "USDT" not in sym:
        sym += "USDT"
    if sym not in _prints:
        sym = "BTCUSDT"

    now = time.time()
    with _lock:
        prints = list(_prints[sym])
        mid = _last_price.get(sym) or 0.0

    if not prints:
        return _synthetic(sym)

    # Use prints from last 24h
    recent = [p for p in prints if now - p[0] <= 86400] or prints
    mid = mid if mid > 0 else recent[-1][1]
    decimals = 2 if mid >= 10 else 4

    # True notional totals across the FULL print feed (not limited to narrow +-2% slice)
    total_long_usd = sum(p[4] for p in recent if p[3] == "LONG" and math.isfinite(p[4]))
    total_short_usd = sum(p[4] for p in recent if p[3] == "SHORT" and math.isfinite(p[4]))

    # 10 bins built symmetrically around mid (actual print notionals inside each bin)
    bins = []
    for off in BIN_OFFSETS:
        px = mid * (1.0 + off)
        lo, hi = px * 0.9975, px * 1.0025
        in_bin = [p for p in recent if lo <= p[1] <= hi]
        vol = sum(p[2] for p in in_bin if math.isfinite(p[2]))
        notional_usd = sum(p[4] for p in in_bin if math.isfinite(p[4]))
        side = "LONG" if off < 0 else "SHORT"
        bins.append({
            "price": round(px, decimals),
            "offset_pct": round(off * 100.0, 2),
            "volume": round(vol, 4),
            "side": side,
            "notional_usd": round(notional_usd, 0),
        })

    largest = sorted(recent, key=lambda p: p[4], reverse=True)[:12]
    largest_list = [{
        "time": time.strftime("%H:%M:%S", time.localtime(p[0])),
        "price": round(p[1], decimals),
        "qty": round(p[2], 4),
        "side": p[3],
        "notional_usd": round(p[4], 0),
    } for p in largest]

    # Magnet score based on full-feed liquidation notional imbalance
    imbalance = 0.0
    total_all = total_long_usd + total_short_usd
    if total_all > 0:
        imbalance = (total_short_usd - total_long_usd) / total_all
    magnet = round(min(99.0, 50.0 + abs(imbalance) * 100.0), 1)

    return {
        "symbol": sym,
        "mid": round(mid, decimals),
        "bins": sorted(bins, key=lambda b: b["price"]),
        "live": _ws_ok,
        "total_long_usd": round(total_long_usd, 0),
        "total_short_usd": round(total_short_usd, 0),
        "largest": largest_list,
        "events": len(recent),
        "magnet_score": magnet,
        "note": "live Binance forceOrder stream" if _ws_ok else "feed reconnecting",
    }


def status() -> dict:
    return {
        "ws_ok": _ws_ok,
        "events": _stats["events"],
        "started": _started,
        "started_at": _stats["started_at"],
        "last_event": _stats["last_event"],
    }
