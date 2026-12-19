"""Funding rate matrix across exchanges.

REAL upstreams only:
- Binance:  GET  https://fapi.binance.com/fapi/v1/premiumIndex
- Bybit:    GET  https://api.bybit.com/v5/market/tickers?category=linear
- OKX:      GET  https://www.okx.com/api/v5/public/funding-rate?instId=...
- Hyperliquid: POST https://api.hyperliquid.xyz/info {"type": "metaAndAssetCtxs"}

No fabricated fallback multipliers: unavailable venues return rate=None, real=False.
arb_opportunity is computed strictly from verified live quotes (>= 2 real venues).
"""
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, Optional

try:
    import httpx
except ImportError:  # pragma: no cover
    httpx = None

from app.intel.fetcher import cached, get_json, UA

SYMBOLS = {
    "BTC": {"binance": "BTCUSDT", "bybit": "BTCUSDT", "okx": "BTC-USDT-SWAP", "hl": "BTC"},
    "ETH": {"binance": "ETHUSDT", "bybit": "ETHUSDT", "okx": "ETH-USDT-SWAP", "hl": "ETH"},
    "SOL": {"binance": "SOLUSDT", "bybit": "SOLUSDT", "okx": "SOL-USDT-SWAP", "hl": "SOL"},
}


def _finite(val) -> Optional[float]:
    try:
        f = float(val)
        return f if math.isfinite(f) else None
    except Exception:
        return None


def _binance_rates() -> Dict[str, dict]:
    """Binance premiumIndex — all symbols in one call, REAL."""
    data = get_json("https://fapi.binance.com/fapi/v1/premiumIndex", timeout=4.0)
    out: Dict[str, dict] = {}
    if isinstance(data, list):
        for row in data:
            sym = row.get("symbol")
            rate_raw = _finite(row.get("lastFundingRate"))
            mark_raw = _finite(row.get("markPrice"))
            if not sym or rate_raw is None:
                continue
            out[sym] = {
                "rate": rate_raw * 100.0,
                "mark": mark_raw,
                "next": row.get("nextFundingTime"),
            }
    return out


def _bybit_rates() -> Dict[str, dict]:
    """Bybit linear tickers — REAL fundingRate field."""
    data = get_json(
        "https://api.bybit.com/v5/market/tickers",
        params={"category": "linear"},
        timeout=4.0,
    )
    out: Dict[str, dict] = {}
    if isinstance(data, dict):
        for row in (data.get("result", {}) or {}).get("list", []) or []:
            sym = row.get("symbol")
            rate_raw = _finite(row.get("fundingRate"))
            mark_raw = _finite(row.get("markPrice") or row.get("lastPrice"))
            if not sym or rate_raw is None:
                continue
            out[sym] = {
                "rate": rate_raw * 100.0,
                "mark": mark_raw,
                "next": row.get("nextFundingTime"),
            }
    return out


def _hl_rates() -> Dict[str, dict]:
    """Hyperliquid metaAndAssetCtxs via real POST.
    Hyperliquid reports hourly funding rate -> multiply by 8 to normalize to 8h basis (%)."""
    if httpx is None:
        return {}
    try:
        r = httpx.post(
            "https://api.hyperliquid.xyz/info",
            json={"type": "metaAndAssetCtxs"},
            headers={**UA, "Content-Type": "application/json"},
            timeout=httpx.Timeout(connect=2.5, read=4.0, write=4.0, pool=4.0),
        )
        if r.status_code != 200:
            return {}
        payload = r.json()
        if not (isinstance(payload, list) and len(payload) >= 2):
            return {}
        universe = (payload[0] or {}).get("universe") or []
        ctxs = payload[1] or []
        out: Dict[str, dict] = {}
        for meta, ctx in zip(universe, ctxs):
            coin = (meta or {}).get("name")
            if not coin or not isinstance(ctx, dict):
                continue
            hourly_rate = _finite(ctx.get("funding"))
            mark_raw = _finite(ctx.get("markPx") or ctx.get("midPx"))
            if hourly_rate is None:
                continue
            # Normalize 1h Hyperliquid funding to 8h equivalent in % to match Binance/Bybit/OKX.
            out[coin] = {
                "rate": hourly_rate * 8.0 * 100.0,
                "rate_1h_pct": hourly_rate * 100.0,
                "mark": mark_raw,
                "next": None,
            }
        return out
    except Exception:
        return {}


