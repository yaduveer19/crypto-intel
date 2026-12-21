"""Deterministic Layer-1 Risk Engine, Step-Down Ratchet & Profit-Lock Vault.

Non-negotiable safety rules (LLM CANNOT bypass these!):
1. SL-first position sizing with fee + slippage cost included.
2. Leverage hard-capped by preset (25x safe_live / 50x balanced / 75x aggressive_paper).
3. Liquidation Buffer Guard: |entry - est_liq| >= 2.5 * |entry - sl| (auto steps down
   leverage if needed; rejects if impossible).
4. Compounding Step-Down Ratchet: risk % steps down monotonically as equity grows
   (18% -> 12% -> 8% -> 5% -> 2.5% stages on aggressive_paper; scaled for safer presets).
5. Profit-Lock Vault: locks a monotonically growing fraction of realized gains above seed.
6. Fee/Slippage Net R:R gate + persistent KILL_SWITCH.flag circuit breaker.
"""

from __future__ import annotations

import math
import threading
import time
from pathlib import Path
from typing import Any

from app.os_core.config import (
    DEFAULT_SEED_INR,
    DEFAULT_SEED_USD,
    KILL_SWITCH_FLAG,
    USD_INR,
    safe_float,
    sanitize_json,
)
from app.os_core.event_bus import event_bus

PRESETS: dict[str, dict[str, Any]] = {
    "safe_live": {
        "name": "safe_live",
        "label": "Safe Live",
        "max_leverage_cap": 25,
        "base_risk_pct": 0.02,
        "max_concurrent": 2,
        "min_net_rr": 2.5,
        "max_spread_bps": 10.0,
        "daily_dd_lock_pct": 0.08,
        "consecutive_loss_limit": 2,
        "stage_risk_pcts": [0.02, 0.0175, 0.015, 0.01, 0.005],
    },
    "balanced": {
        "name": "balanced",
        "label": "Balanced",
        "max_leverage_cap": 50,
        "base_risk_pct": 0.05,
        "max_concurrent": 2,
        "min_net_rr": 2.2,
        "max_spread_bps": 12.0,
        "daily_dd_lock_pct": 0.15,
        "consecutive_loss_limit": 2,
        "stage_risk_pcts": [0.05, 0.04, 0.03, 0.02, 0.01],
    },
    "aggressive_paper": {
        "name": "aggressive_paper",
        "label": "Aggressive Paper (25x-75x)",
        "max_leverage_cap": 75,
        "base_risk_pct": 0.18,
        "max_concurrent": 2,
        "min_net_rr": 2.0,
        "max_spread_bps": 15.0,
        "daily_dd_lock_pct": 0.35,
        "consecutive_loss_limit": 3,
        "stage_risk_pcts": [0.18, 0.12, 0.08, 0.05, 0.025],
    },
}

# Equity-multiple thresholds driving the Compounding Step-Down Ratchet.
RATCHET_STAGES: list[dict[str, Any]] = [
    {"stage_idx": 0, "label": "Seed (1x-2x)", "min_mult": 0.0, "max_mult": 2.0, "vault_lock_ratio": 0.00, "stage_lev_cap": 75},
    {"stage_idx": 1, "label": "Escape (2x-5x)", "min_mult": 2.0, "max_mult": 5.0, "vault_lock_ratio": 0.25, "stage_lev_cap": 50},
    {"stage_idx": 2, "label": "Scale (5x-20x)", "min_mult": 5.0, "max_mult": 20.0, "vault_lock_ratio": 0.40, "stage_lev_cap": 35},
    {"stage_idx": 3, "label": "Expand (20x-100x)", "min_mult": 20.0, "max_mult": 100.0, "vault_lock_ratio": 0.50, "stage_lev_cap": 20},
    {"stage_idx": 4, "label": "Fortress (100x+)", "min_mult": 100.0, "max_mult": None, "vault_lock_ratio": 0.60, "stage_lev_cap": 10},
]

MIN_LIQ_BUFFER_MULTIPLE = 2.5


