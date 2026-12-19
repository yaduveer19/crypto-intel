from app.strategies.engine import BaseStrategy, StrategyResult, register_strategy, calculate_atr


def _ema_series(values, period):
    """O(N) iterative EMA series."""
    n = len(values)
    if n == 0 or period <= 0:
        return []
    if n < period:
        out = []
        s = 0.0
        for i, v in enumerate(values):
            s += v
            out.append(s / (i + 1))
        return out
    k = 2.0 / (period + 1.0)
    out = [None] * n
    e = sum(values[:period]) / period
    out[period - 1] = e
    for i in range(period, n):
        e = (values[i] - e) * k + e
        out[i] = e
    return out


@register_strategy
class MACDMomentumStrategy(BaseStrategy):
    @property
    def key(self) -> str: return "macd_momentum"
    @property
    def name(self) -> str: return "MACD Momentum"
    @property
    def description(self) -> str: return "MACD line vs signal line crossovers with histogram confirmation"
    @property
    def default_params(self) -> dict: return {"fast": 12, "slow": 26, "signal": 9, "atr_multiplier_sl": 1.8, "atr_multiplier_tp": 3.0}

    def analyze(self, symbol: str, ohlcv: list, params: dict = None) -> StrategyResult:
        p = {**self.default_params, **(params or {})}
        closes = [c["close"] for c in ohlcv]
        highs = [c["high"] for c in ohlcv]
        lows = [c["low"] for c in ohlcv]
        if len(closes) < p["slow"] + p["signal"] + 5:
            return StrategyResult(reasoning="Insufficient data")

        # O(N) vectorized/iterative EMA & MACD calculation
        fast_series = _ema_series(closes, p["fast"])
        slow_series = _ema_series(closes, p["slow"])
        macd_values = [
            f - s
            for f, s in zip(fast_series, slow_series)
            if f is not None and s is not None
        ]
        if len(macd_values) < p["signal"] + 2:
            return StrategyResult(reasoning="Insufficient MACD history")

        signal_series = _ema_series(macd_values, p["signal"])
        if signal_series[-1] is None or signal_series[-2] is None:
            return StrategyResult(reasoning="Insufficient MACD signal history")

        histogram = macd_values[-1] - signal_series[-1]
        prev_hist = macd_values[-2] - signal_series[-2]

        current_price = closes[-1]
        atr = calculate_atr(highs, lows, closes)

        if prev_hist <= 0 and histogram > 0:
            entry = current_price
            sl = entry - atr * p["atr_multiplier_sl"]
            tp1 = entry + atr * p["atr_multiplier_tp"]
            tp2 = entry + atr * p["atr_multiplier_tp"] * 2
            return StrategyResult(bias="BULL", tier="HIGH", entry_price=entry, stop_loss=round(sl, 2), tp1=round(tp1, 2), tp2=round(tp2, 2),
                                  reasoning="MACD Momentum: bullish crossover with rising histogram.", signals=["MACD bull cross", "Histogram turning positive"])
        elif prev_hist >= 0 and histogram < 0:
            entry = current_price
            sl = entry + atr * p["atr_multiplier_sl"]
            tp1 = entry - atr * p["atr_multiplier_tp"]
            tp2 = entry - atr * p["atr_multiplier_tp"] * 2
            return StrategyResult(bias="BEAR", tier="HIGH", entry_price=entry, stop_loss=round(sl, 2), tp1=round(tp1, 2), tp2=round(tp2, 2),
                                  reasoning="MACD Momentum: bearish crossover with falling histogram.", signals=["MACD bear cross", "Histogram turning negative"])

        return StrategyResult(reasoning="MACD Momentum: no crossover signal.", signals=[f"MACD histogram: {histogram:+.4f}"])
