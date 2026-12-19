'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { BarChart3 } from 'lucide-react'
import { getMacro } from '@/lib/api'

const corrColor = (c: unknown) => {
  const v = Number(c)
  if (c == null || !Number.isFinite(v)) return 'bg-dark-600'
  if (v >= 0.6) return 'bg-accent-green'
  if (v >= 0.3) return 'bg-accent-green/55'
  if (v <= -0.6) return 'bg-accent-red'
  if (v <= -0.3) return 'bg-accent-red/55'
  return 'bg-dark-500'
}

export default function MacroPanel() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getMacro())
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const i = setInterval(load, 300000)
    return () => clearInterval(i)
  }, [load])

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Macro Correlations</h3>
        </div>
        <div className="flex items-center gap-2 font-mono">
          {data?.macro_risk && (
            <span
              className={`text-[9px] font-semibold px-2 py-0.5 rounded border uppercase ${
                data.macro_risk === 'RISK-ON'
                  ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                  : 'text-accent-red bg-accent-red/10 border-accent-red/25'
              }`}
            >
              {data.macro_risk}
            </span>
          )}
          <span className="text-[10px] text-text-muted">vs BTC · 3mo daily</span>
        </div>
      </div>

      {loading && (
        <div className="space-y-2 py-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 rounded-lg bg-dark-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && data && (
        <div className="space-y-1.5">
          {data.rows?.map((r: any, i: number) => {
            const c = r.correlation != null && Number.isFinite(Number(r.correlation)) ? Number(r.correlation) : null
            const chg = r.change_pct != null && Number.isFinite(Number(r.change_pct)) ? Number(r.change_pct) : null
            const px = r.price != null && Number.isFinite(Number(r.price)) ? Number(r.price) : null
            return (
              <div
                key={i}
                className="flex items-center gap-3 text-[11px] bg-dark-850/60 border border-white/[0.04] rounded-lg px-3 py-2"
              >
                <div className="w-24 min-w-0">
                  <div className="font-semibold text-text-primary truncate">{r.asset}</div>
                  <div className="text-[9px] font-mono text-text-muted truncate">{r.relationship}</div>
                </div>
                <div className="flex-1 flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-dark-700 rounded overflow-hidden relative">
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/20" />
                    {c != null && (
                      <div
                        className={`absolute top-0 bottom-0 ${corrColor(c)}`}
                        style={
                          c >= 0
                            ? { left: '50%', width: `${Math.min(1, Math.abs(c)) * 50}%` }
                            : { right: '50%', width: `${Math.min(1, Math.abs(c)) * 50}%` }
                        }
                      />
                    )}
                  </div>
                  <span
                    className={`w-12 text-right font-mono tabular-nums font-semibold ${
                      c != null && Math.abs(c) >= 0.6 ? 'text-text-primary' : 'text-text-secondary'
                    }`}
                  >
                    {c != null ? `${c >= 0 ? '+' : ''}${c.toFixed(2)}` : '—'}
                  </span>
                </div>
                <div className="w-20 text-right font-mono tabular-nums">
                  <div className="text-text-secondary">
                    {px != null ? px.toLocaleString(undefined, { maximumFractionDigits: px < 10 ? 2 : 0 }) : '—'}
                  </div>
                  <div className={`text-[9px] font-semibold ${(chg ?? 0) >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                    {chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '—'}
                  </div>
                </div>
                <span
                  className={`w-16 text-right text-[9px] font-mono font-semibold uppercase ${
                    r.strength === 'STRONG'
                      ? 'text-accent-gold'
                      : r.strength === 'MODERATE'
                      ? 'text-accent-blue'
                      : 'text-text-muted'
                  }`}
                >
                  {r.strength || '—'}
                </span>
              </div>
            )
          })}
          <p className="text-[9px] font-mono text-text-muted mt-1.5">
            Binance + Yahoo · Pearson on aligned daily returns
            {data.btc_last != null ? ` · BTC $${Number(data.btc_last).toLocaleString()}` : ''}
          </p>
        </div>
      )}
    </div>
  )
}
