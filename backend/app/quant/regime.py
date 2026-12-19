"""Market Regime & Volatility Lab.

Computes realized volatility estimators (close-to-close, Parkinson, Garman-Klass,
Yang-Zhang), HV percentile, ATR-14 %, ADX-14, Hurst exponent (R/S method),
Bollinger Band width squeeze percentile, z-scores vs EMA50 & VWAP, and regime
classification. All outputs are strictly finite JSON-safe floats.
"""
import math
import time
from typing import Any, Dict, List, Optional

import numpy as np

TF_ANN_FACTORS: Dict[str, float] = {
    "1m": 525600.0,
    "3m": 175200.0,
    "5m": 105120.0,
    "15m": 35040.0,
    "30m": 17520.0,
    "1h": 8760.0,
    "2h": 4380.0,
    "4h": 2190.0,
    "6h": 1460.0,
    "12h": 730.0,
    "1d": 365.0,
    "1w": 52.0,
}


def _safe_float(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
    try:
        f = float(val)
        if not math.isfinite(f):
            return default
        return round(f, ndigits) if ndigits is not None else f
    except (TypeError, ValueError):
        return default


def _infer_ann_factor(candles: List[dict], timeframe: str) -> float:
    if timeframe in TF_ANN_FACTORS:
        return TF_ANN_FACTORS[timeframe]
    if len(candles) >= 3:
        deltas = []
        for i in range(1, min(len(candles), 30)):
            t0 = _safe_float(candles[i - 1].get("time"), 0.0)
            t1 = _safe_float(candles[i].get("time"), 0.0)
            if t1 > t0:
                d = t1 - t0
                if d > 10000:
                    d /= 1000.0
                deltas.append(d)
        if deltas:
            med = float(np.median(deltas))
            if med > 0:
                return (365.0 * 86400.0) / med
    return 8760.0


def _ema_array(vals: np.ndarray, period: int) -> np.ndarray:
    n = len(vals)
    out = np.full(n, np.nan, dtype=float)
    if n == 0 or period <= 0:
        return out
    if n < period:
        out[-1] = float(np.mean(vals))
        return out
    k = 2.0 / (period + 1.0)
    e = float(np.mean(vals[:period]))
    out[period - 1] = e
    for i in range(period, n):
        e = vals[i] * k + e * (1.0 - k)
        out[i] = e
    return out


def _percentile_rank(series: np.ndarray, value: float) -> float:
    valid = series[np.isfinite(series)]
    if len(valid) == 0 or not math.isfinite(value):
        return 50.0
    return _safe_float((np.sum(valid <= value) / len(valid)) * 100.0, 50.0, 2)


def _realized_vol_close(log_rets: np.ndarray, ann: float) -> float:
    if len(log_rets) < 2:
        return 0.0
    std = float(np.std(log_rets, ddof=1))
    return _safe_float(std * math.sqrt(ann) * 100.0, 0.0, 4)


def _realized_vol_parkinson(highs: np.ndarray, lows: np.ndarray, ann: float) -> float:
    valid = (highs > 0) & (lows > 0) & (highs >= lows)
    h, l = highs[valid], lows[valid]
    if len(h) < 2:
        return 0.0
    hl = np.log(h / l)
    var = float(np.sum(hl ** 2) / (4.0 * len(h) * math.log(2.0)))
    return _safe_float(math.sqrt(max(var, 0.0)) * math.sqrt(ann) * 100.0, 0.0, 4)


def _realized_vol_garman_klass(
    opens: np.ndarray, highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, ann: float
) -> float:
    valid = (opens > 0) & (highs > 0) & (lows > 0) & (closes > 0) & (highs >= lows)
    o, h, l, c = opens[valid], highs[valid], lows[valid], closes[valid]
    if len(o) < 2:
        return 0.0
    hl = np.log(h / l)
    co = np.log(c / o)
    term = 0.5 * (hl ** 2) - (2.0 * math.log(2.0) - 1.0) * (co ** 2)
    var = float(np.mean(term))
    return _safe_float(math.sqrt(max(var, 0.0)) * math.sqrt(ann) * 100.0, 0.0, 4)


def _realized_vol_yang_zhang(
    opens: np.ndarray, highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, ann: float
) -> float:
    n = len(closes)
    if n < 3:
        return _realized_vol_garman_klass(opens, highs, lows, closes, ann)
    prev_c = closes[:-1]
    o = opens[1:]
    h = highs[1:]
    l = lows[1:]
    c = closes[1:]
    valid = (prev_c > 0) & (o > 0) & (h > 0) & (l > 0) & (c > 0) & (h >= l)
    if int(np.sum(valid)) < 3:
        return 0.0
    prev_c, o, h, l, c = prev_c[valid], o[valid], h[valid], l[valid], c[valid]
    m = len(c)
    log_oc_prev = np.log(o / prev_c)
    log_co = np.log(c / o)
    log_ho = np.log(h / o)
    log_lo = np.log(l / o)
    log_hc = np.log(h / c)
    log_lc = np.log(l / c)

    sigma_o2 = float(np.var(log_oc_prev, ddof=1))
    sigma_c2 = float(np.var(log_co, ddof=1))
    rs = log_ho * log_hc + log_lo * log_lc
    sigma_rs2 = float(np.mean(rs))

    k = 0.34 / (1.34 + (m + 1.0) / max(m - 1.0, 1.0))
    var = sigma_o2 + k * sigma_c2 + (1.0 - k) * max(sigma_rs2, 0.0)
    return _safe_float(math.sqrt(max(var, 0.0)) * math.sqrt(ann) * 100.0, 0.0, 4)


def _compute_atr_pct(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> float:
    n = len(closes)
    if n < 2 or closes[-1] <= 0:
        return 0.0
    trs = np.maximum(
        highs[1:] - lows[1:],
        np.maximum(np.abs(highs[1:] - closes[:-1]), np.abs(lows[1:] - closes[:-1])),
    )
    if len(trs) < period:
        atr = float(np.mean(trs))
    else:
        atr = float(np.mean(trs[:period]))
        for tr in trs[period:]:
            atr = (atr * (period - 1) + float(tr)) / period
    return _safe_float((atr / closes[-1]) * 100.0, 0.0, 4)


def _compute_adx(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> float:
    n = len(closes)
    if n < period + 2:
        return 0.0
    up_move = np.diff(highs)
    down_move = -np.diff(lows)
    plus_dm = np.where((up_move > down_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((down_move > up_move) & (down_move > 0), down_move, 0.0)
    tr = np.maximum(
        highs[1:] - lows[1:],
        np.maximum(np.abs(highs[1:] - closes[:-1]), np.abs(lows[1:] - closes[:-1])),
    )
    if len(tr) < period:
        return 0.0

    # Wilder smoothing
    sm_tr = float(np.sum(tr[:period]))
    sm_p = float(np.sum(plus_dm[:period]))
    sm_m = float(np.sum(minus_dm[:period]))
    dxs = []
    for i in range(period, len(tr)):
        sm_tr = sm_tr - (sm_tr / period) + float(tr[i])
        sm_p = sm_p - (sm_p / period) + float(plus_dm[i])
        sm_m = sm_m - (sm_m / period) + float(minus_dm[i])
        if sm_tr <= 0:
            dxs.append(0.0)
            continue
        p_di = 100.0 * (sm_p / sm_tr)
        m_di = 100.0 * (sm_m / sm_tr)
        denom = p_di + m_di
        dx = 100.0 * abs(p_di - m_di) / denom if denom > 0 else 0.0
        dxs.append(dx)
    if not dxs:
        return 0.0
    if len(dxs) < period:
        return _safe_float(float(np.mean(dxs)), 0.0, 2)
    adx = float(np.mean(dxs[:period]))
    for dx in dxs[period:]:
        adx = ((adx * (period - 1)) + dx) / period
    return _safe_float(max(0.0, min(100.0, adx)), 0.0, 2)


def _compute_hurst(log_rets: np.ndarray) -> float:
    """R/S (rescaled range) Hurst exponent estimator, safely guarded for short/flat series."""
    n = len(log_rets)
    if n < 20:
        return 0.5
    if float(np.std(log_rets)) <= 1e-12:
        return 0.5

    max_lag = min(n // 2, 100)
    min_lag = 8
    if max_lag <= min_lag:
        return 0.5

    lags = sorted(set(int(x) for x in np.geomspace(min_lag, max_lag, num=min(10, max_lag - min_lag + 1))))
    rs_vals = []
    used_lags = []
    for lag in lags:
        n_chunks = n // lag
        if n_chunks < 1:
            continue
        chunk_rs = []
        for c in range(n_chunks):
            chunk = log_rets[c * lag:(c + 1) * lag]
            std = float(np.std(chunk, ddof=1)) if len(chunk) > 1 else 0.0
            if std <= 1e-12:
                continue
            dev = chunk - float(np.mean(chunk))
            cum_dev = np.cumsum(dev)
            r = float(np.max(cum_dev) - np.min(cum_dev))
            if r > 0:
                chunk_rs.append(r / std)
        if chunk_rs:
            rs_vals.append(float(np.mean(chunk_rs)))
            used_lags.append(lag)

    if len(used_lags) < 2:
        return 0.5
    log_lags = np.log(np.array(used_lags, dtype=float))
    log_rs = np.log(np.array(rs_vals, dtype=float))
    if float(np.std(log_lags)) <= 1e-12:
        return 0.5
    slope = float(np.polyfit(log_lags, log_rs, 1)[0])
    if not math.isfinite(slope):
        return 0.5
    return round(max(0.0, min(1.0, slope)), 4)


def compute_regime(candles: List[dict], symbol: str, timeframe: str = "1h") -> Dict[str, Any]:
    """Compute full market regime & volatility snapshot from OHLCV candles."""
    now_ms = int(time.time() * 1000)
    sym = symbol.upper().strip()
    if not candles or len(candles) < 10:
        return {
            "symbol": sym,
            "timeframe": timeframe,
            "ts": now_ms,
            "regime": "RANGING",
            "vol_regime": "NORMAL",
            "hurst_exponent": 0.5,
            "rv_close_pct": 0.0,
            "rv_parkinson_pct": 0.0,
            "rv_garman_klass_pct": 0.0,
            "rv_yang_zhang_pct": 0.0,
            "vol_percentile": 50.0,
            "atr_14_pct": 0.0,
            "bb_squeeze_percentile": 50.0,
            "zscore_ema50": 0.0,
            "zscore_vwap": 0.0,
            "adx_14": 0.0,
            "bars": len(candles or []),
            "series": [],
        }

    times = np.array([_safe_float(k.get("time"), float(i)) for i, k in enumerate(candles)], dtype=float)
    opens = np.array([_safe_float(k.get("open"), 0.0) for k in candles], dtype=float)
    highs = np.array([_safe_float(k.get("high"), 0.0) for k in candles], dtype=float)
    lows = np.array([_safe_float(k.get("low"), 0.0) for k in candles], dtype=float)
    closes = np.array([_safe_float(k.get("close"), 0.0) for k in candles], dtype=float)
    vols = np.array([max(0.0, _safe_float(k.get("volume"), 0.0)) for k in candles], dtype=float)

    # Filter out strictly non-positive closes
    valid_mask = closes > 0
    if int(np.sum(valid_mask)) < 10:
        return compute_regime([], sym, timeframe)
    times = times[valid_mask]
    opens = np.where(opens[valid_mask] > 0, opens[valid_mask], closes[valid_mask])
    highs = np.where(highs[valid_mask] > 0, highs[valid_mask], closes[valid_mask])
    lows = np.where(lows[valid_mask] > 0, lows[valid_mask], closes[valid_mask])
    closes = closes[valid_mask]
    vols = vols[valid_mask]
    highs = np.maximum(highs, np.maximum(opens, closes))
    lows = np.minimum(lows, np.minimum(opens, closes))

    n = len(closes)
    ann = _infer_ann_factor(candles, timeframe)
    log_rets = np.diff(np.log(closes))

    win = min(20, max(5, n // 4))
    rv_close = _realized_vol_close(log_rets[-win:], ann)
    rv_parkinson = _realized_vol_parkinson(highs[-win:], lows[-win:], ann)
    rv_gk = _realized_vol_garman_klass(opens[-win:], highs[-win:], lows[-win:], closes[-win:], ann)
    rv_yz = _realized_vol_yang_zhang(opens[-win:], highs[-win:], lows[-win:], closes[-win:], ann)

    # Rolling RV history for percentile & series
    rv_hist = np.full(n, np.nan, dtype=float)
    for i in range(win, n):
        rv_hist[i] = _realized_vol_close(log_rets[i - win: i], ann)
    vol_pct = _percentile_rank(rv_hist, rv_close)

    atr_pct = _compute_atr_pct(highs, lows, closes, 14)
    adx_14 = _compute_adx(highs, lows, closes, 14)
    hurst = _compute_hurst(log_rets)

    # Bollinger Band width squeeze percentile
    bb_win = min(20, max(5, n // 3))
    bb_widths = np.full(n, np.nan, dtype=float)
    for i in range(bb_win - 1, n):
        w = closes[i - bb_win + 1: i + 1]
        m = float(np.mean(w))
        if m > 0:
            sd = float(np.std(w, ddof=0))
            bb_widths[i] = (4.0 * sd) / m
    latest_bbw = float(bb_widths[-1]) if math.isfinite(bb_widths[-1]) else 0.0
    bb_squeeze_pct = _percentile_rank(bb_widths, latest_bbw)

    # Z-score vs EMA50
    ema50_arr = _ema_array(closes, min(50, n))
    ema50_last = float(ema50_arr[-1]) if math.isfinite(ema50_arr[-1]) else float(np.mean(closes))
    look_z = min(50, n)
    std_z = float(np.std(closes[-look_z:], ddof=1)) if look_z > 1 else 0.0
    zscore_ema50 = _safe_float((closes[-1] - ema50_last) / std_z, 0.0, 3) if std_z > 1e-12 else 0.0

    # Z-score vs VWAP
    typical = (highs + lows + closes) / 3.0
    cum_v = float(np.sum(vols))
    if cum_v > 0:
        vwap = float(np.sum(typical * vols) / cum_v)
        vwap_var = float(np.sum(vols * ((typical - vwap) ** 2)) / cum_v)
        vwap_sd = math.sqrt(max(vwap_var, 0.0))
        zscore_vwap = _safe_float((closes[-1] - vwap) / vwap_sd, 0.0, 3) if vwap_sd > 1e-12 else 0.0
    else:
        zscore_vwap = 0.0

    # Regime classification
    if bb_squeeze_pct <= 20.0:
        regime = "SQUEEZE"
    elif adx_14 >= 25.0 and hurst >= 0.50:
        regime = "TRENDING_BULL" if zscore_ema50 >= 0 else "TRENDING_BEAR"
    elif vol_pct >= 80.0 and adx_14 < 25.0:
        regime = "HIGH_VOL_CHOP"
    else:
        regime = "RANGING"

    if vol_pct < 30.0:
        vol_regime = "COMPRESSING"
    elif vol_pct > 70.0:
        vol_regime = "EXPANDING"
    else:
        vol_regime = "NORMAL"

    # Time series (finite floats only, capped to ~120 points)
    step = max(1, (n - win) // 120)
    series = []
    for i in range(win, n, step):
        rv_i = _safe_float(rv_hist[i], 0.0, 2)
        e_i = ema50_arr[i] if math.isfinite(ema50_arr[i]) else ema50_last
        s_start = max(0, i - 50)
        sd_i = float(np.std(closes[s_start: i + 1], ddof=1)) if (i - s_start) >= 2 else 0.0
        z_i = _safe_float((closes[i] - e_i) / sd_i, 0.0, 3) if sd_i > 1e-12 else 0.0
        t_val = int(times[i]) if math.isfinite(times[i]) else i
        series.append({"time": t_val, "rv": rv_i, "zscore": z_i})

    return {
        "symbol": sym,
        "timeframe": timeframe,
        "ts": now_ms,
        "regime": regime,
        "vol_regime": vol_regime,
        "hurst_exponent": round(hurst, 4),
        "rv_close_pct": round(rv_close, 2),
        "rv_parkinson_pct": round(rv_parkinson, 2),
        "rv_garman_klass_pct": round(rv_gk, 2),
        "rv_yang_zhang_pct": round(rv_yz, 2),
        "vol_percentile": round(vol_pct, 2),
        "atr_14_pct": round(atr_pct, 3),
        "bb_squeeze_percentile": round(bb_squeeze_pct, 2),
        "zscore_ema50": round(zscore_ema50, 3),
        "zscore_vwap": round(zscore_vwap, 3),
        "adx_14": round(adx_14, 2),
        "bars": n,
        "series": series,
    }


_BYBIT_TF_MAP: Dict[str, str] = {
    "1m": "1", "3m": "3", "5m": "5", "15m": "15", "30m": "30",
    "1h": "60", "2h": "120", "4h": "240", "6h": "360", "12h": "720",
    "1d": "D", "1w": "W",
}


def _fetch_binance_klines(symbol: str, timeframe: str = "1h", limit: int = 200) -> List[dict]:
    import httpx

    sym = symbol.upper().strip()
    if "USDT" not in sym:
        sym += "USDT"
    url = "https://api.binance.com/api/v3/klines"
    timeout = httpx.Timeout(connect=2.0, read=2.5, write=2.0, pool=2.0)
    resp = httpx.get(
        url,
        params={"symbol": sym, "interval": timeframe, "limit": min(max(int(limit), 20), 1000)},
        timeout=timeout,
    )
    resp.raise_for_status()
    rows = resp.json()
    return [
        {
            "time": int(r[0] // 1000),
            "open": float(r[1]),
            "high": float(r[2]),
            "low": float(r[3]),
            "close": float(r[4]),
            "volume": float(r[5]),
        }
        for r in rows
    ]


def _fetch_bybit_klines(symbol: str, timeframe: str = "1h", limit: int = 200) -> List[dict]:
    import httpx

    sym = symbol.upper().strip()
    if "USDT" not in sym:
        sym += "USDT"
    interval = _BYBIT_TF_MAP.get(timeframe, "60")
    timeout = httpx.Timeout(connect=2.0, read=2.5, write=2.0, pool=2.0)
    resp = httpx.get(
        "https://api.bybit.com/v5/market/kline",
        params={"category": "linear", "symbol": sym, "interval": interval, "limit": min(max(int(limit), 20), 1000)},
        timeout=timeout,
    )
    resp.raise_for_status()
    rows = resp.json().get("result", {}).get("list", [])
    rows_sorted = sorted(rows, key=lambda r: int(r[0]))
    return [
        {
            "time": int(int(r[0]) // 1000),
            "open": float(r[1]),
            "high": float(r[2]),
            "low": float(r[3]),
            "close": float(r[4]),
            "volume": float(r[5]),
        }
        for r in rows_sorted
    ]


def fetch_and_compute_regime(symbol: str, timeframe: str = "1h", limit: int = 200) -> Dict[str, Any]:
    """Fetch real klines concurrently from Binance & Bybit with fast bounded timeout (<4s)."""
    from concurrent.futures import ThreadPoolExecutor

    sym = symbol.upper().strip()
    if "USDT" not in sym:
        sym += "USDT"
    source = "unavailable"
    klines: List[dict] = []

    pool = ThreadPoolExecutor(max_workers=2)
    try:
        f_bn = pool.submit(_fetch_binance_klines, sym, timeframe, limit)
        f_bb = pool.submit(_fetch_bybit_klines, sym, timeframe, limit)
        try:
            res = f_bn.result(timeout=3.5)
            if res:
                klines, source = res, "binance"
        except Exception:
            pass
        if not klines:
            try:
                res = f_bb.result(timeout=1.0)
                if res:
                    klines, source = res, "bybit"
            except Exception:
                pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    if not klines:
        try:
            from app.exchange.aggregator import aggregator
            klines = aggregator._simulated_klines(sym, min(max(int(limit), 20), 200))
            source = "simulated_fallback"
        except Exception:
            klines = []
            source = "unavailable"

    res = compute_regime(klines, sym, timeframe=timeframe)
    res["source"] = source
    return res
