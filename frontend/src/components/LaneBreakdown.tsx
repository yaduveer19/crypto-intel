'use client'
import React, { useState } from 'react'
import { Activity, ChevronDown, ChevronUp, Globe, Newspaper, Waves } from 'lucide-react'
import { clamp, isFiniteNum } from './dashboard/format'

export interface LaneItem {
  lane: string
  bias?: string
  tier?: string
  score?: number | null
  state?: string
  label?: string
  signals?: string[]
  data?: Record<string, any>
}

interface Props {
  lanes?: LaneItem[]
  loading?: boolean
}

function normalizeLane(raw: string): { code: string; name: string; Icon: React.ComponentType<{ className?: string }> } {
  const k = (raw || '').toLowerCase()
  if (k.startsWith('tech')) return { code: 'TECH', name: 'Technical', Icon: Activity }
  if (k.startsWith('flow') || k.startsWith('deriv')) return { code: 'FLOW', name: 'Orderflow', Icon: Waves }
  if (k.startsWith('narr') || k.startsWith('news')) return { code: 'NARR', name: 'Narrative', Icon: Newspaper }
  if (k.startsWith('macro')) return { code: 'MACRO', name: 'Macro', Icon: Globe }
  return { code: raw.slice(0, 5).toUpperCase() || 'LANE', name: raw || 'Lane', Icon: Activity }
}

function signedScore(lane: LaneItem): number {
  if (isFiniteNum(lane.score)) return clamp(lane.score, -1, 1)
  const b = (lane.bias || '').toUpperCase()
  const t = (lane.tier || '').toUpperCase()
  const mag = t === 'HIGH' ? 0.85 : t === 'MOD' ? 0.55 : 0.3
  if (b === 'BULL') return mag
  if (b === 'BEAR') return -mag
  return 0
}

export default function LaneBreakdown({ lanes, loading }: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const toggle = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))

  if (loading) {
    return (
      <div className="glass rounded-xl p-4 border border-white/[0.06] animate-pulse space-y-2.5">
        <div className="h-4 w-32 rounded bg-white/[0.06]" />
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-12 rounded-lg bg-white/[0.04]" />
        ))}
      </div>
    )
  }

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between mb-3">
        <div>
          <div className="label-micro !text-[9px] text-text-muted">4-Lane Consensus</div>
          <h3 className="text-[13px] font-semibold text-text-primary mt-1">Signed Factor Breakdown</h3>
        </div>
        <div className="font-mono text-[9.5px] text-text-muted flex items-center gap-2">
          <span className="text-accent-red">-1.0</span>
          <span>0</span>
          <span className="text-accent-green">+1.0</span>
        </div>
      </div>

      {!lanes || lanes.length === 0 ? (
        <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] p-4 font-mono text-xs text-text-muted text-center">
          Awaiting lane factor telemetry...
        </div>
      ) : (
        <div className="space-y-2">
          {lanes.map((lane, i) => {
            const meta = normalizeLane(lane.lane)
            const Icon = meta.Icon
            const score = signedScore(lane)
            const isOpen = !!expanded[meta.code + i]
            const hasDetails = (lane.signals && lane.signals.length > 0) || (lane.data && Object.keys(lane.data).length > 0)
            const biasUpper = (lane.bias || (score > 0.1 ? 'BULL' : score < -0.1 ? 'BEAR' : 'NEUTRAL')).toUpperCase()

            const badgeClass =
              biasUpper === 'BULL'
                ? 'text-accent-green border-accent-green/25 bg-accent-green/[0.08]'
                : biasUpper === 'BEAR'
                  ? 'text-accent-red border-accent-red/25 bg-accent-red/[0.08]'
                  : 'text-accent-gold border-accent-gold/25 bg-accent-gold/[0.07]'

            return (
              <div
                key={`${meta.code}-${i}`}
                className="rounded-lg bg-dark-950/60 border border-white/[0.055] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => hasDetails && toggle(meta.code + i)}
                  className={`w-full px-3 py-2.5 flex items-center gap-3 text-left ${
                    hasDetails ? 'hover:bg-white/[0.025] cursor-pointer' : 'cursor-default'
                  }`}
                >
                  {/* Lane code & icon */}
                  <div className="w-20 shrink-0 flex items-center gap-2">
                    <Icon className="w-3.5 h-3.5 text-text-secondary shrink-0" />
                    <span className="font-mono text-[11px] font-semibold text-text-primary tracking-wide">
                      {meta.code}
                    </span>
                  </div>

                  {/* Signed horizontal bar centered at 0 */}
                  <div className="flex-1 min-w-[72px]">
                    <div className="relative h-2 rounded-full bg-white/[0.05] overflow-hidden">
                      <span className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25" />
                      {score !== 0 && (
                        <div
                          className={`absolute top-0 bottom-0 rounded-full transition-all ${
                            score > 0 ? 'bg-accent-green' : 'bg-accent-red'
                          }`}
                          style={{
                            left: score > 0 ? '50%' : `${50 + score * 50}%`,
                            width: `${Math.abs(score) * 50}%`,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Score */}
                  <span
                    className={`w-10 text-right font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                      score > 0 ? 'text-accent-green' : score < 0 ? 'text-accent-red' : 'text-text-secondary'
                    }`}
                  >
                    {score > 0 ? '+' : ''}
                    {score.toFixed(2)}
                  </span>

                  {/* Bias + Tier pill */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`font-mono text-[9px] font-semibold uppercase tracking-[0.08em] px-1.5 py-0.5 rounded border ${badgeClass}`}>
                      {biasUpper}
                    </span>
                    {lane.tier && (
                      <span className="hidden sm:inline font-mono text-[9px] text-text-muted uppercase">
                        {lane.tier}
                      </span>
                    )}
                    {hasDetails && (
                      <span className="text-text-muted">
                        {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </span>
                    )}
                  </div>
                </button>

                {/* Expandable catalyst details */}
                {isOpen && hasDetails && (
                  <div className="px-3 pb-2.5 pt-1 border-t border-white/[0.045] space-y-2">
                    {lane.signals && lane.signals.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {lane.signals.map((sig, j) => (
                          <span
                            key={j}
                            className="font-mono text-[10px] text-text-secondary bg-white/[0.04] border border-white/[0.06] px-2 py-0.5 rounded"
                          >
                            {sig}
                          </span>
                        ))}
                      </div>
                    )}
                    {lane.data && Object.keys(lane.data).length > 0 && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-text-muted">
                        {Object.entries(lane.data)
                          .slice(0, 6)
                          .map(([k, v]) => (
                            <span key={k}>
                              {k}:{' '}
                              <span className="text-text-secondary">
                                {typeof v === 'number' && Number.isFinite(v)
                                  ? v.toFixed(Math.abs(v) < 1 ? 3 : 2)
                                  : String(v ?? '—')}
                              </span>
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
