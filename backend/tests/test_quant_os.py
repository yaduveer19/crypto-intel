"""Comprehensive offline pytest suite for YADUVEER QUANT OS (`os_brain` + `os_core`)."""
from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.os_brain import arena, autopilot, council, ict_engine, liq_clusters, top15_scanner


def _assert_all_finite(obj, path="root"):
    if isinstance(obj, float):
        assert math.isfinite(obj), f"Non-finite float at {path}: {obj}"
    elif isinstance(obj, dict):
        for k, v in obj.items():
            _assert_all_finite(v, f"{path}.{k}")
    elif isinstance(obj, (list, tuple)):
        for i, v in enumerate(obj):
            _assert_all_finite(v, f"{path}[{i}]")


def _make_candles(n: int = 80, start: float = 90000.0, drift: float = 0.003, vol: float = 0.004, seed: int = 7):
    rng = np.random.default_rng(seed)
    px = start
    out = []
    base_ts = 1735689600  # 2025-01-01 00:00:00 UTC (Asia killzone)
    for i in range(n):
        o = px
        ret = drift + float(rng.normal(0, vol))
        c = max(1.0, o * (1.0 + ret))
        h = max(o, c) * (1.0 + abs(float(rng.normal(0, vol * 0.6))))
        l = max(0.5, min(o, c) * (1.0 - abs(float(rng.normal(0, vol * 0.6)))))
        out.append({
            "time": base_ts + i * 900,
            "open": round(o, 2),
            "high": round(h, 2),
            "low": round(l, 2),
            "close": round(c, 2),
            "volume": round(50.0 + float(rng.random()) * 200.0, 2),
        })
        px = c
    return out


def _fake_snapshot(price_scale: float = 1.0, change_override: float = 3.5, funding_override: float = 0.01):
    ticker_map = {}
    funding_map = {}
    for i, sym in enumerate(top15_scanner.TOP15_SYMBOLS):
        base = top15_scanner._OFFLINE_REF_PRICES[sym] * price_scale
        ticker_map[sym] = {
            "price": base,
            "change_24h_pct": change_override if i % 2 == 0 else -change_override * 0.6,
            "volume_24h_usd": 800_000_000.0,
            "high": base * 1.03,
            "low": base * 0.97,
            "bid": base * 0.9999,
            "ask": base * 1.0001,
        }
        funding_map[sym] = funding_override if i % 2 == 0 else -funding_override
    return top15_scanner.build_snapshot_from_tickers(ticker_map, funding_map, source="test_offline")


# ─── Top-15 Scanner ───────────────────────────────────────────────────────────

def test_top15_snapshot_builder_finite_and_complete():
    snap = _fake_snapshot()
    assert snap["count"] == 15
    assert len(snap["pairs"]) == 15
    symbols = [p["symbol"] for p in snap["pairs"]]
    assert symbols == top15_scanner.TOP15_SYMBOLS
    for p in snap["pairs"]:
        assert -100.0 <= p["signal_score"] <= 100.0
        assert p["bias"] in ("BULLISH", "BEARISH", "NEUTRAL")
        assert p["delta_symbol"].endswith("USD")
        assert p["spread_bps"] >= 0.0
    _assert_all_finite(snap)

    # NaN/Inf resilience
    bad_snap = top15_scanner.build_snapshot_from_tickers(
        {"BTCUSDT": {"price": float("nan"), "change_24h_pct": float("inf"), "volume_24h_usd": float("-inf")}},
        {"BTCUSDT": float("nan")},
        source="bad_input",
    )
    _assert_all_finite(bad_snap)


# ─── ICT Engine ───────────────────────────────────────────────────────────────

