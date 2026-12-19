"""Quantitative analytics package: market regime, portfolio risk, and funding arbitrage."""
from app.quant.regime import compute_regime, fetch_and_compute_regime
from app.quant.risk import compute_risk_metrics
from app.quant.arbitrage import fetch_arbitrage_matrix
from app.quant.routes import router

__all__ = [
    "compute_regime",
    "fetch_and_compute_regime",
    "compute_risk_metrics",
    "fetch_arbitrage_matrix",
    "router",
]
