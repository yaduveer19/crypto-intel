'use client'
import React, { useEffect, useState } from 'react'
import { isFiniteNum } from './format'

export interface SessionItem {
  key: string
  label: string
  start_utc: number
  end_utc: number
  open?: boolean
  opens_in_h?: number | null
  centers?: string
  avg_vol_pct_7d?: number
}

export interface SessionTimelineProps {
  sessions: {
    is_weekend?: boolean
    time_utc?: string
    best_window_utc?: string
    overlaps?: Array<{ label?: string; name?: string; start_utc?: number; end_utc?: number } | string>
    sessions?: SessionItem[]
  } | null
}

const DEFAULT_SESSIONS: SessionItem[] = [
  { key: 'asia', label: 'Asia', start_utc: 0, end_utc: 9, centers: 'TKY / HKG / SGP' },
  { key: 'london', label: 'London', start_utc: 8, end_utc: 16, centers: 'LDN / FRA' },
  { key: 'ny', label: 'New York', start_utc: 13, end_utc: 21, centers: 'NYC / CHI' },
]

function isHourInSession(hour: number, start: number, end: number): boolean {
  if (start <= end) return hour >= start && hour < end
  return hour >= start || hour < end
}

export default function SessionTimeline({ sessions }: SessionTimelineProps) {
  const [utcHour, setUtcHour] = useState<number>(() => {
    const d = new Date()
    return d.getUTCHours() + d.getUTCMinutes() / 60
  })

  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date()
      setUtcHour(d.getUTCHours() + d.getUTCMinutes() / 60)
    }, 30000)
    return () => clearInterval(id)
  }, [])

  const rows = sessions?.sessions && sessions.sessions.length > 0 ? sessions.sessions : DEFAULT_SESSIONS
  const nowPct = (utcHour / 24) * 100
  const hh = String(Math.floor(utcHour)).padStart(2, '0')
  const mm = String(Math.floor((utcHour % 1) * 60)).padStart(2, '0')

  const sessionColor = (key: string) => {
    const k = key.toLowerCase()
    if (k.includes('asia') || k.includes('tokyo')) return 'bg-accent-blue/35 border-accent-blue/50'
    if (k.includes('london') || k.includes('eu')) return 'bg-accent-gold/30 border-accent-gold/55'
    return 'bg-accent-green/30 border-accent-green/50'
  }

  // Known high-liquidity overlap zones (UTC): Asia/LDN 08-09, LDN/NY 13-16
  const overlaps = [
    { label: 'LDN/ASIA', start: 8, end: 9 },
    { label: 'LDN/NY', start: 13, end: 16 },
  ]

  return (
    <div className="rounded-lg bg-dark-950/60 border border-white/[0.055] p-3">
      <div className="flex items-center justify-between mb-2.5">
        <span className="label-micro !text-[9px] text-text-secondary">24H Liquidity Clock (UTC)</span>
        <span className="font-mono text-[10px] text-accent-gold tabular-nums">
          {sessions?.is_weekend ? 'WKND · ' : ''}
          {hh}:{mm} UTC
        </span>
      </div>

      {/* Overlap bands header */}
      <div className="relative h-3 mb-1">
        {overlaps.map((o) => (
          <div
            key={o.label}
            className="absolute top-0 bottom-0 rounded-sm bg-accent-gold/15 border-x border-accent-gold/35 flex items-center justify-center overflow-hidden"
            style={{
              left: `${(o.start / 24) * 100}%`,
              width: `${((o.end - o.start) / 24) * 100}%`,
            }}
            title={`Overlap window: ${o.label} (${o.start}:00-${o.end}:00 UTC)`}
          >
            {o.end - o.start >= 2 && (
              <span className="font-mono text-[7px] text-accent-gold tracking-wider leading-none">
                {o.label}
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Session horizontal bars */}
      <div className="relative space-y-1.5 py-0.5">
        {/* Vertical gold NOW cursor */}
        <div
          className="pointer-events-none absolute top-0 bottom-0 z-10 w-[1.5px] bg-accent-gold shadow-[0_0_8px_rgba(217,168,78,0.85)]"
          style={{ left: `${nowPct}%` }}
        >
          <span className="absolute -top-1 -left-[3px] w-[7px] h-[7px] rotate-45 bg-accent-gold" />
        </div>

        {rows.map((s) => {
          const open = s.open !== undefined ? s.open : isHourInSession(utcHour, s.start_utc, s.end_utc)
          const segments =
            s.start_utc <= s.end_utc
              ? [{ left: s.start_utc, width: s.end_utc - s.start_utc }]
              : [
                  { left: s.start_utc, width: 24 - s.start_utc },
                  { left: 0, width: s.end_utc },
                ]

          return (
            <div key={s.key} className="space-y-0.5">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <div className="flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${open ? 'bg-accent-green' : 'bg-dark-500'}`} />
                  <span className={open ? 'text-text-primary font-semibold' : 'text-text-secondary'}>
                    {s.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 tabular-nums">
                  {isFiniteNum(s.avg_vol_pct_7d) && (
                    <span className="text-[9px] text-accent-gold">RV {s.avg_vol_pct_7d.toFixed(1)}%</span>
                  )}
                  <span className={`text-[9px] uppercase ${open ? 'text-accent-green' : 'text-text-muted'}`}>
                    {open ? 'OPEN' : s.opens_in_h != null ? `${s.opens_in_h}h` : 'CLOSED'}
                  </span>
                </div>
              </div>
              <div className="relative h-2.5 rounded bg-white/[0.04] overflow-hidden">
                {segments.map((seg, i) => (
                  <div
                    key={i}
                    className={`absolute top-0 bottom-0 rounded-sm border ${sessionColor(s.key)} ${open ? 'opacity-100' : 'opacity-45'}`}
                    style={{
                      left: `${(seg.left / 24) * 100}%`,
                      width: `${(seg.width / 24) * 100}%`,
                    }}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Hour ticks */}
      <div className="flex justify-between mt-1.5 font-mono text-[8.5px] text-text-muted tabular-nums">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>

      {sessions?.best_window_utc && (
        <div className="mt-2 pt-2 border-t border-white/[0.05] flex items-center justify-between text-[10px] font-mono">
          <span className="text-text-muted uppercase tracking-[0.1em]">Best Window</span>
          <span className="text-accent-gold">{sessions.best_window_utc}</span>
        </div>
      )}
    </div>
  )
}
