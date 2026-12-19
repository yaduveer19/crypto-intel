"""4-lane Analyze — TECH / FLOW / NEWS / MACRO read separately -> one verdict.

Every lane uses REAL data:
- TECH  -> RSI / EMA structure / momentum on live klines
- FLOW  -> Binance futures funding, OI change, taker buy/sell ratio (/futures/data/*, cached)
- NEWS  -> Fear&Greed + headline keyword sentiment + high-impact event proximity
- MACRO -> DXY / SPX / Gold 1-day changes + date-aligned BTC correlations + risk regime

Reconciliation: lanes vote (+1/-1/0). |bulls - bears| >= 2 -> LONG/SHORT, else WAIT.
Levels: ATR-based entry / stop / TP1 / TP2 with explicit rr_ratio & conviction.
"""
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import List, Optional

from app.intel.fetcher import cached, get_json
from app.intel.macro import get_macro
from app.intel.news import get_news

BULL_WORDS = ("rally", "rallies", "surge", "surges", "soar", "gains", "approval", "approved",
              "inflow", "inflows", "adoption", "record high", "breakout", "bull", "pump",
              "partnership", "etf", "upgrade", "buyback", "milestone", "recovery")
BEAR_WORDS = ("hack", "exploit", "ban", "lawsuit", "sec ", "crash", "plunge", "drop",
              "outflow", "outflows", "liquidat", "bankrupt", "fraud", "selloff", "bear",
              "fine", "halt", "pause", "breach", "stolen", "fear")

TF_MINUTES = {"1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120,
              "4h": 240, "6h": 360, "12h": 720, "1d": 1440}


def _finite(val: Optional[float], default: Optional[float] = None) -> Optional[float]:
    if val is None:
        return default
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def _ema_series(vals: List[float], period: int) -> List[float]:
    """Compute true exponential moving average across the entire series."""
    clean = [float(v) for v in vals if _finite(v) is not None]
    if len(clean) < period or period <= 0:
        return []
    k = 2.0 / (period + 1.0)
    e = sum(clean[:period]) / period
    out = [e]
    for v in clean[period:]:
        e = v * k + e * (1.0 - k)
        out.append(e)
    return out


def _ema(vals: List[float], period: int) -> Optional[float]:
    """Latest true EMA value computed over the full provided series."""
    series = _ema_series(vals, period)
    return _finite(series[-1]) if series else None


def _rsi(closes: List[float], period: int = 14) -> Optional[float]:
    clean = [float(v) for v in closes if _finite(v) is not None]
    if len(clean) < period + 1 or period <= 0:
        return None
    gains, losses = [], []
    for i in range(1, len(clean)):
        d = clean[i] - clean[i - 1]
        gains.append(max(d, 0.0))
        losses.append(max(-d, 0.0))
    ag = sum(gains[:period]) / period
    al = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        ag = (ag * (period - 1) + gains[i]) / period
        al = (al * (period - 1) + losses[i]) / period
    if al <= 1e-12:
        return 100.0 if ag > 0 else 50.0
    return round(100.0 - 100.0 / (1.0 + ag / al), 2)


def _atr(klines: list, period: int = 14) -> Optional[float]:
    if len(klines) < period + 1 or period <= 0:
        return None
    trs = []
    for i in range(1, len(klines)):
        h = _finite(klines[i].get("high"))
        l = _finite(klines[i].get("low"))
        pc = _finite(klines[i - 1].get("close"))
        if h is None or l is None or pc is None:
            continue
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    if len(trs) < period:
        return None
    # Wilder smoothing across full true range series
    atr = sum(trs[:period]) / period
    for tr in trs[period:]:
        atr = (atr * (period - 1) + tr) / period
    return _finite(atr)


