'use client'
import React, { useEffect, useState } from 'react'
import { SYMBOLS, coinOf, fmtCompactUsd, fmtPct, isFiniteNum } from './format'

export interface CommandTapeProps {
  activeSymbol: string
  onSelectSymbol: (sym: string) => void
  prices: Record<string, number | null | undefined>
  fearGreed?: { value: number; label?: string; live?: boolean } | number | null
  btcDominance?: number | null
  totalMcapUsd?: number | null
  mcapChange24h?: number | null
  coinbasePremiumBps?: number | null
  macroRisk?: string | null
  wsConnected: boolean
  lastTickMs?: number | null
  staleSymbols?: string[]
}

function FearGreedArc({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value))
  const r = 10
  const cx = 13
  const cy = 13
  const circumference = Math.PI * r
  const filled = (v / 100) * circumference
  const color =
    v >= 60 ? '#35d99a' : v >= 45 ? '#d9a84e' : v >= 25 ? '#eeb144' : '#f4586f'

  return (
    <svg width="26" height="16" viewBox="0 0 26 16" className="shrink-0" aria-hidden="true">
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke="rgba(255,255,255,0.10)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
      />
      <circle cx={cx} cy={cy} r="1.4" fill={color} />
    </svg>
  )
}

export default function CommandTape({
  activeSymbol,
  onSelectSymbol,
  prices,
  fearGreed,
  btcDominance,
  totalMcapUsd,
  mcapChange24h,
  coinbasePremiumBps,
  macroRisk,
  wsConnected,
  lastTickMs,
  staleSymbols = [],
}: CommandTapeProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const fgVal =
    typeof fearGreed === 'number'
      ? fearGreed
      : fearGreed && isFiniteNum(fearGreed.value)
        ? fearGreed.value
        : null
  const fgLabel =
    typeof fearGreed === 'object' && fearGreed?.label
      ? fearGreed.label
      : fgVal !== null
        ? fgVal >= 65
          ? 'Greed'
          : fgVal >= 45
            ? 'Neutral'
            : 'Fear'
        : null

  const ageSec = lastTickMs && lastTickMs > 0 ? Math.max(0, Math.floor((nowMs - lastTickMs) / 1000)) : null
  const isStale = staleSymbols.length > 0 || (ageSec !== null && ageSec > 10)
  const riskUpper = (macroRisk || '').toUpperCase()
  const isRiskOn = riskUpper.includes('ON')
  const isRiskOff = riskUpper.includes('OFF')

  return (
    <div className="sticky top-0 z-20 -mx-1 px-1">
      <div className="h-auto min-h-[44px] rounded-xl border border-white/[0.065] bg-dark-850/90 backdrop-blur-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shadow-[0_10px_30px_-14px_rgba(0,0,0,0.7)]">
        {/* Left: Symbol switcher with keyboard shortcut hints */}
        <div className="flex items-center gap-1" role="tablist" aria-label="Active symbol">
          {SYMBOLS.map((sym, idx) => {
            const active = activeSymbol === sym
            const p = prices[sym]
            return (
              <button
                key={sym}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectSymbol(sym)}
                className={`relative px-2.5 py-1.5 rounded-lg flex items-center gap-2 transition-colors ${
                  active
                    ? 'bg-accent-gold/[0.10] text-text-primary'
                    : 'text-text-secondary hover:text-text-primary hover:bg-white/[0.03]'
                }`}
              >
                <span className="font-mono text-[10px] text-text-muted border border-white/[0.08] rounded px-1 leading-[14px]">
                  {idx + 1}
                </span>
                <span className={`font-mono text-xs font-semibold tracking-tight ${active ? 'text-accent-gold' : ''}`}>
                  {coinOf(sym)}
                </span>
                {isFiniteNum(p) && p > 0 && (
                  <span className="font-mono text-[11px] text-text-secondary tabular-nums hidden sm:inline">
                    {p >= 1000 ? p.toLocaleString('en-US', { maximumFractionDigits: 0 }) : p.toFixed(2)}
                  </span>
                )}
                {active && (
                  <span className="absolute left-2 right-2 -bottom-[5px] h-[2px] rounded-full bg-accent-gold shadow-[0_0_8px_rgba(217,168,78,0.6)]" />
                )}
              </button>
            )
          })}
        </div>

        {/* Center: Global macro telemetry pills */}
        <div className="flex flex-wrap items-center gap-3 md:gap-4 text-[11px] font-mono tabular-nums">
          {/* Fear & Greed mini-arc */}
          <div className="flex items-center gap-1.5" title="Crypto Fear & Greed Index">
            {fgVal !== null ? <FearGreedArc value={fgVal} /> : <span className="w-2 h-2 rounded-full bg-dark-500" />}
            <span className="label-micro !text-[9px] text-text-muted">F&amp;G</span>
            <span className="text-text-primary font-semibold">{fgVal !== null ? Math.round(fgVal) : '—'}</span>
            {fgLabel && <span className="text-text-secondary hidden xl:inline">{fgLabel}</span>}
          </div>

          <span className="h-3.5 w-px bg-white/[0.07] hidden sm:inline-block" />

          {/* BTC Dominance */}
          <div className="flex items-center gap-1.5">
            <span className="label-micro !text-[9px] text-text-muted">BTC.D</span>
            <span className="text-text-primary font-semibold">
              {isFiniteNum(btcDominance) ? `${btcDominance.toFixed(1)}%` : '—'}
            </span>
          </div>

          {/* Total MCap + 24h delta */}
          <div className="hidden md:flex items-center gap-1.5">
            <span className="label-micro !text-[9px] text-text-muted">MCAP</span>
            <span className="text-text-primary font-semibold">{fmtCompactUsd(totalMcapUsd)}</span>
            {isFiniteNum(mcapChange24h) && (
              <span className={mcapChange24h >= 0 ? 'text-accent-green' : 'text-accent-red'}>
                {fmtPct(mcapChange24h, 1)}
              </span>
            )}
          </div>

          {/* Coinbase Premium bps */}
          <div className="hidden lg:flex items-center gap-1.5">
            <span className="label-micro !text-[9px] text-text-muted">CB PREM</span>
            <span
              className={`font-semibold ${
                !isFiniteNum(coinbasePremiumBps)
                  ? 'text-text-secondary'
                  : coinbasePremiumBps > 0
                    ? 'text-accent-green'
                    : coinbasePremiumBps < 0
                      ? 'text-accent-red'
                      : 'text-text-primary'
              }`}
            >
              {isFiniteNum(coinbasePremiumBps)
                ? `${coinbasePremiumBps > 0 ? '+' : ''}${coinbasePremiumBps.toFixed(1)}bp`
                : '—'}
            </span>
          </div>

          {/* Macro Risk Badge */}
          <span
            className={`px-2 py-0.5 rounded border text-[9px] font-semibold tracking-[0.12em] uppercase ${
              isRiskOn
                ? 'text-accent-green border-accent-green/30 bg-accent-green/[0.08]'
                : isRiskOff
                  ? 'text-accent-red border-accent-red/30 bg-accent-red/[0.08]'
                  : 'text-accent-gold border-accent-gold/25 bg-accent-gold/[0.07]'
            }`}
          >
            {riskUpper || 'NEUTRAL'}
          </span>
        </div>

        {/* Right: Stream health */}
        <div
          className={`flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[10px] font-semibold tracking-[0.12em] uppercase tabular-nums ${
            wsConnected && !isStale
              ? 'border-accent-green/25 bg-accent-green/[0.06] text-accent-green'
              : isStale
                ? 'border-accent-gold/30 bg-accent-gold/[0.08] text-accent-gold'
                : 'border-white/[0.08] bg-dark-800 text-text-secondary'
          }`}
          title={
            staleSymbols.length > 0
              ? `REST fallback active for: ${staleSymbols.join(', ')}`
              : wsConnected
                ? 'WebSocket live market feed'
                : 'REST polling fallback'
          }
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              wsConnected && !isStale
                ? 'bg-accent-green animate-pulse-dot'
                : isStale
                  ? 'bg-accent-gold'
                  : 'bg-text-muted'
            }`}
          />
          <span>{wsConnected ? (isStale ? 'STALE' : 'WS') : 'REST'}</span>
          {ageSec !== null && (
            <span className="text-text-muted font-normal tracking-normal border-l border-white/[0.08] pl-1.5">
              {ageSec}s
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
