'use client'
import React from 'react'
import Link from 'next/link'
import type { QuantArbitrageResponse, QuantRiskMetrics } from '@/lib/api'
import { coinOf, fmtPct, isFiniteNum } from './format'

export interface RiskTelemetryMiniProps {
  risk: QuantRiskMetrics | null
  arbitrage: QuantArbitrageResponse | null
  loading?: boolean
}

function corrColor(val: number): { bg: string; text: string } {
  if (val >= 0.999) return { bg: 'rgba(217,168,78,0.18)', text: '#d9a84e' }
  if (val >= 0.75) return { bg: 'rgba(53,217,154,0.22)', text: '#35d99a' }
  if (val >= 0.45) return { bg: 'rgba(53,217,154,0.12)', text: '#9adfc5' }
  if (val >= 0) return { bg: 'rgba(255,255,255,0.04)', text: '#9aa3b8' }
  if (val >= -0.45) return { bg: 'rgba(244,88,111,0.12)', text: '#f4a2b0' }
  return { bg: 'rgba(244,88,111,0.24)', text: '#f4586f' }
}

export default function RiskTelemetryMini({ risk, arbitrage, loading }: RiskTelemetryMiniProps) {
  const symbols: string[] = React.useMemo(() => {
    const rawAssets = Array.isArray(risk?.assets) && risk!.assets!.length > 0
      ? risk!.assets!
      : Array.isArray(risk?.symbols) && risk!.symbols!.length > 0
        ? risk!.symbols!
        : risk?.correlation_matrix && !Array.isArray(risk.correlation_matrix) && typeof risk.correlation_matrix === 'object'
          ? Object.keys(risk.correlation_matrix)
          : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
    return rawAssets.slice(0, 3)
  }, [risk])

  const getCorr = (rowSym: string, colSym: string, rIdx: number, cIdx: number): number | null => {
    const mat = risk?.correlation_matrix as any
    if (!mat) return null
    if (Array.isArray(mat)) {
      const v = mat[rIdx]?.[cIdx]
      return isFiniteNum(v) ? v : null
    }
    if (typeof mat === 'object') {
      const v = mat[rowSym]?.[colSym]
      return isFiniteNum(v) ? v : null
    }
    return null
  }

  const hasMatrix = React.useMemo(() => {
    const mat = risk?.correlation_matrix as any
    if (!mat) return false
    if (Array.isArray(mat)) return mat.length >= 2
    if (typeof mat === 'object') return Object.keys(mat).length >= 2
    return false
  }, [risk])

  const pickNum = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      if (isFiniteNum(v)) return v
    }
    return null
  }

  const var95 = pickNum(risk?.var_95_hist_pct, risk?.var_95_param_pct, risk?.var_95_pct)
  const var99 = pickNum(risk?.var_99_hist_pct, risk?.var_99_pct)
  const cvar95 = pickNum(risk?.cvar_95_pct)
  const beta = pickNum(risk?.portfolio_beta_btc, risk?.beta_to_btc)
  const portVol = pickNum(risk?.portfolio_vol_ann_pct)
  const sharpe = pickNum(risk?.paper_sharpe, risk?.sharpe)
  const sortino = pickNum(risk?.paper_sortino, risk?.sortino)

  // Pick best cross-venue funding carry opportunity (strictly real spreads)
  const bestArb = React.useMemo(() => {
    const pairs = Array.isArray(arbitrage?.pairs) ? arbitrage!.pairs! : []
    const valid = pairs.filter(
      (p) =>
        isFiniteNum(p?.annualized_carry_pct) &&
        p?.best_long_venue &&
        p?.best_short_venue
    )
    if (valid.length === 0) return null
    return valid.sort(
      (a, b) => Math.abs(b.annualized_carry_pct || 0) - Math.abs(a.annualized_carry_pct || 0)
    )[0]
  }, [arbitrage])

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between mb-3">
        <div>
          <div className="label-micro text-text-muted">Risk &amp; Carry Telemetry</div>
          <h3 className="text-[13px] font-semibold text-text-primary mt-1">Cross-Asset Risk Envelope</h3>
        </div>
        <Link
          href="/dashboard/paper"
          className="font-mono text-[10px] text-accent-gold hover:text-text-primary transition-colors uppercase tracking-[0.1em]"
        >
          Risk Desk →
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4 items-center">
        {/* 3x3 Correlation Mini-Heatmap */}
        <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] p-2.5">
          <div className="label-micro !text-[8.5px] text-text-muted mb-2">Corr Matrix (30d)</div>
          {hasMatrix ? (
            <div className="grid grid-cols-4 gap-1 font-mono text-[9.5px] tabular-nums">
              <div />
              {symbols.map((s) => (
                <div key={`col-${s}`} className="text-center text-text-muted font-semibold">
                  {coinOf(s)}
                </div>
              ))}
              {symbols.map((rowSym, rIdx) => (
                <React.Fragment key={`row-${rowSym}`}>
                  <div className="text-text-muted font-semibold flex items-center">
                    {coinOf(rowSym)}
                  </div>
                  {symbols.map((colSym, cIdx) => {
                    const val = getCorr(rowSym, colSym, rIdx, cIdx)
                    const ok = val !== null
                    const palette = ok ? corrColor(val) : { bg: 'rgba(255,255,255,0.03)', text: '#5d6779' }
                    return (
                      <div
                        key={`${rowSym}-${colSym}`}
                        className="rounded py-1 text-center font-semibold border border-white/[0.04]"
                        style={{ backgroundColor: palette.bg, color: palette.text }}
                        title={`${coinOf(rowSym)} / ${coinOf(colSym)}: ${ok ? val.toFixed(3) : 'N/A'}`}
                      >
                        {ok ? val.toFixed(2) : '—'}
                      </div>
                    )
                  })}
                </React.Fragment>
              ))}
            </div>
          ) : (
            <div className="h-[74px] flex items-center justify-center font-mono text-[10px] text-text-muted">
              {loading ? 'Computing...' : 'No matrix data'}
            </div>
          )}
        </div>

        {/* Right: VaR / CVaR / Beta pills + Sharpe/Sortino/Vol + Best Funding Carry Ticker */}
        <div className="space-y-2.5 font-mono tabular-nums">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2">
              <div className="label-micro !text-[8.5px] text-text-muted">VaR 95%</div>
              <div className="text-[12px] font-semibold text-accent-red mt-1">
                {var95 !== null ? fmtPct(-Math.abs(var95), 2, false) : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2">
              <div className="label-micro !text-[8.5px] text-text-muted">VaR 99%</div>
              <div className="text-[12px] font-semibold text-accent-red mt-1">
                {var99 !== null ? fmtPct(-Math.abs(var99), 2, false) : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2">
              <div className="label-micro !text-[8.5px] text-text-muted">CVaR 95%</div>
              <div className="text-[12px] font-semibold text-accent-yellow mt-1">
                {cvar95 !== null ? fmtPct(-Math.abs(cvar95), 2, false) : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2">
              <div className="label-micro !text-[8.5px] text-text-muted">Port Beta</div>
              <div className="text-[12px] font-semibold text-text-primary mt-1">
                {beta !== null ? `${beta.toFixed(2)}β` : '—'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[10px] text-text-muted">
            <span>
              Ann. Vol:{' '}
              <span className="text-text-primary font-semibold">
                {portVol !== null ? `${portVol.toFixed(1)}%` : '—'}
              </span>
            </span>
            <span>
              Sharpe:{' '}
              <span className="text-text-primary font-semibold">
                {sharpe !== null ? sharpe.toFixed(2) : '—'}
              </span>
            </span>
            <span>
              Sortino:{' '}
              <span className="text-text-primary font-semibold">
                {sortino !== null ? sortino.toFixed(2) : '—'}
              </span>
            </span>
          </div>

          {/* Best Cross-Venue Funding Carry Ticker */}
          <div className="rounded-lg border border-accent-gold/25 bg-accent-gold/[0.05] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="label-micro !text-[8.5px] text-accent-gold">Top Carry</span>
              {bestArb ? (
                <>
                  <span className="text-[11px] font-semibold text-text-primary">{bestArb.coin}</span>
                  <span className="text-[10px] text-text-secondary truncate">
                    L <span className="text-accent-green uppercase">{bestArb.best_long_venue}</span>
                    {' / '}
                    S <span className="text-accent-red uppercase">{bestArb.best_short_venue}</span>
                  </span>
                </>
              ) : (
                <span className="text-[10px] text-text-muted">
                  {loading ? 'Scanning venues...' : 'Awaiting live venue spread'}
                </span>
              )}
            </div>

            {bestArb && (
              <div className="flex items-center gap-3 text-[11px]">
                {isFiniteNum(bestArb.spread_bps_8h) && (
                  <span className="text-text-secondary">
                    {bestArb.spread_bps_8h.toFixed(2)}bp/8h
                  </span>
                )}
                <span className="text-accent-green font-semibold">
                  {bestArb.annualized_carry_pct!.toFixed(2)}% APR
                </span>
                <Link
                  href="/dashboard/intel"
                  className="text-[9.5px] uppercase tracking-[0.1em] text-accent-gold hover:text-text-primary border border-accent-gold/30 rounded px-1.5 py-0.5"
                >
                  Matrix
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
