"""Delta Exchange India adapter (adapted cleanly from ai-crypto-arena-bot).

Verified endpoints:
- India Mainnet:  https://api.india.delta.exchange
- Global Mainnet: https://api.delta.exchange
- Global Testnet: https://testnet-api.delta.exchange
- India Testnet:  https://cdn-ind.testnet.deltaex.org

Safety:
- PAPER DEFAULT / LIVE LOCKED: Exposes public read-only market catalog, clock sync,
  basis tracker, HMAC-SHA256 signing, and read-only wallet/auth check.
- Keys are loaded strictly from SecretVault or environment (never hardcoded).
- Short 4s timeout + 60s cache + clean offline fallback.
"""

from __future__ import annotations

import email.utils
import hashlib
import hmac
import json
import math
import socket
import threading
import time
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from typing import Any
from urllib.parse import urlencode

import httpx

from app.os_core.config import safe_float, sanitize_json
from app.os_core.vault import vault

DELTA_BASE_URLS: dict[str, str] = {
    "india": "https://api.india.delta.exchange",
    "global": "https://api.delta.exchange",
    "testnet": "https://testnet-api.delta.exchange",
    "testnet_india": "https://cdn-ind.testnet.deltaex.org",
}

KNOWN_DELTA_PRODUCTS: dict[str, dict[str, Any]] = {
    "BTC": {"venue_symbol": "BTCUSD", "product_id": 27, "contract_value": 0.001, "tick_size": 0.5, "max_leverage": 100.0},
    "ETH": {"venue_symbol": "ETHUSD", "product_id": 3136, "contract_value": 0.01, "tick_size": 0.05, "max_leverage": 100.0},
    "SOL": {"venue_symbol": "SOLUSD", "product_id": 14823, "contract_value": 1.0, "tick_size": 0.0001, "max_leverage": 50.0},
    "XRP": {"venue_symbol": "XRPUSD", "product_id": 14969, "contract_value": 1.0, "tick_size": 0.0001, "max_leverage": 50.0},
    "DOGE": {"venue_symbol": "DOGEUSD", "product_id": 14745, "contract_value": 100.0, "tick_size": 0.00001, "max_leverage": 50.0},
    "BNB": {"venue_symbol": "BNBUSD", "product_id": 15042, "contract_value": 0.1, "tick_size": 0.01, "max_leverage": 50.0},
    "PAXG": {"venue_symbol": "PAXGUSD", "product_id": 123006, "contract_value": 0.001, "tick_size": 0.01, "max_leverage": 25.0},
    "LINK": {"venue_symbol": "LINKUSD", "product_id": 15041, "contract_value": 1.0, "tick_size": 0.001, "max_leverage": 50.0},
    "LTC": {"venue_symbol": "LTCUSD", "product_id": 15040, "contract_value": 0.1, "tick_size": 0.01, "max_leverage": 50.0},
    "UNI": {"venue_symbol": "UNIUSD", "product_id": 15303, "contract_value": 1.0, "tick_size": 0.001, "max_leverage": 25.0},
}

_IPV4_PATCHED = False


def enable_ipv4_only() -> None:
    """Opt-in helper forcing IPv4 DNS resolution for IP-whitelisted Delta API keys."""
    global _IPV4_PATCHED
    if _IPV4_PATCHED:
        return
    orig_getaddrinfo = socket.getaddrinfo

    def _ipv4_getaddrinfo(host: Any, port: Any, family: int = 0, *args: Any, **kwargs: Any) -> Any:
        try:
            return orig_getaddrinfo(host, port, socket.AF_INET, *args, **kwargs)
        except OSError:
            return orig_getaddrinfo(host, port, family, *args, **kwargs)

    socket.getaddrinfo = _ipv4_getaddrinfo  # type: ignore[assignment]
    _IPV4_PATCHED = True


def round_lots_down(raw_lots: float, lot_step: float = 1.0, sz_decimals: int = 0) -> float:
    if raw_lots <= 0 or lot_step <= 0:
        return 0.0
    d_raw = Decimal(str(raw_lots))
    d_step = Decimal(str(lot_step))
    steps = (d_raw / d_step).to_integral_value(rounding=ROUND_DOWN)
    rounded = steps * d_step
    if sz_decimals == 0:
        return float(int(rounded))
    quant = Decimal(10) ** (-sz_decimals)
    return float(rounded.quantize(quant, rounding=ROUND_DOWN))


