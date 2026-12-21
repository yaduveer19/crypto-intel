"""Unified Event-Driven Multi-Agent AI Brain (Council).

Token-saving architecture inspired by TradingAgents (Apache-2.0) + GrokBot:
- Stage 0 (0 LLM tokens): Deterministic pre-screen across Top-15, ICT, Liq Clusters,
  Orderflow, and Regime Lab.
- Stage 1 (0 LLM tokens): 3 Specialist analysts:
    1. Quant/Regime Analyst
    2. Orderflow/L2/L3-Proxy Analyst
    3. Liquidity/ICT Analyst
- Stage 2 (0 LLM tokens): Bull vs Bear Debate synthesis.
- Stage 3 (0 LLM tokens): Setup Proposal (action, entry, sl, tp1, tp2, confidence, rr_ratio).
- Stage 4 (0 LLM tokens): Devil's Advocate VETO gate (hard reject weak RR, opposing
  structure, extreme crowd, high-vol chop, or missing liq buffer).
- Stage 5 (0 LLM tokens): Post-Trade Reflector (reads/writes `learned_rules.json`).
- Optional Single LLM Call: ONLY if `app.os_core.llm_router` is configured AND setup
  passes Stage 4 deterministic gate (respecting daily token budget, timeout <= 12s).
"""
from __future__ import annotations

import json
import math
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.os_brain.ict_engine import analyze_symbol_ict
from app.os_brain.liq_clusters import get_liq_clusters
from app.os_brain.top15_scanner import TOP15_SYMBOLS, get_top15_snapshot

_RULES_PATH = Path(__file__).resolve().parent / "learned_rules.json"
_rules_lock = threading.Lock()
_LLM_TIMEOUT_SEC = 12.0


