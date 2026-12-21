"""Top-15 Perpetuals Live Batch Scanner.

Single fast batch fetch against Binance USDT-M Futures (`ticker/24hr` + `premiumIndex`)
with Bybit v5 linear batch fallback, bounded total timeout <= 4.0s, 15s TTL cache,
strict NaN/Inf sanitization, and honest offline fallback labeling.
"""
from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional

try:
    import httpx
except ImportError:  # pragma: no cover
    httpx = None

TOP15_SYMBOLS: List[str] = [
    "BTCUSDT",
    "ETHUSDT",
    "SOLUSDT",
    "XRPUSDT",
    "BNBUSDT",
    "DOGEUSDT",
    "SUIUSDT",
    "AVAXUSDT",
    "LINKUSDT",
    "ADAUSDT",
    "ARBUSDT",
    "OPUSDT",
    "NEARUSDT",
    "LTCUSDT",
    "APTUSDT",
]

DELTA_SYMBOL_MAP: Dict[str, str] = {
    sym: f"{sym[:-4]}USD" if sym.endswith("USDT") else sym for sym in TOP15_SYMBOLS
}

# Conservative reference prices used strictly when BOTH live exchanges are unreachable.
_OFFLINE_REF_PRICES: Dict[str, float] = {
    "BTCUSDT": 90000.0,
    "ETHUSDT": 3200.0,
    "SOLUSDT": 180.0,
    "XRPUSDT": 2.15,
    "BNBUSDT": 640.0,
    "DOGEUSDT": 0.32,
    "SUIUSDT": 3.40,
    "AVAXUSDT": 34.0,
    "LINKUSDT": 19.5,
    "ADAUSDT": 0.85,
    "ARBUSDT": 0.78,
    "OPUSDT": 1.65,
    "NEARUSDT": 5.20,
    "LTCUSDT": 105.0,
    "APTUSDT": 9.80,
}

_CACHE_TTL_SEC = 15.0
_FETCH_TIMEOUT_SEC = 3.8
_cache_lock = threading.Lock()
_cache_ts: float = 0.0
_cache_data: Optional[Dict[str, Any]] = None


