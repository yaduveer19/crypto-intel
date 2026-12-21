"""Multi-Strategy Trading Arena — 6 Paper Bots on Identical Live Top-15 Feeds.

Each bot starts with equal ₹1,000 (USD/INR = 90.0 -> $11.1111) and competes under
identical fee/slippage assumptions. Ranked by live Net PnL %.
"""
from __future__ import annotations

import math
import threading
import time
from typing import Any, Dict, List, Optional

from app.os_brain.top15_scanner import get_top15_snapshot

DEFAULT_SEED_INR = 1000.0
DEFAULT_USD_INR = 90.0
_FEE_RATE = 0.0005

BOT_PERSONAS: List[Dict[str, str]] = [
    {"id": "orderflow_scalper", "name": "OrderFlow Scalper", "style": "Momentum + tight spread breakout"},
    {"id": "ict_liq_sweep", "name": "ICT Liquidity Sweep", "style": "FVG / sweep reversal on extended moves"},
    {"id": "vol_squeeze", "name": "Volatility Squeeze", "style": "Tight range expansion capture"},
    {"id": "mean_rev_zscore", "name": "Mean Reversion Z-Score", "style": "Fade extreme 24h extensions"},
    {"id": "funding_carry_arb", "name": "Funding Carry Arb", "style": "Contrarian extreme funding capture"},
    {"id": "ai_council_consensus", "name": "AI Council Consensus", "style": "Composite score + crowd filter"},
]


def _sf(val: Any, default: float = 0.0, ndigits: Optional[int] = None) -> float:
    try:
        f = float(val)
        if not math.isfinite(f):
            return default
        return round(f, ndigits) if ndigits is not None else f
    except (TypeError, ValueError):
        return default


def _choose_signal(bot_id: str, pairs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not pairs:
        return None

    if bot_id == "orderflow_scalper":
        cands = [p for p in pairs if _sf(p.get("spread_bps"), 99.0) <= 6.0 and abs(_sf(p.get("change_24h_pct"), 0.0)) >= 1.0]
        pick = max(cands or pairs, key=lambda p: abs(_sf(p.get("change_24h_pct"), 0.0)))
        direction = "LONG" if _sf(pick.get("change_24h_pct"), 0.0) >= 0 else "SHORT"
        return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.022, "sl_pct": 0.011}

    if bot_id == "ict_liq_sweep":
        pick = max(pairs, key=lambda p: _sf(p.get("range_pct"), 0.0))
        chg = _sf(pick.get("change_24h_pct"), 0.0)
        # Sweep reversal bias when extended intraday
        direction = "SHORT" if chg > 4.0 else ("LONG" if chg < -4.0 else ("LONG" if _sf(pick.get("signal_score"), 0.0) >= 0 else "SHORT"))
        return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.032, "sl_pct": 0.014}

    if bot_id == "vol_squeeze":
        pick = min(pairs, key=lambda p: _sf(p.get("range_pct"), 99.0) if _sf(p.get("range_pct"), 0.0) > 0 else 99.0)
        direction = "LONG" if _sf(pick.get("funding_pct"), 0.0) <= 0.02 else "SHORT"
        return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.025, "sl_pct": 0.012}

    if bot_id == "mean_rev_zscore":
        pick = max(pairs, key=lambda p: abs(_sf(p.get("change_24h_pct"), 0.0)))
        chg = _sf(pick.get("change_24h_pct"), 0.0)
        direction = "SHORT" if chg >= 0 else "LONG"
        return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.02, "sl_pct": 0.012}

    if bot_id == "funding_carry_arb":
        pick = max(pairs, key=lambda p: abs(_sf(p.get("funding_pct"), 0.0)))
        direction = "SHORT" if _sf(pick.get("funding_pct"), 0.0) >= 0 else "LONG"
        return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.018, "sl_pct": 0.012}

    # ai_council_consensus
    pick = max(pairs, key=lambda p: abs(_sf(p.get("signal_score"), 0.0)))
    score = _sf(pick.get("signal_score"), 0.0)
    if abs(score) < 5.0:
        return None
    direction = "LONG" if score > 0 else "SHORT"
    return {"symbol": pick["symbol"], "direction": direction, "price": _sf(pick["price"]), "tp_pct": 0.03, "sl_pct": 0.012}


