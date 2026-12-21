'use client'
import React, { useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  TrendingUp,
  XCircle,
} from 'lucide-react'
import {
  evaluateOsRisk,
  type OsChallengeStatus,
  type OsRiskState,
  type RiskEvaluateResponse,
  type RiskPresetKey,
} from '@/lib/osApi'
import { fmtPct, fmtPrice, isFiniteNum } from '@/components/dashboard/format'
import { RATCHET_STAGES, RISK_PRESETS, fmtInr, fmtUsd, normalizeWinRatePct } from './osFormat'

interface ChallengePanelProps {
  challenge: OsChallengeStatus | null
  riskState: OsRiskState | null
  activeSymbol: string
  activePrice?: number | null
  onPresetChange: (preset: RiskPresetKey) => void
  onResetChallenge: (preset: RiskPresetKey) => void
  busyPreset: boolean
  busyReset: boolean
}

function formatApiError(err: any, fallback: string): string {
  const detail = err?.data?.detail
  if (Array.isArray(detail) && detail.length > 0) {
    const msgs = detail
      .map((item: any) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const loc = Array.isArray(item.loc) ? item.loc.slice(1).join('.') : ''
          const msg = item.msg || item.message || JSON.stringify(item)
          return loc ? `${loc}: ${msg}` : String(msg)
        }
        return String(item)
      })
      .filter(Boolean)
    if (msgs.length > 0) return msgs.join(' · ')
  }
  if (typeof detail === 'string' && detail.trim()) return detail
  const raw = err?.message
  if (typeof raw === 'string' && raw.trim() && !raw.includes('[object Object]')) return raw
  return fallback
}

