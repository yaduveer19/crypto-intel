"""Multi-exchange aggregator — normalizes data from all exchanges,
performs real multi-exchange failover (Binance -> Bybit -> OKX -> Hyperliquid),
tracks dynamic live/simulated status (reverts on failure), and maintains a
rolling oldest-first orderbook snapshot ring buffer."""

from collections import deque
import logging
import random
import threading
import time
from typing import Dict, List, Optional, Any

from app.exchange.base import UnifiedExchange, ExchangeError
from app.exchange.hyperliquid_client import HyperliquidClient
from app.exchange.live_ws import create_live_ws

logger = logging.getLogger(__name__)

ALL_EXCHANGES = ["binance", "bybit", "okx", "deribit", "hyperliquid"]
FAILOVER_CHAIN = ["binance", "bybit", "okx", "hyperliquid"]
PRIMARY_EXCHANGE = "binance"
LIVE_STALE_SECONDS = 45.0
OB_HISTORY_LEN = 30

_FALLBACK_BASES = {"BTCUSDT": 67500.0, "ETHUSDT": 3450.0, "SOLUSDT": 145.0}


class ExchangeAggregator:
    def __init__(self):
        self._rest_clients: Dict[str, UnifiedExchange] = {}
        self._hl = HyperliquidClient()
        self._live_ws: Dict[str, Any] = {}
        self._latest = {
            "trades": {},
            "orderbook": {},
            "bookTicker": {},
            "cvd": {},
        }
        self._ob_history: Dict[str, deque] = {}
        self._exchange_health: Dict[str, Dict[str, Any]] = {
            ex: {"ok": False, "last_ok": 0.0, "last_error": None} for ex in ALL_EXCHANGES
        }
        self._lock = threading.Lock()
        self._ws_started = False
        self._last_live_ts = 0.0
        self._last_source = "simulated"
        self._mode = "simulated"

    # ── REST access ──────────────────────────────────────────
    def _rest(self, exchange: str) -> Optional[UnifiedExchange]:
        if exchange == "hyperliquid":
            return None
        if exchange not in self._rest_clients:
            try:
                self._rest_clients[exchange] = UnifiedExchange(exchange)
            except Exception as e:
                logger.warning(f"[agg] {exchange} init failed: {e}")
                return None
        return self._rest_clients.get(exchange)

    def _chain(self, exchange: Optional[str]) -> List[str]:
        if exchange:
            return [exchange] + [ex for ex in FAILOVER_CHAIN if ex != exchange]
        return list(FAILOVER_CHAIN)

    def _record_success(self, exchange: str):
        now = time.time()
        with self._lock:
            self._last_live_ts = now
            self._last_source = exchange
            self._mode = "live"
            self._exchange_health[exchange] = {"ok": True, "last_ok": now, "last_error": None}

    def _record_failure(self, exchange: str, err: Any):
        now = time.time()
        with self._lock:
            h = self._exchange_health.setdefault(exchange, {"ok": False, "last_ok": 0.0, "last_error": None})
            h["ok"] = False
            h["last_error"] = str(err)[:160]
            if now - self._last_live_ts > LIVE_STALE_SECONDS:
                self._mode = "simulated"
                self._last_source = "simulated"

    def _record_ob_snapshot(self, symbol: str, ob: dict):
        if not ob or not ob.get("bids") or not ob.get("asks"):
            return
        snap = {
            "time": int(ob.get("timestamp") or time.time()),
            "bids": ob["bids"],
            "asks": ob["asks"],
            "exchange": ob.get("exchange", "unknown"),
        }
        with self._lock:
            buf = self._ob_history.setdefault(symbol, deque(maxlen=OB_HISTORY_LEN))
            buf.append(snap)

    def get_ob_history(self, symbol: str) -> List[dict]:
        """Return rolling orderbook snapshots sorted oldest-first."""
        with self._lock:
            buf = list(self._ob_history.get(symbol, ()))
        if buf:
            return sorted(buf, key=lambda s: s["time"])
        return []

    def get_klines(self, symbol: str, exchange: Optional[str] = None, timeframe: str = "1m", limit: int = 100) -> List[dict]:
        for ex in self._chain(exchange):
            try:
                if ex == "hyperliquid":
                    data = self._hl.get_klines(symbol, timeframe, limit)
                else:
                    client = self._rest(ex)
                    data = client.get_klines(symbol, timeframe, limit) if client else None
                if data:
                    self._record_success(ex)
                    return data
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] klines {ex} failed for {symbol}: {e}")
        return self._simulated_klines(symbol, limit, timeframe)

    def get_orderbook(self, symbol: str, exchange: Optional[str] = None, limit: int = 20) -> dict:
        for ex in self._chain(exchange):
            try:
                if ex == "hyperliquid":
                    ob = self._hl.get_orderbook(symbol, limit)
                else:
                    client = self._rest(ex)
                    ob = client.get_orderbook(symbol, limit) if client else None
                if ob and ob.get("bids") and ob.get("asks"):
                    self._record_success(ex)
                    self._record_ob_snapshot(symbol, ob)
                    return ob
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] orderbook {ex} failed for {symbol}: {e}")
        sim_ob = self._simulated_orderbook(symbol)
        self._record_ob_snapshot(symbol, sim_ob)
        return sim_ob

    def get_funding_rate(self, symbol: str, exchange: Optional[str] = None) -> Optional[dict]:
        for ex in self._chain(exchange):
            try:
                if ex == "hyperliquid":
                    f = self._hl.get_funding_rate(symbol)
                else:
                    client = self._rest(ex)
                    f = client.get_funding_rate(symbol) if client else None
                if f and f.get("rate") is not None:
                    self._record_success(ex)
                    return f
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] funding {ex} failed for {symbol}: {e}")
        return {"symbol": symbol, "exchange": "simulated", "rate": None, "timestamp": int(time.time())}

    def get_open_interest(self, symbol: str, exchange: Optional[str] = None) -> Optional[dict]:
        for ex in self._chain(exchange):
            if ex == "hyperliquid":
                continue
            try:
                client = self._rest(ex)
                if client:
                    oi = client.get_open_interest(symbol)
                    if oi and oi.get("oi") is not None:
                        self._record_success(ex)
                        return oi
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] OI {ex} failed for {symbol}: {e}")
        return {"symbol": symbol, "exchange": "simulated", "oi": 0, "oi_value": 0, "timestamp": int(time.time())}

    def get_recent_trades(self, symbol: str, exchange: Optional[str] = None, limit: int = 100) -> List[dict]:
        for ex in self._chain(exchange):
            try:
                if ex == "hyperliquid":
                    t = self._hl.get_recent_trades(symbol, limit)
                else:
                    client = self._rest(ex)
                    t = client.get_recent_trades(symbol, limit) if client else None
                if t:
                    self._record_success(ex)
                    return t
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] trades {ex} failed for {symbol}: {e}")
        return self._simulated_trades(symbol, limit)

    def get_ticker(self, symbol: str, exchange: Optional[str] = None) -> Optional[dict]:
        for ex in self._chain(exchange):
            try:
                if ex == "hyperliquid":
                    t = self._hl.get_ticker(symbol)
                else:
                    client = self._rest(ex)
                    t = client.get_ticker(symbol) if client else None
                if t and t.get("last"):
                    self._record_success(ex)
                    return t
            except Exception as e:
                self._record_failure(ex, e)
                logger.warning(f"[agg] ticker {ex} failed for {symbol}: {e}")
        base = _FALLBACK_BASES.get(symbol, 100.0)
        return {
            "symbol": symbol,
            "last": base,
            "bid": round(base * 0.9998, 2),
            "ask": round(base * 1.0002, 2),
            "volume": 0.0,
            "percentage": None,
            "exchange": "simulated",
        }

    # ── Live WS ingestion ─────────────────────────────────────
    def start_live_streams(self, symbols: List[str]):
        if self._ws_started:
            return
        self._ws_started = True
        for exchange in ["binance", "bybit", "okx", "deribit"]:
            for symbol in symbols[:2]:
                key = f"{exchange}:{symbol}"
                try:
                    ws = create_live_ws(exchange, symbol, {
                        "trades": lambda p, k=key: self._on_trade(k, p),
                        "orderbook": lambda p, k=key: self._on_orderbook(k, p),
                        "bookTicker": lambda p, k=key: self._on_bookticker(k, p),
                    })
                    if ws:
                        ws.start()
                        self._live_ws[key] = ws
                        logger.info(f"[agg] live WS started: {key}")
                except Exception as e:
                    logger.warning(f"[agg] live WS start failed {key}: {e}")

    def stop_live_streams(self):
        for ws in self._live_ws.values():
            try:
                ws.stop()
            except Exception:
                pass
        self._live_ws.clear()
        self._ws_started = False

    def _on_trade(self, key: str, payload: dict):
        ex, symbol = key.split(":", 1)
        self._record_success(ex)
        with self._lock:
            self._latest["trades"][key] = payload
            side_mult = 1.0 if payload["side"] == "BUY" else -1.0
            delta = payload["price"] * payload["amount"] * side_mult
            self._latest["cvd"][symbol] = self._latest["cvd"].get(symbol, 0.0) + delta

    def _on_orderbook(self, key: str, payload: dict):
        ex, symbol = key.split(":", 1)
        self._record_success(ex)
        with self._lock:
            self._latest["orderbook"][key] = payload
        self._record_ob_snapshot(symbol, payload)

    def _on_bookticker(self, key: str, payload: dict):
        ex = key.split(":", 1)[0]
        self._record_success(ex)
        with self._lock:
            self._latest["bookTicker"][key] = payload

    def get_latest(self, kind: str, exchange: str, symbol: str) -> Optional[dict]:
        with self._lock:
            return self._latest.get(kind, {}).get(f"{exchange}:{symbol}")

    def get_cvd(self, symbol: str) -> float:
        with self._lock:
            return self._latest["cvd"].get(symbol, 0.0)

    # ── Mode & status ─────────────────────────────────────────
    def get_mode(self) -> str:
        with self._lock:
            if self._last_live_ts and (time.time() - self._last_live_ts <= LIVE_STALE_SECONDS):
                return "live"
            self._mode = "simulated"
            return "simulated"

    def get_last_source(self) -> str:
        with self._lock:
            if self._last_live_ts and (time.time() - self._last_live_ts <= LIVE_STALE_SECONDS):
                return self._last_source
            return "simulated"

    def get_status(self) -> dict:
        mode = self.get_mode()
        with self._lock:
            active_ws_ex = {k.split(":")[0] for k in self._live_ws}
            health = {ex: dict(info) for ex, info in self._exchange_health.items()}
            last_live_ts = self._last_live_ts
        return {
            "mode": mode,
            "last_live_ts": int(last_live_ts * 1000) if last_live_ts else None,
            "failover_chain": FAILOVER_CHAIN,
            "exchanges": {
                "binance": {"live_ws": "binance" in active_ws_ex, **health.get("binance", {})},
                "bybit": {"live_ws": "bybit" in active_ws_ex, **health.get("bybit", {})},
                "okx": {"live_ws": "okx" in active_ws_ex, **health.get("okx", {})},
                "deribit": {"live_ws": "deribit" in active_ws_ex, **health.get("deribit", {})},
                "hyperliquid": {"live_ws": False, "note": "via hl_bridge on :8765", **health.get("hyperliquid", {})},
            },
        }

    # ── Simulated fallbacks (dashboard never blank) ───────────
    def _simulated_klines(self, symbol: str, limit: int, timeframe: str = "1m") -> List[dict]:
        step_sec = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}.get(timeframe, 60)
        base = _FALLBACK_BASES.get(symbol, 100.0)
        out = []
        t = int(time.time()) - limit * step_sec
        price = base * 0.99
        for i in range(limit):
            drift = (random.random() - 0.49) * 0.0025
            o = price
            price = max(0.01, price * (1 + drift))
            hi = max(o, price) * (1 + random.uniform(0.0002, 0.0015))
            lo = min(o, price) * (1 - random.uniform(0.0002, 0.0015))
            out.append({
                "time": t + i * step_sec,
                "open": round(o, 2),
                "high": round(hi, 2),
                "low": round(lo, 2),
                "close": round(price, 2),
                "volume": round(random.uniform(5, 50), 2),
                "exchange": "simulated",
            })
        return out

    def _simulated_orderbook(self, symbol: str) -> dict:
        base = _FALLBACK_BASES.get(symbol, 100.0)
        mid = base * (1 + random.uniform(-0.001, 0.001))
        bids = [[round(mid * (1 - i * 0.0001), 2), round(random.uniform(0.1, 5), 3)] for i in range(1, 16)]
        asks = [[round(mid * (1 + i * 0.0001), 2), round(random.uniform(0.1, 5), 3)] for i in range(1, 16)]
        return {"symbol": symbol, "exchange": "simulated", "bids": bids, "asks": asks, "timestamp": int(time.time())}

    def _simulated_trades(self, symbol: str, limit: int) -> List[dict]:
        base = _FALLBACK_BASES.get(symbol, 100.0)
        out = []
        t = int(time.time()) - limit
        for i in range(limit):
            side = "BUY" if random.random() > 0.5 else "SELL"
            out.append({
                "time": t + i,
                "price": round(base * (1 + random.uniform(-0.0005, 0.0005)), 2),
                "amount": round(random.uniform(0.01, 2), 4),
                "side": side,
                "exchange": "simulated",
            })
        return out


# Singleton
aggregator = ExchangeAggregator()