def _okx_rate(inst_id: str) -> Optional[dict]:
    """OKX public funding-rate. Returns None on failure (never fabricates)."""
    data = get_json(
        "https://www.okx.com/api/v5/public/funding-rate",
        params={"instId": inst_id},
        timeout=4.0,
    )
    try:
        row = (data or {}).get("data", [])[0]
        rate_raw = _finite(row.get("fundingRate"))
        if rate_raw is None:
            return None
        return {"rate": rate_raw * 100.0, "next": row.get("fundingTime")}
    except Exception:
        return None


def get_funding_matrix() -> dict:
    """Full cross-exchange funding matrix (~60s cache). Real quotes only."""

    def build():
        b: Dict[str, dict] = {}
        y: Dict[str, dict] = {}
        hl: Dict[str, dict] = {}
        okx_map: Dict[str, Optional[dict]] = {}

        # Fetch all venues and OKX symbols concurrently with bounded timeouts (<5s cold).
        ex = ThreadPoolExecutor(max_workers=6)
        try:
            futs = {
                ex.submit(_binance_rates): ("binance", None),
                ex.submit(_bybit_rates): ("bybit", None),
                ex.submit(_hl_rates): ("hl", None),
            }
            for coin, mapping in SYMBOLS.items():
                futs[ex.submit(_okx_rate, mapping["okx"])] = ("okx", coin)
            try:
                for fut in as_completed(futs, timeout=4.8):
                    kind, coin = futs[fut]
                    try:
                        res = fut.result()
                    except Exception:
                        res = None
                    if kind == "binance" and isinstance(res, dict):
                        b = res
                    elif kind == "bybit" and isinstance(res, dict):
                        y = res
                    elif kind == "hl" and isinstance(res, dict):
                        hl = res
                    elif kind == "okx" and coin is not None:
                        okx_map[coin] = res
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)

        matrix = {}
        for coin, mapping in SYMBOLS.items():
            bn_row = b.get(mapping["binance"])
            by_row = y.get(mapping["bybit"])
            ok_row = okx_map.get(coin)
            hl_row = hl.get(mapping["hl"])

            rates = {
                "binance": {
                    "rate": round(bn_row["rate"], 4) if bn_row else None,
                    "mark": bn_row["mark"] if bn_row else None,
                    "real": bool(bn_row),
                },
                "bybit": {
                    "rate": round(by_row["rate"], 4) if by_row else None,
                    "mark": by_row["mark"] if by_row else None,
                    "real": bool(by_row),
                },
                "okx": {
                    "rate": round(ok_row["rate"], 4) if ok_row else None,
                    "mark": None,
                    "real": bool(ok_row),
                },
                "hyperliquid": {
                    "rate": round(hl_row["rate"], 4) if hl_row else None,
                    "rate_1h_pct": round(hl_row["rate_1h_pct"], 5) if hl_row else None,
                    "mark": hl_row["mark"] if hl_row else None,
                    "real": bool(hl_row),
                },
            }

            real_entries = [(venue, v["rate"]) for venue, v in rates.items() if v["real"] and v["rate"] is not None]
            real_count = len(real_entries)
            if real_entries:
                real_vals = [val for _, val in real_entries]
                avg = round(sum(real_vals) / real_count, 4)
                spread = round(max(real_vals) - min(real_vals), 4) if real_count >= 2 else 0.0
                best_long = min(real_entries, key=lambda x: x[1])[0] if real_count >= 2 else None
                best_short = max(real_entries, key=lambda x: x[1])[0] if real_count >= 2 else None
                bias = "SHORTS_PAY" if avg > 0 else ("LONGS_PAY" if avg < 0 else "NEUTRAL")
                annualized_pct = round(avg * 3.0 * 365.0, 2)
                arb_opportunity = bool(real_count >= 2 and spread > 0.02)
            else:
                avg = None
                spread = None
                best_long = None
                best_short = None
                bias = "UNAVAILABLE"
                annualized_pct = None
                arb_opportunity = False

            mark = (
                (bn_row or {}).get("mark")
                or (by_row or {}).get("mark")
                or (hl_row or {}).get("mark")
            )
            matrix[coin] = {
                "coin": coin,
                "rates": rates,
                "avg": avg,
                "spread": spread,
                "best_long_venue": best_long,
                "best_short_venue": best_short,
                "real_sources": real_count,
                "total_sources": len(rates),
                "mark": mark,
                "bias": bias,
                "annualized_pct": annualized_pct,
                "arb_opportunity": arb_opportunity,
            }
        return matrix

    return cached("funding_matrix", 60, build, default={})
