"""Real footprint — buy/sell volume per price level from the actual tape.

Buckets REAL trades by price AND genuine timestamp interval (not trade-count index)
so the delta (aggression) at each price/time cell reflects real orderflow pacing.
"""
import math
from typing import List, Optional


def _parse_ts(t: dict) -> Optional[float]:
    raw = t.get("ts")
    if raw is None:
        raw = t.get("time")
    if raw is None:
        raw = t.get("timestamp")
    if raw is None:
        raw = t.get("T")
    if raw is None:
        return None
    try:
        v = float(raw)
        if not math.isfinite(v):
            return None
        # Normalize ms to seconds
        return v / 1000.0 if v > 1e12 else v
    except Exception:
        return None


def build_footprint(trades: List[dict], bins: int = 12, price_buckets: int = 14) -> dict:
    """trades: [{price, qty/amount, side('buy'|'sell') or isBuyerMaker bool, ts/time/timestamp}]"""
    if not trades:
        return {"footprint": [], "tpo": [], "bins": bins, "live": False, "note": "no trades"}

    bins = max(1, int(bins))
    price_buckets = max(1, int(price_buckets))

    parsed = []
    for t in trades:
        try:
            price = float(t.get("price") or 0)
            qty = float(t.get("qty") if t.get("qty") is not None else t.get("amount") or 0)
        except Exception:
            continue
        if not (math.isfinite(price) and math.isfinite(qty) and price > 0 and qty > 0):
            continue
        side = t.get("side")
        if side is None:
            bm = t.get("isBuyerMaker")
            side = "sell" if bm else "buy"
        ts = _parse_ts(t)
        parsed.append({"price": price, "qty": qty, "side": str(side).lower(), "ts": ts})
    if not parsed:
        return {"footprint": [], "tpo": [], "bins": bins, "live": False, "note": "no parseable trades"}

    prices = [p["price"] for p in parsed]
    lo, hi = min(prices), max(prices)
    span = (hi - lo) or 1e-9
    step = span / price_buckets

    # Bucket by genuine timestamp interval whenever timestamps exist and vary.
    valid_ts = [p["ts"] for p in parsed if p["ts"] is not None]
    has_ts_span = len(valid_ts) == len(parsed) and (max(valid_ts) - min(valid_ts)) > 0
    if has_ts_span:
        t0 = min(valid_ts)
        t1 = max(valid_ts)
        t_span = (t1 - t0) / bins
        bucket_mode = "timestamp"
    else:
        t0 = t1 = t_span = 0.0
        bucket_mode = "index_fallback"

    n = len(parsed)
    per_bin = max(1, n // bins)
    cells = {}
    for idx, t in enumerate(parsed):
        if has_ts_span:
            tb = int((t["ts"] - t0) / t_span) if t_span > 0 else 0
            tb = max(0, min(bins - 1, tb))
        else:
            tb = min(bins - 1, idx // per_bin)
        bucket = max(0, min(price_buckets - 1, int((t["price"] - lo) / step))) if step else 0
        key = (bucket, tb)
        c = cells.setdefault(key, {"buy": 0.0, "sell": 0.0})
        if t["side"] == "buy":
            c["buy"] += t["qty"]
        else:
            c["sell"] += t["qty"]

    decimals = 4 if hi < 10 else 2
    max_total = 0.0
    flat = []
    for (bucket, tb), c in cells.items():
        px = lo + (bucket + 0.5) * step
        total = c["buy"] + c["sell"]
        max_total = max(max_total, total)
        flat.append({
            "price": round(px, decimals),
            "time_bin": tb,
            "buy_vol": round(c["buy"], 4),
            "sell_vol": round(c["sell"], 4),
            "delta": round(c["buy"] - c["sell"], 4),
            "total": round(total, 4),
        })

    poc = max(flat, key=lambda r: r["total"])["price"] if flat else None
    for r in flat:
        r["poc"] = r["price"] == poc

    tpo = []
    for bucket in range(price_buckets):
        px = lo + (bucket + 0.5) * step
        subset = [r for r in flat if abs(r["price"] - px) < step / 2]
        if not subset:
            continue
        buy = sum(r["buy_vol"] for r in subset)
        sell = sum(r["sell_vol"] for r in subset)
        tot = buy + sell
        tpo.append({
            "price": round(px, decimals),
            "volume": round(tot, 4),
            "buy_pct": round(buy / tot * 100.0, 1) if tot > 0 else 0.0,
            "tpo_count": len(subset),
        })

    return {
        "footprint": sorted(flat, key=lambda r: (r["price"], r["time_bin"])),
        "tpo": tpo,
        "poc": poc,
        "max_total": round(max_total, 4),
        "live": True,
        "trades_used": n,
        "bins": bins,
        "price_buckets": price_buckets,
        "bucket_mode": bucket_mode,
        "t_start": t0 if has_ts_span else None,
        "t_end": t1 if has_ts_span else None,
    }