class _ArenaEngine:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.steps = 0
        self.last_step_ts_ms = 0
        self.seed_inr = DEFAULT_SEED_INR
        self.usd_inr = DEFAULT_USD_INR
        self.bots: Dict[str, Dict[str, Any]] = {}
        self.reset(DEFAULT_SEED_INR)

    def reset(self, seed_inr: float = DEFAULT_SEED_INR) -> Dict[str, Any]:
        eff_inr = max(100.0, _sf(seed_inr, DEFAULT_SEED_INR))
        seed_usd = eff_inr / DEFAULT_USD_INR
        with self.lock:
            self.seed_inr = round(eff_inr, 2)
            self.steps = 0
            self.last_step_ts_ms = 0
            self.bots = {}
            for p in BOT_PERSONAS:
                self.bots[p["id"]] = {
                    "id": p["id"],
                    "name": p["name"],
                    "style": p["style"],
                    "seed_usd": seed_usd,
                    "cash_usd": seed_usd,
                    "peak_usd": seed_usd,
                    "max_dd_pct": 0.0,
                    "position": None,
                    "trade_returns": [],
                    "trade_pnls": [],
                    "wins": 0,
                    "losses": 0,
                    "last_action": "WAIT",
                }
        return self.leaderboard()

    def step(self, snapshot: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        snap = snapshot if isinstance(snapshot, dict) else get_top15_snapshot()
        pairs = list(snap.get("pairs") or [])
        price_map = {str(p["symbol"]).upper(): _sf(p.get("price"), 0.0) for p in pairs if p.get("symbol")}

        with self.lock:
            self.steps += 1
            self.last_step_ts_ms = int(time.time() * 1000)
            for bid, bot in self.bots.items():
                pos = bot["position"]
                if pos:
                    px = _sf(price_map.get(pos["symbol"]), 0.0)
                    if px > 0:
                        pos["mark_price"] = px
                        is_long = pos["direction"] == "LONG"
                        gross = (px - pos["entry"]) * pos["qty"] if is_long else (pos["entry"] - px) * pos["qty"]
                        exit_fee = px * pos["qty"] * _FEE_RATE
                        pos["upnl_usd"] = round(_sf(gross - pos["fee_usd"], 0.0), 4)
                        hit = ""
                        if is_long and px <= pos["sl"]:
                            hit = "SL"
                        elif is_long and px >= pos["tp"]:
                            hit = "TP"
                        elif (not is_long) and px >= pos["sl"]:
                            hit = "SL"
                        elif (not is_long) and px <= pos["tp"]:
                            hit = "TP"
                        if hit:
                            realized = gross - pos["fee_usd"] - exit_fee
                            ret_pct = (realized / max(pos["margin_usd"], 1e-6)) * 100.0
                            bot["cash_usd"] = max(0.0, bot["cash_usd"] + pos["margin_usd"] + realized)
                            bot["trade_pnls"].append(realized)
                            bot["trade_returns"].append(ret_pct)
                            if realized > 0:
                                bot["wins"] += 1
                            else:
                                bot["losses"] += 1
                            bot["position"] = None
                            bot["last_action"] = f"CLOSED_{hit} {pos['symbol']} ({ret_pct:+.2f}%)"
                else:
                    sig = _choose_signal(bid, pairs)
                    if sig and sig["price"] > 0 and bot["cash_usd"] > 0.25:
                        entry = sig["price"]
                        margin = bot["cash_usd"] * 0.50
                        lev = 3.0
                        notional = margin * lev
                        qty = notional / entry
                        fee = notional * _FEE_RATE
                        sl = entry * (1.0 - sig["sl_pct"]) if sig["direction"] == "LONG" else entry * (1.0 + sig["sl_pct"])
                        tp = entry * (1.0 + sig["tp_pct"]) if sig["direction"] == "LONG" else entry * (1.0 - sig["tp_pct"])
                        bot["cash_usd"] -= margin
                        bot["position"] = {
                            "symbol": sig["symbol"],
                            "direction": sig["direction"],
                            "entry": entry,
                            "mark_price": entry,
                            "sl": round(sl, 5),
                            "tp": round(tp, 5),
                            "qty": qty,
                            "leverage": lev,
                            "margin_usd": margin,
                            "fee_usd": fee,
                            "upnl_usd": round(-fee, 4),
                        }
                        bot["last_action"] = f"OPEN_{sig['direction']} {sig['symbol']}"
                    else:
                        bot["last_action"] = "HOLD"

                eq = bot["cash_usd"] + (bot["position"]["margin_usd"] + bot["position"]["upnl_usd"] if bot["position"] else 0.0)
                if eq > bot["peak_usd"]:
                    bot["peak_usd"] = eq
                dd = ((bot["peak_usd"] - eq) / max(bot["peak_usd"], 1e-9)) * 100.0
                if dd > bot["max_dd_pct"]:
                    bot["max_dd_pct"] = dd

        return self.leaderboard()

    def leaderboard(self) -> Dict[str, Any]:
        with self.lock:
            rows: List[Dict[str, Any]] = []
            for bot in self.bots.values():
                pos = bot["position"]
                eq_usd = bot["cash_usd"] + (pos["margin_usd"] + pos["upnl_usd"] if pos else 0.0)
                net_pnl_usd = eq_usd - bot["seed_usd"]
                net_pnl_pct = (net_pnl_usd / max(bot["seed_usd"], 1e-9)) * 100.0
                trades = len(bot["trade_pnls"])
                win_rate = (bot["wins"] / trades * 100.0) if trades > 0 else 0.0
                gross_w = sum(x for x in bot["trade_pnls"] if x > 0)
                gross_l = abs(sum(x for x in bot["trade_pnls"] if x <= 0))
                pf = (gross_w / gross_l) if gross_l > 1e-9 else (round(gross_w, 2) if gross_w > 0 else 0.0)
                rets = bot["trade_returns"]
                if len(rets) >= 2:
                    mean_r = sum(rets) / len(rets)
                    var_r = sum((r - mean_r) ** 2 for r in rets) / (len(rets) - 1)
                    sharpe = (mean_r / math.sqrt(max(var_r, 1e-9))) * math.sqrt(len(rets))
                else:
                    sharpe = 0.0

                rows.append({
                    "id": bot["id"],
                    "name": bot["name"],
                    "style": bot["style"],
                    "equity_usd": round(_sf(eq_usd, 0.0), 4),
                    "equity_inr": round(_sf(eq_usd * self.usd_inr, 0.0), 2),
                    "net_pnl_usd": round(_sf(net_pnl_usd, 0.0), 4),
                    "net_pnl_pct": round(_sf(net_pnl_pct, 0.0), 2),
                    "win_rate": round(_sf(win_rate, 0.0), 2),
                    "profit_factor": round(_sf(min(pf, 999.0), 0.0), 2),
                    "max_drawdown_pct": round(_sf(bot["max_dd_pct"], 0.0), 2),
                    "sharpe_proxy": round(_sf(sharpe, 0.0), 2),
                    "trades": trades,
                    "wins": bot["wins"],
                    "losses": bot["losses"],
                    "open_position": (
                        {
                            "symbol": pos["symbol"],
                            "direction": pos["direction"],
                            "entry": pos["entry"],
                            "mark_price": pos["mark_price"],
                            "upnl_usd": pos["upnl_usd"],
                        }
                        if pos else None
                    ),
                    "last_action": bot["last_action"],
                })

            rows.sort(key=lambda r: (r["net_pnl_pct"], r["win_rate"]), reverse=True)
            for idx, r in enumerate(rows, start=1):
                r["rank"] = idx

            return {
                "ts_ms": int(time.time() * 1000),
                "steps": self.steps,
                "last_step_ts_ms": self.last_step_ts_ms,
                "seed_inr": self.seed_inr,
                "usd_inr": self.usd_inr,
                "bot_count": len(rows),
                "leaderboard": rows,
            }


_arena = _ArenaEngine()


def get_arena_leaderboard() -> Dict[str, Any]:
    return _arena.leaderboard()


def step_arena(snapshot: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return _arena.step(snapshot=snapshot)


def reset_arena(seed_inr: float = DEFAULT_SEED_INR) -> Dict[str, Any]:
    return _arena.reset(seed_inr=seed_inr)
