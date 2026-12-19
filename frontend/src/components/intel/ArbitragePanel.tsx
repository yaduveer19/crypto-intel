'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { ArrowLeftRight, RefreshCw } from 'lucide-react'
import { getQuantArbitrage, type QuantArbitrageResponse } from '@/lib/api'

const VENUES = ['binance', 'bybit', 'okx', 'hyperliquid']

function rateTone(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return 'text-text-muted'
  if (rate > 0.015) return 'text-accent-green'
  if (rate < -0.015) return 'text-accent-red'
  return 'text-text-secondary'
}

export default function ArbitragePanel() {
  const [data, setData] = useState<QuantArbitrageResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true)
    try {
      const res = await getQuantArbitrage()
      setData(res)
      setError(null)
    } catch (e: any) {
      setError(e?.message || 'Arbitrage carry feed unavailable')
    }
    setLoading(false)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    load(false)
    const i = setInterval(() => load(false), 60000)
    return () => clearInterval(i)
  }, [load])

  const pairs = Array.isArray(data?.pairs) ? data!.pairs! : []

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">
            Funding Carry & Cross-Exchange Arbitrage
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-text-muted">8h norm · live venues only</span>
          <button
            onClick={() => load(true)}
            disabled={refreshing}
            className="p-1 rounded border border-white/[0.08] bg-dark-850 text-text-secondary hover:text-accent-gold hover:border-accent-gold/30 transition disabled:opacity-50"
            title="Refresh arbitrage matrix"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && (
        <div className="space-y-2 py-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-9 rounded bg-dark-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && error && pairs.length === 0 && (
        <div className="text-xs text-text-secondary py-6 text-center border border-white/[0.05] rounded-lg bg-dark-850/50">
          {error}
        </div>
      )}

      {!loading && !error && pairs.length === 0 && (
        <div className="text-xs text-text-secondary py-6 text-center border border-white/[0.05] rounded-lg bg-dark-850/50">
          No cross-exchange carry pairs available right now.
        </div>
      )}

      {!loading && pairs.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] font-mono tabular-nums border-collapse">
            <thead>
              <tr className="text-text-muted border-b border-white/[0.06] text-[10px] uppercase tracking-wider">
                <th className="text-left py-2 pr-2 font-medium">Asset</th>
                {VENUES.map((v) => (
                  <th key={v} className="text-right py-2 px-2 font-medium">
                    {v}
                  </th>
                ))}
                <th className="text-left py-2 pl-3 font-medium">Best Pair</th>
                <th className="text-right py-2 px-2 font-medium">Spread (8h)</th>
                <th className="text-right py-2 pl-2 font-medium">Ann. Carry</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((p) => {
                const venues = p.venues || {}
                const spreadBps =
                  p.spread_bps_8h != null && Number.isFinite(Number(p.spread_bps_8h))
                    ? Number(p.spread_bps_8h)
                    : null
                const carryPct =
                  p.annualized_carry_pct != null && Number.isFinite(Number(p.annualized_carry_pct))
                    ? Number(p.annualized_carry_pct)
                    : null
                const hasPair = Boolean(p.best_long_venue && p.best_short_venue)

                return (
                  <tr key={p.coin} className="border-b border-white/[0.04] hover:bg-white/[0.02] transition">
                    <td className="py-2.5 pr-2 font-semibold text-text-primary">{p.coin}</td>
                    {VENUES.map((v) => {
                      const entry = venues[v]
                      const isLive = Boolean(entry?.real && entry?.rate_pct != null && Number.isFinite(Number(entry.rate_pct)))
                      const rateVal = isLive ? Number(entry!.rate_pct) : null
                      const isLong = p.best_long_venue === v && isLive
                      const isShort = p.best_short_venue === v && isLive

                      return (
                        <td key={v} className="text-right py-2.5 px-2">
                          {isLive && rateVal != null ? (
                            <div className="inline-flex flex-col items-end">
                              <span
                                className={`font-medium ${
                                  isLong
                                    ? 'text-accent-green'
                                    : isShort
                                    ? 'text-accent-gold'
                                    : rateTone(rateVal)
                                }`}
                              >
                                {rateVal >= 0 ? '+' : ''}
                                {rateVal.toFixed(4)}%
                              </span>
                              <span className="inline-flex items-center gap-1 text-[8px] uppercase text-accent-green/80">
                                <span className="w-1 h-1 rounded-full bg-accent-green" />
                                LIVE
                              </span>
                            </div>
                          ) : (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-dark-800 border border-white/[0.06] text-text-muted uppercase">
                              N/A
                            </span>
                          )}
                        </td>
                      )
                    })}
                    <td className="py-2.5 pl-3">
                      {hasPair ? (
                        <div className="flex items-center gap-1 text-[10px] uppercase">
                          <span className="px-1.5 py-0.5 rounded bg-accent-green/10 border border-accent-green/25 text-accent-green font-semibold">
                            L:{p.best_long_venue}
                          </span>
                          <span className="text-text-muted">/</span>
                          <span className="px-1.5 py-0.5 rounded bg-accent-red/10 border border-accent-red/25 text-accent-red font-semibold">
                            S:{p.best_short_venue}
                          </span>
                        </div>
                      ) : (
                        <span className="text-text-muted text-[10px]">—</span>
                      )}
                    </td>
                    <td className="text-right py-2.5 px-2 text-text-primary font-medium">
                      {spreadBps != null ? `${spreadBps.toFixed(2)} bps` : '—'}
                    </td>
                    <td className="text-right py-2.5 pl-2">
                      {carryPct != null ? (
                        <span
                          className={`font-semibold ${
                            carryPct >= 10
                              ? 'text-accent-gold'
                              : carryPct > 0
                              ? 'text-accent-green'
                              : 'text-text-secondary'
                          }`}
                        >
                          {carryPct >= 0 ? '+' : ''}
                          {carryPct.toFixed(2)}%
                        </span>
                      ) : (
                        <span className="text-text-muted">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="text-[9px] text-text-muted font-mono mt-2.5">
            Long the lowest-funding venue, short the highest-funding venue. Unavailable venues are strictly marked N/A (never estimated).
          </p>
        </div>
      )}
    </div>
  )
}
