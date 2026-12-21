'use client'
import React, { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Brain,
  Crosshair,
  Flame,
  Layers,
  Loader2,
  Play,
  ShieldBan,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react'
import type {
  OsBrainCycleResponse,
  OsEventItem,
  OsIctStructureResponse,
  OsLiqClustersResponse,
  OsTop15Ticker,
} from '@/lib/osApi'
import { coinOf, fmtPct, fmtPrice, isFiniteNum } from '@/components/dashboard/format'
import { fmtTs, fmtUsd } from './osFormat'

type SortField = 'symbol' | 'price' | 'change_24h_pct' | 'funding_pct' | 'spread_bps' | 'signal_score'

interface MissionControlPanelProps {
  tickers: OsTop15Ticker[]
  deltaMap: Record<string, string>
  activeSymbol: string
  onSelectSymbol: (symbol: string) => void
  ict: OsIctStructureResponse | null
  liq: OsLiqClustersResponse | null
  brainResult: OsBrainCycleResponse | null
  brainHistory: OsBrainCycleResponse[]
  events: OsEventItem[]
  brainBusy: boolean
  onRunBrain: (symbol: string) => void
  loadingIntel: boolean
}

function parseBosChoch(
  val: OsIctStructureResponse['bos'],
  fallbackLevel?: number | null
): { dir: string; level: number | null } {
  if (!val) return { dir: 'NONE', level: isFiniteNum(fallbackLevel) ? fallbackLevel : null }
  if (typeof val === 'string') {
    return { dir: val.toUpperCase(), level: isFiniteNum(fallbackLevel) ? fallbackLevel : null }
  }
  return {
    dir: String(val.direction || val.type || 'NONE').toUpperCase(),
    level: isFiniteNum(val.level) ? val.level : isFiniteNum(fallbackLevel) ? fallbackLevel : null,
  }
}

function magnetPrice(m: OsLiqClustersResponse['nearest_long_magnet']): number | null {
  if (isFiniteNum(m)) return m
  if (m && typeof m === 'object' && isFiniteNum(m.price)) return m.price
  return null
}

function magnetUsd(m: OsLiqClustersResponse['nearest_long_magnet']): number | null {
  if (m && typeof m === 'object' && isFiniteNum(m.usd)) return m.usd
  return null
}

function magnetTier(m: OsLiqClustersResponse['nearest_long_magnet']): string | null {
  if (m && typeof m === 'object' && m.leverage_tier !== undefined && m.leverage_tier !== null) {
    return String(m.leverage_tier).endsWith('x') ? String(m.leverage_tier) : `${m.leverage_tier}x`
  }
  return null
}

export default function MissionControlPanel({
  tickers,
  deltaMap,
  activeSymbol,
  onSelectSymbol,
  ict,
  liq,
  brainResult,
  brainHistory,
  events,
  brainBusy,
  onRunBrain,
  loadingIntel,
}: MissionControlPanelProps) {
  const [sortField, setSortField] = useState<SortField>('signal_score')
  const [sortAsc, setSortAsc] = useState(false)

  const sortedTickers = useMemo(() => {
    const arr = [...tickers]
    arr.sort((a, b) => {
      if (sortField === 'symbol') {
        return sortAsc ? a.symbol.localeCompare(b.symbol) : b.symbol.localeCompare(a.symbol)
      }
      const av = isFiniteNum(a[sortField]) ? (a[sortField] as number) : -Infinity
      const bv = isFiniteNum(b[sortField]) ? (b[sortField] as number) : -Infinity
      return sortAsc ? av - bv : bv - av
    })
    return arr
  }, [tickers, sortField, sortAsc])

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((v) => !v)
    } else {
      setSortField(field)
      setSortAsc(field === 'symbol')
    }
  }

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortField !== field) return <ArrowUpDown size={10} className="text-text-muted/60" />
    return sortAsc ? (
      <ArrowUp size={10} className="text-accent-gold" />
    ) : (
      <ArrowDown size={10} className="text-accent-gold" />
    )
  }

  const bos = parseBosChoch(ict?.bos, ict?.bos_level)
  const choch = parseBosChoch(ict?.choch, ict?.choch_level)
  const killzoneLabel =
    typeof ict?.killzone === 'string'
      ? ict.killzone
      : ict?.killzone?.name || ict?.killzone?.session || 'OFF-PEAK'
  const structureBias = String(ict?.structure_bias || 'NEUTRAL').toUpperCase()
  const vp = ict?.volume_profile
  const tpo = ict?.tpo_summary
  const fvgs = Array.isArray(ict?.fvgs) ? ict.fvgs : []
  const obs = Array.isArray(ict?.order_blocks) ? ict.order_blocks : []
  const sweeps = Array.isArray(ict?.liquidity_sweeps) ? ict.liquidity_sweeps : []

  const longMagP = magnetPrice(liq?.nearest_long_magnet)
  const shortMagP = magnetPrice(liq?.nearest_short_magnet)
  const longMagUsd = magnetUsd(liq?.nearest_long_magnet)
  const shortMagUsd = magnetUsd(liq?.nearest_short_magnet)
  const longMagTier = magnetTier(liq?.nearest_long_magnet)
  const shortMagTier = magnetTier(liq?.nearest_short_magnet)

  const latestBrain = brainResult || brainHistory[0] || null
  const stages = latestBrain?.stages
  const brainAction = String(latestBrain?.action || latestBrain?.decision || stages?.stage3_proposal?.action || 'HOLD').toUpperCase()
  const isVetoed = Boolean(
    latestBrain?.vetoed ||
      stages?.stage4_veto?.vetoed ||
      latestBrain?.devils_advocate?.vetoed ||
      latestBrain?.devils_advocate?.veto ||
      String(latestBrain?.devils_advocate?.status || '').toUpperCase() === 'VETO'
  )
  const vetoReasons = [
    ...(Array.isArray(stages?.stage4_veto?.reasons) ? stages.stage4_veto.reasons : []),
    ...(Array.isArray(latestBrain?.veto_reasons) ? latestBrain.veto_reasons : []),
    ...(Array.isArray(latestBrain?.devils_advocate?.reasons) ? latestBrain.devils_advocate.reasons : []),
    ...(latestBrain?.veto_reason ? [latestBrain.veto_reason] : []),
    ...(latestBrain?.devils_advocate?.reason ? [latestBrain.devils_advocate.reason] : []),
  ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)

  const specialistsList = useMemo(() => {
    const raw = stages?.stage1_specialists || latestBrain?.specialists || latestBrain?.analysts
    if (Array.isArray(raw)) {
      return raw.map((sp: any) => ({
        name: sp?.name || sp?.role || 'Analyst',
        stance: sp?.bias || sp?.stance || 'NEUTRAL',
        summary: sp?.summary || '',
        score: isFiniteNum(sp?.score) ? sp.score : undefined,
        confidence: isFiniteNum(sp?.confidence) ? sp.confidence : undefined,
      }))
    }
    if (raw && typeof raw === 'object') {
      return Object.entries(raw).map(([k, v]: [string, any]) => ({
        name: k,
        stance: typeof v === 'string' ? v : v?.bias || v?.stance || 'NEUTRAL',
        summary: typeof v === 'object' ? v?.summary || v?.note || v?.signal || '' : '',
        score: typeof v === 'object' && isFiniteNum(v?.score) ? v.score : undefined,
        confidence: typeof v === 'object' && isFiniteNum(v?.confidence) ? v.confidence : undefined,
      }))
    }
    return []
  }, [latestBrain, stages])

  const debateObj = stages?.stage2_debate || latestBrain?.debate || null
  const bullCases = useMemo(() => {
    const raw = debateObj?.bull_case ?? debateObj?.bull
    if (Array.isArray(raw)) return raw.filter(Boolean).map(String)
    if (typeof raw === 'string' && raw.trim()) return [raw.trim()]
    return []
  }, [debateObj])
  const bearCases = useMemo(() => {
    const raw = debateObj?.bear_case ?? debateObj?.bear
    if (Array.isArray(raw)) return raw.filter(Boolean).map(String)
    if (typeof raw === 'string' && raw.trim()) return [raw.trim()]
    return []
  }, [debateObj])

  const reflectorObj = stages?.stage5_reflector || latestBrain?.reflector || null
  const reflectorNote =
    reflectorObj?.latest_rule ||
    reflectorObj?.note ||
    reflectorObj?.lesson ||
    (isFiniteNum(reflectorObj?.rules_count) ? `${reflectorObj.rules_count} learned rule(s) active in memory.` : null)
  const reflectorRulesCount = reflectorObj?.rules_count ?? reflectorObj?.learned_rules_count ?? null

  const activeTicker = tickers.find((t) => t.symbol === activeSymbol)

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
      {/* LEFT PANE: Top-15 Live Scanner */}
      <section className="xl:col-span-4 glass rounded-xl flex flex-col min-h-[600px] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers size={14} className="text-accent-gold shrink-0" />
            <div>
              <h2 className="font-display font-semibold text-sm text-white leading-none">Top-15 Live Scanner</h2>
              <p className="label-micro text-text-muted mt-1">Click row to lock active symbol</p>
            </div>
          </div>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-dark-950/75 border border-white/[0.06] text-accent-gold tabular-nums">
            {tickers.length} PAIRS
          </span>
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-dark-900/95 backdrop-blur border-b border-white/[0.06]">
              <tr className="font-mono text-[9px] uppercase tracking-[0.06em] text-text-muted">
                <th className="py-2 pl-2.5 pr-1">
                  <button onClick={() => handleSort('symbol')} className="inline-flex items-center gap-0.5 hover:text-white">
                    Pair <SortIcon field="symbol" />
                  </button>
                </th>
                <th className="py-2 px-1 text-right">
                  <button onClick={() => handleSort('price')} className="inline-flex items-center gap-0.5 hover:text-white">
                    Price <SortIcon field="price" />
                  </button>
                </th>
                <th className="py-2 px-1 text-right">
                  <button
                    onClick={() => handleSort('change_24h_pct')}
                    className="inline-flex items-center gap-0.5 hover:text-white"
                  >
                    24h <SortIcon field="change_24h_pct" />
                  </button>
                </th>
                <th className="py-2 px-1 text-right hidden 2xl:table-cell">
                  <button
                    onClick={() => handleSort('funding_pct')}
                    className="inline-flex items-center gap-0.5 hover:text-white"
                  >
                    Fund <SortIcon field="funding_pct" />
                  </button>
                </th>
                <th className="py-2 px-1 text-right hidden sm:table-cell">
                  <button
                    onClick={() => handleSort('spread_bps')}
                    className="inline-flex items-center gap-0.5 hover:text-white"
                  >
                    Sprd <SortIcon field="spread_bps" />
                  </button>
                </th>
                <th className="py-2 pl-1 pr-2.5 text-right">
                  <button
                    onClick={() => handleSort('signal_score')}
                    className="inline-flex items-center gap-0.5 hover:text-white"
                  >
                    Score <SortIcon field="signal_score" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] font-mono text-[10.5px] tabular-nums">
              {sortedTickers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-text-muted text-xs">
                    Waiting for Top-15 snapshot telemetry...
                  </td>
                </tr>
              ) : (
                sortedTickers.map((t) => {
                  const selected = t.symbol === activeSymbol
                  const deltaSym = t.delta_symbol || deltaMap[t.symbol]
                  const chg = t.change_24h_pct
                  const score = isFiniteNum(t.signal_score) ? t.signal_score : 0
                  const scorePct = Math.min(100, Math.abs(score))
                  const bias = String(t.bias || (score > 12 ? 'LONG' : score < -12 ? 'SHORT' : 'FLAT')).toUpperCase()
                  return (
                    <tr
                      key={t.symbol}
                      onClick={() => onSelectSymbol(t.symbol)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? 'bg-accent-gold/[0.11] hover:bg-accent-gold/[0.15]'
                          : 'hover:bg-white/[0.035]'
                      }`}
                    >
                      <td className="py-1.5 pl-2.5 pr-1">
                        <div className="flex items-center gap-1">
                          {selected && (
                            <span className="w-1 h-3.5 rounded-full bg-accent-gold shadow-[0_0_8px_rgba(217,168,78,0.9)] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="font-semibold text-white">{t.coin || coinOf(t.symbol)}</span>
                              {deltaSym && (
                                <span
                                  className="text-[8px] px-1 rounded border border-accent-gold/30 bg-accent-gold/10 text-accent-gold tracking-[0.04em]"
                                  title={`Delta India: ${deltaSym}`}
                                >
                                  DI
                                </span>
                              )}
                            </div>
                            <span
                              className={`text-[8.5px] font-semibold tracking-[0.06em] ${
                                bias.includes('LONG') || bias.includes('BULL')
                                  ? 'text-accent-green'
                                  : bias.includes('SHORT') || bias.includes('BEAR')
                                    ? 'text-accent-red'
                                    : 'text-text-muted'
                              }`}
                            >
                              {bias}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-1.5 px-1 text-right text-text-primary whitespace-nowrap">{fmtPrice(t.price)}</td>
                      <td
                        className={`py-1.5 px-1 text-right font-medium whitespace-nowrap ${
                          isFiniteNum(chg) && chg > 0
                            ? 'text-accent-green'
                            : isFiniteNum(chg) && chg < 0
                              ? 'text-accent-red'
                              : 'text-text-muted'
                        }`}
                      >
                        {fmtPct(chg, 2)}
                      </td>
                      <td className="py-1.5 px-1 text-right text-text-secondary hidden 2xl:table-cell whitespace-nowrap">
                        {isFiniteNum(t.funding_pct) ? `${t.funding_pct >= 0 ? '+' : ''}${t.funding_pct.toFixed(3)}%` : '—'}
                      </td>
                      <td className="py-1.5 px-1 text-right text-text-muted hidden sm:table-cell whitespace-nowrap">
                        {isFiniteNum(t.spread_bps) ? `${t.spread_bps.toFixed(1)}b` : '—'}
                      </td>
                      <td className="py-1.5 pl-1 pr-2.5 text-right whitespace-nowrap">
                        <div className="flex flex-col items-end gap-1">
                          <span
                            className={`text-[10px] font-semibold ${
                              score > 0 ? 'text-accent-green' : score < 0 ? 'text-accent-red' : 'text-text-secondary'
                            }`}
                          >
                            {score > 0 ? `+${score.toFixed(0)}` : score.toFixed(0)}
                          </span>
                          <div className="w-11 h-1 rounded-full bg-dark-700 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${score >= 0 ? 'bg-accent-green' : 'bg-accent-red'}`}
                              style={{ width: `${scorePct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* CENTER PANE: Active Symbol Deep Intel (ICT + Liquidation Summary) */}
      <section className="xl:col-span-4 flex flex-col gap-4 min-h-[600px]">
        {/* ICT Structure Card */}
        <div className="glass rounded-xl p-4 flex-1 flex flex-col">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.06]">
            <div className="flex items-center gap-2 min-w-0">
              <Crosshair size={14} className="text-accent-gold shrink-0" />
              <div>
                <h2 className="font-display font-semibold text-sm text-white leading-none flex items-center gap-2">
                  <span>{coinOf(activeSymbol)} / USDT</span>
                  <span className="font-mono text-[11px] text-text-secondary tabular-nums">
                    {fmtPrice(activeTicker?.price ?? ict?.price ?? ict?.mid_price)}
                  </span>
                </h2>
                <p className="label-micro text-text-muted mt-1">
                  {ict?.data_label || 'OHLCV + VP + TPO + ICT'} · {ict?.timeframe || '15m'}
                </p>
              </div>
            </div>
            <span
              className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border tracking-[0.08em] ${
                structureBias.includes('BULL')
                  ? 'text-accent-green border-accent-green/35 bg-accent-green/10'
                  : structureBias.includes('BEAR')
                    ? 'text-accent-red border-accent-red/35 bg-accent-red/10'
                    : 'text-text-secondary border-white/[0.1] bg-dark-950/70'
              }`}
            >
              {structureBias}
            </span>
          </div>

          {loadingIntel && !ict ? (
            <div className="flex-1 flex items-center justify-center py-12 text-xs text-text-muted gap-2">
              <Loader2 size={14} className="animate-spin text-accent-gold" />
              Computing ICT &amp; orderflow structure...
            </div>
          ) : (
            <div className="mt-3 space-y-3 flex-1">
              {/* BOS / CHoCH / Killzone grid */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5">
                  <div className="label-micro text-text-muted">BOS</div>
                  <div
                    className={`font-mono text-xs font-bold mt-1 ${
                      bos.dir.includes('BULL')
                        ? 'text-accent-green'
                        : bos.dir.includes('BEAR')
                          ? 'text-accent-red'
                          : 'text-text-secondary'
                    }`}
                  >
                    {bos.dir}
                  </div>
                  <div className="font-mono text-[10px] text-text-muted mt-0.5 tabular-nums">
                    {fmtPrice(bos.level)}
                  </div>
                </div>
                <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5">
                  <div className="label-micro text-text-muted">CHoCH</div>
                  <div
                    className={`font-mono text-xs font-bold mt-1 ${
                      choch.dir.includes('BULL')
                        ? 'text-accent-green'
                        : choch.dir.includes('BEAR')
                          ? 'text-accent-red'
                          : 'text-text-secondary'
                    }`}
                  >
                    {choch.dir}
                  </div>
                  <div className="font-mono text-[10px] text-text-muted mt-0.5 tabular-nums">
                    {fmtPrice(choch.level)}
                  </div>
                </div>
                <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5">
                  <div className="label-micro text-text-muted">Killzone</div>
                  <div className="font-mono text-[11px] font-bold text-accent-gold mt-1 truncate">
                    {String(killzoneLabel).toUpperCase()}
                  </div>
                  <div className="font-mono text-[10px] text-text-muted mt-0.5">UTC Window</div>
                </div>
              </div>

              {/* Volume Profile & TPO */}
              <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="label-micro text-text-secondary">Volume Profile &amp; TPO</span>
                  <span className="font-mono text-[10px] text-text-muted">
                    Skew: <span className="text-text-primary">{tpo?.skew ?? tpo?.profile_shape ?? '—'}</span>
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div>
                    <div className="text-[9.5px] text-text-muted">VAH</div>
                    <div className="text-accent-green font-semibold">{fmtPrice(vp?.vah)}</div>
                  </div>
                  <div>
                    <div className="text-[9.5px] text-accent-gold">POC</div>
                    <div className="text-accent-gold font-bold">{fmtPrice(vp?.poc ?? tpo?.poc)}</div>
                  </div>
                  <div>
                    <div className="text-[9.5px] text-text-muted">VAL</div>
                    <div className="text-accent-red font-semibold">{fmtPrice(vp?.val)}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-white/[0.05] font-mono text-[10.5px] tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-text-muted">IB High</span>
                    <span className="text-text-secondary">{fmtPrice(tpo?.ib_high ?? tpo?.opening_range_high)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">IB Low</span>
                    <span className="text-text-secondary">{fmtPrice(tpo?.ib_low ?? tpo?.opening_range_low)}</span>
                  </div>
                </div>
              </div>

              {/* Compact Counts: FVG, Order Blocks, Sweeps */}
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div className="rounded-lg bg-dark-950/60 border border-white/[0.06] p-2.5 text-center">
                  <div className="label-micro text-text-muted">FVGs</div>
                  <div className="text-lg font-bold text-white mt-1">{fvgs.length}</div>
                  <div className="text-[9.5px] text-text-muted">
                    {fvgs.filter((f) => !f.filled).length} open
                  </div>
                </div>
                <div className="rounded-lg bg-dark-950/60 border border-white/[0.06] p-2.5 text-center">
                  <div className="label-micro text-text-muted">Order Blks</div>
                  <div className="text-lg font-bold text-white mt-1">{obs.length}</div>
                  <div className="text-[9.5px] text-text-muted">
                    {obs.filter((o) => !o.mitigated).length} active
                  </div>
                </div>
                <div className="rounded-lg bg-dark-950/60 border border-white/[0.06] p-2.5 text-center">
                  <div className="label-micro text-text-muted">Sweeps</div>
                  <div className="text-lg font-bold text-accent-gold mt-1">{sweeps.length}</div>
                  <div className="text-[9.5px] text-text-muted">recent</div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Liquidation Cluster Summary Card */}
        <div className="glass rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <Flame size={14} className="text-accent-red" />
              <h3 className="font-display font-semibold text-sm text-white">Liquidation Magnets</h3>
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.08em] px-1.5 py-0.5 rounded bg-accent-yellow/10 border border-accent-yellow/30 text-accent-yellow">
              {liq?.source_label || 'EST. OI MODEL'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 mt-3 font-mono tabular-nums">
            <div className="rounded-lg bg-accent-red/[0.07] border border-accent-red/25 p-2.5">
              <div className="text-[9.5px] text-accent-red uppercase tracking-[0.1em] font-semibold">
                Nearest Long Liq
              </div>
              <div className="text-sm font-bold text-white mt-1">{fmtPrice(longMagP)}</div>
              <div className="flex items-center justify-between text-[10px] text-text-muted mt-1">
                <span>{fmtUsd(longMagUsd, 0)}</span>
                <span>{longMagTier || '—'}</span>
              </div>
            </div>
            <div className="rounded-lg bg-accent-green/[0.07] border border-accent-green/25 p-2.5">
              <div className="text-[9.5px] text-accent-green uppercase tracking-[0.1em] font-semibold">
                Nearest Short Liq
              </div>
              <div className="text-sm font-bold text-white mt-1">{fmtPrice(shortMagP)}</div>
              <div className="flex items-center justify-between text-[10px] text-text-muted mt-1">
                <span>{fmtUsd(shortMagUsd, 0)}</span>
                <span>{shortMagTier || '—'}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 mt-2 font-mono text-[10.5px] tabular-nums">
            <div className="flex items-center justify-between px-2 py-1 rounded bg-dark-950/60 border border-white/[0.04]">
              <span className="text-text-muted">Long Pool</span>
              <span className="text-accent-red">{fmtUsd(liq?.total_long_cluster_usd, 0)}</span>
            </div>
            <div className="flex items-center justify-between px-2 py-1 rounded bg-dark-950/60 border border-white/[0.04]">
              <span className="text-text-muted">Short Pool</span>
              <span className="text-accent-green">{fmtUsd(liq?.total_short_cluster_usd, 0)}</span>
            </div>
          </div>

          <p className="text-[10px] text-text-muted mt-2 leading-snug">
            {liq?.disclaimer ||
              'Estimated liquidation bands derived from public OI & leverage tiers (10x-100x), not individual exchange wallet orders.'}
          </p>
        </div>
      </section>

      {/* RIGHT PANE: AI Brain Council Stream + Live Event Bus Console */}
      <section className="xl:col-span-4 flex flex-col gap-4 min-h-[600px]">
        {/* AI Brain Council */}
        <div className="glass rounded-xl p-4 flex-1 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
            <div className="flex items-center gap-2 min-w-0">
              <Brain size={14} className="text-accent-gold shrink-0" />
              <div>
                <h2 className="font-display font-semibold text-sm text-white leading-none">AI Brain Council</h2>
                <p className="label-micro text-text-muted mt-1">
                  {latestBrain?.llm_used
                    ? `LLM: ${latestBrain.provider || 'NVIDIA NIM'}`
                    : 'Deterministic 0-token gate ready'}
                </p>
              </div>
            </div>
            <button
              onClick={() => onRunBrain(activeSymbol)}
              disabled={brainBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-gold/15 border border-accent-gold/45 text-accent-gold hover:bg-accent-gold/25 font-mono text-[10.5px] font-semibold tracking-[0.06em] transition-all disabled:opacity-50"
            >
              {brainBusy ? <Loader2 size={11} className="animate-spin" /> : <Play size={10} className="fill-current" />}
              <span>Run Brain Cycle</span>
            </button>
          </div>

          <div className="mt-3 space-y-2.5 overflow-y-auto pr-1 flex-1 max-h-[340px]">
            {!latestBrain ? (
              <div className="py-10 text-center text-xs text-text-muted">
                Click <span className="text-accent-gold font-mono">Run Brain Cycle</span> to convene Analysts, Bull/Bear Debate, and Devil&apos;s Advocate on{' '}
                <span className="text-white font-mono">{activeSymbol}</span>.
              </div>
            ) : (
              <>
                {/* Verdict + Veto Header */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-dark-950/75 border border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-xs font-bold px-2 py-0.5 rounded border ${
                        brainAction === 'LONG'
                          ? 'bg-accent-green/15 border-accent-green/40 text-accent-green'
                          : brainAction === 'SHORT'
                            ? 'bg-accent-red/15 border-accent-red/40 text-accent-red'
                            : 'bg-dark-800 border-white/[0.1] text-text-secondary'
                      }`}
                    >
                      {brainAction}
                    </span>
                    <span className="font-mono text-[11px] text-white font-semibold">
                      {latestBrain.symbol || activeSymbol}
                    </span>
                    {isFiniteNum(latestBrain.confidence) && (
                      <span className="font-mono text-[10px] text-text-muted tabular-nums">
                        {Math.round(latestBrain.confidence <= 1 ? latestBrain.confidence * 100 : latestBrain.confidence)}% conf
                      </span>
                    )}
                  </div>
                  {isVetoed ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-accent-red/50 bg-accent-red/20 text-accent-red font-mono text-[10px] font-bold tracking-[0.06em]">
                      <ShieldBan size={11} />
                      VETO
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-accent-green/40 bg-accent-green/12 text-accent-green font-mono text-[10px] font-bold tracking-[0.06em]">
                      <ShieldCheck size={11} />
                      CLEARED
                    </span>
                  )}
                </div>

                {/* Proposal Numbers */}
                {(isFiniteNum(latestBrain.entry) || isFiniteNum(latestBrain.sl) || isFiniteNum(latestBrain.tp1)) && (
                  <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px] tabular-nums">
                    <div className="rounded bg-dark-950/60 border border-white/[0.05] p-1.5 text-center">
                      <div className="text-text-muted">ENTRY</div>
                      <div className="text-white font-semibold mt-0.5">{fmtPrice(latestBrain.entry)}</div>
                    </div>
                    <div className="rounded bg-dark-950/60 border border-white/[0.05] p-1.5 text-center">
                      <div className="text-text-muted">SL</div>
                      <div className="text-accent-red font-semibold mt-0.5">{fmtPrice(latestBrain.sl)}</div>
                    </div>
                    <div className="rounded bg-dark-950/60 border border-white/[0.05] p-1.5 text-center">
                      <div className="text-text-muted">TP1</div>
                      <div className="text-accent-green font-semibold mt-0.5">{fmtPrice(latestBrain.tp1)}</div>
                    </div>
                    <div className="rounded bg-dark-950/60 border border-white/[0.05] p-1.5 text-center">
                      <div className="text-text-muted">RR</div>
                      <div className="text-accent-gold font-semibold mt-0.5">
                        {isFiniteNum(latestBrain.rr_ratio) ? `${latestBrain.rr_ratio.toFixed(2)}R` : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Stage 1 Analysts */}
                {specialistsList.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="label-micro text-text-muted">Stage 1 · Specialists</div>
                    {specialistsList.slice(0, 4).map((sp, i) => (
                      <div
                        key={i}
                        className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10.5px] font-semibold text-white truncate">
                            {sp.name || `Analyst ${i + 1}`}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                            {isFiniteNum(sp.score) && (
                              <span className="text-[9.5px] text-text-muted">
                                {sp.score > 0 ? `+${sp.score.toFixed(0)}` : sp.score.toFixed(0)}
                              </span>
                            )}
                            <span
                              className={`text-[9.5px] font-bold uppercase ${
                                String(sp.stance || '').toUpperCase().includes('BULL') ||
                                String(sp.stance || '').toUpperCase().includes('LONG')
                                  ? 'text-accent-green'
                                  : String(sp.stance || '').toUpperCase().includes('BEAR') ||
                                      String(sp.stance || '').toUpperCase().includes('SHORT')
                                    ? 'text-accent-red'
                                    : 'text-text-muted'
                              }`}
                            >
                              {sp.stance || 'NEUTRAL'}
                            </span>
                          </div>
                        </div>
                        {sp.summary && <p className="text-text-secondary text-[10.5px] mt-1 leading-snug">{sp.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}

                {/* Stage 2 Bull vs Bear Debate */}
                {(bullCases.length > 0 || bearCases.length > 0) && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="label-micro text-text-muted">Stage 2 · Bull vs Bear Debate</span>
                      {isFiniteNum(debateObj?.agreement_pct) && (
                        <span className="font-mono text-[9.5px] text-accent-gold tabular-nums">
                          {debateObj.agreement_pct.toFixed(0)}% align
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <div className="rounded-lg bg-accent-green/[0.06] border border-accent-green/20 p-2">
                        <div className="font-mono text-[9.5px] font-bold text-accent-green uppercase tracking-[0.08em]">
                          Bull Case
                        </div>
                        <ul className="text-[10px] text-text-secondary mt-1 space-y-0.5 leading-snug list-disc list-inside">
                          {(bullCases.length > 0 ? bullCases : ['No high-conviction bullish edge.']).map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg bg-accent-red/[0.06] border border-accent-red/20 p-2">
                        <div className="font-mono text-[9.5px] font-bold text-accent-red uppercase tracking-[0.08em]">
                          Bear Case
                        </div>
                        <ul className="text-[10px] text-text-secondary mt-1 space-y-0.5 leading-snug list-disc list-inside">
                          {(bearCases.length > 0 ? bearCases : ['No high-conviction bearish edge.']).map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                {/* Stage 4 Devil's Advocate Veto Reasons */}
                {vetoReasons.length > 0 && (
                  <div className="rounded-lg bg-accent-red/[0.09] border border-accent-red/35 p-2.5">
                    <div className="font-mono text-[9.5px] font-bold text-accent-red uppercase tracking-[0.08em]">
                      Stage 4 · Devil&apos;s Advocate VETO
                    </div>
                    <ul className="mt-1 space-y-0.5 text-[10.5px] text-text-primary list-disc list-inside">
                      {vetoReasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Stage 5 Reflector Memory */}
                {reflectorNote && (
                  <div className="rounded-lg bg-accent-gold/[0.07] border border-accent-gold/25 p-2.5 flex items-start gap-2">
                    <Zap size={12} className="text-accent-gold shrink-0 mt-0.5" />
                    <div className="text-[10.5px] text-text-secondary leading-snug flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <span className="font-mono text-[9.5px] font-bold text-accent-gold uppercase tracking-[0.08em]">
                          Stage 5 · Reflector Memory
                        </span>
                        {isFiniteNum(reflectorRulesCount) && (
                          <span className="font-mono text-[9px] text-text-muted tabular-nums">
                            {reflectorRulesCount} rules
                          </span>
                        )}
                      </div>
                      <span className="break-words">{reflectorNote}</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Live Event Bus Console */}
        <div className="glass rounded-xl p-3 flex flex-col max-h-[210px]">
          <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
            <div className="flex items-center gap-1.5">
              <Terminal size={12} className="text-accent-green" />
              <span className="label-micro text-white">Event Bus Console</span>
            </div>
            <span className="font-mono text-[9.5px] text-text-muted tabular-nums">{events.length} events</span>
          </div>
          <div className="mt-2 overflow-y-auto space-y-1 font-mono text-[10px] tabular-nums pr-1 flex-1">
            {events.length === 0 ? (
              <div className="text-text-muted py-4 text-center">No recent bus events yet.</div>
            ) : (
              events.slice(0, 24).map((ev, i) => {
                const topic = ev.topic || ev.event_type || 'system'
                const summary =
                  ev.summary ||
                  (ev.payload && typeof ev.payload === 'object'
                    ? ev.payload.message || ev.payload.action || ev.payload.reason || JSON.stringify(ev.payload).slice(0, 90)
                    : String(ev.payload || ''))
                return (
                  <div key={ev.seq ?? ev.id ?? i} className="flex items-start gap-2 leading-snug text-text-secondary">
                    <span className="text-text-muted shrink-0">#{ev.seq ?? i}</span>
                    <span className="text-text-muted shrink-0">{fmtTs(ev.ts ?? ev.timestamp)}</span>
                    <span className="text-accent-gold shrink-0">[{topic}]</span>
                    <span className="truncate text-text-primary/90">{summary}</span>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
