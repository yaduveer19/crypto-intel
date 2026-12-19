'use client'
import React, { useEffect, useState, useCallback } from 'react'
import dynamic from 'next/dynamic'
import { Activity, ShieldAlert, ArrowDownUp, Layers } from 'lucide-react'
import LiveModeBadge from '@/components/LiveModeBadge'
import { getExchanges, getOrderflowSummary, type OrderflowSummary } from '@/lib/api'

const CandlestickChart = dynamic(() => import('@/components/CandlestickChart'), { ssr: false })
const OrderbookPanel = dynamic(() => import('@/components/OrderbookPanel'), { ssr: false })
const CVDChart = dynamic(() => import('@/components/CVDChart'), { ssr: false })
const VolumeProfileChart = dynamic(() => import('@/components/VolumeProfileChart'), { ssr: false })
const FootprintPanel = dynamic(() => import('@/components/FootprintPanel'), { ssr: false })

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const TIMEFRAMES = ['1m', '5m', '15m', '1h']

function fmtUsd(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`
  return `$${v.toFixed(0)}`
}

function fmtPrice(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1000) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 1 })}`
  if (v >= 10) return `$${v.toFixed(2)}`
  return `$${v.toFixed(4)}`
}

function wallLabel(wall: Record<string, any> | null | undefined): { price: string; size: string } {
  if (!wall) return { price: '—', size: '—' }
  const px = wall.price ?? wall.px
  const notional = wall.notional_usd ?? wall.usd ?? wall.size_usd
  return { price: fmtPrice(px), size: fmtUsd(notional) }
}