def round_price_to_tick(price: float, tick_size: float, bias: str = "nearest") -> float:
    if price <= 0 or tick_size <= 0:
        return price
    d_px = Decimal(str(price))
    d_tick = Decimal(str(tick_size))
    ratio = d_px / d_tick
    if bias == "down":
        steps = ratio.to_integral_value(rounding=ROUND_DOWN)
    elif bias == "up":
        steps = Decimal(math.ceil(float(ratio)))
    else:
        steps = ratio.to_integral_value(rounding=ROUND_HALF_UP)
    return float(steps * d_tick)


class BasisTracker:
    """Tracks cross-venue basis `(delta_px - ref_px) / ref_px` for SL/TP translation."""

    def __init__(self, max_staleness_sec: float = 300.0, max_divergence_pct: float = 0.0035) -> None:
        self.max_staleness_sec = float(max_staleness_sec)
        self.max_divergence_pct = float(max_divergence_pct)
        self._samples: dict[str, tuple[float, float, float]] = {}

    def update(self, symbol: str, delta_px: float, ref_px: float, ts_sec: float | None = None) -> None:
        if delta_px > 0 and ref_px > 0:
            self._samples[symbol.upper()] = (ts_sec if ts_sec is not None else time.time(), float(delta_px), float(ref_px))

    def basis_pct(self, symbol: str, now_sec: float | None = None) -> float:
        sample = self._samples.get(symbol.upper())
        if not sample:
            return 0.0
        ts, dpx, rpx = sample
        now = now_sec if now_sec is not None else time.time()
        if now - ts > self.max_staleness_sec or rpx <= 0:
            return 0.0
        return (dpx - rpx) / rpx

    def adjust_price(self, symbol: str, raw_price: float, basis_override: float | None = None) -> float:
        b = self.basis_pct(symbol) if basis_override is None else float(basis_override)
        return raw_price * (1.0 + b)

    def divergence_ok(self, delta_px: float, ref_px: float) -> bool:
        if delta_px <= 0 or ref_px <= 0:
            return True
        return abs(delta_px - ref_px) / ref_px <= self.max_divergence_pct


