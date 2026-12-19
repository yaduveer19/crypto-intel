'use client'
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { BookOpen } from 'lucide-react'
import { getOrderbook, getOrderflowSummary, type OrderflowSummary } from '@/lib/api'

interface OrderbookLevel {
  price: number
  size: number
  cum: number
  cumPct: number
  barPct: number
}

interface ImbalanceBands {
  band_0_1pct: number | null
  band_0_5pct: number | null
  band_1_0pct: number | null
  source: 'api' | 'local'
}

function fmtPrice(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1000) return v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (v >= 10) return v.toFixed(2)
  return v.toFixed(4)
}

function fmtSize(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  if (v >= 1) return v.toFixed(2)
  return v.toFixed(3)
}

function computeLocalImbalance(bids: [number, number][], asks: [number, number][], mid: number): ImbalanceBands {
  const bandValue = (pct: number): number | null => {
    if (!Number.isFinite(mid) || mid <= 0) return null
    const lo = mid * (1 - pct / 100)
    const hi = mid * (1 + pct / 100)
    let bidSum = 0
    let askSum = 0
    for (const [p, s] of bids) {
      if (Number.isFinite(p) && Number.isFinite(s) && p >= lo) bidSum += p * s
    }
    for (const [p, s] of asks) {
      if (Number.isFinite(p) && Number.isFinite(s) && p <= hi) askSum += p * s
    }
    const tot = bidSum + askSum
    if (tot <= 0) return null
    return (bidSum - askSum) / tot
  }
  return {
    band_0_1pct: bandValue(0.1),
    band_0_5pct: bandValue(0.5),
    band_1_0pct: bandValue(1.0),
    source: 'local',
  }
}