export default function ChallengePanel({
  challenge,
  riskState,
  activeSymbol,
  activePrice,
  onPresetChange,
  onResetChallenge,
  busyPreset,
  busyReset,
}: ChallengePanelProps) {
  const [confirmReset, setConfirmReset] = useState(false)

  // Interactive SL-First Calculator State
  const [calcSymbol, setCalcSymbol] = useState(activeSymbol || 'BTCUSDT')
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [entry, setEntry] = useState<string>('')
  const [sl, setSl] = useState<string>('')
  const [tp1, setTp1] = useState<string>('')
  const [tp2, setTp2] = useState<string>('')
  const [evalBusy, setEvalBusy] = useState(false)
  const [evalError, setEvalError] = useState<string | null>(null)
  const [evalResult, setEvalResult] = useState<RiskEvaluateResponse | null>(null)

  useEffect(() => {
    setCalcSymbol(activeSymbol)
    if (isFiniteNum(activePrice) && activePrice > 0) {
      const e = activePrice
      setEntry(e.toFixed(e >= 100 ? 2 : 4))
      setSl((e * (side === 'long' ? 0.988 : 1.012)).toFixed(e >= 100 ? 2 : 4))
      setTp1((e * (side === 'long' ? 1.03 : 0.97)).toFixed(e >= 100 ? 2 : 4))
      setTp2((e * (side === 'long' ? 1.055 : 0.945)).toFixed(e >= 100 ? 2 : 4))
    }
  }, [activeSymbol, activePrice])

  const equityInr = challenge?.equity_inr ?? riskState?.equity_inr ?? 1000
  const equityUsd = challenge?.equity_usd ?? riskState?.equity_usd ?? (isFiniteNum(equityInr) ? equityInr / 90 : null)
  const vaultInr = challenge?.vault_locked_inr ?? riskState?.locked_vault_inr ?? riskState?.vault_locked_inr ?? 0
  const vaultUsd =
    challenge?.vault_locked_usd ??
    riskState?.locked_vault_usd ??
    riskState?.vault_locked_usd ??
    (isFiniteNum(vaultInr) ? vaultInr / 90 : 0)
  const tradesCount = challenge?.trades_taken ?? challenge?.trades_count ?? riskState?.trades_count ?? 0
  const maxTrades = challenge?.max_trades ?? 100
  const wrPct = normalizeWinRatePct(challenge?.win_rate_pct ?? challenge?.win_rate)
  const wrBand =
    challenge?.wr_band ||
    (wrPct === null
      ? '—'
      : wrPct >= 80
        ? '80%+'
        : wrPct >= 75
          ? '75-79%'
          : wrPct >= 65
            ? '65-74%'
            : wrPct >= 50
              ? '50-64%'
              : '<50%')
  const pf = challenge?.profit_factor
  const maxDd = challenge?.max_drawdown_pct ?? riskState?.daily_dd_pct ?? riskState?.drawdown_pct
  const activePreset = (riskState?.preset || challenge?.preset || 'aggressive_paper') as RiskPresetKey

  const ratchetLabel = String(challenge?.ratchet_stage ?? riskState?.stage_label ?? riskState?.ratchet_stage ?? 'Stage 1')
  const stageIdx = isFiniteNum(riskState?.stage_idx)
    ? Math.min(3, Math.max(0, riskState.stage_idx))
    : ratchetLabel.includes('4') || ratchetLabel.includes('5%')
      ? 3
      : ratchetLabel.includes('3') || ratchetLabel.includes('8%')
        ? 2
        : ratchetLabel.includes('2') || ratchetLabel.includes('12%')
          ? 1
          : 0

  const curveData = (Array.isArray(challenge?.equity_curve) ? challenge.equity_curve : []).map((pt, i) => ({
    label: pt.label || `T${pt.trade ?? pt.idx ?? i}`,
    equity: isFiniteNum(pt.equity_usd)
      ? pt.equity_usd
      : isFiniteNum(pt.equity_inr)
        ? pt.equity_inr / 90
        : 0,
    vault: isFiniteNum(pt.vault_usd)
      ? pt.vault_usd
      : isFiniteNum(pt.vault_inr)
        ? pt.vault_inr / 90
        : 0,
  }))

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault()
    setEvalError(null)
    const entryNum = Number(entry)
    const slNum = Number(sl)
    const tp1Num = Number(tp1)

    if (!Number.isFinite(entryNum) || entryNum <= 0 || !Number.isFinite(slNum) || slNum <= 0 || !Number.isFinite(tp1Num) || tp1Num <= 0) {
      setEvalError('Enter valid positive numbers for Entry, SL, and TP1.')
      return
    }
    setEvalBusy(true)
    try {
      const res = await evaluateOsRisk({
        symbol: calcSymbol.toUpperCase(),
        direction: side.toUpperCase() as 'LONG' | 'SHORT',
        entry_price: entryNum,
        stop_loss_px: slNum,
        take_profit_px: tp1Num,
        equity_usd: isFiniteNum(equityUsd) ? equityUsd : undefined,
        preset: activePreset,
      })
      setEvalResult(res)
    } catch (err: any) {
      setEvalError(formatApiError(err, 'Risk gate evaluation failed.'))
    } finally {
      setEvalBusy(false)
    }
  }

  const evalApproved = Boolean(
    evalResult?.approved || String(evalResult?.verdict || '').toUpperCase() === 'APPROVED'
  )
  const evalReasons = [
    ...(Array.isArray(evalResult?.reasons) ? evalResult.reasons : []),
    ...(Array.isArray(evalResult?.rejection_reasons) ? evalResult.rejection_reasons : []),
  ].filter(Boolean)

  return (
    <div className="space-y-4">
      {/* Honest Experimental Target Disclaimer Banner */}
      <div className="rounded-xl border border-accent-yellow/30 bg-accent-yellow/[0.06] px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-start sm:items-center gap-2.5 text-xs text-text-secondary">
          <AlertTriangle size={15} className="text-accent-yellow shrink-0 mt-0.5 sm:mt-0" />
          <span>
            <strong className="text-accent-yellow font-semibold">Experimental Paper Target:</strong>{' '}
            {challenge?.disclaimer ||
              '₹1,000 → $1,000,000 in 100 trades is a high-variance quantitative simulation target, never guaranteed. Live trading remains locked.'}
          </span>
        </div>
        {confirmReset ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setConfirmReset(false)
                onResetChallenge(activePreset)
              }}
              disabled={busyReset}
              className="px-2.5 py-1 rounded-md bg-accent-red text-white font-mono text-[10px] font-bold tracking-[0.06em]"
            >
              CONFIRM RESET
            </button>
            <button
              onClick={() => setConfirmReset(false)}
              className="px-2 py-1 rounded-md border border-white/[0.1] text-text-secondary hover:text-white font-mono text-[10px]"
            >
              CANCEL
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirmReset(true)}
            disabled={busyReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.1] bg-dark-950/60 text-text-secondary hover:text-white hover:border-accent-red/40 font-mono text-[10px] shrink-0 transition-colors"
          >
            <RotateCcw size={11} />
            Reset Challenge
          </button>
        )}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="glass rounded-xl p-3.5 col-span-2 lg:col-span-1">
          <div className="label-micro text-text-muted">Current Equity</div>
          <div className="font-mono text-lg font-bold text-white mt-1.5 tabular-nums">{fmtInr(equityInr, 0)}</div>
          <div className="font-mono text-[11px] text-accent-gold mt-0.5 tabular-nums">{fmtUsd(equityUsd, 2)}</div>
        </div>

        <div className="glass rounded-xl p-3.5 border border-accent-green/20">
          <div className="label-micro text-accent-green flex items-center gap-1">
            <Lock size={10} /> Profit-Lock Vault
          </div>
          <div className="font-mono text-lg font-bold text-accent-green mt-1.5 tabular-nums">{fmtInr(vaultInr, 0)}</div>
          <div className="font-mono text-[11px] text-text-muted mt-0.5 tabular-nums">{fmtUsd(vaultUsd, 2)}</div>
        </div>

        <div className="glass rounded-xl p-3.5">
          <div className="label-micro text-text-muted">Trades</div>
          <div className="font-mono text-lg font-bold text-white mt-1.5 tabular-nums">
            {tradesCount} <span className="text-text-muted text-sm">/ {maxTrades}</span>
          </div>
          <div className="w-full h-1 rounded-full bg-dark-700 mt-2 overflow-hidden">
            <div
              className="h-full rounded-full bg-accent-gold"
              style={{ width: `${Math.min(100, (tradesCount / Math.max(1, maxTrades)) * 100)}%` }}
            />
          </div>
        </div>

        <div className="glass rounded-xl p-3.5">
          <div className="label-micro text-text-muted">Win Rate</div>
          <div className="font-mono text-lg font-bold text-white mt-1.5 tabular-nums">
            {wrPct !== null ? `${wrPct.toFixed(1)}%` : '—'}
          </div>
          <span className="inline-block mt-1 font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-accent-gold/12 border border-accent-gold/30 text-accent-gold">
            BAND {wrBand}
          </span>
        </div>

        <div className="glass rounded-xl p-3.5">
          <div className="label-micro text-text-muted">Net Profit Factor</div>
          <div className="font-mono text-lg font-bold text-white mt-1.5 tabular-nums">
            {isFiniteNum(pf) ? pf.toFixed(2) : '—'}
          </div>
          <div className="font-mono text-[10px] text-text-muted mt-0.5">
            Exp: {fmtPct(challenge?.expectancy_pct, 2)}
          </div>
        </div>

        <div className="glass rounded-xl p-3.5">
          <div className="label-micro text-text-muted">Max Drawdown</div>
          <div className="font-mono text-lg font-bold text-accent-red mt-1.5 tabular-nums">
            {isFiniteNum(maxDd) ? `${Math.abs(maxDd).toFixed(2)}%` : '0.00%'}
          </div>
          <div className="font-mono text-[10px] text-text-muted mt-0.5">
            Progress: {isFiniteNum(challenge?.progress_pct) ? `${challenge.progress_pct.toFixed(2)}%` : '0.00%'}
          </div>
        </div>
      </div>

      {/* Risk Preset Selector + Compounding Step-Down Ratchet Visual */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 glass rounded-xl p-4 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} className="text-accent-gold" />
                <h3 className="font-display font-semibold text-sm text-white">Risk Preset Selector</h3>
              </div>
              {busyPreset && <Loader2 size={13} className="animate-spin text-accent-gold" />}
            </div>

            <div className="grid grid-cols-1 gap-2">
              {RISK_PRESETS.map((p) => {
                const selected = activePreset === p.key
                return (
                  <button
                    key={p.key}
                    onClick={() => onPresetChange(p.key)}
                    disabled={busyPreset}
                    className={`w-full text-left rounded-lg p-3 border transition-all ${
                      selected
                        ? `${p.tone} shadow-[0_0_20px_-8px_rgba(217,168,78,0.45)]`
                        : 'bg-dark-950/60 border-white/[0.06] hover:border-white/[0.15] text-text-secondary'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold tracking-[0.08em] text-white">{p.label}</span>
                      <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-black/30 border border-white/[0.08]">
                        {p.badge}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] mt-1.5 opacity-90">
                      <span>{p.riskSummary}</span>
                      <span>{p.levCap}</span>
                      <span>{p.bufferRule}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Step-Down Ratchet Visual */}
          <div className="pt-3 border-t border-white/[0.06]">
            <div className="flex items-center justify-between mb-2">
              <span className="label-micro text-text-secondary">Compounding Step-Down Ratchet</span>
              <span className="font-mono text-[10px] text-accent-gold">18 → 12 → 8 → 5%</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {RATCHET_STAGES.map((st, idx) => {
                const active = idx === stageIdx
                const done = idx < stageIdx
                return (
                  <div
                    key={st.tier}
                    className={`rounded-lg p-2 border font-mono text-center transition-colors ${
                      active
                        ? 'bg-accent-gold/15 border-accent-gold/50 text-white'
                        : done
                          ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
                          : 'bg-dark-950/60 border-white/[0.06] text-text-muted'
                    }`}
                  >
                    <div className="text-[9px] uppercase tracking-[0.08em]">{st.tier}</div>
                    <div className="text-sm font-bold mt-0.5">{st.risk}</div>
                    <div className="text-[9px] opacity-80">{st.range}</div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Interactive SL-First Risk & Liquidation Buffer Calculator */}
        <div className="xl:col-span-7 glass rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <Calculator size={14} className="text-accent-gold" />
              <div>
                <h3 className="font-display font-semibold text-sm text-white leading-none">
                  SL-First Risk &amp; Liquidation Buffer Gate
                </h3>
                <p className="label-micro text-text-muted mt-1">POST /api/os/risk/evaluate · Requires Buffer ≥ 2.5×</p>
              </div>
            </div>
            <span className="font-mono text-[10px] text-text-muted">LLM cannot bypass</span>
          </div>

          <form onSubmit={handleEvaluate} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 mt-3">
            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">Symbol</span>
              <input
                value={calcSymbol}
                onChange={(e) => setCalcSymbol(e.target.value.toUpperCase())}
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-2.5 py-1.5 font-mono text-xs text-white focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">Side</span>
              <div className="grid grid-cols-2 rounded-lg overflow-hidden border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setSide('long')}
                  className={`py-1.5 font-mono text-[10px] font-bold ${
                    side === 'long' ? 'bg-accent-green/25 text-accent-green' : 'bg-dark-950/80 text-text-muted'
                  }`}
                >
                  LONG
                </button>
                <button
                  type="button"
                  onClick={() => setSide('short')}
                  className={`py-1.5 font-mono text-[10px] font-bold ${
                    side === 'short' ? 'bg-accent-red/25 text-accent-red' : 'bg-dark-950/80 text-text-muted'
                  }`}
                >
                  SHORT
                </button>
              </div>
            </label>

            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">Entry</span>
              <input
                type="number"
                step="any"
                value={entry}
                onChange={(e) => setEntry(e.target.value)}
                placeholder="95000"
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-2.5 py-1.5 font-mono text-xs text-white tabular-nums focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={sl}
                onChange={(e) => setSl(e.target.value)}
                placeholder="93800"
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-2.5 py-1.5 font-mono text-xs text-accent-red tabular-nums focus:border-accent-red/50 focus:outline-none"
              />
            </label>

            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">TP1</span>
              <input
                type="number"
                step="any"
                value={tp1}
                onChange={(e) => setTp1(e.target.value)}
                placeholder="98000"
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-2.5 py-1.5 font-mono text-xs text-accent-green tabular-nums focus:border-accent-green/50 focus:outline-none"
              />
            </label>

            <label className="col-span-1">
              <span className="label-micro text-text-muted block mb-1">TP2 (Opt)</span>
              <input
                type="number"
                step="any"
                value={tp2}
                onChange={(e) => setTp2(e.target.value)}
                placeholder="100500"
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-2.5 py-1.5 font-mono text-xs text-text-primary tabular-nums focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            <div className="col-span-2 sm:col-span-6 flex items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-text-muted">
                Gate checks SL distance, leverage cap, liquidation buffer, fee/slippage net RR, and kill-switch.
              </span>
              <button
                type="submit"
                disabled={evalBusy}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-accent-gold/20 border border-accent-gold/50 text-accent-gold hover:bg-accent-gold/30 font-mono text-[11px] font-bold tracking-[0.06em] shrink-0 disabled:opacity-50"
              >
                {evalBusy ? <Loader2 size={12} className="animate-spin" /> : <Calculator size={12} />}
                Evaluate Risk Gate
              </button>
            </div>
          </form>

          {evalError && (
            <div className="mt-3 rounded-lg border border-accent-red/40 bg-accent-red/10 px-3 py-2 font-mono text-xs text-accent-red">
              {evalError}
            </div>
          )}

          {evalResult && (
            <div
              className={`mt-3 rounded-xl border p-3.5 ${
                evalApproved
                  ? 'border-accent-green/40 bg-accent-green/[0.07]'
                  : 'border-accent-red/45 bg-accent-red/[0.08]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-[0.08em]">
                  {evalApproved ? (
                    <>
                      <CheckCircle2 size={15} className="text-accent-green" />
                      <span className="text-accent-green">GATE VERDICT: APPROVED</span>
                    </>
                  ) : (
                    <>
                      <XCircle size={15} className="text-accent-red" />
                      <span className="text-accent-red">GATE VERDICT: REJECTED</span>
                    </>
                  )}
                </div>
                <span className="font-mono text-[10px] text-text-muted">
                  Stage: {evalResult.stage_label ?? evalResult.ratchet_stage ?? ratchetLabel}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mt-2.5 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="text-[9.5px] text-text-muted uppercase">Position Size</div>
                  <div className="text-white font-bold mt-0.5">
                    {fmtUsd(evalResult.position_size_usd ?? evalResult.notional_usd, 2)}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-text-muted uppercase">Leverage</div>
                  <div className="text-accent-gold font-bold mt-0.5">
                    {isFiniteNum(evalResult.leverage ?? evalResult.effective_leverage)
                      ? `${Number(evalResult.leverage ?? evalResult.effective_leverage).toFixed(1)}x`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-text-muted uppercase">Est. Liq Dist</div>
                  <div className="text-text-primary font-semibold mt-0.5">
                    {isFiniteNum(evalResult.est_liq_dist_pct ?? evalResult.liq_distance_pct)
                      ? `${Number(evalResult.est_liq_dist_pct ?? evalResult.liq_distance_pct).toFixed(2)}%`
                      : '—'}
                    <span className="block text-[9.5px] text-text-muted">
                      {fmtPrice(evalResult.est_liq_price ?? evalResult.liq_price)}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-text-muted uppercase">Buffer Ratio</div>
                  <div
                    className={`font-bold mt-0.5 ${
                      isFiniteNum(evalResult.liq_buffer_ratio) && evalResult.liq_buffer_ratio >= 2.5
                        ? 'text-accent-green'
                        : 'text-accent-red'
                    }`}
                  >
                    {isFiniteNum(evalResult.liq_buffer_ratio) ? `${evalResult.liq_buffer_ratio.toFixed(2)}×` : '—'}
                    <span className="text-[9.5px] text-text-muted font-normal"> / ≥2.5×</span>
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-text-muted uppercase">Net RR</div>
                  <div className="text-white font-bold mt-0.5">
                    {isFiniteNum(evalResult.net_rr) ? `${evalResult.net_rr.toFixed(2)}R` : '—'}
                  </div>
                </div>
              </div>

              {evalReasons.length > 0 && (
                <ul className="mt-2.5 pt-2 border-t border-white/[0.06] space-y-0.5 text-[11px] text-text-secondary list-disc list-inside">
                  {evalReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Recharts Equity Curve */}
      <div className="glass rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <TrendingUp size={14} className="text-accent-gold" />
            <h3 className="font-display font-semibold text-sm text-white">Challenge Equity &amp; Vault Curve (USD)</h3>
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px]">
            <span className="inline-flex items-center gap-1 text-accent-gold">
              <span className="w-2 h-2 rounded-full bg-accent-gold" /> Equity
            </span>
            <span className="inline-flex items-center gap-1 text-accent-green">
              <span className="w-2 h-2 rounded-full bg-accent-green" /> Locked Vault
            </span>
          </div>
        </div>
        <div className="h-64 w-full">
          {curveData.length < 2 ? (
            <div className="h-full flex items-center justify-center text-xs text-text-muted rounded-lg bg-dark-950/50 border border-white/[0.04]">
              Start Autopilot to accumulate equity curve points (minimum 2 snapshots).
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={curveData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="osEqFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#d9a84e" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#d9a84e" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="osVaultFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#35d99a" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#35d99a" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={{ fill: '#5d6779', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#5d6779', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0d1017',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: 8,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <Area type="monotone" dataKey="equity" name="Equity ($)" stroke="#d9a84e" fill="url(#osEqFill)" strokeWidth={2} />
                <Area type="monotone" dataKey="vault" name="Vault ($)" stroke="#35d99a" fill="url(#osVaultFill)" strokeWidth={1.6} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  )
}