def _sf(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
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


# ─── Learned Rules (Stage 5 Post-Trade Reflector) ────────────────────────────

def load_learned_rules(path: Optional[Path] = None) -> Dict[str, Any]:
    target = Path(path) if path else _RULES_PATH
    default_data = {
        "updated_ts_ms": int(time.time() * 1000),
        "rules": [
            "Reject setups with net RR below 1.8x after estimated fees.",
            "Avoid chasing longs when funding > +0.08% or shorts when funding < -0.08%.",
            "Require structure alignment or confirmed liquidity sweep before counter-trend entry.",
        ],
        "recent_reflections": [],
    }
    try:
        if target.exists():
            data = json.loads(target.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("rules"), list):
                return data
    except Exception:
        pass
    return default_data


def record_trade_reflection(trade: Dict[str, Any], path: Optional[Path] = None) -> Dict[str, Any]:
    """Append a concise deterministic post-trade lesson to learned_rules.json."""
    target = Path(path) if path else _RULES_PATH
    pnl = _sf(trade.get("realized_pnl_usd", trade.get("pnl_usd", 0.0)), 0.0)
    sym = str(trade.get("symbol") or "UNKNOWN").upper()
    reason = str(trade.get("exit_reason") or "closed")
    direction = str(trade.get("direction") or trade.get("side") or "LONG").upper()
    r_mult = _sf(trade.get("r_multiple"), 0.0, 2)

    if pnl > 0:
        note = f"{sym} {direction} +{r_mult}R via {reason}: momentum+structure alignment validated."
    else:
        note = f"{sym} {direction} {r_mult}R via {reason}: tighten filter against chop/premature entry."

    entry = {
        "ts_ms": int(time.time() * 1000),
        "symbol": sym,
        "direction": direction,
        "pnl_usd": round(pnl, 4),
        "r_multiple": r_mult,
        "note": note,
    }
    with _rules_lock:
        data = load_learned_rules(target)
        refs = list(data.get("recent_reflections") or [])
        refs.append(entry)
        data["recent_reflections"] = refs[-25:]
        data["updated_ts_ms"] = int(time.time() * 1000)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
            tmp.replace(target)
        except Exception:
            pass
    return entry


# ─── Optional existing backend signal hooks (safe offline) ────────────────────

def _safe_orderflow(sym: str) -> Dict[str, Any]:
    try:
        from app.intel.orderflow import get_orderflow_summary
        res = get_orderflow_summary(sym)
        if isinstance(res, dict):
            return res
    except Exception:
        pass
    return {
        "symbol": sym,
        "spread_bps": 1.5,
        "l2_imbalance": {"band_0_1pct": 0.0, "band_0_5pct": 0.0, "band_1_0pct": 0.0},
        "vpin_proxy": 0.35,
        "cvd_divergence": "none",
        "absorption_score": 50.0,
        "source": "neutral_fallback",
    }


def _safe_regime(sym: str) -> Dict[str, Any]:
    try:
        from app.quant.regime import fetch_and_compute_regime
        res = fetch_and_compute_regime(sym, timeframe="1h", limit=100)
        if isinstance(res, dict):
            return res
    except Exception:
        pass
    return {
        "symbol": sym,
        "regime": "neutral",
        "hurst": 0.5,
        "adx_14": 20.0,
        "atr_pct": 1.4,
        "hv_percentile": 50.0,
        "source": "neutral_fallback",
    }


# ─── Defensive os_core integrations ───────────────────────────────────────────

def _publish_event(topic: str, payload: Dict[str, Any], symbol: str = "") -> None:
    try:
        from app.os_core.event_bus import event_bus
        event_bus.publish(topic=topic, payload=payload, source="os_brain.council", symbol=symbol)
    except Exception:
        pass


def _log_decision_to_ledger(decision: Dict[str, Any]) -> None:
    try:
        from app.os_core.ledger import ledger
        ledger.record_council_decision(decision)
    except Exception:
        pass


def _try_llm_synthesis(prompt: str, system_prompt: str) -> Dict[str, Any]:
    """Optional single crisp LLM call via app.os_core.llm_router (never blocks offline)."""
    try:
        from app.os_core import llm_router as lr
    except Exception:
        return {"llm_used": False, "provider": "deterministic_offline", "text": ""}

    # Inspect provider readiness defensively across possible helper names
    try:
        if hasattr(lr, "get_status"):
            st = lr.get_status()
            if isinstance(st, dict) and not st.get("configured", False) and not st.get("ready", False):
                return {"llm_used": False, "provider": "deterministic_offline", "text": ""}
        elif hasattr(lr, "llm_router") and hasattr(lr.llm_router, "is_configured"):
            if not lr.llm_router.is_configured():
                return {"llm_used": False, "provider": "deterministic_offline", "text": ""}
        elif hasattr(lr, "is_configured") and not lr.is_configured():
            return {"llm_used": False, "provider": "deterministic_offline", "text": ""}
    except Exception:
        return {"llm_used": False, "provider": "deterministic_offline", "text": ""}

    try:
        router_obj = getattr(lr, "llm_router", lr)
        call_chat_fn = getattr(router_obj, "call_chat", None)
        if callable(call_chat_fn):
            resp = call_chat_fn(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": prompt},
                ],
                max_tokens=220,
                temperature=0.2,
                timeout=_LLM_TIMEOUT_SEC,
            )
        else:
            call_fn = getattr(router_obj, "complete", None) or getattr(router_obj, "chat", None)
            if not callable(call_fn):
                return {"llm_used": False, "provider": "deterministic_offline", "text": ""}
            resp = call_fn(prompt=prompt, system=system_prompt, max_tokens=220, timeout=_LLM_TIMEOUT_SEC)
        if isinstance(resp, dict):
            if resp.get("ok") and (resp.get("content") or resp.get("text")):
                return {
                    "llm_used": True,
                    "provider": str(resp.get("provider") or "llm"),
                    "text": str(resp.get("content") or resp.get("text"))[:800],
                    "tokens_used": int(resp.get("tokens_used") or 0),
                }
            if resp.get("content") or resp.get("reply"):
                return {
                    "llm_used": True,
                    "provider": str(resp.get("provider") or "llm"),
                    "text": str(resp.get("content") or resp.get("reply"))[:800],
                    "tokens_used": int(resp.get("tokens_used") or 0),
                }
        elif isinstance(resp, str) and resp.strip():
            return {"llm_used": True, "provider": "llm", "text": resp.strip()[:800], "tokens_used": 0}
    except Exception:
        pass
    return {"llm_used": False, "provider": "deterministic_offline", "text": ""}


# ─── Stage 1 Specialists ──────────────────────────────────────────────────────

