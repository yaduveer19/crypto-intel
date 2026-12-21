# Standalone API server — no Docker, no DB, no Redis needed
# python mock_server.py

import asyncio
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, wait as futures_wait
from datetime import datetime, timezone
import inspect
import json
import logging
import math
import os
import sys
import threading
import time
from typing import Any, Optional
import uuid

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
import httpx
import uvicorn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))

from app.exchange.aggregator import aggregator
from app.metrics.engine import build_all
from app.strategies.engine import get_all_strategies, get_strategy
import app.strategies  # registers classic strategies
import app.strategies.scalping  # registers scalping strategies

logger = logging.getLogger("mock_server")

app = FastAPI(title="Crypto Intel v4")

_cors_raw = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
CORS_ORIGINS = [o.strip() for o in _cors_raw.split(",") if o.strip() and o.strip() != "*"]
if not CORS_ORIGINS:
    CORS_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount optional quant analytics router (created by B2)
try:
    from app.quant.routes import router as quant_router
    app.include_router(quant_router)
except Exception as _qe:
    logger.warning(f"[quant] optional router not mounted: {_qe}")

# Mount optional YADUVEER QUANT OS router
try:
    from app.os_core.routes import router as os_router
    app.include_router(os_router)
except Exception as _oe:
    logger.warning(f"[os_core] optional router not mounted: {_oe}")

SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
EXCHANGES = ["binance", "bybit", "okx", "deribit", "hyperliquid"]
_FALLBACK_BASES = {"BTCUSDT": 67500.0, "ETHUSDT": 3450.0, "SOLUSDT": 145.0}

# LLM configuration — strictly from environment (no hardcoded secrets)
LLM_API_BASE = os.getenv("LLM_API_BASE", "https://apihub.agnes-ai.com/v1").rstrip("/")
LLM_MODEL = os.getenv("LLM_MODEL", "agnes-3.0-flash")


def _get_llm_key() -> Optional[str]:
    return os.getenv("LLM_API_KEY") or os.getenv("OPENROUTER_API_KEY") or None


# ─── Helpers: sanitization, symbol, precision, RSI, vol, live price ──────────

