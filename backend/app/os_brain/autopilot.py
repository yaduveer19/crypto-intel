"""Continuous Autonomous Trading OS Loop — PAPER DEFAULT.

Starts safely with:
- seed_inr = 1000.0 (usd_inr = 90.0 -> $11.1111)
- max_trades = 100
- target_usd = 1_000_000.0
- active_mode = "paper"
- running = False (until user explicitly clicks Start!)

Every trade candidate MUST pass through `app.os_core.risk_ratchet.evaluate_trade(...)`
(with strict defensive fallback if os_core module is absent). An LLM can NEVER bypass risk checks!
"""
from __future__ import annotations

import math
import threading
import time
import uuid
from typing import Any, Dict, List, Optional

from app.os_brain.council import record_trade_reflection, run_brain_cycle
from app.os_brain.top15_scanner import get_top15_snapshot

DEFAULT_SEED_INR = 1000.0
DEFAULT_USD_INR = 90.0
DEFAULT_MAX_TRADES = 100
DEFAULT_TARGET_USD = 1_000_000.0
_TAKER_FEE_RATE = 0.0005  # 5 bps per side
_SLIPPAGE_RATE = 0.0002   # 2 bps per side


def _sf(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
    try:
        f = float(val)
        if not math.isfinite(f):
            return default
        return round(f, ndigits) if ndigits is not None else f
    except (TypeError, ValueError):
        return default


def _wr_band(win_rate_pct: float) -> str:
    if win_rate_pct >= 80.0:
        return "80%+"
    if win_rate_pct >= 75.0:
        return "75-79%"
    if win_rate_pct >= 65.0:
        return "65-74%"
    if win_rate_pct >= 50.0:
        return "50-64%"
    return "<50%"


def _step_down_params(equity_usd: float, seed_usd: float, preset: str) -> Dict[str, Any]:
    """Compounding step-down ratchet: tighter risk & leverage cap as account multiplies."""
    mult = equity_usd / max(seed_usd, 1e-6)
    base_risk = 0.03 if preset == "aggressive_paper" else (0.018 if preset == "balanced" else 0.01)
    base_cap = 50.0 if preset == "aggressive_paper" else (25.0 if preset == "balanced" else 10.0)

    if mult >= 1000.0:
        return {"stage_idx": 4, "stage_name": "Preserve", "risk_pct": min(base_risk, 0.0075), "max_leverage": min(base_cap, 10.0), "vault_lock_pct": 0.30}
    if mult >= 100.0:
        return {"stage_idx": 3, "stage_name": "Scale", "risk_pct": min(base_risk, 0.012), "max_leverage": min(base_cap, 20.0), "vault_lock_pct": 0.25}
    if mult >= 10.0:
        return {"stage_idx": 2, "stage_name": "Compound", "risk_pct": min(base_risk, 0.02), "max_leverage": min(base_cap, 25.0), "vault_lock_pct": 0.20}
    if mult >= 2.0:
        return {"stage_idx": 1, "stage_name": "Build", "risk_pct": min(base_risk, 0.025), "max_leverage": min(base_cap, 35.0), "vault_lock_pct": 0.15}
    return {"stage_idx": 0, "stage_name": "Seed", "risk_pct": base_risk, "max_leverage": base_cap, "vault_lock_pct": 0.10}


def _evaluate_via_risk_ratchet(
    symbol: str,
    equity_usd: float,
    entry: float,
    sl: float,
    tp: float,
    direction: str,
    preset: str,
    seed_usd: float,
) -> Dict[str, Any]:
    """Always call app.os_core.risk_ratchet.evaluate_trade; fallback strictly enforces SL & liq buffer."""
    try:
        from app.os_core import risk_ratchet as rr_mod
        fn = getattr(rr_mod, "evaluate_trade", None)
        if callable(fn):
            res = fn(
                symbol=symbol,
                direction=direction,
                entry_price=entry,
                stop_loss_px=sl,
                take_profit_px=tp,
                equity_usd=equity_usd,
                preset=preset,
            )
            if isinstance(res, dict) and ("approved" in res or "allowed" in res):
                reasons_list = res.get("reasons") or []
                reason_str = (
                    "; ".join(str(x) for x in reasons_list)
                    if isinstance(reasons_list, list)
                    else str(res.get("reason") or res.get("reject_reason") or "")
                )
                return {
                    "approved": bool(res.get("approved", res.get("allowed", False))),
                    "reason": reason_str,
                    "notional_usd": _sf(res.get("notional_usd"), 0.0),
                    "margin_usd": _sf(res.get("margin_usd"), 0.0),
                    "leverage": max(1.0, _sf(res.get("leverage"), 1.0)),
                    "rr_net": _sf(res.get("net_rr") or res.get("rr_net"), 0.0),
                }
    except Exception:
        pass

    # Strict deterministic fallback (SL-first sizing + liq buffer >= 2.5 * |entry-sl|)
    if entry <= 0 or sl <= 0 or tp <= 0 or equity_usd <= 0:
        return {"approved": False, "reason": "invalid_price_or_equity"}
    stop_dist = abs(entry - sl)
    reward_dist = abs(tp - entry)
    if stop_dist <= entry * 0.002:
        return {"approved": False, "reason": "stop_too_tight"}
    if direction == "LONG" and not (sl < entry < tp):
        return {"approved": False, "reason": "invalid_long_levels"}
    if direction == "SHORT" and not (tp < entry < sl):
        return {"approved": False, "reason": "invalid_short_levels"}

    params = _step_down_params(equity_usd, seed_usd, preset)
    risk_usd = equity_usd * params["risk_pct"]
    notional = risk_usd * (entry / stop_dist)
    max_notional = equity_usd * params["max_leverage"]
    notional = min(notional, max_notional)
    leverage = max(1.0, min(params["max_leverage"], notional / max(equity_usd, 1e-6)))
    margin_usd = notional / leverage

    # Liquidation buffer check: |entry - liq| >= 2.5 * |entry - sl|
    mmr = 0.004
    liq_dist_pct = max(0.004, (1.0 / leverage) - mmr)
    if (liq_dist_pct * entry) < (2.5 * stop_dist):
        safe_lev = max(1.0, 1.0 / (2.5 * (stop_dist / entry) + mmr))
        leverage = round(min(leverage, safe_lev), 2)
        notional = min(notional, equity_usd * leverage)
        margin_usd = notional / max(leverage, 1.0)
        if ((1.0 / leverage - mmr) * entry) < (2.4 * stop_dist):
            return {"approved": False, "reason": "liq_buffer_insufficient"}

    est_fees = notional * (_TAKER_FEE_RATE + _SLIPPAGE_RATE) * 2.0
    net_reward = (reward_dist / entry) * notional - est_fees
    net_risk = (stop_dist / entry) * notional + est_fees
    net_rr = net_reward / max(net_risk, 1e-9)
    if net_rr < 1.5:
        return {"approved": False, "reason": f"net_rr_too_low:{net_rr:.2f}"}

    return {
        "approved": True,
        "reason": "fallback_risk_gate_passed",
        "notional_usd": round(notional, 4),
        "margin_usd": round(margin_usd, 4),
        "leverage": round(leverage, 2),
        "rr_net": round(net_rr, 2),
    }


def _publish_event(topic: str, payload: Dict[str, Any], symbol: str = "") -> None:
    try:
        from app.os_core.event_bus import event_bus
        event_bus.publish(topic=topic, payload=payload, source="os_brain.autopilot", symbol=symbol)
    except Exception:
        pass


def _ledger_open(pos: Dict[str, Any]) -> None:
    try:
        from app.os_core.ledger import ledger
        ledger.record_trade_open(
            trade_id=pos["id"],
            symbol=pos["symbol"],
            direction=pos["direction"],
            entry_price=pos["entry_price"],
            notional_usd=pos["notional_usd"],
            margin_usd=pos["margin_usd"],
            leverage=pos["leverage"],
            venue="paper",
            strategy="ai_council",
            stop_loss_px=pos["sl"],
            take_profit_px=pos["tp1"],
            fees_usd=pos.get("entry_fee_usd", 0.0),
            metadata={"tp2": pos.get("tp2"), "rr_net": pos.get("rr_net")},
        )
    except Exception:
        pass


def _ledger_close(trade: Dict[str, Any]) -> None:
    try:
        from app.os_core.ledger import ledger
        ledger.record_trade_close(
            trade_id=trade["id"],
            exit_price=trade["exit_price"],
            realized_pnl_usd=trade["realized_pnl_usd"],
            r_multiple=trade["r_multiple"],
            exit_reason=trade["exit_reason"],
            fees_usd=trade.get("exit_fee_usd", 0.0),
        )
    except Exception:
        pass


def _ledger_snapshot(equity_usd: float, equity_inr: float, vault_usd: float, stage_idx: int, note: str = "") -> None:
    try:
        from app.os_core.ledger import ledger
        ledger.record_equity_snapshot(
            equity_usd=equity_usd,
            equity_inr=equity_inr,
            vault_usd=vault_usd,
            stage_idx=stage_idx,
            note=note,
        )
    except Exception:
        pass


class _AutopilotState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.thread: Optional[threading.Thread] = None
        self.stop_event = threading.Event()
        self.running = False
        self.interval_sec = 15.0
        self.ticks = 0
        self.last_tick_ts_ms = 0
        self.last_error = ""
        self.last_decision: Optional[Dict[str, Any]] = None
        self.reset(DEFAULT_SEED_INR, "aggressive_paper")

    def reset(self, seed_inr: float = DEFAULT_SEED_INR, preset: str = "aggressive_paper") -> Dict[str, Any]:
        eff_inr = max(100.0, _sf(seed_inr, DEFAULT_SEED_INR))
        eff_usd = eff_inr / DEFAULT_USD_INR
        with self.lock:
            self.seed_inr = round(eff_inr, 2)
            self.usd_inr = DEFAULT_USD_INR
            self.seed_usd = round(eff_usd, 4)
            self.cash_usd = eff_usd
            self.vault_usd = 0.0
            self.peak_equity_usd = eff_usd
            self.max_drawdown_pct = 0.0
            self.max_trades = DEFAULT_MAX_TRADES
            self.target_usd = DEFAULT_TARGET_USD
            self.active_mode = "paper"
            self.preset = preset if preset in ("safe_live", "balanced", "aggressive_paper") else "aggressive_paper"
            self.positions: List[Dict[str, Any]] = []
            self.closed_trades: List[Dict[str, Any]] = []
            self.equity_curve: List[Dict[str, Any]] = [
                {"ts_ms": int(time.time() * 1000), "trade_no": 0, "equity_usd": round(eff_usd, 4), "equity_inr": round(eff_inr, 2), "vault_usd": 0.0}
            ]
            self.last_error = ""
        return self.challenge_status()

    def _compute_metrics_unlocked(self) -> Dict[str, Any]:
        upnl_total = sum(_sf(p.get("upnl_usd"), 0.0) for p in self.positions)
        margin_locked = sum(_sf(p.get("margin_usd"), 0.0) for p in self.positions)
        active_equity_usd = self.cash_usd + margin_locked + upnl_total
        total_equity_usd = active_equity_usd + self.vault_usd

        if total_equity_usd > self.peak_equity_usd:
            self.peak_equity_usd = total_equity_usd
        dd = ((self.peak_equity_usd - total_equity_usd) / max(self.peak_equity_usd, 1e-9)) * 100.0
        if dd > self.max_drawdown_pct:
            self.max_drawdown_pct = dd

        n_closed = len(self.closed_trades)
        wins = [t for t in self.closed_trades if _sf(t.get("realized_pnl_usd"), 0.0) > 0]
        losses = [t for t in self.closed_trades if _sf(t.get("realized_pnl_usd"), 0.0) <= 0]
        win_rate = (len(wins) / n_closed * 100.0) if n_closed > 0 else 0.0
        gross_win = sum(_sf(t["realized_pnl_usd"], 0.0) for t in wins)
        gross_loss = abs(sum(_sf(t["realized_pnl_usd"], 0.0) for t in losses))
        profit_factor = (gross_win / gross_loss) if gross_loss > 1e-9 else (round(gross_win, 2) if gross_win > 0 else 0.0)
        expectancy_pct = (
            sum(_sf(t.get("pnl_pct"), 0.0) for t in self.closed_trades) / n_closed
            if n_closed > 0 else 0.0
        )
        progress_pct = max(0.0, min(100.0, ((total_equity_usd - self.seed_usd) / max(self.target_usd - self.seed_usd, 1.0)) * 100.0))
        stage = _step_down_params(active_equity_usd, self.seed_usd, self.preset)

        return {
            "active_mode": self.active_mode,
            "preset": self.preset,
            "running": self.running,
            "seed_inr": self.seed_inr,
            "seed_usd": self.seed_usd,
            "usd_inr": self.usd_inr,
            "equity_usd": round(_sf(total_equity_usd, 0.0), 4),
            "equity_inr": round(_sf(total_equity_usd * self.usd_inr, 0.0), 2),
            "active_equity_usd": round(_sf(active_equity_usd, 0.0), 4),
            "vault_usd": round(_sf(self.vault_usd, 0.0), 4),
            "vault_inr": round(_sf(self.vault_usd * self.usd_inr, 0.0), 2),
            "net_pnl_usd": round(_sf(total_equity_usd - self.seed_usd, 0.0), 4),
            "net_pnl_pct": round(_sf(((total_equity_usd - self.seed_usd) / max(self.seed_usd, 1e-9)) * 100.0, 0.0), 2),
            "target_usd": self.target_usd,
            "progress_pct": round(_sf(progress_pct, 0.0), 6),
            "max_trades": self.max_trades,
            "trades_completed": n_closed,
            "trades_remaining": max(0, self.max_trades - n_closed),
            "open_positions": list(self.positions),
            "recent_trades": list(self.closed_trades[-20:]),
            "wins": len(wins),
            "losses": len(losses),
            "win_rate": round(_sf(win_rate, 0.0), 2),
            "wr_band": _wr_band(win_rate),
            "profit_factor": round(_sf(min(profit_factor, 999.0), 0.0), 2),
            "expectancy_pct": round(_sf(expectancy_pct, 0.0), 3),
            "max_drawdown_pct": round(_sf(self.max_drawdown_pct, 0.0), 2),
            "ratchet_stage": stage,
            "equity_curve": list(self.equity_curve[-120:]),
        }

    def challenge_status(self) -> Dict[str, Any]:
        with self.lock:
            return self._compute_metrics_unlocked()

    def autopilot_status(self) -> Dict[str, Any]:
        with self.lock:
            return {
                "running": self.running,
                "active_mode": self.active_mode,
                "interval_sec": self.interval_sec,
                "ticks": self.ticks,
                "last_tick_ts_ms": self.last_tick_ts_ms,
                "last_error": self.last_error,
                "open_positions_count": len(self.positions),
                "trades_completed": len(self.closed_trades),
                "last_decision": self.last_decision,
            }

    def mark_and_close_positions(self, price_map: Dict[str, float]) -> List[Dict[str, Any]]:
        closed_now: List[Dict[str, Any]] = []
        with self.lock:
            still_open: List[Dict[str, Any]] = []
            for pos in self.positions:
                sym = pos["symbol"]
                px = _sf(price_map.get(sym), 0.0)
                if px <= 0:
                    still_open.append(pos)
                    continue
                pos["mark_price"] = px
                entry = pos["entry_price"]
                qty = pos["qty"]
                is_long = pos["direction"] == "LONG"
                gross_pnl = (px - entry) * qty if is_long else (entry - px) * qty
                exit_fee = (px * qty) * (_TAKER_FEE_RATE + _SLIPPAGE_RATE)
                pos["upnl_usd"] = round(_sf(gross_pnl - pos.get("entry_fee_usd", 0.0), 0.0), 4)

                hit_reason = ""
                if is_long:
                    if px <= pos["sl"]:
                        hit_reason = "SL"
                    elif px >= pos["tp2"]:
                        hit_reason = "TP2"
                    elif px >= pos["tp1"]:
                        hit_reason = "TP1"
                else:
                    if px >= pos["sl"]:
                        hit_reason = "SL"
                    elif px <= pos["tp2"]:
                        hit_reason = "TP2"
                    elif px <= pos["tp1"]:
                        hit_reason = "TP1"

                if hit_reason:
                    realized = gross_pnl - pos.get("entry_fee_usd", 0.0) - exit_fee
                    risk_usd = max(abs(entry - pos["sl"]) * qty, 1e-6)
                    r_mult = realized / risk_usd
                    pnl_pct = (realized / max(pos["margin_usd"], 1e-6)) * 100.0

                    # Profit-lock vault on winning trades
                    vault_added = 0.0
                    if realized > 0:
                        stage = _step_down_params(self.cash_usd + pos["margin_usd"], self.seed_usd, self.preset)
                        vault_added = realized * stage["vault_lock_pct"]
                        self.vault_usd += vault_added
                        self.cash_usd += pos["margin_usd"] + (realized - vault_added)
                    else:
                        self.cash_usd = max(0.0, self.cash_usd + pos["margin_usd"] + realized)

                    trade_rec = {
                        "id": pos["id"],
                        "symbol": sym,
                        "direction": pos["direction"],
                        "entry_price": entry,
                        "exit_price": px,
                        "sl": pos["sl"],
                        "tp1": pos["tp1"],
                        "tp2": pos["tp2"],
                        "leverage": pos["leverage"],
                        "margin_usd": pos["margin_usd"],
                        "notional_usd": pos["notional_usd"],
                        "exit_fee_usd": round(exit_fee, 4),
                        "realized_pnl_usd": round(_sf(realized, 0.0), 4),
                        "vault_added_usd": round(_sf(vault_added, 0.0), 4),
                        "pnl_pct": round(_sf(pnl_pct, 0.0), 2),
                        "r_multiple": round(_sf(r_mult, 0.0), 2),
                        "exit_reason": hit_reason,
                        "closed_ts_ms": int(time.time() * 1000),
                    }
                    self.closed_trades.append(trade_rec)
                    closed_now.append(trade_rec)

                    metrics = self._compute_metrics_unlocked()
                    self.equity_curve.append({
                        "ts_ms": trade_rec["closed_ts_ms"],
                        "trade_no": len(self.closed_trades),
                        "equity_usd": metrics["equity_usd"],
                        "equity_inr": metrics["equity_inr"],
                        "vault_usd": metrics["vault_usd"],
                    })
                else:
                    still_open.append(pos)
            self.positions = still_open

        for tr in closed_now:
            _ledger_close(tr)
            record_trade_reflection(tr)
            _publish_event("PaperTradeClosed", tr, symbol=tr["symbol"])
        if closed_now:
            m = self.challenge_status()
            _ledger_snapshot(m["equity_usd"], m["equity_inr"], m["vault_usd"], m["ratchet_stage"]["stage_idx"], "trade_close")
            try:
                from app.os_core.risk_ratchet import risk_engine
                last_pnl = sum(_sf(t.get("realized_pnl_usd"), 0.0) for t in closed_now)
                risk_engine.update_equity(m["equity_usd"], realized_pnl_usd=last_pnl, open_positions=len(m["open_positions"]))
            except Exception:
                pass
        return closed_now

    def step_once(self, snapshot: Optional[Dict[str, Any]] = None, decision_override: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        snap = snapshot if isinstance(snapshot, dict) else get_top15_snapshot()
        price_map = {str(p["symbol"]).upper(): _sf(p.get("price"), 0.0) for p in (snap.get("pairs") or []) if p.get("symbol")}
        closed = self.mark_and_close_positions(price_map)

        with self.lock:
            self.ticks += 1
            self.last_tick_ts_ms = int(time.time() * 1000)
            can_open = len(self.positions) < 2 and len(self.closed_trades) < self.max_trades and self.cash_usd > 0.25
            active_eq = self.cash_usd + sum(_sf(p.get("margin_usd"), 0.0) for p in self.positions)
            preset = self.preset
            seed_usd = self.seed_usd
            open_syms = {p["symbol"] for p in self.positions}

        opened_pos = None
        decision = None
        if can_open:
            decision = decision_override if isinstance(decision_override, dict) else run_brain_cycle(snapshot=snap)
            with self.lock:
                self.last_decision = decision
            action = str(decision.get("action") or "HOLD").upper()
            sym = str(decision.get("symbol") or "").upper()
            if action in ("LONG", "SHORT") and not decision.get("vetoed") and sym not in open_syms:
                entry = _sf(decision.get("entry"), 0.0)
                sl = _sf(decision.get("sl"), 0.0)
                tp1 = _sf(decision.get("tp1"), 0.0)
                tp2 = _sf(decision.get("tp2"), tp1)
                gate = _evaluate_via_risk_ratchet(sym, active_eq, entry, sl, tp1, action, preset, seed_usd)
                if gate.get("approved") and gate.get("margin_usd", 0.0) > 0:
                    margin = min(gate["margin_usd"], active_eq * 0.90)
                    lev = max(1.0, gate["leverage"])
                    notional = margin * lev
                    qty = notional / max(entry, 1e-9)
                    entry_fee = notional * (_TAKER_FEE_RATE + _SLIPPAGE_RATE)
                    with self.lock:
                        if margin <= self.cash_usd:
                            self.cash_usd -= margin
                            pos = {
                                "id": uuid.uuid4().hex[:12],
                                "symbol": sym,
                                "direction": action,
                                "entry_price": entry,
                                "mark_price": entry,
                                "sl": sl,
                                "tp1": tp1,
                                "tp2": tp2,
                                "qty": qty,
                                "leverage": round(lev, 2),
                                "margin_usd": round(margin, 4),
                                "notional_usd": round(notional, 4),
                                "entry_fee_usd": round(entry_fee, 4),
                                "upnl_usd": round(-entry_fee, 4),
                                "rr_net": round(_sf(gate.get("rr_net"), decision.get("rr_ratio", 0.0)), 2),
                                "opened_ts_ms": int(time.time() * 1000),
                            }
                            self.positions.append(pos)
                            opened_pos = pos
                    if opened_pos:
                        _ledger_open(opened_pos)
                        _publish_event("PaperTradeOpened", opened_pos, symbol=sym)

        return {
            "ticks": self.ticks,
            "closed_count": len(closed),
            "opened": opened_pos,
            "decision_action": (decision or {}).get("action", "NONE"),
            "challenge": self.challenge_status(),
        }


_state = _AutopilotState()


def _loop_worker() -> None:
    while not _state.stop_event.is_set():
        try:
            _state.step_once()
        except Exception as e:
            with _state.lock:
                _state.last_error = str(e)[:200]
        _state.stop_event.wait(max(3.0, _state.interval_sec))


def start_autopilot(interval_sec: float = 15.0) -> Dict[str, Any]:
    """Start background paper-trading autopilot loop (idempotent)."""
    with _state.lock:
        _state.interval_sec = max(5.0, min(300.0, _sf(interval_sec, 15.0)))
        if _state.running and _state.thread and _state.thread.is_alive():
            return _state.autopilot_status()
        _state.stop_event.clear()
        _state.running = True
        t = threading.Thread(target=_loop_worker, name="quant-os-autopilot", daemon=True)
        _state.thread = t
        t.start()
    _publish_event("AutopilotStarted", {"interval_sec": _state.interval_sec, "mode": "paper"})
    return get_autopilot_status()


def stop_autopilot() -> Dict[str, Any]:
    """Stop background paper-trading autopilot loop."""
    with _state.lock:
        _state.running = False
        _state.stop_event.set()
    _publish_event("AutopilotStopped", {"ticks": _state.ticks})
    return get_autopilot_status()


def get_autopilot_status() -> Dict[str, Any]:
    return _state.autopilot_status()


def get_challenge_status() -> Dict[str, Any]:
    return _state.challenge_status()


def reset_challenge(seed_inr: float = DEFAULT_SEED_INR, preset: str = "aggressive_paper") -> Dict[str, Any]:
    return _state.reset(seed_inr=seed_inr, preset=preset)


def step_autopilot_once(snapshot: Optional[Dict[str, Any]] = None, decision_override: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Execute one deterministic autopilot tick (useful for manual triggers & offline pytest)."""
    return _state.step_once(snapshot=snapshot, decision_override=decision_override)