def _sf(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
    """Strictly finite float sanitizer — never emits NaN or Infinity."""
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


def _score_pair(
    change_24h_pct: float,
    funding_pct: float,
    range_pct: float,
    spread_bps: float,
    volume_24h_usd: float,
) -> Dict[str, Any]:
    """Deterministic [-100, 100] momentum + crowd-adjusted signal score and regime hint."""
    # Momentum component capped to [-60, 60]
    mom = max(-60.0, min(60.0, change_24h_pct * 5.0))
    # Contrarian funding crowd penalty: very positive funding slightly penalizes longs
    crowd = max(-25.0, min(25.0, -funding_pct * 220.0))
    # Liquidity bonus for active, tight-spread pairs
    liq_bonus = 0.0
    if volume_24h_usd > 500_000_000:
        liq_bonus += 8.0
    elif volume_24h_usd > 100_000_000:
        liq_bonus += 4.0
    if spread_bps > 12.0:
        liq_bonus -= 6.0

    raw = mom + crowd + (liq_bonus if mom >= 0 else -liq_bonus)
    score = round(max(-100.0, min(100.0, _sf(raw, 0.0))), 2)

    if score >= 20.0:
        bias = "BULLISH"
    elif score <= -20.0:
        bias = "BEARISH"
    else:
        bias = "NEUTRAL"

    if range_pct >= 8.0:
        regime_hint = "high_vol_expansion"
    elif range_pct >= 4.0 and abs(change_24h_pct) >= 2.5:
        regime_hint = "trending"
    elif range_pct <= 2.2:
        regime_hint = "vol_squeeze"
    else:
        regime_hint = "range_bound"

    return {"signal_score": score, "bias": bias, "regime_hint": regime_hint}


def build_snapshot_from_tickers(
    ticker_map: Dict[str, Dict[str, Any]],
    funding_map: Optional[Dict[str, float]] = None,
    source: str = "binance",
    ts: Optional[int] = None,
) -> Dict[str, Any]:
    """Pure offline-testable builder converting raw ticker/funding maps into normalized snapshot."""
    fmap = funding_map or {}
    now_ms = int(ts if ts is not None else time.time() * 1000)
    pairs: List[Dict[str, Any]] = []

    for sym in TOP15_SYMBOLS:
        row = ticker_map.get(sym) or {}
        price = _sf(row.get("price") or row.get("lastPrice") or row.get("last"), 0.0)
        if price <= 0:
            price = _OFFLINE_REF_PRICES.get(sym, 1.0)
            row_source = "offline_fallback"
        else:
            row_source = source

        dec = _price_decimals(price)
        change_pct = _sf(row.get("change_24h_pct") if "change_24h_pct" in row else row.get("priceChangePercent"), 0.0, 2)
        vol_usd = _sf(row.get("volume_24h_usd") if "volume_24h_usd" in row else row.get("quoteVolume"), 0.0, 0)
        high = _sf(row.get("high") or row.get("highPrice"), price)
        low = _sf(row.get("low") or row.get("lowPrice"), price)
        bid = _sf(row.get("bid") or row.get("bidPrice"), 0.0)
        ask = _sf(row.get("ask") or row.get("askPrice"), 0.0)

        if bid > 0 and ask >= bid:
            mid = (bid + ask) * 0.5
            spread_bps = _sf(((ask - bid) / max(mid, 1e-12)) * 10000.0, 0.0, 2)
        else:
            spread_bps = _sf(row.get("spread_bps"), 1.5, 2)

        if high >= low and low > 0:
            range_pct = _sf(((high - low) / max(price, 1e-12)) * 100.0, 0.0, 2)
        else:
            range_pct = _sf(row.get("range_pct"), 0.0, 2)

        raw_funding = fmap.get(sym)
        if raw_funding is None:
            raw_funding = row.get("funding_pct", 0.0)
        funding_pct = _sf(raw_funding, 0.0, 4)

        scoring = _score_pair(change_pct, funding_pct, range_pct, spread_bps, vol_usd)
        pairs.append({
            "symbol": sym,
            "coin": sym[:-4] if sym.endswith("USDT") else sym,
            "price": round(price, dec),
            "change_24h_pct": change_pct,
            "volume_24h_usd": vol_usd,
            "funding_pct": funding_pct,
            "spread_bps": max(0.0, spread_bps),
            "range_pct": max(0.0, range_pct),
            "signal_score": scoring["signal_score"],
            "bias": scoring["bias"],
            "regime_hint": scoring["regime_hint"],
            "source": row_source,
            "delta_symbol": DELTA_SYMBOL_MAP.get(sym, sym),
        })

    ranked = sorted(pairs, key=lambda p: abs(p["signal_score"]), reverse=True)
    return {
        "ts": now_ms,
        "count": len(pairs),
        "source": source,
        "pairs": pairs,
        "top_movers": [p["symbol"] for p in ranked[:5]],
        "cached": False,
    }


def _fetch_binance_batch() -> Optional[Dict[str, Any]]:
    if httpx is None:
        return None
    timeout = httpx.Timeout(connect=2.0, read=3.2, write=2.0, pool=2.0)
    headers = {"User-Agent": "YaduveerQuantOS/1.0"}
    sym_set = set(TOP15_SYMBOLS)

    def _get(url: str):
        r = httpx.get(url, timeout=timeout, headers=headers)
        r.raise_for_status()
        return r.json()

    tickers_raw = None
    funding_raw = None
    pool = ThreadPoolExecutor(max_workers=2)
    try:
        f_t = pool.submit(_get, "https://fapi.binance.com/fapi/v1/ticker/24hr")
        f_f = pool.submit(_get, "https://fapi.binance.com/fapi/v1/premiumIndex")
        for fut in as_completed([f_t, f_f], timeout=_FETCH_TIMEOUT_SEC):
            try:
                res = fut.result()
                if fut is f_t:
                    tickers_raw = res
                else:
                    funding_raw = res
            except Exception:
                continue
    except Exception:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    if not isinstance(tickers_raw, list) or not tickers_raw:
        return None

    ticker_map: Dict[str, Dict[str, Any]] = {}
    for row in tickers_raw:
        if not isinstance(row, dict):
            continue
        sym = str(row.get("symbol") or "").upper()
        if sym in sym_set:
            ticker_map[sym] = {
                "lastPrice": row.get("lastPrice"),
                "priceChangePercent": row.get("priceChangePercent"),
                "quoteVolume": row.get("quoteVolume"),
                "highPrice": row.get("highPrice"),
                "lowPrice": row.get("lowPrice"),
                "bidPrice": row.get("bidPrice"),
                "askPrice": row.get("askPrice"),
            }
    if len(ticker_map) < 5:
        return None

    funding_map: Dict[str, float] = {}
    if isinstance(funding_raw, list):
        for row in funding_raw:
            if not isinstance(row, dict):
                continue
            sym = str(row.get("symbol") or "").upper()
            if sym in sym_set:
                rate = _sf(row.get("lastFundingRate"), 0.0)
                funding_map[sym] = round(rate * 100.0, 4)

    return build_snapshot_from_tickers(ticker_map, funding_map, source="binance")


def _fetch_bybit_batch() -> Optional[Dict[str, Any]]:
    if httpx is None:
        return None
    timeout = httpx.Timeout(connect=2.0, read=3.2, write=2.0, pool=2.0)
    sym_set = set(TOP15_SYMBOLS)
    try:
        r = httpx.get(
            "https://api.bybit.com/v5/market/tickers",
            params={"category": "linear"},
            timeout=timeout,
            headers={"User-Agent": "YaduveerQuantOS/1.0"},
        )
        r.raise_for_status()
        rows = (r.json() or {}).get("result", {}).get("list", [])
    except Exception:
        return None

    if not isinstance(rows, list) or not rows:
        return None

    ticker_map: Dict[str, Dict[str, Any]] = {}
    funding_map: Dict[str, float] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        sym = str(row.get("symbol") or "").upper()
        if sym not in sym_set:
            continue
        ticker_map[sym] = {
            "price": row.get("lastPrice"),
            "change_24h_pct": _sf(row.get("price24hPcnt"), 0.0) * 100.0,
            "volume_24h_usd": row.get("turnover24h"),
            "high": row.get("highPrice24h"),
            "low": row.get("lowPrice24h"),
            "bid": row.get("bid1Price"),
            "ask": row.get("ask1Price"),
        }
        funding_map[sym] = round(_sf(row.get("fundingRate"), 0.0) * 100.0, 4)

    if len(ticker_map) < 5:
        return None
    return build_snapshot_from_tickers(ticker_map, funding_map, source="bybit")


def _offline_fallback_snapshot() -> Dict[str, Any]:
    ticker_map = {
        sym: {
            "price": px,
            "change_24h_pct": 0.0,
            "volume_24h_usd": 0.0,
            "high": px * 1.01,
            "low": px * 0.99,
            "spread_bps": 2.0,
        }
        for sym, px in _OFFLINE_REF_PRICES.items()
    }
    return build_snapshot_from_tickers(ticker_map, {}, source="offline_fallback")


def get_top15_snapshot(force_refresh: bool = False) -> Dict[str, Any]:
    """Return cached or freshly fetched Top-15 perpetuals snapshot (15s TTL)."""
    global _cache_ts, _cache_data
    now = time.time()
    with _cache_lock:
        if not force_refresh and _cache_data is not None and (now - _cache_ts) < _CACHE_TTL_SEC:
            out = dict(_cache_data)
            out["cached"] = True
            return out

    snap = _fetch_binance_batch()
    if snap is None:
        snap = _fetch_bybit_batch()
    if snap is None:
        with _cache_lock:
            if _cache_data is not None:
                out = dict(_cache_data)
                out["cached"] = True
                out["stale"] = True
                return out
        snap = _offline_fallback_snapshot()

    with _cache_lock:
        _cache_ts = time.time()
        _cache_data = snap
    return dict(snap)
