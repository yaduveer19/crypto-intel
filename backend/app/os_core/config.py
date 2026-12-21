"""Central configuration, constants, Top-15 universe, and safe numeric helpers."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

OS_NAME = "YADUVEER QUANT OS"
OS_VERSION = "1.0.0"
DESKTOP_SHELL = "pywebview"
DEFAULT_LLM_PROVIDER = "nvidia"
DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_NVIDIA_MODEL = "meta/llama-3.3-70b-instruct"

# Machine reality (verified): 5.83 GB (~5,965 MB) visible RAM, no Rust/Cargo.
TOTAL_MACHINE_RAM_MB = 5965
RAM_BUDGET_MB = 2048  # Conservative cap leaving headroom for Windows + WebView2.

USD_INR = 90.0
DEFAULT_SEED_INR = 1000.0
DEFAULT_SEED_USD = round(DEFAULT_SEED_INR / USD_INR, 4)

KEYRING_SERVICE = "yaduveer_quant_os"

BACKEND_DIR = Path(__file__).resolve().parents[2]
VAULT_FALLBACK_FILE = BACKEND_DIR / ".vault.enc"
VAULT_KEY_FILE = BACKEND_DIR / ".vault.key"
OS_DB_PATH = BACKEND_DIR / "quant_os.db"
EVENTS_JSONL_PATH = BACKEND_DIR / "os_events.jsonl"
LLM_CONFIG_PATH = BACKEND_DIR / "os_llm_config.json"
KILL_SWITCH_FLAG = BACKEND_DIR / "KILL_SWITCH.flag"

TOP15_SYMBOLS: list[str] = [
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

# Maps Binance/canonical USDT pairs to Delta Exchange India perpetual symbols.
DELTA_SYMBOL_MAP: dict[str, str] = {
    "BTCUSDT": "BTCUSD",
    "ETHUSDT": "ETHUSD",
    "SOLUSDT": "SOLUSD",
    "XRPUSDT": "XRPUSD",
    "BNBUSDT": "BNBUSD",
    "DOGEUSDT": "DOGEUSD",
    "SUIUSDT": "SUIUSD",
    "AVAXUSDT": "AVAXUSD",
    "LINKUSDT": "LINKUSD",
    "ADAUSDT": "ADAUSD",
    "ARBUSDT": "ARBUSD",
    "OPUSDT": "OPUSD",
    "NEARUSDT": "NEARUSD",
    "LTCUSDT": "LTCUSD",
    "APTUSDT": "APTUSD",
}

VAULT_KEYS: tuple[str, ...] = (
    "nvidia_api_key",
    "gemini_api_key",
    "opencode_api_key",
    "opencode_base_url",
    "delta_api_key",
    "delta_api_secret",
    "delta_env",
    "binance_api_key",
    "bybit_api_key",
    "hyperliquid_address",
)

VAULT_NON_SECRET_KEYS: frozenset[str] = frozenset(
    {"delta_env", "opencode_base_url", "hyperliquid_address"}
)

VAULT_ENV_FALLBACKS: dict[str, str] = {
    "nvidia_api_key": "NVIDIA_API_KEY",
    "gemini_api_key": "GEMINI_API_KEY",
    "opencode_api_key": "OPENCODE_API_KEY",
    "opencode_base_url": "OPENCODE_BASE_URL",
    "delta_api_key": "DELTA_API_KEY",
    "delta_api_secret": "DELTA_API_SECRET",
    "delta_env": "DELTA_ENV",
    "binance_api_key": "BINANCE_API_KEY",
    "bybit_api_key": "BYBIT_API_KEY",
    "hyperliquid_address": "HYPERLIQUID_ADDRESS",
}


def safe_float(val: Any, default: float = 0.0) -> float:
    """Parse float safely, guarding against None, empty string, NaN, and Inf."""
    if val is None or val == "":
        return default
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def sanitize_json(obj: Any) -> Any:
    """Recursively replace non-finite floats (NaN/Inf) with None for RFC JSON."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: sanitize_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [sanitize_json(v) for v in obj]
    return obj
