"""CVD Divergence — tape-based signal: price vs cumulative volume delta divergence."""

from app.strategies.engine import BaseStrategy, StrategyResult, register_strategy, calculate_atr
from app.metrics.cvd import compute_cvd, cvd_divergence_signal


def _candle_cvd_proxy(ohlcv: list) -> list:
    """Compute volume-weighted candle-body delta proxy when live trade tape is absent."""
    cvd = 0.0
    out = []
    for k in ohlcv:
        h = float(k.get("high", 0) or 0)
        l = float(k.get("low", 0) or 0)
        o = float(k.get("open", 0) or 0)
        c = float(k.get("close", 0) or 0)
        v = float(k.get("volume", 0) or 0)
        rng = h - l
        if rng > 0 and v > 0:
            # Close-location / body-weighted buying vs selling share in [-1, 1]
            delta_ratio = (c - o) / rng
            cvd += delta_ratio * v
        out.append({"time": k.get("time"), "price": c, "cvd": round(cvd, 6)})
    return out


@register_strategy
class CVDDivergenceStrategy(BaseStrategy):
    @property
    def key(self): return "cvd_divergence"

    @property
    def name(self): return "CVD Divergence"

    @property
    def description(self):
        return "Spot smart money — divergence between price and cumulative volume delta"

    @property
    def default_params(self):
        return {"lookback": 30, "atr_multiplier_sl": 1.5, "atr_multiplier_tp": 2.5}

    def analyze(self, symbol, ohlcv, params=None, trades=None, **kwargs):
        params = {**self.default_params, **(params or {})}
        if not ohlcv:
            return StrategyResult(bias="NEUTRAL", reasoning="Insufficient OHLCV data for CVD divergence")
        last = ohlcv[-1]
        price = float(last["close"])
        atr = calculate_atr(
            [k["high"] for k in ohlcv],
            [k["low"] for k in ohlcv],
            [k["close"] for k in ohlcv],
            14,
        )
        using_proxy = not trades
        cvd_series = _candle_cvd_proxy(ohlcv) if using_proxy else compute_cvd(trades)
        lookback = min(int(params["lookback"]), len(ohlcv), len(cvd_series))
        if lookback < 2:
            return StrategyResult(bias="NEUTRAL", reasoning="Not enough data for CVD divergence")
        sig = cvd_divergence_signal(ohlcv, cvd_series, lookback=lookback)
        source_note = " (candle delta proxy)" if using_proxy else " (live tape)"
        sl_mult, tp_mult = params["atr_multiplier_sl"], params["atr_multiplier_tp"]

        if sig["divergence"] == "bullish":
            tier = "HIGH" if (sig["strength"] > 0.4 and not using_proxy) else "MOD"
            return StrategyResult(
                bias="BULL",
                tier=tier,
                entry_price=price,
                stop_loss=round(price - atr * sl_mult, 2),
                tp1=round(price + atr * tp_mult, 2),
                tp2=round(price + atr * tp_mult * 1.8, 2),
                reasoning=f"{sig['message']}{source_note}",
                signals=[f"CVD bull divergence{source_note}", f"Strength: {sig['strength']:.2f}"],
            )
        if sig["divergence"] == "bearish":
            tier = "HIGH" if (sig["strength"] > 0.4 and not using_proxy) else "MOD"
            return StrategyResult(
                bias="BEAR",
                tier=tier,
                entry_price=price,
                stop_loss=round(price + atr * sl_mult, 2),
                tp1=round(price - atr * tp_mult, 2),
                tp2=round(price - atr * tp_mult * 1.8, 2),
                reasoning=f"{sig['message']}{source_note}",
                signals=[f"CVD bear divergence{source_note}", f"Strength: {sig['strength']:.2f}"],
            )
        return StrategyResult(bias="NEUTRAL", reasoning=f"{sig['message']}{source_note}")
