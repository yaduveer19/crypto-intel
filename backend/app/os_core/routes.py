"""FastAPI router for YADUVEER QUANT OS (`/api/os/*`)."""

from __future__ import annotations

import inspect
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from app.os_core.config import (
    DEFAULT_LLM_PROVIDER,
    DELTA_SYMBOL_MAP,
    DESKTOP_SHELL,
    OS_NAME,
    OS_VERSION,
    RAM_BUDGET_MB,
    TOP15_SYMBOLS,
    sanitize_json,
)
from app.os_core.delta_adapter import delta_adapter
from app.os_core.event_bus import event_bus
from app.os_core.ledger import ledger
from app.os_core.llm_router import llm_router
from app.os_core.risk_ratchet import risk_engine
from app.os_core.vault import vault

router = APIRouter(prefix="/api/os", tags=["quant-os"])


# ─── Request Schemas ──────────────────────────────────────────────────────────

class VaultPutPayload(BaseModel):
    model_config = ConfigDict(extra="allow")
    nvidia_api_key: str | None = None
    gemini_api_key: str | None = None
    opencode_api_key: str | None = None
    opencode_base_url: str | None = None
    delta_api_key: str | None = None
    delta_api_secret: str | None = None
    delta_env: str | None = None
    binance_api_key: str | None = None
    bybit_api_key: str | None = None
    hyperliquid_address: str | None = None


class LLMConfigPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    active_provider: str | None = None
    models: dict[str, str] | None = None
    base_urls: dict[str, str] | None = None
    daily_token_budget: int | None = None
    max_tokens_per_call: int | None = None


class RiskPresetPayload(BaseModel):
    preset: str = Field(..., description="safe_live | balanced | aggressive_paper")


class RiskEvaluatePayload(BaseModel):
    symbol: str = "BTCUSDT"
    direction: str = "LONG"
    entry_price: float
    stop_loss_px: float
    take_profit_px: float | None = None
    equity_usd: float | None = None
    requested_leverage: float | None = None
    spread_bps: float = 4.0
    taker_fee_rate: float = 0.0005
    slippage_bps: float = 5.0
    mmr: float = 0.005
    preset: str | None = None


class KillSwitchPayload(BaseModel):
    reason: str = "manual_ui_kill_switch"


class BrainCyclePayload(BaseModel):
    symbol: str | None = None


class ChallengeResetPayload(BaseModel):
    seed_inr: float = 1000.0
    preset: str = "aggressive_paper"


class AutopilotStartPayload(BaseModel):
    interval_sec: int = 15


# ─── Helpers for Lazy Delegation to app.os_brain.* ────────────────────────────

async def _call_brain(module_path: str, func_name: str, *args: Any, **kwargs: Any) -> Any:
    try:
        mod = __import__(module_path, fromlist=[func_name])
        fn = getattr(mod, func_name)
    except (ImportError, AttributeError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Brain module {module_path}.{func_name} unavailable: {exc}",
        )
    try:
        res = fn(*args, **kwargs)
        if inspect.isawaitable(res):
            res = await res
        return sanitize_json(res)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"{func_name} error: {str(exc)[:240]}")


def _is_autopilot_running() -> bool:
    try:
        from app.os_brain import autopilot

        st = autopilot.get_autopilot_status()
        return bool(st.get("running")) if isinstance(st, dict) else False
    except Exception:
        return False


# ─── Core OS Endpoints ────────────────────────────────────────────────────────

@router.get("/status")
def os_status() -> dict[str, Any]:
    rs = risk_engine.get_state()
    mode = "live_locked" if rs.get("trading_halted") else "paper"
    return sanitize_json(
        {
            "name": OS_NAME,
            "version": OS_VERSION,
            "mode": mode,
            "desktop_shell": DESKTOP_SHELL,
            "default_llm_provider": DEFAULT_LLM_PROVIDER,
            "ram_budget_mb": RAM_BUDGET_MB,
            "top15_count": len(TOP15_SYMBOLS),
            "event_bus": event_bus.stats(),
            "risk_state": rs,
            "autopilot_running": _is_autopilot_running(),
            "llm_status": llm_router.status_summary(),
            "delta_configured": delta_adapter.is_configured,
            "timestamp": round(time.time(), 3),
        }
    )


@router.get("/top15")
def os_top15() -> dict[str, Any]:
    return {
        "symbols": list(TOP15_SYMBOLS),
        "delta_map": dict(DELTA_SYMBOL_MAP),
    }


@router.get("/vault")
def os_vault_get() -> dict[str, Any]:
    # Strictly masked status ONLY — never raw secrets.
    return sanitize_json(vault.get_status())


@router.put("/vault")
def os_vault_put(payload: VaultPutPayload) -> dict[str, Any]:
    data = payload.model_dump(exclude_none=True)
    res = vault.set_secrets(data)
    event_bus.publish(
        "vault.updated",
        {"saved_keys": res.get("saved_keys", []), "used_fallback_file": res.get("used_fallback_file", False)},
        source="vault",
    )
    return sanitize_json(res)


@router.delete("/vault/{key}")
def os_vault_delete(key: str) -> dict[str, Any]:
    try:
        res = vault.delete_secret(key)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    event_bus.publish("vault.deleted", {"key": key, "removed": res.get("removed", False)}, source="vault")
    return sanitize_json(res)


@router.get("/llm/config")
def os_llm_config_get() -> dict[str, Any]:
    return llm_router.get_config()


