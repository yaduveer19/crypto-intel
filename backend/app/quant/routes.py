"""FastAPI router for quantitative analytics endpoints (`/api/quant/*`).

Non-blocking handlers with short TTL caching (30-60s) and strict NaN/Inf sanitization.
"""
import asyncio
import math
import time
from typing import Any, Dict, Tuple

from fastapi import APIRouter, Query

from app.quant.arbitrage import fetch_arbitrage_matrix
from app.quant.regime import fetch_and_compute_regime
from app.quant.risk import compute_risk_metrics

router = APIRouter(prefix="/api/quant", tags=["quant"])

_TTL_CACHE: Dict[str, Tuple[float, Any]] = {}
_TTL_LOCK = asyncio.Lock()


def _sanitize(obj: Any) -> Any:
    """Recursively replace NaN/Inf floats with None for strict JSON compliance."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: _sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize(v) for v in obj]
    return obj


async def _get_cached(key: str, ttl: float, loader) -> Any:
    now = time.monotonic()
    hit = _TTL_CACHE.get(key)
    if hit and (now - hit[0]) < ttl:
        return hit[1]
    async with _TTL_LOCK:
        hit = _TTL_CACHE.get(key)
        if hit and (time.monotonic() - hit[0]) < ttl:
            return hit[1]
        data = await loader()
        clean = _sanitize(data)
        _TTL_CACHE[key] = (time.monotonic(), clean)
        return clean


@router.get("/regime/{symbol}")
async def get_regime(
    symbol: str,
    timeframe: str = Query("1h", pattern=r"^(1m|3m|5m|15m|30m|1h|2h|4h|6h|12h|1d|1w)$"),
    limit: int = Query(200, ge=20, le=1000),
):
    """Market Regime & Volatility Lab snapshot for a symbol."""
    sym = symbol.upper().strip()
    key = f"regime:{sym}:{timeframe}:{limit}"
    return await _get_cached(
        key,
        ttl=45.0,
        loader=lambda: asyncio.to_thread(fetch_and_compute_regime, sym, timeframe, limit),
    )


@router.get("/risk-metrics")
async def get_risk_metrics():
    """Portfolio risk, BTC/ETH/SOL correlation & covariance, VaR/CVaR, and live SL buffers."""
    return await _get_cached(
        "risk_metrics",
        ttl=30.0,
        loader=lambda: asyncio.to_thread(compute_risk_metrics),
    )


@router.get("/arbitrage")
async def get_arbitrage():
    """Cross-exchange funding carry & basis matrix across Binance, Bybit, OKX, and Hyperliquid."""
    return await _get_cached(
        "arbitrage",
        ttl=45.0,
        loader=fetch_arbitrage_matrix,
    )
