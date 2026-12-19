"""Order Flow Momentum — tape aggression: buy/sell pressure, delta bars, absorption."""

from app.strategies.engine import BaseStrategy, StrategyResult, register_strategy, calculate_atr


@register_strategy
class OrderFlowMomentumStrategy(BaseStrategy):
    @property
    def key(self): return "order_flow_momentum"

    @property
    def name(self): return "Order Flow Momentum"

    @property
    def description(self):
        return "Read the tape — aggression ratio and delta bars for momentum entries"

    @property
    def default_params(self):
        return {"aggression_threshold": 0.55, "atr_multiplier_sl": 1.2, "atr_multiplier_tp": 2.0}

    def _aggression(self, trades, window=None):
        if not trades:
            return 0.5, 0.0, 0
        recent = trades[-window:] if window else trades
        buy = sum(t["amount"] for t in recent if str(t.get("side", "BUY")).upper() == "BUY")
        sell = sum(t["amount"] for t in recent if str(t.get("side", "BUY")).upper() == "SELL")
        total = buy + sell
        if total == 0:
            return 0.5, 0.0, 0
        return buy / total, (buy - sell) / total, len(recent)

    def _candle_aggression(self, ohlcv, window=None):
        """Approximate buy/sell aggression using candle close position within H-L weighted by volume."""
        if not ohlcv:
            return 0.5, 0.0, 0
        recent = ohlcv[-window:] if window else ohlcv
        buy_vol, sell_vol = 0.0, 0.0
        for k in recent:
            h = float(k.get("high", 0) or 0)
            l = float(k.get("low", 0) or 0)
            c = float(k.get("close", 0) or 0)
            v = float(k.get("volume", 0) or 0)
            if v <= 0:
                continue
            rng = h - l
            buy_share = ((c - l) / rng) if rng > 0 else 0.5
            buy_share = max(0.0, min(1.0, buy_share))
            buy_vol += v * buy_share
            sell_vol += v * (1.0 - buy_share)
        total = buy_vol + sell_vol
        if total <= 0:
            return 0.5, 0.0, 0
        return buy_vol / total, (buy_vol - sell_vol) / total, len(recent)

    def analyze(self, symbol, ohlcv, params=None, trades=None, **kwargs):
        params = {**self.default_params, **(params or {})}
        if not ohlcv:
            return StrategyResult(bias="NEUTRAL", reasoning="Insufficient OHLCV data for order flow momentum")
        last = ohlcv[-1]
        price = float(last["close"])
        atr = calculate_atr(
            [k["high"] for k in ohlcv],
            [k["low"] for k in ohlcv],
            [k["close"] for k in ohlcv],
            14,
        )
        thresh = params["aggression_threshold"]
        sl_mult, tp_mult = params["atr_multiplier_sl"], params["atr_multiplier_tp"]

        using_proxy = not trades
        if using_proxy:
            buy_ratio_short, delta_short, n_short = self._candle_aggression(ohlcv, 10)
            buy_ratio_long, _, _ = self._candle_aggression(ohlcv, 50)
            active = n_short >= 5
            source_note = " (candle flow proxy)"
        else:
            buy_ratio_short, delta_short, n_short = self._aggression(trades, 50)
            buy_ratio_long, _, _ = self._aggression(trades, 300)
            active = n_short >= 10
            source_note = " (live tape)"

        if buy_ratio_short > thresh and delta_short > 0 and active:
            tier = "HIGH" if (buy_ratio_long < buy_ratio_short and not using_proxy) else "MOD"
            return StrategyResult(
                bias="BULL",
                tier=tier,
                entry_price=price,
                stop_loss=round(price - atr * sl_mult, 2),
                tp1=round(price + atr * tp_mult, 2),
                tp2=round(price + atr * tp_mult * 1.6, 2),
                reasoning=f"Buy aggression {buy_ratio_short*100:.0f}% (vs {buy_ratio_long*100:.0f}% baseline){source_note} — buyers in control, ride momentum.",
                signals=[f"Buy ratio: {buy_ratio_short*100:.1f}%", f"Delta: {delta_short:+.2f}{source_note}"],
            )
        if buy_ratio_short < 1 - thresh and delta_short < 0 and active:
            tier = "HIGH" if (buy_ratio_long > buy_ratio_short and not using_proxy) else "MOD"
            return StrategyResult(
                bias="BEAR",
                tier=tier,
                entry_price=price,
                stop_loss=round(price + atr * sl_mult, 2),
                tp1=round(price - atr * tp_mult, 2),
                tp2=round(price - atr * tp_mult * 1.6, 2),
                reasoning=f"Buy aggression {buy_ratio_short*100:.0f}% (vs {buy_ratio_long*100:.0f}% baseline){source_note} — sellers in control, ride downside.",
                signals=[f"Buy ratio: {buy_ratio_short*100:.1f}%", f"Delta: {delta_short:+.2f}{source_note}"],
            )
        return StrategyResult(
            bias="NEUTRAL",
            reasoning=f"Aggression {buy_ratio_short*100:.0f}%{source_note} — tape balanced, no edge.",
        )
