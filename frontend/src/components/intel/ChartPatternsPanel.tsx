'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Activity, Check } from 'lucide-react'
import { getIntelPatterns } from '@/lib/api'

const biasStyle = (bias: string) =>
  bias === 'BULL'
    ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
    : bias === 'BEAR'
    ? 'text-accent-red bg-accent-red/10 border-accent-red/25'
    : 'text-accent-gold bg-accent-gold/10 border-accent-gold/25'

function fmtPrice(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 1 })
  return v.toFixed(2)
}

export default function ChartPatternsPanel({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getIntelPatterns(symbol))
    } catch {}
    setLoading(false)
  }, [symbol])

  useEffect(() => {
    load()
    const i = setInterval(load, 60000)
    return () => clearInterval(i)
  }, [load])

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Chart Patterns</h3>
        </div>
        <div className="flex items-center gap-2 font-mono">
          {data?.signal && (
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${biasStyle(data.signal)}`}>
              {data.signal} ({data.bull_count ?? 0}-{data.bear_count ?? 0})
            </span>
          )}
          <span className="text-[10px] text-text-muted">real klines · 1h</span>
        </div>
      </div>

      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-24 rounded-lg bg-dark-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && (!data?.patterns || data.patterns.length === 0) && (
        <p className="text-text-secondary text-xs py-6 text-center">
          No active patterns detected — market structuring.
        </p>
      )}

      {!loading && data?.patterns?.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {data.patterns.map((p: any, i: number) => {
            const conf = Number.isFinite(Number(p.confidence)) ? Math.round(Number(p.confidence) * 100) : 0
            return (
              <div
                key={i}
                className="bg-dark-850/70 rounded-lg p-3 border border-white/[0.06] hover:border-accent-gold/30 transition"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-display font-semibold text-text-primary">{p.pattern}</span>
                  <span className={`text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded border ${biasStyle(p.bias)}`}>
                    {p.bias}
                  </span>
                </div>
                <div className="flex items-center gap-2 mb-1.5 font-mono tabular-nums">
                  <div className="flex-1 h-1.5 bg-dark-700 rounded overflow-hidden">
                    <div
                      className={`h-full rounded ${
                        p.bias === 'BULL' ? 'bg-accent-green' : p.bias === 'BEAR' ? 'bg-accent-red' : 'bg-accent-gold'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, conf))}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-text-secondary">{conf}%</span>
                  {p.confirmed ? (
                    <span className="inline-flex items-center gap-0.5 text-[9px] text-accent-green font-semibold">
                      <Check className="w-2.5 h-2.5" /> CONFIRMED
                    </span>
                  ) : (
                    <span className="text-[9px] text-accent-gold">FORMING</span>
                  )}
                </div>
                {p.key_level != null && (
                  <div className="flex gap-3 text-[10px] font-mono tabular-nums">
                    <span className="text-text-muted">
                      Level <span className="text-text-primary">{fmtPrice(p.key_level)}</span>
                    </span>
                    {p.target != null && (
                      <span className="text-text-muted">
                        Target <span className="text-accent-gold">{fmtPrice(p.target)}</span>
                      </span>
                    )}
                  </div>
                )}
                {p.detail && <p className="text-[10px] text-text-secondary mt-1">{p.detail}</p>}
              </div>
            )
          })}
        </div>
      )}

      {data?.range && (
        <p className="text-[9px] font-mono text-text-muted mt-2.5 tabular-nums">
          Scan range: ${fmtPrice(data.range[0])} – ${fmtPrice(data.range[1])} · geometric detection on real OHLC
        </p>
      )}
    </div>
  )
}
