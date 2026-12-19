"""Orderbook Heatmap — builds price x time heatmap of bid/ask depth from snapshots."""
import math
from typing import Dict, List


def _snap_ts(s: dict) -> float:
    raw = s.get("time")
    if raw is None:
        raw = s.get("timestamp")
    try:
        v = float(raw or 0.0)
        return v if math.isfinite(v) else 0.0
    except Exception:
        return 0.0


def heatmap_from_snapshots(snapshots: List[dict], price_buckets: int = 25, time_buckets: int = 30) -> Dict:
    """snapshots: [{time, bids: [[px, qty]], asks: [[px, qty]]}] in any order.
    Sorts oldest-first safely so time bucket indices are never negative.
    Returns heatmap grid rows: {price, cells: [{t, depth, bids, asks, imbalance}]} + max_depth."""
    if not snapshots:
        return {"rows": [], "max_depth": 0}

    # Always sort snapshots oldest-first so tb is strictly in [0, time_buckets - 1]
    ordered = sorted(snapshots, key=_snap_ts)

    all_px = []
    for s in ordered:
        for row in s.get("bids", []):
            if row and len(row) >= 2:
                try:
                    px = float(row[0])
                    if math.isfinite(px):
                        all_px.append(px)
                except Exception:
                    continue
        for row in s.get("asks", []):
            if row and len(row) >= 2:
                try:
                    px = float(row[0])
                    if math.isfinite(px):
                        all_px.append(px)
                except Exception:
                    continue
    if not all_px:
        return {"rows": [], "max_depth": 0}

    lo, hi = min(all_px), max(all_px)
    if hi <= lo:
        hi = lo + 1e-6
    price_buckets = max(1, int(price_buckets))
    time_buckets = max(1, int(time_buckets))
    step = (hi - lo) / price_buckets

    t0 = _snap_ts(ordered[0])
    t1 = _snap_ts(ordered[-1])
    total_span = t1 - t0
    use_index_fallback = total_span <= 0
    span = max(total_span / time_buckets, 1e-9)

    grid: Dict[int, Dict[int, dict]] = {}
    for idx, s in enumerate(ordered):
        if use_index_fallback:
            tb = int((idx * time_buckets) / max(len(ordered), 1))
        else:
            tb = int((_snap_ts(s) - t0) / span)
        tb = max(0, min(tb, time_buckets - 1))

        for side, rows in (("bid", s.get("bids", [])), ("ask", s.get("asks", []))):
            for row in rows:
                if not row or len(row) < 2:
                    continue
                try:
                    px = float(row[0])
                    qty = float(row[1])
                except Exception:
                    continue
                if not (math.isfinite(px) and math.isfinite(qty) and qty >= 0):
                    continue
                pb = int((px - lo) / step)
                pb = max(0, min(pb, price_buckets - 1))
                cell = grid.setdefault(pb, {})
                entry = cell.setdefault(tb, {"depth": 0.0, "bids": 0.0, "asks": 0.0})
                entry["depth"] += qty
                if side == "bid":
                    entry["bids"] += qty
                else:
                    entry["asks"] += qty

    rows = []
    max_depth = 0.0
    decimals = 4 if hi < 10 else 2
    for pb in sorted(grid):
        cells = []
        for tb in range(time_buckets):
            cell = grid[pb].get(tb)
            if cell:
                depth = round(cell["depth"], 4)
                bids = round(cell["bids"], 4)
                asks = round(cell["asks"], 4)
                max_depth = max(max_depth, depth)
                imb = (cell["bids"] - cell["asks"]) / max(cell["depth"], 1e-9)
                cells.append({
                    "t": tb,
                    "depth": depth,
                    "bids": bids,
                    "asks": asks,
                    "imbalance": round(imb, 2) if math.isfinite(imb) else 0.0,
                })
            else:
                cells.append({"t": tb, "depth": 0.0, "bids": 0.0, "asks": 0.0, "imbalance": 0.0})
        rows.append({"price": round(lo + (pb + 0.5) * step, decimals), "cells": cells})

    return {
        "rows": rows,
        "max_depth": round(max_depth, 4),
        "price_min": round(lo, decimals),
        "price_max": round(hi, decimals),
        "t_start": t0,
        "t_end": t1,
    }
