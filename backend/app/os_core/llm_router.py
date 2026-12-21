"""Multi-provider LLM Router defaulting to NVIDIA NIM (keys ONLY from Vault/env)."""

from __future__ import annotations

import json
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from app.os_core.config import (
    DEFAULT_LLM_PROVIDER,
    DEFAULT_NVIDIA_BASE_URL,
    DEFAULT_NVIDIA_MODEL,
    LLM_CONFIG_PATH,
    sanitize_json,
)
from app.os_core.vault import vault

VALID_PROVIDERS = ("nvidia", "opencode", "gemini", "ollama", "custom")

DEFAULT_BASE_URLS: dict[str, str] = {
    "nvidia": DEFAULT_NVIDIA_BASE_URL,
    "opencode": "https://openrouter.ai/api/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "ollama": "http://127.0.0.1:11434/v1",
    "custom": "",
}

DEFAULT_MODELS: dict[str, str] = {
    "nvidia": DEFAULT_NVIDIA_MODEL,
    "opencode": "anthropic/claude-3.5-sonnet",
    "gemini": "gemini-2.0-flash",
    "ollama": "llama3.2:3b",
    "custom": "default",
}


def _today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


class LLMRouter:
    """OpenAI-compatible router with daily token budget and zero hardcoded secrets."""

    def __init__(self, config_path: Path = LLM_CONFIG_PATH) -> None:
        self.config_path = Path(config_path)
        self._lock = threading.Lock()
        self._state: dict[str, Any] = self._default_state()
        self._load()

    @staticmethod
    def _default_state() -> dict[str, Any]:
        return {
            "active_provider": DEFAULT_LLM_PROVIDER,
            "models": dict(DEFAULT_MODELS),
            "base_urls": dict(DEFAULT_BASE_URLS),
            "daily_token_budget": 150_000,
            "tokens_used_today": 0,
            "max_tokens_per_call": 700,
            "usage_date_utc": _today_utc(),
        }

    def _load(self) -> None:
        if not self.config_path.exists():
            return
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            if raw.get("active_provider") in VALID_PROVIDERS:
                self._state["active_provider"] = raw["active_provider"]
            if isinstance(raw.get("models"), dict):
                for k, v in raw["models"].items():
                    if k in VALID_PROVIDERS and isinstance(v, str) and v.strip():
                        self._state["models"][k] = v.strip()
            if isinstance(raw.get("base_urls"), dict):
                for k, v in raw["base_urls"].items():
                    if k in VALID_PROVIDERS and isinstance(v, str):
                        self._state["base_urls"][k] = v.strip().rstrip("/")
            if isinstance(raw.get("daily_token_budget"), (int, float)):
                self._state["daily_token_budget"] = max(1000, int(raw["daily_token_budget"]))
            if isinstance(raw.get("max_tokens_per_call"), (int, float)):
                self._state["max_tokens_per_call"] = max(64, min(4096, int(raw["max_tokens_per_call"])))
            if raw.get("usage_date_utc") == _today_utc():
                self._state["tokens_used_today"] = max(0, int(raw.get("tokens_used_today") or 0))
            else:
                self._state["tokens_used_today"] = 0
                self._state["usage_date_utc"] = _today_utc()
        except Exception:
            pass

    def _save(self) -> None:
        try:
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            self.config_path.write_text(
                json.dumps(self._state, indent=2),
                encoding="utf-8",
            )
        except OSError:
            pass

    def _roll_usage_day_locked(self) -> None:
        today = _today_utc()
        if self._state.get("usage_date_utc") != today:
            self._state["usage_date_utc"] = today
            self._state["tokens_used_today"] = 0

    def _resolve_api_key(self, provider: str) -> str | None:
        if provider == "nvidia":
            return vault.get_secret("nvidia_api_key")
        if provider == "gemini":
            return vault.get_secret("gemini_api_key")
        if provider == "opencode":
            return vault.get_secret("opencode_api_key")
        if provider == "custom":
            return vault.get_secret("opencode_api_key") or vault.get_secret("nvidia_api_key")
        # Ollama local server does not require a real API key.
        return "ollama-local"

    def _resolve_base_url(self, provider: str) -> str:
        with self._lock:
            configured = str(self._state["base_urls"].get(provider) or "").strip().rstrip("/")
        if provider == "opencode":
            vault_url = vault.get_secret("opencode_base_url")
            if vault_url:
                return vault_url.strip().rstrip("/")
        return configured or DEFAULT_BASE_URLS.get(provider, "")

    def _resolve_model(self, provider: str) -> str:
        with self._lock:
            return str(self._state["models"].get(provider) or DEFAULT_MODELS.get(provider, "default"))

    def is_configured(self, provider: str | None = None) -> bool:
        prov = (provider or self._state["active_provider"]).lower()
        base_url = self._resolve_base_url(prov)
        if not base_url:
            return False
        if prov == "ollama":
            return True
        return bool(self._resolve_api_key(prov))

    def get_config(self) -> dict[str, Any]:
        with self._lock:
            self._roll_usage_day_locked()
            prov = self._state["active_provider"]
            cfg = {
                "active_provider": prov,
                "models": dict(self._state["models"]),
                "base_urls": dict(self._state["base_urls"]),
                "daily_token_budget": int(self._state["daily_token_budget"]),
                "tokens_used_today": int(self._state["tokens_used_today"]),
                "max_tokens_per_call": int(self._state["max_tokens_per_call"]),
                "usage_date_utc": self._state["usage_date_utc"],
                "providers": list(VALID_PROVIDERS),
            }
        # Inject opencode_base_url override hint if present in vault (non-secret URL).
        v_url = vault.get_secret("opencode_base_url")
        if v_url:
            cfg["base_urls"]["opencode"] = v_url.strip().rstrip("/")
        cfg["configured"] = self.is_configured(prov)
        cfg["provider_configured"] = {p: self.is_configured(p) for p in VALID_PROVIDERS}
        return sanitize_json(cfg)

    def update_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._roll_usage_day_locked()
            if "active_provider" in patch and patch["active_provider"] is not None:
                ap = str(patch["active_provider"]).strip().lower()
                if ap not in VALID_PROVIDERS:
                    raise ValueError(f"Unsupported provider: {ap}. Choose from {VALID_PROVIDERS}")
                self._state["active_provider"] = ap

            if isinstance(patch.get("models"), dict):
                for k, v in patch["models"].items():
                    kp = str(k).strip().lower()
                    if kp in VALID_PROVIDERS and isinstance(v, str) and v.strip():
                        self._state["models"][kp] = v.strip()

            if isinstance(patch.get("base_urls"), dict):
                for k, v in patch["base_urls"].items():
                    kp = str(k).strip().lower()
                    if kp in VALID_PROVIDERS and isinstance(v, str):
                        self._state["base_urls"][kp] = v.strip().rstrip("/")

            if "daily_token_budget" in patch and patch["daily_token_budget"] is not None:
                self._state["daily_token_budget"] = max(1000, int(patch["daily_token_budget"]))

            if "max_tokens_per_call" in patch and patch["max_tokens_per_call"] is not None:
                self._state["max_tokens_per_call"] = max(64, min(4096, int(patch["max_tokens_per_call"])))

            self._save()
        return self.get_config()

    def status_summary(self) -> dict[str, Any]:
        cfg = self.get_config()
        prov = cfg["active_provider"]
        return {
            "active_provider": prov,
            "model": cfg["models"].get(prov, ""),
            "configured": cfg["configured"],
            "tokens_used_today": cfg["tokens_used_today"],
            "daily_token_budget": cfg["daily_token_budget"],
            "status": "ready" if cfg["configured"] else "unconfigured",
        }

    def call_chat(
        self,
        messages: list[dict[str, str]],
        max_tokens: int | None = None,
        temperature: float = 0.2,
        timeout: float = 12.0,
        provider: str | None = None,
    ) -> dict[str, Any]:
        """Call active OpenAI-compatible provider cleanly; never raises."""
        with self._lock:
            self._roll_usage_day_locked()
            prov = (provider or self._state["active_provider"]).strip().lower()
            budget = int(self._state["daily_token_budget"])
            used = int(self._state["tokens_used_today"])
            cap_per_call = int(self._state["max_tokens_per_call"])

        base_url = self._resolve_base_url(prov)
        model = self._resolve_model(prov)
        api_key = self._resolve_api_key(prov)

        if not base_url or (prov != "ollama" and not api_key):
            return {
                "ok": False,
                "status": "unconfigured",
                "provider": prov,
                "model": model,
                "content": "",
                "tokens_used": 0,
                "latency_ms": 0,
                "error": f"Provider '{prov}' has no API key or base URL configured in Vault.",
            }

        if used >= budget:
            return {
                "ok": False,
                "status": "budget_exceeded",
                "provider": prov,
                "model": model,
                "content": "",
                "tokens_used": 0,
                "latency_ms": 0,
                "error": f"Daily token budget reached ({used}/{budget}).",
            }

        req_tokens = min(cap_per_call, max(16, int(max_tokens or cap_per_call)))
        headers = {"Content-Type": "application/json"}
        if api_key and prov != "ollama":
            headers["Authorization"] = f"Bearer {api_key}"

        payload = {
            "model": model,
            "messages": messages,
            "max_tokens": req_tokens,
            "temperature": float(temperature),
        }
        url = f"{base_url}/chat/completions"
        t0 = time.perf_counter()
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(url, headers=headers, json=payload)
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
            if resp.status_code >= 400:
                return {
                    "ok": False,
                    "status": "error",
                    "provider": prov,
                    "model": model,
                    "http_status": resp.status_code,
                    "content": "",
                    "tokens_used": 0,
                    "latency_ms": latency_ms,
                    "error": resp.text[:300],
                }
            data = resp.json()
            choices = data.get("choices") or []
            content = ""
            if choices and isinstance(choices[0], dict):
                msg = choices[0].get("message") or {}
                content = str(msg.get("content") or "").strip()
            usage = data.get("usage") or {}
            tokens_used = int(usage.get("total_tokens") or 0)
            if tokens_used <= 0:
                tokens_used = max(1, (len(content) // 4) + 16)
            with self._lock:
                self._roll_usage_day_locked()
                self._state["tokens_used_today"] = int(self._state["tokens_used_today"]) + tokens_used
                self._save()
            return {
                "ok": True,
                "status": "ok",
                "provider": prov,
                "model": model,
                "content": content,
                "tokens_used": tokens_used,
                "latency_ms": latency_ms,
                "error": None,
            }
        except Exception as exc:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
            return {
                "ok": False,
                "status": "error",
                "provider": prov,
                "model": model,
                "content": "",
                "tokens_used": 0,
                "latency_ms": latency_ms,
                "error": str(exc)[:300],
            }

    def test_connection(self, provider: str | None = None) -> dict[str, Any]:
        """Test active provider with a minimal token-frugal prompt."""
        res = self.call_chat(
            messages=[
                {"role": "system", "content": "Respond with exactly: OK"},
                {"role": "user", "content": "Ping"},
            ],
            max_tokens=16,
            temperature=0.0,
            timeout=10.0,
            provider=provider,
        )
        return sanitize_json(res)


llm_router = LLMRouter()
