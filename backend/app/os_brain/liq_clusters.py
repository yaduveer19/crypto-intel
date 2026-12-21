"""Free No-Coinglass Liquidation Cluster Engine.

Combines:
(a) CEX estimated liquidation bands across 10x / 25x / 50x / 75x / 100x leverage tiers
    around live mid price weighted by Open Interest (honestly labeled `cex_estimated`).
(b) Hyperliquid public perp `metaAndAssetCtxs` hook (`hyperliquid_oi_model`) — never
    claims exact individual wallet liquidation walls unless queried directly.
(c) Recent realized liquidation prints from `app.intel.liquidations` when available.

30s TTL cache, parallel fetch with total timeout <= 4.0s, strictly finite floats.
"""
from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional, Sequence, Tuple

try:
    import httpx
except ImportError:  # pragma: no cover
    httpx = None

DEFAULT_LEVERAGE_TIERS: Tuple[int, ...] = (10, 25, 50, 75, 100)
# Realistic empirical share of retail/perp leverage distribution (sums to 1.0)
_TIER_WEIGHTS: Dict[int, float] = {
    10: 0.30,
    25: 0.28,
    50: 0.22,
    75: 0.12,
    100: 0.08,
}
_MAINTENANCE_MARGIN = 0.004  # ~0.4% typical Tier-1 perp MMR

_OFFLINE_REF: Dict[str, Tuple[float, float]] = {
    "BTCUSDT": (90000.0, 6_500_000_000.0),
    "ETHUSDT": (3200.0, 2_800_000_000.0),
    "SOLUSDT": (180.0, 950_000_000.0),
}

_CACHE_TTL_SEC = 30.0
_cache_lock = threading.Lock()
_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}

DISCLAIMER = (
    "Model-estimated liquidation bands derived from public Open Interest and leverage tiers "
    "(10x/25x/50x/75x/100x) plus realized forceOrder prints when live. Does NOT represent "
    "exact private exchange books or individual wallet liquidation walls."
)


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


