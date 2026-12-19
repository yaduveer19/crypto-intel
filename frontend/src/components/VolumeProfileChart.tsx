'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { BarChart3 } from 'lucide-react'
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from 'recharts'
import { getVolumeProfile } from '@/lib/api'

function num(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) ? v : 0
}

function computePriceDecimals(levels: any[]): number {
  const prices = levels
    .map((l) => Number(l?.price))
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b)

  let minStep = Infinity
  for (let i = 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1]
    if (diff > 1e-9 && diff < minStep) minStep = diff
  }

  if (Number.isFinite(minStep)) {
    if (minStep < 0.01) return 4
    if (minStep < 0.1) return 3
    if (minStep < 1) return 2
    if (minStep < 10) return 1
  }
  const sample = prices[prices.length - 1] ?? 0
  return sample >= 1000 ? 0 : sample >= 10 ? 2 : 3
}

function fmtPrice(n: unknown, decimals?: number): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  const d = decimals != null ? decimals : v >= 1000 ? 2 : v >= 10 ? 2 : 3
  return v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })
}

function fmtVol(n: unknown): string {
  const v = Number(n)
  if (!Number.isFinite(v)) return '0'
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(1)
}

export default function VolumeProfileChart({ symbol }: { symbol: string }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getVolumeProfile(symbol))
    } catch {}
    setLoading(false)
  }, [symbol])

  useEffect(() => {
    load()
    const i = setInterval(load, 10000)
    return () => clearInterval(i)
  }, [load])

  const levels: any[] = Array.isArray(data?.levels) ? data.levels : []
  const poc = data?.poc != null && Number.isFinite(Number(data.poc)) ? Number(data.poc) : null
  const va = data?.value_area
  const vwap = data?.vwap != null && Number.isFinite(Number(data.vwap)) ? Number(data.vwap) : null
  const vwapLine: any[] = (Array.isArray(data?.vwap_line) ? data.vwap_line : []).filter((p: any) =>
    Number.isFinite(Number(p?.vwap))
  )

  const maxVol = Math.max(...levels.map((l: any) => num(l?.volume)), 1e-9)
  const priceDecimals = computePriceDecimals(levels)

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Volume Profile & VWAP</h3>
        </div>
        <div className="text-[10px] font-mono tabular-nums text-text-muted flex items-center gap-3">
          <span>
            POC <span className="text-accent-gold font-semibold">{poc != null ? fmtPrice(poc, priceDecimals) : '—'}</span>
          </span>
          {vwap != null && (
            <span>
              VWAP <span className="text-accent-blue font-semibold">{fmtPrice(vwap, priceDecimals)}</span>
            </span>
          )}
        </div>
      </div>

      {loading && <div className="h-60 rounded-lg bg-dark-800/60 animate-pulse" />}

      {!loading && levels.length === 0 && (
        <p className="text-text-secondary text-xs py-10 text-center">No volume profile available.</p>
      )}

      {!loading && levels.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Horizontal profile */}
          <div>
            {va?.high != null && va?.low != null && (
              <div className="label-micro text-text-muted mb-1.5 font-mono">
                VA {fmtPrice(va.low, priceDecimals)} – {fmtPrice(va.high, priceDecimals)}
              </div>
            )}
            <div className="space-y-[2px] max-h-64 overflow-y-auto pr-1">
              {levels
                .slice()
                .reverse()
                .map((l: any, i: number) => {
                  const vol = num(l?.volume)
                  const price = num(l?.price)
                  const buyPct = Number.isFinite(Number(l?.buy_pct)) ? Number(l.buy_pct) : null
                  const inVA =
                    va?.high != null && va?.low != null && price >= Number(va.low) && price <= Number(va.high)
                  const isPOC = poc != null && Math.abs(price - poc) < 1e-6
                  return (
                    <div
                      key={`${price}-${i}`}
                      className={`flex items-center gap-1.5 text-[10px] font-mono tabular-nums py-[1.5px] px-1 rounded-sm ${
                        isPOC ? 'bg-accent-gold/15 border border-accent-gold/30' : ''
                      }`}
                    >
                      <span className={`min-w-[4.5rem] text-right whitespace-nowrap ${isPOC ? 'text-accent-gold font-semibold' : 'text-text-secondary'}`}>
                        {fmtPrice(price, priceDecimals)}
                      </span>
                      <div className="flex-1 h-2 bg-dark-800 rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm ${
                            isPOC
                              ? 'bg-accent-gold/80'
                              : inVA
                              ? buyPct != null && buyPct >= 50
                                ? 'bg-accent-green/65'
                                : 'bg-accent-red/65'
                              : 'bg-dark-500'
                          }`}
                          style={{ width: `${(vol / maxVol) * 100}%` }}
                        />
                      </div>
                      <span className="w-9 text-right text-text-muted">{fmtVol(vol)}</span>
                      <span
                        className={`w-8 text-right text-[9px] ${
                          buyPct == null
                            ? 'text-text-muted'
                            : buyPct >= 50
                            ? 'text-accent-green'
                            : 'text-accent-red'
                        }`}
                      >
                        {buyPct != null ? `${buyPct.toFixed(0)}%B` : '—'}
                      </span>
                    </div>
                  )
                })}
            </div>
          </div>

          {/* Session VWAP line */}
          <div>
            <div className="label-micro text-text-muted mb-1.5">Session VWAP</div>
            <div className="h-64">
              {vwapLine.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={vwapLine} margin={{ top: 5, right: 6, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: '#5d6779', fontSize: 8, fontFamily: 'var(--font-mono)' }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                      tickLine={false}
                      tickFormatter={(t) => {
                        const n = num(t)
                        const ms = n > 1e12 ? n : n * 1000
                        return ms > 0 ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
                      }}
                      minTickGap={32}
                    />
                    <YAxis
                      tick={{ fill: '#5d6779', fontSize: 8, fontFamily: 'var(--font-mono)' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => fmtPrice(v, priceDecimals)}
                      width={58}
                      domain={['auto', 'auto']}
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
                      labelFormatter={(t) => {
                        const n = num(t)
                        const ms = n > 1e12 ? n : n * 1000
                        return ms > 0 ? new Date(ms).toLocaleTimeString() : '—'
                      }}
                      formatter={(v: any) => [fmtPrice(v, priceDecimals), 'VWAP']}
                    />
                    <Line
                      type="monotone"
                      dataKey="vwap"
                      stroke="#5b9dff"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                    {poc != null && (
                      <ReferenceLine y={poc} stroke="#d9a84e" strokeDasharray="4 4" strokeOpacity={0.85} />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-text-muted">
                  No VWAP series
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
