'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Activity } from 'lucide-react'
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from 'recharts'
import { getCVD } from '@/lib/api'

function num(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) ? v : 0
}

function fmtCompact(n: unknown): string {
  const v = Number(n)
  if (!Number.isFinite(v)) return '0'
  const abs = Math.abs(v)
  if (abs >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(1)
}

export default function CVDChart({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getCVD(symbol))
    } catch {}
    setLoading(false)
  }, [symbol])

  useEffect(() => {
    load()
    const i = setInterval(load, 5000)
    return () => clearInterval(i)
  }, [load])

  const series: any[] = Array.isArray(data?.cvd?.series) ? data.cvd.series : []
  const delta: any[] = Array.isArray(data?.cvd?.delta_profile) ? data.cvd.delta_profile : []
  const signal = data?.cvd?.signal

  const chartData = series.slice(-100).map((p: any) => {
    const ts = num(p?.time)
    const ms = ts > 1e12 ? ts : ts * 1000
    return {
      time: ms > 0 ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
      cvd: Number(num(p?.cvd).toFixed(2)),
    }
  })

  const deltaData = delta.map((d: any) => ({
    name: `B${d?.bin ?? ''}`,
    delta: Number(num(d?.net_delta).toFixed(2)),
    vol: Number(num(d?.volume).toFixed(2)),
  }))

  const div = String(signal?.divergence || 'none').toLowerCase()
  const strength = num(signal?.strength)

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">CVD — Cumulative Volume Delta</h3>
        </div>
        {signal && (
          <span
            className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border uppercase ${
              div === 'bullish'
                ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                : div === 'bearish'
                ? 'text-accent-red bg-accent-red/10 border-accent-red/25'
                : 'text-text-secondary bg-dark-800 border-white/[0.06]'
            }`}
          >
            {div === 'none' ? 'ALIGNED' : div}
          </span>
        )}
      </div>

      {loading && <div className="h-56 rounded-lg bg-dark-800/60 animate-pulse" />}

      {!loading && chartData.length === 0 && (
        <p className="text-text-secondary text-xs py-10 text-center">No CVD series available.</p>
      )}

      {!loading && chartData.length > 0 && (
        <>
          <div className="h-40">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 5, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" />
                <XAxis
                  dataKey="time"
                  tick={{ fill: '#5d6779', fontSize: 9, fontFamily: 'var(--font-mono)' }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                  tickLine={false}
                  minTickGap={40}
                />
                <YAxis
                  tick={{ fill: '#5d6779', fontSize: 9, fontFamily: 'var(--font-mono)' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={fmtCompact}
                  width={52}
                />
                <Tooltip
                  contentStyle={{
                    background: '#0d1017',
                    border: '1px solid rgba(217,168,78,0.35)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'var(--font-mono)',
                    color: '#e9ecf4',
                  }}
                  formatter={(v: any) => [fmtCompact(v), 'CVD']}
                />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.14)" />
                <Line
                  type="monotone"
                  dataKey="cvd"
                  stroke="#d9a84e"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {deltaData.length > 0 && (
            <>
              <div className="label-micro text-text-muted mt-3 mb-1">Net Delta Per Bucket</div>
              <div className="h-20">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={deltaData} margin={{ top: 2, right: 6, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#5d6779', fontSize: 8, fontFamily: 'var(--font-mono)' }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                      tickLine={false}
                      interval={3}
                    />
                    <YAxis
                      tick={{ fill: '#5d6779', fontSize: 8, fontFamily: 'var(--font-mono)' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={fmtCompact}
                      width={42}
                    />
                    <Tooltip
                      contentStyle={{
                        background: '#0d1017',
                        border: '1px solid rgba(217,168,78,0.35)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                        color: '#e9ecf4',
                      }}
                      formatter={(v: any) => [fmtCompact(v), 'Net Delta']}
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.14)" />
                    <Bar dataKey="delta" isAnimationActive={false} radius={[1, 1, 0, 0]}>
                      {deltaData.map((d, i) => (
                        <Cell key={i} fill={d.delta >= 0 ? '#35d99a' : '#f4586f'} />
                      ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </>
          )}

          {signal && (
            <p className="text-[11px] text-text-secondary mt-2 flex items-center justify-between gap-2">
              <span
                className={
                  div === 'bullish'
                    ? 'text-accent-green'
                    : div === 'bearish'
                    ? 'text-accent-red'
                    : 'text-text-secondary'
                }
              >
                {signal.message || 'Orderflow aligned with price'}
              </span>
              {strength > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-text-muted">
                  str {(strength * 100).toFixed(0)}%
                </span>
              )}
            </p>
          )}
        </>
      )}
    </div>
  )
}
