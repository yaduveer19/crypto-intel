"""Macro correlation engine — REAL prices, REAL date-aligned correlations.

Assets:
- Base    -> Binance daily klines (default BTCUSDT, or requested symbol)
- ETH     -> Binance klines
- Gold    -> PAXGUSDT (tokenised gold, Binance)
- DXY     -> Yahoo Finance DX-Y.NYB
- S&P 500 -> Yahoo Finance ^GSPC
- Nasdaq  -> Yahoo Finance ^IXIC

Correlation computed with Pearson coeff on calendar-date-aligned daily returns
(fixes 7-day crypto vs 5-day traditional market array misalignment).
"""
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

from app.intel.fetcher import cached, get_json


def _ts_to_date(ts: float) -> str:
    """Convert Unix seconds or milliseconds timestamp to YYYY-MM-DD UTC."""
    sec = ts / 1000.0 if ts > 1e12 else ts
    return datetime.fromtimestamp(sec, tz=timezone.utc).strftime("%Y-%m-%d")


def _pearson(a: List[float], b: List[float]) -> Optional[float]:
    n = min(len(a), len(b))
    if n < 5:
        return None
    pairs = [
        (float(x), float(y))
        for x, y in zip(a[-n:], b[-n:])
        if math.isfinite(x) and math.isfinite(y)
    ]
    if len(pairs) < 5:
        return None
    xs = [p[0] for p in pairs]
    ys = [p[1] for p in pairs]
    m = len(xs)
    ma = sum(xs) / m
    mb = sum(ys) / m
    num = sum((x - ma) * (y - mb) for x, y in zip(xs, ys))
    var_a = sum((x - ma) ** 2 for x in xs)
    var_b = sum((y - mb) ** 2 for y in ys)
    if var_a <= 1e-18 or var_b <= 1e-18:
        return None
    val = num / math.sqrt(var_a * var_b)
    if not math.isfinite(val):
        return None
    return max(-1.0, min(1.0, val))


def _returns_by_date(dated_closes: Dict[str, float]) -> Dict[str, float]:
    """Compute daily simple returns keyed by YYYY-MM-DD from sorted date->close dict."""
    dates = sorted(dated_closes.keys())
    out: Dict[str, float] = {}
    for i in range(1, len(dates)):
        prev_px = dated_closes[dates[i - 1]]
        cur_px = dated_closes[dates[i]]
        if prev_px > 0 and math.isfinite(prev_px) and math.isfinite(cur_px):
            r = cur_px / prev_px - 1.0
            if math.isfinite(r):
                out[dates[i]] = r
    return out


def align_and_correlate(
    base_dated: Dict[str, float],
    other_dated: Dict[str, float],
) -> Tuple[Optional[float], int]:
    """Align two date->close maps by calendar date of returns and return (corr, n_overlap)."""
    base_r = _returns_by_date(base_dated)
    other_r = _returns_by_date(other_dated)
    common = sorted(set(base_r.keys()) & set(other_r.keys()))
    if len(common) < 5:
        return None, len(common)
    a = [base_r[d] for d in common]
    b = [other_r[d] for d in common]
    return _pearson(a, b), len(common)


def _yahoo_dated(ticker: str) -> Dict[str, float]:
    d = get_json(
        f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}",
        params={"range": "3mo", "interval": "1d"},
        timeout=3.5,
    )
    out: Dict[str, float] = {}
    try:
        res = d["chart"]["result"][0]
        timestamps = res.get("timestamp") or []
        closes = res["indicators"]["quote"][0]["close"]
        for ts, c in zip(timestamps, closes):
            if c is None:
                continue
            val = float(c)
            if math.isfinite(val) and val > 0:
                out[_ts_to_date(float(ts))] = val
    except Exception:
        return {}
    return out


def _binance_daily_dated(symbol: str) -> Dict[str, float]:
    d = get_json(
        "https://api.binance.com/api/v3/klines",
        params={"symbol": symbol, "interval": "1d", "limit": "90"},
        timeout=3.5,
    )
    out: Dict[str, float] = {}
    try:
        if isinstance(d, list):
            for k in d:
                val = float(k[4])
                if math.isfinite(val) and val > 0:
                    out[_ts_to_date(float(k[0]))] = val
    except Exception:
        return {}
    return out