def _tech_lane(klines: list, price: float) -> dict:
    closes = [float(k["close"]) for k in klines if _finite(k.get("close")) is not None]
    score = 0.0
    signals = []
    rsi = _rsi(closes)
    if rsi is not None:
        if rsi >= 58:
            score += 0.35
            signals.append(f"RSI {rsi} — momentum with buyers")
        elif rsi <= 42:
            score -= 0.35
            signals.append(f"RSI {rsi} — momentum with sellers")
        else:
            signals.append(f"RSI {rsi} — neutral zone")

    # Pass the FULL closes series so EMA is genuinely exponentially weighted (not SMA!).
    e9 = _ema(closes, 9)
    e21 = _ema(closes, 21)
    e50 = _ema(closes, 50)
    if e9 is not None and e21 is not None:
        if e9 > e21:
            score += 0.3
            signals.append("EMA9 above EMA21 — short-term uptrend")
        elif e9 < e21:
            score -= 0.3
            signals.append("EMA9 below EMA21 — short-term downtrend")
    if e50 is not None:
        if price > e50:
            score += 0.2
            signals.append("Price holding above EMA50")
        else:
            score -= 0.2
            signals.append("Price below EMA50 — under pressure")
    if len(closes) >= 24 and closes[-24] > 0:
        chg = (closes[-1] / closes[-24] - 1.0) * 100.0
        hi20 = max(float(k["high"]) for k in klines[-20:] if _finite(k.get("high")) is not None)
        lo20 = min(float(k["low"]) for k in klines[-20:] if _finite(k.get("low")) is not None)
        signals.append(f"24-bar change {chg:+.2f}%")
        if price >= hi20 * 0.999:
            score += 0.2
            signals.append("Pushing 20-bar highs — breakout watch")
        elif price <= lo20 * 1.001:
            score -= 0.2
            signals.append("At 20-bar lows — breakdown watch")

    norm_score = round(max(-1.0, min(1.0, _finite(score, 0.0))), 2)
    state = "Bullish" if norm_score >= 0.3 else ("Bearish" if norm_score <= -0.3 else "Neutral")
    decimals = 6 if price < 10 else 2
    return {
        "key": "tech", "letter": "T", "label": "Technical", "state": state,
        "bias": 1 if norm_score >= 0.3 else (-1 if norm_score <= -0.3 else 0),
        "score": norm_score, "signals": signals[:5],
        "data": {
            "rsi": rsi,
            "ema9": round(e9, decimals) if e9 is not None else None,
            "ema21": round(e21, decimals) if e21 is not None else None,
            "ema50": round(e50, decimals) if e50 is not None else None,
        },
    }


def _flow_facts(symbol: str) -> dict:
    def build():
        facts = {"funding": None, "oi_chg_pct": None, "taker_ratio": None}

        def _get_funding():
            try:
                from app.exchange.aggregator import aggregator
                f = aggregator.get_funding_rate(symbol)
                if f and f.get("rate") is not None:
                    rf = _finite(f["rate"])
                    if rf is not None:
                        return round(rf * 100.0, 5)
            except Exception:
                pass
            return None

        def _get_oi():
            d = get_json(
                "https://fapi.binance.com/futures/data/openInterestHist",
                params={"symbol": symbol, "period": "1h", "limit": 24},
                timeout=4.0,
            )
            try:
                if isinstance(d, list) and len(d) >= 2:
                    first = _finite(d[0].get("sumOpenInterest"))
                    last = _finite(d[-1].get("sumOpenInterest"))
                    if first and first > 0 and last is not None:
                        return round((last / first - 1.0) * 100.0, 3)
            except Exception:
                pass
            return None

        def _get_taker():
            t = get_json(
                "https://fapi.binance.com/futures/data/takerlongshortRatio",
                params={"symbol": symbol, "period": "1h", "limit": 24},
                timeout=4.0,
            )
            try:
                if isinstance(t, list) and t:
                    ratios = [_finite(x.get("buySellRatio")) for x in t]
                    ratios = [r for r in ratios if r is not None]
                    if ratios:
                        return round(sum(ratios) / len(ratios), 4)
            except Exception:
                pass
            return None

        ex = ThreadPoolExecutor(max_workers=3)
        try:
            futs = {
                ex.submit(_get_funding): "funding",
                ex.submit(_get_oi): "oi_chg_pct",
                ex.submit(_get_taker): "taker_ratio",
            }
            try:
                for fut in as_completed(futs, timeout=4.5):
                    key = futs[fut]
                    try:
                        facts[key] = fut.result()
                    except Exception:
                        pass
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
        return facts

    return cached(
        f"flow_{symbol}",
        90,
        build,
        default={"funding": None, "oi_chg_pct": None, "taker_ratio": None},
    )


