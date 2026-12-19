'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Table2 } from 'lucide-react'
import { getFundingMatrix } from '@/lib/api'

const EX_ORDER = ['binance', 'bybit', 'okx', 'hyperliquid']
const COIN_ORDER = ['BTC', 'ETH', 'SOL']

const rateColor = (r: number | null | undefined) => {
  if (r == null || !Number.isFinite(Number(r))) return 'text-text-muted'
  const v = Number(r)
  if (v > 0.02) return 'text-accent-green'
  if (v < -0.02) return 'text-accent-red'
  return 'text-text-secondary'
}

export default function FundingMatrixPanel() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getFundingMatrix())
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const i = setInterval(load, 60000)
    return () => clearInterval(i)
  }, [load])

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Table2 className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Funding Rate Matrix</h3>
        </div>
        <div className="text-[10px] font-mono text-text-muted">8h funding · cross-exchange</div>
      </div>

      {loading && (
        <div className="space-y-2 py-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-9 rounded bg-dark-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && data && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] font-mono tabular-nums border-collapse">
            <thead>
              <tr className="text-text-muted border-b border-white/[0.06] text-[10px] uppercase tracking-wider">
                <th className="text-left py-2 pr-2 font-medium">Coin</th>
                {EX_ORDER.map((ex) => (
                  <th key={ex} className="text-right py-2 px-1.5 font-medium">
                    {ex}
                  </th>
                ))}
                <th className="text-right py-2 px-1.5 font-medium">Avg</th>
                <th className="text-right py-2 pl-1.5 font-medium">Spread</th>
              </tr>
            </thead>
            <tbody>
              {COIN_ORDER.map((coin) => {
                const m = data[coin]
                if (!m) return null
                const avg = m.avg != null && Number.isFinite(Number(m.avg)) ? Number(m.avg) : null
                const spread = m.spread != null && Number.isFinite(Number(m.spread)) ? Number(m.spread) : null
                return (
                  <tr key={coin} className="border-b border-white/[0.04]">
                    <td className="py-2.5 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-text-primary">{coin}</span>
                        {m.arb_opportunity && (
                          <span className="text-[8px] px-1.5 py-0.5 rounded bg-accent-gold/15 border border-accent-gold/30 text-accent-gold font-bold uppercase">
                            ARB
                          </span>
                        )}
                      </div>
                      <div className="text-[9px] text-text-muted">
                        {m.bias || '—'} · {m.real_sources ?? 0}/{m.total_sources ?? EX_ORDER.length} live
                      </div>
                    </td>
                    {EX_ORDER.map((ex) => {
                      const r = m.rates?.[ex]
                      const isLive = Boolean(r?.real && r?.rate != null && Number.isFinite(Number(r.rate)))
                      if (!isLive) {
                        return (
                          <td key={ex} className="text-right py-2.5 px-1.5">
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-dark-800 border border-white/[0.06] text-text-muted uppercase">
                              N/A
                            </span>
                          </td>
                        )
                      }
                      const val = Number(r.rate)
                      return (
                        <td key={ex} className="text-right py-2.5 px-1.5">
                          <div className="inline-flex flex-col items-end">
                            <span className={rateColor(val)}>
                              {val >= 0 ? '+' : ''}
                              {val.toFixed(4)}%
                            </span>
                            <span className="inline-flex items-center gap-1 text-[8px] text-accent-green/80 uppercase">
                              <span className="w-1 h-1 rounded-full bg-accent-green" />
                              LIVE
                            </span>
                          </div>
                        </td>
                      )
                    })}
                    <td className={`text-right py-2.5 px-1.5 font-semibold ${rateColor(avg)}`}>
                      {avg != null ? `${avg >= 0 ? '+' : ''}${avg.toFixed(4)}%` : '—'}
                    </td>
                    <td className="text-right py-2.5 pl-1.5 text-accent-gold font-semibold">
                      {spread != null ? `${spread.toFixed(4)}%` : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="text-[9px] font-mono text-text-muted mt-2">
            Verified live quotes only. Unavailable venues display N/A. Spread &gt; 0.02% flags a funding arbitrage opportunity.
          </p>
        </div>
      )}
    </div>
  )
}
