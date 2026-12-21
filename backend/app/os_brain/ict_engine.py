"""Pure Python / NumPy ICT + Market Structure + Volume Profile + TPO Engine (0 LLM Tokens).

Computes:
- Swing Highs / Lows (fractal pivot confirmation)
- Break of Structure (BOS) & Change of Character (CHoCH)
- Fair Value Gaps (FVGs) with top/bottom/mid/fill status
- Order Blocks (last opposing candle before displacement)
- Liquidity Sweeps & Equal Highs / Equal Lows (EQH/EQL)
- UTC Killzone classification (Asia / London / NY_AM / NY_PM / off_peak)
- Volume Profile (POC, VAH, VAL, top bins)
- TPO Summary (Opening Range, Initial Balance high/low, skew)
- Overall structure_bias ("BULLISH" | "BEARISH" | "NEUTRAL")
- Honest label: data_label = "OHLCV+VP+TPO+ICT"

All numeric outputs are strictly finite JSON-safe floats.
"""
from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

try:
    import httpx
except ImportError:  # pragma: no cover
    httpx = None

_CACHE_TTL_SEC = 20.0
_cache_lock = threading.Lock()
_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}

_BYBIT_TF_MAP = {
    "1m": "1",
    "3m": "3",
    "5m": "5",
    "15m": "15",
    "30m": "30",
    "1h": "60",
    "2h": "120",
    "4h": "240",
    "1d": "D",
}


