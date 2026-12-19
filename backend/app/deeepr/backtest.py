"""Backtest engine + plain-English strategy compiler.

Rules JSON (deeepr-style):
{
  "tf": "1h", "side": "long",
  "entry": [{"ind": "rsi", "period": 14, "op": "lt", "val": 30},
            {"ind": "close", "op": "gt_ema", "val": 200}],
  "exit":   [{"ind": "rsi", "period": 14, "op": "gt", "val": 70}],
  "sl_pct": 2.0, "tp_pct": 3.0, "max_bars": 48,
  "fee_bps": 5.0, "slippage_bps": 2.0
}

Supported indicators: close, open, high, low, volume, rsi, ema, macd_hist,
bb_pos, atr_pct, change_pct, vol_ratio, sma
Ops: gt, lt, gt_eq, lt_eq, cross_above, cross_below, gt_ema, lt_ema
(close/open/high/low/ema/sma vs an EMA value)
"""
import json
import math
import os
import re
from typing import List, Optional

LLM_URL = os.getenv("LLM_API_URL", "https://apihub.agnes-ai.com/v1/chat/completions")
LLM_KEY = os.getenv("LLM_API_KEY") or os.getenv("AGNES_API_KEY") or ""
LLM_MODEL = os.getenv("LLM_MODEL", "agnes-3.0-flash")

SECONDS_PER_YEAR = 365.0 * 86400.0


def _finite(val: Optional[float], default: Optional[float] = None) -> Optional[float]:
    if val is None:
        return default
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


# ─── indicator math ───────────────────────────────────────────────────────────

def _sma_series(vals: List[float], period: int) -> List[Optional[float]]:
    n = len(vals)
    out: List[Optional[float]] = [None] * n
    if period <= 0 or n < period:
        return out
    window_sum = sum(vals[:period])
    out[period - 1] = window_sum / period
    for i in range(period, n):
        window_sum += vals[i] - vals[i - period]
        out[i] = window_sum / period
    return out


def _ema_series(vals: List[float], period: int) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(vals)
    if period <= 0 or len(vals) < period:
        return out
    k = 2.0 / (period + 1.0)
    e = sum(vals[:period]) / period
    out[period - 1] = e
    for i in range(period, len(vals)):
        e = vals[i] * k + e * (1.0 - k)
        out[i] = e
    return out


def _rsi_series(closes: List[float], period: int = 14) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(closes)
    if period <= 0 or len(closes) <= period:
        return out
    gains, losses = 0.0, 0.0
    for i in range(1, period + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0.0)
        losses += max(-d, 0.0)
    ag, al = gains / period, losses / period
    out[period] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    for i in range(period + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (period - 1) + max(d, 0.0)) / period
        al = (al * (period - 1) + max(-d, 0.0)) / period
        out[i] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    return out


def _macd_hist(closes: List[float]) -> List[Optional[float]]:
    e12 = _ema_series(closes, 12)
    e26 = _ema_series(closes, 26)
    macd = [(a - b) if a is not None and b is not None else None for a, b in zip(e12, e26)]
    valid = [m for m in macd if m is not None]
    sig_valid = _ema_series(valid, 9)
    sig = [None] * (len(macd) - len(valid)) + sig_valid
    return [(m - s) if m is not None and s is not None else None for m, s in zip(macd, sig)]


def _bb_pos(closes: List[float], period: int = 20) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(closes)
    if period <= 0:
        return out
    for i in range(period - 1, len(closes)):
        w = closes[i - period + 1: i + 1]
        m = sum(w) / period
        var = sum((x - m) ** 2 for x in w) / period
        sd = var ** 0.5
        if sd == 0:
            out[i] = 0.5
        else:
            out[i] = (closes[i] - (m - 2 * sd)) / (4 * sd)
    return out


def _atr_series(klines: list, period: int = 14) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(klines)
    if period <= 0:
        return out
    trs = []
    for i in range(1, len(klines)):
        h, l, pc = klines[i]["high"], klines[i]["low"], klines[i - 1]["close"]
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    for i in range(period - 1, len(trs)):
        out[i + 1] = sum(trs[i - period + 1: i + 1]) / period
    return out


