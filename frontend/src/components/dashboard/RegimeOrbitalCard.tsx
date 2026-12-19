'use client'
import React from 'react'
import type { QuantRegimeResponse } from '@/lib/api'
import { clamp, coinOf, isFiniteNum } from './format'

export interface RegimeOrbitalCardProps {
  symbol: string
  regime: QuantRegimeResponse | null
  conviction?: number | null
  loading?: boolean
  error?: boolean
  otherRegimes?: Record<string, QuantRegimeResponse | null>
}

function regimeLabelStyle(regime?: string | null) {
  const r = (regime || '').toUpperCase()
  if (r.includes('BULL')) {
    return { text: 'text-accent-green', bg: 'bg-accent-green/[0.08] border-accent-green/30', color: '#35d99a' }
  }
  if (r.includes('BEAR')) {
    return { text: 'text-accent-red', bg: 'bg-accent-red/[0.08] border-accent-red/30', color: '#f4586f' }
  }
  if (r.includes('SQUEEZE')) {
    return { text: 'text-accent-gold', bg: 'bg-accent-gold/[0.10] border-accent-gold/35', color: '#d9a84e' }
  }
  if (r.includes('HIGH_VOL') || r.includes('CHOP')) {
    return { text: 'text-accent-yellow', bg: 'bg-accent-yellow/[0.08] border-accent-yellow/30', color: '#eeb144' }
  }
  return { text: 'text-text-primary', bg: 'bg-white/[0.04] border-white/[0.10]', color: '#9aa3b8' }
}

function ConvictionArc({ value }: { value: number | null | undefined }) {
  const val = isFiniteNum(value) ? clamp(value, 0, 100) : null
  const r = 42
  const cx = 56
  const cy = 54
  const startAngle = -210
  const endAngle = 30
  const totalDeg = endAngle - startAngle

  const toXY = (deg: number, radius = r) => {
    const rad = (deg * Math.PI) / 180
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) }
  }

  const arcPath = (pct: number) => {
    const pStart = toXY(startAngle)
    const pEnd = toXY(startAngle + totalDeg * pct)
    const largeArc = totalDeg * pct > 180 ? 1 : 0
    return `M ${pStart.x.toFixed(2)} ${pStart.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${pEnd.x.toFixed(2)} ${pEnd.y.toFixed(2)}`
  }

  const color =
    val === null
      ? '#5d6779'
      : val >= 70
        ? '#35d99a'
        : val >= 45
          ? '#d9a84e'
          : '#f4586f'

  const ticks = [0, 25, 50, 75, 100]

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 112 82" className="w-[116px] h-[84px]" aria-label="Conviction gauge">
        {/* Track */}
        <path
          d={arcPath(1)}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="6"
          strokeLinecap="round"
        />
        {/* Active arc */}
        {val !== null && val > 0 && (
          <path
            d={arcPath(val / 100)}
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeLinecap="round"
          />
        )}
        {/* Tick marks */}
        {ticks.map((t) => {
          const inner = toXY(startAngle + (totalDeg * t) / 100, r - 8)
          const outer = toXY(startAngle + (totalDeg * t) / 100, r - 5)
          return (
            <line
              key={t}
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1"
            />
          )
        })}
        <text
          x={cx}
          y={cy + 3}
          textAnchor="middle"
          className="fill-text-primary font-mono font-semibold"
          style={{ fontSize: '20px' }}
        >
          {val !== null ? `${Math.round(val)}` : '—'}
        </text>
        <text
          x={cx}
          y={cy + 16}
          textAnchor="middle"
          className="fill-text-muted font-mono uppercase"
          style={{ fontSize: '7.5px', letterSpacing: '0.16em' }}
        >
          Conviction
        </text>
      </svg>
    </div>
  )
}

