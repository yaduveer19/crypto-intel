"""Funding Carry & Cross-Exchange Basis Arbitrage Matrix.

Fetches REAL live perpetual funding rates & mark prices concurrently from:
- Binance Futures (`GET /fapi/v1/premiumIndex`)
- Bybit Linear Perps (`GET /v5/market/tickers?category=linear`)
- OKX Perpetual Swaps (`GET /api/v5/public/funding-rate`)
- Hyperliquid (`POST https://api.hyperliquid.xyz/info`, `{"type":"metaAndAssetCtxs"}`)

NEVER fabricates venue multipliers. Unavailable venues are explicitly marked
with `real: false` and `null` rates/marks. Hyperliquid 1h funding rates are
normalized to 8h equivalents for apples-to-apples comparison.
"""
import asyncio
import math
import time
from typing import Any, Dict, List, Optional

import httpx

DEFAULT_COINS = ["BTC", "ETH", "SOL", "BNB", "XRP", "DOGE", "AVAX", "LINK", "ARB", "OP", "SUI"]
VENUES = ["binance", "bybit", "okx", "hyperliquid"]


def _safe_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        f = float(val)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _null_venue() -> Dict[str, Any]:
    return {"rate_pct": None, "rate_bps_8h": None, "mark": None, "basis_bps": None, "real": False}