def _build_context(klines: list) -> dict:
    closes = [float(k["close"]) for k in klines]
    vols = [float(k.get("volume", 0) or 0) for k in klines]
    return {
        "klines": klines,
        "closes": closes,
        "rsi": _rsi_series(closes, 14),
        "macd_hist": _macd_hist(closes),
        "bb_pos": _bb_pos(closes),
        "atr": _atr_series(klines),
        "sma20": _sma_series(closes, 20),
        "vol_ratio": [
            (v / (sum(vols[max(0, i - 20):i]) / max(1, min(i, 20))))
            if i >= 5 and sum(vols[max(0, i - 20):i]) > 0 else None
            for i, v in enumerate(vols)
        ],
        "_ema_cache": {},
        "_sma_cache": {20: None},  # placeholder; sma20 stored directly above
        "_rsi_cache": {},
    }


def _ema_at(ctx: dict, period: int, i: int) -> Optional[float]:
    if period <= 0:
        return None
    cache = ctx["_ema_cache"]
    if period not in cache:
        cache[period] = _ema_series(ctx["closes"], period)
    series = cache[period]
    return series[i] if 0 <= i < len(series) else None


def _sma_at(ctx: dict, period: int, i: int) -> Optional[float]:
    if period <= 0:
        return None
    if period == 20:
        series = ctx["sma20"]
    else:
        cache = ctx["_sma_cache"]
        if period not in cache or cache[period] is None:
            cache[period] = _sma_series(ctx["closes"], period)
        series = cache[period]
    return series[i] if 0 <= i < len(series) else None


def _ind_at(ctx: dict, ind: str, i: int, period: int = 14) -> Optional[float]:
    if i < 0 or i >= len(ctx["closes"]):
        return None
    if ind == "close":
        return ctx["closes"][i]
    if ind in ("open", "high", "low", "volume"):
        val = ctx["klines"][i].get(ind)
        return _finite(val)
    if ind == "rsi":
        if period == 14:
            return ctx["rsi"][i]
        rcache = ctx["_rsi_cache"]
        if period not in rcache:
            rcache[period] = _rsi_series(ctx["closes"], period)
        return rcache[period][i]
    if ind == "ema":
        return _ema_at(ctx, period, i)
    if ind == "macd_hist":
        return ctx["macd_hist"][i]
    if ind == "bb_pos":
        return ctx["bb_pos"][i]
    if ind == "atr_pct":
        a = ctx["atr"][i]
        c = ctx["closes"][i]
        return (a / c * 100.0) if (a is not None and c > 0) else None
    if ind == "sma":
        return _sma_at(ctx, period, i)
    if ind == "change_pct":
        look = period or 24
        if i < look or not ctx["closes"][i - look]:
            return None
        return (ctx["closes"][i] / ctx["closes"][i - look] - 1.0) * 100.0
    if ind == "vol_ratio":
        return ctx["vol_ratio"][i]
    return None