export default function RegimeOrbitalCard({
  symbol,
  regime,
  conviction,
  loading,
  error,
  otherRegimes = {},
}: RegimeOrbitalCardProps) {
  const style = regimeLabelStyle(regime?.regime)
  const hurst = isFiniteNum(regime?.hurst_exponent) ? clamp(regime!.hurst_exponent!, 0.15, 0.85) : null
  const volPct = isFiniteNum(regime?.vol_percentile) ? clamp(regime!.vol_percentile!, 0, 100) : null
  const squeeze = isFiniteNum(regime?.bb_squeeze_percentile) ? clamp(regime!.bb_squeeze_percentile!, 0, 100) : null
  const zEma = isFiniteNum(regime?.zscore_ema50) ? clamp(regime!.zscore_ema50!, -3, 3) : null
  const adx = isFiniteNum(regime?.adx_14) ? regime!.adx_14! : null

  // Quadrant SVG coordinates
  const W = 280
  const H = 166
  const padL = 30
  const padR = 14
  const padT = 14
  const padB = 24
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const xOf = (vp: number) => padL + (clamp(vp, 0, 100) / 100) * plotW
  const yOf = (h: number) => padT + (1 - (clamp(h, 0.2, 0.8) - 0.2) / 0.6) * plotH

  const hBandTop = yOf(0.55)
  const hBandBot = yOf(0.45)

  const rvClose = isFiniteNum(regime?.rv_close_pct) ? regime!.rv_close_pct! : null
  const rvPark = isFiniteNum(regime?.rv_parkinson_pct) ? regime!.rv_parkinson_pct! : null
  const rvGk = isFiniteNum(regime?.rv_garman_klass_pct) ? regime!.rv_garman_klass_pct! : null
  const rvMax = Math.max(rvClose || 0, rvPark || 0, rvGk || 0, 1)

  const peerDots = Object.entries(otherRegimes)
    .filter(([sym, r]) => sym !== symbol && r && isFiniteNum(r.vol_percentile) && isFiniteNum(r.hurst_exponent))
    .map(([sym, r]) => ({
      sym,
      x: xOf(r!.vol_percentile!),
      y: yOf(r!.hurst_exponent!),
      label: coinOf(sym),
    }))

  const activeX = volPct !== null ? xOf(volPct) : null
  const activeY = hurst !== null ? yOf(hurst) : null
  // Squeeze halo grows stronger when bb_squeeze_percentile is low (tight compression)
  const haloRadius = squeeze !== null ? 10 + (1 - squeeze / 100) * 16 : 12
  const isSqueezing = squeeze !== null && squeeze < 25

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065] relative overflow-hidden">
      <span className="pointer-events-none absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-accent-gold/45 to-transparent" />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="label-micro text-accent-gold">Regime Orbital Matrix</div>
          <h3 className="text-[14px] font-semibold text-text-primary mt-1 font-display flex items-center gap-2">
            {coinOf(symbol)} Structural State
            {regime?.timeframe && (
              <span className="font-mono text-[10px] text-text-muted font-normal border border-white/[0.07] rounded px-1.5 py-0.5">
                {regime.timeframe}
              </span>
            )}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {regime?.vol_regime && (
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-text-secondary">
              {regime.vol_regime}
            </span>
          )}
          <span className={`font-mono text-[10px] font-semibold uppercase tracking-[0.12em] px-2 py-0.5 rounded border ${style.bg} ${style.text}`}>
            {regime?.regime ? regime.regime.replace(/_/g, ' ') : loading ? 'LOADING' : error ? 'UNAVAILABLE' : 'PENDING'}
          </span>
        </div>
      </div>

      {loading && !regime ? (
        <div className="h-[190px] rounded-lg bg-dark-800/60 border border-white/[0.04] animate-pulse" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_126px] gap-3 items-center">
            {/* Volatility vs Trend Quadrant Map */}
            <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] p-2">
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label="Hurst exponent versus volatility percentile quadrant map">
                <defs>
                  <radialGradient id="orbital-halo" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor={isSqueezing ? '#d9a84e' : style.color} stopOpacity="0.34" />
                    <stop offset="100%" stopColor={isSqueezing ? '#d9a84e' : style.color} stopOpacity="0" />
                  </radialGradient>
                </defs>

                {/* Random-walk band (Hurst 0.45 - 0.55) */}
                <rect
                  x={padL}
                  y={hBandTop}
                  width={plotW}
                  height={Math.max(1, hBandBot - hBandTop)}
                  fill="rgba(255,255,255,0.03)"
                />

                {/* Grid */}
                <rect
                  x={padL}
                  y={padT}
                  width={plotW}
                  height={plotH}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                />
                <line
                  x1={xOf(50)}
                  y1={padT}
                  x2={xOf(50)}
                  y2={padT + plotH}
                  stroke="rgba(255,255,255,0.08)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={padL}
                  y1={hBandTop}
                  x2={padL + plotW}
                  y2={hBandTop}
                  stroke="rgba(217,168,78,0.18)"
                  strokeDasharray="2 3"
                />
                <line
                  x1={padL}
                  y1={hBandBot}
                  x2={padL + plotW}
                  y2={hBandBot}
                  stroke="rgba(217,168,78,0.18)"
                  strokeDasharray="2 3"
                />

                {/* Quadrant labels */}
                <text x={padL + 6} y={padT + 10} fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  QUIET TREND
                </text>
                <text x={padL + plotW - 6} y={padT + 10} textAnchor="end" fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  EXPANSION TREND
                </text>
                <text x={padL + 6} y={padT + plotH - 5} fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  COMPRESSION MR
                </text>
                <text x={padL + plotW - 6} y={padT + plotH - 5} textAnchor="end" fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  VOLATILE CHOP
                </text>

                {/* Y axis ticks */}
                <text x={padL - 5} y={padT + 4} textAnchor="end" fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  0.80
                </text>
                <text x={padL - 5} y={hBandTop + 2} textAnchor="end" fill="#9aa3b8" fontSize="7" fontFamily="monospace">
                  0.55
                </text>
                <text x={padL - 5} y={hBandBot + 3} textAnchor="end" fill="#9aa3b8" fontSize="7" fontFamily="monospace">
                  0.45
                </text>
                <text x={padL - 5} y={padT + plotH} textAnchor="end" fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  0.20
                </text>

                {/* X axis ticks */}
                <text x={padL} y={H - 8} fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  P0
                </text>
                <text x={xOf(50)} y={H - 8} textAnchor="middle" fill="#9aa3b8" fontSize="7.5" fontFamily="monospace">
                  VOL P50
                </text>
                <text x={padL + plotW} y={H - 8} textAnchor="end" fill="#5d6779" fontSize="7.5" fontFamily="monospace">
                  P100
                </text>

                {/* Peer dots */}
                {peerDots.map((d) => (
                  <g key={d.sym} opacity="0.5">
                    <circle cx={d.x} cy={d.y} r="3" fill="#9aa3b8" />
                    <text x={d.x + 5} y={d.y + 3} fill="#9aa3b8" fontSize="7" fontFamily="monospace">
                      {d.label}
                    </text>
                  </g>
                ))}

                {/* Active crosshair + BB squeeze halo */}
                {activeX !== null && activeY !== null ? (
                  <g>
                    <line x1={activeX} y1={padT} x2={activeX} y2={padT + plotH} stroke={style.color} strokeOpacity="0.25" strokeWidth="1" />
                    <line x1={padL} y1={activeY} x2={padL + plotW} y2={activeY} stroke={style.color} strokeOpacity="0.25" strokeWidth="1" />
                    <circle cx={activeX} cy={activeY} r={haloRadius} fill="url(#orbital-halo)" />
                    <circle
                      cx={activeX}
                      cy={activeY}
                      r={haloRadius * 0.65}
                      fill="none"
                      stroke={isSqueezing ? '#d9a84e' : style.color}
                      strokeOpacity={isSqueezing ? 0.65 : 0.35}
                      strokeWidth="1"
                      strokeDasharray={isSqueezing ? '2 2' : undefined}
                    />
                    <circle cx={activeX} cy={activeY} r="4.2" fill={style.color} stroke="#0a0c11" strokeWidth="1.5" />
                    <text
                      x={activeX > W - 55 ? activeX - 8 : activeX + 8}
                      y={activeY < padT + 14 ? activeY + 12 : activeY - 6}
                      textAnchor={activeX > W - 55 ? 'end' : 'start'}
                      fill="#e9ecf4"
                      fontSize="8.5"
                      fontFamily="monospace"
                      fontWeight="600"
                    >
                      {coinOf(symbol)}
                    </text>
                  </g>
                ) : (
                  <text
                    x={padL + plotW / 2}
                    y={padT + plotH / 2 + 3}
                    textAnchor="middle"
                    fill="#5d6779"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    AWAITING REGIME FEED
                  </text>
                )}
              </svg>
            </div>

            {/* Right: Conviction Arc + key coordinates */}
            <div className="flex flex-col items-center justify-between gap-2 py-1">
              <ConvictionArc value={conviction} />
              <div className="w-full grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[10px]">
                <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2 py-1.5">
                  <div className="label-micro !text-[8px] text-text-muted">Hurst</div>
                  <div className="text-text-primary font-semibold mt-0.5">
                    {isFiniteNum(regime?.hurst_exponent) ? regime!.hurst_exponent!.toFixed(2) : '—'}
                  </div>
                </div>
                <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2 py-1.5">
                  <div className="label-micro !text-[8px] text-text-muted">ADX-14</div>
                  <div className="text-text-primary font-semibold mt-0.5">
                    {adx !== null ? adx.toFixed(1) : '—'}
                  </div>
                </div>
                <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2 py-1.5">
                  <div className="label-micro !text-[8px] text-text-muted">Vol Pct</div>
                  <div className="text-accent-gold font-semibold mt-0.5">
                    {volPct !== null ? `${volPct.toFixed(0)}th` : '—'}
                  </div>
                </div>
                <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2 py-1.5">
                  <div className="label-micro !text-[8px] text-text-muted">Squeeze</div>
                  <div className={`font-semibold mt-0.5 ${isSqueezing ? 'text-accent-gold' : 'text-text-primary'}`}>
                    {squeeze !== null ? `${squeeze.toFixed(0)}%` : '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Multi-estimator Realized Vol strip + Z-Score vs EMA50 bar */}
          <div className="mt-3 pt-3 border-t border-white/[0.055] grid grid-cols-1 md:grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="label-micro !text-[9px] text-text-muted">Realized Vol Estimators (Ann.)</span>
                <span className="text-[10px] text-text-muted">C2C / PK / GK</span>
              </div>
              {[
                { label: 'C2C', val: rvClose, color: 'bg-text-secondary' },
                { label: 'PRK', val: rvPark, color: 'bg-accent-gold' },
                { label: 'GK', val: rvGk, color: 'bg-accent-green' },
              ].map((row) => (
                <div key={row.label} className="flex items-center gap-2 text-[10px]">
                  <span className="w-7 text-text-muted">{row.label}</span>
                  <div className="flex-1 h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${row.color}`}
                      style={{ width: `${row.val !== null ? clamp((row.val / rvMax) * 100, 4, 100) : 0}%` }}
                    />
                  </div>
                  <span className="w-12 text-right text-text-primary font-semibold">
                    {row.val !== null ? `${row.val.toFixed(1)}%` : '—'}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="label-micro !text-[9px] text-text-muted">Z-Score vs EMA50</span>
                <span
                  className={`text-[11px] font-semibold ${
                    zEma === null
                      ? 'text-text-muted'
                      : zEma > 0.5
                        ? 'text-accent-green'
                        : zEma < -0.5
                          ? 'text-accent-red'
                          : 'text-text-primary'
                  }`}
                >
                  {isFiniteNum(regime?.zscore_ema50)
                    ? `${regime!.zscore_ema50! > 0 ? '+' : ''}${regime!.zscore_ema50!.toFixed(2)}σ`
                    : '—'}
                </span>
              </div>
              <div className="relative h-2.5 rounded-full bg-white/[0.05] overflow-hidden my-2">
                <span className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25" />
                {zEma !== null && (
                  <div
                    className={`absolute top-0 bottom-0 rounded-full ${zEma >= 0 ? 'bg-accent-green' : 'bg-accent-red'}`}
                    style={{
                      left: zEma >= 0 ? '50%' : `${50 + (zEma / 3) * 50}%`,
                      width: `${Math.abs(zEma / 3) * 50}%`,
                    }}
                  />
                )}
              </div>
              <div className="flex justify-between text-[9px] text-text-muted">
                <span>-3σ</span>
                <span>0</span>
                <span>+3σ</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
