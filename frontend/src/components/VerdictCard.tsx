'use client'
import React, { useMemo, useState } from 'react'
import { ArrowRight, Check, Loader2 } from 'lucide-react'
import { paperOpen } from '@/lib/api'
import { clamp, coinOf, fmtExactLevel, fmtPct, isFiniteNum } from './dashboard/format'

interface VerdictCardProps {
  symbol: string
  bias?: string
  tier?: string
  entryPrice?: number | null
  stopLoss?: number | null
  tp1?: number | null
  tp2?: number | null
  reasoning?: string
  currentPrice?: number | null
  conviction?: number | null
  rrRatio?: number | null
  consensus?: { bulls?: number; bears?: number; neutral?: number; total?: number } | null
  loading?: boolean
}

export default function VerdictCard({
  symbol,
  bias,
  tier,
  entryPrice,
  stopLoss,
  tp1,
  tp2,
  reasoning,
  currentPrice,
  conviction,
  rrRatio,
  consensus,
  loading,
}: VerdictCardProps) {
  const [staging, setStaging] = useState(false)
  const [stageMsg, setStageMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const biasUpper = (bias || '').toUpperCase()
  const isBull = biasUpper === 'BULL'
  const isBear = biasUpper === 'BEAR'

  const cardBorder = isBull
    ? 'border-accent-green/25 shadow-[inset_0_1px_0_rgba(53,217,154,0.28),0_12px_32px_-16px_rgba(0,0,0,0.75)]'
    : isBear
      ? 'border-accent-red/25 shadow-[inset_0_1px_0_rgba(244,88,111,0.28),0_12px_32px_-16px_rgba(0,0,0,0.75)]'
      : 'border-white/[0.065]'

  const biasText = isBull
    ? 'text-accent-green'
    : isBear
      ? 'text-accent-red'
      : 'text-accent-gold'

  const tierPill =
    tier === 'HIGH'
      ? 'text-accent-green border-accent-green/30 bg-accent-green/[0.08]'
      : tier === 'MOD'
        ? 'text-accent-gold border-accent-gold/30 bg-accent-gold/[0.08]'
        : 'text-text-secondary border-white/[0.10] bg-white/[0.03]'

  // Compute R:R if not provided by backend
  const computedRR = useMemo(() => {
    if (isFiniteNum(rrRatio) && rrRatio > 0) return rrRatio
    if (isFiniteNum(entryPrice) && isFiniteNum(stopLoss) && isFiniteNum(tp1)) {
      const risk = Math.abs(entryPrice - stopLoss)
      const reward = Math.abs(tp1 - entryPrice)
      if (risk > 0 && Number.isFinite(reward / risk)) return reward / risk
    }
    return null
  }, [rrRatio, entryPrice, stopLoss, tp1])

  // Horizontal Risk/Reward price ladder positions
  const ladder = useMemo(() => {
    const levels = [
      { key: 'STOP', value: stopLoss, color: '#f4586f', labelClass: 'text-accent-red' },
      { key: 'ENTRY', value: entryPrice, color: '#e9ecf4', labelClass: 'text-text-primary' },
      { key: 'TP1', value: tp1, color: '#35d99a', labelClass: 'text-accent-green' },
      { key: 'TP2', value: tp2, color: '#d9a84e', labelClass: 'text-accent-gold' },
    ].filter((l): l is { key: string; value: number; color: string; labelClass: string } =>
      isFiniteNum(l.value) && l.value > 0
    )

    if (levels.length < 2) return null

    const spot = isFiniteNum(currentPrice) && currentPrice > 0 ? currentPrice : null
    const allVals = spot !== null ? [...levels.map((l) => l.value), spot] : levels.map((l) => l.value)
    const min = Math.min(...allVals)
    const max = Math.max(...allVals)
    const span = max - min || min * 0.01 || 1
    const pctOf = (v: number) => clamp(((v - min) / span) * 100, 2, 98)

    const stopObj = levels.find((l) => l.key === 'STOP')
    const entryObj = levels.find((l) => l.key === 'ENTRY')
    const tpObj = levels.find((l) => l.key === 'TP2') || levels.find((l) => l.key === 'TP1')

    return {
      levels: levels.map((l) => ({
        ...l,
        pos: pctOf(l.value),
        distPct:
          isFiniteNum(entryPrice) && entryPrice > 0 && l.key !== 'ENTRY'
            ? ((l.value - entryPrice) / entryPrice) * 100
            : null,
      })),
      spotPos: spot !== null ? pctOf(spot) : null,
      riskBand:
        stopObj && entryObj
          ? {
              left: Math.min(pctOf(stopObj.value), pctOf(entryObj.value)),
              width: Math.abs(pctOf(entryObj.value) - pctOf(stopObj.value)),
            }
          : null,
      rewardBand:
        tpObj && entryObj
          ? {
              left: Math.min(pctOf(tpObj.value), pctOf(entryObj.value)),
              width: Math.abs(pctOf(tpObj.value) - pctOf(entryObj.value)),
            }
          : null,
    }
  }, [stopLoss, entryPrice, tp1, tp2, currentPrice])

  const effectiveConviction = isFiniteNum(conviction) ? clamp(conviction, 0, 100) : null
  const canStage = isBull || isBear

  const handleStageTrade = async () => {
    if (!canStage || staging) return
    setStaging(true)
    setStageMsg(null)
    try {
      const side = isBull ? 'long' : 'short'
      const riskPayload: { sl?: number; tp1?: number; tp2?: number } = {}
      if (isFiniteNum(stopLoss) && stopLoss > 0) riskPayload.sl = stopLoss
      if (isFiniteNum(tp1) && tp1 > 0) riskPayload.tp1 = tp1
      if (isFiniteNum(tp2) && tp2 > 0) riskPayload.tp2 = tp2
      await paperOpen(symbol, side, 500, riskPayload)
      setStageMsg({
        ok: true,
        text: `Staged ${side.toUpperCase()} $500 ${coinOf(symbol)} paper order`,
      })
    } catch (err: any) {
      setStageMsg({
        ok: false,
        text: err?.message ? `Order failed: ${err.message}` : 'Failed to stage paper trade',
      })
    }
    setStaging(false)
  }

  if (loading) {
    return (
      <div className="glass rounded-xl p-5 border border-white/[0.06] animate-pulse h-[264px] space-y-4">
        <div className="flex justify-between">
          <div className="h-5 w-28 rounded bg-white/[0.06]" />
          <div className="h-7 w-20 rounded bg-white/[0.06]" />
        </div>
        <div className="h-2.5 w-full rounded bg-white/[0.05]" />
        <div className="h-14 w-full rounded bg-white/[0.05]" />
        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-12 rounded bg-white/[0.05]" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={`glass rounded-xl p-5 border relative overflow-hidden ${cardBorder}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="label-micro !text-[9px] text-text-muted">Synthesized Verdict</span>
            {consensus && isFiniteNum(consensus.total) && consensus.total > 0 && (
              <span className="font-mono text-[9.5px] text-text-secondary tabular-nums">
                {consensus.bulls ?? 0}B / {consensus.bears ?? 0}S / {consensus.neutral ?? 0}N
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2.5 mt-1">
            <h3 className="text-[19px] font-semibold text-text-primary font-display tracking-tight">
              {coinOf(symbol)}<span className="text-text-muted font-mono text-sm">/USDT</span>
            </h3>
            {isFiniteNum(currentPrice) && currentPrice > 0 && (
              <span className="font-mono text-xs text-text-secondary tabular-nums">
                Spot {fmtExactLevel(currentPrice)}
              </span>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className={`font-mono text-[22px] leading-none font-semibold tracking-tight ${biasText}`}>
            {biasUpper || 'WAIT'}
          </div>
          <div className="flex items-center justify-end gap-1.5 mt-1.5">
            {tier && (
              <span className={`font-mono text-[9px] font-semibold uppercase tracking-[0.12em] px-1.5 py-0.5 rounded border ${tierPill}`}>
                {tier}
              </span>
            )}
            {computedRR !== null && (
              <span className="font-mono text-[9.5px] text-accent-gold border border-accent-gold/25 bg-accent-gold/[0.06] rounded px-1.5 py-0.5 tabular-nums">
                1:{computedRR.toFixed(2)} R:R
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Geometric conviction bar */}
      {effectiveConviction !== null && (
        <div className="mt-3.5">
          <div className="flex items-center justify-between text-[10px] font-mono mb-1">
            <span className="text-text-muted uppercase tracking-[0.12em]">Conviction</span>
            <span className="text-text-primary font-semibold tabular-nums">{Math.round(effectiveConviction)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden flex gap-0.5">
            {Array.from({ length: 20 }).map((_, idx) => {
              const filled = (idx + 1) * 5 <= effectiveConviction
              return (
                <span
                  key={idx}
                  className={`flex-1 rounded-[1px] transition-colors ${
                    filled
                      ? isBull
                        ? 'bg-accent-green'
                        : isBear
                          ? 'bg-accent-red'
                          : 'bg-accent-gold'
                      : 'bg-transparent'
                  }`}
                />
              )
            })}
          </div>
        </div>
      )}

      {/* Horizontal Risk/Reward Price Ladder */}
      {ladder && (
        <div className="mt-4 pt-3.5 border-t border-white/[0.055]">
          <div className="flex items-center justify-between text-[9.5px] font-mono text-text-muted mb-2">
            <span className="uppercase tracking-[0.12em]">Price Ladder</span>
            {ladder.spotPos !== null && (
              <span className="text-accent-gold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rotate-45 bg-accent-gold inline-block" />
                Live Spot
              </span>
            )}
          </div>
          <div className="relative h-7 flex items-center">
            {/* Base track */}
            <div className="w-full h-1.5 rounded-full bg-white/[0.06] relative">
              {ladder.riskBand && (
                <div
                  className="absolute top-0 bottom-0 bg-accent-red/35 rounded-full"
                  style={{ left: `${ladder.riskBand.left}%`, width: `${ladder.riskBand.width}%` }}
                />
              )}
              {ladder.rewardBand && (
                <div
                  className="absolute top-0 bottom-0 bg-accent-green/35 rounded-full"
                  style={{ left: `${ladder.rewardBand.left}%`, width: `${ladder.rewardBand.width}%` }}
                />
              )}
            </div>

            {/* Level ticks */}
            {ladder.levels.map((lvl) => (
              <div
                key={lvl.key}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                style={{ left: `${lvl.pos}%` }}
                title={`${lvl.key}: ${fmtExactLevel(lvl.value)}`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border-2 border-dark-900"
                  style={{ backgroundColor: lvl.color }}
                />
              </div>
            ))}

            {/* Live spot diamond marker */}
            {ladder.spotPos !== null && (
              <div
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10"
                style={{ left: `${ladder.spotPos}%` }}
                title={`Live Spot: ${fmtExactLevel(currentPrice)}`}
              >
                <span className="block w-3 h-3 rotate-45 bg-accent-gold border border-dark-900 shadow-[0_0_10px_rgba(217,168,78,0.85)]" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4 Price Levels with % distances */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 font-mono tabular-nums">
        {[
          { label: 'Stop', value: stopLoss, color: 'text-accent-red' },
          { label: 'Entry', value: entryPrice, color: 'text-text-primary' },
          { label: 'TP1', value: tp1, color: 'text-accent-green' },
          { label: 'TP2', value: tp2, color: 'text-accent-gold' },
        ].map((item) => {
          const dist =
            item.label !== 'Entry' &&
            isFiniteNum(entryPrice) &&
            entryPrice > 0 &&
            isFiniteNum(item.value)
              ? ((item.value - entryPrice) / entryPrice) * 100
              : null
          return (
            <div key={item.label} className="rounded-lg bg-dark-950/60 border border-white/[0.05] px-2.5 py-2">
              <div className="flex items-center justify-between text-[9px] text-text-muted uppercase tracking-[0.1em]">
                <span>{item.label}</span>
                {dist !== null && (
                  <span className={dist >= 0 ? 'text-accent-green/80' : 'text-accent-red/80'}>
                    {fmtPct(dist, 1)}
                  </span>
                )}
              </div>
              <div className={`text-[12px] font-semibold mt-1 truncate ${item.color}`}>
                {fmtExactLevel(item.value)}
              </div>
            </div>
          )
        })}
      </div>

      {/* Reasoning + Stage Paper Trade CTA */}
      <div className="mt-3.5 pt-3 border-t border-white/[0.055] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-[11.5px] text-text-secondary leading-relaxed flex-1">
          {reasoning || 'Synthesizing multi-lane technical, flow, narrative, and macro context.'}
        </p>

        <button
          type="button"
          onClick={handleStageTrade}
          disabled={!canStage || staging}
          className={`shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] border transition-colors ${
            canStage
              ? 'bg-accent-gold/[0.12] border-accent-gold/35 text-accent-gold hover:bg-accent-gold/[0.20] disabled:opacity-50'
              : 'bg-white/[0.03] border-white/[0.08] text-text-muted cursor-not-allowed'
          }`}
          title={canStage ? 'Open $500 paper trade with SL/TP1/TP2' : 'Directional bias required to stage trade'}
        >
          {staging ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : stageMsg?.ok ? (
            <Check className="w-3.5 h-3.5 text-accent-green" />
          ) : (
            <ArrowRight className="w-3.5 h-3.5" />
          )}
          <span>{staging ? 'Staging' : 'Stage Paper Trade'}</span>
        </button>
      </div>

      {stageMsg && (
        <div
          className={`mt-2 text-[10.5px] font-mono px-2.5 py-1.5 rounded-md border ${
            stageMsg.ok
              ? 'text-accent-green bg-accent-green/[0.07] border-accent-green/25'
              : 'text-accent-red bg-accent-red/[0.07] border-accent-red/25'
          }`}
        >
          {stageMsg.text}
        </div>
      )}
    </div>
  )
}
