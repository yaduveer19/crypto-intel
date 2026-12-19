"""Derivatives intel — OI series, taker volume, Coinbase premium.
Binance fapi REST works from this network; Coinbase falls back to
an explicit unavailable flag if unreachable."""
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from app.intel.fetcher import cached, get_json


def _finite(val, default=None):
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def oi_series(symbol: str, period: str = "1h", limit: int = 48) -> dict:
    sym = symbol.upper()

    def build():
        err = None
        d = None
        try:
            d = get_json(
                "https://fapi.binance.com/futures/data/openInterestHist",
                params={"symbol": sym, "period": period, "limit": min(limit, 500)},
                timeout=4.0,
            )
        except Exception as e:
            err = f"{type(e).__name__}: {e}"
        rows = []
        if isinstance(d, list):
            for x in d:
                try:
                    oi = _finite(x.get("sumOpenInterest"))
                    oi_val = _finite(x.get("sumOpenInterestValue"))
                    ts = int(x["timestamp"]) // 1000
                    if oi is None or oi_val is None:
                        continue
                    rows.append({"time": ts, "oi": oi, "oi_value": oi_val})
                except Exception:
                    continue
        elif isinstance(d, dict):
            err = str(d.get("msg", d))[:200]
        chg = None
        if len(rows) >= 2 and rows[0]["oi"] > 0:
            chg_raw = _finite((rows[-1]["oi"] / rows[0]["oi"] - 1.0) * 100.0)
            chg = round(chg_raw, 3) if chg_raw is not None else None
        out = {
            "symbol": sym,
            "period": period,
            "series": rows,
            "oi_change_pct": chg,
            "latest_oi": rows[-1] if rows else None,
            "live": bool(rows),
            "source": "Binance fapi",
        }
        if err and not rows:
            out["error"] = err
        return out

    return cached(
        f"oi_{sym}_{period}_{limit}",
        60,
        build,
        default={"series": [], "live": False, "symbol": sym},
    )


def taker_volume(symbol: str, period: str = "1h", limit: int = 24) -> dict:
    sym = symbol.upper()

    def build():
        err = None
        d = None
        try:
            d = get_json(
                "https://fapi.binance.com/futures/data/takerlongshortRatio",
                params={"symbol": sym, "period": period, "limit": min(limit, 500)},
                timeout=4.0,
            )
        except Exception as e:
            err = f"{type(e).__name__}: {e}"
        rows = []
        if isinstance(d, list):
            for x in d:
                try:
                    ratio = _finite(x.get("buySellRatio"))
                    buy_v = _finite(x.get("buyVol"))
                    sell_v = _finite(x.get("sellVol"))
                    ts = int(x["timestamp"]) // 1000
                    if ratio is None or buy_v is None or sell_v is None:
                        continue
                    rows.append({"time": ts, "ratio": ratio, "buy_vol": buy_v, "sell_vol": sell_v})
                except Exception:
                    continue
        elif isinstance(d, dict):
            err = str(d.get("msg", d))[:200]
        avg = round(sum(r["ratio"] for r in rows) / len(rows), 4) if rows else None
        bias = None
        if avg is not None:
            bias = "BUYERS" if avg >= 1.05 else ("SELLERS" if avg <= 0.95 else "BALANCED")
        out = {
            "symbol": sym,
            "period": period,
            "series": rows,
            "avg_ratio": avg,
            "bias": bias,
            "live": bool(rows),
            "source": "Binance fapi",
        }
        if err and not rows:
            out["error"] = err
        return out

    return cached(
        f"taker_{sym}_{period}_{limit}",
        60,
        build,
        default={"series": [], "live": False, "symbol": sym},
    )


def coinbase_premium(symbol: str = "BTCUSDT") -> dict:
    """Coinbase spot vs Binance — the Coinbase Premium Index (institutional US bid).
    Cached strictly per symbol to avoid cross-symbol cache poisoning."""
    sym = (symbol or "BTCUSDT").upper()
    if "USDT" not in sym and not sym.endswith("USD"):
        sym = f"{sym}USDT"

    base = sym[:-4] if sym.endswith("USDT") else sym[:-3] if sym.endswith("USD") else sym

    def build():
        result = {"symbol": sym, "live": False, "premium_pct": None, "note": None}
        if base not in ("BTC", "ETH", "SOL"):
            result["note"] = f"Premium tracked for BTC/ETH/SOL only (got {base})"
            return result
        cb = None
        bn = None
        bn_spot = None
        ex = ThreadPoolExecutor(max_workers=3)
        try:
            futs = {
                ex.submit(get_json, f"https://api.exchange.coinbase.com/products/{base}-USD/ticker", None, 4.0): "cb",
                ex.submit(get_json, "https://fapi.binance.com/fapi/v1/premiumIndex", {"symbol": sym}, 4.0): "bn",
                ex.submit(get_json, "https://api.binance.com/api/v3/ticker/price", {"symbol": sym}, 4.0): "bn_spot",
            }
            try:
                for fut in as_completed(futs, timeout=4.5):
                    key = futs[fut]
                    try:
                        res = fut.result()
                    except Exception:
                        res = None
                    if key == "cb":
                        cb = res
                    elif key == "bn":
                        bn = res
                    elif key == "bn_spot":
                        bn_spot = res
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
        try:
            cb_px = _finite(cb["price"]) if isinstance(cb, dict) else None
            bn_px = _finite(bn_spot["price"]) if isinstance(bn_spot, dict) else None
            if cb_px is not None and bn_px is not None and bn_px > 0:
                prem = (cb_px / bn_px - 1.0) * 100.0
                if math.isfinite(prem):
                    result.update({
                        "coinbase_price": cb_px,
                        "binance_price": bn_px,
                        "premium_pct": round(prem, 4),
                        "live": True,
                        "signal": (
                            "INSTITUTIONAL BID" if prem > 0.05
                            else ("DISTRIBUTION" if prem < -0.05 else "NEUTRAL")
                        ),
                        "note": None,
                    })
                    return result
            raise ValueError("Missing valid Coinbase or Binance spot quote")
        except Exception:
            result["note"] = "Coinbase unreachable from this network — premium unavailable"
            if isinstance(bn, dict):
                mark = _finite(bn.get("markPrice"))
                if mark is not None:
                    result["binance_mark"] = mark
        return result

    return cached(
        f"cb_premium:{sym}",
        60,
        build,
        default={"symbol": sym, "live": False, "premium_pct": None},
    )