class DeltaExchangeAdapter:
    """Read-only hardened Delta Exchange India adapter with 60s product cache."""

    def __init__(self, timeout: float = 4.0, products_ttl_sec: float = 60.0) -> None:
        self.timeout = float(timeout)
        self.products_ttl_sec = float(products_ttl_sec)
        self.clock_offset: float = 0.0
        self.basis_tracker = BasisTracker()
        self._cache_lock = threading.Lock()
        self._products_cache: tuple[float, dict[str, Any]] | None = None

    def get_env(self) -> str:
        env = (vault.get_secret("delta_env") or "india").strip().lower()
        return env if env in DELTA_BASE_URLS else "india"

    def get_base_url(self) -> str:
        return DELTA_BASE_URLS[self.get_env()]

    def _credentials(self) -> tuple[str, str]:
        key = vault.get_secret("delta_api_key") or ""
        secret = vault.get_secret("delta_api_secret") or ""
        return key.strip(), secret.strip()

    @property
    def is_configured(self) -> bool:
        key, secret = self._credentials()
        return bool(key and secret)

    @staticmethod
    def _from_delta_symbol(delta_symbol: str) -> str:
        s = delta_symbol.strip().upper()
        for suffix in ("USDT", "USD"):
            if s.endswith(suffix) and len(s) > len(suffix):
                return s[: -len(suffix)]
        return s

    def _sign(self, secret: str, method: str, ts_sec: str, path: str, query_str: str = "", body_str: str = "") -> str:
        message = f"{method}{ts_sec}{path}{query_str}{body_str}"
        return hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()

    def calibrate_clock(self) -> float:
        base_url = self.get_base_url()
        try:
            with httpx.Client(timeout=self.timeout) as client:
                r = client.get(f"{base_url}/v2/tickers")
                date_hdr = r.headers.get("Date")
                if date_hdr:
                    server_ts = email.utils.parsedate_to_datetime(date_hdr).timestamp()
                    self.clock_offset = server_ts - time.time()
        except Exception:
            pass
        return self.clock_offset

    def _authed_get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        api_key, api_secret = self._credentials()
        if not (api_key and api_secret):
            return {"success": False, "error": "delta_credentials_not_configured"}
        qs = "?" + urlencode(sorted(params.items())) if params else ""
        ts = str(int(time.time() + self.clock_offset))
        sig = self._sign(api_secret, "GET", ts, path, qs, "")
        headers = {
            "api-key": api_key,
            "timestamp": ts,
            "signature": sig,
            "Accept": "application/json",
        }
        try:
            with httpx.Client(timeout=self.timeout) as client:
                r = client.get(f"{self.get_base_url()}{path}{qs}", headers=headers)
            data = r.json()
            if r.status_code >= 400 and data.get("success") is not False:
                data["success"] = False
                data["http_status"] = r.status_code
            return data
        except Exception as exc:
            return {"success": False, "error": str(exc)[:250]}

    @staticmethod
    def _fallback_products(env: str, base_url: str, err: str) -> dict[str, Any]:
        items = []
        for coin, meta in KNOWN_DELTA_PRODUCTS.items():
            items.append(
                {
                    "symbol": meta["venue_symbol"],
                    "base_coin": coin,
                    "product_id": meta["product_id"],
                    "contract_value": meta["contract_value"],
                    "tick_size": meta["tick_size"],
                    "max_leverage": meta["max_leverage"],
                    "taker_fee_rate": 0.0005,
                    "maker_fee_rate": 0.0002,
                    "state": "known_fallback",
                }
            )
        return sanitize_json(
            {
                "ok": True,
                "live_fetched": False,
                "source": "known_fallback",
                "env": env,
                "base_url": base_url,
                "count": len(items),
                "products": items,
                "error": err,
                "cached_at": round(time.time(), 2),
            }
        )

    def get_perpetual_products(self, force_refresh: bool = False) -> dict[str, Any]:
        """Fetch live public Delta Exchange perpetual products (60s TTL, 4s timeout)."""
        now = time.time()
        env = self.get_env()
        base_url = DELTA_BASE_URLS[env]

        with self._cache_lock:
            if not force_refresh and self._products_cache is not None:
                ts, cached = self._products_cache
                if now - ts < self.products_ttl_sec and cached.get("env") == env:
                    return cached

        params = {
            "contract_types": "perpetual_futures",
            "states": "live",
            "page_size": 100,
        }
        try:
            with httpx.Client(timeout=self.timeout) as client:
                r = client.get(f"{base_url}/v2/products", params=params)
                r.raise_for_status()
                raw = r.json()
            rows = raw.get("result") or []
            products: list[dict[str, Any]] = []
            for p in rows:
                sym = str(p.get("symbol") or "").strip().upper()
                if not sym or not p.get("id"):
                    continue
                products.append(
                    {
                        "symbol": sym,
                        "base_coin": self._from_delta_symbol(sym),
                        "product_id": int(p["id"]),
                        "contract_value": safe_float(p.get("contract_value") or p.get("contract_unit_size"), 1.0),
                        "tick_size": safe_float(p.get("tick_size"), 0.01),
                        "max_leverage": safe_float(p.get("default_leverage"), 20.0),
                        "taker_fee_rate": safe_float(p.get("taker_commission_rate"), 0.0005),
                        "maker_fee_rate": safe_float(p.get("maker_commission_rate"), 0.0002),
                        "state": str(p.get("state") or "live"),
                    }
                )
            if not products:
                result = self._fallback_products(env, base_url, "empty_response")
            else:
                result = sanitize_json(
                    {
                        "ok": True,
                        "live_fetched": True,
                        "source": "delta_live_api",
                        "env": env,
                        "base_url": base_url,
                        "count": len(products),
                        "products": products,
                        "error": None,
                        "cached_at": round(now, 2),
                    }
                )
        except Exception as exc:
            result = self._fallback_products(env, base_url, str(exc)[:240])

        with self._cache_lock:
            self._products_cache = (now, result)
        return result

    def verify_connection(self) -> dict[str, Any]:
        """Read-only diagnostic check for Delta Exchange India connectivity & auth."""
        prods = self.get_perpetual_products(force_refresh=True)
        offset = self.calibrate_clock()
        diag: dict[str, Any] = {
            "env": self.get_env(),
            "base_url": self.get_base_url(),
            "public_ok": bool(prods.get("live_fetched")),
            "product_count": int(prods.get("count") or 0),
            "clock_offset_sec": round(offset, 3),
            "configured": self.is_configured,
            "auth_ok": False,
        }
        if self.is_configured:
            resp = self._authed_get("/v2/wallet/balances")
            diag["auth_ok"] = bool(resp.get("success"))
            if not diag["auth_ok"]:
                diag["auth_error"] = str(resp.get("error") or "auth_failed")[:200]
        return sanitize_json(diag)


delta_adapter = DeltaExchangeAdapter()