def _flow_lane(symbol: str) -> dict:
    f = _flow_facts(symbol)
    score, signals = 0.0, []
    if f.get("taker_ratio") is not None:
        r = f["taker_ratio"]
        if r >= 1.05:
            score += 0.45
            signals.append(f"Taker buy/sell {r:.3f} — aggressive buyers")
        elif r <= 0.95:
            score -= 0.45
            signals.append(f"Taker buy/sell {r:.3f} — aggressive sellers")
        else:
            signals.append(f"Taker buy/sell {r:.3f} — balanced flow")
    if f.get("funding") is not None:
        fr = f["funding"]
        if fr >= 0.05:
            score -= 0.2
            signals.append(f"Funding {fr:+.4f}% — crowded longs (caution)")
        elif fr <= -0.03:
            score += 0.2
            signals.append(f"Funding {fr:+.4f}% — shorts paying, squeeze fuel")
        else:
            signals.append(f"Funding {fr:+.4f}% — neutral carry")
    if f.get("oi_chg_pct") is not None:
        oi = f["oi_chg_pct"]
        if oi >= 2:
            score += 0.3
            signals.append(f"OI {oi:+.2f}% in 24h — new money entering")
        elif oi <= -2:
            score -= 0.3
            signals.append(f"OI {oi:+.2f}% in 24h — positions unwinding")
        else:
            signals.append(f"OI {oi:+.2f}% in 24h — flat positioning")
    if not signals:
        signals.append("Flow data unavailable — lane skipped")
    norm_score = round(max(-1.0, min(1.0, _finite(score, 0.0))), 2)
    state = "Bullish" if norm_score >= 0.3 else ("Bearish" if norm_score <= -0.3 else "Neutral")
    return {
        "key": "flow", "letter": "F", "label": "Flow", "state": state,
        "bias": 1 if norm_score >= 0.3 else (-1 if norm_score <= -0.3 else 0),
        "score": norm_score, "signals": signals[:5], "data": f,
    }


def _news_lane() -> dict:
    n = get_news()
    score, signals = 0.0, []
    fng_obj = n.get("fear_greed") or {}
    fng = _finite(fng_obj.get("value"))
    if fng is not None and fng_obj.get("live", True):
        if fng >= 60:
            score += 0.3
            signals.append(f"Fear & Greed {int(fng)} ({fng_obj.get('label','')}) — risk appetite up")
        elif fng <= 40:
            score -= 0.3
            signals.append(f"Fear & Greed {int(fng)} ({fng_obj.get('label','')}) — risk appetite down")
        else:
            signals.append(f"Fear & Greed {int(fng)} — neutral sentiment")
    elif fng is not None:
        signals.append(f"Fear & Greed unavailable (fallback {int(fng)})")
    bull_hits, bear_hits = 0, 0
    for h in (n.get("headlines") or [])[:14]:
        t = (h.get("title") or "").lower()
        bull_hits += sum(1 for w in BULL_WORDS if w in t)
        bear_hits += sum(1 for w in BEAR_WORDS if w in t)
    if bull_hits or bear_hits:
        diff = bull_hits - bear_hits
        if diff >= 2:
            score += 0.4
            signals.append(f"Headlines lean positive ({bull_hits} bull vs {bear_hits} bear keywords)")
        elif diff <= -2:
            score -= 0.4
            signals.append(f"Headlines lean negative ({bull_hits} bull vs {bear_hits} bear keywords)")
        else:
            signals.append(f"Headlines mixed ({bull_hits} bull vs {bear_hits} bear)")
    upcoming = [e for e in (n.get("calendar") or []) if e.get("high_impact")]
    if upcoming:
        signals.append(f"Event risk: {upcoming[0].get('title','')} ({upcoming[0].get('date','')})")
    norm_score = round(max(-1.0, min(1.0, _finite(score, 0.0))), 2)
    state = "Bullish" if norm_score >= 0.3 else ("Bearish" if norm_score <= -0.3 else "Neutral")
    return {
        "key": "news", "letter": "N", "label": "News", "state": state,
        "bias": 1 if norm_score >= 0.3 else (-1 if norm_score <= -0.3 else 0),
        "score": norm_score, "signals": signals[:5],
        "data": {
            "fear_greed": int(fng) if fng is not None else None,
            "fear_greed_live": bool(fng_obj.get("live", True)),
            "bull_keywords": bull_hits,
            "bear_keywords": bear_hits,
            "high_impact_events": len(upcoming),
        },
    }