def _select_stage(equity_usd: float, seed_equity_usd: float) -> dict[str, Any]:
    mult = equity_usd / max(seed_equity_usd, 1e-6)
    chosen = RATCHET_STAGES[0]
    for st in RATCHET_STAGES:
        if mult >= st["min_mult"] and (st["max_mult"] is None or mult < st["max_mult"]):
            chosen = st
            break
        if mult >= st["min_mult"]:
            chosen = st
    return chosen


def _estimate_liq_price(entry: float, direction: str, leverage: float, mmr: float) -> float:
    dist_pct = max(0.0001, (1.0 / max(leverage, 1.0)) - mmr)
    if direction == "LONG":
        return max(0.0, entry * (1.0 - dist_pct))
    return entry * (1.0 + dist_pct)


class RiskRatchetEngine:
    """Thread-safe deterministic risk evaluator, ratchet floor & kill-switch."""

    def __init__(
        self,
        preset: str = "aggressive_paper",
        seed_equity_usd: float = DEFAULT_SEED_USD,
        kill_switch_flag: Path = KILL_SWITCH_FLAG,
    ) -> None:
        self._lock = threading.Lock()
        self.kill_switch_flag = Path(kill_switch_flag)
        self._preset_name = preset if preset in PRESETS else "aggressive_paper"
        self._seed_equity_usd = max(0.01, float(seed_equity_usd))
        self._equity_usd = self._seed_equity_usd
        self._peak_equity_usd = self._seed_equity_usd
        self._day_high_water_usd = self._seed_equity_usd
        self._locked_vault_usd = 0.0
        self._stage_idx = 0
        self._consecutive_losses = 0
        self._open_positions = 0
        self._trading_halted = self.kill_switch_flag.exists()
        self._halt_reason = "flag_file_detected" if self._trading_halted else ""
        self._last_updated = time.time()

    def _sync_equity_locked(self, equity_usd: float) -> dict[str, Any]:
        eq = max(0.0, float(equity_usd))
        self._equity_usd = eq
        if eq > self._peak_equity_usd:
            self._peak_equity_usd = eq
        if eq > self._day_high_water_usd:
            self._day_high_water_usd = eq
        stage = _select_stage(self._peak_equity_usd, self._seed_equity_usd)
        # Ratchet stage index can only climb on peaks (monotonic safety step-down).
        if stage["stage_idx"] > self._stage_idx:
            self._stage_idx = stage["stage_idx"]
        active_stage = RATCHET_STAGES[self._stage_idx]
        # Profit-Lock Vault locks a growing % of gains above seed — never shrinks.
        gains_above_seed = max(0.0, self._peak_equity_usd - self._seed_equity_usd)
        candidate_vault = gains_above_seed * active_stage["vault_lock_ratio"]
        if candidate_vault > self._locked_vault_usd:
            self._locked_vault_usd = candidate_vault
        self._last_updated = time.time()
        return active_stage

    def update_equity(
        self,
        equity_usd: float,
        realized_pnl_usd: float | None = None,
        open_positions: int | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if realized_pnl_usd is not None:
                if realized_pnl_usd < 0:
                    self._consecutive_losses += 1
                elif realized_pnl_usd > 0:
                    self._consecutive_losses = 0
            if open_positions is not None:
                self._open_positions = max(0, int(open_positions))
            self._sync_equity_locked(equity_usd)
        return self.get_state()

    def set_preset(self, preset: str) -> dict[str, Any]:
        name = str(preset).strip().lower()
        if name not in PRESETS:
            raise ValueError(f"Unknown preset '{name}'. Valid: {list(PRESETS.keys())}")
        with self._lock:
            self._preset_name = name
            self._last_updated = time.time()
        state = self.get_state()
        event_bus.publish("risk.preset_changed", {"preset": name, "max_leverage_cap": state["max_leverage_cap"]}, source="risk_ratchet")
        return state

    def reset(self, seed_equity_usd: float = DEFAULT_SEED_USD, preset: str | None = None) -> dict[str, Any]:
        with self._lock:
            if preset and preset.lower() in PRESETS:
                self._preset_name = preset.lower()
            self._seed_equity_usd = max(0.01, float(seed_equity_usd))
            self._equity_usd = self._seed_equity_usd
            self._peak_equity_usd = self._seed_equity_usd
            self._day_high_water_usd = self._seed_equity_usd
            self._locked_vault_usd = 0.0
            self._stage_idx = 0
            self._consecutive_losses = 0
            self._open_positions = 0
            self._last_updated = time.time()
        return self.get_state()

    def trigger_kill(self, reason: str = "manual_kill_switch") -> dict[str, Any]:
        with self._lock:
            self._trading_halted = True
            self._halt_reason = str(reason)
            self._last_updated = time.time()
            try:
                self.kill_switch_flag.parent.mkdir(parents=True, exist_ok=True)
                self.kill_switch_flag.write_text(f"{int(time.time() * 1000)}:{self._halt_reason}\n", encoding="utf-8")
            except OSError:
                pass
        state = self.get_state()
        event_bus.publish("risk.kill_switch", {"halted": True, "reason": reason}, source="risk_ratchet")
        return state

    def reset_kill(self) -> dict[str, Any]:
        with self._lock:
            self._trading_halted = False
            self._halt_reason = ""
            self._consecutive_losses = 0
            self._day_high_water_usd = max(self._equity_usd, self._seed_equity_usd)
            self._last_updated = time.time()
            try:
                if self.kill_switch_flag.exists():
                    self.kill_switch_flag.unlink()
            except OSError:
                pass
        state = self.get_state()
        event_bus.publish("risk.kill_reset", {"halted": False}, source="risk_ratchet")
        return state

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            if self.kill_switch_flag.exists():
                self._trading_halted = True
                if not self._halt_reason:
                    self._halt_reason = "flag_file_detected"
            preset = PRESETS[self._preset_name]
            stage = RATCHET_STAGES[self._stage_idx]
            risk_pct = float(preset["stage_risk_pcts"][self._stage_idx])
            eff_lev_cap = min(int(preset["max_leverage_cap"]), int(stage["stage_lev_cap"]))
            tradeable = max(0.0, self._equity_usd - self._locked_vault_usd)
            dd_pct = 0.0
            if self._day_high_water_usd > 0:
                dd_pct = max(0.0, (self._day_high_water_usd - self._equity_usd) / self._day_high_water_usd)
            return sanitize_json(
                {
                    "preset": self._preset_name,
                    "preset_label": preset["label"],
                    "presets_available": list(PRESETS.keys()),
                    "seed_equity_usd": round(self._seed_equity_usd, 4),
                    "seed_equity_inr": round(self._seed_equity_usd * USD_INR, 2),
                    "equity_usd": round(self._equity_usd, 4),
                    "equity_inr": round(self._equity_usd * USD_INR, 2),
                    "peak_equity_usd": round(self._peak_equity_usd, 4),
                    "locked_vault_usd": round(self._locked_vault_usd, 4),
                    "locked_vault_inr": round(self._locked_vault_usd * USD_INR, 2),
                    "tradeable_equity_usd": round(tradeable, 4),
                    "stage_idx": self._stage_idx,
                    "stage_label": stage["label"],
                    "stage_risk_pct": round(risk_pct * 100.0, 2),
                    "stage_schedule_pct": [round(r * 100.0, 2) for r in preset["stage_risk_pcts"]],
                    "vault_lock_ratio": stage["vault_lock_ratio"],
                    "max_leverage_cap": eff_lev_cap,
                    "preset_leverage_cap": int(preset["max_leverage_cap"]),
                    "min_net_rr": preset["min_net_rr"],
                    "max_spread_bps": preset["max_spread_bps"],
                    "daily_dd_pct": round(dd_pct * 100.0, 2),
                    "daily_dd_lock_pct": round(preset["daily_dd_lock_pct"] * 100.0, 2),
                    "consecutive_losses": self._consecutive_losses,
                    "consecutive_loss_limit": preset["consecutive_loss_limit"],
                    "open_positions": self._open_positions,
                    "max_concurrent": preset["max_concurrent"],
                    "min_liq_buffer_multiple": MIN_LIQ_BUFFER_MULTIPLE,
                    "trading_halted": self._trading_halted,
                    "halt_reason": self._halt_reason,
                    "defensive_mode": self._equity_usd < self._locked_vault_usd and self._locked_vault_usd > 0,
                    "updated_at": round(self._last_updated, 2),
                }
            )

    def evaluate_trade(
        self,
        symbol: str = "BTCUSDT",
        direction: str = "LONG",
        entry_price: float = 0.0,
        stop_loss_px: float = 0.0,
        take_profit_px: float | None = None,
        equity_usd: float | None = None,
        requested_leverage: float | None = None,
        spread_bps: float = 4.0,
        taker_fee_rate: float = 0.0005,
        slippage_bps: float = 5.0,
        mmr: float = 0.005,
        preset: str | None = None,
    ) -> dict[str, Any]:
        """Deterministic SL-first sizing + Ratchet + Vault + 2.5x Liq Buffer + Net R:R gate."""
        reasons: list[str] = []
        warnings: list[str] = []

        dir_u = str(direction or "LONG").strip().upper()
        if dir_u not in ("LONG", "SHORT"):
            return sanitize_json({"approved": False, "reasons": [f"invalid_direction:{dir_u}"], "symbol": symbol})

        entry = safe_float(entry_price, 0.0)
        sl = safe_float(stop_loss_px, 0.0)
        tp = safe_float(take_profit_px, 0.0) if take_profit_px not in (None, "", 0) else None
        spread = max(0.0, safe_float(spread_bps, 0.0))
        fee_rate = max(0.0, safe_float(taker_fee_rate, 0.0005))
        slip_bps = max(0.0, safe_float(slippage_bps, 5.0))
        maint_mr = max(0.001, min(0.10, safe_float(mmr, 0.005)))

        with self._lock:
            halted = self._trading_halted or self.kill_switch_flag.exists()
            halt_reason = self._halt_reason or ("flag_file_detected" if self.kill_switch_flag.exists() else "")
            preset_name = preset.lower() if (preset and preset.lower() in PRESETS) else self._preset_name
            preset_cfg = PRESETS[preset_name]
            seed_eq = self._seed_equity_usd
            cur_eq = safe_float(equity_usd, self._equity_usd) if equity_usd is not None else self._equity_usd
            peak_eq = max(self._peak_equity_usd, cur_eq)
            day_hwm = max(self._day_high_water_usd, cur_eq)
            stage_idx = max(self._stage_idx, _select_stage(peak_eq, seed_eq)["stage_idx"])
            stage = RATCHET_STAGES[stage_idx]
            gains = max(0.0, peak_eq - seed_eq)
            vault_usd = max(self._locked_vault_usd, gains * stage["vault_lock_ratio"])
            consec_losses = self._consecutive_losses
            open_pos = self._open_positions

        if halted:
            reasons.append(f"kill_switch_active:{halt_reason or 'halted'}")
        if entry <= 0 or sl <= 0:
            reasons.append("invalid_non_positive_entry_or_sl")
            return sanitize_json({"approved": False, "reasons": reasons, "symbol": symbol, "direction": dir_u, "preset": preset_name})

        if dir_u == "LONG" and sl >= entry:
            reasons.append("invalid_long_sl_must_be_below_entry")
        if dir_u == "SHORT" and sl <= entry:
            reasons.append("invalid_short_sl_must_be_above_entry")
        if reasons:
            return sanitize_json({"approved": False, "reasons": reasons, "symbol": symbol, "direction": dir_u, "preset": preset_name})

        if cur_eq <= 0:
            reasons.append("zero_equity")
            return sanitize_json({"approved": False, "reasons": reasons, "symbol": symbol, "direction": dir_u, "preset": preset_name})

        # Drawdown & loss streak checks
        dd_pct = max(0.0, (day_hwm - cur_eq) / max(day_hwm, 1e-9))
        if dd_pct >= preset_cfg["daily_dd_lock_pct"]:
            reasons.append(f"daily_drawdown_lock:{dd_pct*100:.1f}%>={preset_cfg['daily_dd_lock_pct']*100:.1f}%")
        if consec_losses >= preset_cfg["consecutive_loss_limit"]:
            reasons.append(f"consecutive_loss_cooldown:{consec_losses}>={preset_cfg['consecutive_loss_limit']}")
        if open_pos >= preset_cfg["max_concurrent"]:
            reasons.append(f"max_concurrent_positions:{open_pos}>={preset_cfg['max_concurrent']}")
        if spread > preset_cfg["max_spread_bps"]:
            reasons.append(f"spread_too_wide:{spread:.1f}bps>{preset_cfg['max_spread_bps']:.1f}bps")

        # Ratchet risk % and Profit-Lock Vault effective equity
        defensive = cur_eq < vault_usd and vault_usd > 0
        tradeable_eq = max(0.0, cur_eq - vault_usd)
        if defensive:
            warnings.append("below_profit_lock_vault_defensive_mode")
            effective_eq = cur_eq * 0.5
        else:
            # Never risk locked vault gains; use tradeable equity (min 15% floor for tiny vault deltas)
            effective_eq = max(tradeable_eq, cur_eq * 0.15) if vault_usd > 0 else cur_eq

        base_stage_risk_pct = float(preset_cfg["stage_risk_pcts"][stage_idx])
        effective_risk_pct = base_stage_risk_pct * (0.5 if defensive else 1.0)

        # Deterministic SL-first sizing including round-trip fees + slippage
        stop_dist = abs(entry - sl)
        stop_dist_pct = stop_dist / entry
        rt_cost_pct = (2.0 * fee_rate) + (2.0 * (slip_bps / 10_000.0))
        effective_stop_pct = stop_dist_pct + rt_cost_pct

        risk_usd = effective_eq * effective_risk_pct
        notional_by_risk = risk_usd / max(effective_stop_pct, 1e-9)

        # Leverage cap: preset cap & stage step-down cap
        max_lev_cap = min(int(preset_cfg["max_leverage_cap"]), int(stage["stage_lev_cap"]))
        if requested_leverage is not None and safe_float(requested_leverage, 0) > 0:
            max_lev_cap = min(max_lev_cap, int(math.floor(safe_float(requested_leverage))))
        max_lev_cap = max(1, max_lev_cap)

        # Initial required leverage from SL-first notional
        raw_req_lev = max(1, math.ceil(notional_by_risk / max(effective_eq, 1e-9)))
        chosen_lev = min(max_lev_cap, raw_req_lev)

        # Liquidation Buffer Guard: |entry - est_liq| >= 2.5 * |entry - sl|
        # Use higher MMR at extreme leverage (>50x).
        eff_mmr = max(maint_mr, 0.01 if chosen_lev > 50 else maint_mr)
        raw_liq_px = _estimate_liq_price(entry, dir_u, chosen_lev, eff_mmr)
        raw_liq_buffer = abs(entry - raw_liq_px) / max(stop_dist, 1e-9)

        # Max integer leverage satisfying (1/L - mmr) >= 2.5 * stop_dist_pct
        min_liq_dist_pct = MIN_LIQ_BUFFER_MULTIPLE * stop_dist_pct
        denom = min_liq_dist_pct + eff_mmr
        max_safe_lev_float = (1.0 / denom) if denom > 0 else 1.0
        max_safe_lev = int(math.floor(max_safe_lev_float))

        liq_stepped_down = False
        if chosen_lev > max_safe_lev:
            if max_safe_lev < 1:
                reasons.append(
                    f"liq_buffer_below_{MIN_LIQ_BUFFER_MULTIPLE}x:stop_pct={stop_dist_pct*100:.2f}%_too_wide"
                )
                chosen_lev = 1
            else:
                chosen_lev = max_safe_lev
                liq_stepped_down = True
                warnings.append(f"leverage_stepped_down_to_{chosen_lev}x_for_liq_buffer")

        final_mmr = max(maint_mr, 0.01 if chosen_lev > 50 else maint_mr)
        est_liq_px = _estimate_liq_price(entry, dir_u, chosen_lev, final_mmr)
        est_liq_dist = abs(entry - est_liq_px)
        liq_buffer_ratio = est_liq_dist / max(stop_dist, 1e-9)
        liq_buffer_passed = liq_buffer_ratio >= (MIN_LIQ_BUFFER_MULTIPLE - 1e-6)
        if not liq_buffer_passed and not any("liq_buffer" in r for r in reasons):
            reasons.append(f"liq_buffer_below_{MIN_LIQ_BUFFER_MULTIPLE}x:{liq_buffer_ratio:.2f}x")

        # Bound notional by both SL-risk and safe leverage * effective equity
        notional_usd = min(notional_by_risk, effective_eq * chosen_lev)
        margin_usd = notional_usd / max(chosen_lev, 1)
        qty_base = notional_usd / entry
        actual_risk_usd = notional_usd * effective_stop_pct

        # Fee / slippage Net R:R Gate
        gross_rr: float | None = None
        net_rr: float | None = None
        if tp is not None and tp > 0:
            if (dir_u == "LONG" and tp <= entry) or (dir_u == "SHORT" and tp >= entry):
                reasons.append("invalid_tp_wrong_side_of_entry")
            else:
                reward_pct = abs(tp - entry) / entry
                gross_rr = reward_pct / max(stop_dist_pct, 1e-9)
                net_rr = (reward_pct - rt_cost_pct) / max(effective_stop_pct, 1e-9)
                if net_rr < preset_cfg["min_net_rr"]:
                    reasons.append(f"net_rr_below_gate:{net_rr:.2f}<{preset_cfg['min_net_rr']:.2f}")

        approved = len(reasons) == 0
        return sanitize_json(
            {
                "approved": approved,
                "verdict": "APPROVED" if approved else "REJECTED",
                "reasons": reasons,
                "warnings": warnings,
                "symbol": str(symbol).upper(),
                "direction": dir_u,
                "preset": preset_name,
                "stage_idx": stage_idx,
                "stage_label": stage["label"],
                "entry_price": entry,
                "stop_loss_px": sl,
                "take_profit_px": tp,
                "stop_distance_pct": round(stop_dist_pct * 100.0, 4),
                "roundtrip_cost_pct": round(rt_cost_pct * 100.0, 4),
                "equity_usd": round(cur_eq, 4),
                "locked_vault_usd": round(vault_usd, 4),
                "effective_equity_usd": round(effective_eq, 4),
                "risk_pct": round(effective_risk_pct * 100.0, 2),
                "risk_usd": round(actual_risk_usd, 4),
                "notional_usd": round(notional_usd, 4),
                "margin_usd": round(margin_usd, 4),
                "qty_base": round(qty_base, 6),
                "leverage": int(chosen_lev),
                "max_leverage_cap": int(max_lev_cap),
                "est_liq_price": round(est_liq_px, 6),
                "est_liq_dist_pct": round((est_liq_dist / entry) * 100.0, 4),
                "liq_buffer_ratio": round(liq_buffer_ratio, 3),
                "raw_liq_buffer_ratio": round(raw_liq_buffer, 3),
                "liq_buffer_required": MIN_LIQ_BUFFER_MULTIPLE,
                "liq_buffer_passed": liq_buffer_passed,
                "liq_stepped_down": liq_stepped_down,
                "gross_rr": round(gross_rr, 3) if gross_rr is not None else None,
                "net_rr": round(net_rr, 3) if net_rr is not None else None,
                "min_net_rr": preset_cfg["min_net_rr"],
                "defensive_mode": defensive,
            }
        )


risk_engine = RiskRatchetEngine()


def get_risk_state() -> dict[str, Any]:
    return risk_engine.get_state()


def evaluate_trade(**kwargs: Any) -> dict[str, Any]:
    return risk_engine.evaluate_trade(**kwargs)