def test_ict_engine_structure_vp_tpo_and_fvgs():
    candles = _make_candles(90, start=90000.0, drift=0.004, vol=0.005)
    # Inject a deliberate bullish FVG near the end
    candles[-3]["high"] = 100000.0
    candles[-3]["low"] = 99500.0
    candles[-3]["open"] = 99600.0
    candles[-3]["close"] = 99900.0
    candles[-2]["open"] = 99900.0
    candles[-2]["close"] = 102000.0
    candles[-2]["high"] = 102200.0
    candles[-2]["low"] = 99850.0
    candles[-1]["open"] = 102000.0
    candles[-1]["low"] = 101200.0
    candles[-1]["high"] = 102500.0
    candles[-1]["close"] = 102300.0

    res = ict_engine.compute_ict_structure(candles, symbol="BTCUSDT", timeframe="15m")
    assert res["symbol"] == "BTCUSDT"
    assert res["data_label"] == "OHLCV+VP+TPO+ICT"
    assert res["structure_bias"] in ("BULLISH", "BEARISH", "NEUTRAL")
    assert res["bos"]["direction"] in ("bullish", "bearish", "none")
    assert res["choch"]["direction"] in ("bullish", "bearish", "none")
    assert len(res["fvgs"]) >= 1
    assert any(f["type"] == "bullish" for f in res["fvgs"])
    vp = res["volume_profile"]
    assert vp["val"] <= vp["poc"] <= vp["vah"]
    assert res["tpo_summary"]["ib_high"] >= res["tpo_summary"]["ib_low"]
    assert res["killzone"]["name"] in ("Asia", "London", "NY_AM", "NY_PM", "off_peak")
    _assert_all_finite(res)

    empty = ict_engine.compute_ict_structure([], symbol="ETHUSDT", timeframe="5m")
    assert empty["structure_bias"] == "NEUTRAL"
    assert empty["candle_count"] == 0
    _assert_all_finite(empty)


# ─── Liquidation Cluster Engine ───────────────────────────────────────────────

def test_liq_clusters_estimator_and_honest_labels():
    res = liq_clusters.compute_estimated_clusters(
        mid_price=90000.0,
        oi_usd=5_000_000_000.0,
        leverage_tiers=(10, 25, 50, 75, 100),
        symbol="BTCUSDT",
        source_label="hyperliquid_oi_model",
    )
    assert res["source_label"] == "hyperliquid_oi_model"
    assert len(res["long_clusters"]) == 5
    assert len(res["short_clusters"]) == 5
    assert all(c["price"] < 90000.0 for c in res["long_clusters"])
    assert all(c["price"] > 90000.0 for c in res["short_clusters"])
    assert res["nearest_long_magnet"]["price"] < 90000.0
    assert res["nearest_short_magnet"]["price"] > 90000.0
    assert res["total_long_cluster_usd"] > 0
    assert res["total_short_cluster_usd"] > 0
    assert "does not represent" in res["disclaimer"].lower()
    _assert_all_finite(res)


# ─── AI Council ───────────────────────────────────────────────────────────────

def test_council_offline_long_and_veto_gates(tmp_path, monkeypatch):
    rules_file = tmp_path / "learned_rules.json"
    snap = _fake_snapshot(change_override=5.0, funding_override=0.01)
    bull_candles = _make_candles(90, start=90000.0, drift=0.005, vol=0.004)
    ict_bull = ict_engine.compute_ict_structure(bull_candles, "BTCUSDT", "15m")
    ict_bull["structure_bias"] = "BULLISH"
    liq = liq_clusters.compute_estimated_clusters(90000.0, 5_000_000_000.0)
    of_bull = {
        "spread_bps": 1.2,
        "l2_imbalance": {"band_0_1pct": 0.4, "band_0_5pct": 0.45, "band_1_0pct": 0.3},
        "vpin_proxy": 0.42,
        "cvd_divergence": "bullish",
        "absorption_score": 72.0,
    }
    reg_trend = {"regime": "trending_up", "hurst": 0.62, "adx_14": 31.0, "atr_pct": 1.5}

    # Ensure offline path doesn't hit network LLM even if env has a key
    monkeypatch.setattr(council, "_try_llm_synthesis", lambda prompt, system_prompt: {"llm_used": False, "provider": "deterministic_offline", "text": ""})

    dec = council.run_brain_cycle(
        "BTCUSDT",
        snapshot=snap,
        ict=ict_bull,
        liq=liq,
        orderflow=of_bull,
        regime=reg_trend,
        learned_rules_path=rules_file,
    )
    assert dec["symbol"] == "BTCUSDT"
    assert dec["action"] == "LONG"
    assert dec["vetoed"] is False
    assert dec["llm_used"] is False
    assert dec["provider"] == "deterministic_offline"
    assert dec["sl"] < dec["entry"] < dec["tp1"] < dec["tp2"]
    assert len(dec["stages"]["stage1_specialists"]) == 3
    _assert_all_finite(dec)

    # Devil's Advocate MUST veto opposing structure bias!
    ict_bear = dict(ict_bull, structure_bias="BEARISH")
    dec_veto = council.run_brain_cycle(
        "BTCUSDT",
        snapshot=snap,
        ict=ict_bear,
        liq=liq,
        orderflow=of_bull,
        regime=reg_trend,
        learned_rules_path=rules_file,
    )
    # Either vetoed outright or forced to HOLD
    assert dec_veto["action"] == "HOLD"

    # Stage 5 reflector writes learned_rules.json safely
    entry = council.record_trade_reflection(
        {"symbol": "BTCUSDT", "direction": "LONG", "realized_pnl_usd": 1.25, "r_multiple": 2.4, "exit_reason": "TP1"},
        path=rules_file,
    )
    assert rules_file.exists()
    assert "BTCUSDT" in entry["note"]


