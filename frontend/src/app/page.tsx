'use client'
import React from 'react'
import Link from 'next/link'
import {
  Activity,
  ArrowRight,
  ArrowLeftRight,
  Brain,
  FlaskConical,
  Gauge,
  Layers,
  ShieldCheck,
  Terminal,
} from 'lucide-react'

const capabilities = [
  {
    Icon: Brain,
    tag: 'LANE ENGINE',
    title: 'Multi-Lane AI',
    desc: 'Synthesizes Technical, Flow, Narrative, and Macro lanes into a single directional verdict with conviction score and ATR-based risk levels.',
    metrics: ['4 Independent Lanes', 'Signed Score (-1..+1)', 'LLM Synthesis'],
  },
  {
    Icon: Gauge,
    tag: 'QUANT LAB',
    title: 'Regime & Vol Lab',
    desc: 'Classifies market state using Hurst exponent, ADX(14), Bollinger squeeze percentile, and Parkinson, Garman-Klass, and Yang-Zhang realized volatility.',
    metrics: ['Hurst Exponent', '4 RV Estimators', 'Z-Score vs EMA50'],
  },
  {
    Icon: Layers,
    tag: 'MICROSTRUCTURE',
    title: 'Real Orderflow',
    desc: 'Live cumulative volume delta, multi-band L2 imbalance, VPIN toxicity proxy, footprint deduplication, and whale wall detection across venues.',
    metrics: ['L2 Imbalance Bands', 'VPIN Proxy', 'Footprint Clusters'],
  },
  {
    Icon: FlaskConical,
    tag: 'VALIDATION & EXEC',
    title: 'Backtester & Paper Desk',
    desc: 'Plain-English strategy compiler with fee and slippage modeling, Sharpe/Sortino/Calmar/Kelly analytics, VaR(95%/99%), and 3x3 correlation risk.',
    metrics: ['Fee & Slippage bps', 'Buy & Hold Overlay', 'VaR & CVaR'],
  },
  {
    Icon: ArrowLeftRight,
    tag: 'CROSS-VENUE',
    title: 'Arbitrage Carry',
    desc: 'Monitors perpetual funding differentials across Binance, Bybit, OKX, and Hyperliquid to surface real annualized carry spreads.',
    metrics: ['8h Spread (bps)', 'Annualized Carry', 'Live Venue Checks'],
  },
]

