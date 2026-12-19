"""Offline pytest suite for B2: paper trading, strategies, backtest, grading, and quant engine."""
import json
import math
import os
import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.deeepr import backtest as bt
from app.deeepr import grading, paper
from app.quant.arbitrage import build_arbitrage_matrix
from app.quant.regime import compute_regime
from app.quant.risk import compute_risk_metrics
from app.quant.routes import _sanitize, router as quant_router
import app.strategies  # noqa: F401
from app.strategies.engine import StrategyResult, get_all_strategies, get_strategy


def _make_klines(n=120, start=100.0, drift=0.002, vol=0.01, base_ts=1700000000, step_sec=3600, volume=100.0):
    rng = np.random.default_rng(42)
    price = start
    out = []
    for i in range(n):
        o = price
        ret = drift + float(rng.normal(0, vol))
        c = max(1.0, o * (1.0 + ret))
        h = max(o, c) * (1.0 + abs(float(rng.normal(0, vol * 0.5))))
        l = max(0.5, min(o, c) * (1.0 - abs(float(rng.normal(0, vol * 0.5)))))
        out.append({
            "time": base_ts + i * step_sec,
            "open": round(o, 4),
            "high": round(h, 4),
            "low": round(l, 4),
            "close": round(c, 4),
            "volume": round(volume * (0.8 + float(rng.random()) * 0.4), 4),
        })
        price = c
    return out


# ─── Paper Trading Tests ──────────────────────────────────────────────────────

def test_paper_long_and_short_exact_pnl_and_equity(tmp_path, monkeypatch):
    state_file = tmp_path / "paper_state.json"
    monkeypatch.setattr(paper, "STATE_PATH", str(state_file))
    current_price = {"BTCUSDT": 50000.0}
    monkeypatch.setattr(paper, "_price", lambda sym: current_price.get(sym))

    paper.reset()
    # Open $1000 long BTC @ $50,000 -> qty = 0.02
    r1 = paper.open_position("BTCUSDT", "long", 1000.0, sl=48000.0, tp1=54000.0, tp2=58000.0)
    assert r1["status"] == "opened"
    pos_long = r1["position"]
    assert pos_long["rr_ratio"] == 2.0  # (54000-50000)/(50000-48000)
    assert pos_long["tp"] == 54000.0
    assert pos_long["tp1"] == 54000.0
    assert pos_long["tp2"] == 58000.0

    # At entry price, equity MUST equal start balance ($10,000) — no double counting!
    st0 = paper.get_state()
    assert st0["balance"] == 9000.0
    assert st0["equity"] == 10000.0
    assert st0["positions"][0]["upnl"] == 0.0

    # BTC doubles to $100,000 -> upnl = (100000-50000)*0.02 = +$1000 -> equity = $11,000
    current_price["BTCUSDT"] = 100000.0
    st1 = paper.get_state()
    assert st1["positions"][0]["upnl"] == 1000.0
    assert st1["positions"][0]["pnl_pct"] == 100.0
    assert st1["equity"] == 11000.0

    # Close long -> balance should be 9000 + (1000 + 1000) = 11000
    c1 = paper.close_position(pos_long["id"])
    assert c1["pnl"] == 1000.0
    assert c1["balance"] == 11000.0

    # Open $2000 short BTC @ $100,000 -> qty = 0.02, cash = 9000
    r2 = paper.open_position("BTCUSDT", "short", 2000.0, sl=105000.0, tp=90000.0)
    pos_short = r2["position"]
    assert pos_short["rr_ratio"] == 2.0  # (100000-90000)/(105000-100000)

    # Price drops to $75,000 -> upnl = (100000-75000)*0.02 = +$500 -> equity = 11500
    current_price["BTCUSDT"] = 75000.0
    st2 = paper.get_state()
    assert st2["positions"][0]["upnl"] == 500.0
    assert st2["equity"] == 11500.0

    # Close short -> proceeds = cost_usd (2000) + upnl (500) = 2500 -> balance = 11500
    c2 = paper.close_position(pos_short["id"])
    assert c2["pnl"] == 500.0
    assert c2["balance"] == 11500.0

    # Price rising on short should lose money (not double cash!)
    r3 = paper.open_position("BTCUSDT", "short", 1500.0)
    current_price["BTCUSDT"] = 100000.0  # +33.33% adverse move -> upnl = -$500
    st3 = paper.get_state()
    assert st3["positions"][0]["upnl"] == -500.0
    assert st3["equity"] == 11000.0
    c3 = paper.close_position(r3["position"]["id"])
    assert c3["pnl"] == -500.0
    assert c3["balance"] == 11000.0


