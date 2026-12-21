'use client'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Brain,
  Cpu,
  Flame,
  LayoutGrid,
  Target,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import {
  getOsArenaLeaderboard,
  getOsChallengeStatus,
  getOsEvents,
  getOsIct,
  getOsLedgerCouncil,
  getOsLiqClusters,
  getOsLlmConfig,
  getOsRiskState,
  getOsStatus,
  getOsTop15,
  getOsTop15Snapshot,
  getOsVault,
  resetOsChallenge,
  resetOsKillSwitch,
  runOsBrainCycle,
  setOsRiskPreset,
  startOsAutopilot,
  stepOsArena,
  stopOsAutopilot,
  triggerOsKillSwitch,
  type OsArenaBot,
  type OsBrainCycleResponse,
  type OsChallengeStatus,
  type OsEventItem,
  type OsIctStructureResponse,
  type OsLiqClustersResponse,
  type OsLlmConfig,
  type OsRiskState,
  type OsStatusResponse,
  type OsTop15Ticker,
  type OsVaultResponse,
  type RiskPresetKey,
} from '@/lib/osApi'
import { extractList } from '@/components/os/osFormat'
import OsTopBar from '@/components/os/OsTopBar'
import MissionControlPanel from '@/components/os/MissionControlPanel'
import ChallengePanel from '@/components/os/ChallengePanel'
import ArenaPanel from '@/components/os/ArenaPanel'
import LiqIctLabPanel from '@/components/os/LiqIctLabPanel'
import BrainVaultPanel from '@/components/os/BrainVaultPanel'

type OsTab = 'mission' | 'challenge' | 'arena' | 'lab' | 'vault'

const OS_MODULES: Array<{ id: OsTab; label: string; sub: string; icon: LucideIcon }> = [
  { id: 'mission', label: 'MISSION CONTROL', sub: 'Top-15 · ICT · AI Council', icon: LayoutGrid },
  { id: 'challenge', label: '$1M CHALLENGE', sub: '₹1,000 → $1M · 100 Trades', icon: Target },
  { id: 'arena', label: 'TRADING ARENA', sub: '6-Bot Leaderboard', icon: Trophy },
  { id: 'lab', label: 'LIQ & ICT LAB', sub: 'Clusters · FVG · OB · VP', icon: Flame },
  { id: 'vault', label: 'BRAIN & VAULT', sub: 'NVIDIA NIM · Keyring · OSS', icon: Cpu },
]

