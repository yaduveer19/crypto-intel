'use client'
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { Layers } from 'lucide-react'
import { getFootprint, getRealFootprint } from '@/lib/api'

type FootprintMode = 'live' | 'snapshot'

interface AggCell {
  buy: number
  sell: number
  delta: number
  total: number
}

interface AggRow {
  price: number
  poc: boolean
  rowTotal: number
  rowDelta: number
  cells: Map<number, AggCell>
}

function num(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) ? v : 0
}

function fmtPrice(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 1 })
  if (v >= 10) return v.toFixed(2)
  return v.toFixed(4)
}

function fmtVol(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  if (v >= 1) return v.toFixed(1)
  return v.toFixed(2)
}

export default function FootprintPanel({ symbol }: { symbol: string }) {
  const [mode, setMode] = useState<FootprintMode>('live')
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = mode === 'live' ? await getRealFootprint(symbol, 800) : await getFootprint(symbol)
      setData(res)
      setError(null)
    } catch {
      setData(null)
      setError(mode === 'live' ? 'Live aggregated tape unavailable' : 'Snapshot footprint unavailable')
    }
    setLoading(false)
  }, [symbol, mode])

  useEffect(() => {
    setLoading(true)
    load()
    const i = setInterval(load, 10000)
    return () => clearInterval(i)
  }, [load])

  const view = useMemo(() => {
    const raw: any[] = Array.isArray(data?.footprint) ? data.footprint : []
    const tpoRaw: any[] = Array.isArray(data?.tpo) ? data.tpo : []

    // Deduplicate & aggregate by price level (fixes duplicate row bug)
    const rowMap = new Map<number, AggRow>()
    const binSet = new Set<number>()
    let maxCellTotal = 0

    for (const f of raw) {
      const price = num(f?.price)
      const tb = num(f?.time_bin)
      if (!Number.isFinite(price) || price <= 0) continue

      // Normalize key to avoid floating-point duplicate rows
      const priceKey = Number(price.toFixed(4))
      binSet.add(tb)

      let row = rowMap.get(priceKey)
      if (!row) {
        row = { price: priceKey, poc: false, rowTotal: 0, rowDelta: 0, cells: new Map() }
        rowMap.set(priceKey, row)
      }

      const buy = num(f?.buy_vol)
      const sell = num(f?.sell_vol)
      const total = f?.total != null ? num(f.total) : buy + sell
      const delta = f?.delta != null ? num(f.delta) : buy - sell

      const existing = row.cells.get(tb) || { buy: 0, sell: 0, delta: 0, total: 0 }
      existing.buy += buy
      existing.sell += sell
      existing.total += total
      existing.delta += delta
      row.cells.set(tb, existing)

      row.rowTotal += total
      row.rowDelta += delta
      if (f?.poc === true) row.poc = true
      if (existing.total > maxCellTotal) maxCellTotal = existing.total
    }

    const timeBins = [...binSet].sort((a, b) => a - b).slice(0, 12)
    const rows = [...rowMap.values()].sort((a, b) => b.price - a.price).slice(0, 14)

    // Ensure POC is flagged even if payload lacks explicit boolean
    const explicitPoc = data?.poc != null ? Number(data.poc) : null
    if (!rows.some((r) => r.poc) && rows.length > 0) {
      if (explicitPoc != null && Number.isFinite(explicitPoc)) {
        const match = rows.reduce((best, r) =>
          Math.abs(r.price - explicitPoc) < Math.abs(best.price - explicitPoc) ? r : best
        )
        match.poc = true
      } else {
        const top = rows.reduce((best, r) => (r.rowTotal > best.rowTotal ? r : best))
        top.poc = true
      }
    }

    // Deduplicate TPO rows by price
    const tpoMap = new Map<number, { price: number; tpo_count: number; buy_pct: number; volume: number }>()
    for (const t of tpoRaw) {
      const p = Number(num(t?.price).toFixed(4))
      if (p <= 0) continue
      const existing = tpoMap.get(p)
      const count = num(t?.tpo_count)
      const vol = num(t?.volume)
      const buyPct = num(t?.buy_pct)
      if (!existing) {
        tpoMap.set(p, { price: p, tpo_count: count, buy_pct: buyPct, volume: vol })
      } else {
        existing.tpo_count += count
        existing.volume += vol
      }
    }
    const tpo = [...tpoMap.values()].sort((a, b) => b.tpo_count - a.tpo_count).slice(0, 10)
    const maxTpo = Math.max(...tpo.map((t) => t.tpo_count), 1)

    return {
      rows,
      timeBins,
      maxCellTotal: Math.max(maxCellTotal, 1e-9),
      tpo,
      maxTpo,
    }
  }, [data])

  const isLive = Boolean(data?.live && mode === 'live')

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Layers className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Footprint / TPO</h3>
          <span
            className={`text-[9px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded border ${
              isLive
                ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                : 'text-text-secondary bg-dark-800 border-white/[0.06]'
            }`}
          >
            {isLive ? `LIVE · ${num(data?.trades_used)} trades` : mode === 'live' ? 'NO LIVE TAPE' : 'SNAPSHOT'}
          </span>
        </div>

        <div className="flex items-center bg-dark-900/80 border border-white/[0.07] rounded-lg p-0.5 text-[10px] font-mono">
          <button
            onClick={() => setMode('live')}
            className={`px-2 py-1 rounded transition ${
              mode === 'live'
                ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                : 'text-text-secondary hover:text-text-primary border border-transparent'
            }`}
          >
            Live Tape
          </button>
          <button
            onClick={() => setMode('snapshot')}
            className={`px-2 py-1 rounded transition ${
              mode === 'snapshot'
                ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                : 'text-text-secondary hover:text-text-primary border border-transparent'
            }`}
          >
            Snapshot
          </button>
        </div>
      </div>

      {loading && (
        <div className="space-y-1.5 py-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-5 rounded bg-dark-700/50 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && error && view.rows.length === 0 && (
        <p className="text-xs text-text-secondary py-6 text-center">{error}</p>
      )}

      {!loading && !error && view.rows.length === 0 && (
        <p className="text-xs text-text-secondary py-6 text-center">
          No footprint buckets available for {symbol}. Try switching to Snapshot.
        </p>
      )}

      {!loading && view.rows.length > 0 && (
        <>
          <div className="text-[10px] text-text-muted mb-2 font-mono">
            Price x Time-Bin Delta (emerald = net buy, coral = net sell, gold = POC)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px] font-mono tabular-nums border-collapse">
              <thead>
                <tr className="text-text-muted border-b border-white/[0.06]">
                  <th className="text-left py-1 px-1.5 font-medium">Price</th>
                  {view.timeBins.map((tb) => (
                    <th key={tb} className="text-center font-medium py-1 px-1">
                      T{tb}
                    </th>
                  ))}
                  <th className="text-right py-1 px-1.5 font-medium">Delta</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr
                    key={row.price}
                    className={`border-b border-white/[0.03] ${row.poc ? 'bg-accent-gold/[0.06]' : ''}`}
                  >
                    <td
                      className={`py-1 px-1.5 whitespace-nowrap ${
                        row.poc ? 'text-accent-gold font-semibold' : 'text-text-secondary'
                      }`}
                    >
                      {fmtPrice(row.price)}
                      {row.poc && <span className="ml-1 text-[8px] text-accent-gold">POC</span>}
                    </td>
                    {view.timeBins.map((tb) => {
                      const cell = row.cells.get(tb)
                      if (!cell || cell.total <= 0) {
                        return (
                          <td key={tb} className="py-1 px-1 text-center text-dark-500">
                            ·
                          </td>
                        )
                      }
                      const intensity = Math.min(1, cell.total / view.maxCellTotal)
                      const bullish = cell.delta >= 0
                      return (
                        <td
                          key={tb}
                          className="py-1 px-1 text-center rounded-[2px]"
                          style={{
                            backgroundColor: bullish
                              ? `rgba(53,217,154,${0.08 + intensity * 0.34})`
                              : `rgba(244,88,111,${0.08 + intensity * 0.34})`,
                            color: bullish ? '#7ef0c4' : '#fb8fa0',
                          }}
                          title={`Buy ${fmtVol(cell.buy)} | Sell ${fmtVol(cell.sell)} | Delta ${cell.delta >= 0 ? '+' : ''}${fmtVol(cell.delta)}`}
                        >
                          {fmtVol(cell.total)}
                        </td>
                      )
                    })}
                    <td
                      className={`py-1 px-1.5 text-right whitespace-nowrap font-medium ${
                        row.rowDelta >= 0 ? 'text-accent-green' : 'text-accent-red'
                      }`}
                    >
                      {row.rowDelta >= 0 ? '+' : ''}
                      {fmtVol(row.rowDelta)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {view.tpo.length > 0 && (
            <div className="mt-3 border-t border-white/[0.06] pt-3">
              <div className="label-micro text-text-muted mb-1.5">Market Profile (TPO) Value Zones</div>
              <div className="space-y-[3px] max-h-36 overflow-y-auto pr-1">
                {view.tpo.map((t) => (
                  <div key={t.price} className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
                    <span className="w-16 text-right text-text-secondary">{fmtPrice(t.price)}</span>
                    <div className="flex-1 h-2 bg-dark-800 rounded-sm overflow-hidden">
                      <div
                        className="h-full bg-accent-gold/65 rounded-sm"
                        style={{ width: `${(t.tpo_count / view.maxTpo) * 100}%` }}
                      />
                    </div>
                    <span className="w-7 text-right text-text-muted">{t.tpo_count}</span>
                    <span
                      className={`w-10 text-right ${
                        t.buy_pct >= 50 ? 'text-accent-green' : 'text-accent-red'
                      }`}
                    >
                      {Number.isFinite(t.buy_pct) ? `${t.buy_pct.toFixed(0)}%B` : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