def test_paper_thread_safety_and_guards(tmp_path, monkeypatch):
    state_file = tmp_path / "paper_state.json"
    monkeypatch.setattr(paper, "STATE_PATH", str(state_file))
    monkeypatch.setattr(paper, "_price", lambda sym: 100.0)
    paper.reset()

    assert "error" in paper.open_position("BTCUSDT", "long", 0)
    assert "error" in paper.open_position("BTCUSDT", "long", -50)

    errors = []

    def worker():
        try:
            r = paper.open_position("BTCUSDT", "long", 100.0)
            if "error" in r:
                errors.append(r["error"])
        except Exception as e:
            errors.append(str(e))

    threads = [threading.Thread(target=worker) for _ in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert not errors
    st = paper.get_state()
    assert st["open_count"] == 10
    assert st["balance"] == 9000.0
    assert st["equity"] == 10000.0
    # Ensure valid JSON on disk
    assert isinstance(json.loads(state_file.read_text(encoding="utf-8")), dict)


# ─── Strategy Tests ───────────────────────────────────────────────────────────

def test_all_strategies_run_without_error():
    all_strats = get_all_strategies()
    assert len(all_strats) >= 9
    klines_up = _make_klines(120, drift=0.005, vol=0.01)
    klines_down = _make_klines(120, drift=-0.005, vol=0.01)
    klines_short = _make_klines(5)
    for info in all_strats:
        strat = get_strategy(info["key"])
        assert strat is not None
        for dataset in (klines_up, klines_down, klines_short):
            res = strat.analyze("BTCUSDT", dataset)
            assert isinstance(res, StrategyResult)
            assert res.bias in ("BULL", "BEAR", "NEUTRAL")
            assert res.tier in ("HIGH", "MOD", "LOW")


def test_orb_minutes_vs_seconds_fix():
    orb = get_strategy("opening_range_breakout")
    # 1m bars starting at UTC midnight: 15-minute range MUST use 15 bars
    base = 1700006400  # 2023-11-14 00:00:00 UTC (wait verify with datetime)
    from datetime import datetime, timezone
    base = int(datetime(2025, 1, 1, 0, 0, tzinfo=timezone.utc).timestamp())
    klines = []
    for i in range(30):
        # Bar 14 has high 110 (inside 15-min opening range)
        hi = 110.0 if i == 14 else 102.0
        lo = 98.0
        cl = 105.0 if i == 29 else 100.0  # 105 is INSIDE 98-110 range!
        klines.append({"time": base + i * 60, "open": 100.0, "high": hi, "low": lo, "close": cl, "volume": 100.0})
    res = orb.analyze("BTCUSDT", klines, params={"range_minutes": 15})
    # If minutes/seconds bug were present, step would be 1 (only bar 0 with high 102) -> false BULL breakout!
    assert res.bias == "NEUTRAL"

    # Now break above 110 -> should trigger BULL
    klines[-1]["close"] = 112.0
    klines[-1]["high"] = 113.0
    res_bull = orb.analyze("BTCUSDT", klines, params={"range_minutes": 15})
    assert res_bull.bias == "BULL"


def test_vwap_reversion_trend_filter_and_precedence():
    strat = get_strategy("vwap_reversion")
    # Construct downtrend where close < EMA50 AND last close spikes > VWAP*(1+dev)
    klines = []
    for i in range(60):
        p = 150.0 - i * 1.0  # drops from 150 to 91
        klines.append({"time": 1700000000 + i * 60, "open": p, "high": p + 0.5, "low": p - 0.5, "close": p, "volume": 10.0})
    # Spike last bar high enough to be above VWAP but below EMA50 (~115)
    for k in klines[:-1]:
        k["volume"] = 50.0 if k["close"] < 105 else 1.0  # pull VWAP down near ~100
    klines[-1] = {"time": 1700000000 + 60 * 60, "open": 100.0, "high": 108.0, "low": 99.0, "close": 107.0, "volume": 50.0}
    res = strat.analyze("BTCUSDT", klines, params={"deviation": 0.0025})
    # Old code required `trend < 0` (impossible since EMA50 > 0)!
    assert res.bias == "BEAR"
    assert res.tier == "HIGH"


def test_cvd_and_order_flow_work_without_trades_and_with_trades():
    cvd_strat = get_strategy("cvd_divergence")
    of_strat = get_strategy("order_flow_momentum")

    # Bullish CVD divergence proxy: price trends slightly down while bullish candle bodies have huge volume
    klines = []
    for i in range(40):
        p = 100.0 - i * 0.2
        # Close near high of wide candle -> positive candle delta proxy while price drifts down
        klines.append({"time": 1700000000 + i * 60, "open": p - 1.0, "high": p + 0.2, "low": p - 1.1, "close": p, "volume": 100.0})
    r_cvd_proxy = cvd_strat.analyze("BTCUSDT", klines, trades=None)
    assert r_cvd_proxy.bias == "BULL"
    assert "proxy" in r_cvd_proxy.reasoning.lower()

    # Order flow proxy: strong buy-dominated candles in last 10 bars
    of_klines = _make_klines(60, vol=0.001)
    for i in range(50, 60):
        of_klines[i]["low"] = 100.0
        of_klines[i]["open"] = 100.1
        of_klines[i]["high"] = 102.0
        of_klines[i]["close"] = 101.95
        of_klines[i]["volume"] = 500.0
    r_of_proxy = of_strat.analyze("BTCUSDT", of_klines, trades=None)
    assert r_of_proxy.bias == "BULL"
    assert "proxy" in r_of_proxy.reasoning.lower()

    # Order flow with real live trades
    trades = [{"time": 1700000000 + i, "price": 100.0, "amount": 5.0, "side": "SELL"} for i in range(60)]
    r_of_live = of_strat.analyze("BTCUSDT", of_klines, trades=trades)
    assert r_of_live.bias == "BEAR"
    assert "live tape" in r_of_live.reasoning.lower()


def test_breakout_uses_real_volume():
    strat = get_strategy("breakout")
    klines = [{"time": i, "open": 100.0, "high": 101.0, "low": 99.0, "close": 100.0, "volume": 100.0} for i in range(30)]
    # Bar 29 breaks above upper band with HUGE range (proxy would say surge) but LOW real volume
    klines[-1] = {"time": 30, "open": 100.0, "high": 110.0, "low": 95.0, "close": 105.0, "volume": 20.0}
    res_low_vol = strat.analyze("BTCUSDT", klines)
    assert res_low_vol.bias == "BULL"
    assert res_low_vol.tier == "MOD"  # NOT HIGH because real volume is low!

    # Now with real volume surge
    klines[-1]["volume"] = 250.0
    res_hi_vol = strat.analyze("BTCUSDT", klines)
    assert res_hi_vol.bias == "BULL"
    assert res_hi_vol.tier == "HIGH"


def test_macd_momentum_fast_on_large_series():
    strat = get_strategy("macd_momentum")
    klines = _make_klines(1500)
    t0 = time.perf_counter()
    res = strat.analyze("BTCUSDT", klines)
    elapsed = time.perf_counter() - t0
    assert isinstance(res, StrategyResult)
    assert elapsed < 0.2  # O(N) should finish in a few ms


# ─── Backtest Tests ───────────────────────────────────────────────────────────

def test_backtest_genuine_sma_and_no_hardcoded_key():
    src = (BACKEND_ROOT / "app" / "deeepr" / "backtest.py").read_text(encoding="utf-8")
    assert "sk-" not in src

    # Non-linear series (step jump) cleanly distinguishes genuine SMA from EMA
    vals = [10.0] * 20 + [100.0] + [10.0] * 9
    sma20 = bt._sma_series(vals, 20)
    ema20 = bt._ema_series(vals, 20)
    # After spike at index 20: SMA = (19*10 + 100)/20 = 14.5; EMA = 100*(2/21) + 10*(19/21) = 18.5714...
    assert sma20[20] == pytest.approx(14.5)
    assert ema20[20] == pytest.approx(100.0 * (2 / 21) + 10.0 * (19 / 21))
    assert ema20[20] != pytest.approx(sma20[20])

    # Context sma20 uses genuine SMA
    klines = [{"time": i * 3600, "open": float(i + 1), "high": float(i + 2), "low": float(i), "close": float(i + 1), "volume": 100.0} for i in range(50)]
    ctx = bt._build_context(klines)
    assert bt._ind_at(ctx, "sma", 25, period=20) == pytest.approx(sum(range(7, 27)) / 20.0)


def test_backtest_fees_slippage_pf_and_institutional_stats():
    # Verify ema_cross_trend template rule matches EMA9 crossing EMA21
    tpl = next(t for t in bt.TEMPLATES if t["key"] == "ema_cross_trend")
    assert tpl["rules"]["entry"][0]["ind"] == "ema"
    assert tpl["rules"]["entry"][0]["period"] == 9
    assert tpl["rules"]["entry"][0]["val"] == 21

    # Steadily rising series -> guaranteed winning long trades (0 losses)
    klines = []
    for i in range(120):
        p = 100.0 * (1.01 ** i)
        klines.append({"time": 1700000000 + i * 3600, "open": p, "high": p * 1.005, "low": p * 0.999, "close": p, "volume": 100.0})

    rules = {
        "tf": "1h", "side": "long",
        "entry": [{"ind": "close", "op": "gt", "val": 10.0}],
        "sl_pct": -5.0,  # invalid negative -> guarded to 2.0
        "tp_pct": 0.0,   # zero -> guarded to 3.0
        "max_bars": 20,
    }
    res_free = bt.run_backtest(rules, klines, capital=10000.0, fee_bps=0.0, slippage_bps=0.0)
    res_cost = bt.run_backtest(rules, klines, capital=10000.0, fee_bps=10.0, slippage_bps=5.0)

    assert res_cost["stats"]["final_equity"] < res_free["stats"]["final_equity"]
    assert res_free["stats"]["profit_factor"] is None
    assert res_free["stats"]["profit_factor_infinite"] is True
    assert res_free["stats"]["profit_factor"] != 999.0

    for key in (
        "sharpe", "sortino", "calmar", "expectancy_pct", "kelly_fraction",
        "avg_win_pct", "avg_loss_pct", "max_consecutive_losses", "exposure_pct",
    ):
        assert key in res_cost["stats"]
    assert len(res_cost["drawdown_curve"]) > 0
    assert len(res_cost["buy_hold_curve"]) > 0


# ─── Grading Tests ────────────────────────────────────────────────────────────

def test_grading_no_dead_tf_seconds_and_nan_safe(monkeypatch):
    assert not hasattr(grading, "_tf_seconds")
    klines = _make_klines(120, drift=0.004)
    from app.exchange.aggregator import aggregator
    monkeypatch.setattr(aggregator, "get_klines", lambda *a, **kw: klines)
    monkeypatch.setattr(aggregator, "get_recent_trades", lambda *a, **kw: [])
    res = grading.grade_signals("BTCUSDT", "order_flow_momentum", "15m", limit=120)
    assert "summary" in res
    assert isinstance(res["signals"], list)
    g_bad = grading._grade_forward([{"close": float("nan"), "high": 10, "low": 9}], 0, "BULL", 8, 12)
    assert g_bad["pnl_pct"] == 0.0


# ─── Quant Regime Tests ───────────────────────────────────────────────────────

def test_regime_estimators_and_finite_outputs():
    klines = _make_klines(200, start=50000.0, drift=0.003, vol=0.015)
    res = compute_regime(klines, "BTCUSDT", "1h")
    assert res["regime"] in ("TRENDING_BULL", "TRENDING_BEAR", "RANGING", "SQUEEZE", "HIGH_VOL_CHOP")
    assert res["vol_regime"] in ("COMPRESSING", "NORMAL", "EXPANDING")
    assert 0.0 <= res["hurst_exponent"] <= 1.0
    assert 0.0 <= res["adx_14"] <= 100.0
    assert 0.0 <= res["bb_squeeze_percentile"] <= 100.0
    assert res["rv_close_pct"] > 0
    assert res["rv_parkinson_pct"] > 0
    assert res["rv_garman_klass_pct"] > 0
    assert res["rv_yang_zhang_pct"] > 0
    assert len(res["series"]) > 0
    for pt in res["series"]:
        assert math.isfinite(pt["rv"])
        assert math.isfinite(pt["zscore"])

    # Short series guard for Hurst & regime
    short_res = compute_regime(_make_klines(12), "ETHUSDT", "1h")
    assert short_res["hurst_exponent"] == 0.5


# ─── Quant Risk Tests ─────────────────────────────────────────────────────────

def test_risk_metrics_correlation_var_cvar_beta():
    rng = np.random.default_rng(7)
    base_ts = 1700000000
    n = 100
    btc_r = rng.normal(0.001, 0.03, n)
    eth_r = 0.8 * btc_r + rng.normal(0.0, 0.015, n)
    sol_r = 1.2 * btc_r + rng.normal(0.0, 0.03, n)

    def to_series(rets, start):
        p = start
        rows = []
        for i, r in enumerate(rets):
            p *= math.exp(float(r))
            rows.append({"time": base_ts + i * 86400, "close": p})
        return rows

    price_history = {
        "BTCUSDT": to_series(btc_r, 50000.0),
        "ETHUSDT": to_series(eth_r, 3000.0),
        "SOLUSDT": to_series(sol_r, 150.0),
    }
    paper_state = {
        "equity": 10000.0,
        "positions": [
            {"id": "p1", "symbol": "BTCUSDT", "side": "long", "qty": 0.2, "entry": 50000.0, "mark": 50000.0, "cost_usd": 10000.0, "notional": 10000.0, "sl": 47500.0}
        ],
        "history": [],
        "equity_history": [
            {"t": 1, "equity": 10000.0},
            {"t": 2, "equity": 10200.0},
            {"t": 3, "equity": 10100.0},
            {"t": 4, "equity": 10450.0},
        ],
    }

    risk = compute_risk_metrics(paper_state=paper_state, price_history=price_history)
    assert risk["portfolio_mode"] == "paper"
    assert risk["aligned_days"] == n - 1
    # 100% BTC portfolio MUST have beta == 1.0 to BTC
    assert risk["portfolio_beta_btc"] == pytest.approx(1.0, abs=1e-3)
    # Correlation matrix diagonal == 1.0 and symmetric
    corr = risk["correlation_matrix"]
    assert corr["BTCUSDT"]["BTCUSDT"] == 1.0
    assert corr["ETHUSDT"]["ETHUSDT"] == 1.0
    assert corr["BTCUSDT"]["ETHUSDT"] == corr["ETHUSDT"]["BTCUSDT"]
    assert 0.5 < corr["BTCUSDT"]["ETHUSDT"] < 1.0
    # Tail coherence: VaR99 >= VaR95, CVaR95 >= VaR95
    assert risk["var_99_hist_pct"] >= risk["var_95_hist_pct"]
    assert risk["cvar_95_pct"] >= risk["var_95_hist_pct"]
    # Position SL distance = (50000 - 47500)/50000 = 5%
    assert risk["position_risks"][0]["sl_distance_pct"] == pytest.approx(5.0, abs=0.01)
    assert risk["position_risks"][0]["liquidation_buffer_pct"] == pytest.approx(100.0, abs=0.01)


# ─── Quant Arbitrage & Routes Tests ───────────────────────────────────────────

def test_arbitrage_matrix_no_fabrication_and_route_sanitize():
    spot_map = {"BTC": 100000.0, "ETH": 3000.0}
    venue_maps = {
        "binance": {"BTC": {"rate_pct": 0.01, "rate_bps_8h": 1.0, "mark": 100050.0, "real": True}},
        "bybit": {},  # failed venue
        "okx": {"BTC": {"rate_pct": 0.005, "rate_bps_8h": 0.5, "mark": 100020.0, "real": True}},
        "hyperliquid": {"BTC": {"rate_pct": 0.025, "rate_bps_8h": 2.5, "mark": 100080.0, "real": True}},
    }
    mat = build_arbitrage_matrix(["BTC", "ETH"], spot_map, venue_maps)
    btc = next(p for p in mat["pairs"] if p["coin"] == "BTC")
    assert btc["best_long_venue"] == "okx"
    assert btc["best_short_venue"] == "hyperliquid"
    assert btc["spread_bps_8h"] == 2.0
    assert btc["annualized_carry_pct"] == pytest.approx(21.9, abs=0.01)  # 2bps * 0.01 * 3 * 365
    assert btc["venues"]["bybit"]["real"] is False
    assert btc["venues"]["bybit"]["rate_bps_8h"] is None
    assert btc["venues"]["binance"]["basis_bps"] == pytest.approx(5.0, abs=0.01)

    eth = next(p for p in mat["pairs"] if p["coin"] == "ETH")
    assert eth["real_venue_count"] == 0
    assert eth["best_long_venue"] is None
    assert eth["annualized_carry_pct"] is None

    paths = {r.path for r in quant_router.routes}
    assert "/api/quant/regime/{symbol}" in paths
    assert "/api/quant/risk-metrics" in paths
    assert "/api/quant/arbitrage" in paths

    assert _sanitize({"a": float("nan"), "b": float("inf"), "c": [1.0, float("-inf")]}) == {
        "a": None, "b": None, "c": [1.0, None]
    }
