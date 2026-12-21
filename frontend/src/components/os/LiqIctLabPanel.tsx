'use client'
import React, { useMemo } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Flame, Info, Layers, RefreshCw } from 'lucide-react'
import type { OsIctStructureResponse, OsLiqClustersResponse } from '@/lib/osApi'
import { coinOf, fmtPrice, isFiniteNum } from '@/components/dashboard/format'
import { fmtUsd } from './osFormat'

interface LiqIctLabPanelProps {
  activeSymbol: string
  timeframe: string
  onTimeframeChange: (tf: string) => void
  onRefresh: () => void
  liq: OsLiqClustersResponse | null
  ict: OsIctStructureResponse | null
  loading: boolean
}

const TIMEFRAMES = ['5m', '15m', '1h', '4h']

export default function LiqIctLabPanel({
  activeSymbol,
  timeframe,
  onTimeframeChange,
  onRefresh,
  liq,
  ict,
  loading,
}: LiqIctLabPanelProps) {
  const midPrice = liq?.mid_price ?? ict?.price ?? ict?.mid_price ?? null

  // Combine long & short clusters into horizontal heatmap rows sorted by price descending
  const chartData = useMemo(() => {
    const longs = (Array.isArray(liq?.long_clusters) ? liq.long_clusters : []).map((c) => ({
      price: c.price,
      priceLabel: fmtPrice(c.price),
      usd: isFiniteNum(c.usd) ? c.usd : 0,
      signedUsd: -(isFiniteNum(c.usd) ? c.usd : 0),
      side: 'LONG LIQ',
      tier: c.leverage_tier ? `${String(c.leverage_tier).replace(/x$/i, '')}x` : '—',
      distPct: isFiniteNum(c.dist_pct) ? c.dist_pct : null,
    }))
    const shorts = (Array.isArray(liq?.short_clusters) ? liq.short_clusters : []).map((c) => ({
      price: c.price,
      priceLabel: fmtPrice(c.price),
      usd: isFiniteNum(c.usd) ? c.usd : 0,
      signedUsd: isFiniteNum(c.usd) ? c.usd : 0,
      side: 'SHORT LIQ',
      tier: c.leverage_tier ? `${String(c.leverage_tier).replace(/x$/i, '')}x` : '—',
      distPct: isFiniteNum(c.dist_pct) ? c.dist_pct : null,
    }))
    return [...shorts, ...longs].sort((a, b) => b.price - a.price)
  }, [liq])

  const spotRowLabel = useMemo(() => {
    if (!isFiniteNum(midPrice) || chartData.length === 0) return null
    let best = chartData[0]
    let minDiff = Math.abs(best.price - midPrice)
    for (const row of chartData) {
      const d = Math.abs(row.price - midPrice)
      if (d < minDiff) {
        best = row
        minDiff = d
      }
    }
    return best.priceLabel
  }, [chartData, midPrice])

  const fvgs = Array.isArray(ict?.fvgs) ? ict.fvgs : []
  const obs = Array.isArray(ict?.order_blocks) ? ict.order_blocks : []
  const sweeps = Array.isArray(ict?.liquidity_sweeps) ? ict.liquidity_sweeps : []
  const vpBins = Array.isArray(ict?.volume_profile?.top_bins)
    ? ict.volume_profile.top_bins
    : Array.isArray(ict?.volume_profile?.bins)
      ? ict.volume_profile.bins
      : []

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="glass rounded-xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-accent-red/15 border border-accent-red/35 flex items-center justify-center text-accent-red">
            <Flame size={15} />
          </div>
          <div>
            <h2 className="font-display font-semibold text-sm text-white leading-none">
              Liquidation &amp; ICT Structure Lab — {coinOf(activeSymbol)} / USDT
            </h2>
            <p className="label-micro text-text-muted mt-1">
              Spot: {fmtPrice(midPrice)} · {liq?.source_label || 'No-Coinglass Estimated OI Model'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-dark-950/80 border border-white/[0.08] p-0.5 font-mono text-[10.5px]">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                onClick={() => onTimeframeChange(tf)}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  timeframe === tf
                    ? 'bg-accent-gold/20 text-accent-gold font-bold'
                    : 'text-text-muted hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-dark-950/75 text-text-secondary hover:text-white font-mono text-[10.5px] disabled:opacity-50"
          >
            <RefreshCw size={11} className={loading ? 'animate-spin text-accent-gold' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Horizontal Liquidation Cluster Heatmap Chart */}
      <div className="glass rounded-xl p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
          <div>
            <h3 className="font-display font-semibold text-sm text-white">
              Liquidation Cluster Distribution (10x - 100x Tiers)
            </h3>
            <div className="flex items-center gap-4 font-mono text-[10px] mt-1">
              <span className="inline-flex items-center gap-1 text-accent-red">
                <span className="w-2 h-2 rounded-sm bg-accent-red" /> Long Liquidations ({fmtUsd(liq?.total_long_cluster_usd, 0)})
              </span>
              <span className="inline-flex items-center gap-1 text-accent-green">
                <span className="w-2 h-2 rounded-sm bg-accent-green" /> Short Liquidations ({fmtUsd(liq?.total_short_cluster_usd, 0)})
              </span>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-accent-yellow/10 border border-accent-yellow/30 text-accent-yellow font-mono text-[9.5px]">
            <Info size={11} />
            {liq?.source_label || 'ESTIMATED OI MODEL'}
          </span>
        </div>

        <div className="h-[340px] w-full">
          {chartData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-text-muted rounded-lg bg-dark-950/50 border border-white/[0.04]">
              No liquidation clusters returned for {activeSymbol}.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 6, right: 24, left: 24, bottom: 6 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: '#5d6779', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => fmtUsd(Math.abs(v), 0)}
                />
                <YAxis
                  type="category"
                  dataKey="priceLabel"
                  width={76}
                  tick={{ fill: '#9aa3b8', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine x={0} stroke="rgba(255,255,255,0.22)" />
                {spotRowLabel && (
                  <ReferenceLine
                    y={spotRowLabel}
                    stroke="#d9a84e"
                    strokeDasharray="4 3"
                    label={{ value: `SPOT ${fmtPrice(midPrice)}`, fill: '#d9a84e', fontSize: 10, position: 'insideTopRight' }}
                  />
                )}
                <Tooltip
                  formatter={(_v: any, _n: any, props: any) => {
                    const d = props?.payload
                    return [`${fmtUsd(d?.usd, 0)} (${d?.tier})`, d?.side || 'Cluster']
                  }}
                  contentStyle={{
                    backgroundColor: '#0d1017',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: 8,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <Bar dataKey="signedUsd" radius={[3, 3, 3, 3]} barSize={16}>
                  {chartData.map((row, idx) => (
                    <Cell
                      key={idx}
                      fill={row.side === 'SHORT LIQ' ? '#35d99a' : '#f4586f'}
                      fillOpacity={0.82}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        <p className="text-[10.5px] text-text-muted mt-2">
          {liq?.disclaimer ||
            'Honest data note: Liquidation clusters are estimated from public open interest and standard leverage tiers (10x-100x), not private exchange orderbooks or individual wallet positions.'}
        </p>
      </div>

      {/* Detailed ICT Tables: FVG, Order Blocks, Liquidity Sweeps, Volume Profile & TPO */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* FVG Table */}
        <div className="glass rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers size={13} className="text-accent-gold" />
              <h3 className="font-display font-semibold text-sm text-white">Fair Value Gaps (FVG)</h3>
            </div>
            <span className="font-mono text-[10px] text-text-muted">{fvgs.length} zones</span>
          </div>
          <div className="max-h-60 overflow-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-dark-900/95 border-b border-white/[0.05] text-[9.5px] uppercase text-text-muted">
                <tr>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Bottom</th>
                  <th className="py-2 px-3 text-right">Top</th>
                  <th className="py-2 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {fvgs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-text-muted">No FVGs detected.</td>
                  </tr>
                ) : (
                  fvgs.slice(0, 20).map((f, i) => {
                    const dir = String(f.type || f.direction || 'neutral').toUpperCase()
                    const bull = dir.includes('BULL')
                    return (
                      <tr key={i} className="hover:bg-white/[0.025]">
                        <td className={`py-2 px-3 font-semibold ${bull ? 'text-accent-green' : 'text-accent-red'}`}>
                          {dir}
                        </td>
                        <td className="py-2 px-3 text-right text-text-secondary">{fmtPrice(f.bottom ?? f.low)}</td>
                        <td className="py-2 px-3 text-right text-white">{fmtPrice(f.top ?? f.high)}</td>
                        <td className="py-2 px-3 text-right">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] border ${
                              f.filled
                                ? 'border-white/[0.08] text-text-muted'
                                : 'border-accent-gold/35 bg-accent-gold/10 text-accent-gold'
                            }`}
                          >
                            {f.filled ? 'FILLED' : 'OPEN'}
                          </span>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Order Blocks Table */}
        <div className="glass rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <h3 className="font-display font-semibold text-sm text-white">Order Blocks</h3>
            <span className="font-mono text-[10px] text-text-muted">{obs.length} blocks</span>
          </div>
          <div className="max-h-60 overflow-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-dark-900/95 border-b border-white/[0.05] text-[9.5px] uppercase text-text-muted">
                <tr>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">Low</th>
                  <th className="py-2 px-3 text-right">High</th>
                  <th className="py-2 px-3 text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {obs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-text-muted">No Order Blocks detected.</td>
                  </tr>
                ) : (
                  obs.slice(0, 20).map((ob, i) => {
                    const dir = String(ob.type || ob.direction || 'neutral').toUpperCase()
                    const bull = dir.includes('BULL')
                    return (
                      <tr key={i} className="hover:bg-white/[0.025]">
                        <td className={`py-2 px-3 font-semibold ${bull ? 'text-accent-green' : 'text-accent-red'}`}>
                          {dir}
                        </td>
                        <td className="py-2 px-3 text-right text-text-secondary">{fmtPrice(ob.bottom ?? ob.low ?? ob.price)}</td>
                        <td className="py-2 px-3 text-right text-white">{fmtPrice(ob.top ?? ob.high ?? ob.price)}</td>
                        <td className="py-2 px-3 text-right">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] border ${
                              ob.mitigated
                                ? 'border-white/[0.08] text-text-muted'
                                : 'border-accent-green/35 bg-accent-green/10 text-accent-green'
                            }`}
                          >
                            {ob.mitigated ? 'MITIGATED' : 'ACTIVE'}
                          </span>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Liquidity Sweeps Table */}
        <div className="glass rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <h3 className="font-display font-semibold text-sm text-white">Liquidity Sweeps &amp; EQH/EQL</h3>
            <span className="font-mono text-[10px] text-text-muted">{sweeps.length} events</span>
          </div>
          <div className="max-h-56 overflow-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-dark-900/95 border-b border-white/[0.05] text-[9.5px] uppercase text-text-muted">
                <tr>
                  <th className="py-2 px-3">Event</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Level</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {sweeps.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-text-muted">No recent liquidity sweeps.</td>
                  </tr>
                ) : (
                  sweeps.slice(0, 20).map((sw, i) => (
                    <tr key={i} className="hover:bg-white/[0.025]">
                      <td className="py-2 px-3 text-accent-gold font-semibold">{sw.label || sw.type || 'SWEEP'}</td>
                      <td className="py-2 px-3 text-text-secondary uppercase">{sw.side || '—'}</td>
                      <td className="py-2 px-3 text-right text-white">{fmtPrice(sw.level ?? sw.price)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Volume Profile & TPO Summary Table */}
        <div className="glass rounded-xl p-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
            <h3 className="font-display font-semibold text-sm text-white">Volume Profile &amp; TPO</h3>
            <span className="font-mono text-[10px] text-accent-gold">
              {ict?.data_label || 'OHLCV+VP+TPO+ICT'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 mt-3 font-mono text-[11px] tabular-nums">
            <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5 text-center">
              <div className="text-[9.5px] text-text-muted">VAH</div>
              <div className="text-accent-green font-bold mt-0.5">{fmtPrice(ict?.volume_profile?.vah)}</div>
            </div>
            <div className="rounded-lg bg-dark-950/70 border border-accent-gold/30 p-2.5 text-center">
              <div className="text-[9.5px] text-accent-gold">POC</div>
              <div className="text-accent-gold font-bold mt-0.5">{fmtPrice(ict?.volume_profile?.poc ?? ict?.tpo_summary?.poc)}</div>
            </div>
            <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5 text-center">
              <div className="text-[9.5px] text-text-muted">VAL</div>
              <div className="text-accent-red font-bold mt-0.5">{fmtPrice(ict?.volume_profile?.val)}</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-2 font-mono text-[10.5px] tabular-nums">
            <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2.5 py-1.5 flex justify-between">
              <span className="text-text-muted">IB High</span>
              <span className="text-white">{fmtPrice(ict?.tpo_summary?.ib_high ?? ict?.tpo_summary?.opening_range_high)}</span>
            </div>
            <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2.5 py-1.5 flex justify-between">
              <span className="text-text-muted">IB Low</span>
              <span className="text-white">{fmtPrice(ict?.tpo_summary?.ib_low ?? ict?.tpo_summary?.opening_range_low)}</span>
            </div>
            <div className="rounded bg-dark-950/60 border border-white/[0.05] px-2.5 py-1.5 flex justify-between">
              <span className="text-text-muted">Skew</span>
              <span className="text-accent-gold">{ict?.tpo_summary?.skew ?? ict?.tpo_summary?.profile_shape ?? '—'}</span>
            </div>
          </div>

          {vpBins.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="label-micro text-text-muted">Top High-Volume Nodes</div>
              {vpBins.slice(0, 6).map((b, i) => {
                const maxVol = Math.max(...vpBins.slice(0, 6).map((x) => x.volume || 0), 1)
                const width = isFiniteNum(b.pct) ? Math.min(100, b.pct) : ((b.volume || 0) / maxVol) * 100
                return (
                  <div key={i} className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
                    <span className="w-20 text-text-secondary">{fmtPrice(b.price)}</span>
                    <div className="flex-1 h-2 rounded bg-dark-800 overflow-hidden">
                      <div className="h-full bg-accent-gold/70 rounded" style={{ width: `${Math.max(4, width)}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