def _cond_true(ctx: dict, cond: dict, i: int) -> bool:
    """Evaluate one condition at bar i (vs i-1 for crosses)."""
    try:
        ind = (cond.get("ind") or "close").lower()
        op = (cond.get("op") or "gt").lower()
        period = int(cond.get("period") or 14)
        val = cond.get("val")
        if i < 1:
            return False

        if op in ("cross_above", "cross_below"):
            left_now = _ind_at(ctx, ind, i, period)
            left_prev = _ind_at(ctx, ind, i - 1, period)
            if isinstance(val, dict):
                r_ind = (val.get("ind") or "ema").lower()
                r_per = int(val.get("period") or 21)
                right_now = _ind_at(ctx, r_ind, i, r_per)
                right_prev = _ind_at(ctx, r_ind, i - 1, r_per)
            else:
                right_period = int(val) if val is not None else 200
                right_now = _ema_at(ctx, right_period, i)
                right_prev = _ema_at(ctx, right_period, i - 1)
            if None in (left_now, left_prev, right_now, right_prev):
                return False
            if op == "cross_above":
                return left_prev <= right_prev and left_now > right_now
            return left_prev >= right_prev and left_now < right_now

        if op in ("gt_ema", "lt_ema"):
            left = _ind_at(ctx, ind, i, period)
            right = _ema_at(ctx, int(val or 200), i)
            if left is None or right is None:
                return False
            return left > right if op == "gt_ema" else left < right

        left = _ind_at(ctx, ind, i, period)
        if left is None:
            return False
        if isinstance(val, dict):
            right = _ind_at(ctx, (val.get("ind") or "close").lower(), i, int(val.get("period") or 14))
            if right is None:
                return False
        else:
            right = _finite(val)
            if right is None:
                return False
        if op == "gt":
            return left > right
        if op == "lt":
            return left < right
        if op == "gt_eq":
            return left >= right
        if op == "lt_eq":
            return left <= right
        return False
    except Exception:
        return False


def _all_true(ctx: dict, conds: Optional[list], i: int) -> bool:
    conds = conds or []
    if not conds:
        return False
    return all(_cond_true(ctx, c, i) for c in conds)