def _macro_lane(symbol: str = "BTCUSDT") -> dict:
    m = get_macro(symbol=symbol)
    score, signals = 0.0, []
    rows = m.get("rows") or []
    dxy = next((r for r in rows if "DXY" in (r.get("asset") or "")), None)
    if dxy and dxy.get("change_pct") is not None:
        c = _finite(dxy["change_pct"])
        if c is not None:
            if c <= -0.15:
                score += 0.3
                signals.append(f"DXY {c:+.2f}% — weaker dollar = crypto tailwind")
            elif c >= 0.15:
                score -= 0.3
                signals.append(f"DXY {c:+.2f}% — stronger dollar = headwind")
            else:
                signals.append(f"DXY {c:+.2f}% — steady")
    risk = m.get("macro_risk")
    if risk == "RISK-ON":
        score += 0.3
        signals.append("Macro regime: RISK-ON (7d returns positive)")
    elif risk == "RISK-OFF":
        score -= 0.3
        signals.append("Macro regime: RISK-OFF (7d returns negative)")
    spx = next((r for r in rows if "S&P" in (r.get("asset") or "")), None)
    if spx and spx.get("change_pct") is not None:
        c = _finite(spx["change_pct"])
        if c is not None:
            if c >= 0.3:
                score += 0.2
                signals.append(f"S&P {c:+.2f}% — equities bid")
            elif c <= -0.3:
                score -= 0.2
                signals.append(f"S&P {c:+.2f}% — equities offered")
            else:
                signals.append(f"S&P {c:+.2f}%")
    if not signals:
        signals.append("Macro feed unavailable")
    norm_score = round(max(-1.0, min(1.0, _finite(score, 0.0))), 2)
    state = "Bullish" if norm_score >= 0.3 else ("Bearish" if norm_score <= -0.3 else "Neutral")
    return {
        "key": "macro", "letter": "M", "label": "Macro", "state": state,
        "bias": 1 if norm_score >= 0.3 else (-1 if norm_score <= -0.3 else 0),
        "score": norm_score, "signals": signals[:5],
        "data": {"macro_risk": risk, "live_assets": m.get("live_assets")},
    }


def analyze(symbol: str, timeframe: str = "1h") -> dict:
    """Full 4-lane analysis with one reconciled verdict + ATR levels (60s cache)."""
    sym = symbol.upper()
    return cached(
        f"analyze_{sym}_{timeframe}",
        60,
        lambda: _analyze_uncached(sym, timeframe),
        default={
            "symbol": sym,
            "lanes": [],
            "verdict": {
                "direction": "WAIT",
                "conviction": 0,
                "rr_ratio": 0.0,
                "agreement": "0 of 4 lanes agree",
                "entry": None,
                "stop": None,
                "targets": [None, None],
                "reasoning": "analysis unavailable",
            },
            "error": "analysis unavailable",
        },
    )