def compute_estimated_clusters(
    mid_price: float,
    oi_usd: float,
    leverage_tiers: Sequence[int] = DEFAULT_LEVERAGE_TIERS,
    *,
    symbol: str = "BTCUSDT",
    source_label: str = "cex_estimated",
    recent_prints: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Pure offline-testable liquidation cluster band estimator."""
    sym = (symbol or "BTCUSDT").upper().strip()
    mid = max(0.0, _sf(mid_price, 0.0))
    oi = max(0.0, _sf(oi_usd, 0.0))
    dec = _price_decimals(mid) if mid > 0 else 2
    now_ms = int(time.time() * 1000)

    tiers = [int(t) for t in leverage_tiers if t and int(t) > 1]
    if not tiers:
        tiers = list(DEFAULT_LEVERAGE_TIERS)

    raw_weights = [float(_TIER_WEIGHTS.get(t, 1.0 / len(tiers))) for t in tiers]
    w_sum = sum(raw_weights) or 1.0
    norm_weights = [w / w_sum for w in raw_weights]

    # Allocate ~42% of active OI across modeled long & short bands near current price
    long_pool = oi * 0.21
    short_pool = oi * 0.21

    long_clusters: List[Dict[str, Any]] = []
    short_clusters: List[Dict[str, Any]] = []

    if mid > 0:
        for lev, w in zip(tiers, norm_weights):
            # Approximate isolated liquidation offset: (1/L) - MMR
            offset = max(0.004, min(0.25, (1.0 / lev) - _MAINTENANCE_MARGIN))
            long_px = mid * (1.0 - offset)
            short_px = mid * (1.0 + offset)
            usd_band = round(_sf(long_pool * w, 0.0), 0)
            usd_short_band = round(_sf(short_pool * w, 0.0), 0)
            long_clusters.append({
                "price": round(_sf(long_px, 0.0), dec),
                "usd": usd_band,
                "leverage_tier": f"{lev}x",
                "dist_pct": round(_sf(-offset * 100.0, 0.0), 2),
                "source": source_label,
            })
            short_clusters.append({
                "price": round(_sf(short_px, 0.0), dec),
                "usd": usd_short_band,
                "leverage_tier": f"{lev}x",
                "dist_pct": round(_sf(offset * 100.0, 0.0), 2),
                "source": source_label,
            })

    # Nearest magnets sorted by proximity to live mid price
    long_sorted = sorted(long_clusters, key=lambda c: abs(c["dist_pct"]))
    short_sorted = sorted(short_clusters, key=lambda c: abs(c["dist_pct"]))

    # Highest-density magnet within 5% takes precedence, else closest tier
    def _pick_magnet(items: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if not items:
            return None
        near = [c for c in items if abs(c["dist_pct"]) <= 5.0]
        pool = near if near else items
        return max(pool, key=lambda c: (c["usd"], -abs(c["dist_pct"])))

    total_long_usd = round(_sf(sum(c["usd"] for c in long_clusters), 0.0), 0)
    total_short_usd = round(_sf(sum(c["usd"] for c in short_clusters), 0.0), 0)

    return {
        "symbol": sym,
        "ts": now_ms,
        "mid_price": round(mid, dec),
        "oi_usd": round(oi, 0),
        "source_label": source_label,
        "long_clusters": long_sorted,
        "short_clusters": short_sorted,
        "nearest_long_magnet": _pick_magnet(long_sorted),
        "nearest_short_magnet": _pick_magnet(short_sorted),
        "total_long_cluster_usd": total_long_usd,
        "total_short_cluster_usd": total_short_usd,
        "recent_realized": recent_prints or {"live": False, "total_long_usd": 0.0, "total_short_usd": 0.0, "events": 0},
        "disclaimer": DISCLAIMER,
    }


def _fetch_binance_price_oi(sym: str) -> Optional[Tuple[float, float]]:
    if httpx is None:
        return None
    timeout = httpx.Timeout(connect=1.8, read=2.6, write=1.8, pool=1.8)
    try:
        r_px = httpx.get("https://fapi.binance.com/fapi/v1/ticker/price", params={"symbol": sym}, timeout=timeout)
        r_oi = httpx.get("https://fapi.binance.com/fapi/v1/openInterest", params={"symbol": sym}, timeout=timeout)
        r_px.raise_for_status()
        r_oi.raise_for_status()
        px = _sf((r_px.json() or {}).get("price"), 0.0)
        oi_qty = _sf((r_oi.json() or {}).get("openInterest"), 0.0)
        if px > 0 and oi_qty > 0:
            return px, px * oi_qty
    except Exception:
        return None
    return None


def _fetch_hyperliquid_ctx(sym: str) -> Optional[Tuple[float, float]]:
    if httpx is None:
        return None
    coin = sym.upper().replace("USDT", "").replace("USD", "")
    timeout = httpx.Timeout(connect=1.8, read=2.8, write=1.8, pool=1.8)
    try:
        r = httpx.post(
            "https://api.hyperliquid.xyz/info",
            json={"type": "metaAndAssetCtxs"},
            timeout=timeout,
            headers={"Content-Type": "application/json"},
        )
        r.raise_for_status()
        raw = r.json()
        if not isinstance(raw, list) or len(raw) < 2:
            return None
        universe = (raw[0] or {}).get("universe", []) if isinstance(raw[0], dict) else []
        ctxs = raw[1] if isinstance(raw[1], list) else []
        for meta, ctx in zip(universe, ctxs):
            if str((meta or {}).get("name") or "").upper() == coin:
                mark = _sf((ctx or {}).get("markPx") or (ctx or {}).get("midPx"), 0.0)
                oi_coins = _sf((ctx or {}).get("openInterest"), 0.0)
                if mark > 0 and oi_coins > 0:
                    return mark, mark * oi_coins
    except Exception:
        return None
    return None


def _get_recent_realized(sym: str) -> Dict[str, Any]:
    try:
        from app.intel.liquidations import get_liquidations
        data = get_liquidations(sym)
        if isinstance(data, dict):
            return {
                "live": bool(data.get("live", False)),
                "total_long_usd": _sf(data.get("total_long_usd"), 0.0, 0),
                "total_short_usd": _sf(data.get("total_short_usd"), 0.0, 0),
                "events": int(data.get("events") or 0),
                "magnet_score": _sf(data.get("magnet_score"), 50.0, 1),
                "largest": list(data.get("largest") or [])[:5],
                "note": str(data.get("note") or ""),
            }
    except Exception:
        pass
    return {"live": False, "total_long_usd": 0.0, "total_short_usd": 0.0, "events": 0}


def get_liq_clusters(symbol: str = "BTCUSDT", force_refresh: bool = False) -> Dict[str, Any]:
    """Fetch CEX + Hyperliquid OI contexts in parallel (<=4.0s, 30s TTL cache) and estimate clusters."""
    sym = (symbol or "BTCUSDT").upper().strip()
    if not sym.endswith("USDT") and not sym.endswith("USD"):
        sym += "USDT"

    now = time.time()
    with _cache_lock:
        if not force_refresh:
            hit = _cache.get(sym)
            if hit and (now - hit[0]) < _CACHE_TTL_SEC:
                out = dict(hit[1])
                out["cached"] = True
                return out

    bn_res: Optional[Tuple[float, float]] = None
    hl_res: Optional[Tuple[float, float]] = None
    realized = _get_recent_realized(sym)

    pool = ThreadPoolExecutor(max_workers=2)
    try:
        f_bn = pool.submit(_fetch_binance_price_oi, sym)
        f_hl = pool.submit(_fetch_hyperliquid_ctx, sym)
        for fut in as_completed([f_bn, f_hl], timeout=3.8):
            try:
                val = fut.result()
                if fut is f_bn and val:
                    bn_res = val
                elif fut is f_hl and val:
                    hl_res = val
            except Exception:
                continue
    except Exception:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    sources: List[str] = []
    if bn_res and hl_res:
        mid_price = bn_res[0]
        oi_usd = bn_res[1] + hl_res[1]
        source_label = "cex_estimated+hyperliquid_oi_model"
        sources = ["cex_estimated", "hyperliquid_oi_model"]
    elif hl_res:
        mid_price, oi_usd = hl_res
        source_label = "hyperliquid_oi_model"
        sources = ["hyperliquid_oi_model"]
    elif bn_res:
        mid_price, oi_usd = bn_res
        source_label = "cex_estimated"
        sources = ["cex_estimated"]
    else:
        mid_price, oi_usd = _OFFLINE_REF.get(sym, (100.0, 200_000_000.0))
        source_label = "offline_estimated"
        sources = ["offline_estimated"]

    result = compute_estimated_clusters(
        mid_price=mid_price,
        oi_usd=oi_usd,
        symbol=sym,
        source_label=source_label,
        recent_prints=realized,
    )
    result["sources"] = sources
    result["cached"] = False

    with _cache_lock:
        _cache[sym] = (time.time(), result)
    return dict(result)
