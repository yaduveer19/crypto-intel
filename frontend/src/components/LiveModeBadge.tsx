'use client'
import React, { useEffect, useState } from 'react'
import { getMode } from '@/lib/api'

export interface LiveModeBadgeProps {
  live?: boolean
  source?: 'ws' | 'rest' | 'sim' | 'live' | string
  latencyMs?: number | null
}

export default function LiveModeBadge({ live: liveOverride, source, latencyMs }: LiveModeBadgeProps) {
  const [mode, setMode] = useState<string | null>(null)

  useEffect(() => {
    if (liveOverride !== undefined && source) return
    let cancelled = false
    const load = async () => {
      try {
        const r = await getMode()
        if (!cancelled && r?.mode) setMode(String(r.mode))
      } catch {}
    }
    load()
    const i = setInterval(load, 15000)
    return () => { cancelled = true; clearInterval(i) }
  }, [liveOverride, source])

  const normalizedSource = source?.toLowerCase()
  const isLive = liveOverride !== undefined ? liveOverride : mode === 'live'
  if (liveOverride === undefined && !source && !mode) return null

  let label = 'SIM'
  let dotClass = 'bg-accent-gold'
  let pillClass = 'bg-dark-800/90 text-accent-gold border-accent-gold/30'

  if (normalizedSource === 'ws' || (isLive && !normalizedSource)) {
    label = normalizedSource === 'ws' ? 'WS LIVE' : 'LIVE'
    dotClass = 'bg-accent-green animate-pulse-dot'
    pillClass = 'bg-dark-800/90 text-text-primary border-white/[0.10]'
  } else if (normalizedSource === 'rest') {
    label = 'REST'
    dotClass = 'bg-accent-gold'
    pillClass = 'bg-dark-800/90 text-text-secondary border-accent-gold/25'
  } else if (normalizedSource === 'live') {
    label = 'LIVE'
    dotClass = 'bg-accent-green animate-pulse-dot'
    pillClass = 'bg-dark-800/90 text-text-primary border-white/[0.10]'
  }

  return (
    <span
      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border font-mono text-[10px] font-semibold tracking-[0.14em] uppercase tabular-nums ${pillClass}`}
      title={latencyMs != null ? `Feed latency: ${Math.round(latencyMs)}ms` : `Feed mode: ${label}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
      <span>{label}</span>
      {latencyMs != null && Number.isFinite(latencyMs) && (
        <span className="text-text-muted border-l border-white/[0.08] pl-1.5 tracking-normal">
          {Math.round(latencyMs)}ms
        </span>
      )}
    </span>
  )
}