export default function OrderbookPanel({ symbol, exchange }: { symbol: string; exchange?: string }) {
  const [mounted, setMounted] = useState(false)
  const [data, setData] = useState<any>(null)
  const [summary, setSummary] = useState<OrderflowSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setMounted(true) }, [])

  const load = useCallback(async () => {
    try {
      const ob = await getOrderbook(symbol, exchange, 20)
      setData(ob)
      setError(null)
    } catch {
      setError('Orderbook unavailable')
    }
    try {
      const s = await getOrderflowSummary(symbol)
      setSummary(s)
    } catch {
      // graceful fallback to local calculation from book levels
    }
    setLoading(false)
  }, [symbol, exchange])

  useEffect(() => {
    setLoading(true)
    load()
    const i = setInterval(load, 4000)
    return () => clearInterval(i)
  }, [load])

  const parsed = useMemo(() => {
    const rawBids: [number, number][] = (Array.isArray(data?.bids) ? data.bids : [])
      .map((b: any): [number, number] => [Number(b?.[0]), Number(b?.[1])])
      .filter(([p, s]: [number, number]) => Number.isFinite(p) && Number.isFinite(s) && p > 0 && s >= 0)
    const rawAsks: [number, number][] = (Array.isArray(data?.asks) ? data.asks : [])
      .map((a: any): [number, number] => [Number(a?.[0]), Number(a?.[1])])
      .filter(([p, s]: [number, number]) => Number.isFinite(p) && Number.isFinite(s) && p > 0 && s >= 0)

    const visibleAsks = rawAsks.slice(0, 12)
    const visibleBids = rawBids.slice(0, 12)

    const totalAskCum = visibleAsks.reduce((acc, [, s]) => acc + s, 0)
    const totalBidCum = visibleBids.reduce((acc, [, s]) => acc + s, 0)
    const maxCum = Math.max(totalAskCum, totalBidCum, 1e-9)

    let runningAsk = 0
    const askLevelsAsc: OrderbookLevel[] = visibleAsks.map(([price, size]) => {
      runningAsk += size
      return {
        price,
        size,
        cum: runningAsk,
        cumPct: totalAskCum > 0 ? (runningAsk / totalAskCum) * 100 : 0,
        barPct: (runningAsk / maxCum) * 100,
      }
    })
    const askLevelsDesc = [...askLevelsAsc].reverse()

    let runningBid = 0
    const bidLevels: OrderbookLevel[] = visibleBids.map(([price, size]) => {
      runningBid += size
      return {
        price,
        size,
        cum: runningBid,
        cumPct: totalBidCum > 0 ? (runningBid / totalBidCum) * 100 : 0,
        barPct: (runningBid / maxCum) * 100,
      }
    })

    const bestBid = rawBids[0]?.[0] ?? 0
    const bestAsk = rawAsks[0]?.[0] ?? 0
    const hasBook = bestBid > 0 && bestAsk > 0
    const spread = hasBook ? bestAsk - bestBid : 0
    const mid = hasBook ? (bestAsk + bestBid) / 2 : 0
    const spreadBps = hasBook && mid > 0 ? (spread / mid) * 10000 : null

    const apiImb = summary?.l2_imbalance
    const hasApiImb =
      apiImb &&
      (apiImb.band_0_1pct != null || apiImb.band_0_5pct != null || apiImb.band_1_0pct != null)
    const imbalance: ImbalanceBands = hasApiImb
      ? {
          band_0_1pct: apiImb.band_0_1pct != null && Number.isFinite(Number(apiImb.band_0_1pct)) ? Number(apiImb.band_0_1pct) : null,
          band_0_5pct: apiImb.band_0_5pct != null && Number.isFinite(Number(apiImb.band_0_5pct)) ? Number(apiImb.band_0_5pct) : null,
          band_1_0pct: apiImb.band_1_0pct != null && Number.isFinite(Number(apiImb.band_1_0pct)) ? Number(apiImb.band_1_0pct) : null,
          source: 'api',
        }
      : computeLocalImbalance(rawBids, rawAsks, mid)

    return {
      askLevelsDesc,
      bidLevels,
      spread,
      mid,
      spreadBps,
      totalLevels: rawAsks.length + rawBids.length,
      imbalance,
    }
  }, [data, summary])

  const renderImbPill = (label: string, val: number | null) => {
    const valid = val != null && Number.isFinite(val)
    const pct = valid ? val * 100 : 0
    const tone = !valid
      ? 'text-text-muted border-white/[0.06] bg-dark-850/60'
      : pct > 8
      ? 'text-accent-green border-accent-green/25 bg-accent-green/10'
      : pct < -8
      ? 'text-accent-red border-accent-red/25 bg-accent-red/10'
      : 'text-text-secondary border-white/[0.08] bg-dark-800/80'

    return (
      <div key={label} className={`flex items-center justify-between px-2 py-1 rounded border text-[10px] font-mono tabular-nums ${tone}`}>
        <span className="text-text-muted">{label}</span>
        <span className="font-semibold">{valid ? `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%` : '—'}</span>
      </div>
    )
  }

  if (!mounted || loading) {
    return (
      <div className="glass rounded-xl p-4 border border-white/[0.065]">
        <div className="flex items-center gap-2 mb-3">
          <BookOpen className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Orderbook Depth</h3>
        </div>
        <div className="space-y-1.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-5 rounded bg-dark-700/50 animate-pulse" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <BookOpen className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Orderbook Depth</h3>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
          <span className="px-1.5 py-0.5 rounded bg-dark-800 border border-white/[0.06] text-text-secondary uppercase">
            {data?.exchange || exchange || '—'} · {data?.mode || 'live'}
          </span>
          {parsed.spreadBps != null && (
            <span className="px-1.5 py-0.5 rounded bg-accent-gold/10 border border-accent-gold/25 text-accent-gold font-semibold">
              {parsed.spreadBps.toFixed(2)} bps
            </span>
          )}
        </div>
      </div>

      {/* L2 Depth Imbalance Bands */}
      <div className="mb-3">
        <div className="flex items-center justify-between mb-1">
          <span className="label-micro text-text-muted">L2 Depth Imbalance</span>
          <span className="text-[9px] font-mono text-text-muted uppercase">
            {parsed.imbalance.source === 'api' ? 'orderflow feed' : 'book estimate'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {renderImbPill('0.1%', parsed.imbalance.band_0_1pct)}
          {renderImbPill('0.5%', parsed.imbalance.band_0_5pct)}
          {renderImbPill('1.0%', parsed.imbalance.band_1_0pct)}
        </div>
      </div>

      {error && parsed.totalLevels === 0 && (
        <p className="text-xs text-accent-red py-4 text-center">{error}</p>
      )}

      {parsed.totalLevels > 0 && (
        <>
          <div className="grid grid-cols-4 text-[9px] font-mono uppercase tracking-wider text-text-muted px-2 pb-1">
            <span>Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Cum</span>
            <span className="text-right">Depth%</span>
          </div>

          <div className="space-y-[2px] mb-2">
            {parsed.askLevelsDesc.map((a, i) => (
              <div
                key={`a-${a.price}-${i}`}
                className="relative grid grid-cols-4 items-center text-[11px] py-[3px] px-2 rounded-sm overflow-hidden font-mono tabular-nums"
              >
                <div
                  className="absolute inset-y-0 right-0 bg-accent-red/[0.12] transition-all duration-300"
                  style={{ width: `${Math.min(100, a.barPct)}%` }}
                />
                <span className="relative text-accent-red font-medium">{fmtPrice(a.price)}</span>
                <span className="relative text-right text-text-primary">{fmtSize(a.size)}</span>
                <span className="relative text-right text-text-secondary">{fmtSize(a.cum)}</span>
                <span className="relative text-right text-text-muted text-[10px]">{a.cumPct.toFixed(0)}%</span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums border-y border-accent-gold/25 bg-dark-850/70 px-2.5 py-1.5 my-2 rounded">
            <span className="text-text-primary font-semibold">{fmtPrice(parsed.mid)}</span>
            <span className="text-text-secondary text-[10px]">
              Spread {fmtPrice(parsed.spread)}
              {parsed.spreadBps != null && <span className="text-accent-gold ml-1">({parsed.spreadBps.toFixed(2)} bps)</span>}
              <span className="text-text-muted ml-2">{parsed.totalLevels} lvls</span>
            </span>
          </div>

          <div className="space-y-[2px]">
            {parsed.bidLevels.map((b, i) => (
              <div
                key={`b-${b.price}-${i}`}
                className="relative grid grid-cols-4 items-center text-[11px] py-[3px] px-2 rounded-sm overflow-hidden font-mono tabular-nums"
              >
                <div
                  className="absolute inset-y-0 right-0 bg-accent-green/[0.12] transition-all duration-300"
                  style={{ width: `${Math.min(100, b.barPct)}%` }}
                />
                <span className="relative text-accent-green font-medium">{fmtPrice(b.price)}</span>
                <span className="relative text-right text-text-primary">{fmtSize(b.size)}</span>
                <span className="relative text-right text-text-secondary">{fmtSize(b.cum)}</span>
                <span className="relative text-right text-text-muted text-[10px]">{b.cumPct.toFixed(0)}%</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
