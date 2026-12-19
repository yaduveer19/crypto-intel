'use client'
import React, { useMemo } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { coinOf, fmtCompactUsd, fmtExactLevel, fmtPct, isFiniteNum } from './format'

export interface DerivativesStripProps {
  symbol: string
  oiData: any
  takerData: any
  cbPremium: any
  loading?: boolean
}

function DarkTooltip({ active, payload, labelFormatter, valueFormatter }: any) {
  if (!active || !payload || !payload.length) return null
  const item = payload[0]
  return (
    <div className="rounded-md bg-dark-950/95 border border-white/[0.12] px-2 py-1 text-[10px] font-mono tabular-nums shadow-lg">
      {labelFormatter && <div className="text-text-muted">{labelFormatter(item.payload)}</div>}
      <div className="text-text-primary font-semibold">{valueFormatter(item.value, item.payload)}</div>
    </div>
  )
}

export default function DerivativesStrip({
  symbol,
  oiData,
  takerData,
  cbPremium,
  loading,
}: DerivativesStripProps) {
  const oiSeries = useMemo(() => {
    const raw = Array.isArray(oiData?.series) ? oiData.series : []
    return raw
      .filter((r: any) => isFiniteNum(r?.oi_value) || isFiniteNum(r?.oi))
      .map((r: any) => ({
        time: r.time,
        val: isFiniteNum(r.oi_value) ? r.oi_value : r.oi,
        oi: r.oi,
      }))
  }, [oiData])

  const takerSeries = useMemo(() => {
    const raw = Array.isArray(takerData?.series) ? takerData.series : []
    return raw
      .filter((r: any) => isFiniteNum(r?.ratio))
      .slice(-18)
      .map((r: any) => ({
        time: r.time,
        ratio: r.ratio,
        delta: r.ratio - 1,
      }))
  }, [takerData])

  const latestOiVal = isFiniteNum(oiData?.latest_oi?.oi_value)
    ? oiData.latest_oi.oi_value
    : oiSeries.length > 0
      ? oiSeries[oiSeries.length - 1].val
      : null
  const oiChg = isFiniteNum(oiData?.oi_change_pct) ? oiData.oi_change_pct : null

  const avgTaker = isFiniteNum(takerData?.avg_ratio) ? takerData.avg_ratio : null
  const takerBias = (takerData?.bias || '').toUpperCase()

  const premPct = isFiniteNum(cbPremium?.premium_pct) ? cbPremium.premium_pct : null
  const premBps = premPct !== null ? premPct * 100 : null
  const cbPrice = isFiniteNum(cbPremium?.coinbase_price) ? cbPremium.coinbase_price : null
  const bnPrice = isFiniteNum(cbPremium?.binance_price) ? cbPremium.binance_price : null

  const coin = coinOf(symbol)

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      {/* 1. Open Interest Curve */}
      <div className="glass rounded-xl p-3.5 border border-white/[0.06] flex flex-col justify-between min-h-[126px]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="label-micro !text-[9px] text-text-muted">{coin} Open Interest</div>
            <div className="font-mono text-[16px] font-semibold text-text-primary tabular-nums mt-1">
              {fmtCompactUsd(latestOiVal)}
            </div>
          </div>
          <span
            className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
              oiChg === null
                ? 'text-text-muted border-white/[0.06] bg-white/[0.02]'
                : oiChg >= 0
                  ? 'text-accent-green border-accent-green/25 bg-accent-green/[0.08]'
                  : 'text-accent-red border-accent-red/25 bg-accent-red/[0.08]'
            }`}
          >
            {oiChg !== null ? fmtPct(oiChg, 2) : loading ? '...' : 'N/A'}
          </span>
        </div>

        <div className="h-[48px] mt-2">
          {oiSeries.length >= 2 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={oiSeries} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={`oi-grad-${coin}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#d9a84e" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#d9a84e" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <Tooltip
                  content={
                    <DarkTooltip
                      labelFormatter={(p: any) =>
                        p?.time ? new Date(p.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
                      }
                      valueFormatter={(v: number) => fmtCompactUsd(v)}
                    />
                  }
                />
                <Area
                  type="monotone"
                  dataKey="val"
                  stroke="#d9a84e"
                  strokeWidth={1.6}
                  fill={`url(#oi-grad-${coin})`}
                  dot={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center font-mono text-[10px] text-text-muted">
              {loading ? 'Loading OI series...' : 'OI history unavailable'}
            </div>
          )}
        </div>
      </div>

      {/* 2. Taker Buy/Sell Ratio */}
      <div className="glass rounded-xl p-3.5 border border-white/[0.06] flex flex-col justify-between min-h-[126px]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="label-micro !text-[9px] text-text-muted">Taker Buy / Sell</div>
            <div className="font-mono text-[16px] font-semibold text-text-primary tabular-nums mt-1">
              {avgTaker !== null ? `${avgTaker.toFixed(3)}x` : '—'}
            </div>
          </div>
          <span
            className={`font-mono text-[9px] font-semibold px-1.5 py-0.5 rounded border uppercase tracking-[0.1em] ${
              takerBias === 'BUYERS'
                ? 'text-accent-green border-accent-green/25 bg-accent-green/[0.08]'
                : takerBias === 'SELLERS'
                  ? 'text-accent-red border-accent-red/25 bg-accent-red/[0.08]'
                  : 'text-text-secondary border-white/[0.08] bg-white/[0.03]'
            }`}
          >
            {takerBias || (loading ? '...' : 'N/A')}
          </span>
        </div>

        <div className="h-[48px] mt-2">
          {takerSeries.length >= 2 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={takerSeries} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.14)" />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  content={
                    <DarkTooltip
                      labelFormatter={(p: any) =>
                        p?.time ? new Date(p.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
                      }
                      valueFormatter={(_v: number, p: any) => `Ratio ${p.ratio.toFixed(3)}x`}
                    />
                  }
                />
                <Bar dataKey="delta" radius={[1.5, 1.5, 0, 0]} isAnimationActive={false}>
                  {takerSeries.map((entry: any, idx: number) => (
                    <Cell key={idx} fill={entry.delta >= 0 ? '#35d99a' : '#f4586f'} fillOpacity={0.85} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center font-mono text-[10px] text-text-muted">
              {loading ? 'Loading taker flow...' : 'Taker flow unavailable'}
            </div>
          )}
        </div>
      </div>

      {/* 3. Coinbase Premium Index */}
      <div className="glass rounded-xl p-3.5 border border-white/[0.06] flex flex-col justify-between min-h-[126px]">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="label-micro !text-[9px] text-text-muted">Coinbase Premium</div>
            <div
              className={`font-mono text-[16px] font-semibold tabular-nums mt-1 ${
                premBps === null
                  ? 'text-text-secondary'
                  : premBps > 0
                    ? 'text-accent-green'
                    : premBps < 0
                      ? 'text-accent-red'
                      : 'text-text-primary'
              }`}
            >
              {premBps !== null ? `${premBps > 0 ? '+' : ''}${premBps.toFixed(2)} bps` : '—'}
            </div>
          </div>
          <span
            className={`font-mono text-[9px] font-semibold px-1.5 py-0.5 rounded border uppercase tracking-[0.08em] ${
              cbPremium?.live
                ? premBps !== null && premBps > 5
                  ? 'text-accent-green border-accent-green/25 bg-accent-green/[0.08]'
                  : premBps !== null && premBps < -5
                    ? 'text-accent-red border-accent-red/25 bg-accent-red/[0.08]'
                    : 'text-accent-gold border-accent-gold/25 bg-accent-gold/[0.07]'
                : 'text-text-muted border-white/[0.07] bg-white/[0.03]'
            }`}
          >
            {cbPremium?.live ? (cbPremium?.signal === 'INSTITUTIONAL BID' ? 'US BID' : cbPremium?.signal || 'LIVE') : 'OFFLINE'}
          </span>
        </div>

        {/* Visual spread bar (-20..+20 bps) */}
        <div className="mt-2 space-y-2">
          <div className="relative h-2 rounded-full bg-white/[0.05] overflow-hidden">
            <span className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25" />
            {premBps !== null && (
              <div
                className={`absolute top-0 bottom-0 rounded-full ${premBps >= 0 ? 'bg-accent-green' : 'bg-accent-red'}`}
                style={{
                  left: premBps >= 0 ? '50%' : `${Math.max(0, 50 + (premBps / 25) * 50)}%`,
                  width: `${Math.min(50, Math.abs(premBps / 25) * 50)}%`,
                }}
              />
            )}
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-text-secondary tabular-nums">
            <span>CB {fmtExactLevel(cbPrice)}</span>
            <span>BN {fmtExactLevel(bnPrice)}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