def _klines_to_dated(klines: list) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for idx, k in enumerate(klines):
        try:
            c = float(k["close"])
            if not (math.isfinite(c) and c > 0):
                continue
            raw_t = k.get("time") or k.get("timestamp") or k.get("open_time")
            if raw_t is None:
                continue
            out[_ts_to_date(float(raw_t))] = c
        except Exception:
            continue
    return out


def get_macro(btc_klines: Optional[list] = None, symbol: str = "BTCUSDT") -> dict:
    sym = (symbol or "BTCUSDT").upper()
    if "USDT" not in sym:
        sym = f"{sym}USDT"

    def build():
        base_dated = _klines_to_dated(btc_klines) if btc_klines else {}
        eth: Dict[str, float] = {}
        gold: Dict[str, float] = {}
        dxy: Dict[str, float] = {}
        spx: Dict[str, float] = {}
        ndx: Dict[str, float] = {}

        # Fetch all macro series concurrently (<4.5s cold budget).
        ex = ThreadPoolExecutor(max_workers=6)
        try:
            futs = {
                ex.submit(_binance_daily_dated, "ETHUSDT"): "eth",
                ex.submit(_binance_daily_dated, "PAXGUSDT"): "gold",
                ex.submit(_yahoo_dated, "DX-Y.NYB"): "dxy",
                ex.submit(_yahoo_dated, "%5EGSPC"): "spx",
                ex.submit(_yahoo_dated, "%5EIXIC"): "ndx",
            }
            if len(base_dated) < 10:
                futs[ex.submit(_binance_daily_dated, sym)] = "base"
            try:
                for fut in as_completed(futs, timeout=4.2):
                    key = futs[fut]
                    try:
                        res = fut.result()
                    except Exception:
                        continue
                    if not isinstance(res, dict):
                        continue
                    if key == "base" and res:
                        base_dated = res
                    elif key == "eth":
                        eth = res
                    elif key == "gold":
                        gold = res
                    elif key == "dxy":
                        dxy = res
                    elif key == "spx":
                        spx = res
                    elif key == "ndx":
                        ndx = res
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)

        if len(base_dated) < 10:
            base_dated = _binance_daily_dated("BTCUSDT")

        assets = [
            ("Gold (PAXG)", gold, "Risk-off hedge"),
            ("DXY (Dollar)", dxy, "Inverse liquidity"),
            ("S&P 500", spx, "Risk sentiment"),
            ("Nasdaq", ndx, "Tech beta"),
            ("ETH", eth, "Crypto beta"),
        ]
        rows = []
        for name, series_dated, desc in assets:
            corr, overlap = align_and_correlate(base_dated, series_dated)
            sorted_dates = sorted(series_dated.keys())
            last = series_dated[sorted_dates[-1]] if sorted_dates else None
            prev = series_dated[sorted_dates[-2]] if len(sorted_dates) > 1 else None
            chg = round((last / prev - 1.0) * 100.0, 2) if (last and prev and prev > 0) else None
            rows.append({
                "asset": name,
                "correlation": round(corr, 3) if corr is not None else None,
                "overlap_days": overlap,
                "price": round(last, 4) if last is not None else None,
                "change_pct": chg,
                "relationship": desc,
                "strength": (
                    "STRONG" if corr is not None and abs(corr) >= 0.6 else
                    "MODERATE" if corr is not None and abs(corr) >= 0.3 else
                    "WEAK" if corr is not None else "N/A"
                ),
            })

        base_r_map = _returns_by_date(base_dated)
        base_r_sorted = [base_r_map[d] for d in sorted(base_r_map.keys())]
        live = sum(1 for r in rows if r["correlation"] is not None)
        macro_risk = "RISK-ON" if (base_r_sorted and sum(base_r_sorted[-7:]) > 0) else "RISK-OFF"
        base_dates = sorted(base_dated.keys())
        base_last = round(base_dated[base_dates[-1]], 2) if base_dates else None
        return {
            "symbol": sym,
            "rows": rows,
            "btc_last": base_last,
            "base_last": base_last,
            "macro_risk": macro_risk,
            "live_assets": live,
            "total_assets": len(rows),
            "live": live > 0,
            "note": "correlations computed on calendar-date-aligned daily returns (3-month window)",
        }

    return cached(f"macro:{sym}", 300, build, default={"symbol": sym, "rows": [], "live": False})
