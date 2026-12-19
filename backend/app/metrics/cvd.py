"""Cumulative Volume Delta — tracks buyer/seller aggression from the trade tape."""
import math
from typing import Dict, List, Optional


def _to_ts(raw) -> Optional[float]:
    try:
        v = float(raw)
        if not math.isfinite(v):
            return None
        # Normalize millisecond timestamps to seconds
        return v / 1000.0 if v > 1e12 else v
    except Exception:
        return None


def compute_cvd(trades: List[dict], limit: int = None) -> List[dict]:
    """trades: [{time, price, amount, side}] sorted ascending by time.
    Returns per-trade running delta: [{time, price, cvd}] where cvd is cumulative
    (buy volume - sell volume) in base-currency terms."""
    if not trades:
        return []
    ordered = sorted(trades, key=lambda t: _to_ts(t.get("time") or t.get("ts") or 0) or 0.0)
    if limit:
        ordered = ordered[-limit:]
    cvd = 0.0
    out = []
    for t in ordered:
        try:
            amt = float(t.get("amount") if t.get("amount") is not None else t.get("qty") or 0.0)
        except Exception:
            continue
        if not math.isfinite(amt):
            continue
        side = str(t.get("side", "BUY")).upper()
        signed = amt if side == "BUY" else -amt
        cvd += signed
        out.append({
            "time": t.get("time") if t.get("time") is not None else t.get("ts"),
            "price": t.get("price"),
            "cvd": round(cvd, 6),
        })
    return out


def compute_delta_profile(trades: List[dict], bins: int = 24) -> List[dict]:
    """Bucket trades by time into N bins, return per-bin net delta and volume."""
    if not trades:
        return []
    bins = max(1, int(bins))
    timed = []
    for t in trades:
        ts = _to_ts(t.get("time") if t.get("time") is not None else t.get("ts"))
        if ts is None:
            continue
        timed.append((ts, t))
    if not timed:
        return []
    timed.sort(key=lambda x: x[0])
    t0 = timed[0][0]
    t1 = timed[-1][0]
    span = max((t1 - t0) / bins, 1e-6)
    buckets: List[List[dict]] = [[] for _ in range(bins)]
    for ts, t in timed:
        idx = int((ts - t0) / span)
        idx = max(0, min(bins - 1, idx))
        buckets[idx].append(t)

    bins_out = []
    for i, bucket in enumerate(buckets):
        start = t0 + i * span
        end = start + span
        buy = sum(
            float(t.get("amount") if t.get("amount") is not None else t.get("qty") or 0.0)
            for t in bucket
            if str(t.get("side", "BUY")).upper() == "BUY"
        )
        sell = sum(
            float(t.get("amount") if t.get("amount") is not None else t.get("qty") or 0.0)
            for t in bucket
            if str(t.get("side", "BUY")).upper() == "SELL"
        )
        bins_out.append({
            "bin": i,
            "start": int(start),
            "end": int(end),
            "buy_vol": round(buy, 4),
            "sell_vol": round(sell, 4),
            "net_delta": round(buy - sell, 4),
            "volume": round(buy + sell, 4),
        })
    return bins_out


def align_cvd_to_klines(klines: List[dict], cvd_series: List[dict]) -> List[dict]:
    """Align cumulative CVD values onto kline timestamps using as-of carry-forward.
    Returns [{time, close, cvd}] ordered ascending by kline time."""
    if not klines or not cvd_series:
        return []
    k_rows = []
    for k in klines:
        ts = _to_ts(k.get("time") or k.get("timestamp") or k.get("open_time"))
        close = k.get("close")
        if ts is None or close is None:
            continue
        try:
            cf = float(close)
            if not math.isfinite(cf):
                continue
        except Exception:
            continue
        k_rows.append((ts, cf))
    c_rows = []
    for c in cvd_series:
        ts = _to_ts(c.get("time") or c.get("ts"))
        val = c.get("cvd")
        if ts is None or val is None:
            continue
        try:
            vf = float(val)
            if not math.isfinite(vf):
                continue
        except Exception:
            continue
        c_rows.append((ts, vf))
    if not k_rows or not c_rows:
        return []

    k_rows.sort(key=lambda x: x[0])
    c_rows.sort(key=lambda x: x[0])

    # Only align across overlapping window when timestamps overlap; otherwise fallback gracefully
    c_idx = 0
    last_cvd = None
    aligned = []
    for kt, kclose in k_rows:
        while c_idx < len(c_rows) and c_rows[c_idx][0] <= kt:
            last_cvd = c_rows[c_idx][1]
            c_idx += 1
        if last_cvd is not None:
            aligned.append({"time": kt, "close": kclose, "cvd": last_cvd})
    return aligned


def cvd_divergence_signal(klines: List[dict], cvd_series: List[dict], lookback: int = 20) -> Dict:
    """Compare price trend vs time-aligned CVD trend over lookback bars.
    Returns: {"divergence": "bullish"|"bearish"|"none", "strength": 0-1, "message": str}"""
    if not klines or not cvd_series:
        return {"divergence": "none", "strength": 0.0, "message": "Not enough data"}

    aligned = align_cvd_to_klines(klines, cvd_series)
    if len(aligned) >= max(4, min(lookback, len(klines))):
        window = aligned[-lookback:] if len(aligned) >= lookback else aligned
        price_start = window[0]["close"]
        price_end = window[-1]["close"]
        cvd_start = window[0]["cvd"]
        cvd_end = window[-1]["cvd"]
    elif len(klines) >= lookback and len(cvd_series) >= lookback:
        # Fallback if trades cover a narrower window than klines: match start/end prices of trades
        price_start = float(klines[-lookback]["close"])
        price_end = float(klines[-1]["close"])
        cvd_start = float(cvd_series[0]["cvd"])
        cvd_end = float(cvd_series[-1]["cvd"])
        if cvd_series[0].get("price") is not None and cvd_series[-1].get("price") is not None:
            t_p0 = float(cvd_series[0]["price"])
            t_p1 = float(cvd_series[-1]["price"])
            if math.isfinite(t_p0) and math.isfinite(t_p1) and t_p0 > 0:
                price_start, price_end = t_p0, t_p1
    else:
        return {"divergence": "none", "strength": 0.0, "message": "Not enough data"}

    if not all(math.isfinite(v) for v in (price_start, price_end, cvd_start, cvd_end)):
        return {"divergence": "none", "strength": 0.0, "message": "Invalid numeric values"}

    price_up = price_end > price_start
    cvd_up = cvd_end > cvd_start
    price_change = abs(price_end - price_start) / max(abs(price_start), 1e-9)
    strength = round(min(1.0, price_change * 8.0), 3)

    if price_up and not cvd_up:
        return {
            "divergence": "bearish",
            "strength": strength,
            "message": "Price making new highs but CVD falling — weak buying conviction, reversal risk",
        }
    if not price_up and cvd_up:
        return {
            "divergence": "bullish",
            "strength": strength,
            "message": "Price dipping but CVD rising — accumulation underway, reversal potential",
        }
    return {"divergence": "none", "strength": 0.0, "message": "Price and CVD aligned — no divergence"}
