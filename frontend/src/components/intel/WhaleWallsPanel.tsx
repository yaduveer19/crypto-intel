'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { ShieldAlert } from 'lucide-react'
import { getWhaleWalls } from '@/lib/api'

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
  return v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : v.toFixed(2)
}

export default function WhaleWallsPanel({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [minUsd, setMinUsd] = useState(250000)

  const load = useCallback(async () => {
    try {
      setData(await getWhaleWalls(symbol, minUsd))
    } catch {}
    setLoading(false)
  }, [symbol, minUsd])

  useEffect(() => {
    load()
    const i = setInterval(load, 15000)
    return () => clearInterval(i)
  }, [load])

  const walls: any[] = Array.isArray(data?.walls) ? data.walls : []
  const maxUsd = Math.max(...walls.map((w: any) => Number(w.notional_usd) || 0), 1)

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Whale Walls</h3>
        </div>
        <div className="flex items-center gap-2">
          {data?.bias && (
            <span
              className={`text-[9px] font-mono font-semibold px-2 py-0.5 rounded border uppercase ${
                data.bias === 'BID_HEAVY'
                  ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                  : data.bias === 'ASK_HEAVY'
                  ? 'text-accent-red bg-accent-red/10 border-accent-red/25'
                  : 'text-accent-gold bg-accent-gold/10 border-accent-gold/25'
              }`}
            >
              {data.bias}
            </span>
          )}
          <select
            value={minUsd}
            onChange={(e) => setMinUsd(Number(e.target.value))}
            aria-label="Minimum wall notional"
            className="bg-dark-850 text-text-primary text-[10px] font-mono rounded px-2 py-1 border border-white/[0.08] focus:outline-none focus:border-accent-gold/50"
          >
            <option value={100000}>$100K+</option>
            <option value={250000}>$250K+</option>
            <option value={500000}>$500K+</option>
            <option value={1000000}>$1M+</option>
          </select>
        </div>
      </div>

      {loading && <div className="h-56 rounded-lg bg-dark-800/60 animate-pulse" />}

      {!loading && data && (
        <>
          <div className="flex justify-between text-[10px] font-mono tabular-nums mb-2.5 bg-dark-850/70 border border-white/[0.05] rounded-lg px-2.5 py-1.5">
            <span className="text-accent-green">Bids {fmtUsd(data.buy_wall_usd)}</span>
            <span className="text-accent-gold font-semibold">MID {data.mid ? `$${fmtPrice(data.mid)}` : '—'}</span>
            <span className="text-accent-red">Asks {fmtUsd(data.sell_wall_usd)}</span>
          </div>

          {walls.length === 0 && (
            <p className="text-text-secondary text-xs py-6 text-center">No walls &ge; threshold — thin book.</p>
          )}

          <div className="space-y-[3px] max-h-80 overflow-y-auto pr-0.5">
            {walls.map((w: any, i: number) => (
              <div key={i} className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
                <span className={`w-8 font-semibold ${w.side === 'BID' ? 'text-accent-green' : 'text-accent-red'}`}>
                  {w.side}
                </span>
                <span className="w-16 text-right text-text-secondary">{fmtPrice(w.price)}</span>
                <div className="flex-1 h-2 bg-dark-800 rounded-sm overflow-hidden">
                  <div
                    className={`h-full rounded-sm ${w.side === 'BID' ? 'bg-accent-green/65' : 'bg-accent-red/65'}`}
                    style={{ width: `${((Number(w.notional_usd) || 0) / maxUsd) * 100}%` }}
                  />
                </div>
                <span className="w-14 text-right text-accent-gold">{fmtUsd(w.notional_usd)}</span>
                <span className="w-14 text-right text-text-muted">
                  {w.dist_pct != null && Number.isFinite(Number(w.dist_pct))
                    ? `${Number(w.dist_pct) >= 0 ? '+' : ''}${Number(w.dist_pct).toFixed(2)}%`
                    : '—'}
                </span>
              </div>
            ))}
          </div>

          <p className="text-[9px] font-mono text-text-muted mt-2.5">
            {data.count ?? walls.length} walls · real L2 depth · distance from mid
          </p>
        </>
      )}
    </div>
  )
}