# ─── Autopilot (Paper Default) ────────────────────────────────────────────────

def test_autopilot_paper_lifecycle_and_metrics(monkeypatch):
    # Ensure clean risk_engine state so parallel tests don't collide
    try:
        from app.os_core.risk_ratchet import risk_engine
        risk_engine.reset_kill()
        risk_engine.reset(seed_equity_usd=1000.0 / 90.0, preset="aggressive_paper")
    except Exception:
        pass

    st = autopilot.reset_challenge(seed_inr=1000.0, preset="aggressive_paper")
    assert st["active_mode"] == "paper"
    assert st["running"] is False
    assert st["seed_inr"] == 1000.0
    assert st["max_trades"] == 100
    assert st["target_usd"] == 1_000_000.0
    assert st["wr_band"] == "<50%"

    snap_open = _fake_snapshot(price_scale=1.0)
    decision = {
        "symbol": "BTCUSDT",
        "action": "LONG",
        "entry": 90000.0,
        "sl": 88500.0,
        "tp1": 94000.0,
        "tp2": 96000.0,
        "rr_ratio": 2.67,
        "vetoed": False,
    }
    res1 = autopilot.step_autopilot_once(snapshot=snap_open, decision_override=decision)
    assert res1["opened"] is not None
    assert res1["opened"]["symbol"] == "BTCUSDT"

    # Move BTC above TP1 -> closes winning trade & updates vault + curve
    snap_tp = _fake_snapshot(price_scale=1.06)
    res2 = autopilot.step_autopilot_once(snapshot=snap_tp, decision_override={"symbol": "BTCUSDT", "action": "HOLD"})
    assert res2["closed_count"] == 1
    ch = res2["challenge"]
    assert ch["trades_completed"] == 1
    assert ch["wins"] == 1
    assert ch["win_rate"] == 100.0
    assert ch["wr_band"] == "80%+"
    assert ch["vault_usd"] > 0.0
    assert len(ch["equity_curve"]) >= 2
    _assert_all_finite(ch)

    ap = autopilot.get_autopilot_status()
    assert ap["running"] is False
    assert ap["ticks"] >= 2


# ─── Multi-Strategy Arena ─────────────────────────────────────────────────────

