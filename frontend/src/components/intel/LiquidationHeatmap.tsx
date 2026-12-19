'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Flame } from 'lucide-react'
import { getLiquidations } from '@/lib/api'

const fmtUsd = (n: unknown) => {
  const v = Number(n)
  if (!Number.isFinite(v)) return '$0'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`
  return `$${v.toFixed(0)}`
}

const fmtPrice = (n: unknown) => {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  return v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)
}

export default function LiquidationHeatmap({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getLiquidations(symbol))
    } catch {}
    setLoading(false)
  }, [symbol])

  useEffect(() => {
    load()
    const i = setInterval(load, 8000)
    return () => clearInterval(i)
  }, [load])

  const bins: any[] = Array.isArray(data?.bins) ? data.bins : []
  const above = bins.filter((b: any) => Number(b.offset_pct) > 0).sort((a: any, b: any) => a.offset_pct - b.offset_pct)
  const below = bins.filter((b: any) => Number(b.offset_pct) < 0).sort((a: any, b: any) => b.offset_pct - a.offset_pct)
  const maxVol = Math.max(...bins.map((b: any) => Number(b.volume) || 0), 1e-9)

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Flame className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Liquidation Heatmap</h3>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-mono text-text-muted uppercase">
          <span className={`w-1.5 h-1.5 rounded-full ${data?.live ? 'bg-accent-green animate-pulse-dot' : 'bg-accent-gold'}`} />
          <span>{data?.live ? 'LIVE forceOrder' : 'estimated'}</span>
        </div>
      </div>

      {loading && <div className="h-64 rounded-lg bg-dark-800/60 animate-pulse" />}

      {!loading && data && (
        <>
          <div className="flex items-center justify-between bg-dark-850/80 border border-white/[0.06] rounded-lg px-3 py-2 mb-3">
            <div>
              <div className="label-micro text-text-muted">Magnetic Pull Score</div>
              <div className="text-lg font-bold text-accent-gold font-mono tabular-nums">
                {data.magnet_score ?? '—'}
              </div>
            </div>
            <div className="text-right text-[10px] font-mono tabular-nums space-y-0.5">
              <div className="text-accent-red">Shorts liq: {fmtUsd(data.total_short_usd)}</div>
              <div className="text-accent-green">Longs liq: {fmtUsd(data.total_long_usd)}</div>
            </div>
          </div>

          <div className="space-y-[3px] mb-2">
            {above
              .slice()
              .reverse()
              .map((b: any, i: number) => (
                <div key={`a${i}`} className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
                  <span className="w-14 text-right text-text-secondary">{fmtPrice(b.price)}</span>
                  <span className="w-10 text-[9px] text-accent-red">+{Number(b.offset_pct).toFixed(1)}%</span>
                  <div className="flex-1 h-2 bg-dark-800 rounded-sm overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-l from-accent-red/75 to-accent-red/20 rounded-sm"
                      style={{ width: `${((Number(b.volume) || 0) / maxVol) * 100}%` }}
                    />
                  </div>
                  <span className="w-12 text-right text-text-muted">{(Number(b.volume) || 0).toFixed(2)}</span>
                </div>
              ))}
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums font-semibold border-y border-accent-gold/25 bg-dark-850/60 px-2 py-1.5 my-2 rounded">
            <span className="text-text-primary">MID ${fmtPrice(data.mid)}</span>
            <span className="text-accent-gold text-[10px]">{data.events ?? 0} events</span>
          </div>

          <div className="space-y-[3px] mb-3">
            {below.map((b: any, i: number) => (
              <div key={`b${i}`} className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
                <span className="w-14 text-right text-text-secondary">{fmtPrice(b.price)}</span>
                <span className="w-10 text-[9px] text-accent-green">{Number(b.offset_pct).toFixed(1)}%</span>
                <div className="flex-1 h-2 bg-dark-800 rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-accent-green/75 to-accent-green/20 rounded-sm"
                    style={{ width: `${((Number(b.volume) || 0) / maxVol) * 100}%` }}
                  />
                </div>
                <span className="w-12 text-right text-text-muted">{(Number(b.volume) || 0).toFixed(2)}</span>
              </div>
            ))}
          </div>

          {data.largest?.length > 0 && (
            <div>
              <div className="label-micro text-text-muted mb-1">Largest Prints (live tape)</div>
              <div className="space-y-[2px] max-h-32 overflow-y-auto">
                {data.largest.map((l: any, i: number) => (
                  <div
                    key={i}
                    className="flex items-center justify-between text-[10px] font-mono tabular-nums py-1 px-2 rounded bg-dark-850/70 border border-white/[0.04]"
                  >
                    <span className={`font-semibold ${l.side === 'LONG' ? 'text-accent-red' : 'text-accent-green'}`}>
                      {l.side}
                    </span>
                    <span className="text-text-secondary">${fmtPrice(l.price)}</span>
                    <span className="text-text-muted">{l.qty}</span>
                    <span className="text-accent-gold">{fmtUsd(l.notional_usd)}</span>
                    <span className="text-text-muted">{l.time}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.note && <p className="text-[9px] font-mono text-text-muted mt-2">{data.note}</p>}
        </>
      )}
    </div>
  )
}
