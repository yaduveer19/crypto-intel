"""Microstructure Orderflow Summary — L2 imbalance bands, spread, VPIN proxy,
time-aligned CVD divergence, absorption score, and top bid/ask liquidity walls.

Every numeric output is validated with math.isfinite() so JSON responses never
emit NaN or Infinity.
"""
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, List, Optional, Tuple

from app.intel.fetcher import cached
from app.metrics.cvd import compute_cvd, cvd_divergence_signal


def _safe_num(val, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def _parse_book_side(levels: list) -> List[Tuple[float, float]]:
    out: List[Tuple[float, float]] = []
    for row in levels or []:
        if isinstance(row, dict):
            px = _safe_num(row.get("price") or row.get("px"), 0.0)
            qty = _safe_num(row.get("qty") or row.get("amount") or row.get("size"), 0.0)
        elif isinstance(row, (list, tuple)) and len(row) >= 2:
            px = _safe_num(row[0], 0.0)
            qty = _safe_num(row[1], 0.0)
        else:
            continue
        if px > 0 and qty > 0 and math.isfinite(px) and math.isfinite(qty):
            out.append((px, qty))
    return out


def _band_imbalance(
    bids: List[Tuple[float, float]],
    asks: List[Tuple[float, float]],
    mid: float,
    pct: float,
) -> float:
    if mid <= 0:
        return 0.0
    lo = mid * (1.0 - pct)
    hi = mid * (1.0 + pct)
    bid_usd = sum(px * qty for px, qty in bids if px >= lo)
    ask_usd = sum(px * qty for px, qty in asks if px <= hi)
    denom = bid_usd + ask_usd
    if denom <= 1e-12:
        return 0.0
    imb = (bid_usd - ask_usd) / denom
    return round(max(-1.0, min(1.0, _safe_num(imb, 0.0))), 4)


def _compute_vpin_proxy(trades: List[dict], num_buckets: int = 10) -> float:
    """Volume-synchronized Probability of Informed Trading (VPIN) proxy in [0, 1].
    Splits total trade volume into equal-volume buckets and averages |V_buy - V_sell| / V_bucket."""
    if not trades:
        return 0.0
    parsed = []
    total_vol = 0.0
    for t in trades:
        qty = _safe_num(t.get("amount") if t.get("amount") is not None else t.get("qty"), 0.0)
        if qty <= 0:
            continue
        side = str(t.get("side", "BUY")).upper()
        parsed.append((qty, side == "BUY"))
        total_vol += qty
    if not parsed or total_vol <= 1e-12:
        return 0.0

    bucket_size = total_vol / max(1, min(num_buckets, len(parsed)))
    cur_buy = 0.0
    cur_sell = 0.0
    cur_vol = 0.0
    imbalances: List[float] = []
    for qty, is_buy in parsed:
        remaining = qty
        while remaining > 1e-12:
            take = min(remaining, bucket_size - cur_vol)
            if is_buy:
                cur_buy += take
            else:
                cur_sell += take
            cur_vol += take
            remaining -= take
            if cur_vol >= bucket_size - 1e-9:
                imbalances.append(abs(cur_buy - cur_sell) / max(cur_vol, 1e-12))
                cur_buy = cur_sell = cur_vol = 0.0
    if cur_vol > bucket_size * 0.25:
        imbalances.append(abs(cur_buy - cur_sell) / max(cur_vol, 1e-12))
    if not imbalances:
        return 0.0
    vpin = sum(imbalances) / len(imbalances)
    return round(max(0.0, min(1.0, _safe_num(vpin, 0.0))), 4)


def _compute_absorption_score(
    klines: List[dict],
    trades: List[dict],
    bid_depth_usd: float,
    ask_depth_usd: float,
) -> float:
    """0..100 score indicating passive limit-order absorption (high volume / low price displacement)."""
    if not trades and not klines:
        return 0.0
    total_trade_usd = 0.0
    prices = []
    for t in trades or []:
        px = _safe_num(t.get("price"), 0.0)
        qty = _safe_num(t.get("amount") if t.get("amount") is not None else t.get("qty"), 0.0)
        if px > 0 and qty > 0:
            total_trade_usd += px * qty
            prices.append(px)
    if len(prices) >= 2:
        p_lo, p_hi = min(prices), max(prices)
        p_mid = (p_lo + p_hi) * 0.5
        range_pct = (p_hi - p_lo) / max(p_mid, 1e-9)
    elif klines and len(klines) >= 5:
        window = klines[-5:]
        p_lo = min(_safe_num(k.get("low"), 0.0) for k in window)
        p_hi = max(_safe_num(k.get("high"), 0.0) for k in window)
        p_mid = (p_lo + p_hi) * 0.5
        range_pct = (p_hi - p_lo) / max(p_mid, 1e-9) if p_mid > 0 else 0.0
    else:
        return 0.0

    book_usd = max(bid_depth_usd + ask_depth_usd, 1.0)
    turnover_ratio = total_trade_usd / book_usd
    # High turnover relative to book depth combined with compressed price range -> strong absorption
    compression = 1.0 / (1.0 + range_pct * 250.0)
    raw = (min(turnover_ratio, 3.0) / 3.0) * 60.0 + compression * 40.0
    return round(max(0.0, min(100.0, _safe_num(raw, 0.0))), 1)


def _wall_dict(level: Optional[Tuple[float, float]], decimals: int) -> Optional[dict]:
    if not level:
        return None
    px, qty = level
    usd = px * qty
    if not (math.isfinite(px) and math.isfinite(qty) and math.isfinite(usd)):
        return None
    return {
        "price": round(px, decimals),
        "qty": round(qty, 4),
        "notional_usd": round(usd, 0),
    }


def compute_orderflow_summary(
    symbol: str,
    orderbook: Optional[dict],
    trades: Optional[List[dict]] = None,
    klines: Optional[List[dict]] = None,
    source: str = "live",
) -> dict:
    """Pure computation helper (unit-testable offline) producing an orderflow summary."""
    sym = (symbol or "BTCUSDT").upper()
    ts = int(time.time() * 1000)
    bids = _parse_book_side((orderbook or {}).get("bids"))
    asks = _parse_book_side((orderbook or {}).get("asks"))
    bids.sort(key=lambda x: x[0], reverse=True)
    asks.sort(key=lambda x: x[0])

    best_bid = bids[0][0] if bids else 0.0
    best_ask = asks[0][0] if asks else 0.0
    if best_bid > 0 and best_ask > 0:
        mid = (best_bid + best_ask) * 0.5
        spread_bps = ((best_ask - best_bid) / mid) * 10000.0 if mid > 0 else 0.0
    elif best_bid > 0:
        mid = best_bid
        spread_bps = 0.0
    elif best_ask > 0:
        mid = best_ask
        spread_bps = 0.0
    else:
        mid = _safe_num(klines[-1].get("close"), 0.0) if klines else 0.0
        spread_bps = 0.0

    decimals = 4 if (mid > 0 and mid < 10) else 2
    bid_depth_usd = sum(px * qty for px, qty in bids)
    ask_depth_usd = sum(px * qty for px, qty in asks)

    l2_imbalance = {
        "band_0_1pct": _band_imbalance(bids, asks, mid, 0.001),
        "band_0_5pct": _band_imbalance(bids, asks, mid, 0.005),
        "band_1_0pct": _band_imbalance(bids, asks, mid, 0.01),
    }

    trades_list = trades or []
    klines_list = klines or []
    vpin_proxy = _compute_vpin_proxy(trades_list)

    cvd_series = compute_cvd(trades_list) if trades_list else []
    cvd_sig = cvd_divergence_signal(klines_list, cvd_series) if (klines_list and cvd_series) else {"divergence": "none"}
    cvd_div = cvd_sig.get("divergence", "none")
    if cvd_div not in ("bullish", "bearish", "none"):
        cvd_div = "none"

    absorption_score = _compute_absorption_score(klines_list, trades_list, bid_depth_usd, ask_depth_usd)
    top_bid_level = max(bids, key=lambda x: x[0] * x[1]) if bids else None
    top_ask_level = max(asks, key=lambda x: x[0] * x[1]) if asks else None

    eff_source = "live" if source == "live" else "simulated"
    return {
        "symbol": sym,
        "ts": ts,
        "spread_bps": round(max(0.0, _safe_num(spread_bps, 0.0)), 2),
        "mid_price": round(_safe_num(mid, 0.0), decimals),
        "l2_imbalance": l2_imbalance,
        "bid_depth_usd": round(_safe_num(bid_depth_usd, 0.0), 0),
        "ask_depth_usd": round(_safe_num(ask_depth_usd, 0.0), 0),
        "vpin_proxy": round(max(0.0, min(1.0, _safe_num(vpin_proxy, 0.0))), 4),
        "cvd_divergence": cvd_div,
        "absorption_score": round(max(0.0, min(100.0, _safe_num(absorption_score, 0.0))), 1),
        "top_bid_wall": _wall_dict(top_bid_level, decimals),
        "top_ask_wall": _wall_dict(top_ask_level, decimals),
        "source": eff_source,
    }


def _fetch_direct_binance_orderflow(sym: str) -> Tuple[Optional[dict], List[dict], List[dict]]:
    """Fast direct REST fallback (used only if aggregator times out or returns empty)."""
    from app.intel.fetcher import get_json

    ob = None
    trades: List[dict] = []
    klines: List[dict] = []
    ex = ThreadPoolExecutor(max_workers=3)
    try:
        futs = {
            ex.submit(get_json, "https://api.binance.com/api/v3/depth", {"symbol": sym, "limit": 50}, 2.5): "ob",
            ex.submit(get_json, "https://api.binance.com/api/v3/trades", {"symbol": sym, "limit": 200}, 2.5): "trades",
            ex.submit(get_json, "https://api.binance.com/api/v3/klines", {"symbol": sym, "interval": "1h", "limit": 50}, 2.5): "klines",
        }
        try:
            for fut in as_completed(futs, timeout=2.8):
                key = futs[fut]
                try:
                    res = fut.result()
                except Exception:
                    continue
                if key == "ob" and isinstance(res, dict) and (res.get("bids") or res.get("asks")):
                    ob = res
                elif key == "trades" and isinstance(res, list):
                    trades = [
                        {
                            "time": float(t["time"]) / 1000.0 if t.get("time") else 0.0,
                            "price": float(t["price"]),
                            "amount": float(t["qty"]),
                            "side": "SELL" if t.get("isBuyerMaker") else "BUY",
                        }
                        for t in res
                        if isinstance(t, dict) and t.get("price") and t.get("qty")
                    ]
                elif key == "klines" and isinstance(res, list):
                    klines = [
                        {
                            "time": float(k[0]) / 1000.0,
                            "open": float(k[1]),
                            "high": float(k[2]),
                            "low": float(k[3]),
                            "close": float(k[4]),
                            "volume": float(k[5]),
                        }
                        for k in res
                        if isinstance(k, list) and len(k) >= 6
                    ]
        except TimeoutError:
            pass
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    return ob, trades, klines


def get_orderflow_summary(symbol: str = "BTCUSDT") -> dict:
    """Fetch live/aggregated orderbook, trades & klines and return microstructure summary (15s cache)."""
    sym = (symbol or "BTCUSDT").upper()
    if "USDT" not in sym and not sym.endswith("USD"):
        sym = f"{sym}USDT"

    def build():
        orderbook = None
        trades: List[dict] = []
        klines: List[dict] = []
        source = "simulated"
        try:
            from app.exchange.aggregator import aggregator
            mode = str(aggregator.get_mode() or "").lower()
            source = "live" if "live" in mode else "simulated"
            ex = ThreadPoolExecutor(max_workers=3)
            try:
                futs = {
                    ex.submit(aggregator.get_orderbook, sym, None, 50): "ob",
                    ex.submit(aggregator.get_recent_trades, sym, None, 250): "trades",
                    ex.submit(aggregator.get_klines, sym, None, "1h", 50): "klines",
                }
                try:
                    for fut in as_completed(futs, timeout=2.5):
                        key = futs[fut]
                        try:
                            res = fut.result()
                        except Exception:
                            continue
                        if key == "ob" and isinstance(res, dict) and (res.get("bids") or res.get("asks")):
                            orderbook = res
                        elif key == "trades" and isinstance(res, list) and res:
                            trades = res
                        elif key == "klines" and isinstance(res, list) and res:
                            klines = res
                except TimeoutError:
                    pass
            finally:
                ex.shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass

        # If aggregator missed any leg (e.g. cold Binance futures stall), race fast spot REST directly.
        if not orderbook or not trades or not klines:
            d_ob, d_trades, d_klines = _fetch_direct_binance_orderflow(sym)
            if not orderbook and d_ob:
                orderbook = d_ob
            if not trades and d_trades:
                trades = d_trades
            if not klines and d_klines:
                klines = d_klines
            if orderbook or trades or klines:
                source = "live"
            else:
                source = "simulated"
        return compute_orderflow_summary(sym, orderbook, trades=trades, klines=klines, source=source)

    return cached(
        f"orderflow:{sym}",
        15,
        build,
        default=compute_orderflow_summary(sym, None, trades=[], klines=[], source="simulated"),
    )