async def _fetch_binance_spot(client: httpx.AsyncClient, coins: List[str]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    try:
        resp = await client.get("https://api.binance.com/api/v3/ticker/price")
        resp.raise_for_status()
        wanted = {f"{c}USDT": c for c in coins}
        for row in resp.json():
            sym = row.get("symbol", "")
            if sym in wanted:
                p = _safe_float(row.get("price"))
                if p and p > 0:
                    out[wanted[sym]] = p
    except Exception:
        pass
    return out


async def _fetch_binance_funding(client: httpx.AsyncClient, coins: List[str]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    try:
        resp = await client.get("https://fapi.binance.com/fapi/v1/premiumIndex")
        resp.raise_for_status()
        wanted = {f"{c}USDT": c for c in coins}
        for row in resp.json():
            sym = row.get("symbol", "")
            if sym in wanted:
                coin = wanted[sym]
                rate = _safe_float(row.get("lastFundingRate"))
                mark = _safe_float(row.get("markPrice"))
                if rate is not None:
                    out[coin] = {
                        "rate_pct": round(rate * 100.0, 5),
                        "rate_bps_8h": round(rate * 10000.0, 3),
                        "mark": round(mark, 6) if mark is not None else None,
                        "real": True,
                    }
    except Exception:
        pass
    return out


async def _fetch_bybit_funding(client: httpx.AsyncClient, coins: List[str]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    try:
        resp = await client.get("https://api.bybit.com/v5/market/tickers", params={"category": "linear"})
        resp.raise_for_status()
        data = resp.json().get("result", {}).get("list", [])
        wanted = {f"{c}USDT": c for c in coins}
        for row in data:
            sym = row.get("symbol", "")
            if sym in wanted:
                coin = wanted[sym]
                rate = _safe_float(row.get("fundingRate"))
                mark = _safe_float(row.get("markPrice"))
                if rate is not None:
                    out[coin] = {
                        "rate_pct": round(rate * 100.0, 5),
                        "rate_bps_8h": round(rate * 10000.0, 3),
                        "mark": round(mark, 6) if mark is not None else None,
                        "real": True,
                    }
    except Exception:
        pass
    return out


async def _fetch_okx_coin(client: httpx.AsyncClient, coin: str) -> tuple[str, Optional[Dict[str, Any]]]:
    inst_id = f"{coin}-USDT-SWAP"
    try:
        r_fund, r_mark = await asyncio.gather(
            client.get("https://www.okx.com/api/v5/public/funding-rate", params={"instId": inst_id}),
            client.get("https://www.okx.com/api/v5/public/mark-price", params={"instType": "SWAP", "instId": inst_id}),
            return_exceptions=True,
        )
        rate = None
        if not isinstance(r_fund, Exception) and r_fund.status_code == 200:
            rows = r_fund.json().get("data") or []
            if rows:
                rate = _safe_float(rows[0].get("fundingRate"))
        mark = None
        if not isinstance(r_mark, Exception) and r_mark.status_code == 200:
            rows = r_mark.json().get("data") or []
            if rows:
                mark = _safe_float(rows[0].get("markPx"))
        if rate is not None:
            return coin, {
                "rate_pct": round(rate * 100.0, 5),
                "rate_bps_8h": round(rate * 10000.0, 3),
                "mark": round(mark, 6) if mark is not None else None,
                "real": True,
            }
    except Exception:
        pass
    return coin, None


async def _fetch_okx_funding(client: httpx.AsyncClient, coins: List[str]) -> Dict[str, Dict[str, Any]]:
    results = await asyncio.gather(*[_fetch_okx_coin(client, c) for c in coins], return_exceptions=True)
    out: Dict[str, Dict[str, Any]] = {}
    for item in results:
        if isinstance(item, tuple) and item[1] is not None:
            out[item[0]] = item[1]
    return out


async def _fetch_hyperliquid_funding(client: httpx.AsyncClient, coins: List[str]) -> Dict[str, Dict[str, Any]]:
    """Fetch REAL Hyperliquid funding & mark prices via POST /info metaAndAssetCtxs.
    Hyperliquid funding is paid hourly (1h rate); normalized to 8h (*8) for comparison."""
    out: Dict[str, Dict[str, Any]] = {}
    try:
        resp = await client.post(
            "https://api.hyperliquid.xyz/info",
            json={"type": "metaAndAssetCtxs"},
        )
        resp.raise_for_status()
        payload = resp.json()
        if not isinstance(payload, list) or len(payload) < 2:
            return out
        universe = payload[0].get("universe", []) if isinstance(payload[0], dict) else []
        ctxs = payload[1] if isinstance(payload[1], list) else []
        wanted = set(coins)
        for asset, ctx in zip(universe, ctxs):
            name = str(asset.get("name", "")).upper()
            if name not in wanted or not isinstance(ctx, dict):
                continue
            rate_1h = _safe_float(ctx.get("funding"))
            mark = _safe_float(ctx.get("markPx")) or _safe_float(ctx.get("oraclePx"))
            if rate_1h is not None:
                rate_8h = rate_1h * 8.0
                out[name] = {
                    "rate_pct": round(rate_8h * 100.0, 5),
                    "rate_bps_8h": round(rate_8h * 10000.0, 3),
                    "rate_1h_pct": round(rate_1h * 100.0, 5),
                    "mark": round(mark, 6) if mark is not None else None,
                    "real": True,
                }
    except Exception:
        pass
    return out


def build_arbitrage_matrix(
    coins: List[str],
    spot_map: Dict[str, float],
    venue_maps: Dict[str, Dict[str, Dict[str, Any]]],
) -> Dict[str, Any]:
    """Pure function assembling arbitrage carry matrix strictly from real venue records."""
    pairs = []
    for coin in coins:
        spot = _safe_float(spot_map.get(coin))
        venues_out: Dict[str, Dict[str, Any]] = {}
        real_rates: Dict[str, float] = {}

        for v in VENUES:
            raw = (venue_maps.get(v) or {}).get(coin)
            if raw and raw.get("real") is True and raw.get("rate_bps_8h") is not None:
                entry = dict(raw)
                mark = _safe_float(entry.get("mark"))
                if spot and spot > 0 and mark and mark > 0:
                    entry["basis_bps"] = round(((mark - spot) / spot) * 10000.0, 2)
                else:
                    entry["basis_bps"] = None
                venues_out[v] = entry
                real_rates[v] = float(entry["rate_bps_8h"])
            else:
                venues_out[v] = _null_venue()

        if len(real_rates) >= 2:
            best_long_venue = min(real_rates, key=lambda k: real_rates[k])
            best_short_venue = max(real_rates, key=lambda k: real_rates[k])
            spread_bps_8h = round(real_rates[best_short_venue] - real_rates[best_long_venue], 3)
            # 3 funding intervals/day * 365 days = 1095 intervals/year; 1 bps = 0.01%
            annualized_carry_pct = round(spread_bps_8h * 0.01 * 3.0 * 365.0, 2)
        else:
            best_long_venue = None
            best_short_venue = None
            spread_bps_8h = None
            annualized_carry_pct = None

        pairs.append({
            "coin": coin,
            "spot_price": round(spot, 6) if spot is not None else None,
            "best_long_venue": best_long_venue,
            "best_short_venue": best_short_venue,
            "spread_bps_8h": spread_bps_8h,
            "annualized_carry_pct": annualized_carry_pct,
            "real_venue_count": len(real_rates),
            "venues": venues_out,
        })

    # Sort descending by annualized carry (None last)
    pairs.sort(key=lambda p: (p["annualized_carry_pct"] is not None, p["annualized_carry_pct"] or 0.0), reverse=True)
    return {
        "ts": int(time.time() * 1000),
        "venue_status": {v: bool(venue_maps.get(v)) for v in VENUES},
        "pairs": pairs,
    }


async def fetch_arbitrage_matrix(coins: Optional[List[str]] = None) -> Dict[str, Any]:
    """Fetch real funding rates across Binance, Bybit, OKX, and Hyperliquid concurrently (<4.5s cap)."""
    target_coins = [c.upper().strip() for c in (coins or DEFAULT_COINS)]
    headers = {"User-Agent": "CryptoIntel-Quant/1.0"}
    timeout = httpx.Timeout(connect=2.0, read=3.0, write=2.0, pool=2.0)

    async def _bounded(coro, limit_sec: float = 3.8):
        try:
            return await asyncio.wait_for(coro, timeout=limit_sec)
        except Exception:
            return {}

    async with httpx.AsyncClient(timeout=timeout, headers=headers) as client:
        spot_res, binance_res, bybit_res, okx_res, hl_res = await asyncio.gather(
            _bounded(_fetch_binance_spot(client, target_coins)),
            _bounded(_fetch_binance_funding(client, target_coins)),
            _bounded(_fetch_bybit_funding(client, target_coins)),
            _bounded(_fetch_okx_funding(client, target_coins)),
            _bounded(_fetch_hyperliquid_funding(client, target_coins)),
        )

    spot_map = spot_res if isinstance(spot_res, dict) else {}
    venue_maps = {
        "binance": binance_res if isinstance(binance_res, dict) else {},
        "bybit": bybit_res if isinstance(bybit_res, dict) else {},
        "okx": okx_res if isinstance(okx_res, dict) else {},
        "hyperliquid": hl_res if isinstance(hl_res, dict) else {},
    }
    return build_arbitrage_matrix(target_coins, spot_map, venue_maps)