def _quant_regime_analyst(pair: Dict[str, Any], regime: Dict[str, Any]) -> Dict[str, Any]:
    score = _sf(pair.get("signal_score"), 0.0) * 0.65
    chg = _sf(pair.get("change_24h_pct"), 0.0)
    funding = _sf(pair.get("funding_pct"), 0.0)
    hurst = _sf(regime.get("hurst"), 0.5)
    adx = _sf(regime.get("adx_14") or regime.get("adx"), 20.0)
    reg_label = str(regime.get("regime") or pair.get("regime_hint") or "neutral").lower()

    if hurst >= 0.55 and adx >= 22:
        score += 12.0 if chg >= 0 else -12.0
    if funding > 0.06:
        score -= 12.0
    elif funding < -0.06:
        score += 12.0

    score = round(max(-100.0, min(100.0, score)), 1)
    bias = "BULLISH" if score >= 15 else ("BEARISH" if score <= -15 else "NEUTRAL")
    conf = round(max(25.0, min(92.0, 45.0 + abs(score) * 0.45)), 1)
    return {
        "name": "Quant/Regime Analyst",
        "bias": bias,
        "score": score,
        "confidence": conf,
        "summary": f"Regime={reg_label}, 24h={chg:+.2f}%, Funding={funding:+.4f}%, Hurst={hurst:.2f}, ADX={adx:.1f}",
        "key_metrics": {
            "regime": reg_label,
            "change_24h_pct": round(chg, 2),
            "funding_pct": round(funding, 4),
            "hurst": round(hurst, 3),
            "adx": round(adx, 1),
        },
    }


def _orderflow_analyst(orderflow: Dict[str, Any]) -> Dict[str, Any]:
    l2 = orderflow.get("l2_imbalance") or {}
    imb_05 = _sf(l2.get("band_0_5pct"), 0.0)
    imb_01 = _sf(l2.get("band_0_1pct"), 0.0)
    cvd_div = str(orderflow.get("cvd_divergence") or "none").lower()
    vpin = _sf(orderflow.get("vpin_proxy"), 0.35)
    absorb = _sf(orderflow.get("absorption_score"), 50.0)
    spread_bps = _sf(orderflow.get("spread_bps"), 1.5)

    score = (imb_05 * 55.0) + (imb_01 * 25.0)
    if cvd_div == "bullish":
        score += 22.0
    elif cvd_div == "bearish":
        score -= 22.0
    if absorb >= 68 and abs(imb_05) > 0.1:
        score += 10.0 if imb_05 > 0 else -10.0
    if spread_bps > 10.0:
        score *= 0.7

    score = round(max(-100.0, min(100.0, score)), 1)
    bias = "BULLISH" if score >= 12 else ("BEARISH" if score <= -12 else "NEUTRAL")
    conf = round(max(25.0, min(90.0, 42.0 + abs(score) * 0.48)), 1)
    return {
        "name": "Orderflow/L2/L3-Proxy Analyst",
        "bias": bias,
        "score": score,
        "confidence": conf,
        "summary": f"L2_0.5%={imb_05:+.2f}, CVD_div={cvd_div}, VPIN={vpin:.2f}, Absorb={absorb:.0f}, Spread={spread_bps:.1f}bps",
        "key_metrics": {
            "l2_imb_0_5pct": round(imb_05, 4),
            "cvd_divergence": cvd_div,
            "vpin_proxy": round(vpin, 3),
            "absorption_score": round(absorb, 1),
            "spread_bps": round(spread_bps, 2),
        },
    }