def test_arena_six_bots_and_ranking():
    lb0 = arena.reset_arena(seed_inr=1000.0)
    assert lb0["bot_count"] == 6
    names = {b["name"] for b in lb0["leaderboard"]}
    assert "OrderFlow Scalper" in names
    assert "ICT Liquidity Sweep" in names
    assert "Volatility Squeeze" in names
    assert "Mean Reversion Z-Score" in names
    assert "Funding Carry Arb" in names
    assert "AI Council Consensus" in names

    lb1 = arena.step_arena(snapshot=_fake_snapshot(price_scale=1.0, change_override=4.5, funding_override=0.05))
    assert lb1["steps"] == 1
    assert all(b["open_position"] is not None for b in lb1["leaderboard"])
    _assert_all_finite(lb1)

    lb2 = arena.step_arena(snapshot=_fake_snapshot(price_scale=1.05, change_override=4.5, funding_override=0.05))
    assert lb2["steps"] == 2
    ranks = [b["rank"] for b in lb2["leaderboard"]]
    assert ranks == [1, 2, 3, 4, 5, 6]
    # Sorted descending by net_pnl_pct
    pnls = [b["net_pnl_pct"] for b in lb2["leaderboard"]]
    assert pnls == sorted(pnls, reverse=True)
    _assert_all_finite(lb2)


# ─── OS Core Integration Checks (guarded cleanly) ─────────────────────────────

def test_os_core_modules_offline(tmp_path):
    from app.os_core.event_bus import EventBus
    from app.os_core.ledger import QuantOSLedger
    from app.os_core.llm_router import LLMRouter
    from app.os_core.risk_ratchet import RiskRatchetEngine
    from app.os_core.vault import SecretVault

    # Event bus
    bus = EventBus(max_events=200)
    ev = bus.publish("SwarmDecision", {"action": "LONG", "bad": float("nan")}, symbol="BTCUSDT")
    assert ev["seq"] == 1
    assert bus.recent(5)[0]["topic"] == "SwarmDecision"
    assert bus.stats()["seq"] == 1

    # Vault (Fernet encrypted fallback, never leaks raw secret in masked view)
    v = SecretVault(
        service_name="yaduveer_test_no_keyring",
        fallback_file=tmp_path / "vault.enc",
        key_file=tmp_path / "vault.key",
    )
    v._keyring_mod = None  # Never touch real OS keyring during unit tests
    v.set_secrets({"nvidia_api_key": "nvapi-test-secret-123456"})
    masked = v.get_status()
    assert masked["keys"]["nvidia_api_key"]["configured"] is True
    assert "nvapi-test-secret-123456" not in str(masked)
    v.delete_secret("nvidia_api_key")

    # LLM router defaults to NVIDIA NIM
    lr = LLMRouter(config_path=tmp_path / "llm_cfg.json")
    cfg = lr.get_config()
    assert cfg["active_provider"] == "nvidia"
    assert "integrate.api.nvidia.com" in cfg["base_urls"]["nvidia"]

    # Risk Ratchet: approves valid high-RR trade, blocks bad RR & kill switch
    rr = RiskRatchetEngine(preset="aggressive_paper", seed_equity_usd=1000.0 / 90.0, kill_switch_flag=tmp_path / "KILL.flag")
    good = rr.evaluate_trade(symbol="BTCUSDT", direction="LONG", entry_price=90000.0, stop_loss_px=88500.0, take_profit_px=94500.0)
    assert good["approved"] is True
    assert good["liq_buffer_passed"] is True
    assert good["liq_buffer_ratio"] >= 2.5

    bad_rr = rr.evaluate_trade(symbol="BTCUSDT", direction="LONG", entry_price=90000.0, stop_loss_px=88500.0, take_profit_px=90500.0)
    assert bad_rr["approved"] is False

    rr.trigger_kill("pytest")
    killed = rr.evaluate_trade(symbol="BTCUSDT", direction="LONG", entry_price=90000.0, stop_loss_px=88500.0, take_profit_px=94500.0)
    assert killed["approved"] is False
    rr.reset_kill()

    # SQLite WAL Ledger
    ld = QuantOSLedger(db_path=tmp_path / "os.db", events_path=tmp_path / "events.jsonl")
    ld.record_trade_open("t1", "BTCUSDT", "LONG", 90000.0, 50.0, margin_usd=5.0, leverage=10.0)
    ld.record_trade_close("t1", 93000.0, 1.5, r_multiple=2.0, exit_reason="TP1")
    trades = ld.get_trades(10)
    assert len(trades) == 1
    assert trades[0]["status"] == "CLOSED"
    ld.close()
