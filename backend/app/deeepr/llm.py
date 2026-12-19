"""Shared LLM helper — tries current models in order, returns reply text or None.
The AGNES model list rotates; never hardcode a single model.
API key is loaded strictly from environment variables (LLM_API_KEY / AGNES_API_KEY)."""
import asyncio
import os
from typing import List, Optional

import httpx

LLM_URL = os.getenv("LLM_API_URL", "https://apihub.agnes-ai.com/v1/chat/completions")
DEFAULT_MODELS = ["agnes-3.0-flash", "agnes-2.5-flash"]
MAX_MODELS = 2
DEFAULT_TIMEOUT = 12.0


def _get_api_key() -> str:
    return (os.getenv("LLM_API_KEY") or os.getenv("AGNES_API_KEY") or "").strip()


def _get_models() -> List[str]:
    env_models = os.getenv("LLM_MODELS", "").strip()
    if env_models:
        models = [m.strip() for m in env_models.split(",") if m.strip()]
        return models[:MAX_MODELS]
    return DEFAULT_MODELS[:MAX_MODELS]


def is_configured() -> bool:
    """Return True if an LLM API key is configured in the environment."""
    return bool(_get_api_key())


def chat(
    messages: list,
    temperature: float = 0.4,
    max_tokens: int = 800,
    timeout: float = DEFAULT_TIMEOUT,
) -> Optional[str]:
    """First working model wins. Returns None when unconfigured or every model fails."""
    api_key = _get_api_key()
    if not api_key:
        return None
    eff_timeout = min(float(timeout), 20.0) if timeout else DEFAULT_TIMEOUT
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    for model in _get_models():
        try:
            r = httpx.post(
                LLM_URL,
                headers=headers,
                json={
                    "model": model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                },
                timeout=eff_timeout,
            )
            if r.status_code == 200:
                content = r.json().get("choices", [{}])[0].get("message", {}).get("content")
                if content:
                    return content
        except Exception:
            continue
    return None


async def call_llm_async(
    messages: list,
    temperature: float = 0.4,
    max_tokens: int = 800,
    timeout: float = DEFAULT_TIMEOUT,
) -> Optional[str]:
    """Non-blocking async LLM wrapper so FastAPI event loops are never stalled."""
    api_key = _get_api_key()
    if not api_key:
        return None
    eff_timeout = min(float(timeout), 20.0) if timeout else DEFAULT_TIMEOUT
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=eff_timeout) as client:
            for model in _get_models():
                try:
                    r = await client.post(
                        LLM_URL,
                        headers=headers,
                        json={
                            "model": model,
                            "messages": messages,
                            "temperature": temperature,
                            "max_tokens": max_tokens,
                        },
                    )
                    if r.status_code == 200:
                        content = r.json().get("choices", [{}])[0].get("message", {}).get("content")
                        if content:
                            return content
                except Exception:
                    continue
    except Exception:
        return None
    return None


async def chat_async(
    messages: list,
    temperature: float = 0.4,
    max_tokens: int = 800,
    timeout: float = DEFAULT_TIMEOUT,
) -> Optional[str]:
    """Alias for call_llm_async for callers matching chat() naming."""
    return await call_llm_async(messages, temperature=temperature, max_tokens=max_tokens, timeout=timeout)


def chat_in_thread(
    messages: list,
    temperature: float = 0.4,
    max_tokens: int = 800,
    timeout: float = DEFAULT_TIMEOUT,
):
    """Coroutine executing sync chat() on a worker thread (compat helper)."""
    return asyncio.to_thread(chat, messages, temperature, max_tokens, timeout)