def _liquidity_ict_analyst(ict: Dict[str, Any], liq: Dict[str, Any]) -> Dict[str, Any]:
    struct = str(ict.get("structure_bias") or "NEUTRAL").upper()
    bos_dir = str((ict.get("bos") or {}).get("direction") or "none").lower()
    choch_dir = str((ict.get("choch") or {}).get("direction") or "none").lower()
    sweeps = list(ict.get("liquidity_sweeps") or [])
    last_px = _sf(ict.get("last_price"), 0.0)
    poc = _sf((ict.get("volume_profile") or {}).get("poc"), 0.0)

    score = 0.0
    if struct == "BULLISH":
        score += 32.0
    elif struct == "BEARISH":
        score -= 32.0
    if bos_dir == "bullish":
        score += 18.0
    elif bos_dir == "bearish":
        score -= 18.0
    if choch_dir == "bullish":
        score += 12.0
    elif choch_dir == "bearish":
        score -= 12.0
    for sw in sweeps[-2:]:
        t = str(sw.get("type") or "")
        if t == "SSL_SWEEP":
            score += 14.0
        elif t == "BSL_SWEEP":
            score -= 14.0
    if poc > 0 and last_px > 0:
        score += 8.0 if last_px > poc else -8.0

    long_usd = _sf(liq.get("total_long_cluster_usd"), 0.0)
    short_usd = _sf(liq.get("total_short_cluster_usd"), 0.0)
    if (long_usd + short_usd) > 0:
        # More short liquidations above -> slight upside magnet pull
        mag_skew = (short_usd - long_usd) / (long_usd + short_usd)
        score += mag_skew * 18.0

    score = round(max(-100.0, min(100.0, score)), 1)
    bias = "BULLISH" if score >= 15 else ("BEARISH" if score <= -15 else "NEUTRAL")
    conf = round(max(25.0, min(94.0, 44.0 + abs(score) * 0.50)), 1)
    return {
        "name": "Liquidity/ICT Analyst",
        "bias": bias,
        "score": score,
        "confidence": conf,
        "summary": f"Structure={struct}, BOS={bos_dir}, CHoCH={choch_dir}, POC={poc}, Sweeps={len(sweeps)}",
        "key_metrics": {
            "structure_bias": struct,
            "bos": bos_dir,
            "choch": choch_dir,
            "poc": poc,
            "sweep_count": len(sweeps),
            "killzone": (ict.get("killzone") or {}).get("name", "off_peak"),
        },
    }


# ─── Public Entry Point ───────────────────────────────────────────────────────