def _sf(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
    try:
        f = float(val)
        if not math.isfinite(f):
            return default
        return round(f, ndigits) if ndigits is not None else f
    except (TypeError, ValueError):
        return default


def _price_decimals(price: float) -> int:
    if price >= 1000:
        return 2
    if price >= 10:
        return 3
    if price >= 1:
        return 4
    return 5


def _detect_killzone(ts_sec: Optional[int] = None) -> Dict[str, Any]:
    dt = datetime.fromtimestamp(ts_sec, tz=timezone.utc) if ts_sec else datetime.now(timezone.utc)
    hr = dt.hour
    if 0 <= hr < 5:
        return {"name": "Asia", "active": True, "utc_hour": hr, "window_utc": "00:00-05:00"}
    if 7 <= hr < 10:
        return {"name": "London", "active": True, "utc_hour": hr, "window_utc": "07:00-10:00"}
    if 12 <= hr < 15:
        return {"name": "NY_AM", "active": True, "utc_hour": hr, "window_utc": "12:00-15:00"}
    if 18 <= hr < 20:
        return {"name": "NY_PM", "active": True, "utc_hour": hr, "window_utc": "18:00-20:00"}
    return {"name": "off_peak", "active": False, "utc_hour": hr, "window_utc": "off_peak"}


def _normalize_candles(candles: List[dict]) -> List[dict]:
    out: List[dict] = []
    for c in candles or []:
        if not isinstance(c, dict):
            continue
        o = _sf(c.get("open"), -1.0)
        h = _sf(c.get("high"), -1.0)
        l = _sf(c.get("low"), -1.0)
        cl = _sf(c.get("close"), -1.0)
        v = max(0.0, _sf(c.get("volume"), 0.0))
        t_raw = _sf(c.get("time"), 0.0)
        t = int(t_raw / 1000) if t_raw > 1e12 else int(t_raw)
        if o <= 0 or h <= 0 or l <= 0 or cl <= 0:
            continue
        if h < l:
            h, l = l, h
        out.append({"time": t, "open": o, "high": h, "low": l, "close": cl, "volume": v})
    return out


def _find_swings(highs: np.ndarray, lows: np.ndarray, times: List[int], left: int = 2, right: int = 2):
    n = len(highs)
    swing_highs: List[Dict[str, Any]] = []
    swing_lows: List[Dict[str, Any]] = []
    if n < left + right + 1:
        return swing_highs, swing_lows
    for i in range(left, n - right):
        win_h = highs[i - left: i + right + 1]
        win_l = lows[i - left: i + right + 1]
        if highs[i] >= np.max(win_h) and highs[i] > highs[i - 1]:
            swing_highs.append({"index": i, "time": times[i], "price": float(highs[i])})
        if lows[i] <= np.min(win_l) and lows[i] < lows[i - 1]:
            swing_lows.append({"index": i, "time": times[i], "price": float(lows[i])})
    return swing_highs, swing_lows


def _compute_bos_choch(
    closes: np.ndarray,
    swing_highs: List[Dict[str, Any]],
    swing_lows: List[Dict[str, Any]],
    dec: int,
) -> Tuple[Dict[str, Any], Dict[str, Any], str]:
    none_obj = {"direction": "none", "level": 0.0, "index": -1}
    if len(closes) < 5 or (not swing_highs and not swing_lows):
        return dict(none_obj), dict(none_obj), "NEUTRAL"

    trend = "NEUTRAL"
    last_bos = dict(none_obj)
    last_choch = dict(none_obj)
    sh_idx = 0
    sl_idx = 0
    active_sh: Optional[Dict[str, Any]] = None
    active_sl: Optional[Dict[str, Any]] = None
    broken_sh_idx = -1
    broken_sl_idx = -1

    for i in range(len(closes)):
        while sh_idx < len(swing_highs) and swing_highs[sh_idx]["index"] < i:
            active_sh = swing_highs[sh_idx]
            sh_idx += 1
        while sl_idx < len(swing_lows) and swing_lows[sl_idx]["index"] < i:
            active_sl = swing_lows[sl_idx]
            sl_idx += 1

        c = float(closes[i])
        if active_sh and active_sh["index"] != broken_sh_idx and c > active_sh["price"]:
            lvl = round(_sf(active_sh["price"], 0.0), dec)
            if trend == "BEARISH":
                last_choch = {"direction": "bullish", "level": lvl, "index": i}
            else:
                last_bos = {"direction": "bullish", "level": lvl, "index": i}
            trend = "BULLISH"
            broken_sh_idx = active_sh["index"]
        elif active_sl and active_sl["index"] != broken_sl_idx and c < active_sl["price"]:
            lvl = round(_sf(active_sl["price"], 0.0), dec)
            if trend == "BULLISH":
                last_choch = {"direction": "bearish", "level": lvl, "index": i}
            else:
                last_bos = {"direction": "bearish", "level": lvl, "index": i}
            trend = "BEARISH"
            broken_sl_idx = active_sl["index"]

    return last_bos, last_choch, trend


def _compute_fvgs(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, times: List[int], dec: int, max_items: int = 8
) -> List[Dict[str, Any]]:
    n = len(closes)
    fvgs: List[Dict[str, Any]] = []
    if n < 3:
        return fvgs
    for i in range(2, n):
        # Bullish FVG: candle i-2 high < candle i low
        if lows[i] > highs[i - 2]:
            bottom = float(highs[i - 2])
            top = float(lows[i])
            size = top - bottom
            if size <= 1e-12:
                continue
            filled = False
            fill_pct = 0.0
            if i + 1 < n:
                min_after = float(np.min(lows[i + 1:]))
                if min_after <= bottom:
                    filled = True
                    fill_pct = 100.0
                elif min_after < top:
                    fill_pct = round(((top - min_after) / size) * 100.0, 1)
            fvgs.append({
                "type": "bullish",
                "top": round(_sf(top, 0.0), dec),
                "bottom": round(_sf(bottom, 0.0), dec),
                "mid": round(_sf((top + bottom) * 0.5, 0.0), dec),
                "index": i - 1,
                "time": times[i - 1],
                "filled": filled,
                "fill_pct": _sf(fill_pct, 0.0, 1),
            })
        # Bearish FVG: candle i-2 low > candle i high
        elif highs[i] < lows[i - 2]:
            top = float(lows[i - 2])
            bottom = float(highs[i])
            size = top - bottom
            if size <= 1e-12:
                continue
            filled = False
            fill_pct = 0.0
            if i + 1 < n:
                max_after = float(np.max(highs[i + 1:]))
                if max_after >= top:
                    filled = True
                    fill_pct = 100.0
                elif max_after > bottom:
                    fill_pct = round(((max_after - bottom) / size) * 100.0, 1)
            fvgs.append({
                "type": "bearish",
                "top": round(_sf(top, 0.0), dec),
                "bottom": round(_sf(bottom, 0.0), dec),
                "mid": round(_sf((top + bottom) * 0.5, 0.0), dec),
                "index": i - 1,
                "time": times[i - 1],
                "filled": filled,
                "fill_pct": _sf(fill_pct, 0.0, 1),
            })
    return fvgs[-max_items:]


def _compute_order_blocks(
    opens: np.ndarray,
    highs: np.ndarray,
    lows: np.ndarray,
    closes: np.ndarray,
    times: List[int],
    dec: int,
    max_items: int = 6,
) -> List[Dict[str, Any]]:
    n = len(closes)
    obs: List[Dict[str, Any]] = []
    if n < 6:
        return obs

    trs = np.maximum(
        highs[1:] - lows[1:],
        np.maximum(np.abs(highs[1:] - closes[:-1]), np.abs(lows[1:] - closes[:-1])),
    )
    avg_tr = float(np.mean(trs[-20:])) if len(trs) else 0.0
    if avg_tr <= 1e-12:
        return obs

    for i in range(1, n - 2):
        body_move = float(closes[i + 1] - opens[i + 1])
        disp_pct = _sf((abs(body_move) / max(float(opens[i + 1]), 1e-12)) * 100.0, 0.0, 3)
        # Bullish OB: bearish candle followed by strong bullish displacement
        if closes[i] < opens[i] and body_move > avg_tr * 1.35:
            ob_hi = float(highs[i])
            ob_lo = float(lows[i])
            mitigated = bool(np.min(lows[i + 2:]) <= ob_lo) if i + 2 < n else False
            obs.append({
                "type": "bullish",
                "high": round(_sf(ob_hi, 0.0), dec),
                "low": round(_sf(ob_lo, 0.0), dec),
                "mid": round(_sf((ob_hi + ob_lo) * 0.5, 0.0), dec),
                "index": i,
                "time": times[i],
                "displacement_pct": disp_pct,
                "mitigated": mitigated,
            })
        # Bearish OB: bullish candle followed by strong bearish displacement
        elif closes[i] > opens[i] and (-body_move) > avg_tr * 1.35:
            ob_hi = float(highs[i])
            ob_lo = float(lows[i])
            mitigated = bool(np.max(highs[i + 2:]) >= ob_hi) if i + 2 < n else False
            obs.append({
                "type": "bearish",
                "high": round(_sf(ob_hi, 0.0), dec),
                "low": round(_sf(ob_lo, 0.0), dec),
                "mid": round(_sf((ob_hi + ob_lo) * 0.5, 0.0), dec),
                "index": i,
                "time": times[i],
                "displacement_pct": disp_pct,
                "mitigated": mitigated,
            })
    return obs[-max_items:]


def _compute_liquidity_sweeps(
    highs: np.ndarray,
    lows: np.ndarray,
    closes: np.ndarray,
    times: List[int],
    swing_highs: List[Dict[str, Any]],
    swing_lows: List[Dict[str, Any]],
    dec: int,
    max_items: int = 8,
) -> List[Dict[str, Any]]:
    sweeps: List[Dict[str, Any]] = []
    n = len(closes)
    # Equal highs / Equal lows (within 0.15%)
    tol = 0.0015
    for a in range(len(swing_highs)):
        for b in range(a + 1, len(swing_highs)):
            p1, p2 = swing_highs[a]["price"], swing_highs[b]["price"]
            if p1 > 0 and abs(p1 - p2) / p1 <= tol:
                sweeps.append({
                    "type": "EQH",
                    "level": round(_sf((p1 + p2) * 0.5, 0.0), dec),
                    "sweep_price": round(_sf(max(p1, p2), 0.0), dec),
                    "index": swing_highs[b]["index"],
                    "time": swing_highs[b]["time"],
                })
                break
    for a in range(len(swing_lows)):
        for b in range(a + 1, len(swing_lows)):
            p1, p2 = swing_lows[a]["price"], swing_lows[b]["price"]
            if p1 > 0 and abs(p1 - p2) / p1 <= tol:
                sweeps.append({
                    "type": "EQL",
                    "level": round(_sf((p1 + p2) * 0.5, 0.0), dec),
                    "sweep_price": round(_sf(min(p1, p2), 0.0), dec),
                    "index": swing_lows[b]["index"],
                    "time": swing_lows[b]["time"],
                })
                break

    # BSL/SSL wick sweeps (wick beyond swing, close back inside)
    start = max(0, n - 25)
    for sh in swing_highs[-6:]:
        lvl = sh["price"]
        for i in range(max(sh["index"] + 1, start), n):
            if highs[i] > lvl and closes[i] < lvl:
                sweeps.append({
                    "type": "BSL_SWEEP",
                    "level": round(_sf(lvl, 0.0), dec),
                    "sweep_price": round(_sf(highs[i], 0.0), dec),
                    "index": i,
                    "time": times[i],
                })
                break
    for sl in swing_lows[-6:]:
        lvl = sl["price"]
        for i in range(max(sl["index"] + 1, start), n):
            if lows[i] < lvl and closes[i] > lvl:
                sweeps.append({
                    "type": "SSL_SWEEP",
                    "level": round(_sf(lvl, 0.0), dec),
                    "sweep_price": round(_sf(lows[i], 0.0), dec),
                    "index": i,
                    "time": times[i],
                })
                break

    sweeps.sort(key=lambda x: x["index"])
    return sweeps[-max_items:]


def _compute_volume_profile(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, volumes: np.ndarray, dec: int, bins: int = 24
) -> Dict[str, Any]:
    lo = float(np.min(lows))
    hi = float(np.max(highs))
    total_vol = float(np.sum(volumes))
    if hi <= lo or total_vol <= 1e-12:
        mid = round(_sf(float(closes[-1]), 0.0), dec)
        return {"poc": mid, "vah": mid, "val": mid, "total_volume": _sf(total_vol, 0.0, 2), "top_bins": []}

    edges = np.linspace(lo, hi, bins + 1)
    bin_vols = np.zeros(bins, dtype=float)
    typ = (highs + lows + closes) / 3.0
    idxs = np.clip(np.searchsorted(edges, typ, side="right") - 1, 0, bins - 1)
    for idx, vol in zip(idxs, volumes):
        bin_vols[int(idx)] += float(vol)

    centers = (edges[:-1] + edges[1:]) * 0.5
    poc_i = int(np.argmax(bin_vols))
    poc = float(centers[poc_i])

    # Expand from POC until >= 70% value area volume captured
    target = total_vol * 0.70
    acc = float(bin_vols[poc_i])
    l_i = poc_i
    r_i = poc_i
    while acc < target and (l_i > 0 or r_i < bins - 1):
        left_v = float(bin_vols[l_i - 1]) if l_i > 0 else -1.0
        right_v = float(bin_vols[r_i + 1]) if r_i < bins - 1 else -1.0
        if right_v >= left_v and r_i < bins - 1:
            r_i += 1
            acc += float(bin_vols[r_i])
        elif l_i > 0:
            l_i -= 1
            acc += float(bin_vols[l_i])
        else:
            break

    top_order = np.argsort(bin_vols)[::-1][:5]
    top_bins = [
        {
            "price": round(_sf(float(centers[k]), 0.0), dec),
            "volume": round(_sf(float(bin_vols[k]), 0.0), 2),
            "pct": round(_sf((float(bin_vols[k]) / total_vol) * 100.0, 0.0), 2),
        }
        for k in top_order
        if bin_vols[k] > 0
    ]
    return {
        "poc": round(_sf(poc, 0.0), dec),
        "vah": round(_sf(float(edges[r_i + 1]), 0.0), dec),
        "val": round(_sf(float(edges[l_i]), 0.0), dec),
        "total_volume": round(_sf(total_vol, 0.0), 2),
        "top_bins": top_bins,
    }


def _compute_tpo_summary(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, dec: int) -> Dict[str, Any]:
    n = len(closes)
    or_n = max(1, min(4, n))
    ib_n = max(1, min(12, n))
    or_hi = float(np.max(highs[:or_n]))
    or_lo = float(np.min(lows[:or_n]))
    ib_hi = float(np.max(highs[:ib_n]))
    ib_lo = float(np.min(lows[:ib_n]))
    last_c = float(closes[-1])
    if last_c > ib_hi:
        skew = "above_ib"
    elif last_c < ib_lo:
        skew = "below_ib"
    elif ib_lo <= last_c <= ib_hi:
        skew = "balanced"
    else:
        skew = "neutral"
    return {
        "opening_range_high": round(_sf(or_hi, 0.0), dec),
        "opening_range_low": round(_sf(or_lo, 0.0), dec),
        "ib_high": round(_sf(ib_hi, 0.0), dec),
        "ib_low": round(_sf(ib_lo, 0.0), dec),
        "range_mid": round(_sf((ib_hi + ib_lo) * 0.5, 0.0), dec),
        "skew": skew,
    }


def compute_ict_structure(candles: List[dict], symbol: str = "BTCUSDT", timeframe: str = "15m") -> Dict[str, Any]:
    """Pure offline-testable ICT + Market Structure + VP + TPO analyzer (0 LLM tokens)."""
    sym = (symbol or "BTCUSDT").upper().strip()
    if not sym.endswith("USDT") and not sym.endswith("USD"):
        sym += "USDT"
    norm = _normalize_candles(candles)
    now_sec = int(time.time())
    if not norm:
        return {
            "symbol": sym,
            "timeframe": timeframe,
            "ts": now_sec * 1000,
            "last_price": 0.0,
            "candle_count": 0,
            "bos": {"direction": "none", "level": 0.0, "index": -1},
            "choch": {"direction": "none", "level": 0.0, "index": -1},
            "fvgs": [],
            "order_blocks": [],
            "liquidity_sweeps": [],
            "swing_highs": [],
            "swing_lows": [],
            "killzone": _detect_killzone(now_sec),
            "volume_profile": {"poc": 0.0, "vah": 0.0, "val": 0.0, "total_volume": 0.0, "top_bins": []},
            "tpo_summary": {
                "opening_range_high": 0.0,
                "opening_range_low": 0.0,
                "ib_high": 0.0,
                "ib_low": 0.0,
                "range_mid": 0.0,
                "skew": "neutral",
            },
            "structure_bias": "NEUTRAL",
            "data_label": "OHLCV+VP+TPO+ICT",
            "source": "empty",
        }

    opens = np.array([c["open"] for c in norm], dtype=float)
    highs = np.array([c["high"] for c in norm], dtype=float)
    lows = np.array([c["low"] for c in norm], dtype=float)
    closes = np.array([c["close"] for c in norm], dtype=float)
    volumes = np.array([c["volume"] for c in norm], dtype=float)
    times = [c["time"] for c in norm]

    last_price = float(closes[-1])
    dec = _price_decimals(last_price)
    swing_highs, swing_lows = _find_swings(highs, lows, times)
    bos, choch, trend = _compute_bos_choch(closes, swing_highs, swing_lows, dec)
    fvgs = _compute_fvgs(highs, lows, closes, times, dec)
    order_blocks = _compute_order_blocks(opens, highs, lows, closes, times, dec)
    liquidity_sweeps = _compute_liquidity_sweeps(highs, lows, closes, times, swing_highs, swing_lows, dec)
    vp = _compute_volume_profile(highs, lows, closes, volumes, dec)
    tpo = _compute_tpo_summary(highs, lows, closes, dec)
    kz = _detect_killzone(times[-1] if times[-1] > 0 else now_sec)

    # Combine BOS/CHoCH + price vs POC + sweeps into structure_bias
    bias_score = 0
    if trend == "BULLISH":
        bias_score += 2
    elif trend == "BEARISH":
        bias_score -= 2
    if choch["direction"] == "bullish":
        bias_score += 1
    elif choch["direction"] == "bearish":
        bias_score -= 1
    if last_price > vp["poc"] and vp["poc"] > 0:
        bias_score += 1
    elif last_price < vp["poc"] and vp["poc"] > 0:
        bias_score -= 1
    for sw in liquidity_sweeps[-2:]:
        if sw["type"] == "SSL_SWEEP":
            bias_score += 1
        elif sw["type"] == "BSL_SWEEP":
            bias_score -= 1

    if bias_score >= 2:
        structure_bias = "BULLISH"
    elif bias_score <= -2:
        structure_bias = "BEARISH"
    else:
        structure_bias = "NEUTRAL"

    return {
        "symbol": sym,
        "timeframe": timeframe,
        "ts": now_sec * 1000,
        "last_price": round(_sf(last_price, 0.0), dec),
        "candle_count": len(norm),
        "bos": bos,
        "choch": choch,
        "fvgs": fvgs,
        "order_blocks": order_blocks,
        "liquidity_sweeps": liquidity_sweeps,
        "swing_highs": [{"price": round(_sf(s["price"], 0.0), dec), "index": s["index"], "time": s["time"]} for s in swing_highs[-6:]],
        "swing_lows": [{"price": round(_sf(s["price"], 0.0), dec), "index": s["index"], "time": s["time"]} for s in swing_lows[-6:]],
        "killzone": kz,
        "volume_profile": vp,
        "tpo_summary": tpo,
        "structure_bias": structure_bias,
        "data_label": "OHLCV+VP+TPO+ICT",
        "source": "candles",
    }


def _fetch_binance_klines(sym: str, timeframe: str, limit: int = 120) -> List[dict]:
    if httpx is None:
        return []
    timeout = httpx.Timeout(connect=1.8, read=2.8, write=1.8, pool=1.8)
    r = httpx.get(
        "https://fapi.binance.com/fapi/v1/klines",
        params={"symbol": sym, "interval": timeframe, "limit": min(max(int(limit), 30), 300)},
        timeout=timeout,
    )
    r.raise_for_status()
    rows = r.json()
    return [
        {"time": int(x[0] // 1000), "open": float(x[1]), "high": float(x[2]), "low": float(x[3]), "close": float(x[4]), "volume": float(x[5])}
        for x in rows
    ]


def _fetch_bybit_klines(sym: str, timeframe: str, limit: int = 120) -> List[dict]:
    if httpx is None:
        return []
    timeout = httpx.Timeout(connect=1.8, read=2.8, write=1.8, pool=1.8)
    interval = _BYBIT_TF_MAP.get(timeframe, "15")
    r = httpx.get(
        "https://api.bybit.com/v5/market/kline",
        params={"category": "linear", "symbol": sym, "interval": interval, "limit": min(max(int(limit), 30), 300)},
        timeout=timeout,
    )
    r.raise_for_status()
    rows = (r.json() or {}).get("result", {}).get("list", [])
    rows = sorted(rows, key=lambda x: int(x[0]))
    return [
        {"time": int(int(x[0]) // 1000), "open": float(x[1]), "high": float(x[2]), "low": float(x[3]), "close": float(x[4]), "volume": float(x[5])}
        for x in rows
    ]


def analyze_symbol_ict(symbol: str = "BTCUSDT", timeframe: str = "15m", limit: int = 120) -> Dict[str, Any]:
    """Fetch live klines (Binance+Bybit race <=3.5s, 20s TTL cache) and compute ICT structure."""
    sym = (symbol or "BTCUSDT").upper().strip()
    if not sym.endswith("USDT") and not sym.endswith("USD"):
        sym += "USDT"
    tf = timeframe if timeframe in _BYBIT_TF_MAP else "15m"
    key = f"{sym}:{tf}"

    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and (now - hit[0]) < _CACHE_TTL_SEC:
            out = dict(hit[1])
            out["cached"] = True
            return out

    candles: List[dict] = []
    source = "unavailable"
    pool = ThreadPoolExecutor(max_workers=2)
    try:
        f_bn = pool.submit(_fetch_binance_klines, sym, tf, limit)
        f_bb = pool.submit(_fetch_bybit_klines, sym, tf, limit)
        try:
            res = f_bn.result(timeout=3.0)
            if res:
                candles, source = res, "binance"
        except Exception:
            pass
        if not candles:
            try:
                res = f_bb.result(timeout=0.8)
                if res:
                    candles, source = res, "bybit"
            except Exception:
                pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    if not candles:
        try:
            from app.exchange.aggregator import aggregator
            candles = aggregator.get_klines(sym, timeframe=tf, limit=min(limit, 120))
            source = "aggregator_fallback"
        except Exception:
            candles = []
            source = "unavailable"

    result = compute_ict_structure(candles, symbol=sym, timeframe=tf)
    result["source"] = source
    result["cached"] = False
    with _cache_lock:
        _cache[key] = (time.time(), result)
    return dict(result)