def _analyze_uncached(symbol: str, timeframe: str = "1h") -> dict:
    from app.exchange.aggregator import aggregator

    tf = timeframe if timeframe in TF_MINUTES else "1h"

    def _fetch_klines():
        k = aggregator.get_klines(symbol, timeframe=tf, limit=250)
        if not k or len(k) < 30:
            k = aggregator.get_klines(symbol, timeframe=tf, limit=250, exchange=None) or k
        return k

    klines = None
    flow_lane = {
        "key": "flow", "letter": "F", "label": "Flow", "state": "Neutral",
        "bias": 0, "score": 0.0, "signals": ["Flow feed timed out"], "data": {},
    }
    news_lane = {
        "key": "news", "letter": "N", "label": "News", "state": "Neutral",
        "bias": 0, "score": 0.0, "signals": ["News feed timed out"], "data": {},
    }
    macro_lane = {
        "key": "macro", "letter": "M", "label": "Macro", "state": "Neutral",
        "bias": 0, "score": 0.0, "signals": ["Macro feed timed out"], "data": {},
    }

    # Fetch all 4 lanes in parallel with a hard 4.5s cold-cache budget.
    ex = ThreadPoolExecutor(max_workers=4)
    try:
        futs = {
            ex.submit(_fetch_klines): "klines",
            ex.submit(_flow_lane, symbol): "flow",
            ex.submit(_news_lane): "news",
            ex.submit(_macro_lane, symbol): "macro",
        }
        try:
            for fut in as_completed(futs, timeout=4.5):
                key = futs[fut]
                try:
                    res = fut.result()
                except Exception:
                    continue
                if key == "klines":
                    klines = res
                elif key == "flow" and isinstance(res, dict):
                    flow_lane = res
                elif key == "news" and isinstance(res, dict):
                    news_lane = res
                elif key == "macro" and isinstance(res, dict):
                    macro_lane = res
        except TimeoutError:
            pass
    finally:
        ex.shutdown(wait=False, cancel_futures=True)

    default_price = 60000.0 if "BTC" in symbol else (3000.0 if "ETH" in symbol else (150.0 if "SOL" in symbol else 1.0))
    raw_price = _finite(klines[-1].get("close")) if klines else None
    price = raw_price if (raw_price is not None and raw_price > 0) else default_price

    if klines and len(klines) >= 30:
        tech_lane = _tech_lane(klines, price)
    else:
        tech_lane = {
            "key": "tech", "letter": "T", "label": "Technical", "state": "Neutral",
            "bias": 0, "score": 0.0, "signals": ["Not enough candles"], "data": {},
        }
    lanes = [tech_lane, flow_lane, news_lane, macro_lane]

    bulls = sum(1 for l in lanes if l["bias"] == 1)
    bears = sum(1 for l in lanes if l["bias"] == -1)
    if bulls - bears >= 2:
        direction = "LONG"
    elif bears - bulls >= 2:
        direction = "SHORT"
    else:
        direction = "WAIT"

    atr = _atr(klines) if klines else None
    if atr is None or atr <= 0:
        atr = price * 0.015
    d = 1 if direction == "LONG" else (-1 if direction == "SHORT" else 0)
    lean = d or (1 if bulls >= bears else -1)

    decimals = 6 if price < 10 else 2
    entry = round(price, decimals)
    stop = round(max(1e-8, price - 1.5 * atr * lean), decimals)
    tp1 = round(max(1e-8, price + 2.5 * atr * lean), decimals)
    tp2 = round(max(1e-8, price + 4.0 * atr * lean), decimals)

    risk = abs(entry - stop)
    reward_tp1 = abs(tp1 - entry)
    reward_tp2 = abs(tp2 - entry)
    rr_ratio = round(_finite(reward_tp1 / risk, 0.0), 2) if risk > 1e-12 else 0.0
    rr_tp2 = round(_finite(reward_tp2 / risk, 0.0), 2) if risk > 1e-12 else 0.0

    # Conviction blends lane agreement (70%) and average directional score strength (30%).
    avg_abs_score = sum(abs(_finite(l.get("score"), 0.0)) for l in lanes) / max(len(lanes), 1)
    if direction == "WAIT":
        agree = max(bulls, bears)
        conviction = int(round(max(0.0, min(55.0, (agree / 4.0) * 45.0 + avg_abs_score * 20.0))))
        side_word = "long" if lean == 1 else "short"
        reasoning = (
            f"Lanes disagree ({bulls} bullish vs {bears} bearish) — waiting for alignment. "
            f"Conditional {side_word} plan: entry {entry}, stop {stop}, targets {tp1} / {tp2} (R:R {rr_ratio:.2f})."
        )
    else:
        agree = bulls if direction == "LONG" else bears
        conviction = int(round(max(0.0, min(98.0, (agree / 4.0) * 70.0 + avg_abs_score * 30.0))))
        side = "bullish" if direction == "LONG" else "bearish"
        reasoning = (
            f"{agree} of 4 lanes {side} — entry {entry}, stop {stop}, "
            f"targets {tp1} / {tp2} (R:R {rr_ratio:.2f} / {rr_tp2:.2f})."
        )

    return {
        "symbol": symbol,
        "timeframe": tf,
        "price": entry,
        "lanes": lanes,
        "verdict": {
            "direction": direction,
            "conviction": conviction,
            "rr_ratio": rr_ratio,
            "rr_tp2": rr_tp2,
            "agreement": f"{agree} of 4 lanes agree",
            "bulls": bulls,
            "bears": bears,
            "entry": entry,
            "stop": stop,
            "targets": [tp1, tp2],
            "reasoning": reasoning,
        },
        "atr": round(_finite(atr, 0.0), 4),
        "mode": aggregator.get_mode(),
        "updated": int(time.time()),
    }
