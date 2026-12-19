"""Portfolio Risk Analytics Engine.

Computes date-aligned BTC/ETH/SOL return covariance & correlation matrices (3x3),
historical & parametric VaR (95%/99%), CVaR (Expected Shortfall), portfolio beta
to BTC, Sharpe/Sortino from paper equity history, and active position SL distance
& liquidation buffer. All outputs are finite JSON-safe floats.
"""
import math
import time
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd
from scipy.stats import norm

RISK_ASSETS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]


def _safe_float(val: Any, default: Optional[float] = 0.0, ndigits: Optional[int] = None) -> Optional[float]:
    if val is None:
        return default
    try:
        f = float(val)
        if not math.isfinite(f):
            return default
        return round(f, ndigits) if ndigits is not None else f
    except (TypeError, ValueError):
        return default


def _fetch_daily_closes(symbol: str, limit: int = 120) -> tuple[List[dict], str]:
    from concurrent.futures import ThreadPoolExecutor
    import httpx

    timeout = httpx.Timeout(connect=1.8, read=2.5, write=2.0, pool=2.0)

    def _bn():
        resp = httpx.get(
            "https://api.binance.com/api/v3/klines",
            params={"symbol": symbol, "interval": "1d", "limit": limit},
            timeout=timeout,
        )
        resp.raise_for_status()
        return [{"time": int(r[0] // 1000), "close": float(r[4])} for r in resp.json()]

    def _bb():
        resp = httpx.get(
            "https://api.bybit.com/v5/market/kline",
            params={"category": "linear", "symbol": symbol, "interval": "D", "limit": limit},
            timeout=timeout,
        )
        resp.raise_for_status()
        rows = sorted(resp.json().get("result", {}).get("list", []), key=lambda r: int(r[0]))
        return [{"time": int(int(r[0]) // 1000), "close": float(r[4])} for r in rows]

    pool = ThreadPoolExecutor(max_workers=2)
    try:
        f_bn = pool.submit(_bn)
        f_bb = pool.submit(_bb)
        try:
            rows = f_bn.result(timeout=3.2)
            if rows:
                return rows, "binance"
        except Exception:
            pass
        try:
            rows = f_bb.result(timeout=1.0)
            if rows:
                return rows, "bybit"
        except Exception:
            pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return [], "fallback"


def _load_price_history(price_history: Optional[Dict[str, List[dict]]] = None) -> tuple[Dict[str, List[dict]], str]:
    from concurrent.futures import ThreadPoolExecutor

    if price_history is not None:
        return price_history, "provided"
    out: Dict[str, List[dict]] = {}
    sources: List[str] = []
    pool = ThreadPoolExecutor(max_workers=len(RISK_ASSETS))
    try:
        futs = {sym: pool.submit(_fetch_daily_closes, sym, 120) for sym in RISK_ASSETS}
        for sym, fut in futs.items():
            try:
                rows, src = fut.result(timeout=4.0)
                if rows:
                    out[sym] = rows
                    sources.append(src)
                    continue
            except Exception:
                pass
            sources.append("fallback")
            try:
                from app.exchange.aggregator import aggregator
                klines = aggregator._simulated_klines(sym, 120)
                out[sym] = [{"time": k["time"], "close": float(k["close"])} for k in klines]
            except Exception:
                out[sym] = []
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    if all(s == "binance" for s in sources):
        source = "binance"
    elif all(s in ("binance", "bybit") for s in sources):
        source = "live_multi"
    else:
        source = "fallback"
    return out, source


def _equity_curve_ratios(paper_state: dict) -> tuple[Optional[float], Optional[float]]:
    """Compute Sharpe & Sortino from paper equity history or closed trade PnLs."""
    eq_hist = paper_state.get("equity_history") or []
    rets: List[float] = []
    if len(eq_hist) >= 3:
        vals = [float(p.get("equity", 0)) for p in eq_hist if _safe_float(p.get("equity"), 0.0) and float(p.get("equity", 0)) > 0]
        for i in range(1, len(vals)):
            rets.append((vals[i] - vals[i - 1]) / vals[i - 1])
    if len(rets) < 2:
        # Fallback: derive per-trade returns from closed history
        closed = paper_state.get("history") or []
        rets = [
            float(h["pnl_pct"]) / 100.0
            for h in closed
            if _safe_float(h.get("pnl_pct"), None) is not None
        ]
    if len(rets) < 2:
        return 0.0, 0.0
    arr = np.array(rets, dtype=float)
    mean_r = float(np.mean(arr))
    std_r = float(np.std(arr, ddof=1))
    sharpe = _safe_float((mean_r / std_r) * math.sqrt(len(arr)), 0.0, 3) if std_r > 1e-12 else 0.0
    downside = np.minimum(arr, 0.0)
    down_dev = float(math.sqrt(float(np.mean(downside ** 2))))
    if down_dev > 1e-12:
        sortino = _safe_float((mean_r / down_dev) * math.sqrt(len(arr)), 0.0, 3)
    elif mean_r > 0:
        sortino = None
    else:
        sortino = 0.0
    return sharpe, sortino


def _position_risk_list(positions: List[dict]) -> List[dict]:
    out = []
    for p in positions:
        entry = _safe_float(p.get("entry"), 0.0) or 0.0
        mark = _safe_float(p.get("mark"), entry) or entry
        side = str(p.get("side", "long")).lower()
        sl = _safe_float(p.get("sl"), None)
        qty = _safe_float(p.get("qty"), 0.0) or 0.0
        cost = _safe_float(p.get("cost_usd"), entry * qty) or (entry * qty)
        notional = _safe_float(p.get("notional"), mark * qty) or (mark * qty)

        sl_dist_pct: Optional[float] = None
        if sl is not None and mark > 0:
            if side == "long":
                sl_dist_pct = _safe_float(((mark - sl) / mark) * 100.0, None, 2)
            else:
                sl_dist_pct = _safe_float(((sl - mark) / mark) * 100.0, None, 2)

        # Effective leverage = notional / cost; liquidation buffer for isolated margin
        if cost > 0 and notional > 0 and entry > 0 and mark > 0:
            if side == "long":
                # Loss equals cost when price hits max(0, entry - cost/qty)
                liq_price = max(0.0, entry - (cost / qty)) if qty > 0 else 0.0
                liq_buffer_pct = _safe_float(((mark - liq_price) / mark) * 100.0, 0.0, 2)
            else:
                # Short loss equals cost when price hits entry + cost/qty
                liq_price = entry + (cost / qty) if qty > 0 else entry * 2.0
                liq_buffer_pct = _safe_float(((liq_price - mark) / mark) * 100.0, 0.0, 2)
        else:
            liq_price = None
            liq_buffer_pct = None

        out.append({
            "id": p.get("id"),
            "symbol": p.get("symbol"),
            "side": side,
            "mark": _safe_float(mark, 0.0, 4),
            "notional": _safe_float(notional, 0.0, 2),
            "sl": _safe_float(sl, None, 4),
            "sl_distance_pct": sl_dist_pct,
            "liq_price_est": _safe_float(liq_price, None, 4),
            "liquidation_buffer_pct": liq_buffer_pct,
        })
    return out


def compute_risk_metrics(
    paper_state: Optional[dict] = None,
    price_history: Optional[Dict[str, List[dict]]] = None,
) -> Dict[str, Any]:
    """Compute portfolio risk metrics, 3x3 correlation/covariance, VaR/CVaR, beta, and position buffers."""
    if paper_state is None:
        try:
            from app.deeepr.paper import get_state
            paper_state = get_state()
        except Exception:
            paper_state = {"equity": 10000.0, "positions": [], "history": [], "equity_history": []}

    hist_map, source = _load_price_history(price_history)
    positions = paper_state.get("positions") or []
    equity = _safe_float(paper_state.get("equity"), 10000.0) or 10000.0

    # Build date-aligned DataFrame
    frames = []
    for sym in RISK_ASSETS:
        rows = hist_map.get(sym) or []
        if not rows:
            continue
        df = pd.DataFrame(rows)
        if "time" not in df.columns or "close" not in df.columns:
            continue
        # Normalize timestamps to integer UTC day buckets for reliable alignment across sources
        df = df[["time", "close"]].copy()
        df["close"] = pd.to_numeric(df["close"], errors="coerce")
        df = df.dropna(subset=["close"])
        df = df[df["close"] > 0]
        if df.empty:
            continue
        ts_num = pd.to_numeric(df["time"], errors="coerce")
        # Convert ms to s if needed
        ts_sec = np.where(ts_num > 1e11, ts_num / 1000.0, ts_num)
        df["day"] = (ts_sec // 86400).astype(np.int64)
        df = df.drop_duplicates(subset=["day"], keep="last").set_index("day")[["close"]].rename(columns={"close": sym})
        frames.append(df)

    aligned_days = 0
    corr_matrix: Dict[str, Dict[str, float]] = {a: {b: (1.0 if a == b else 0.0) for b in RISK_ASSETS} for a in RISK_ASSETS}
    cov_matrix: Dict[str, Dict[str, float]] = {a: {b: 0.0 for b in RISK_ASSETS} for a in RISK_ASSETS}
    var_95_hist = var_99_hist = cvar_95_hist = cvar_99_hist = 0.0
    var_95_param = var_99_param = 0.0
    portfolio_beta_btc = 1.0
    portfolio_vol_ann_pct = 0.0
    portfolio_mode = "benchmark_equal_weight"

    # Compute weights from open paper positions (signed: long +, short -)
    raw_weights = {sym: 0.0 for sym in RISK_ASSETS}
    total_abs = 0.0
    for p in positions:
        sym = str(p.get("symbol", "")).upper()
        if sym in raw_weights:
            notional = _safe_float(p.get("notional"), 0.0) or 0.0
            sign = 1.0 if str(p.get("side", "long")).lower() == "long" else -1.0
            raw_weights[sym] += sign * notional
            total_abs += abs(notional)

    if total_abs > 0 and equity > 0:
        weights = {sym: raw_weights[sym] / equity for sym in RISK_ASSETS}
        portfolio_mode = "paper"
    else:
        weights = {sym: 1.0 / len(RISK_ASSETS) for sym in RISK_ASSETS}
        portfolio_mode = "benchmark_equal_weight"

    if frames:
        joined = pd.concat(frames, axis=1, join="inner").sort_index()
        # Ensure all 3 columns exist (fill missing only when unit tests omit or venue fails)
        rets_df = np.log(joined / joined.shift(1)).replace([np.inf, -np.inf], np.nan).dropna()
        aligned_days = len(rets_df)
        if aligned_days >= 3:
            cov_df = rets_df.cov()
            corr_df = rets_df.corr()
            for a in RISK_ASSETS:
                for b in RISK_ASSETS:
                    if a in corr_df.index and b in corr_df.columns:
                        corr_matrix[a][b] = _safe_float(corr_df.loc[a, b], 1.0 if a == b else 0.0, 4) or 0.0
                    if a in cov_df.index and b in cov_df.columns:
                        cov_matrix[a][b] = _safe_float(cov_df.loc[a, b], 0.0, 8) or 0.0

            w_vec = np.array([weights.get(c, 0.0) for c in rets_df.columns], dtype=float)
            port_rets = rets_df.values @ w_vec
            if len(port_rets) >= 3:
                mu = float(np.mean(port_rets))
                sigma = float(np.std(port_rets, ddof=1))
                portfolio_vol_ann_pct = _safe_float(sigma * math.sqrt(365.0) * 100.0, 0.0, 2) or 0.0

                # Historical VaR & CVaR reported as positive loss %
                q95 = float(np.quantile(port_rets, 0.05))
                q99 = float(np.quantile(port_rets, 0.01))
                var_95_hist = _safe_float(-q95 * 100.0, 0.0, 3) or 0.0
                var_99_hist = _safe_float(-q99 * 100.0, 0.0, 3) or 0.0

                tail95 = port_rets[port_rets <= q95]
                tail99 = port_rets[port_rets <= q99]
                cvar_95_hist = _safe_float(-(float(np.mean(tail95)) if len(tail95) else q95) * 100.0, 0.0, 3) or 0.0
                cvar_99_hist = _safe_float(-(float(np.mean(tail99)) if len(tail99) else q99) * 100.0, 0.0, 3) or 0.0

                # Parametric (Gaussian) VaR reported as positive loss %
                z95 = float(norm.ppf(0.05))  # ~ -1.6449
                z99 = float(norm.ppf(0.01))  # ~ -2.3263
                var_95_param = _safe_float(-(mu + z95 * sigma) * 100.0, 0.0, 3) or 0.0
                var_99_param = _safe_float(-(mu + z99 * sigma) * 100.0, 0.0, 3) or 0.0

                # Portfolio Beta to BTC
                if "BTCUSDT" in rets_df.columns:
                    btc_rets = rets_df["BTCUSDT"].values
                    var_btc = float(np.var(btc_rets, ddof=1))
                    if var_btc > 1e-12:
                        cov_pb = float(np.cov(port_rets, btc_rets, ddof=1)[0, 1])
                        portfolio_beta_btc = _safe_float(cov_pb / var_btc, 1.0, 4) or 0.0

    sharpe, sortino = _equity_curve_ratios(paper_state)
    pos_risks = _position_risk_list(positions)

    return {
        "ts": int(time.time() * 1000),
        "source": source,
        "portfolio_mode": portfolio_mode,
        "aligned_days": aligned_days,
        "equity": _safe_float(equity, 0.0, 2),
        "assets": RISK_ASSETS,
        "weights": {k: _safe_float(v, 0.0, 4) for k, v in weights.items()},
        "correlation_matrix": corr_matrix,
        "covariance_matrix": cov_matrix,
        "var_95_hist_pct": var_95_hist,
        "var_99_hist_pct": var_99_hist,
        "var_95_param_pct": var_95_param,
        "var_99_param_pct": var_99_param,
        "cvar_95_pct": cvar_95_hist,
        "cvar_99_pct": cvar_99_hist,
        "portfolio_vol_ann_pct": portfolio_vol_ann_pct,
        "portfolio_beta_btc": portfolio_beta_btc,
        "paper_sharpe": sharpe,
        "paper_sortino": sortino,
        "position_risks": pos_risks,
    }