const pipeline = [
  { step: '01', title: 'Market Ingestion', desc: 'Public exchange streams, funding rates, open interest, macro & RSS intel.' },
  { step: '02', title: 'Quant Diagnostics', desc: 'Regime classification, volatility estimators, L2 imbalance & correlation matrix.' },
  { step: '03', title: '4-Lane Verdict', desc: 'Independent lane scores weighted into entry, stop-loss, TP1, TP2 & R:R.' },
  { step: '04', title: 'Backtest & Paper', desc: 'Validate with fee/slippage bps or stage directly onto the virtual desk.' },
]

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-dark-900 text-text-primary flex flex-col">
      {/* Top Bar */}
      <nav className="border-b border-white/[0.065] bg-dark-950/75 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-6 py-3.5 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-7 h-7 rounded-md bg-accent-gold/15 border border-accent-gold/35 flex items-center justify-center text-accent-gold">
              <Terminal className="w-3.5 h-3.5" />
            </div>
            <span className="font-display font-semibold text-sm tracking-tight text-text-primary">
              Crypto Intel
            </span>
            <span className="hidden sm:inline label-micro text-text-muted pl-2 border-l border-white/[0.1]">
              Command Terminal
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="text-text-secondary hover:text-text-primary text-xs font-medium transition px-2.5 py-1.5"
            >
              Sign In
            </Link>
            <Link
              href="/dashboard"
              className="flex items-center gap-1.5 bg-accent-gold/18 text-accent-gold border border-accent-gold/35 hover:bg-accent-gold/28 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition"
            >
              <span>Open Terminal</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-6 pt-20 pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-dark-850 border border-accent-gold/30 mb-6">
                <span className="w-1.5 h-1.5 rounded-full bg-accent-green animate-pulse-dot" />
                <span className="label-micro text-accent-gold">Institutional-Grade Crypto Research Desk</span>
              </div>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.08] text-text-primary">
                Signal clarity for<br />
                <span className="text-accent-gold">systematic crypto</span><br />
                execution.
              </h1>

              <p className="text-text-secondary text-sm sm:text-base leading-relaxed mt-6 max-w-xl">
                Unify multi-lane AI verdicts, volatility regime diagnostics, real L2 orderflow,
                fee-adjusted backtesting, and cross-exchange carry in one obsidian command terminal.
              </p>

              <div className="flex flex-wrap items-center gap-3 mt-8">
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-2 bg-accent-gold text-dark-950 font-semibold px-6 py-3 rounded-lg text-sm hover:brightness-110 transition glow-gold"
                >
                  <span>Launch Dashboard</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 bg-dark-850 text-text-primary border border-white/[0.1] hover:border-accent-gold/40 px-6 py-3 rounded-lg text-sm font-medium transition"
                >
                  Create Account
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-6 mt-8 pt-6 border-t border-white/[0.065] text-xs font-mono text-text-muted">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-accent-green" />
                  Zero paid tiers
                </span>
                <span className="flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-accent-gold" />
                  Public market feeds
                </span>
                <span>BTC · ETH · SOL</span>
              </div>
            </div>

            {/* Restrained Terminal Specification Card */}
            <div className="lg:col-span-5">
              <div className="glass rounded-xl p-5 hairline-gold">
                <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/[0.065]">
                  <span className="label-micro text-text-secondary">System Architecture Snapshot</span>
                  <span className="text-[10px] font-mono text-accent-green">MODULAR</span>
                </div>

                <div className="space-y-2.5 font-mono text-xs tabular-nums">
                  {[
                    { k: 'VERDICT ENGINE', v: 'T · F · N · M Lanes', cls: 'text-text-primary' },
                    { k: 'VOL ESTIMATORS', v: 'CC · PK · GK · YZ', cls: 'text-accent-gold' },
                    { k: 'ORDERFLOW', v: 'CVD · L2 · VPIN', cls: 'text-accent-green' },
                    { k: 'BACKTEST COST', v: 'Configurable bps', cls: 'text-text-primary' },
                    { k: 'PORTFOLIO RISK', v: 'VaR · CVaR · 3×3 Corr', cls: 'text-accent-red' },
                    { k: 'CARRY VENUES', v: 'BN · BB · OKX · HL', cls: 'text-accent-gold' },
                  ].map((row) => (
                    <div
                      key={row.k}
                      className="flex items-center justify-between bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2"
                    >
                      <span className="text-[10px] text-text-muted tracking-wider">{row.k}</span>
                      <span className={`text-[11px] font-semibold ${row.cls}`}>{row.v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className="max-w-6xl mx-auto px-6 py-16 border-t border-white/[0.06]">
          <div className="mb-10">
            <div className="label-micro text-accent-gold mb-2">Platform Capabilities</div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-text-primary tracking-tight">
              Five integrated desks. Zero noise.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {capabilities.map(({ Icon, tag, title, desc, metrics }) => (
              <div key={title} className="glass lift rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div className="w-9 h-9 rounded-lg bg-accent-gold/12 border border-accent-gold/25 flex items-center justify-center text-accent-gold">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="label-micro text-text-muted">{tag}</span>
                </div>
                <h3 className="text-base font-semibold text-text-primary mb-2">{title}</h3>
                <p className="text-xs text-text-secondary leading-relaxed flex-1">{desc}</p>
                <div className="flex flex-wrap gap-1.5 mt-4 pt-3 border-t border-white/[0.06]">
                  {metrics.map((m) => (
                    <span
                      key={m}
                      className="text-[10px] font-mono text-text-muted bg-dark-850 border border-white/[0.06] px-2 py-0.5 rounded"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            ))}

            {/* Clean CTA tile completing the 6-slot 3x2 grid */}
            <div className="glass rounded-xl p-5 hairline-gold flex flex-col justify-between bg-gradient-to-br from-accent-gold/[0.06] to-transparent">
              <div>
                <div className="label-micro text-accent-gold mb-2">Direct Access</div>
                <h3 className="text-base font-semibold text-text-primary mb-2">
                  Open source friendly. Self-hostable.
                </h3>
                <p className="text-xs text-text-secondary leading-relaxed">
                  No subscription tiers, no credit card gates, and no fabricated signals. Jump straight into the live terminal.
                </p>
              </div>
              <Link
                href="/dashboard"
                className="mt-6 inline-flex items-center justify-center gap-2 bg-accent-gold/18 text-accent-gold border border-accent-gold/35 hover:bg-accent-gold/28 px-4 py-2.5 rounded-lg text-xs font-semibold transition"
              >
                <span>Enter /dashboard</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>

        {/* Workflow */}
        <section className="max-w-6xl mx-auto px-6 py-16 border-t border-white/[0.06]">
          <div className="mb-10">
            <div className="label-micro text-accent-gold mb-2">Execution Loop</div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-text-primary tracking-tight">
              From raw feed to graded position
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {pipeline.map((p) => (
              <div key={p.step} className="glass rounded-xl p-5">
                <div className="font-mono tabular-nums text-accent-gold text-xs font-bold mb-2">
                  {p.step}
                </div>
                <h3 className="text-sm font-semibold text-text-primary mb-1.5">{p.title}</h3>
                <p className="text-xs text-text-secondary leading-relaxed">{p.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/[0.065] py-8 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-text-muted">
          <div className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-accent-gold" />
            <span className="font-semibold text-text-secondary">Crypto Intel</span>
            <span>· Research &amp; simulation software. Not financial advice.</span>
          </div>
          <div className="flex items-center gap-4 font-mono">
            <Link href="/dashboard" className="hover:text-accent-gold transition">Dashboard</Link>
            <Link href="/login" className="hover:text-accent-gold transition">Sign In</Link>
            <Link href="/signup" className="hover:text-accent-gold transition">Sign Up</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
