"""Signal grading — replay a registered strategy bar-by-bar on REAL klines,
then check every historical call against the candles that came after:
TARGET_HIT / STOP_HIT / OPEN. Nothing is dropped — every call gets a grade."""
import math
import time
from typing import List, Optional

from app.intel.fetcher import cached


def _safe_float(val: Optional[float], default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def _grade_forward(klines: list, i: int, side: str, sl: float, tp: float,
                   max_bars: int = 96) -> dict:
    """Walk forward from bar i+1; same-bar ambiguity resolves to STOP (conservative)."""
    base = _safe_float(klines[i].get("close"))
    if base <= 0:
        return {"grade": "OPEN", "exit": 0.0, "bars": 0, "pnl_pct": 0.0}
    for j in range(i + 1, min(i + 1 + max_bars, len(klines))):
        bar = klines[j]
        hi = _safe_float(bar.get("high"), base)
        lo = _safe_float(bar.get("low"), base)
        if side == "BULL":
            if sl and sl > 0 and lo <= sl:
                return {"grade": "STOP_HIT", "exit": sl, "bars": j - i,
                        "pnl_pct": round(_safe_float((sl / base - 1) * 100), 3)}
            if tp and tp > 0 and hi >= tp:
                return {"grade": "TARGET_HIT", "exit": tp, "bars": j - i,
                        "pnl_pct": round(_safe_float((tp / base - 1) * 100), 3)}
        else:
            if sl and sl > 0 and hi >= sl:
                return {"grade": "STOP_HIT", "exit": sl, "bars": j - i,
                        "pnl_pct": round(_safe_float((base / sl - 1) * 100), 3)}
            if tp and tp > 0 and lo <= tp:
                return {"grade": "TARGET_HIT", "exit": tp, "bars": j - i,
                        "pnl_pct": round(_safe_float((base / tp - 1) * 100), 3)}
    last = klines[min(i + max_bars, len(klines) - 1)]
    px = _safe_float(last.get("close"), base)
    if px <= 0:
        pnl = 0.0
    else:
        pnl = (px / base - 1) * 100 if side == "BULL" else (base / px - 1) * 100
    return {"grade": "OPEN", "exit": px, "bars": min(max_bars, len(klines) - 1 - i),
            "pnl_pct": round(_safe_float(pnl), 3)}


def grade_signals(symbol: str, strategy_key: str = "trend_following",
                  timeframe: str = "15m", limit: int = 400,
                  trades: Optional[list] = None) -> dict:
    def build():
        from app.exchange.aggregator import aggregator
        from app.strategies.engine import get_strategy

        strat = get_strategy(strategy_key)
        if not strat:
            return {"error": f"Unknown strategy '{strategy_key}'", "signals": []}
        klines = aggregator.get_klines(symbol, timeframe=timeframe, limit=limit)
        if not klines or len(klines) < 80:
            return {"error": "Not enough klines to grade", "signals": []}

        # Fetch trade tape once if caller didn't provide it and strategy accepts trades
        tape = trades
        if tape is None and strategy_key in ("cvd_divergence", "order_flow_momentum"):
            try:
                tape = aggregator.get_recent_trades(symbol, limit=300)
            except Exception:
                tape = None

        signals: List[dict] = []
        last_state = "NEUTRAL"
        next_allowed = 0
        warmup = 60
        for i in range(warmup, len(klines) - 1):
            if i < next_allowed:
                continue
            try:
                window = klines[:i + 1]
                if tape is not None:
                    # Only pass trades up to current bar timestamp to avoid lookahead
                    bar_ts = _safe_float(klines[i].get("time"))
                    bar_trades = [t for t in tape if _safe_float(t.get("time")) <= bar_ts] if bar_ts > 0 else tape
                    r = strat.analyze(symbol, window, params=None, trades=bar_trades or None)
                else:
                    r = strat.analyze(symbol, window, params=None)
            except TypeError:
                try:
                    r = strat.analyze(symbol, klines[:i + 1], params=None)
                except Exception:
                    continue
            except Exception:
                continue
            state = r.bias if r else "NEUTRAL"
            if state in ("BULL", "BEAR") and last_state == "NEUTRAL":
                entry = _safe_float(klines[i].get("close"))
                if entry <= 0:
                    last_state = state
                    continue
                sl = _safe_float(r.stop_loss) if r and r.stop_loss else (entry * 0.98 if state == "BULL" else entry * 1.02)
                tp = _safe_float(r.tp1) if r and r.tp1 else (entry * 1.03 if state == "BULL" else entry * 0.97)
                if sl <= 0:
                    sl = entry * 0.98 if state == "BULL" else entry * 1.02
                if tp <= 0:
                    tp = entry * 1.03 if state == "BULL" else entry * 0.97
                g = _grade_forward(klines, i, state, sl, tp)
                signals.append({
                    "time": klines[i]["time"], "bias": state, "tier": r.tier if r else "LOW",
                    "entry": round(entry, 6), "sl": round(sl, 6), "tp": round(tp, 6),
                    "strategy": strategy_key, "reasoning": (r.reasoning if r else "")[:160],
                    **g,
                })
                # cooldown = grade window so positions never overlap
                next_allowed = i + min(96, len(klines) - i - 1)
            last_state = state

        closed = [s for s in signals if s["grade"] != "OPEN"]
        targets = sum(1 for s in signals if s["grade"] == "TARGET_HIT")
        stops = sum(1 for s in signals if s["grade"] == "STOP_HIT")
        avg_pnl = sum(_safe_float(s["pnl_pct"]) for s in signals) / len(signals) if signals else 0.0
        net_pnl = sum(_safe_float(s["pnl_pct"]) for s in signals)
        summary = {
            "total": len(signals),
            "target_hit": targets,
            "stop_hit": stops,
            "open": sum(1 for s in signals if s["grade"] == "OPEN"),
            "win_rate": round(targets / len(closed) * 100, 1) if closed else 0.0,
            "avg_pnl_pct": round(_safe_float(avg_pnl), 3),
            "net_pnl_pct": round(_safe_float(net_pnl), 2),
        }
        return {"symbol": symbol, "strategy": strategy_key, "timeframe": timeframe,
                "summary": summary, "signals": signals[-30:][::-1],
                "method": "strategy replayed bar-by-bar on real candles; grades from forward candles",
                "live": True, "updated": int(time.time())}

    return cached(f"grade_{symbol}_{strategy_key}_{timeframe}", 120, build,
                  default={"signals": [], "summary": {}, "error": "grading unavailable"})
