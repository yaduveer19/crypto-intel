"""Hyperliquid client — uses hyperliquid-python-sdk for REST data.
Live WS handled by hl_bridge.py (port 8765) for isolated operation."""

import logging
import time
from typing import List, Optional
from app.exchange.base import ExchangeError

logger = logging.getLogger(__name__)

try:
    from hyperliquid.info import Info
    HAS_HL = True
except ImportError:
    HAS_HL = False

_INTERVAL_MS = {
    "1m": 60_000,
    "3m": 180_000,
    "5m": 300_000,
    "15m": 900_000,
    "30m": 1_800_000,
    "1h": 3_600_000,
    "2h": 7_200_000,
    "4h": 14_400_000,
    "6h": 21_600_000,
    "12h": 43_200_000,
    "1d": 86_400_000,
}


def _normalize_book_sides(levels: list, limit: int):
    """Hyperliquid l2Book returns [bids, asks]. Verify order defensively."""
    if not isinstance(levels, list) or len(levels) < 2:
        return [], []
    side0 = [[float(x["px"]), float(x.get("sz") or x.get("szi") or 0)] for x in (levels[0] or [])[:limit]]
    side1 = [[float(x["px"]), float(x.get("sz") or x.get("szi") or 0)] for x in (levels[1] or [])[:limit]]
    if side0 and side1 and side0[0][0] > side1[0][0]:
        return side1, side0
    return side0, side1


def _parse_meta_ctxs(raw) -> tuple[list, list]:
    """Handle Hyperliquid meta_and_asset_ctxs() list shape [meta_dict, asset_ctxs_list]."""
    if isinstance(raw, list) and len(raw) >= 2:
        meta = (raw[0] or {}).get("universe", []) if isinstance(raw[0], dict) else []
        ctxs = raw[1] if isinstance(raw[1], list) else []
        return meta, ctxs
    if isinstance(raw, dict):
        return (raw.get("meta", {}) or {}).get("universe", []), raw.get("assetCtxs", []) or []
    return [], []


class HyperliquidClient:
    BASE_URL = "https://api.hyperliquid.xyz"

    def __init__(self):
        if not HAS_HL:
            logger.warning("[hl] hyperliquid-python-sdk not installed")
            self.info = None
        else:
            try:
                self.info = Info(self.BASE_URL, skip_ws=True)
            except Exception as e:
                logger.warning(f"[hl] init error: {e}")
                self.info = None

    @staticmethod
    def _to_coin(symbol: str) -> str:
        return symbol.upper().replace("USDT", "").replace("USD", "")

    def get_klines(self, symbol: str, timeframe: str = "1m", limit: int = 100) -> List[dict]:
        if not self.info:
            raise ExchangeError("Hyperliquid SDK unavailable")
        try:
            interval_ms = _INTERVAL_MS.get(timeframe, 60_000)
            end_ms = int(time.time() * 1000)
            start_ms = end_ms - interval_ms * max(int(limit), 1)
            candles = self.info.candles_snapshot(
                self._to_coin(symbol), interval=timeframe, startTime=start_ms, endTime=end_ms
            )
            if not isinstance(candles, list):
                return []
            return [
                {
                    "time": int(c["t"] / 1000),
                    "open": float(c["o"]),
                    "high": float(c["h"]),
                    "low": float(c["l"]),
                    "close": float(c["c"]),
                    "volume": float(c["v"]),
                    "exchange": "hyperliquid",
                }
                for c in candles[-limit:]
            ]
        except Exception as e:
            raise ExchangeError(f"Hyperliquid klines: {e}")

    def get_orderbook(self, symbol: str, limit: int = 20) -> Optional[dict]:
        if not self.info:
            return None
        try:
            ob = self.info.l2_snapshot(self._to_coin(symbol))
            bids, asks = _normalize_book_sides((ob or {}).get("levels", []), limit)
            if not bids and not asks:
                return None
            return {
                "symbol": symbol,
                "exchange": "hyperliquid",
                "bids": bids,
                "asks": asks,
                "timestamp": int(time.time()),
            }
        except Exception as e:
            logger.warning(f"[hl] orderbook error: {e}")
            return None

    def get_funding_rate(self, symbol: str) -> Optional[dict]:
        if not self.info:
            return None
        try:
            meta, asset_ctxs = _parse_meta_ctxs(self.info.meta_and_asset_ctxs())
            coin = self._to_coin(symbol)
            for i, asset in enumerate(meta):
                if asset.get("name") == coin and i < len(asset_ctxs):
                    funding = asset_ctxs[i].get("funding")
                    if funding is None:
                        return None
                    return {
                        "symbol": symbol,
                        "exchange": "hyperliquid",
                        "rate": float(funding),
                        "timestamp": int(time.time()),
                    }
        except Exception as e:
            logger.warning(f"[hl] funding error: {e}")
        return None

    def get_ticker(self, symbol: str) -> Optional[dict]:
        if not self.info:
            return None
        try:
            meta, asset_ctxs = _parse_meta_ctxs(self.info.meta_and_asset_ctxs())
            coin = self._to_coin(symbol)
            for i, asset in enumerate(meta):
                if asset.get("name") == coin and i < len(asset_ctxs):
                    ac = asset_ctxs[i]
                    mark = float(ac.get("markPx") or ac.get("midPx") or 0)
                    mid = float(ac.get("midPx") or mark or 0)
                    impact = ac.get("impactPxs") or []
                    bid = float(impact[0]) if len(impact) >= 2 and impact[0] else mid * 0.9999
                    ask = float(impact[1]) if len(impact) >= 2 and impact[1] else mid * 1.0001
                    prev = float(ac.get("prevDayPx") or 0)
                    pct = ((mark / prev - 1.0) * 100.0) if (mark > 0 and prev > 0) else None
                    return {
                        "symbol": symbol,
                        "last": mark,
                        "bid": bid,
                        "ask": ask,
                        "volume": float(ac.get("dayNtlVlm") or 0),
                        "percentage": round(pct, 2) if pct is not None else None,
                        "exchange": "hyperliquid",
                    }
        except Exception as e:
            logger.warning(f"[hl] ticker error: {e}")
        return None

    def get_recent_trades(self, symbol: str, limit: int = 100) -> List[dict]:
        if not self.info:
            return []
        try:
            trades = self.info.post("/info", {"type": "recentTrades", "coin": self._to_coin(symbol)})
            if not isinstance(trades, list):
                return []
            out = []
            for t in trades[-limit:]:
                side_raw = str(t.get("side", "B")).upper()
                out.append({
                    "time": int((t.get("time") or time.time() * 1000) / 1000),
                    "price": float(t["px"]),
                    "amount": float(t["sz"]),
                    "side": "BUY" if side_raw in ("B", "BUY") else "SELL",
                    "exchange": "hyperliquid",
                })
            return out
        except Exception as e:
            logger.warning(f"[hl] trades error: {e}")
            return []