def _estimate_bars_per_year(klines: list) -> float:
    if len(klines) < 3:
        return 8760.0
    deltas = []
    for i in range(1, min(len(klines), 50)):
        t0 = _finite(klines[i - 1].get("time"))
        t1 = _finite(klines[i].get("time"))
        if t0 is not None and t1 is not None and t1 > t0:
            d = t1 - t0
            if d > 10000:  # milliseconds
                d /= 1000.0
            deltas.append(d)
    if not deltas:
        return 8760.0
    deltas.sort()
    median_sec = deltas[len(deltas) // 2]
    if median_sec <= 0:
        return 8760.0
    return SECONDS_PER_YEAR / median_sec


# ─── backtest runner ─────────────────────────────────────────────────────────

def run_backtest(
    rules: dict,
    klines: list,
    capital: float = 10000.0,
    fee_bps: Optional[float] = None,
    slippage_bps: Optional[float] = None,
) -> dict:
    """Walk the candle history, fire entries when ALL entry rules pass,
    exit on stop/target/exit-rules/max-bars. Deducts fees & slippage per fill.
    Returns institutional stats + trades + equity/drawdown/buy-hold curves."""
    if not klines or len(klines) < 30:
        return {"error": "Not enough candles for backtest", "trades": [], "stats": {}}

    capital_f = _finite(capital, 10000.0) or 10000.0
    if capital_f <= 0:
        capital_f = 10000.0

    side = (rules.get("side") or "long").lower()
    if side not in ("long", "short"):
        side = "long"

    raw_sl = _finite(rules.get("sl_pct"))
    raw_tp = _finite(rules.get("tp_pct"))
    sl_pct = raw_sl if (raw_sl is not None and raw_sl > 0) else 2.0
    tp_pct = raw_tp if (raw_tp is not None and raw_tp > 0) else 3.0

    raw_max_bars = rules.get("max_bars")
    try:
        max_bars = int(raw_max_bars) if raw_max_bars is not None else 48
    except (TypeError, ValueError):
        max_bars = 48
    if max_bars <= 0:
        max_bars = 48

    eff_fee_bps = fee_bps if fee_bps is not None else _finite(rules.get("fee_bps"), 5.0)
    eff_slip_bps = slippage_bps if slippage_bps is not None else _finite(rules.get("slippage_bps"), 2.0)
    eff_fee_bps = max(0.0, float(eff_fee_bps if eff_fee_bps is not None else 5.0))
    eff_slip_bps = max(0.0, float(eff_slip_bps if eff_slip_bps is not None else 2.0))

    fee_r = eff_fee_bps / 10000.0
    slip_r = eff_slip_bps / 10000.0

    entry_conds = rules.get("entry") or []
    exit_conds = rules.get("exit")

    ctx = _build_context(klines)
    warmup = 30
    trades = []
    equity = capital_f
    curve = []
    dd_curve = []
    bh_curve = []
    pos = None  # {entry_i, entry_price, entry_time, stop, tp}
    bars_in_position = 0
    total_eval_bars = max(1, len(klines) - warmup)
    peak_eq = capital_f
    max_dd = 0.0

    bh_first = _finite(klines[warmup].get("close"), 0.0) or 0.0

    def _compute_trade_mult(raw_entry: float, raw_exit: float) -> float:
        if raw_entry <= 0 or raw_exit <= 0:
            return 1.0
        if side == "long":
            e = raw_entry * (1.0 + slip_r)
            x = raw_exit * (1.0 - slip_r)
            gross_mult = x / e if e > 0 else 1.0
        else:
            e = raw_entry * (1.0 - slip_r)
            x = raw_exit * (1.0 + slip_r)
            gross_mult = e / x if x > 0 else 1.0
        net_mult = gross_mult * (1.0 - fee_r) * (1.0 - fee_r)
        return max(0.0, net_mult)

    for i in range(warmup, len(klines)):
        bar = klines[i]
        bar_close = float(bar["close"])
        bar_high = float(bar["high"])
        bar_low = float(bar["low"])
        bar_time = bar["time"]

        if pos is not None:
            bars_in_position += 1
            # conservative same-bar check: stop first
            exit_price, reason = None, None
            if side == "long":
                if bar_low <= pos["stop"]:
                    exit_price, reason = pos["stop"], "STOP"
                elif bar_high >= pos["tp"]:
                    exit_price, reason = pos["tp"], "TARGET"
            else:
                if bar_high >= pos["stop"]:
                    exit_price, reason = pos["stop"], "STOP"
                elif bar_low <= pos["tp"]:
                    exit_price, reason = pos["tp"], "TARGET"
            if exit_price is None and _all_true(ctx, exit_conds, i):
                exit_price, reason = bar_close, "RULE"
            if exit_price is None and (i - pos["entry_i"]) >= max_bars:
                exit_price, reason = bar_close, "TIMEOUT"
            if exit_price is not None:
                net_mult = _compute_trade_mult(pos["entry_price"], exit_price)
                pnl_pct = (net_mult - 1.0) * 100.0
                equity *= net_mult
                trades.append({
                    "entry_time": pos["entry_time"],
                    "exit_time": bar_time,
                    "entry_price": round(pos["entry_price"], 6),
                    "exit_price": round(exit_price, 6),
                    "side": side,
                    "reason": reason,
                    "pnl_pct": round(pnl_pct, 3),
                    "bars": i - pos["entry_i"],
                    "equity_after": round(equity, 2),
                })
                pos = None

        if pos is None and _all_true(ctx, entry_conds, i) and bar_close > 0:
            stop = bar_close * (1.0 - sl_pct / 100.0) if side == "long" else bar_close * (1.0 + sl_pct / 100.0)
            tp = bar_close * (1.0 + tp_pct / 100.0) if side == "long" else bar_close * (1.0 - tp_pct / 100.0)
            # Ensure short TP stays positive
            if side == "short" and tp <= 0:
                tp = bar_close * 0.01
            pos = {
                "entry_i": i,
                "entry_price": bar_close,
                "entry_time": bar_time,
                "stop": stop,
                "tp": tp,
            }

        # Mark-to-market equity for curve / drawdown accuracy
        mtm_equity = equity
        if pos is not None and pos["entry_price"] > 0 and bar_close > 0:
            if side == "long":
                mtm_mult = (bar_close / pos["entry_price"]) * (1.0 - fee_r)
            else:
                mtm_mult = (pos["entry_price"] / bar_close) * (1.0 - fee_r)
            mtm_equity = equity * max(0.0, mtm_mult)

        peak_eq = max(peak_eq, mtm_equity)
        dd_pct = ((mtm_equity - peak_eq) / peak_eq * 100.0) if peak_eq > 0 else 0.0
        max_dd = max(max_dd, abs(dd_pct))

        bh_eq = capital_f
        if bh_first > 0 and bar_close > 0:
            if side == "long":
                bh_eq = capital_f * (bar_close / bh_first)
            else:
                bh_eq = capital_f * (bh_first / bar_close)

        curve.append({"t": bar_time, "equity": round(mtm_equity, 2)})
        dd_curve.append({"t": bar_time, "dd_pct": round(dd_pct, 3)})
        bh_curve.append({"t": bar_time, "equity": round(bh_eq, 2)})

    # close open position at last close for honest stats
    if pos is not None:
        last = klines[-1]
        last_close = float(last["close"])
        net_mult = _compute_trade_mult(pos["entry_price"], last_close)
        pnl_pct = (net_mult - 1.0) * 100.0
        equity *= net_mult
        trades.append({
            "entry_time": pos["entry_time"],
            "exit_time": last["time"],
            "entry_price": round(pos["entry_price"], 6),
            "exit_price": round(last_close, 6),
            "side": side,
            "reason": "OPEN",
            "pnl_pct": round(pnl_pct, 3),
            "bars": len(klines) - 1 - pos["entry_i"],
            "equity_after": round(equity, 2),
        })
        peak_eq = max(peak_eq, equity)
        dd_pct = ((equity - peak_eq) / peak_eq * 100.0) if peak_eq > 0 else 0.0
        max_dd = max(max_dd, abs(dd_pct))
        curve.append({"t": last["time"], "equity": round(equity, 2)})
        dd_curve.append({"t": last["time"], "dd_pct": round(dd_pct, 3)})

    # ─── institutional analytics ──────────────────────────────────────────────
    wins = [t for t in trades if t["pnl_pct"] > 0]
    losses = [t for t in trades if t["pnl_pct"] <= 0]
    gross_win = sum(t["pnl_pct"] for t in wins)
    gross_loss = abs(sum(t["pnl_pct"] for t in losses))

    win_rate_frac = (len(wins) / len(trades)) if trades else 0.0
    avg_win_pct = (gross_win / len(wins)) if wins else 0.0
    avg_loss_pct = (sum(t["pnl_pct"] for t in losses) / len(losses)) if losses else 0.0
    expectancy_pct = (win_rate_frac * avg_win_pct) + ((1.0 - win_rate_frac) * avg_loss_pct) if trades else 0.0

    # Profit factor: None when zero losses and positive wins (avoid magic 999 sentinel)
    pf_infinite = bool(gross_loss == 0 and gross_win > 0)
    if gross_loss > 0:
        profit_factor: Optional[float] = round(gross_win / gross_loss, 2)
    elif gross_win > 0:
        profit_factor = None
    else:
        profit_factor = 0.0

    # Kelly fraction clamped to [0, 1]
    kelly_fraction = 0.0
    if wins and losses and abs(avg_loss_pct) > 0:
        payoff_ratio = avg_win_pct / abs(avg_loss_pct)
        if payoff_ratio > 0:
            raw_kelly = win_rate_frac - (1.0 - win_rate_frac) / payoff_ratio
            kelly_fraction = max(0.0, min(1.0, raw_kelly))

    # Max consecutive losses
    max_consec_losses = 0
    curr_consec = 0
    for t in trades:
        if t["pnl_pct"] <= 0:
            curr_consec += 1
            if curr_consec > max_consec_losses:
                max_consec_losses = curr_consec
        else:
            curr_consec = 0

    # Bar-by-bar returns for Sharpe, Sortino, Calmar
    bars_per_year = _estimate_bars_per_year(klines)
    eq_vals = [pt["equity"] for pt in curve]
    bar_rets = []
    for i in range(1, len(eq_vals)):
        prev_eq = eq_vals[i - 1]
        if prev_eq > 0:
            bar_rets.append((eq_vals[i] - prev_eq) / prev_eq)

    sharpe: Optional[float] = 0.0
    sortino: Optional[float] = 0.0
    if len(bar_rets) >= 2:
        mean_r = sum(bar_rets) / len(bar_rets)
        var_r = sum((r - mean_r) ** 2 for r in bar_rets) / (len(bar_rets) - 1)
        std_r = var_r ** 0.5
        if std_r > 0:
            sharpe = _finite((mean_r / std_r) * (bars_per_year ** 0.5), 0.0)
        downside_sq = [min(0.0, r) ** 2 for r in bar_rets]
        down_dev = (sum(downside_sq) / len(bar_rets)) ** 0.5
        if down_dev > 0:
            sortino = _finite((mean_r / down_dev) * (bars_per_year ** 0.5), 0.0)
        elif mean_r > 0:
            sortino = None

    net_pnl_pct = ((equity / capital_f) - 1.0) * 100.0
    years_elapsed = max(len(bar_rets) / bars_per_year, 1e-6) if bar_rets else 1.0
    if equity > 0 and years_elapsed > 0:
        ann_ret_pct = ((equity / capital_f) ** (1.0 / min(max(years_elapsed, 1.0 / 365.0), 100.0)) - 1.0) * 100.0
    else:
        ann_ret_pct = -100.0
    calmar: Optional[float] = round(ann_ret_pct / max_dd, 2) if (max_dd > 0 and math.isfinite(ann_ret_pct)) else None

    bh_last = _finite(klines[-1].get("close"), bh_first) or bh_first
    if bh_first > 0 and bh_last > 0:
        buy_hold = ((bh_last / bh_first) - 1.0) * 100.0 if side == "long" else ((bh_first / bh_last) - 1.0) * 100.0
    else:
        buy_hold = 0.0

    exposure_pct = round(min(100.0, (bars_in_position / total_eval_bars) * 100.0), 2)

    stats = {
        "trades": len(trades),
        "wins": len(wins),
        "losses": len(losses),
        "win_rate": round(win_rate_frac * 100.0, 1) if trades else 0.0,
        "net_pnl_pct": round(_finite(net_pnl_pct, 0.0) or 0.0, 2),
        "final_equity": round(_finite(equity, capital_f) or capital_f, 2),
        "avg_trade_pct": round(sum(t["pnl_pct"] for t in trades) / len(trades), 3) if trades else 0.0,
        "avg_win_pct": round(avg_win_pct, 3),
        "avg_loss_pct": round(avg_loss_pct, 3),
        "expectancy_pct": round(expectancy_pct, 3),
        "kelly_fraction": round(kelly_fraction, 4),
        "profit_factor": profit_factor,
        "profit_factor_infinite": pf_infinite,
        "max_drawdown_pct": round(_finite(max_dd, 0.0) or 0.0, 2),
        "max_consecutive_losses": max_consec_losses,
        "exposure_pct": exposure_pct,
        "sharpe": round(sharpe, 2) if sharpe is not None else None,
        "sortino": round(sortino, 2) if sortino is not None else None,
        "calmar": calmar,
        "fee_bps": eff_fee_bps,
        "slippage_bps": eff_slip_bps,
        "buy_hold_pct": round(_finite(buy_hold, 0.0) or 0.0, 2),
        "bars": len(klines),
    }

    # thin curves for transport (max ~200 points)
    step = max(1, len(curve) // 200)
    return {
        "stats": stats,
        "trades": trades[-50:],
        "equity_curve": curve[::step],
        "drawdown_curve": dd_curve[::step],
        "buy_hold_curve": bh_curve[::step],
        "rules": rules,
        "capital": capital_f,
        "bars": len(klines),
    }


# ─── templates (deeepr-style ready-made rules) ───────────────────────────────

TEMPLATES = [
    {"key": "rsi_oversold_ema200", "name": "RSI Oversold above EMA200",
     "description": "Buy BTC on the 4h when RSI(14) drops under 30 and price holds the 200 EMA",
     "rules": {"tf": "4h", "side": "long",
               "entry": [{"ind": "rsi", "period": 14, "op": "lt", "val": 30},
                         {"ind": "close", "op": "gt_ema", "val": 200}],
               "exit": [{"ind": "rsi", "period": 14, "op": "gt", "val": 65}],
               "sl_pct": 2.0, "tp_pct": 3.0, "max_bars": 72}},
    {"key": "ema_cross_trend", "name": "EMA 9/21 Trend Crossover",
     "description": "Long when EMA9 crosses above EMA21 with price above EMA200",
     "rules": {"tf": "1h", "side": "long",
               "entry": [{"ind": "ema", "period": 9, "op": "cross_above", "val": 21},
                         {"ind": "close", "op": "gt_ema", "val": 200}],
               "sl_pct": 2.5, "tp_pct": 4.5, "max_bars": 96}},
    {"key": "rsi_overbought_short", "name": "RSI Overbought Fade (Short)",
     "description": "Short when RSI(14) spikes above 75 into resistance",
     "rules": {"tf": "1h", "side": "short",
               "entry": [{"ind": "rsi", "period": 14, "op": "gt", "val": 75}],
               "exit": [{"ind": "rsi", "period": 14, "op": "lt", "val": 50}],
               "sl_pct": 2.0, "tp_pct": 3.0, "max_bars": 48}},
    {"key": "bb_squeeze_breakout", "name": "Bollinger Squeeze Breakout",
     "description": "Long on close breaking above the upper band with volume spike",
     "rules": {"tf": "1h", "side": "long",
               "entry": [{"ind": "bb_pos", "op": "gt", "val": 1.0},
                         {"ind": "vol_ratio", "op": "gt", "val": 1.5}],
               "sl_pct": 2.5, "tp_pct": 5.0, "max_bars": 48}},
    {"key": "momentum_bull", "name": "Momentum Continuation",
     "description": "Long when MACD histogram turns positive and RSI above 55",
     "rules": {"tf": "15m", "side": "long",
               "entry": [{"ind": "macd_hist", "op": "gt", "val": 0},
                         {"ind": "rsi", "period": 14, "op": "gt", "val": 55}],
               "sl_pct": 1.5, "tp_pct": 2.5, "max_bars": 32}},
    {"key": "mean_revert_ema50", "name": "EMA50 Mean Reversion",
     "description": "Buy the dip: price 3%+ below EMA50 snaps back to it",
     "rules": {"tf": "4h", "side": "long",
               "entry": [{"ind": "close", "op": "lt_ema", "val": 50},
                         {"ind": "change_pct", "period": 6, "op": "lt", "val": -3}],
               "exit": [{"ind": "close", "op": "gt_ema", "val": 50}],
               "sl_pct": 3.0, "tp_pct": 4.0, "max_bars": 60}},
]


# ─── plain-English → rules compiler (LLM + keyword fallback) ─────────────────

COMPILER_SYSTEM = """You convert a plain-English trading strategy into EXACT JSON rules.
Output ONLY JSON, no prose, no markdown fence. Schema:
{"tf":"1h|4h|15m|1d","side":"long|short","entry":[{"ind":"rsi|close|ema|macd_hist|bb_pos|vol_ratio|change_pct|sma","period":14,"op":"gt|lt|gt_eq|lt_eq|cross_above|cross_below|gt_ema|lt_ema","val":NUMBER}],"exit":[...same...],"sl_pct":NUMBER,"tp_pct":NUMBER,"max_bars":NUMBER}
Rules: "RSI under 30" -> {"ind":"rsi","period":14,"op":"lt","val":30}. "price holds the 200 EMA" -> {"ind":"close","op":"gt_ema","val":200}. "EMA9 crosses above EMA21" -> {"ind":"ema","period":9,"op":"cross_above","val":21}. "take profit at +3%" -> tp_pct 3. "stop loss at -2%" -> sl_pct 2. "on the 4h" -> tf 4h. Defaults: sl_pct 2, tp_pct 3, max_bars 48, side long, tf 1h."""


def _fallback_compile(text: str) -> dict:
    """Deterministic keyword parser when the LLM is unreachable."""
    t = text.lower()
    rules = {"tf": "1h", "side": "long", "entry": [], "exit": [], "sl_pct": 2.0, "tp_pct": 3.0, "max_bars": 48}
    for tf in ("15m", "5m", "1h", "4h", "1d", "1w"):
        if tf in t:
            rules["tf"] = tf
            break
    if "short" in t or ("sell" in t and "buy" not in t):
        rules["side"] = "short"
    m = re.search(r"rsi(?:\(\d+\))?.{0,30}?(?:under|below|<|drops?\s+(?:under|below)|is\s+under)\s*(\d+)", t)
    if m:
        rules["entry"].append({"ind": "rsi", "period": 14, "op": "lt", "val": int(m.group(1))})
    m = re.search(r"rsi(?:\(\d+\))?.{0,30}?(?:above|over|>|rises?\s+above|crosses?\s+above|spikes?\s+above)\s*(\d+)", t)
    if m and not any(e.get("ind") == "rsi" for e in rules["entry"]):
        rules["entry"].append({"ind": "rsi", "period": 14, "op": "gt", "val": int(m.group(1))})
    m = re.search(r"(?:above|over|holds?)\s+(?:the\s+)?(\d{2,3})\s*(?:ema|sma|e\.m\.a)", t)
    if m:
        rules["entry"].append({"ind": "close", "op": "gt_ema", "val": int(m.group(1))})
    elif re.search(r"(\d{2,3})\s*(?:ema|sma)", t) and "hold" in t:
        num = re.search(r"(\d{2,3})\s*(?:ema|sma)", t)
        rules["entry"].append({"ind": "close", "op": "gt_ema", "val": int(num.group(1))})
    m = re.search(r"ema\s*(\d+)\s*(?:crosses?\s+(?:above|over)|cross\s+above)\s*(?:ema\s*)?(\d+)", t)
    if m:
        rules["entry"].append({"ind": "ema", "period": int(m.group(1)), "op": "cross_above", "val": int(m.group(2))})
    elif re.search(r"ema\s*(\d+)\s*(?:crosses? (?:above|over)|cross above)", t):
        n = re.search(r"ema\s*(\d+)\s*(?:crosses? (?:above|over)|cross above)", t)
        rules["entry"].append({"ind": "close", "op": "cross_above", "val": int(n.group(1))})
    if "macd" in t and ("positive" in t or "above zero" in t):
        rules["entry"].append({"ind": "macd_hist", "op": "gt", "val": 0})
    if "volume" in t and ("spike" in t or "surge" in t or "above average" in t):
        rules["entry"].append({"ind": "vol_ratio", "op": "gt", "val": 1.5})
    m = re.search(r"(?:take profit|target|tp)[^0-9]{0,15}\+?(\d+(?:\.\d+)?)\s*%", t)
    if m:
        rules["tp_pct"] = float(m.group(1))
    m = re.search(r"(?:stop loss|stop|sl)[^0-9]{0,15}-?(\d+(?:\.\d+)?)\s*%", t)
    if m:
        rules["sl_pct"] = float(m.group(1))
    if not rules["entry"]:
        rules["entry"].append({"ind": "rsi", "period": 14, "op": "lt", "val": 40})
    return rules


def compile_text(text: str) -> dict:
    """Plain English → rules JSON. LLM first (with strict prompt), keyword fallback."""
    try:
        from app.deeepr.llm import chat
        raw = chat([{"role": "system", "content": COMPILER_SYSTEM},
                    {"role": "user", "content": text}],
                   temperature=0.0, max_tokens=700, timeout=35)
        if raw:
            m = re.search(r"\{.*\}", raw.strip(), re.S)
            if m:
                rules = json.loads(m.group(0))
                rules.setdefault("tf", "1h")
                rules.setdefault("side", "long")
                rules.setdefault("entry", [])
                rules.setdefault("sl_pct", 2.0)
                rules.setdefault("tp_pct", 3.0)
                rules.setdefault("max_bars", 48)
                if rules["entry"]:
                    return {"rules": rules, "source": "llm", "text": text}
    except Exception:
        pass
    return {"rules": _fallback_compile(text), "source": "fallback", "text": text}
