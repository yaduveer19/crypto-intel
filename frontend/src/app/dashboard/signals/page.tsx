'use client'
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import {
  AlertCircle,
  Filter,
  Minus,
  RefreshCw,
  Send,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { getGradedSignals, getStrategySignals } from '@/lib/api'

const SYMBOL_FILTERS = ['ALL', 'BTC', 'ETH', 'SOL'] as const
const BIAS_FILTERS = ['ALL', 'BULL', 'BEAR'] as const

const fmtUsd = (p?: number | null): string => {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '—'
  const n = Number(p)
  const abs = Math.abs(n)
  const dp = abs > 0 && abs < 10 ? 4 : 2
  return `${n < 0 ? '-' : ''}$${abs.toLocaleString(undefined, { maximumFractionDigits: dp })}`
}

const computeRR = (bias: string, entry?: number | null, sl?: number | null, tp1?: number | null): number | null => {
  if (entry == null || sl == null || tp1 == null) return null
  const e = Number(entry)
  const s = Number(sl)
  const t = Number(tp1)
  if (!Number.isFinite(e) || !Number.isFinite(s) || !Number.isFinite(t) || e <= 0) return null
  const isBear = String(bias).toUpperCase() === 'BEAR' || String(bias).toUpperCase() === 'SHORT'
  const risk = isBear ? s - e : e - s
  const reward = isBear ? e - t : t - e
  if (risk <= 0 || reward <= 0) return null
  return reward / risk
}

export default function SignalsPage() {
  const { token } = useAuth()
  const [signals, setSignals] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [err, setErr] = useState('')
  const [graded, setGraded] = useState<Record<string, any>>({})
  const [symbolFilter, setSymbolFilter] = useState<(typeof SYMBOL_FILTERS)[number]>('ALL')
  const [biasFilter, setBiasFilter] = useState<(typeof BIAS_FILTERS)[number]>('ALL')

  const loadSignals = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true)
    setErr('')
    try {
      const d = await getStrategySignals(token)
      const list = Array.isArray(d) ? d : []
      setSignals(list)

      const pairs = new Map<string, { symbol: string; strategy: string }>()
      list.forEach((s: any) => {
        if (s.symbol && s.strategy) {
          pairs.set(`${s.symbol}|${s.strategy}`, { symbol: s.symbol, strategy: s.strategy })
        }
      })

      await Promise.allSettled(
        Array.from(pairs.entries()).map(async ([key, { symbol, strategy }]) => {
          const g = await getGradedSignals(symbol, strategy, '15m')
          if (g && !g.error && g.summary && g.summary.total > 0) {
            setGraded((prev) => ({ ...prev, [key]: g.summary }))
          }
        })
      )
    } catch (e: any) {
      setErr(`Failed to load signals: ${e?.message || 'backend unreachable'}`)
    }
    setLoading(false)
    setRefreshing(false)
  }, [token])

  useEffect(() => {
    loadSignals()
  }, [loadSignals])

  const filtered = useMemo(() => {
    return signals.filter((s) => {
      const sym = String(s.symbol || '').toUpperCase()
      const bias = String(s.bias || '').toUpperCase()
      const matchSym = symbolFilter === 'ALL' || sym.startsWith(symbolFilter)
      const matchBias = biasFilter === 'ALL' || bias === biasFilter
      return matchSym && matchBias
    })
  }, [signals, symbolFilter, biasFilter])

  const biasStyle = (b: string) => {
    const u = String(b || '').toUpperCase()
    if (u === 'BULL') return { cls: 'text-accent-green bg-accent-green/12 border-accent-green/30', Icon: TrendingUp }
    if (u === 'BEAR') return { cls: 'text-accent-red bg-accent-red/12 border-accent-red/30', Icon: TrendingDown }
    return { cls: 'text-accent-gold bg-accent-gold/12 border-accent-gold/30', Icon: Minus }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-9 w-52 bg-dark-700/80 rounded-lg animate-pulse" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-28 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label-micro text-accent-gold mb-1.5">Strategy Output Feed</div>
          <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Trade Signals</h1>
          <p className="text-text-secondary text-xs mt-0.5 font-mono tabular-nums">
            Showing {filtered.length} of {signals.length} signal(s)
          </p>
        </div>

        <button
          onClick={() => loadSignals(true)}
          disabled={refreshing}
          className="flex items-center gap-1.5 bg-dark-850 border border-white/[0.09] text-text-secondary hover:text-accent-gold hover:border-accent-gold/30 px-3.5 py-2 rounded-lg text-xs font-medium transition disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="glass rounded-xl p-3 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-1.5 text-text-muted">
          <Filter className="w-3.5 h-3.5" />
          <span className="label-micro">Filter</span>
        </div>

        <div className="flex items-center gap-1 bg-dark-850 border border-white/[0.07] rounded-lg p-1">
          {SYMBOL_FILTERS.map((sym) => (
            <button
              key={sym}
              onClick={() => setSymbolFilter(sym)}
              className={`px-3 py-1 rounded text-xs font-mono font-medium transition ${
                symbolFilter === sym
                  ? 'bg-accent-gold/18 text-accent-gold border border-accent-gold/30'
                  : 'text-text-secondary hover:text-text-primary border border-transparent'
              }`}
            >
              {sym}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 bg-dark-850 border border-white/[0.07] rounded-lg p-1">
          {BIAS_FILTERS.map((b) => (
            <button
              key={b}
              onClick={() => setBiasFilter(b)}
              className={`px-3 py-1 rounded text-xs font-mono font-medium transition ${
                biasFilter === b
                  ? b === 'BULL'
                    ? 'bg-accent-green/18 text-accent-green border border-accent-green/30'
                    : b === 'BEAR'
                    ? 'bg-accent-red/18 text-accent-red border border-accent-red/30'
                    : 'bg-white/[0.09] text-text-primary border border-white/[0.12]'
                  : 'text-text-secondary hover:text-text-primary border border-transparent'
              }`}
            >
              {b}
            </button>
          ))}
        </div>
      </div>

      {err && (
        <div className="flex items-center gap-2.5 bg-accent-red/10 border border-accent-red/30 text-accent-red rounded-lg px-4 py-2.5 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {filtered.length === 0 && !err && (
        <div className="glass rounded-xl p-8 text-center">
          <p className="text-text-secondary text-xs">
            {signals.length === 0
              ? 'No signals yet. Configure strategies on the Strategies page and run them.'
              : 'No signals match the active filters.'}
          </p>
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((s) => {
          const g = graded[`${s.symbol}|${s.strategy}`]
          const bs = biasStyle(s.bias)
          const BiasIcon = bs.Icon
          const rr = computeRR(s.bias, s.entry, s.sl, s.tp1)
          return (
            <div key={s.id} className="glass lift rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className={`inline-flex items-center gap-1 text-xs font-mono font-bold px-2.5 py-0.5 rounded-full border ${bs.cls}`}>
                    <BiasIcon className="w-3.5 h-3.5" />
                    <span>{s.bias}</span>
                  </span>
                  <span className="text-sm font-mono font-semibold text-text-primary">{s.symbol}</span>
                  {s.tier && (
                    <span className="text-[10px] font-mono uppercase bg-dark-700 text-text-secondary px-2 py-0.5 rounded border border-white/[0.06]">
                      {s.tier}
                    </span>
                  )}
                  <span className="text-[11px] font-mono text-text-muted bg-dark-850 px-2 py-0.5 rounded border border-white/[0.06]">
                    {s.strategy}
                  </span>
                  {rr !== null && (
                    <span className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded bg-accent-gold/12 text-accent-gold border border-accent-gold/30">
                      1:{rr.toFixed(2)} R:R
                    </span>
                  )}
                  {g && (
                    <span
                      className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border border-white/[0.08] bg-dark-850 text-text-secondary font-mono tabular-nums"
                      title={`Historical grade: ${g.target_hit} target · ${g.stop_hit} stop · ${g.open} open`}
                    >
                      <Target className="w-3 h-3 text-accent-gold" />
                      <span>{g.target_hit}TP · {g.stop_hit}SL · {g.open} open</span>
                      <span className={Number(g.win_rate) >= 50 ? 'text-accent-green font-semibold' : 'text-accent-red font-semibold'}>
                        {g.win_rate}%
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {s.delivered_telegram && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-accent-blue">
                      <Send className="w-3 h-3" />
                      <span>Telegram</span>
                    </span>
                  )}
                  <span className="text-[11px] font-mono text-text-muted">
                    {s.time ? new Date(s.time).toLocaleString() : '—'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
                  <div className="label-micro text-text-muted mb-1">Entry</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">{fmtUsd(s.entry)}</div>
                </div>
                <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
                  <div className="label-micro text-text-muted mb-1">Stop Loss</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-accent-red">{fmtUsd(s.sl)}</div>
                </div>
                <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
                  <div className="label-micro text-text-muted mb-1">TP1</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-accent-green">{fmtUsd(s.tp1)}</div>
                </div>
                <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
                  <div className="label-micro text-text-muted mb-1">TP2</div>
                  <div className="text-sm font-mono tabular-nums font-semibold text-accent-blue">{fmtUsd(s.tp2)}</div>
                </div>
              </div>

              {s.reasoning && (
                <p className="text-xs text-text-secondary mt-2.5 border-l-2 border-accent-gold/35 pl-3 leading-relaxed">
                  {s.reasoning}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
