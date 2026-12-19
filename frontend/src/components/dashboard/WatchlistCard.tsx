'use client'
import React, { useMemo } from 'react'
import { coinOf, fmtCompactNum, fmtExactLevel, fmtPct, fmtPrice, isFiniteNum } from './format'

export interface WatchlistCardProps {
  symbol: string
  venue?: string
  active: boolean
  onSelect: () => void
  price?: number | null
  change24hPct?: number | null
  sparkline?: number[]
  fundingPct?: number | null
  cvd?: number | null
  vwap?: number | null
  rsi14?: number | null
  oiDelta24hPct?: number | null
  bias?: string | null
  tier?: string | null
  stale?: boolean
}

function buildSparklinePaths(values: number[], width: number, height: number) {
  const clean = values.filter((v) => isFiniteNum(v) && v > 0)
  if (clean.length < 2) return null

  const min = Math.min(...clean)
  const max = Math.max(...clean)
  const span = max - min || min * 0.001 || 1
  const padY = 4
  const padX = 2
  const innerW = width - padX * 2
  const innerH = height - padY * 2

  const pts = clean.map((v, i) => ({
    x: padX + (i / (clean.length - 1)) * innerW,
    y: padY + (1 - (v - min) / span) * innerH,
  }))

  // Smooth quadratic Bezier path
  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]
    const curr = pts[i]
    const midX = (prev.x + curr.x) / 2
    const midY = (prev.y + curr.y) / 2
    line += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`
  }
  const last = pts[pts.length - 1]
  line += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`

  const area = `${line} L ${last.x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`
  const rising = clean[clean.length - 1] >= clean[0]

  return { line, area, last, rising }
}

