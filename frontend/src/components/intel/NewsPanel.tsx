'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Newspaper, Calendar } from 'lucide-react'
import { getIntelNews } from '@/lib/api'

function severityBadge(sev: string | undefined): string {
  const s = String(sev || '').toLowerCase()
  if (s === 'high') return 'bg-accent-red/15 text-accent-red border-accent-red/30'
  if (s === 'med' || s === 'medium') return 'bg-accent-gold/15 text-accent-gold border-accent-gold/30'
  return 'bg-dark-800 text-text-muted border-white/[0.08]'
}

function sentimentMeta(score: unknown): { label: string; cls: string } | null {
  const n = Number(score)
  if (score == null || !Number.isFinite(n)) return null
  if (n > 0.1) return { label: `BULL +${n.toFixed(1)}`, cls: 'bg-accent-green/10 text-accent-green border-accent-green/25' }
  if (n < -0.1) return { label: `BEAR ${n.toFixed(1)}`, cls: 'bg-accent-red/10 text-accent-red border-accent-red/25' }
  return { label: 'NEUTRAL', cls: 'bg-dark-800 text-text-muted border-white/[0.08]' }
}

export default function NewsPanel() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'news' | 'calendar'>('news')

  const load = useCallback(async () => {
    try {
      setData(await getIntelNews())
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const i = setInterval(load, 180000)
    return () => clearInterval(i)
  }, [load])

  const fng = data?.fear_greed
  const fngVal = fng && Number.isFinite(Number(fng.value)) ? Number(fng.value) : null
  const fngColor =
    fngVal == null
      ? 'text-text-secondary'
      : fngVal >= 60
      ? 'text-accent-green'
      : fngVal <= 40
      ? 'text-accent-red'
      : 'text-accent-gold'

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Newspaper className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">Macro & Whale News</h3>
        </div>
        <div className="flex items-center bg-dark-900/80 border border-white/[0.07] rounded-lg p-0.5 text-[10px] font-mono">
          <button
            onClick={() => setTab('news')}
            className={`px-2 py-1 rounded transition ${
              tab === 'news'
                ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                : 'text-text-secondary hover:text-text-primary border border-transparent'
            }`}
          >
            News
          </button>
          <button
            onClick={() => setTab('calendar')}
            className={`px-2 py-1 rounded transition flex items-center gap-1 ${
              tab === 'calendar'
                ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                : 'text-text-secondary hover:text-text-primary border border-transparent'
            }`}
          >
            <Calendar className="w-2.5 h-2.5" />
            Cal {data?.high_impact_count ? `(${data.high_impact_count})` : ''}
          </button>
        </div>
      </div>

      {/* Fear & Greed strip */}
      {fng && fngVal != null && (
        <div className="flex items-center justify-between bg-dark-850/80 border border-white/[0.06] rounded-lg px-3 py-2 mb-3">
          <div>
            <div className="label-micro text-text-muted flex items-center gap-1.5">
              Fear & Greed
              {fng.live === false && <span className="text-[8px] text-accent-yellow">FALLBACK</span>}
            </div>
            <div className={`text-lg font-bold font-mono tabular-nums ${fngColor}`}>{fngVal}</div>
          </div>
          <div className="flex-1 mx-3 h-1.5 bg-dark-700 rounded-full overflow-hidden relative">
            <div
              className="absolute inset-0 bg-gradient-to-r from-accent-red via-accent-gold to-accent-green opacity-35"
            />
            <div
              className={`absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border-2 border-dark-900 ${
                fngVal >= 60 ? 'bg-accent-green' : fngVal <= 40 ? 'bg-accent-red' : 'bg-accent-gold'
              }`}
              style={{ left: `calc(${Math.min(100, Math.max(0, fngVal))}% - 5px)` }}
            />
          </div>
          <div className={`text-[10px] font-mono font-semibold uppercase ${fngColor}`}>{fng.label}</div>
        </div>
      )}

      {loading && (
        <div className="space-y-2 py-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-dark-800/60 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && tab === 'news' && (
        <div className="space-y-1.5 max-h-96 overflow-y-auto pr-0.5">
          {(!data?.headlines || data.headlines.length === 0) && (
            <p className="text-text-secondary text-xs py-6 text-center">No headlines loaded.</p>
          )}
          {data?.headlines?.map((h: any, i: number) => {
            const sent = sentimentMeta(h.sentiment_score)
            return (
              <a
                key={i}
                href={h.link || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="block bg-dark-850/60 hover:bg-dark-700/70 border border-white/[0.05] hover:border-accent-gold/25 rounded-lg px-3 py-2 transition"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[9px] font-mono text-accent-gold font-semibold uppercase">
                    {h.source || 'FEED'}
                  </span>
                  <span className="text-[9px] font-mono text-text-muted">
                    {h.time ? String(h.time).slice(5, 16) : ''}
                  </span>
                </div>
                <p className="text-[11px] text-text-primary leading-snug">{h.title}</p>
                <div className="flex items-center flex-wrap gap-1 mt-1.5 font-mono">
                  {h.region && (
                    <span className="text-[8px] px-1.5 py-0.5 rounded bg-dark-800 border border-white/[0.07] text-text-secondary uppercase">
                      {h.region}
                    </span>
                  )}
                  {h.severity && (
                    <span className={`text-[8px] px-1.5 py-0.5 rounded border font-semibold uppercase ${severityBadge(h.severity)}`}>
                      {h.severity}
                    </span>
                  )}
                  {sent && (
                    <span className={`text-[8px] px-1.5 py-0.5 rounded border font-semibold uppercase ${sent.cls}`}>
                      {sent.label}
                    </span>
                  )}
                </div>
              </a>
            )
          })}
        </div>
      )}

      {!loading && tab === 'calendar' && (
        <div className="space-y-1.5 max-h-96 overflow-y-auto pr-0.5">
          {(!data?.calendar || data.calendar.length === 0) && (
            <p className="text-text-secondary text-xs py-6 text-center">No events this week.</p>
          )}
          {data?.calendar?.map((e: any, i: number) => (
            <div
              key={i}
              className="flex items-center gap-2.5 bg-dark-850/60 border border-white/[0.05] rounded-lg px-3 py-2"
            >
              <span
                className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                  e.impact === 'high'
                    ? 'bg-accent-red/15 text-accent-red border-accent-red/25'
                    : 'bg-accent-gold/15 text-accent-gold border-accent-gold/25'
                }`}
              >
                {e.country || 'GLB'}
              </span>
              <div className="flex-1 min-w-0">
                <p className={`text-[11px] truncate ${e.high_impact ? 'text-text-primary font-semibold' : 'text-text-secondary'}`}>
                  {e.title}
                </p>
                <p className="text-[9px] font-mono text-text-muted">
                  {e.date
                    ? new Date(e.date).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
                    : ''}
                  {e.forecast ? ` · F: ${e.forecast}` : ''}
                  {e.previous ? ` · P: ${e.previous}` : ''}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {data?.sources?.length > 0 && (
        <p className="text-[9px] font-mono text-text-muted mt-2.5">Sources: {data.sources.join(' · ')}</p>
      )}
    </div>
  )
}
