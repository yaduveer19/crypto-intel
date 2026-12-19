'use client'
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { CandlestickChart as CandleIcon } from 'lucide-react'
import { getKlines, getVolumeProfile } from '@/lib/api'

const W = 780
const H = 350
const PAD = { top: 14, right: 16, bottom: 26, left: 66 }
const TOOLTIP_W = 148
const TOOLTIP_H = 88

function toSec(ts: unknown): number | null {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return null
  return n > 1e12 ? Math.floor(n / 1000) : n
}

function fmtPrice(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1000) return v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (v >= 10) return v.toFixed(2)
  return v.toFixed(4)
}

function fmtAxisPrice(v: number): string {
  if (!Number.isFinite(v)) return '—'
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 })
  if (v >= 10) return v.toFixed(2)
  return v.toFixed(3)
}

function fmtVol(n: unknown): string {
  const v = Number(n)
  if (n == null || !Number.isFinite(v)) return '—'
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(1)
}

export default function CandlestickChart({
  symbol,
  exchange,
  timeframe = '5m',
}: {
  symbol: string
  exchange?: string
  timeframe?: string
}) {
  const [mounted, setMounted] = useState(false)
  const [klines, setKlines] = useState<any[]>([])
  const [vwapLine, setVwapLine] = useState<any[]>([])
  const [sessionVwap, setSessionVwap] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const reqIdRef = useRef(0)

  useEffect(() => { setMounted(true) }, [])

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current

    // Fetch klines immediately without blocking on volume profile
    const klinesTask = (async () => {
      let bars: any[] = []
      try {
        const k = await getKlines(symbol, exchange, timeframe, 120)
        bars = Array.isArray(k?.klines) ? k.klines : []
      } catch {
        bars = []
      }
      if (bars.length === 0 && exchange) {
        try {
          const fallback = await getKlines(symbol, undefined, timeframe, 120)
          bars = Array.isArray(fallback?.klines) ? fallback.klines : []
        } catch {
          bars = []
        }
      }
      if (reqId !== reqIdRef.current) return
      if (bars.length > 0) setKlines(bars)
      setLoading(false)
    })()

    const vpTask = (async () => {
      try {
        const vp = await getVolumeProfile(symbol)
        if (reqId !== reqIdRef.current) return
        setVwapLine(Array.isArray(vp?.vwap_line) ? vp.vwap_line : [])
        const sv = Number(vp?.vwap)
        setSessionVwap(Number.isFinite(sv) && sv > 0 ? sv : null)
      } catch {
        // keep previous VWAP
      }
    })()

    await Promise.allSettled([klinesTask, vpTask])
    if (reqId === reqIdRef.current) setLoading(false)
  }, [symbol, exchange, timeframe])

  useEffect(() => {
    setKlines([])
    setLoading(true)
    load()
    const i = setInterval(load, 15000)
    return () => {
      reqIdRef.current++
      clearInterval(i)
    }
  }, [load])

  const view = useMemo(() => {
    const bars = klines
      .slice(-80)
      .filter(
        (k: any) =>
          k != null &&
          Number.isFinite(Number(k.open)) &&
          Number.isFinite(Number(k.high)) &&
          Number.isFinite(Number(k.low)) &&
          Number.isFinite(Number(k.close))
      )
    if (!bars.length) return null

    let min = Infinity
    let max = -Infinity
    let maxVol = 0
    for (const k of bars) {
      min = Math.min(min, Number(k.low))
      max = Math.max(max, Number(k.high))
      maxVol = Math.max(maxVol, Number(k.volume) || 0)
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null

    const range = max - min || max * 0.005 || 1
    const yMin = min - range * 0.08
    const yMax = max + range * 0.08
    const plotW = W - PAD.left - PAD.right
    const plotH = H - PAD.top - PAD.bottom
    const volH = plotH * 0.16
    const step = plotW / bars.length
    const y = (v: number) => PAD.top + ((yMax - v) / (yMax - yMin)) * plotH

    // Build timestamp-indexed VWAP points (never blind-index vwap[i] onto candles[i])
    const vwapMap = new Map<number, number>()
    const vwapSorted: Array<{ ts: number; vwap: number }> = []
    for (const pt of vwapLine) {
      const ts = toSec(pt?.time)
      const v = Number(pt?.vwap)
      if (ts != null && Number.isFinite(v) && v > 0) {
        vwapMap.set(ts, v)
        vwapSorted.push({ ts, vwap: v })
      }
    }
    vwapSorted.sort((a, b) => a.ts - b.ts)

    const tfSeconds =
      timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : timeframe === '15m' ? 900 : timeframe === '1h' ? 3600 : 300
    const matchTolerance = Math.max(tfSeconds, 600)

    const findNearestVwap = (tsSec: number | null): number | null => {
      if (tsSec == null || vwapSorted.length === 0) return null
      const exact = vwapMap.get(tsSec)
      if (exact != null) return exact
      // binary search nearest
      let lo = 0
      let hi = vwapSorted.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (vwapSorted[mid].ts < tsSec) lo = mid + 1
        else hi = mid
      }
      let best = vwapSorted[lo]
      if (lo > 0 && Math.abs(vwapSorted[lo - 1].ts - tsSec) < Math.abs(best.ts - tsSec)) {
        best = vwapSorted[lo - 1]
      }
      return Math.abs(best.ts - tsSec) <= matchTolerance ? best.vwap : null
    }

    const candles = bars.map((k: any, i: number) => {
      const open = Number(k.open)
      const high = Number(k.high)
      const low = Number(k.low)
      const close = Number(k.close)
      const volume = Number(k.volume) || 0
      const up = close >= open
      const x = PAD.left + i * step + step / 2
      const tsSec = toSec(k.time)
      const vwapVal = findNearestVwap(tsSec)

      return {
        i,
        x,
        up,
        hy: y(high),
        ly: y(low),
        bodyTop: y(Math.max(open, close)),
        bodyH: Math.max(Math.abs(y(open) - y(close)), 1.5),
        candleW: Math.max(step * 0.64, 2.5),
        volBarH: maxVol > 0 ? (volume / maxVol) * volH : 0,
        open,
        close,
        high,
        low,
        volume,
        tsSec,
        vwapVal,
        timeLabel: tsSec
          ? new Date(tsSec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : `Bar ${i + 1}`,
      }
    })

    const matchedVwapSegments: string[] = []
    let currentSeg: string[] = []
    for (const c of candles) {
      if (c.vwapVal != null && c.vwapVal >= yMin && c.vwapVal <= yMax) {
        currentSeg.push(`${c.x.toFixed(1)},${y(c.vwapVal).toFixed(1)}`)
      } else if (currentSeg.length > 0) {
        if (currentSeg.length > 1) matchedVwapSegments.push(currentSeg.join(' '))
        currentSeg = []
      }
    }
    if (currentSeg.length > 1) matchedVwapSegments.push(currentSeg.join(' '))

    const showSessionVwapLine =
      matchedVwapSegments.length === 0 && sessionVwap != null && sessionVwap >= yMin && sessionVwap <= yMax

    const gridLines = []
    const ticks = 5
    for (let i = 0; i <= ticks; i++) {
      const val = yMax - ((yMax - yMin) * i) / ticks
      gridLines.push({ y: y(val), label: fmtAxisPrice(val) })
    }

    const xTicks = []
    const xStep = Math.max(1, Math.floor(candles.length / 6))
    for (let i = 0; i < candles.length; i += xStep) {
      xTicks.push({ x: candles[i].x, label: candles[i].timeLabel })
    }

    const lastCandle = candles[candles.length - 1]
    const firstCandle = candles[0]
    const changePct = firstCandle.open > 0 ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100 : 0

    return {
      candles,
      matchedVwapSegments,
      showSessionVwapLine,
      sessionVwapY: sessionVwap != null ? y(sessionVwap) : null,
      gridLines,
      xTicks,
      plotH,
      step,
      lastCandle,
      changePct,
    }
  }, [klines, vwapLine, sessionVwap, timeframe])

  const hover = view && hoverIdx != null ? view.candles[hoverIdx] : null
  const tooltipX = hover
    ? hover.x + TOOLTIP_W + 14 > W - PAD.right
      ? hover.x - TOOLTIP_W - 10
      : hover.x + 10
    : 0

  if (!mounted || loading) {
    return (
      <div className="glass rounded-xl p-4 border border-white/[0.065]">
        <div className="flex items-center gap-2 mb-3">
          <CandleIcon className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">
            {symbol.replace('USDT', '')}/USDT · {timeframe}
          </h3>
        </div>
        <div className="h-[310px] rounded-lg bg-dark-800/60 animate-pulse" />
      </div>
    )
  }

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <div className="flex items-center gap-2.5">
          <CandleIcon className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">
            {symbol.replace('USDT', '')}/USDT
          </h3>
          {view?.lastCandle && (
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
              <span className="text-text-primary font-semibold">{fmtPrice(view.lastCandle.close)}</span>
              <span className={view.changePct >= 0 ? 'text-accent-green' : 'text-accent-red'}>
                {view.changePct >= 0 ? '+' : ''}
                {view.changePct.toFixed(2)}%
              </span>
            </div>
          )}
        </div>
        <div className="text-[10px] font-mono text-text-muted uppercase">
          {exchange || 'binance'} · {timeframe} ·{' '}
          {view?.matchedVwapSegments.length ? 'VWAP aligned' : view?.showSessionVwapLine ? 'Session VWAP' : 'OHLC'}
        </div>
      </div>

      {!view ? (
        <p className="text-text-secondary text-xs py-12 text-center">No kline data available.</p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            height={H}
            preserveAspectRatio="xMidYMid meet"
            style={{ aspectRatio: `${W} / ${H}` }}
            className="w-full h-auto block select-none"
            data-chart="candlestick"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Gridlines */}
            {view.gridLines.map((g, i) => (
              <g key={i}>
                <line
                  x1={PAD.left}
                  x2={W - PAD.right}
                  y1={g.y}
                  y2={g.y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={g.y + 3}
                  textAnchor="end"
                  fill="#5d6779"
                  fontSize={9}
                  fontFamily="var(--font-mono), monospace"
                >
                  {g.label}
                </text>
              </g>
            ))}

            {/* X-axis timestamps */}
            {view.xTicks.map((t, i) => (
              <text
                key={i}
                x={t.x}
                y={H - 6}
                textAnchor="middle"
                fill="#5d6779"
                fontSize={9}
                fontFamily="var(--font-mono), monospace"
              >
                {t.label}
              </text>
            ))}

            {/* Volume histogram */}
            {view.candles.map((c) => (
              <rect
                key={`v-${c.i}`}
                x={c.x - c.candleW / 2}
                y={H - PAD.bottom - c.volBarH}
                width={c.candleW}
                height={c.volBarH}
                fill={c.up ? 'rgba(53,217,154,0.16)' : 'rgba(244,88,111,0.16)'}
              />
            ))}

            {/* Session VWAP reference line fallback */}
            {view.showSessionVwapLine && view.sessionVwapY != null && (
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={view.sessionVwapY}
                y2={view.sessionVwapY}
                stroke="#d9a84e"
                strokeWidth={1.2}
                strokeDasharray="4 4"
                opacity={0.8}
              />
            )}

            {/* Timestamp-matched VWAP segments */}
            {view.matchedVwapSegments.map((pts, i) => (
              <polyline
                key={`vwap-${i}`}
                points={pts}
                fill="none"
                stroke="#d9a84e"
                strokeWidth={1.5}
                strokeLinejoin="round"
                opacity={0.92}
              />
            ))}

            {/* Candles + full-column hover hitbox (dojis always hoverable) */}
            {view.candles.map((c) => (
              <g key={c.i}>
                <line
                  x1={c.x}
                  x2={c.x}
                  y1={c.hy}
                  y2={c.ly}
                  stroke={c.up ? '#35d99a' : '#f4586f'}
                  strokeWidth={1.2}
                />
                <rect
                  x={c.x - c.candleW / 2}
                  y={c.bodyTop}
                  width={c.candleW}
                  height={c.bodyH}
                  fill={c.up ? '#35d99a' : '#f4586f'}
                  rx={0.5}
                />
                <rect
                  x={c.x - view.step / 2}
                  y={PAD.top}
                  width={view.step}
                  height={view.plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(c.i)}
                />
              </g>
            ))}

            {/* Crosshair & edge-safe tooltip */}
            {hover && (
              <g pointerEvents="none">
                <line
                  x1={hover.x}
                  x2={hover.x}
                  y1={PAD.top}
                  y2={H - PAD.bottom}
                  stroke="rgba(217,168,78,0.4)"
                  strokeDasharray="2 2"
                />
                <rect
                  x={tooltipX}
                  y={PAD.top}
                  width={TOOLTIP_W}
                  height={TOOLTIP_H}
                  rx={6}
                  fill="#0d1017"
                  stroke="rgba(217,168,78,0.35)"
                  strokeWidth={1}
                />
                <text
                  x={tooltipX + 10}
                  y={PAD.top + 15}
                  fill="#d9a84e"
                  fontSize={9.5}
                  fontWeight={600}
                  fontFamily="var(--font-mono), monospace"
                >
                  {hover.timeLabel}
                </text>
                <text x={tooltipX + 10} y={PAD.top + 29} fill="#9aa3b8" fontSize={9.5} fontFamily="var(--font-mono), monospace">
                  O <tspan fill="#e9ecf4">{fmtPrice(hover.open)}</tspan>
                </text>
                <text x={tooltipX + 10} y={PAD.top + 42} fill="#9aa3b8" fontSize={9.5} fontFamily="var(--font-mono), monospace">
                  H <tspan fill="#e9ecf4">{fmtPrice(hover.high)}</tspan>
                </text>
                <text x={tooltipX + 10} y={PAD.top + 55} fill="#9aa3b8" fontSize={9.5} fontFamily="var(--font-mono), monospace">
                  L <tspan fill="#e9ecf4">{fmtPrice(hover.low)}</tspan>
                </text>
                <text x={tooltipX + 10} y={PAD.top + 68} fill="#9aa3b8" fontSize={9.5} fontFamily="var(--font-mono), monospace">
                  C{' '}
                  <tspan fill={hover.up ? '#35d99a' : '#f4586f'} fontWeight={600}>
                    {fmtPrice(hover.close)}
                  </tspan>
                </text>
                <text x={tooltipX + 10} y={PAD.top + 81} fill="#9aa3b8" fontSize={9.5} fontFamily="var(--font-mono), monospace">
                  V <tspan fill="#e9ecf4">{fmtVol(hover.volume)}</tspan>
                </text>
              </g>
            )}
          </svg>

          <div className="flex items-center gap-4 text-[10px] font-mono text-text-muted mt-2">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-[2px] bg-accent-green" /> Bullish
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-[2px] bg-accent-red" /> Bearish
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 bg-accent-gold" /> VWAP
            </span>
          </div>
        </>
      )}
    </div>
  )
}