export default function WatchlistCard({
  symbol,
  venue = 'PERP',
  active,
  onSelect,
  price,
  change24hPct,
  sparkline = [],
  fundingPct,
  cvd,
  vwap,
  rsi14,
  oiDelta24hPct,
  bias,
  tier,
  stale = false,
}: WatchlistCardProps) {
  const coin = coinOf(symbol)
  const gradId = `spark-grad-${coin.toLowerCase()}`
  const spark = useMemo(() => buildSparklinePaths(sparkline, 180, 44), [sparkline])

  const isUp = isFiniteNum(change24hPct)
    ? change24hPct >= 0
    : spark
      ? spark.rising
      : true
  const strokeColor = isUp ? '#35d99a' : '#f4586f'

  const biasUpper = (bias || '').toUpperCase()
  const biasBadge =
    biasUpper === 'BULL'
      ? 'text-accent-green border-accent-green/30 bg-accent-green/[0.08]'
      : biasUpper === 'BEAR'
        ? 'text-accent-red border-accent-red/30 bg-accent-red/[0.08]'
        : biasUpper === 'NEUTRAL'
          ? 'text-accent-gold border-accent-gold/25 bg-accent-gold/[0.07]'
          : 'text-text-muted border-white/[0.07] bg-white/[0.03]'

  const deltaTone = !isFiniteNum(change24hPct)
    ? 'text-text-muted bg-white/[0.03] border-white/[0.06]'
    : change24hPct >= 0
      ? 'text-accent-green bg-accent-green/[0.08] border-accent-green/25'
      : 'text-accent-red bg-accent-red/[0.08] border-accent-red/25'

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`group relative w-full h-full text-left glass lift rounded-xl p-4 flex flex-col justify-between overflow-hidden transition-all ${
        active
          ? 'border-white/[0.14] shadow-[inset_0_1px_0_rgba(217,168,78,0.55),0_14px_34px_-16px_rgba(0,0,0,0.75)]'
          : 'border-white/[0.06] hover:border-white/[0.12]'
      }`}
    >
      {/* Active warm-gold 1px top hairline */}
      <span
        className={`pointer-events-none absolute top-0 left-0 right-0 h-[1px] transition-opacity ${
          active
            ? 'opacity-100 bg-gradient-to-r from-transparent via-accent-gold to-transparent'
            : 'opacity-0 group-hover:opacity-40 bg-gradient-to-r from-transparent via-white/40 to-transparent'
        }`}
      />

      {/* Header row */}
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-[13px] font-semibold text-text-primary tracking-tight">
              {coin}<span className="text-text-muted">/USDT</span>
            </span>
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] px-1.5 py-0.5 rounded bg-white/[0.04] text-text-secondary border border-white/[0.06]">
              {venue}
            </span>
            {stale && (
              <span className="font-mono text-[8px] uppercase tracking-[0.12em] px-1 py-0.5 rounded bg-accent-gold/10 text-accent-gold border border-accent-gold/25">
                REST
              </span>
            )}
          </div>

          <div className={`px-2 py-0.5 rounded border font-mono text-[10px] font-semibold tracking-[0.1em] uppercase shrink-0 ${biasBadge}`}>
            {biasUpper || 'WAIT'}
            {tier ? <span className="ml-1 opacity-70">{tier}</span> : null}
          </div>
        </div>

        {/* Price + Delta + Sparkline */}
        <div className="mt-3 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[24px] leading-none font-semibold text-text-primary tracking-tight tabular-nums">
              {fmtPrice(price)}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className={`inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold tabular-nums ${deltaTone}`}>
                {isFiniteNum(change24hPct) ? fmtPct(change24hPct, 2) : '— 24H'}
              </span>
            </div>
          </div>

          <div className="w-[126px] sm:w-[144px] h-[44px] shrink-0">
            {spark ? (
              <svg viewBox="0 0 180 44" className="w-full h-full overflow-visible" aria-hidden="true">
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
                  </linearGradient>
                </defs>
                <path d={spark.area} fill={`url(#${gradId})`} />
                <path
                  d={spark.line}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={spark.last.x}
                  cy={spark.last.y}
                  r="3"
                  fill={strokeColor}
                  stroke="#0a0c11"
                  strokeWidth="1.2"
                />
                <circle
                  cx={spark.last.x}
                  cy={spark.last.y}
                  r="6"
                  fill={strokeColor}
                  opacity="0.2"
                />
              </svg>
            ) : (
              <div className="w-full h-full flex items-center justify-end">
                <span className="h-px w-full bg-white/[0.06]" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 4-stat institutional footer */}
      <div className="mt-4 pt-3 border-t border-white/[0.055] grid grid-cols-4 gap-2 font-mono tabular-nums">
        <div className="min-w-0">
          <div className="label-micro !text-[9px] text-text-muted">Funding</div>
          <div
            className={`text-[11px] font-semibold mt-1 truncate ${
              !isFiniteNum(fundingPct)
                ? 'text-text-secondary'
                : fundingPct > 0
                  ? 'text-accent-green'
                  : fundingPct < 0
                    ? 'text-accent-red'
                    : 'text-text-primary'
            }`}
          >
            {isFiniteNum(fundingPct) ? `${fundingPct > 0 ? '+' : ''}${fundingPct.toFixed(4)}%` : '—'}
          </div>
        </div>

        <div className="min-w-0">
          <div className="label-micro !text-[9px] text-text-muted">CVD</div>
          <div
            className={`text-[11px] font-semibold mt-1 truncate ${
              !isFiniteNum(cvd)
                ? 'text-text-secondary'
                : cvd > 0
                  ? 'text-accent-green'
                  : cvd < 0
                    ? 'text-accent-red'
                    : 'text-text-primary'
            }`}
          >
            {isFiniteNum(cvd) ? fmtCompactNum(cvd, true) : '—'}
          </div>
        </div>

        <div className="min-w-0">
          <div className="label-micro !text-[9px] text-text-muted">VWAP</div>
          <div className="text-[11px] font-semibold text-text-primary mt-1 truncate">
            {fmtExactLevel(vwap)}
          </div>
        </div>

        <div className="min-w-0">
          <div className="label-micro !text-[9px] text-text-muted">RSI / OI</div>
          <div className="text-[11px] font-semibold mt-1 truncate">
            <span
              className={
                !isFiniteNum(rsi14)
                  ? 'text-text-secondary'
                  : rsi14 >= 65
                    ? 'text-accent-green'
                    : rsi14 <= 35
                      ? 'text-accent-red'
                      : 'text-text-primary'
              }
            >
              {isFiniteNum(rsi14) ? rsi14.toFixed(0) : '—'}
            </span>
            <span className="text-text-muted mx-0.5">/</span>
            <span
              className={
                !isFiniteNum(oiDelta24hPct)
                  ? 'text-text-muted'
                  : oiDelta24hPct >= 0
                    ? 'text-accent-green'
                    : 'text-accent-red'
              }
            >
              {isFiniteNum(oiDelta24hPct) ? `${oiDelta24hPct >= 0 ? '+' : ''}${oiDelta24hPct.toFixed(1)}%` : '—'}
            </span>
          </div>
        </div>
      </div>
    </button>
  )
}