export default function QuantOsPage() {
  const [activeTab, setActiveTab] = useState<OsTab>('mission')
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT')
  const [timeframe, setTimeframe] = useState<string>('15m')

  const [connected, setConnected] = useState(false)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [status, setStatus] = useState<OsStatusResponse | null>(null)
  const [deltaMap, setDeltaMap] = useState<Record<string, string>>({})
  const [tickers, setTickers] = useState<OsTop15Ticker[]>([])
  const [ict, setIct] = useState<OsIctStructureResponse | null>(null)
  const [liq, setLiq] = useState<OsLiqClustersResponse | null>(null)
  const [brainResult, setBrainResult] = useState<OsBrainCycleResponse | null>(null)
  const [brainHistory, setBrainHistory] = useState<OsBrainCycleResponse[]>([])
  const [events, setEvents] = useState<OsEventItem[]>([])
  const [riskState, setRiskState] = useState<OsRiskState | null>(null)
  const [challenge, setChallenge] = useState<OsChallengeStatus | null>(null)
  const [arenaBots, setArenaBots] = useState<OsArenaBot[]>([])
  const [arenaCycles, setArenaCycles] = useState<number | null>(null)
  const [llmConfig, setLlmConfig] = useState<OsLlmConfig | null>(null)
  const [vault, setVault] = useState<OsVaultResponse | null>(null)

  const [loadingIntel, setLoadingIntel] = useState(false)
  const [brainBusy, setBrainBusy] = useState(false)
  const [autopilotBusy, setAutopilotBusy] = useState(false)
  const [killBusy, setKillBusy] = useState(false)
  const [arenaBusy, setArenaBusy] = useState(false)
  const [presetBusy, setPresetBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)

  const activeSymbolRef = useRef(activeSymbol)
  activeSymbolRef.current = activeSymbol
  const timeframeRef = useRef(timeframe)
  timeframeRef.current = timeframe

  // Core status + bus + risk + scanner refresh
  const refreshCore = useCallback(async () => {
    const [stRes, snapRes, evRes, rkRes] = await Promise.allSettled([
      getOsStatus(),
      getOsTop15Snapshot(),
      getOsEvents(60),
      getOsRiskState(),
    ])

    let okCount = 0
    if (stRes.status === 'fulfilled') {
      okCount++
      setStatus(stRes.value)
    }
    if (snapRes.status === 'fulfilled') {
      okCount++
      const list = extractList<OsTop15Ticker>(snapRes.value, ['symbols', 'items', 'pairs'])
      setTickers(list)
    }
    if (evRes.status === 'fulfilled') {
      okCount++
      const list = extractList<OsEventItem>(evRes.value, ['events', 'items'])
      setEvents(list)
    }
    if (rkRes.status === 'fulfilled') {
      okCount++
      setRiskState(rkRes.value)
    }

    setConnected(okCount > 0)
    if (okCount === 0) {
      setBannerError('Quant OS backend (/api/os/*) is unreachable. Verify backend server is running on port 8000.')
    } else {
      setBannerError(null)
    }
  }, [])

  // Active symbol deep intel (ICT + Liq Clusters)
  const refreshSymbolIntel = useCallback(async (sym: string, tf: string) => {
    setLoadingIntel(true)
    const [ictRes, liqRes] = await Promise.allSettled([
      getOsIct(sym, tf),
      getOsLiqClusters(sym),
    ])
    if (ictRes.status === 'fulfilled') setIct(ictRes.value)
    if (liqRes.status === 'fulfilled') setLiq(liqRes.value)
    setLoadingIntel(false)
  }, [])

  // Secondary module data (Challenge, Arena, Council Ledger, Vault, LLM)
  const refreshChallenge = useCallback(async () => {
    const res = await Promise.allSettled([getOsChallengeStatus(), getOsRiskState()])
    if (res[0].status === 'fulfilled') setChallenge(res[0].value)
    if (res[1].status === 'fulfilled') setRiskState(res[1].value)
  }, [])

  const refreshArena = useCallback(async () => {
    try {
      const data = await getOsArenaLeaderboard()
      setArenaBots(extractList<OsArenaBot>(data, ['bots', 'leaderboard', 'entries']))
      setArenaCycles(data.steps ?? data.cycle ?? data.cycles ?? data.step_count ?? 0)
    } catch {}
  }, [])

  const refreshVaultAndLlm = useCallback(async () => {
    const [llmRes, vRes] = await Promise.allSettled([getOsLlmConfig(), getOsVault()])
    if (llmRes.status === 'fulfilled') setLlmConfig(llmRes.value)
    if (vRes.status === 'fulfilled') setVault(vRes.value)
  }, [])

  // Initial boot
  useEffect(() => {
    refreshCore()
    refreshChallenge()
    refreshArena()
    refreshVaultAndLlm()
    getOsTop15()
      .then((u) => {
        if (u?.delta_map) setDeltaMap(u.delta_map)
      })
      .catch(() => {})
    getOsLedgerCouncil(10)
      .then((res) => {
        const list = extractList<OsBrainCycleResponse>(res, ['decisions', 'items', 'council'])
        if (list.length > 0) setBrainHistory(list)
      })
      .catch(() => {})
  }, [refreshCore, refreshChallenge, refreshArena, refreshVaultAndLlm])

  // Refresh ICT & Liq whenever symbol or timeframe changes
  useEffect(() => {
    refreshSymbolIntel(activeSymbol, timeframe)
  }, [activeSymbol, timeframe, refreshSymbolIntel])

  // Lightweight polling (pauses when tab is hidden to conserve 5.8GB host RAM/CPU)
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      refreshCore()
      if (activeTab === 'challenge') refreshChallenge()
      if (activeTab === 'arena') refreshArena()
      if (activeTab === 'mission' || activeTab === 'lab') {
        refreshSymbolIntel(activeSymbolRef.current, timeframeRef.current)
      }
    }, 10_000)
    return () => clearInterval(timer)
  }, [activeTab, refreshCore, refreshChallenge, refreshArena, refreshSymbolIntel])

  // Actions
  const handleToggleAutopilot = async () => {
    setAutopilotBusy(true)
    try {
      if (status?.autopilot_running) {
        await stopOsAutopilot()
      } else {
        await startOsAutopilot(15)
      }
      await refreshCore()
      await refreshChallenge()
    } catch (err: any) {
      setBannerError(err?.message || 'Autopilot command failed.')
    } finally {
      setAutopilotBusy(false)
    }
  }

  const handleKillSwitch = async () => {
    setKillBusy(true)
    try {
      await triggerOsKillSwitch('Operator panic button from YADUVEER QUANT OS header')
      await refreshCore()
      await refreshChallenge()
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to engage kill-switch.')
    } finally {
      setKillBusy(false)
    }
  }

  const handleResetKill = async () => {
    setKillBusy(true)
    try {
      await resetOsKillSwitch()
      await refreshCore()
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to reset kill-switch.')
    } finally {
      setKillBusy(false)
    }
  }

  const handleRunBrain = async (sym: string) => {
    setBrainBusy(true)
    try {
      const res = await runOsBrainCycle(sym)
      setBrainResult(res)
      setBrainHistory((prev) => [res, ...prev.slice(0, 14)])
      refreshCore()
    } catch (err: any) {
      setBannerError(err?.message || 'Brain cycle failed.')
    } finally {
      setBrainBusy(false)
    }
  }

  const handlePresetChange = async (preset: RiskPresetKey) => {
    setPresetBusy(true)
    try {
      const next = await setOsRiskPreset(preset)
      setRiskState(next)
      await refreshChallenge()
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update risk preset.')
    } finally {
      setPresetBusy(false)
    }
  }

  const handleResetChallenge = async (preset: RiskPresetKey) => {
    setResetBusy(true)
    try {
      const next = await resetOsChallenge(1000, preset)
      setChallenge(next)
      await refreshCore()
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to reset challenge.')
    } finally {
      setResetBusy(false)
    }
  }

  const handleStepArena = async () => {
    setArenaBusy(true)
    try {
      const next = await stepOsArena()
      setArenaBots(extractList<OsArenaBot>(next, ['bots', 'leaderboard', 'entries']))
      setArenaCycles(next.steps ?? next.cycle ?? next.cycles ?? next.step_count ?? 0)
    } catch (err: any) {
      setBannerError(err?.message || 'Arena step failed.')
    } finally {
      setArenaBusy(false)
    }
  }

  const activePrice = tickers.find((t) => t.symbol === activeSymbol)?.price ?? ict?.price ?? liq?.mid_price ?? null

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Persistent OS Top Bar */}
      <OsTopBar
        status={status}
        autopilotBusy={autopilotBusy}
        killBusy={killBusy}
        onToggleAutopilot={handleToggleAutopilot}
        onKillSwitch={handleKillSwitch}
        onResetKill={handleResetKill}
        connected={connected}
      />

      {bannerError && (
        <div className="rounded-xl border border-accent-red/40 bg-accent-red/10 px-4 py-2 font-mono text-[11px] text-accent-red flex items-center justify-between gap-2">
          <span>{bannerError}</span>
          <button
            onClick={() => setBannerError(null)}
            className="text-[10px] underline hover:text-white shrink-0"
          >
            DISMISS
          </button>
        </div>
      )}

      {/* OS Module Dock (5 sleek workspace tabs) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {OS_MODULES.map((mod) => {
          const active = activeTab === mod.id
          const Icon = mod.icon
          return (
            <button
              key={mod.id}
              onClick={() => setActiveTab(mod.id)}
              className={`group relative rounded-xl px-3.5 py-2.5 text-left border transition-all ${
                active
                  ? 'glass border-accent-gold/55 shadow-[0_0_24px_-10px_rgba(217,168,78,0.45)]'
                  : 'bg-dark-900/65 border-white/[0.06] hover:border-white/[0.14] hover:bg-dark-850/80'
              }`}
            >
              {active && (
                <span className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-accent-gold shadow-[0_0_8px_rgba(217,168,78,0.85)]" />
              )}
              <div className="flex items-center gap-2">
                <Icon
                  size={14}
                  className={active ? 'text-accent-gold' : 'text-text-muted group-hover:text-white transition-colors'}
                />
                <span
                  className={`font-mono text-[10.5px] font-bold tracking-[0.08em] truncate ${
                    active ? 'text-white' : 'text-text-secondary group-hover:text-white'
                  }`}
                >
                  {mod.label}
                </span>
              </div>
              <div className="font-mono text-[9.5px] text-text-muted truncate mt-1 pl-[22px]">{mod.sub}</div>
            </button>
          )
        })}
      </div>

      {/* Active Workspace Module */}
      {activeTab === 'mission' && (
        <MissionControlPanel
          tickers={tickers}
          deltaMap={deltaMap}
          activeSymbol={activeSymbol}
          onSelectSymbol={setActiveSymbol}
          ict={ict}
          liq={liq}
          brainResult={brainResult}
          brainHistory={brainHistory}
          events={events}
          brainBusy={brainBusy}
          onRunBrain={handleRunBrain}
          loadingIntel={loadingIntel}
        />
      )}

      {activeTab === 'challenge' && (
        <ChallengePanel
          challenge={challenge}
          riskState={riskState}
          activeSymbol={activeSymbol}
          activePrice={activePrice}
          onPresetChange={handlePresetChange}
          onResetChallenge={handleResetChallenge}
          busyPreset={presetBusy}
          busyReset={resetBusy}
        />
      )}

      {activeTab === 'arena' && (
        <ArenaPanel
          bots={arenaBots}
          cycles={arenaCycles}
          busy={arenaBusy}
          onStepArena={handleStepArena}
        />
      )}

      {activeTab === 'lab' && (
        <LiqIctLabPanel
          activeSymbol={activeSymbol}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          onRefresh={() => refreshSymbolIntel(activeSymbol, timeframe)}
          liq={liq}
          ict={ict}
          loading={loadingIntel}
        />
      )}

      {activeTab === 'vault' && (
        <BrainVaultPanel
          llmConfig={llmConfig}
          vault={vault}
          onRefresh={() => {
            refreshVaultAndLlm()
            refreshCore()
          }}
        />
      )}

      {/* Subtle OS footer */}
      <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 font-mono text-[10px] text-text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Brain size={11} className="text-accent-gold/80" />
          YADUVEER QUANT OS · Single-repo desktop command center · Paper execution default
        </span>
        <span>Active Focus: {activeSymbol} ({timeframe})</span>
      </footer>
    </div>
  )
}