export default function MarketDataPage() {
  const [activeSymbol, setActiveSymbol] = useState('BTCUSDT')
  const [exchange, setExchange] = useState('binance')
  const [exchanges, setExchanges] = useState<string[]>(['binance'])
  const [timeframe, setTimeframe] = useState('5m')
  const [flow, setFlow] = useState<OrderflowSummary | null>(null)
  const [flowLoading, setFlowLoading] = useState(true)

  useEffect(() => {
    getExchanges()
      .then((r) => {
        const list = Array.isArray(r?.exchanges) ? r.exchanges : []
        if (list.length > 0) setExchanges(list)
      })
      .catch(() => {})
  }, [])

  const loadOrderflow = useCallback(async () => {
    try {
      const res = await getOrderflowSummary(activeSymbol)
      setFlow(res)
    } catch {
      setFlow(null)
    }
    setFlowLoading(false)
  }, [activeSymbol])

  useEffect(() => {
    setFlowLoading(true)
    loadOrderflow()
    const i = setInterval(loadOrderflow, 8000)
    return () => clearInterval(i)
  }, [loadOrderflow])

  const vpin = flow?.vpin_proxy != null && Number.isFinite(Number(flow.vpin_proxy)) ? Number(flow.vpin_proxy) : null
  const absorption =
    flow?.absorption_score != null && Number.isFinite(Number(flow.absorption_score))
      ? Number(flow.absorption_score)
      : null
  const spreadBps = flow?.spread_bps != null && Number.isFinite(Number(flow.spread_bps)) ? Number(flow.spread_bps) : null
  const cvdDiv = String(flow?.cvd_divergence || 'none').toLowerCase()
  const bidWall = wallLabel(flow?.top_bid_wall)
  const askWall = wallLabel(flow?.top_ask_wall)

  const vpinTone =
    vpin == null
      ? 'text-text-secondary'
      : vpin >= 0.7
      ? 'text-accent-red'
      : vpin >= 0.45
      ? 'text-accent-yellow'
      : 'text-accent-green'

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-xl font-display font-semibold tracking-tight text-text-primary">
              Market Microstructure
            </h1>
            <p className="text-[11px] text-text-muted font-mono">
              Orderbook depth, tape delta, footprint/TPO, and real-time toxicity telemetry
            </p>
          </div>
          <LiveModeBadge />
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <select
            value={exchange}
            onChange={(e) => setExchange(e.target.value)}
            aria-label="Exchange"
            className="bg-dark-850 border border-white/[0.08] rounded-lg text-xs font-mono text-text-primary px-2.5 py-1.5 uppercase focus:outline-none focus:border-accent-gold/50"
          >
            {exchanges.map((ex) => (
              <option key={ex} value={ex} className="bg-dark-900">
                {ex}
              </option>
            ))}
          </select>

          {/* Timeframe Switcher */}
          <div className="flex items-center bg-dark-900/90 border border-white/[0.07] rounded-lg p-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                onClick={() => setTimeframe(tf)}
                className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition ${
                  timeframe === tf
                    ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                    : 'text-text-secondary hover:text-text-primary border border-transparent'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Symbol Switcher */}
          <div className="flex items-center bg-dark-900/90 border border-white/[0.07] rounded-lg p-0.5">
            {SYMBOLS.map((sym) => (
              <button
                key={sym}
                onClick={() => setActiveSymbol(sym)}
                className={`px-3 py-1 rounded text-[11px] font-mono font-semibold transition ${
                  activeSymbol === sym
                    ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                    : 'text-text-secondary hover:text-text-primary border border-transparent'
                }`}
              >
                {sym.replace('USDT', '')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Orderflow & Toxicity Telemetry Strip */}
      <div className="glass rounded-xl px-4 py-3 border border-white/[0.065] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div>
          <div className="label-micro text-text-muted flex items-center gap-1">
            <ShieldAlert className="w-3 h-3 text-accent-gold" /> VPIN Proxy
          </div>
          <div className={`text-sm font-mono tabular-nums font-semibold mt-0.5 ${vpinTone}`}>
            {flowLoading ? '—' : vpin != null ? vpin.toFixed(3) : 'N/A'}
          </div>
          <div className="text-[9px] font-mono text-text-muted">
            {vpin == null ? 'awaiting feed' : vpin >= 0.7 ? 'high toxicity' : vpin >= 0.45 ? 'elevated' : 'balanced flow'}
          </div>
        </div>

        <div>
          <div className="label-micro text-text-muted flex items-center gap-1">
            <Activity className="w-3 h-3 text-accent-gold" /> CVD Divergence
          </div>
          <div className="mt-1">
            <span
              className={`inline-block text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded border ${
                cvdDiv === 'bullish'
                  ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                  : cvdDiv === 'bearish'
                  ? 'text-accent-red bg-accent-red/10 border-accent-red/25'
                  : 'text-text-secondary bg-dark-800 border-white/[0.06]'
              }`}
            >
              {flowLoading ? '—' : cvdDiv === 'none' ? 'ALIGNED' : cvdDiv}
            </span>
          </div>
        </div>

        <div>
          <div className="label-micro text-text-muted flex items-center gap-1">
            <Layers className="w-3 h-3 text-accent-gold" /> Absorption
          </div>
          <div className="text-sm font-mono tabular-nums font-semibold text-text-primary mt-0.5">
            {flowLoading ? '—' : absorption != null ? absorption.toFixed(2) : 'N/A'}
          </div>
          <div className="w-full h-1 bg-dark-800 rounded-full overflow-hidden mt-1">
            <div
              className="h-full bg-accent-gold/80 rounded-full transition-all"
              style={{ width: `${absorption != null ? Math.min(100, Math.max(0, absorption > 1 ? absorption : absorption * 100)) : 0}%` }}
            />
          </div>
        </div>

        <div>
          <div className="label-micro text-text-muted flex items-center gap-1">
            <ArrowDownUp className="w-3 h-3 text-accent-gold" /> L2 Spread
          </div>
          <div className="text-sm font-mono tabular-nums font-semibold text-accent-gold mt-0.5">
            {flowLoading ? '—' : spreadBps != null ? `${spreadBps.toFixed(2)} bps` : 'N/A'}
          </div>
          <div className="text-[9px] font-mono text-text-muted tabular-nums">
            B {fmtUsd(flow?.bid_depth_usd)} · A {fmtUsd(flow?.ask_depth_usd)}
          </div>
        </div>

        <div>
          <div className="label-micro text-text-muted">Top Bid Wall</div>
          <div className="text-xs font-mono tabular-nums font-semibold text-accent-green mt-0.5">
            {flowLoading ? '—' : bidWall.price}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-text-secondary">{bidWall.size}</div>
        </div>

        <div>
          <div className="label-micro text-text-muted">Top Ask Wall</div>
          <div className="text-xs font-mono tabular-nums font-semibold text-accent-red mt-0.5">
            {flowLoading ? '—' : askWall.price}
          </div>
          <div className="text-[10px] font-mono tabular-nums text-text-secondary">{askWall.size}</div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-7 space-y-4">
          <CandlestickChart symbol={activeSymbol} exchange={exchange} timeframe={timeframe} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CVDChart symbol={activeSymbol} />
            <VolumeProfileChart symbol={activeSymbol} />
          </div>
        </div>
        <div className="col-span-12 lg:col-span-5 space-y-4">
          <OrderbookPanel symbol={activeSymbol} exchange={exchange} />
          <FootprintPanel symbol={activeSymbol} />
        </div>
      </div>
    </div>
  )
}
