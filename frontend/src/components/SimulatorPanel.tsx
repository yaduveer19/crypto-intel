'use client'
import React, { useEffect, useState } from 'react'
import { Loader2, Play } from 'lucide-react'
import { runSimulation } from '@/lib/api'
import { clamp, coinOf, fmtExactLevel, fmtPct, fmtSignedUsd, isFiniteNum } from './dashboard/format'

interface SimulatorPanelProps {
  activeSymbol?: string
}

const SHOCK_PRESETS = [-10, -5, -2, 5, 10]

export default function SimulatorPanel({ activeSymbol = 'BTCUSDT' }: SimulatorPanelProps) {
  const [symbol, setSymbol] = useState(activeSymbol)
  const [shock, setShock] = useState('-5')
  const [portfolio, setPortfolio] = useState('10000')
  const [result, setResult] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    setSymbol(activeSymbol)
  }, [activeSymbol])

  const execute = async (overrideShock?: number) => {
    const shockNum = overrideShock !== undefined ? overrideShock : Number(shock)
    const portNum = Number(portfolio)

    if (!Number.isFinite(shockNum) || shockNum < -90 || shockNum > 200) {
      setValidationError('Enter a valid shock between -90% and +200%.')
      return
    }
    if (!Number.isFinite(portNum) || portNum <= 0) {
      setValidationError('Enter a valid positive portfolio USD value.')
      return
    }

    setValidationError(null)
    if (overrideShock !== undefined) setShock(String(overrideShock))
    setLoading(true)
    try {
      const res = await runSimulation(symbol, shockNum, portNum)
      setResult(res)
    } catch (err: any) {
      setResult({ error: err?.message || 'Simulation failed.' })
    }
    setLoading(false)
  }

  const crossImpact = Array.isArray(result?.cross_asset_impact) ? result.cross_asset_impact : []
  const maxAbsMove = Math.max(
    1,
    ...crossImpact.map((c: any) => (isFiniteNum(c?.estimated_move_pct) ? Math.abs(c.estimated_move_pct) : 0))
  )

  return (
    <div className="space-y-3 font-mono">
      <div className="flex items-center justify-between">
        <span className="label-micro !text-[9px] text-text-secondary">Stress Simulator</span>
        <span className="text-[9.5px] text-text-muted">BETA-WEIGHTED</span>
      </div>

      {/* Inputs */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[9px] text-text-muted uppercase tracking-[0.1em] mb-1">Shock Asset</label>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="w-full bg-dark-950 text-text-primary text-xs rounded-md px-2 py-1.5 border border-white/[0.08] focus:outline-none focus:border-accent-gold/50"
          >
            <option value="BTCUSDT">BTC/USDT</option>
            <option value="ETHUSDT">ETH/USDT</option>
            <option value="SOLUSDT">SOL/USDT</option>
          </select>
        </div>
        <div>
          <label className="block text-[9px] text-text-muted uppercase tracking-[0.1em] mb-1">Shock %</label>
          <input
            type="number"
            step="0.5"
            value={shock}
            onChange={(e) => setShock(e.target.value)}
            className="w-full bg-dark-950 text-text-primary text-xs rounded-md px-2 py-1.5 border border-white/[0.08] tabular-nums focus:outline-none focus:border-accent-gold/50"
            placeholder="-5"
          />
        </div>
      </div>

      {/* Editable Portfolio USD */}
      <div>
        <label className="block text-[9px] text-text-muted uppercase tracking-[0.1em] mb-1">Portfolio Size (USD)</label>
        <input
          type="number"
          min="1"
          step="500"
          value={portfolio}
          onChange={(e) => setPortfolio(e.target.value)}
          className="w-full bg-dark-950 text-text-primary text-xs rounded-md px-2.5 py-1.5 border border-white/[0.08] tabular-nums focus:outline-none focus:border-accent-gold/50"
          placeholder="10000"
        />
      </div>

      {/* Preset shock buttons */}
      <div className="grid grid-cols-5 gap-1">
        {SHOCK_PRESETS.map((p) => {
          const active = Number(shock) === p
          return (
            <button
              key={p}
              type="button"
              onClick={() => execute(p)}
              disabled={loading}
              className={`py-1 rounded border text-[10px] font-semibold tabular-nums transition-colors ${
                active
                  ? p < 0
                    ? 'bg-accent-red/15 border-accent-red/40 text-accent-red'
                    : 'bg-accent-green/15 border-accent-green/40 text-accent-green'
                  : 'bg-dark-950/70 border-white/[0.07] text-text-secondary hover:text-text-primary hover:border-white/[0.14]'
              }`}
            >
              {p > 0 ? `+${p}%` : `${p}%`}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        onClick={() => execute()}
        disabled={loading}
        className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-[11px] font-semibold uppercase tracking-[0.1em] bg-accent-gold/[0.13] border border-accent-gold/35 text-accent-gold hover:bg-accent-gold/[0.22] disabled:opacity-50 transition-colors"
      >
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3" />}
        <span>{loading ? 'Running Stress Test' : 'Run Simulation'}</span>
      </button>

      {validationError && (
        <div className="text-[10.5px] text-accent-yellow bg-accent-yellow/[0.07] border border-accent-yellow/25 rounded-md px-2.5 py-1.5">
          {validationError}
        </div>
      )}

      {result?.error && (
        <div className="text-[10.5px] text-accent-red bg-accent-red/[0.07] border border-accent-red/25 rounded-md px-2.5 py-1.5">
          {result.error}
        </div>
      )}

      {result && !result.error && (
        <div className="space-y-2.5 pt-1 tabular-nums">
          <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] px-3 py-2 flex items-center justify-between">
            <span className="text-[10px] text-text-muted uppercase tracking-[0.1em]">Net Impact</span>
            <span
              className={`text-xs font-semibold ${
                isFiniteNum(result.portfolio_impact_pct) && result.portfolio_impact_pct < 0
                  ? 'text-accent-red'
                  : 'text-accent-green'
              }`}
            >
              {fmtPct(result.portfolio_impact_pct, 2)} ({fmtSignedUsd(result.portfolio_impact_usd)})
            </span>
          </div>

          {crossImpact.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[9px] text-text-muted uppercase tracking-[0.12em]">Cross-Asset PnL Curve</div>
              {crossImpact.map((c: any, i: number) => {
                const mv = isFiniteNum(c?.estimated_move_pct) ? c.estimated_move_pct : 0
                const pctWidth = clamp((Math.abs(mv) / maxAbsMove) * 100, 4, 100)
                const isNeg = mv < 0
                return (
                  <div key={i} className="rounded-md bg-dark-950/60 border border-white/[0.05] px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-semibold text-text-primary">{coinOf(c.symbol || '')}</span>
                      <span className={isNeg ? 'text-accent-red' : 'text-accent-green'}>
                        {fmtPct(mv, 2)} → {fmtExactLevel(c.estimated_price)}
                      </span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                      <span className="absolute top-0 bottom-0 left-1/2 w-px bg-white/20" />
                      <div
                        className={`absolute top-0 bottom-0 rounded-full ${isNeg ? 'bg-accent-red' : 'bg-accent-green'}`}
                        style={{
                          left: isNeg ? `${50 - pctWidth / 2}%` : '50%',
                          width: `${pctWidth / 2}%`,
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {Array.isArray(result.stop_losses_triggered) && (
            <div
              className={`rounded-md border px-2.5 py-1.5 text-[10.5px] ${
                result.stop_losses_triggered.length > 0
                  ? 'border-accent-red/30 bg-accent-red/[0.07] text-accent-red'
                  : 'border-accent-green/25 bg-accent-green/[0.06] text-accent-green'
              }`}
            >
              {result.stop_losses_triggered.length > 0
                ? `${result.stop_losses_triggered.length} stop loss level(s) breached`
                : 'No stop loss levels breached'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