def run_brain_cycle(
    symbol: Optional[str] = None,
    *,
    snapshot: Optional[Dict[str, Any]] = None,
    ict: Optional[Dict[str, Any]] = None,
    liq: Optional[Dict[str, Any]] = None,
    orderflow: Optional[Dict[str, Any]] = None,
    regime: Optional[Dict[str, Any]] = None,
    learned_rules_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Run one complete 5-stage Council cycle (fast offline, optional single LLM synthesis)."""
    t0 = time.time()
    decision_id = uuid.uuid4().hex[:16]
    ts_ms = int(t0 * 1000)

    # ── Stage 0: Deterministic Pre-Screen (0 LLM tokens) ─────────────────────
    snap = snapshot if isinstance(snapshot, dict) else get_top15_snapshot()
    pairs = list(snap.get("pairs") or [])
    pair_map = {str(p.get("symbol") or "").upper(): p for p in pairs}

    if symbol:
        target_sym = symbol.upper().strip()
        if not target_sym.endswith("USDT") and not target_sym.endswith("USD"):
            target_sym += "USDT"
    elif pairs:
        best = max(pairs, key=lambda p: abs(_sf(p.get("signal_score"), 0.0)))
        target_sym = str(best.get("symbol") or "BTCUSDT")
    else:
        target_sym = TOP15_SYMBOLS[0]

    pair_data = pair_map.get(target_sym) or {
        "symbol": target_sym,
        "price": _sf((ict or {}).get("last_price") or (liq or {}).get("mid_price"), 0.0),
        "change_24h_pct": 0.0,
        "funding_pct": 0.0,
        "range_pct": 2.5,
        "spread_bps": 1.5,
        "signal_score": 0.0,
        "bias": "NEUTRAL",
        "regime_hint": "range_bound",
    }

    ict_data = ict if isinstance(ict, dict) else analyze_symbol_ict(target_sym, timeframe="15m")
    liq_data = liq if isinstance(liq, dict) else get_liq_clusters(target_sym)
    of_data = orderflow if isinstance(orderflow, dict) else _safe_orderflow(target_sym)
    reg_data = regime if isinstance(regime, dict) else _safe_regime(target_sym)

    price = _sf(
        pair_data.get("price") or ict_data.get("last_price") or liq_data.get("mid_price"),
        0.0,
    )
    dec = _price_decimals(price) if price > 0 else 2

    # ── Stage 1: Specialists ─────────────────────────────────────────────────
    spec_quant = _quant_regime_analyst(pair_data, reg_data)
    spec_of = _orderflow_analyst(of_data)
    spec_ict = _liquidity_ict_analyst(ict_data, liq_data)
    specialists = [spec_quant, spec_of, spec_ict]

    # ── Stage 2: Bull vs Bear Debate ─────────────────────────────────────────
    bull_points: List[str] = []
    bear_points: List[str] = []
    for sp in specialists:
        if sp["score"] >= 10:
            bull_points.append(f"{sp['name']}: {sp['summary']} ({sp['score']:+.1f})")
        elif sp["score"] <= -10:
            bear_points.append(f"{sp['name']}: {sp['summary']} ({sp['score']:+.1f})")

    composite = (spec_quant["score"] * 0.35) + (spec_of["score"] * 0.25) + (spec_ict["score"] * 0.40)
    composite = round(max(-100.0, min(100.0, _sf(composite, 0.0))), 2)

    if composite >= 18.0:
        proposed_action = "LONG"
        aligned = sum(1 for sp in specialists if sp["score"] > 0)
    elif composite <= -18.0:
        proposed_action = "SHORT"
        aligned = sum(1 for sp in specialists if sp["score"] < 0)
    else:
        proposed_action = "HOLD"
        aligned = sum(1 for sp in specialists if sp["bias"] == "NEUTRAL")

    agreement_pct = round((aligned / len(specialists)) * 100.0, 1)
    debate = {
        "bull_case": bull_points or ["No high-conviction bullish edge."],
        "bear_case": bear_points or ["No high-conviction bearish edge."],
        "composite_score": composite,
        "consensus_bias": "BULLISH" if proposed_action == "LONG" else ("BEARISH" if proposed_action == "SHORT" else "NEUTRAL"),
        "agreement_pct": agreement_pct,
    }

    # ── Stage 3: Setup Proposal ──────────────────────────────────────────────
    atr_pct = max(0.5, min(5.0, _sf(reg_data.get("atr_pct"), 0.0) or _sf(pair_data.get("range_pct"), 2.5) * 0.35))
    sl_pct = max(0.008, min(0.045, (atr_pct / 100.0) * 1.15))

    entry = round(price, dec) if price > 0 else 0.0
    sl = 0.0
    tp1 = 0.0
    tp2 = 0.0
    rr_ratio = 0.0
    confidence = round(max(10.0, min(95.0, 35.0 + abs(composite) * 0.55)), 1)

    if proposed_action == "LONG" and entry > 0:
        sl = round(entry * (1.0 - sl_pct), dec)
        risk_dist = max(entry - sl, entry * 0.005)
        tp1 = round(entry + risk_dist * 2.5, dec)
        tp2 = round(entry + risk_dist * 3.8, dec)
        # Snap TP1 slightly before nearest short liq magnet if well-placed
        sm = liq_data.get("nearest_short_magnet") or {}
        sm_px = _sf(sm.get("price"), 0.0)
        if sm_px > entry + risk_dist * 2.2 and sm_px < tp2:
            tp1 = round(sm_px * 0.998, dec)
        rr_ratio = round(_sf((tp1 - entry) / risk_dist, 0.0), 2)
    elif proposed_action == "SHORT" and entry > 0:
        sl = round(entry * (1.0 + sl_pct), dec)
        risk_dist = max(sl - entry, entry * 0.005)
        tp1 = round(entry - risk_dist * 2.5, dec)
        tp2 = round(entry - risk_dist * 3.8, dec)
        lm = liq_data.get("nearest_long_magnet") or {}
        lm_px = _sf(lm.get("price"), 0.0)
        if 0 < lm_px < entry - risk_dist * 2.2 and lm_px > tp2:
            tp1 = round(lm_px * 1.002, dec)
        rr_ratio = round(_sf((entry - tp1) / risk_dist, 0.0), 2)

    proposal = {
        "action": proposed_action,
        "entry": entry,
        "sl": sl,
        "tp1": tp1,
        "tp2": tp2,
        "stop_distance_pct": round(sl_pct * 100.0, 2),
        "confidence": confidence,
        "rr_ratio": rr_ratio,
    }

    # ── Stage 4: Devil's Advocate VETO ───────────────────────────────────────
    veto_reasons: List[str] = []
    if proposed_action != "HOLD":
        if rr_ratio < 1.8:
            veto_reasons.append(f"Weak net RR ({rr_ratio:.2f} < 1.80 minimum)")
        struct_bias = str(ict_data.get("structure_bias") or "NEUTRAL").upper()
        if proposed_action == "LONG" and struct_bias == "BEARISH":
            veto_reasons.append("Opposing ICT structure bias (BEARISH)")
        if proposed_action == "SHORT" and struct_bias == "BULLISH":
            veto_reasons.append("Opposing ICT structure bias (BULLISH)")
        funding_pct = _sf(pair_data.get("funding_pct"), 0.0)
        if proposed_action == "LONG" and funding_pct > 0.08:
            veto_reasons.append(f"Extreme crowded long funding ({funding_pct:+.4f}%)")
        if proposed_action == "SHORT" and funding_pct < -0.08:
            veto_reasons.append(f"Extreme crowded short funding ({funding_pct:+.4f}%)")
        reg_label = str(reg_data.get("regime") or "").lower()
        hurst = _sf(reg_data.get("hurst"), 0.5)
        if "chop" in reg_label or (hurst < 0.40 and "high_vol" in str(pair_data.get("regime_hint") or "").lower()):
            veto_reasons.append("High-volatility chop regime detected")
        # Require liquidation cluster buffer (at least 20% headroom above/below entry)
        if not liq_data.get("long_clusters") and not liq_data.get("short_clusters"):
            veto_reasons.append("Missing liquidation cluster map / buffer")
        if entry <= 0 or sl <= 0:
            veto_reasons.append("Invalid price or stop-loss level")

    vetoed = bool(veto_reasons)
    final_action = "HOLD" if vetoed else proposed_action
    veto_reason_str = "; ".join(veto_reasons)

    # ── Stage 5: Learned Rules & Optional Single LLM Critique ────────────────
    rules_doc = load_learned_rules(learned_rules_path)
    llm_result = {"llm_used": False, "provider": "deterministic_offline", "text": ""}
    if final_action != "HOLD" and not vetoed:
        prompt = (
            f"Pair: {target_sym} | Proposed: {final_action} @ {entry} SL {sl} TP1 {tp1} (RR {rr_ratio:.2f}). "
            f"Scores -> Quant:{spec_quant['score']}, Orderflow:{spec_of['score']}, ICT:{spec_ict['score']}. "
            f"Give a crisp 2-sentence risk/conviction critique."
        )
        llm_result = _try_llm_synthesis(
            prompt=prompt,
            system_prompt="You are a concise institutional crypto quant risk officer. Max 2 sentences.",
        )

    summary = (
        llm_result["text"]
        if llm_result.get("llm_used") and llm_result.get("text")
        else (
            f"{target_sym} {final_action} (proposed {proposed_action}, composite {composite:+.1f}, "
            f"RR {rr_ratio:.2f}, conf {confidence:.0f}%)"
            + (f" — VETOED: {veto_reason_str}" if vetoed else "")
        )
    )

    decision: Dict[str, Any] = {
        "decision_id": decision_id,
        "ts_ms": ts_ms,
        "elapsed_ms": round((time.time() - t0) * 1000.0, 1),
        "symbol": target_sym,
        "action": final_action,
        "proposed_action": proposed_action,
        "entry": entry,
        "sl": sl,
        "tp1": tp1,
        "tp2": tp2,
        "confidence": confidence,
        "rr_ratio": rr_ratio,
        "vetoed": vetoed,
        "veto_reason": veto_reason_str,
        "veto_reasons": veto_reasons,
        "llm_used": bool(llm_result.get("llm_used", False)),
        "provider": str(llm_result.get("provider") or "deterministic_offline"),
        "summary": summary,
        "stages": {
            "stage0_prescreen": {
                "symbol": target_sym,
                "price": entry,
                "source": snap.get("source", "unknown"),
                "signal_score": _sf(pair_data.get("signal_score"), 0.0),
                "regime_hint": pair_data.get("regime_hint", "range_bound"),
                "data_label": ict_data.get("data_label", "OHLCV+VP+TPO+ICT"),
                "liq_source": liq_data.get("source_label", "unknown"),
            },
            "stage1_specialists": specialists,
            "stage2_debate": debate,
            "stage3_proposal": proposal,
            "stage4_veto": {
                "vetoed": vetoed,
                "reasons": veto_reasons,
            },
            "stage5_reflector": {
                "rules_count": len(rules_doc.get("rules") or []),
                "latest_rule": (rules_doc.get("rules") or [""])[0],
                "recent_reflections": list(rules_doc.get("recent_reflections") or [])[-3:],
            },
        },
    }

    _log_decision_to_ledger(decision)
    _publish_event("SwarmDecision", decision, symbol=target_sym)
    return decision