def sanitize_json(obj: Any) -> Any:
    """Recursively convert NaN/Infinity floats to None so JSON is always RFC-compliant."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: sanitize_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize_json(v) for v in obj]
    if isinstance(obj, tuple):
        return [sanitize_json(v) for v in obj]
    return obj


def _symbol(sym: str) -> str:
    s = (sym or "BTCUSDT").upper().replace("/", "").replace("-", "")
    return s if s.endswith("USDT") else s + "USDT"


def _round_px(px: Optional[float]) -> Optional[float]:
    if px is None or not math.isfinite(px):
        return None
    if px >= 1000:
        return round(px, 2)
    if px >= 10:
        return round(px, 3)
    return round(px, 6)


def _compute_rsi(closes: list[float], period: int = 14) -> Optional[float]:
    if not closes or len(closes) < period + 1:
        return None
    gains, losses = [], []
    for i in range(1, len(closes)):
        d = closes[i] - closes[i - 1]
        gains.append(max(d, 0.0))
        losses.append(max(-d, 0.0))
    avg_g = sum(gains[:period]) / period
    avg_l = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        avg_g = (avg_g * (period - 1) + gains[i]) / period
        avg_l = (avg_l * (period - 1) + losses[i]) / period
    if avg_l == 0:
        return 100.0 if avg_g > 0 else 50.0
    rs = avg_g / avg_l
    val = 100.0 - (100.0 / (1.0 + rs))
    return round(val, 2) if math.isfinite(val) else None


def _compute_realized_vol_24h(klines_1h: list[dict]) -> tuple[Optional[float], str]:
    """Annualized realized volatility (%) from hourly log returns + simple regime."""
    if not klines_1h or len(klines_1h) < 8:
        return None, "NORMAL"
    closes = [float(k["close"]) for k in klines_1h if k.get("close") and k["close"] > 0]
    if len(closes) < 8:
        return None, "NORMAL"
    rets = [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes)) if closes[i - 1] > 0]
    if len(rets) < 6:
        return None, "NORMAL"

    def _ann_vol(window: list[float]) -> float:
        m = sum(window) / len(window)
        var = sum((r - m) ** 2 for r in window) / max(len(window) - 1, 1)
        return math.sqrt(max(var, 0.0) * 8760) * 100.0

    rv_24 = _ann_vol(rets[-24:]) if len(rets) >= 24 else _ann_vol(rets)
    rv_full = _ann_vol(rets)
    ratio = rv_24 / rv_full if rv_full > 1e-6 else 1.0
    regime = "EXPANDING" if ratio > 1.2 else ("COMPRESSING" if ratio < 0.8 else "NORMAL")
    return (round(rv_24, 2) if math.isfinite(rv_24) else None), regime


def _compute_spread_bps(ob: Optional[dict]) -> Optional[float]:
    try:
        bid = float(ob["bids"][0][0])
        ask = float(ob["asks"][0][0])
        mid = (bid + ask) / 2.0
        if mid > 0 and ask >= bid:
            return round(((ask - bid) / mid) * 10_000.0, 2)
    except Exception:
        pass
    return None


def _strategy_accepts_trades(strat) -> bool:
    try:
        sig = inspect.signature(strat.analyze)
        if "trades" in sig.parameters:
            return True
        return any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
    except Exception:
        return False


def _run_strategy(strat, sym: str, klines: list[dict], trades: Optional[list[dict]] = None):
    if trades is not None and _strategy_accepts_trades(strat):
        return strat.analyze(sym, klines, params=None, trades=trades)
    return strat.analyze(sym, klines, params=None)


# ─── Short TTL caches for tickers, 24h bars, and summaries ──────────────────

_price_cache: dict[str, tuple[float, float, str]] = {}
_kline_1h_cache: dict[str, tuple[float, list[dict]]] = {}
_overview_cache: tuple[float, Optional[dict]] = (0.0, None)


def _get_live_price_info(sym: str, ttl: float = 5.0) -> tuple[float, str]:
    now = time.time()
    cached_entry = _price_cache.get(sym)
    if cached_entry and now - cached_entry[0] < ttl:
        return cached_entry[1], cached_entry[2]

    ticker = aggregator.get_ticker(sym)
    if ticker and ticker.get("last") and math.isfinite(float(ticker["last"])):
        px = float(ticker["last"])
        src = str(ticker.get("exchange") or "unknown")
        _price_cache[sym] = (now, px, src)
        return px, src

    klines = aggregator.get_klines(sym, timeframe="1m", limit=2)
    if klines and klines[-1].get("close"):
        px = float(klines[-1]["close"])
        src = str(klines[-1].get("exchange") or "unknown")
        _price_cache[sym] = (now, px, src)
        return px, src

    return _FALLBACK_BASES.get(sym, 100.0), "simulated"


def _get_klines_1h_cached(sym: str, ttl: float = 30.0) -> list[dict]:
    now = time.time()
    hit = _kline_1h_cache.get(sym)
    if hit and now - hit[0] < ttl and hit[1]:
        return hit[1]
    data = aggregator.get_klines(sym, timeframe="1h", limit=72)
    if data:
        _kline_1h_cache[sym] = (now, data)
    return data or []


def _call_llm_sync(messages: list[dict], temperature: float = 0.4, max_tokens: int = 800, timeout: float = 30.0) -> tuple[Optional[str], Optional[str]]:
    api_key = _get_llm_key()
    if not api_key:
        return None, "LLM_API_KEY is not configured on the server."
    try:
        resp = httpx.post(
            f"{LLM_API_BASE}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": LLM_MODEL,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
            timeout=timeout,
        )
        if resp.status_code == 200:
            content = resp.json()["choices"][0]["message"]["content"]
            return content, None
        return None, f"LLM API error ({resp.status_code})"
    except Exception as e:
        return None, f"LLM service unavailable: {type(e).__name__}"


# ─── Mock Users (dev-only) ───────────────────────────────────────────────────
mock_users: dict[str, dict] = {}
mock_tokens: dict[str, dict] = {}


def fake_token() -> str:
    return "mock-jwt-" + str(uuid.uuid4())


# ─── Verdict Engine ──────────────────────────────────────────────────────────

def gen_verdict(sym: str) -> dict:
    """Real verdict — runs ALL registered strategies on live klines + trades, synthesizes consensus."""
    sym = _symbol(sym)
    price, src = _get_live_price_info(sym)
    now_ms = int(time.time() * 1000)
    try:
        klines = aggregator.get_klines(sym, timeframe="1m", limit=100)
        trades = aggregator.get_recent_trades(sym, limit=200)
        if not klines or len(klines) < 20:
            atr = price * 0.015
            return sanitize_json({
                "bias": "NEUTRAL", "tier": "LOW", "conviction": 15,
                "entry_price": _round_px(price),
                "stop_loss": _round_px(price - atr * 1.5),
                "tp1": _round_px(price + atr * 2.5),
                "tp2": _round_px(price + atr * 4.0),
                "rr_ratio": 1.67, "atr": _round_px(atr),
                "consensus": {"bulls": 0, "bears": 0, "neutral": 0, "total": 0},
                "source": src, "ts": now_ms,
                "reasoning": "Not enough kline data yet.",
            })

        last_close = float(klines[-1]["close"])
        if last_close > 0 and math.isfinite(last_close):
            price = last_close
            src = str(klines[-1].get("exchange") or src)

        all_strats = get_all_strategies()
        results = []
        bulls = bears = neutral = 0
        for s in all_strats:
            try:
                strat = get_strategy(s["key"])
                if not strat:
                    continue
                r = _run_strategy(strat, sym, klines, trades=trades)
                if r and r.bias == "BULL":
                    bulls += 1
                    results.append(r)
                elif r and r.bias == "BEAR":
                    bears += 1
                    results.append(r)
                else:
                    neutral += 1
            except Exception:
                neutral += 1
                continue

        # Simple ATR-14
        trs = []
        for i in range(1, len(klines)):
            h, l, pc = float(klines[i]["high"]), float(klines[i]["low"]), float(klines[i - 1]["close"])
            trs.append(max(h - l, abs(h - pc), abs(l - pc)))
        atr = (sum(trs[-14:]) / min(len(trs), 14)) if trs else (price * 0.015)
        atr = atr if (atr and math.isfinite(atr)) else price * 0.015

        if not results:
            closes = [float(k["close"]) for k in klines]
            ema_fast = sum(closes[-9:]) / min(9, len(closes))
            ema_slow = sum(closes[-21:]) / min(21, len(closes))
            bias = "BULL" if ema_fast > ema_slow else ("BEAR" if ema_fast < ema_slow else "NEUTRAL")
            dirn = 1 if bias == "BULL" else (-1 if bias == "BEAR" else 1)
            sl = price - atr * 2.0 * dirn
            tp1 = price + atr * 3.0 * dirn
            tp2 = price + atr * 5.0 * dirn
            risk = abs(price - sl)
            rr = round(abs(tp1 - price) / risk, 2) if risk > 0 else None
            return sanitize_json({
                "bias": bias, "tier": "LOW", "conviction": 35 if bias != "NEUTRAL" else 20,
                "entry_price": _round_px(price), "stop_loss": _round_px(sl),
                "tp1": _round_px(tp1), "tp2": _round_px(tp2),
                "rr_ratio": rr, "atr": _round_px(atr),
                "consensus": {"bulls": bulls, "bears": bears, "neutral": neutral, "total": len(all_strats)},
                "source": src, "ts": now_ms, "strategy_count": 0,
                "reasoning": f"Baseline trend read ({'uptrend' if bias == 'BULL' else 'downtrend' if bias == 'BEAR' else 'flat'} on 9/21 average). No active strategy triggered.",
            })

        bias = "BULL" if bulls > bears else ("BEAR" if bears > bulls else "NEUTRAL")
        aligned = [r for r in results if r.bias == bias] or results
        best = max(aligned, key=lambda r: 2 if r.tier == "HIGH" else 1 if r.tier == "MOD" else 0)
        tier = "HIGH" if best.tier == "HIGH" or len(aligned) >= 3 else ("MOD" if best.tier == "MOD" or len(aligned) >= 2 else "LOW")
        dirn = 1 if bias == "BULL" else (-1 if bias == "BEAR" else 1)
        entry = float(best.entry_price or price)
        sl = float(best.stop_loss) if best.stop_loss is not None else (entry - atr * 1.8 * dirn)
        tp1 = float(best.tp1) if best.tp1 is not None else (entry + atr * 2.7 * dirn)
        tp2 = float(best.tp2) if best.tp2 is not None else (entry + atr * 4.5 * dirn)
        risk = abs(entry - sl)
        rr = round(abs(tp1 - entry) / risk, 2) if risk > 0 else None
        agree_n = bulls if bias == "BULL" else (bears if bias == "BEAR" else max(bulls, bears))
        total_n = max(len(all_strats), 1)
        conviction = min(98, max(20, round((agree_n / max(len(results), 1)) * 65 + (len(results) / total_n) * 35)))

        return sanitize_json({
            "bias": bias, "tier": tier, "conviction": conviction,
            "entry_price": _round_px(entry), "stop_loss": _round_px(sl),
            "tp1": _round_px(tp1), "tp2": _round_px(tp2),
            "rr_ratio": rr, "atr": _round_px(atr),
            "consensus": {"bulls": bulls, "bears": bears, "neutral": neutral, "total": len(all_strats)},
            "source": src, "ts": now_ms, "strategy_count": len(results),
            "reasoning": f"{len(results)}/{len(all_strats)} strategies triggered (BULL {bulls} vs BEAR {bears}). Best: {best.tier} conviction. {(best.reasoning or '')[:100]}",
        })
    except Exception as e:
        atr = price * 0.015
        return sanitize_json({
            "bias": "NEUTRAL", "tier": "LOW", "conviction": 0,
            "entry_price": _round_px(price), "stop_loss": _round_px(price - atr * 1.5),
            "tp1": _round_px(price + atr * 2.5), "tp2": _round_px(price + atr * 4.0),
            "rr_ratio": 1.67, "atr": _round_px(atr),
            "consensus": {"bulls": 0, "bears": 0, "neutral": 0, "total": 0},
            "source": "error", "ts": now_ms,
            "reasoning": f"Verdict engine error: {type(e).__name__}",
        })


# ─── Auth ────────────────────────────────────────────────────────────────────

@app.post("/api/auth/register")
async def register(body: dict):
    email = (body.get("email") or "").strip()
    if not email:
        raise HTTPException(400, "Email is required")
    if email in mock_users:
        raise HTTPException(400, "Email already registered")
    uid = len(mock_users) + 1
    user = {"id": uid, "email": email, "name": body.get("name", ""), "plan": "free"}
    mock_users[email] = user
    token = fake_token()
    mock_tokens[token] = user
    return {"token": token, "user": user}


@app.post("/api/auth/login")
async def login(body: dict):
    email = (body.get("email") or "").strip()
    user = mock_users.get(email)
    if not user:
        user = {"id": len(mock_users) + 1, "email": email, "name": email.split("@")[0], "plan": "free"}
        mock_users[email] = user
    token = fake_token()
    mock_tokens[token] = user
    return {"token": token, "user": user}


@app.get("/api/auth/me")
async def get_me():
    return {"id": 1, "email": "demo@cryptointel.io", "name": "Demo User", "plan": "pro", "created_at": datetime.now(timezone.utc).isoformat()}


# ─── Strategies ──────────────────────────────────────────────────────────────

@app.get("/api/strategies/list")
def list_strategies():
    return get_all_strategies()


@app.get("/api/strategies/my")
async def my_strategies():
    return [
        {"id": 1, "strategy_key": "trend_following", "name": "Trend Following", "description": "EMA crossover trend strategy", "symbol": "BTCUSDT", "is_enabled": True, "params": {"fast_period": 9, "slow_period": 21}},
        {"id": 2, "strategy_key": "rsi_mean_reversion", "name": "RSI Mean Reversion", "description": "Buy oversold, sell overbought", "symbol": "ETHUSDT", "is_enabled": True, "params": {"rsi_period": 14}},
        {"id": 3, "strategy_key": "macd_momentum", "name": "MACD Momentum", "description": "MACD crossover momentum", "symbol": "SOLUSDT", "is_enabled": False, "params": {"fast": 12}},
    ]


@app.post("/api/strategies/configure")
async def configure_strategy(body: dict):
    return {"status": "ok", "message": f"Strategy '{body.get('strategy_key')}' configured for {body.get('symbol', '')}"}


@app.post("/api/strategies/run-all")
def run_all():
    """Run every registered strategy on every symbol against live klines + trades."""
    results = []
    seen = set()
    for sym in SYMBOLS:
        try:
            klines = aggregator.get_klines(sym, timeframe="1m", limit=100)
            trades = aggregator.get_recent_trades(sym, limit=200)
        except Exception:
            klines, trades = None, None
        for s in get_all_strategies():
            try:
                strat = get_strategy(s["key"])
                if not strat or not klines:
                    continue
                r = _run_strategy(strat, sym, klines, trades=trades)
                if r and r.bias != "NEUTRAL":
                    key = (s["key"], sym)
                    if key in seen:
                        continue
                    seen.add(key)
                    results.append({
                        "strategy": s["key"], "name": s["name"], "symbol": sym,
                        "bias": r.bias, "tier": r.tier, "entry": _round_px(r.entry_price),
                        "sl": _round_px(r.stop_loss), "tp1": _round_px(r.tp1), "tp2": _round_px(r.tp2),
                        "reasoning": r.reasoning,
                    })
            except Exception:
                continue
    try:
        if tg.status().get("connected"):
            for r in results[:3]:
                if tg.send_signal(r).get("sent"):
                    r["delivered_telegram"] = True
    except Exception:
        pass
    return sanitize_json({"status": "ok", "signals_generated": len(results), "results": results})


@app.get("/api/strategies/signals")
def get_signals():
    """Latest signals from the real strategy engine."""
    sigs = []
    sig_id = 1
    for sym in SYMBOLS:
        try:
            klines = aggregator.get_klines(sym, timeframe="1m", limit=100)
            trades = aggregator.get_recent_trades(sym, limit=200)
        except Exception:
            klines, trades = None, None
        for s in get_all_strategies():
            try:
                strat = get_strategy(s["key"])
                if not strat or not klines:
                    continue
                r = _run_strategy(strat, sym, klines, trades=trades)
                if r and r.bias != "NEUTRAL":
                    sigs.append({
                        "id": sig_id, "strategy": s["key"], "symbol": sym, "bias": r.bias, "tier": r.tier,
                        "entry": _round_px(r.entry_price), "sl": _round_px(r.stop_loss),
                        "tp1": _round_px(r.tp1), "tp2": _round_px(r.tp2),
                        "reasoning": r.reasoning, "delivered_telegram": False,
                        "time": datetime.now(timezone.utc).isoformat(),
                    })
                    sig_id += 1
            except Exception:
                continue
    return sanitize_json(sigs)


# ─── Telegram ────────────────────────────────────────────────────────────────

from app.deeepr import telegram as tg


@app.get("/api/telegram/status")
def tg_status():
    return tg.status()


@app.post("/api/telegram/connect")
def tg_connect(body: dict):
    return tg.connect(body.get("bot_token", ""), str(body.get("chat_id", "")))


@app.post("/api/telegram/disconnect")
def tg_disconnect():
    return tg.disconnect()


@app.post("/api/telegram/send")
def tg_send(body: dict):
    return tg.send(body.get("message", "Crypto Intel test message"))


# ─── Core API ────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "crypto-intel-v4", "mode": aggregator.get_mode()}


@app.get("/api/verdict/{symbol}")
def get_verdict(symbol: str):
    sym = _symbol(symbol)
    v = gen_verdict(sym)
    v["symbol"] = sym
    v["time"] = datetime.now(timezone.utc).isoformat()
    return sanitize_json(v)


@app.get("/api/price/{symbol}")
def get_price(symbol: str):
    sym = _symbol(symbol)
    px, src = _get_live_price_info(sym)
    return sanitize_json({"symbol": sym, "price": _round_px(px), "source": src, "ts": int(time.time() * 1000)})


@app.get("/api/signals/history")
def signal_history(symbol: str = "BTCUSDT", limit: int = 20):
    sym = _symbol(symbol)
    v = gen_verdict(sym)
    now_ts = datetime.now(timezone.utc).timestamp()
    history = []
    for i in range(min(max(limit, 1), 20)):
        history.append({
            "time": datetime.fromtimestamp(now_ts - i * 300, tz=timezone.utc).isoformat(),
            "bias": v["bias"], "tier": v["tier"], "entry": v["entry_price"],
            "sl": v["stop_loss"], "tp1": v["tp1"], "tp2": v["tp2"],
        })
    return sanitize_json(history)


@app.post("/api/copilot")
async def copilot(body: dict):
    message = (body.get("message") or "").strip()
    if not message:
        raise HTTPException(400, "message is required")
    sym = _symbol(body.get("symbol", "BTCUSDT"))
    price, src = await asyncio.to_thread(_get_live_price_info, sym)
    price_context = f"Current {sym} price is ${price:,.2f} (source: {src})." if price else ""

    reply, err = await asyncio.to_thread(
        _call_llm_sync,
        [
            {
                "role": "system",
                "content": (
                    "You are Crypto Intel AI — an elite crypto trading assistant and market analyst. "
                    "You have deep expertise in: technical analysis (RSI, MACD, EMA, Bollinger Bands, S/R), "
                    "on-chain metrics, derivatives (funding, OI, liquidations), macro (DXY, Fed, gold), "
                    f"and narratives (ETF flows, regulation, L1/L2 trends). {price_context} "
                    "Be confident, data-driven, and specific. Use real price levels. "
                    "Always end trading analysis with: 'Not financial advice. DYOR.'"
                ),
            },
            {"role": "user", "content": message},
        ],
        0.5,
        800,
        30.0,
    )
    return sanitize_json({"reply": reply or err, "context_price": _round_px(price), "source": src})


@app.post("/api/simulate")
def simulate(body: dict):
    sym = _symbol(body.get("symbol", "BTCUSDT"))
    try:
        shock = float(body.get("shock_pct", -5))
        port = float(body.get("portfolio_value", 10000))
    except (TypeError, ValueError):
        raise HTTPException(400, "shock_pct and portfolio_value must be valid numbers")
    if not math.isfinite(shock) or not math.isfinite(port):
        raise HTTPException(400, "shock_pct and portfolio_value must be finite")

    price, src = _get_live_price_info(sym)
    impacted = round(price * (1 + shock / 100.0), 2)
    pnl = round(port * (shock / 100.0), 2)
    cross = []
    for other, beta in (("BTCUSDT", 1.0), ("ETHUSDT", 0.82), ("SOLUSDT", 0.68)):
        if other == sym:
            continue
        o_px, _ = _get_live_price_info(other)
        est_move = shock * beta
        cross.append({
            "symbol": other,
            "estimated_move_pct": round(est_move, 2),
            "estimated_price": _round_px(o_px * (1 + est_move / 100.0)),
        })
    return sanitize_json({
        "scenario": f"{shock:+.1f}% shock on {sym}",
        "current_price": _round_px(price),
        "impacted_price": _round_px(impacted),
        "portfolio_impact_pct": round(shock, 2),
        "portfolio_impact_usd": pnl,
        "cross_asset_impact": cross,
        "stop_losses_triggered": [],
        "source": src,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "disclaimer": "Simulated — not financial advice.",
    })


# ─── v4: Multi-exchange & microstructure ─────────────────────────────────────

def _gather_data(symbol: str):
    """Pull live data with simulated fallback so endpoints never fail."""
    klines = aggregator.get_klines(symbol, timeframe="1m", limit=100)
    trades = aggregator.get_recent_trades(symbol, limit=200)
    ob = aggregator.get_orderbook(symbol, limit=20)
    # Use rolling oldest-first OB snapshot history; ensure at least current snapshot
    snapshots = aggregator.get_ob_history(symbol)
    if not snapshots and ob and ob.get("bids"):
        snapshots = [{**ob, "time": int(ob.get("timestamp") or time.time())}]
    return klines, trades, snapshots


@app.get("/api/exchanges")
def get_exchanges():
    status = aggregator.get_status()
    return {"exchanges": EXCHANGES, "primary": "binance", "mode": status["mode"], "status": status}


@app.get("/api/mode")
def get_mode():
    return {"mode": aggregator.get_mode(), "source": aggregator.get_last_source(), "ts": int(time.time() * 1000)}


@app.get("/api/klines/{symbol}")
async def get_klines(symbol: str, exchange: Optional[str] = None, timeframe: str = "1m", limit: int = 100):
    sym = _symbol(symbol)
    try:
        data = await asyncio.to_thread(aggregator.get_klines, sym, exchange, timeframe, limit)
        return sanitize_json({
            "symbol": sym,
            "exchange": data[0].get("exchange", "simulated") if data else "simulated",
            "mode": aggregator.get_mode(),
            "klines": data,
        })
    except Exception as e:
        raise HTTPException(500, f"Klines error: {e}")


@app.get("/api/orderbook/{symbol}")
async def get_orderbook(symbol: str, exchange: Optional[str] = None, limit: int = 20):
    sym = _symbol(symbol)
    ob = await asyncio.to_thread(aggregator.get_orderbook, sym, exchange, limit)
    ob["mode"] = aggregator.get_mode()
    ob["spread_bps"] = _compute_spread_bps(ob)
    return sanitize_json(ob)


@app.get("/api/cvd/{symbol}")
def get_cvd(symbol: str):
    sym = _symbol(symbol)
    klines, trades, _ = _gather_data(sym)
    metrics = build_all(sym, klines=klines, trades=trades, mode=aggregator.get_mode())
    return sanitize_json({"symbol": sym, "mode": metrics["mode"], "cvd": metrics["cvd"]})


@app.get("/api/volume-profile/{symbol}")
def get_volume_profile(symbol: str):
    sym = _symbol(symbol)
    klines, trades, _ = _gather_data(sym)
    from app.metrics.volume_profile import volume_profile_from_trades, vwap_from_klines
    vp = volume_profile_from_trades(trades)
    vp["vwap_line"] = vwap_from_klines(klines)
    vp["symbol"] = sym
    vp["mode"] = aggregator.get_mode()
    return sanitize_json(vp)


@app.get("/api/footprint/{symbol}")
def get_footprint(symbol: str):
    sym = _symbol(symbol)
    _, trades, _ = _gather_data(sym)
    from app.metrics.footprint import footprint_from_trades, tpo_profile
    return sanitize_json({
        "symbol": sym,
        "mode": aggregator.get_mode(),
        "footprint": footprint_from_trades(trades),
        "tpo": tpo_profile(trades),
    })


@app.get("/api/orderbook-heatmap/{symbol}")
def get_heatmap(symbol: str):
    sym = _symbol(symbol)
    _, _, snapshots = _gather_data(sym)
    from app.metrics.orderbook_heatmap import heatmap_from_snapshots
    snapshots = sorted(snapshots, key=lambda s: s.get("time") or s.get("timestamp") or 0)
    hm = heatmap_from_snapshots(snapshots)
    hm["symbol"] = sym
    hm["mode"] = aggregator.get_mode()
    hm["snapshot_count"] = len(snapshots)
    return sanitize_json(hm)


# ─── Advanced Intel ──────────────────────────────────────────────────────────

from app.intel.funding_matrix import get_funding_matrix
from app.intel.macro import get_macro
from app.intel.news import get_news
from app.intel.onchain import get_onchain
from app.intel.patterns import get_patterns
from app.intel import liquidations as liq


@app.get("/api/intel/funding-matrix")
def api_funding_matrix():
    return sanitize_json(get_funding_matrix())


@app.get("/api/intel/onchain")
async def api_onchain():
    return sanitize_json(await asyncio.to_thread(get_onchain))


@app.get("/api/intel/macro")
def api_macro(symbol: str = "BTCUSDT"):
    try:
        k = aggregator.get_klines(_symbol(symbol), timeframe="1d", limit=90)
    except Exception:
        k = None
    return sanitize_json(get_macro(k))


@app.get("/api/intel/news")
def api_news():
    return sanitize_json(get_news())


@app.get("/api/intel/patterns/{symbol}")
async def api_patterns(symbol: str, timeframe: str = "1h", limit: int = 120):
    sym = _symbol(symbol)
    klines = await asyncio.to_thread(aggregator.get_klines, sym, None, timeframe, limit)
    return sanitize_json(get_patterns(sym, klines))


@app.get("/api/intel/liquidations/{symbol}")
def api_liquidations(symbol: str):
    return sanitize_json(liq.get_liquidations(symbol))


@app.get("/api/intel/footprint/{symbol}")
async def api_footprint_real(symbol: str, limit: int = 800):
    sym = _symbol(symbol)
    trades = await asyncio.to_thread(aggregator.get_recent_trades, sym, None, limit)
    from app.intel.footprint_real import build_footprint
    fp = build_footprint(trades)
    fp["symbol"] = sym
    fp["mode"] = aggregator.get_mode()
    return sanitize_json(fp)


@app.get("/api/intel/orderflow-summary/{symbol}")
async def api_orderflow_summary(symbol: str):
    sym = _symbol(symbol)
    try:
        from app.intel.orderflow import get_orderflow_summary
        res = await asyncio.to_thread(get_orderflow_summary, sym)
        return sanitize_json(res)
    except Exception as e:
        raise HTTPException(503, f"Orderflow summary unavailable: {type(e).__name__}: {e}")


@app.get("/api/intel/whale-walls/{symbol}")
async def api_whale_walls(symbol: str, min_usd: float = 250000, depth: int = 60):
    """Real orderbook walls — levels with notional >= threshold."""
    sym = _symbol(symbol)
    ob = await asyncio.to_thread(aggregator.get_orderbook, sym, None, depth)
    walls = []

    def _scan(levels, side):
        for lvl in levels:
            try:
                px, qty = float(lvl[0]), float(lvl[1])
            except Exception:
                continue
            usd = px * qty
            if usd >= min_usd:
                walls.append({
                    "price": px, "qty": round(qty, 4), "notional_usd": round(usd, 0),
                    "side": side, "dist_pct": None,
                })

    _scan((ob or {}).get("bids", []), "BID")
    _scan((ob or {}).get("asks", []), "ASK")
    bid_usd = sum(w["notional_usd"] for w in walls if w["side"] == "BID")
    ask_usd = sum(w["notional_usd"] for w in walls if w["side"] == "ASK")
    mid = None
    try:
        mid = (ob["bids"][0][0] + ob["asks"][0][0]) / 2
    except Exception:
        pass
    if mid:
        for w in walls:
            w["dist_pct"] = round((w["price"] / mid - 1) * 100, 3)
    walls.sort(key=lambda w: w["notional_usd"], reverse=True)
    return sanitize_json({
        "symbol": sym, "walls": walls[:30], "mid": _round_px(mid), "threshold_usd": min_usd,
        "buy_wall_usd": round(bid_usd, 0), "sell_wall_usd": round(ask_usd, 0),
        "bias": "BID_HEAVY" if bid_usd > ask_usd * 1.2 else "ASK_HEAVY" if ask_usd > bid_usd * 1.2 else "BALANCED",
        "live": aggregator.get_mode() == "live", "count": len(walls),
    })


# ─── Deeepr-parity: Analyze / Compile / Backtest / Paper / Sessions / Brief ──

from app.deeepr import analyze as da
from app.deeepr import backtest as dbt
from app.deeepr import brief as dbrief
from app.deeepr import derivatives as dderiv
from app.deeepr import grading as dgrade
from app.deeepr import paper as dpaper
from app.deeepr import sessions as dsess


@app.get("/api/analyze/{symbol}")
def api_analyze(symbol: str, timeframe: str = "1h"):
    """4-lane analysis (TECH/FLOW/NEWS/MACRO) -> one verdict + levels."""
    return sanitize_json(da.analyze(_symbol(symbol), timeframe))


_lanes_cache: dict[tuple[str, str], tuple[float, list[dict]]] = {}
_lanes_refreshing: set[tuple[str, str]] = set()
_lanes_lock = threading.Lock()
# Separate pools so parent tasks NEVER starve child tasks (deadlock-free)
_io_pool = ThreadPoolExecutor(max_workers=16, thread_name_prefix="ci-top")
_symbol_pool = ThreadPoolExecutor(max_workers=24, thread_name_prefix="ci-sym")
_lanes_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="ci-lanes")


def _fast_lanes_fallback(sym: str) -> list[dict]:
    """100% non-blocking local 4-lane snapshot using cached data only."""
    now_iso = datetime.now(timezone.utc).isoformat()
    klines = _kline_1h_cache.get(sym, (0.0, []))[1]
    closes = [float(k["close"]) for k in klines if k.get("close")]
    cached_row = (_symbol_fast_cache.get(sym) or (0.0, {}))[1]
    score = 0.0
    signals = []
    rsi_val = _compute_rsi(closes, 14) if closes else cached_row.get("rsi_14")
    if rsi_val is not None:
        if rsi_val >= 58:
            score += 0.35
            signals.append(f"RSI {rsi_val} — momentum with buyers")
        elif rsi_val <= 42:
            score -= 0.35
            signals.append(f"RSI {rsi_val} — momentum with sellers")
        else:
            signals.append(f"RSI {rsi_val} — neutral zone")
    if len(closes) >= 21:
        ma9 = sum(closes[-9:]) / 9.0
        ma21 = sum(closes[-21:]) / 21.0
        if ma9 > ma21:
            score += 0.3
            signals.append("Short-term trend above 21-bar average")
        elif ma9 < ma21:
            score -= 0.3
            signals.append("Short-term trend below 21-bar average")
    elif cached_row.get("change_24h_pct") is not None:
        chg = float(cached_row["change_24h_pct"])
        if chg >= 1.5:
            score += 0.3
            signals.append(f"24h change {chg:+.2f}% — upward momentum")
        elif chg <= -1.5:
            score -= 0.3
            signals.append(f"24h change {chg:+.2f}% — downward pressure")
    score = max(-1.0, min(1.0, score))
    tech_bias = "BULL" if score >= 0.3 else ("BEAR" if score <= -0.3 else "NEUTRAL")
    tech_state = "Bullish" if tech_bias == "BULL" else ("Bearish" if tech_bias == "BEAR" else "Neutral")

    with _overview_lock:
        d_info = dict((_deriv_cache.get(sym) or (0.0, {}))[1])
    f_score = 0.0
    f_sigs = []
    if d_info.get("taker_ratio") is not None:
        tr = float(d_info["taker_ratio"])
        if tr >= 1.05:
            f_score += 0.4
            f_sigs.append(f"Taker buy/sell {tr:.3f} — aggressive buyers")
        elif tr <= 0.95:
            f_score -= 0.4
            f_sigs.append(f"Taker buy/sell {tr:.3f} — aggressive sellers")
        else:
            f_sigs.append(f"Taker buy/sell {tr:.3f} — balanced")
    if d_info.get("oi_delta_24h_pct") is not None:
        oid = float(d_info["oi_delta_24h_pct"])
        if oid >= 2.0:
            f_score += 0.25
        elif oid <= -2.0:
            f_score -= 0.25
        f_sigs.append(f"OI 24h delta {oid:+.2f}%")
    if not f_sigs:
        f_sigs.append("Flow data refreshing in background")
    f_score = max(-1.0, min(1.0, f_score))
    f_bias = "BULL" if f_score >= 0.3 else ("BEAR" if f_score <= -0.3 else "NEUTRAL")
    f_state = "Bullish" if f_bias == "BULL" else ("Bearish" if f_bias == "BEAR" else "Neutral")

    return [
        {
            "lane": "tech", "symbol": sym, "bias": tech_bias,
            "tier": "HIGH" if abs(score) >= 0.6 else ("MOD" if abs(score) >= 0.3 else "LOW"),
            "signals": signals or ["Technical snapshot warming up"], "time": now_iso,
            "state": tech_state, "score": round(score, 3), "letter": "T", "label": "Technical",
            "data": {"rsi": rsi_val, "fallback": True},
        },
        {
            "lane": "flow", "symbol": sym, "bias": f_bias,
            "tier": "HIGH" if abs(f_score) >= 0.6 else ("MOD" if abs(f_score) >= 0.3 else "LOW"),
            "signals": f_sigs, "time": now_iso,
            "state": f_state, "score": round(f_score, 3), "letter": "F", "label": "Flow",
            "data": {**d_info, "fallback": True},
        },
        {
            "lane": "news", "symbol": "GLOBAL", "bias": "NEUTRAL", "tier": "LOW",
            "signals": ["News feed refreshing"], "time": now_iso,
            "state": "Neutral", "score": 0.0, "letter": "N", "label": "News",
            "data": {"fallback": True},
        },
        {
            "lane": "macro", "symbol": "GLOBAL", "bias": "NEUTRAL", "tier": "LOW",
            "signals": ["Macro feed refreshing"], "time": now_iso,
            "state": "Neutral", "score": 0.0, "letter": "M", "label": "Macro",
            "data": {"fallback": True},
        },
    ]


def _format_lanes_from_analyze(sym: str, a: dict) -> list[dict]:
    now_iso = datetime.now(timezone.utc).isoformat()
    out = []
    for l in a.get("lanes", []):
        score = float(l.get("score") or 0.0)
        out.append({
            "lane": l["key"],
            "symbol": sym if l["key"] in ("tech", "flow") else "GLOBAL",
            "bias": "BULL" if l.get("bias") == 1 else ("BEAR" if l.get("bias") == -1 else "NEUTRAL"),
            "tier": "HIGH" if abs(score) >= 0.6 else ("MOD" if abs(score) >= 0.3 else "LOW"),
            "signals": l.get("signals") or [],
            "time": now_iso,
            "state": l.get("state") or "Neutral",
            "score": round(score, 3),
            "letter": l.get("letter") or l["key"][:1].upper(),
            "label": l.get("label") or l["key"].title(),
            "data": l.get("data") or {},
        })
    return out


def _refresh_lanes_bg(sym: str, tf: str):
    key = (sym, tf)
    try:
        a = da.analyze(sym, tf)
        out = sanitize_json(_format_lanes_from_analyze(sym, a))
        if out:
            with _lanes_lock:
                _lanes_cache[key] = (time.time(), out)
    except Exception:
        pass
    finally:
        with _lanes_lock:
            _lanes_refreshing.discard(key)


@app.get("/api/lanes/{symbol}")
async def get_lanes(symbol: str, timeframe: str = "1h"):
    """Real 4-lane read with 15s TTL cache, stale-while-revalidate, dedicated pool, and 6s hard timeout."""
    sym = _symbol(symbol)
    key = (sym, timeframe)
    now = time.time()
    with _lanes_lock:
        hit = _lanes_cache.get(key)
        if hit and now - hit[0] < 15.0:
            return hit[1]
        if hit:
            if key not in _lanes_refreshing:
                _lanes_refreshing.add(key)
                _lanes_pool.submit(_refresh_lanes_bg, sym, timeframe)
            return hit[1]

    loop = asyncio.get_running_loop()
    try:
        a = await asyncio.wait_for(loop.run_in_executor(_lanes_pool, da.analyze, sym, timeframe), timeout=6.0)
        out = sanitize_json(_format_lanes_from_analyze(sym, a))
        if out:
            with _lanes_lock:
                _lanes_cache[key] = (time.time(), out)
            return out
    except asyncio.TimeoutError:
        logger.warning(f"[lanes] da.analyze timed out >6s for {sym}/{timeframe} — returning fast fallback")
        with _lanes_lock:
            if key not in _lanes_refreshing:
                _lanes_refreshing.add(key)
                _lanes_pool.submit(_refresh_lanes_bg, sym, timeframe)
    except Exception as e:
        logger.warning(f"[lanes] da.analyze failed for {sym}/{timeframe}: {type(e).__name__}")

    return sanitize_json(_fast_lanes_fallback(sym))


@app.post("/api/strategies/compile")
def api_compile(body: dict):
    """Plain English -> exact rules JSON (LLM with deterministic fallback)."""
    text = (body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "text is required")
    return sanitize_json(dbt.compile_text(text))


@app.post("/api/backtest")
def api_backtest(body: dict):
    """Replay rules on REAL candles -> stats, trades, equity curve."""
    rules = body.get("rules") or {}
    if not rules.get("entry"):
        raise HTTPException(400, "rules.entry conditions required")
    sym = _symbol(body.get("symbol", "BTCUSDT"))
    tf = body.get("tf") or rules.get("tf") or "1h"
    try:
        capital = float(body.get("capital", 10000))
        limit = min(max(int(body.get("limit", 500)), 50), 1000)
        fee_bps = float(body["fee_bps"]) if body.get("fee_bps") is not None else None
        slippage_bps = float(body["slippage_bps"]) if body.get("slippage_bps") is not None else None
    except (TypeError, ValueError):
        raise HTTPException(400, "Invalid numeric backtest parameter")
    klines = aggregator.get_klines(sym, timeframe=tf, limit=limit)
    if not klines:
        raise HTTPException(502, "No kline data from exchange")

    sig = inspect.signature(dbt.run_backtest)
    kwargs: dict[str, Any] = {}
    if fee_bps is not None and "fee_bps" in sig.parameters:
        kwargs["fee_bps"] = fee_bps
    if slippage_bps is not None and "slippage_bps" in sig.parameters:
        kwargs["slippage_bps"] = slippage_bps
    return sanitize_json(dbt.run_backtest(rules, klines, capital, **kwargs))


@app.get("/api/strategies/templates")
def api_templates():
    return {"templates": dbt.TEMPLATES}


@app.get("/api/paper/state")
def api_paper_state():
    return sanitize_json(dpaper.get_state())


@app.post("/api/paper/open")
def api_paper_open(body: dict):
    try:
        usd = float(body.get("usd", 0))
        sl = float(body["sl"]) if body.get("sl") not in (None, "") else None
        tp = float(body["tp"]) if body.get("tp") not in (None, "") else None
        tp1 = float(body["tp1"]) if body.get("tp1") not in (None, "") else None
        tp2 = float(body["tp2"]) if body.get("tp2") not in (None, "") else None
    except (TypeError, ValueError):
        raise HTTPException(400, "usd, sl, tp, tp1, tp2 must be valid numbers")

    sig = inspect.signature(dpaper.open_position)
    kwargs: dict[str, Any] = {}
    if "tp1" in sig.parameters:
        kwargs["tp1"] = tp1
    if "tp2" in sig.parameters:
        kwargs["tp2"] = tp2
    effective_tp = tp if tp is not None else tp1
    return sanitize_json(dpaper.open_position(
        body.get("symbol", "BTCUSDT"),
        body.get("side", "long"),
        usd,
        sl,
        effective_tp,
        **kwargs,
    ))


@app.post("/api/paper/close")
def api_paper_close(body: dict):
    return sanitize_json(dpaper.close_position(body.get("id", ""), body.get("reason", "manual")))


@app.post("/api/paper/reset")
def api_paper_reset():
    return sanitize_json(dpaper.reset())


@app.get("/api/market-sessions")
def api_sessions(symbol: str = "BTCUSDT"):
    return sanitize_json(dsess.get_sessions(_symbol(symbol)))


@app.get("/api/brief")
def api_brief():
    """Daily market brief — real snapshot through LLM (template fallback)."""
    return sanitize_json(dbrief.get_brief())


@app.get("/api/signals/graded")
def api_graded(symbol: str = "BTCUSDT", strategy: str = "trend_following", timeframe: str = "15m"):
    """Every historical call graded: TARGET_HIT / STOP_HIT / OPEN."""
    return sanitize_json(dgrade.grade_signals(_symbol(symbol), strategy, timeframe))


@app.post("/api/scenarios/simulate")
def api_scenario(body: dict):
    """Shock grid vs live paper positions — who survives, whose SL fires."""
    try:
        shocks = [float(s) for s in (body.get("shocks") or [-10, -5, -2, -1, 1, 2, 5, 10])]
    except Exception:
        shocks = [-10, -5, -2, -1, 1, 2, 5, 10]
    st = dpaper.get_state()
    positions = st.get("positions") or []
    equity = float(st.get("equity") or 0)
    fallback_value = float(body.get("portfolio_value", 0) or 0) or (equity if equity else 10000.0)
    grid = []
    for s in shocks:
        pnl, triggers = 0.0, []
        for p in positions:
            mark = float(p.get("mark") or p.get("entry") or 0)
            new_px = mark * (1 + s / 100.0)
            notional = float(p.get("notional") or 0)
            if p.get("side") == "long":
                pnl += notional * (s / 100.0)
                if p.get("sl") and new_px <= float(p["sl"]):
                    triggers.append({"id": p["id"], "symbol": p["symbol"], "note": "SL would trigger"})
            else:
                pnl -= notional * (s / 100.0)
                if p.get("sl") and new_px >= float(p["sl"]):
                    triggers.append({"id": p["id"], "symbol": p["symbol"], "note": "SL would trigger"})
        if not positions:
            pnl = fallback_value * (s / 100.0)
        base_eq = equity if positions else fallback_value
        grid.append({
            "shock_pct": s,
            "positions_pnl": round(pnl, 2),
            "equity_after": round(base_eq + pnl, 2),
            "equity_change_pct": round((pnl / base_eq) * 100.0, 2) if base_eq else 0.0,
            "sl_triggers": triggers,
        })
    return sanitize_json({
        "mode": "paper" if positions else "reference",
        "open_positions": len(positions),
        "equity_now": equity,
        "grid": grid,
        "cross_asset_estimate": [
            {"symbol": "ETHUSDT", "beta": 0.85, "note": "estimated beta"},
            {"symbol": "SOLUSDT", "beta": 0.70, "note": "estimated beta"},
        ],
        "disclaimer": "Simulated — not financial advice.",
        "time": datetime.now(timezone.utc).isoformat(),
    })


@app.get("/api/intel/oi-series")
def api_oi(symbol: str = "BTCUSDT", period: str = "1h", limit: int = 48):
    return sanitize_json(dderiv.oi_series(_symbol(symbol), period, limit))


@app.get("/api/intel/taker-volume")
def api_taker(symbol: str = "BTCUSDT", period: str = "1h", limit: int = 24):
    return sanitize_json(dderiv.taker_volume(_symbol(symbol), period, limit))


@app.get("/api/intel/coinbase-premium")
def api_cb_premium():
    return sanitize_json(dderiv.coinbase_premium())


# ─── Consolidated Overview Endpoint & Non-Blocking Caches ────────────────────

_deriv_cache: dict[str, tuple[float, dict[str, Optional[float]]]] = {}
_deriv_refreshing: set[str] = set()
_symbol_fast_cache: dict[str, tuple[float, dict]] = {}
_overview_lock = threading.Lock()
_overview_refreshing = False
_last_market_msg: Optional[dict] = None
_last_market_json: Optional[str] = None


def _refresh_deriv_bg(sym: str):
    oi_delta = None
    taker_ratio = None
    try:
        oi_fut = _io_pool.submit(dderiv.oi_series, sym, "1h", 24)
        tr_fut = _io_pool.submit(dderiv.taker_volume, sym, "1h", 12)
        futures_wait([oi_fut, tr_fut], timeout=5.0)
        if oi_fut.done() and not oi_fut.exception():
            res = oi_fut.result()
            oi_delta = res.get("oi_change_pct") if isinstance(res, dict) else None
        if tr_fut.done() and not tr_fut.exception():
            res = tr_fut.result()
            taker_ratio = res.get("avg_ratio") if isinstance(res, dict) else None
    except Exception:
        pass
    finally:
        with _overview_lock:
            if oi_delta is not None or taker_ratio is not None or sym not in _deriv_cache:
                _deriv_cache[sym] = (time.time(), {"oi_delta_24h_pct": oi_delta, "taker_ratio": taker_ratio})
            _deriv_refreshing.discard(sym)


def _get_cached_derivatives(sym: str, max_age: float = 60.0) -> dict[str, Optional[float]]:
    now = time.time()
    with _overview_lock:
        hit = _deriv_cache.get(sym)
        needs_refresh = (hit is None) or (now - hit[0] >= max_age)
        if needs_refresh and sym not in _deriv_refreshing:
            _deriv_refreshing.add(sym)
            _io_pool.submit(_refresh_deriv_bg, sym)
        return dict(hit[1]) if hit else {"oi_delta_24h_pct": None, "taker_ratio": None}


def _safe_fut_result(fut, default=None):
    try:
        if fut.done() and not fut.exception():
            return fut.result()
    except Exception:
        pass
    return default


def _build_symbol_metrics(sym: str, include_derivatives: bool = False, budget_sec: float = 3.5) -> dict:
    now = time.time()
    hit = _symbol_fast_cache.get(sym)
    if hit and now - hit[0] < 1.8 and not include_derivatives:
        return hit[1]

    f_1h = _symbol_pool.submit(_get_klines_1h_cached, sym)
    f_1m = _symbol_pool.submit(aggregator.get_klines, sym, None, "1m", 60)
    f_trades = _symbol_pool.submit(aggregator.get_recent_trades, sym, None, 100)
    f_ob = _symbol_pool.submit(aggregator.get_orderbook, sym, None, 5)
    f_ticker = _symbol_pool.submit(aggregator.get_ticker, sym)
    f_funding = _symbol_pool.submit(aggregator.get_funding_rate, sym)
    futures_wait([f_1h, f_1m, f_trades, f_ob, f_ticker, f_funding], timeout=budget_sec)

    klines_1h = _safe_fut_result(f_1h) or _kline_1h_cache.get(sym, (0.0, []))[1] or []
    klines_1m = _safe_fut_result(f_1m) or []
    trades = _safe_fut_result(f_trades) or []
    ob = _safe_fut_result(f_ob) or {}
    ticker = _safe_fut_result(f_ticker) or {}
    funding = _safe_fut_result(f_funding) or {}

    metrics = build_all(sym, klines=klines_1m, trades=trades, ob_snapshots=[ob] if ob else None, mode=aggregator.get_mode())

    last_1m = float(klines_1m[-1]["close"]) if klines_1m else None
    last_1h = float(klines_1h[-1]["close"]) if klines_1h else None
    prev_px = hit[1].get("price") if hit else None
    price = (
        last_1m if last_1m is not None else
        (float(ticker["last"]) if ticker and ticker.get("last") else
         (last_1h if last_1h is not None else (prev_px or _FALLBACK_BASES.get(sym, 100.0))))
    )
    source = str((klines_1m[-1].get("exchange") if klines_1m else None) or (ticker.get("exchange") if ticker else None) or aggregator.get_last_source())

    # True 24h change from ticker percentage or 1h x 24 bars
    change_24h = None
    if ticker and ticker.get("percentage") is not None:
        change_24h = round(float(ticker["percentage"]), 2)
    elif len(klines_1h) >= 24 and klines_1h[-24].get("close"):
        change_24h = round((klines_1h[-1]["close"] / klines_1h[-24]["close"] - 1.0) * 100.0, 2)
    elif len(klines_1h) >= 2 and klines_1h[0].get("close"):
        change_24h = round((klines_1h[-1]["close"] / klines_1h[0]["close"] - 1.0) * 100.0, 2)
    elif hit:
        change_24h = hit[1].get("change_24h_pct")

    recent_24h = klines_1h[-24:] if len(klines_1h) >= 2 else klines_1m
    sparkline_24h = [_round_px(float(k["close"])) for k in recent_24h if k.get("close")]
    high_24h = max((float(k["high"]) for k in recent_24h if k.get("high")), default=None)
    low_24h = min((float(k["low"]) for k in recent_24h if k.get("low")), default=None)
    vol_24h_usd = (
        float(ticker["quote_volume"])
        if ticker and ticker.get("quote_volume")
        else sum(float(k.get("volume") or 0) * float(k.get("close") or 0) for k in recent_24h)
    )

    closes_for_rsi = [float(k["close"]) for k in (klines_1h if len(klines_1h) >= 20 else klines_1m) if k.get("close")]
    rsi_14 = _compute_rsi(closes_for_rsi, 14)
    rv_24h, vol_regime = _compute_realized_vol_24h(klines_1h)

    cvd_series = (metrics.get("cvd") or {}).get("series") or []
    vwap_line = metrics.get("vwap_line") or []
    vp_vwap = (metrics.get("volume_profile") or {}).get("vwap")
    vwap_val = vp_vwap if vp_vwap is not None else (vwap_line[-1]["vwap"] if vwap_line else None)
    best_bid = ob["bids"][0] if ob and ob.get("bids") else [0, 0]
    best_ask = ob["asks"][0] if ob and ob.get("asks") else [0, 0]

    funding_pct = None
    if funding and funding.get("rate") is not None:
        funding_pct = round(float(funding["rate"]) * 100.0, 4)

    # Always read cached derivatives non-blockingly; optionally wait up to 2.5s if explicitly requested & cold
    deriv = _get_cached_derivatives(sym)
    oi_delta_24h_pct = deriv.get("oi_delta_24h_pct")
    taker_ratio = deriv.get("taker_ratio")
    if include_derivatives and (oi_delta_24h_pct is None or taker_ratio is None):
        foi = _symbol_pool.submit(dderiv.oi_series, sym, "1h", 24)
        ftr = _symbol_pool.submit(dderiv.taker_volume, sym, "1h", 12)
        futures_wait([foi, ftr], timeout=2.5)
        r_oi = _safe_fut_result(foi)
        r_tr = _safe_fut_result(ftr)
        if isinstance(r_oi, dict) and r_oi.get("oi_change_pct") is not None:
            oi_delta_24h_pct = r_oi.get("oi_change_pct")
        if isinstance(r_tr, dict) and r_tr.get("avg_ratio") is not None:
            taker_ratio = r_tr.get("avg_ratio")
        with _overview_lock:
            _deriv_cache[sym] = (time.time(), {"oi_delta_24h_pct": oi_delta_24h_pct, "taker_ratio": taker_ratio})

    row = sanitize_json({
        "symbol": sym,
        "price": _round_px(price),
        "change_24h_pct": change_24h,
        "high_24h": _round_px(high_24h),
        "low_24h": _round_px(low_24h),
        "volume_24h_usd": round(vol_24h_usd, 0) if vol_24h_usd else None,
        "sparkline_24h": sparkline_24h[-24:],
        "funding": funding_pct,
        "funding_pct": funding_pct,
        "oi_delta_24h_pct": oi_delta_24h_pct,
        "taker_ratio": taker_ratio,
        "cvd": round(float(cvd_series[-1]["cvd"]), 4) if cvd_series else 0.0,
        "vwap": _round_px(float(vwap_val)) if vwap_val is not None else None,
        "best_bid": best_bid,
        "best_ask": best_ask,
        "spread_bps": _compute_spread_bps(ob),
        "realized_vol_24h_pct": rv_24h,
        "vol_regime": vol_regime,
        "rsi_14": rsi_14,
        "delta_profile": (metrics.get("cvd") or {}).get("delta_profile", [])[-3:],
        "mode": metrics.get("mode", aggregator.get_mode()),
        "source": source,
        "ts": int(time.time() * 1000),
    })
    _symbol_fast_cache[sym] = (time.time(), row)
    return row


def _compute_overview_payload(timeout_sec: float = 5.5) -> dict:
    f_syms = {sym: _io_pool.submit(_build_symbol_metrics, sym, False, 3.5) for sym in SYMBOLS}
    f_news = _io_pool.submit(get_news)
    f_onchain = _io_pool.submit(get_onchain)
    f_macro = _io_pool.submit(get_macro)
    f_cb = _io_pool.submit(dderiv.coinbase_premium)

    all_futs = list(f_syms.values()) + [f_news, f_onchain, f_macro, f_cb]
    futures_wait(all_futs, timeout=timeout_sec)

    symbols_out = []
    stale_symbols = []
    for sym in SYMBOLS:
        row = _safe_fut_result(f_syms[sym])
        if row is None:
            hit = _symbol_fast_cache.get(sym)
            if hit:
                row = hit[1]
            else:
                px = _FALLBACK_BASES.get(sym, 100.0)
                row = {
                    "symbol": sym, "price": px, "change_24h_pct": None,
                    "high_24h": None, "low_24h": None, "volume_24h_usd": None,
                    "sparkline_24h": [], "funding": None, "funding_pct": None,
                    "oi_delta_24h_pct": None, "taker_ratio": None, "cvd": 0.0,
                    "vwap": None, "best_bid": [0, 0], "best_ask": [0, 0],
                    "spread_bps": None, "realized_vol_24h_pct": None,
                    "vol_regime": "NORMAL", "rsi_14": None, "delta_profile": [],
                    "mode": aggregator.get_mode(), "source": "simulated",
                    "ts": int(time.time() * 1000),
                }
            stale_symbols.append(sym)
        elif row.get("source") == "simulated":
            stale_symbols.append(sym)
        symbols_out.append(row)

    prev_glob = ((_overview_cache[1] or {}).get("global") or {}) if _overview_cache[1] else {}

    fng = prev_glob.get("fear_greed") or {"value": None, "label": "Neutral", "live": False}
    news_data = _safe_fut_result(f_news)
    if isinstance(news_data, dict):
        raw_fng = news_data.get("fear_greed") or {}
        if raw_fng.get("value") is not None:
            fng = {
                "value": raw_fng.get("value"),
                "label": raw_fng.get("label") or "Neutral",
                "live": bool(raw_fng.get("live", news_data.get("live", False))),
            }

    btc_dom = prev_glob.get("btc_dominance")
    total_mcap = prev_glob.get("total_mcap_usd")
    mcap_chg = prev_glob.get("mcap_change_24h")
    oc = _safe_fut_result(f_onchain)
    if isinstance(oc, dict):
        glob = oc.get("global") or {}
        if glob.get("btc_dominance") is not None:
            btc_dom = glob.get("btc_dominance")
        if glob.get("total_mcap_usd") is not None:
            total_mcap = glob.get("total_mcap_usd")
        if glob.get("mcap_change_24h") is not None:
            mcap_chg = glob.get("mcap_change_24h")

    macro_risk = prev_glob.get("macro_risk")
    m = _safe_fut_result(f_macro)
    if isinstance(m, dict) and m.get("macro_risk") is not None:
        macro_risk = m.get("macro_risk")

    cb_prem = prev_glob.get("coinbase_premium_pct")
    cb = _safe_fut_result(f_cb)
    if isinstance(cb, dict) and cb.get("premium_pct") is not None:
        cb_prem = cb.get("premium_pct")

    any_live = any(s.get("source") not in (None, "simulated", "error") for s in symbols_out)
    effective_mode = "live" if (any_live or aggregator.get_mode() == "live") else "simulated"

    return sanitize_json({
        "ts": int(time.time() * 1000),
        "mode": effective_mode,
        "stale_symbols": stale_symbols,
        "symbols": symbols_out,
        "global": {
            "fear_greed": fng,
            "btc_dominance": btc_dom,
            "total_mcap_usd": total_mcap,
            "mcap_change_24h": mcap_chg,
            "macro_risk": macro_risk,
            "coinbase_premium_pct": cb_prem,
        },
    })


def _refresh_overview_bg():
    global _overview_cache, _overview_refreshing
    try:
        payload = _compute_overview_payload(timeout_sec=5.5)
        with _overview_lock:
            _overview_cache = (time.time(), payload)
    except Exception:
        pass
    finally:
        with _overview_lock:
            _overview_refreshing = False


def _build_overview_summary() -> dict:
    global _overview_cache, _overview_refreshing
    now = time.time()
    with _overview_lock:
        ts, cached_payload = _overview_cache
        if cached_payload is not None and now - ts < 15.0:
            return cached_payload
        if cached_payload is not None:
            if not _overview_refreshing:
                _overview_refreshing = True
                _io_pool.submit(_refresh_overview_bg)
            return cached_payload

    payload = _compute_overview_payload(timeout_sec=5.5)
    with _overview_lock:
        _overview_cache = (time.time(), payload)
    return payload


@app.get("/api/overview/summary")
async def api_overview_summary():
    """Single-call consolidated overview snapshot (parallelized, 15s SWR cache, <=6s cold)."""
    return await asyncio.to_thread(_build_overview_summary)


# ─── Market Snapshot + Copilot Analyze ───────────────────────────────────────

def _market_snapshot() -> dict:
    """Compact per-symbol technical context for the LLM (real 24h & RSI)."""
    snap = {}
    for sym in SYMBOLS:
        try:
            klines = _get_klines_1h_cached(sym)
            ticker = aggregator.get_ticker(sym)
            funding = aggregator.get_funding_rate(sym)
            closes = [float(k["close"]) for k in klines if k.get("close")]
            recent_24 = klines[-24:] if len(klines) >= 2 else klines
            ema9 = sum(closes[-9:]) / min(9, len(closes)) if closes else 0
            ema21 = sum(closes[-21:]) / min(21, len(closes)) if closes else 0
            hi = max((float(k["high"]) for k in recent_24), default=0)
            lo = min((float(k["low"]) for k in recent_24), default=0)
            price = float(ticker["last"]) if ticker and ticker.get("last") else (closes[-1] if closes else _FALLBACK_BASES.get(sym, 0))
            if ticker and ticker.get("percentage") is not None:
                chg_24h = round(float(ticker["percentage"]), 2)
            elif len(recent_24) >= 2 and recent_24[0].get("close"):
                chg_24h = round((recent_24[-1]["close"] / recent_24[0]["close"] - 1.0) * 100.0, 2)
            else:
                chg_24h = 0.0
            snap[sym] = {
                "price": _round_px(price),
                "trend": "up" if ema9 > ema21 else ("down" if ema9 < ema21 else "flat"),
                "change_24h_pct": chg_24h,
                "range_24h": [_round_px(lo), _round_px(hi)],
                "funding": round(float(funding["rate"]) * 100.0, 4) if funding and funding.get("rate") is not None else None,
                "rsi": _compute_rsi(closes, 14),
            }
        except Exception:
            px, _ = _get_live_price_info(sym)
            snap[sym] = {
                "price": _round_px(px), "trend": "flat", "change_24h_pct": 0.0,
                "range_24h": [0, 0], "funding": None, "rsi": None,
            }
    return sanitize_json(snap)


@app.post("/api/copilot/analyze")
async def copilot_analyze_markets():
    snap = await asyncio.to_thread(_market_snapshot)
    ctx = json.dumps(snap, indent=1)
    prompt = (
        "Analyze ALL markets using this live technical snapshot and give per-symbol calls (LONG / SHORT / WAIT), "
        "a conviction level, and key levels to watch. Keep each symbol to 3 sentences max, then 1 line on the best trade today.\n\n"
        f"Live snapshot:\n{ctx}"
    )
    reply, err = await asyncio.to_thread(
        _call_llm_sync,
        [
            {
                "role": "system",
                "content": (
                    "You are Crypto Intel's market-wide scanner — a professional crypto analyst. "
                    "Output: per-symbol verdict lines (SYMBOL: LONG/SHORT/WAIT — conviction 0-100 — reasoning — key levels), "
                    "then a 'BEST TRADE TODAY:' line. Be specific with numbers. End with: Not financial advice. DYOR."
                ),
            },
            {"role": "user", "content": prompt},
        ],
        0.4,
        1000,
        45.0,
    )
    return sanitize_json({
        "reply": reply or err,
        "snapshot": snap,
        "mode": aggregator.get_mode(),
        "time": datetime.now(timezone.utc).isoformat(),
    })


# ─── WebSockets ──────────────────────────────────────────────────────────────

connected: set[WebSocket] = set()
market_clients: set[WebSocket] = set()


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket.accept()
    connected.add(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            msg = json.loads(data)
            if msg.get("type") == "ping":
                await websocket.send_text(json.dumps({"type": "pong", "ts": int(time.time() * 1000)}))
    except Exception:
        pass
    finally:
        connected.discard(websocket)


def _build_fast_market_json() -> Optional[str]:
    global _last_market_msg, _last_market_json
    futs = {sym: _io_pool.submit(_symbol_payload, sym) for sym in SYMBOLS}
    futures_wait(list(futs.values()), timeout=3.5)
    payloads = []
    for sym in SYMBOLS:
        res = _safe_fut_result(futs[sym])
        if res is None:
            hit = _symbol_fast_cache.get(sym)
            res = hit[1] if hit else None
        if res:
            payloads.append(res)
    if not payloads:
        return _last_market_json
    msg = sanitize_json({
        "type": "market",
        "ts": int(time.time() * 1000),
        "mode": aggregator.get_mode(),
        "data": payloads,
        "time": datetime.now(timezone.utc).isoformat(),
    })
    serialized = json.dumps(msg, default=str)
    _last_market_msg = msg
    _last_market_json = serialized
    return serialized


@app.websocket("/ws/market")
async def ws_market(websocket: WebSocket):
    await websocket.accept()
    market_clients.add(websocket)
    try:
        # Push initial snapshot immediately (cached if warm, fast parallel otherwise)
        initial = _last_market_json or await asyncio.to_thread(_build_fast_market_json)
        if initial:
            await websocket.send_text(initial)
        while True:
            data = await websocket.receive_text()
            msg = json.loads(data)
            if msg.get("type") == "subscribe":
                await websocket.send_text(json.dumps({
                    "type": "subscribed",
                    "symbols": SYMBOLS,
                    "mode": aggregator.get_mode(),
                    "ts": int(time.time() * 1000),
                }))
                snap = _last_market_json or await asyncio.to_thread(_build_fast_market_json)
                if snap:
                    await websocket.send_text(snap)
    except Exception:
        pass
    finally:
        market_clients.discard(websocket)


_verdict_cache: dict[str, dict] = {}
_verdict_ts: dict[str, float] = {}


def get_verdict_cached(sym: str, ttl: float = 20.0) -> dict:
    """Real verdict with TTL cache — heavy strategy runs every 20s, not 3s."""
    now = time.time()
    if sym in _verdict_cache and now - _verdict_ts.get(sym, 0) < ttl:
        return _verdict_cache[sym]
    v = gen_verdict(sym)
    v["symbol"] = sym
    _verdict_cache[sym] = v
    _verdict_ts[sym] = now
    return v


async def broadcast():
    global connected
    while True:
        await asyncio.sleep(3)
        if not connected:
            continue
        for sym in SYMBOLS:
            v = await asyncio.to_thread(get_verdict_cached, sym)
            payload = json.dumps(sanitize_json({"type": "verdict", "symbol": sym, "data": v, "ts": int(time.time() * 1000)}), default=str)
            dead = set()
            for ws_client in list(connected):
                try:
                    await ws_client.send_text(payload)
                except Exception:
                    dead.add(ws_client)
            connected -= dead


_background_tasks: list[asyncio.Task] = []


@app.on_event("startup")
async def start_broadcaster():
    _background_tasks.append(asyncio.create_task(broadcast()))
    _background_tasks.append(asyncio.create_task(market_broadcast()))
    try:
        liq.start()
    except Exception:
        pass


@app.on_event("shutdown")
async def stop_broadcaster():
    for task in _background_tasks:
        task.cancel()
    _background_tasks.clear()
    for pool in (_io_pool, _symbol_pool, _lanes_pool):
        try:
            pool.shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass
    try:
        aggregator.stop_live_streams()
    except Exception:
        pass


async def market_broadcast():
    """Live market stream — fast non-blocking parallel price/24h/sparkline/CVD/VWAP/spread every 2s."""
    global market_clients
    while True:
        try:
            await asyncio.sleep(2)
            if not market_clients:
                continue
            payload = await asyncio.to_thread(_build_fast_market_json)
            if not payload:
                continue
            dead = set()
            for c in list(market_clients):
                try:
                    await c.send_text(payload)
                except Exception:
                    dead.add(c)
            market_clients -= dead
        except asyncio.CancelledError:
            raise
        except Exception:
            pass


def _symbol_payload(sym: str) -> Optional[dict]:
    """Fast per-symbol payload builder (never blocks on slow derivative HTTP)."""
    try:
        return _build_symbol_metrics(sym, include_derivatives=False, budget_sec=3.0)
    except Exception:
        return None


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    print(f"[Crypto Intel v4] Server on http://localhost:{port}")
    print(f"[Crypto Intel v4] Dashboard: http://localhost:3000")
    print(f"[Crypto Intel v4] API Docs:  http://localhost:{port}/docs")
    uvicorn.run(app, host="0.0.0.0", port=port)
