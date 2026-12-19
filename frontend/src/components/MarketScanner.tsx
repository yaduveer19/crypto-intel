'use client'
import React, { useState } from 'react'
import { Loader2, Radar } from 'lucide-react'
import { copilotAnalyzeMarkets } from '@/lib/api'
import { SYMBOLS, coinOf, fmtExactLevel, fmtPct, isFiniteNum } from './dashboard/format'

export interface ScannerEntry {
  bias?: string
  tier?: string
  price?: number | null
  change_24h_pct?: number | null
  conviction?: number | null
}

interface MarketScannerProps {
  activeSymbol?: string
  onSelectSymbol?: (symbol: string) => void
  markets?: Record<string, { price?: number | null; change_24h_pct?: number | null }>
  verdicts?: Record<string, ScannerEntry>
  onScanComplete?: (snapshot: Record<string, any>) => void
}

export default function MarketScanner({
  activeSymbol,
  onSelectSymbol,
  markets = {},
  verdicts = {},
  onScanComplete,
}: MarketScannerProps) {
  const [reply, setReply] = useState<string | null>(null)
  const [scanSnapshot, setScanSnapshot] = useState<Record<string, any> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleScan = async () => {
    setLoading(true)
    setError(null)
    try {
      const r = await copilotAnalyzeMarkets()
      setReply(r?.reply || 'No commentary returned.')
      if (r?.snapshot && typeof r.snapshot === 'object') {
        setScanSnapshot(r.snapshot)
        onScanComplete?.(r.snapshot)
      }
    } catch (err: any) {
      setError(err?.message ? `AI scan failed: ${err.message}` : 'AI scan unavailable — showing live rule verdicts.')
    }
    setLoading(false)
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Radar className="w-3.5 h-3.5 text-accent-gold" />
          <span className="label-micro !text-[9px] text-text-secondary">Cross-Market Radar</span>
        </div>
        <button
          type="button"
          onClick={handleScan}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[10px] font-semibold uppercase tracking-[0.08em] bg-accent-gold/[0.12] text-accent-gold border border-accent-gold/30 hover:bg-accent-gold/[0.20] disabled:opacity-50 transition-colors"
        >
          {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          <span>{loading ? 'Scanning' : 'AI Scan'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-accent-yellow/25 bg-accent-yellow/[0.06] px-2.5 py-1.5 font-mono text-[10px] text-accent-yellow">
          {error}
        </div>
      )}

      {/* Props-driven matrix (zero duplicate fetches) */}
      <div className="space-y-1.5 font-mono tabular-nums">
        {SYMBOLS.map((sym) => {
          const snap = scanSnapshot?.[sym] || {}
          const m = markets[sym] || {}
          const v = verdicts[sym] || {}

          const price = isFiniteNum(m.price) ? m.price : isFiniteNum(snap.price) ? snap.price : isFiniteNum(v.price) ? v.price : null
          const chg = isFiniteNum(m.change_24h_pct)
            ? m.change_24h_pct
            : isFiniteNum(snap.change_24h_pct)
              ? snap.change_24h_pct
              : isFiniteNum(v.change_24h_pct)
                ? v.change_24h_pct
                : null
          const bias = (v.bias || snap.bias || '').toUpperCase()
          const tier = v.tier || snap.tier
          const call = bias === 'BULL' ? 'LONG' : bias === 'BEAR' ? 'SHORT' : 'WAIT'
          const isActive = activeSymbol === sym

          const badgeClass =
            call === 'LONG'
              ? 'text-accent-green bg-accent-green/[0.08] border-accent-green/25'
              : call === 'SHORT'
                ? 'text-accent-red bg-accent-red/[0.08] border-accent-red/25'
                : 'text-accent-gold bg-accent-gold/[0.07] border-accent-gold/25'

          const chgClass =
            chg === null
              ? 'text-text-muted'
              : chg >= 0
                ? 'text-accent-green'
                : 'text-accent-red'

          return (
            <button
              key={sym}
              type="button"
              onClick={() => onSelectSymbol?.(sym)}
              className={`w-full rounded-lg px-2.5 py-2 border flex items-center justify-between gap-2 transition-colors text-left ${
                isActive
                  ? 'bg-accent-gold/[0.07] border-accent-gold/30'
                  : 'bg-dark-950/60 border-white/[0.05] hover:border-white/[0.10]'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-text-primary">{coinOf(sym)}</span>
                  {tier && <span className="text-[8.5px] text-text-muted uppercase">{tier}</span>}
                </div>
                <div className="text-[10.5px] text-text-secondary mt-0.5">{fmtExactLevel(price)}</div>
              </div>

              <div className="text-right shrink-0 flex items-center gap-2">
                <span className={`text-[10.5px] font-semibold ${chgClass}`}>
                  {chg !== null ? fmtPct(chg, 2) : '—'}
                </span>
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase tracking-[0.08em] ${badgeClass}`}>
                  {call}
                </span>
              </div>
            </button>
          )
        })}
      </div>

      {reply && (
        <div className="rounded-lg bg-dark-950/80 border border-white/[0.06] p-2.5 font-mono text-[10.5px] text-text-secondary leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto">
          {reply}
        </div>
      )}
    </div>
  )
}