@router.put("/llm/config")
def os_llm_config_put(payload: LLMConfigPayload) -> dict[str, Any]:
    try:
        cfg = llm_router.update_config(payload.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    event_bus.publish(
        "llm.config_updated",
        {"active_provider": cfg.get("active_provider"), "daily_token_budget": cfg.get("daily_token_budget")},
        source="llm_router",
    )
    return cfg


@router.post("/llm/test")
def os_llm_test() -> dict[str, Any]:
    res = llm_router.test_connection()
    event_bus.publish(
        "llm.tested",
        {"provider": res.get("provider"), "status": res.get("status"), "latency_ms": res.get("latency_ms")},
        source="llm_router",
    )
    return res


@router.get("/events")
def os_events(limit: int = Query(default=80, ge=1, le=500), topic: str = Query(default="")) -> dict[str, Any]:
    events = event_bus.recent(limit=limit, topic=topic or None)
    return sanitize_json(
        {
            "events": events,
            "stats": event_bus.stats(),
            "count": len(events),
        }
    )


@router.get("/risk/state")
def os_risk_state() -> dict[str, Any]:
    return risk_engine.get_state()


@router.put("/risk/preset")
def os_risk_preset(payload: RiskPresetPayload) -> dict[str, Any]:
    try:
        return risk_engine.set_preset(payload.preset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/risk/evaluate")
def os_risk_evaluate(payload: RiskEvaluatePayload) -> dict[str, Any]:
    res = risk_engine.evaluate_trade(**payload.model_dump())
    event_bus.publish(
        "risk.evaluated",
        {
            "symbol": res.get("symbol"),
            "direction": res.get("direction"),
            "approved": res.get("approved"),
            "leverage": res.get("leverage"),
            "liq_buffer_ratio": res.get("liq_buffer_ratio"),
            "net_rr": res.get("net_rr"),
        },
        source="risk_ratchet",
        symbol=str(res.get("symbol") or ""),
    )
    return res


@router.post("/risk/kill-switch")
def os_risk_kill(payload: KillSwitchPayload | None = None) -> dict[str, Any]:
    reason = payload.reason if payload else "manual_ui_kill_switch"
    # Stop autopilot defensively if running.
    try:
        from app.os_brain import autopilot

        autopilot.stop_autopilot()
    except Exception:
        pass
    state = risk_engine.trigger_kill(reason=reason)
    ledger.log_event("risk.kill_switch", {"reason": reason}, source="risk_ratchet")
    return state


@router.post("/risk/reset-kill")
def os_risk_reset_kill() -> dict[str, Any]:
    state = risk_engine.reset_kill()
    ledger.log_event("risk.kill_reset", {"halted": False}, source="risk_ratchet")
    return state


@router.get("/delta/products")
def os_delta_products(refresh: bool = Query(default=False)) -> dict[str, Any]:
    return delta_adapter.get_perpetual_products(force_refresh=refresh)


@router.get("/ledger/trades")
def os_ledger_trades(limit: int = Query(default=100, ge=1, le=500)) -> dict[str, Any]:
    trades = ledger.get_trades(limit=limit)
    return sanitize_json({"trades": trades, "stats": ledger.get_stats(), "count": len(trades)})


@router.get("/ledger/council")
def os_ledger_council(limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
    decisions = ledger.get_council_decisions(limit=limit)
    return sanitize_json({"decisions": decisions, "count": len(decisions)})


# ─── Delegated Brain / Data / Arena Endpoints (app.os_brain.*) ────────────────

@router.get("/data/top15-snapshot")
async def os_top15_snapshot() -> Any:
    return await _call_brain("app.os_brain.top15_scanner", "get_top15_snapshot")


@router.get("/data/ict/{symbol}")
async def os_ict(symbol: str, timeframe: str = Query(default="15m")) -> Any:
    return await _call_brain("app.os_brain.ict_engine", "analyze_symbol_ict", symbol, timeframe)


@router.get("/data/liq-clusters/{symbol}")
async def os_liq_clusters(symbol: str) -> Any:
    return await _call_brain("app.os_brain.liq_clusters", "get_liq_clusters", symbol)


@router.post("/brain/cycle")
async def os_brain_cycle(payload: BrainCyclePayload | None = None) -> Any:
    sym = payload.symbol if payload else None
    return await _call_brain("app.os_brain.council", "run_brain_cycle", sym)


@router.get("/challenge/status")
async def os_challenge_status() -> Any:
    return await _call_brain("app.os_brain.autopilot", "get_challenge_status")


@router.post("/challenge/reset")
async def os_challenge_reset(payload: ChallengeResetPayload | None = None) -> Any:
    seed = payload.seed_inr if payload else 1000.0
    preset = payload.preset if payload else "aggressive_paper"
    return await _call_brain("app.os_brain.autopilot", "reset_challenge", seed_inr=seed, preset=preset)


@router.post("/autopilot/start")
async def os_autopilot_start(payload: AutopilotStartPayload | None = None) -> Any:
    interval = payload.interval_sec if payload else 15
    return await _call_brain("app.os_brain.autopilot", "start_autopilot", interval_sec=interval)


@router.post("/autopilot/stop")
async def os_autopilot_stop() -> Any:
    return await _call_brain("app.os_brain.autopilot", "stop_autopilot")


@router.get("/autopilot/status")
async def os_autopilot_status() -> Any:
    return await _call_brain("app.os_brain.autopilot", "get_autopilot_status")


@router.get("/arena/leaderboard")
async def os_arena_leaderboard() -> Any:
    return await _call_brain("app.os_brain.arena", "get_arena_leaderboard")


@router.post("/arena/step")
async def os_arena_step() -> Any:
    return await _call_brain("app.os_brain.arena", "step_arena")
