'use client'
import React, { useState } from 'react'
import {
  Activity,
  Cpu,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  OctagonX,
  HardDrive,
} from 'lucide-react'
import type { OsStatusResponse } from '@/lib/osApi'
import { isFiniteNum } from '@/components/dashboard/format'

interface OsTopBarProps {
  status: OsStatusResponse | null
  autopilotBusy: boolean
  killBusy: boolean
  onToggleAutopilot: () => void
  onKillSwitch: () => void
  onResetKill: () => void
  connected: boolean
}

export default function OsTopBar({
  status,
  autopilotBusy,
  killBusy,
  onToggleAutopilot,
  onKillSwitch,
  onResetKill,
  connected,
}: OsTopBarProps) {
  const [confirmKill, setConfirmKill] = useState(false)

  const bus = status?.event_bus
  const seq = isFiniteNum(bus?.seq) ? bus.seq : 0
  const dropped = isFiniteNum(bus?.dropped) ? bus.dropped : 0
  const eps = isFiniteNum(bus?.eps) ? bus.eps.toFixed(1) : '0.0'

  const llmObj = typeof status?.llm_status === 'object' && status?.llm_status ? status.llm_status : null
  const providerRaw = llmObj?.active_provider || status?.default_llm_provider || 'nvidia'
  const providerLabel =
    providerRaw.toLowerCase() === 'nvidia'
      ? 'NVIDIA NIM'
      : providerRaw.toLowerCase() === 'opencode'
        ? 'OPENCODE'
        : providerRaw.toUpperCase()
  const llmConfigured = Boolean(llmObj?.configured)

  const ramBudget = isFiniteNum(status?.ram_budget_mb) ? `${Math.round(status.ram_budget_mb)} MB` : '5.8 GB Host'
  const running = Boolean(status?.autopilot_running)
  const killed = Boolean(
    status?.risk_state?.trading_halted ||
      status?.risk_state?.killed ||
      status?.risk_state?.kill_switch_active
  )
  const modeLabel = (status?.mode || 'paper').toLowerCase().includes('live') ? 'LIVE LOCKED' : 'PAPER DEFAULT'

  return (
    <div className="glass hairline-gold rounded-xl px-4 py-3 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
      {/* Left: Brand Mark + Safety Locks */}
      <div className="flex flex-wrap items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#e8c273] via-[#d9a84e] to-[#9b6e24] flex items-center justify-center text-dark-950 font-display font-extrabold text-[11px] tracking-tight shadow-[0_0_20px_-4px_rgba(217,168,78,0.5)]">
            YQ
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display font-bold text-[15px] text-white tracking-tight leading-none">
                YADUVEER QUANT OS
              </h1>
              <span className="font-mono text-[9.5px] font-semibold tracking-[0.12em] text-text-muted px-1.5 py-0.5 rounded bg-dark-950/70 border border-white/[0.06]">
                {status?.version ? `v${status.version}` : 'OS v1'}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className={`inline-flex items-center gap-1 font-mono text-[9.5px] font-semibold tracking-[0.1em] ${
                  connected ? 'text-accent-green' : 'text-accent-yellow'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected ? 'bg-accent-green animate-pulse-dot' : 'bg-accent-yellow'
                  }`}
                />
                {connected ? 'BUS ONLINE' : 'CONNECTING'}
              </span>
              <span className="text-white/15">|</span>
              <span className="font-mono text-[9.5px] text-text-muted uppercase tracking-[0.1em]">
                {status?.desktop_shell || 'PyWebView'} Shell
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-accent-gold/35 bg-accent-gold/10 text-accent-gold font-mono text-[10px] font-semibold tracking-[0.1em]">
            <ShieldAlert size={11} />
            {modeLabel}
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] bg-dark-950/70 text-text-secondary font-mono text-[10px] font-semibold tracking-[0.1em]">
            <Lock size={10} className="text-accent-green" />
            LIVE LOCKED
          </span>
        </div>
      </div>

      {/* Right: Telemetry Pills + Autopilot + Panic Kill-Switch */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Event Bus Telemetry */}
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-dark-950/75 border border-white/[0.06] font-mono text-[10.5px] tabular-nums">
          <Activity size={12} className="text-accent-gold shrink-0" />
          <span className="text-text-muted">SEQ</span>
          <span className="text-white font-semibold">{seq}</span>
          <span className="text-white/15">/</span>
          <span className="text-text-muted">DROP</span>
          <span className={dropped > 0 ? 'text-accent-red font-semibold' : 'text-text-secondary'}>{dropped}</span>
          <span className="text-white/15">/</span>
          <span className="text-text-muted">EPS</span>
          <span className="text-accent-green font-semibold">{eps}</span>
        </div>

        {/* LLM Brain Pill */}
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-dark-950/75 border border-white/[0.06] font-mono text-[10.5px]">
          <Cpu size={12} className={llmConfigured ? 'text-accent-green' : 'text-accent-gold'} />
          <span className="text-text-muted">LLM</span>
          <span className="text-white font-semibold">{providerLabel}</span>
          <span
            className={`h-1.5 w-1.5 rounded-full ${llmConfigured ? 'bg-accent-green' : 'bg-accent-yellow'}`}
            title={llmConfigured ? 'Configured in OS Vault' : 'Offline deterministic mode'}
          />
        </div>

        {/* RAM Budget Pill */}
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-dark-950/75 border border-white/[0.06] font-mono text-[10.5px] tabular-nums">
          <HardDrive size={12} className="text-accent-blue" />
          <span className="text-text-muted">RAM</span>
          <span className="text-text-primary font-semibold">{ramBudget}</span>
        </div>

        {/* Autopilot Start / Stop */}
        <button
          onClick={onToggleAutopilot}
          disabled={autopilotBusy || killed}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-[11px] font-semibold tracking-[0.08em] border transition-all disabled:opacity-50 ${
            running
              ? 'bg-accent-green/15 border-accent-green/45 text-accent-green glow-green hover:bg-accent-green/25'
              : 'bg-dark-800 border-white/[0.1] text-white hover:border-accent-gold/45 hover:text-accent-gold'
          }`}
        >
          {running ? <Square size={11} className="fill-current" /> : <Play size={11} className="fill-current" />}
          <span>{running ? 'AUTOPILOT: ON · STOP' : 'AUTOPILOT: START'}</span>
        </button>

        {/* Panic Kill-Switch / Instant Reset */}
        {killed ? (
          <button
            onClick={onResetKill}
            disabled={killBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold tracking-[0.08em] border border-accent-green/50 bg-accent-green/20 text-accent-green hover:bg-accent-green/30 transition-all disabled:opacity-50"
          >
            <RotateCcw size={12} />
            <span>KILLED · RESET</span>
          </button>
        ) : confirmKill ? (
          <div className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border border-accent-red/60 bg-accent-red/20">
            <button
              onClick={() => {
                setConfirmKill(false)
                onKillSwitch()
              }}
              disabled={killBusy}
              className="px-2 py-0.5 rounded bg-accent-red text-white font-mono text-[10px] font-bold tracking-[0.08em] hover:bg-accent-red/90"
            >
              CONFIRM HALT
            </button>
            <button
              onClick={() => setConfirmKill(false)}
              className="px-1.5 py-0.5 rounded text-text-secondary hover:text-white font-mono text-[10px]"
            >
              CANCEL
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirmKill(true)}
            disabled={killBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold tracking-[0.08em] border border-accent-red/50 bg-accent-red/15 text-accent-red hover:bg-accent-red/25 glow-red transition-all disabled:opacity-50"
          >
            <OctagonX size={13} />
            <span>KILL-SWITCH</span>
          </button>
        )}
      </div>
    </div>
  )
}
