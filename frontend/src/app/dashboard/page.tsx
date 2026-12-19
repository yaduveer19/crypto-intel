'use client'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquare, Radar, Sliders } from 'lucide-react'
import {
  createMarketWebSocket,
  getBrief,
  getCoinbasePremium,
  getIntelNews,
  getLanes,
  getMacro,
  getMarketSessions,
  getOiSeries,
  getOnchain,
  getOverviewSummary,
  getPrice,
  getQuantArbitrage,
  getQuantRegime,
  getQuantRiskMetrics,
  getSignalHistory,
  getTakerVolume,
  getVerdict,
  type OverviewSummary,
  type QuantArbitrageResponse,
  type QuantRegimeResponse,
  type QuantRiskMetrics,
} from '@/lib/api'
import CommandTape from '@/components/dashboard/CommandTape'
import WatchlistCard from '@/components/dashboard/WatchlistCard'
import RegimeOrbitalCard from '@/components/dashboard/RegimeOrbitalCard'
import DerivativesStrip from '@/components/dashboard/DerivativesStrip'
import SessionTimeline from '@/components/dashboard/SessionTimeline'
import RiskTelemetryMini from '@/components/dashboard/RiskTelemetryMini'
import VerdictCard from '@/components/VerdictCard'
import LaneBreakdown from '@/components/LaneBreakdown'
import MarketScanner from '@/components/MarketScanner'
import CopilotChat from '@/components/CopilotChat'
import SimulatorPanel from '@/components/SimulatorPanel'
import GlobeView, { type GlobeNewsItem } from '@/components/GlobeView'
import { SYMBOLS, coinOf, isFiniteNum } from '@/components/dashboard/format'

interface MarketState {
  symbol: string
  price?: number | null
  change_24h_pct?: number | null
  sparkline_24h?: number[]
  funding_pct?: number | null
  cvd?: number | null
  vwap?: number | null
  rsi_14?: number | null
  oi_delta_24h_pct?: number | null
  venue?: string
  source?: string
}

type RailTab = 'RADAR' | 'COPILOT' | 'SIM'

const STALE_THRESHOLD_MS = 10_000

const renderInlineMarkdown = (text: string): React.ReactNode[] => {
  const parts: React.ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|_[^_]+_)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<span key={key++}>{text.slice(lastIndex, match.index)}</span>)
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="text-text-primary font-semibold">
          {token.slice(2, -2)}
        </strong>
      )
    } else if (token.startsWith('_') && token.endsWith('_')) {
      parts.push(
        <em key={key++} className="text-text-muted italic">
          {token.slice(1, -1)}
        </em>
      )
    }
    lastIndex = re.lastIndex
  }

  if (lastIndex < text.length) {
    parts.push(<span key={key++}>{text.slice(lastIndex)}</span>)
  }
  return parts
}

const BriefBody = ({ text }: { text: string }) => (
  <div className="space-y-1.5">
    {text
      .split('\n')
      .filter((line) => line.trim())
      .map((raw, i) => {
        const line = raw.trim()
        if (/^[-*_]{3,}$/.test(line)) {
          return <hr key={i} className="border-white/[0.06] my-2" />
        }
        if (line.startsWith('### ')) {
          return (
            <h5 key={i} className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-gold mt-3 first:mt-0">
              {renderInlineMarkdown(line.slice(4))}
            </h5>
          )
        }
        if (line.startsWith('## ')) {
          return (
            <h5 key={i} className="label-micro text-accent-gold mt-3 first:mt-0">
              {renderInlineMarkdown(line.slice(3))}
            </h5>
          )
        }
        if (line.startsWith('# ')) {
          return (
            <h4 key={i} className="text-text-primary font-display font-semibold text-sm mt-2 first:mt-0">
              {renderInlineMarkdown(line.slice(2))}
            </h4>
          )
        }
        if (/^[-*•]\s/.test(line)) {
          return (
            <div key={i} className="flex gap-2.5 text-[12px] text-text-secondary leading-relaxed">
              <span className="mt-2 w-1 h-1 rounded-full bg-accent-gold shrink-0" />
              <span>{renderInlineMarkdown(line.replace(/^[-*•]\s/, ''))}</span>
            </div>
          )
        }
        return (
          <p key={i} className="text-[12px] text-text-secondary leading-relaxed">
            {renderInlineMarkdown(line)}
          </p>
        )
      })}
  </div>
)

export default function DashboardPage() {
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT')
  const [railTab, setRailTab] = useState<RailTab>('RADAR')

  const [markets, setMarkets] = useState<Record<string, MarketState>>({})
  const [globalMeta, setGlobalMeta] = useState<NonNullable<OverviewSummary['global']>>({})
  const [verdicts, setVerdicts] = useState<Record<string, any>>({})
  const [lanes, setLanes] = useState<any[]>([])
  const [history, setHistory] = useState<any[]>([])
  const [loadingSymbol, setLoadingSymbol] = useState(true)

  const [regimes, setRegimes] = useState<Record<string, QuantRegimeResponse | null>>({})
  const [regimeLoading, setRegimeLoading] = useState(true)
  const [regimeError, setRegimeError] = useState(false)

  const [oiData, setOiData] = useState<any>(null)
  const [takerData, setTakerData] = useState<any>(null)
  const [cbPremium, setCbPremium] = useState<any>(null)
  const [derivLoading, setDerivLoading] = useState(true)

  const [riskMetrics, setRiskMetrics] = useState<QuantRiskMetrics | null>(null)
  const [arbitrage, setArbitrage] = useState<QuantArbitrageResponse | null>(null)
  const [riskLoading, setRiskLoading] = useState(true)

  const [newsItems, setNewsItems] = useState<GlobeNewsItem[]>([])
  const [sessions, setSessions] = useState<any>(null)
  const [brief, setBrief] = useState<{ brief?: string; source?: string } | null>(null)

  const [wsConnected, setWsConnected] = useState(false)
  const [lastTickMs, setLastTickMs] = useState<number | null>(null)
  const [staleSymbols, setStaleSymbols] = useState<string[]>([])
  const lastUpdateRef = useRef<Record<string, number>>({})

  // Keyboard shortcuts: 1/2/3 switch BTC/ETH/SOL when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === '1') setActiveSymbol(SYMBOLS[0])
      else if (e.key === '2') setActiveSymbol(SYMBOLS[1])
      else if (e.key === '3') setActiveSymbol(SYMBOLS[2])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Initial consolidated load: GET /api/overview/summary with graceful fallback
  useEffect(() => {
    let alive = true

    const loadSummary = async () => {
      try {
        const sum = await getOverviewSummary()
        if (!alive || !sum) return

        if (Array.isArray(sum.symbols) && sum.symbols.length > 0) {
          setMarkets((prev) => {
            const next = { ...prev }
            sum.symbols!.forEach((s) => {
              if (!s?.symbol) return
              next[s.symbol] = {
                ...next[s.symbol],
                symbol: s.symbol,
                price: s.price ?? next[s.symbol]?.price,
                change_24h_pct: s.change_24h_pct ?? next[s.symbol]?.change_24h_pct,
                sparkline_24h:
                  Array.isArray(s.sparkline_24h) && s.sparkline_24h.length > 1
                    ? s.sparkline_24h
                    : next[s.symbol]?.sparkline_24h,
                funding_pct: s.funding_pct ?? s.funding ?? next[s.symbol]?.funding_pct,
                cvd: s.cvd ?? next[s.symbol]?.cvd,
                vwap: s.vwap ?? next[s.symbol]?.vwap,
                rsi_14: s.rsi_14 ?? next[s.symbol]?.rsi_14,
                oi_delta_24h_pct: s.oi_delta_24h_pct ?? next[s.symbol]?.oi_delta_24h_pct,
                venue: s.source ? s.source.toUpperCase() : next[s.symbol]?.venue,
                source: s.source,
              }
              lastUpdateRef.current[s.symbol] = Date.now()
            })
            return next
          })
          setLastTickMs(Date.now())
        }

        if (sum.global) {
          setGlobalMeta((prev) => ({ ...prev, ...sum.global }))
        }
        return
      } catch {
        // Fallback to existing endpoints when consolidated summary is unavailable
      }

      try {
        const [onchain, macro, cb, ...prices] = await Promise.all([
          getOnchain().catch(() => null),
          getMacro().catch(() => null),
          getCoinbasePremium().catch(() => null),
          ...SYMBOLS.map((sym) => getPrice(sym).catch(() => null)),
        ])
        if (!alive) return

        setMarkets((prev) => {
          const next = { ...prev }
          SYMBOLS.forEach((sym, i) => {
            const p = prices[i]
            if (p && isFiniteNum(p.price)) {
              next[sym] = { ...next[sym], symbol: sym, price: p.price }
            }
          })
          return next
        })

        setGlobalMeta((prev) => ({
          ...prev,
          btc_dominance: onchain?.btc_dominance ?? macro?.btc_dominance ?? prev.btc_dominance,
          total_mcap_usd: onchain?.total_mcap_usd ?? macro?.total_mcap_usd ?? prev.total_mcap_usd,
          mcap_change_24h: onchain?.mcap_change_24h ?? prev.mcap_change_24h,
          macro_risk: macro?.risk_regime ?? macro?.macro_risk ?? prev.macro_risk,
          coinbase_premium_pct: isFiniteNum(cb?.premium_pct)
            ? cb.premium_pct
            : prev.coinbase_premium_pct,
        }))
        if (cb) setCbPremium(cb)
      } catch {}
    }

    loadSummary()
    const id = setInterval(loadSummary, 45_000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  // Preload verdicts for all 3 watchlist cards once + keep refreshed
  useEffect(() => {
    let alive = true
    const loadAllVerdicts = async () => {
      const results = await Promise.all(
        SYMBOLS.map(async (sym) => {
          const v = await getVerdict(sym).catch(() => null)
          return [sym, v] as const
        })
      )
      if (!alive) return
      setVerdicts((prev) => {
        const next = { ...prev }
        results.forEach(([sym, v]) => {
          if (v) next[sym] = v
        })
        return next
      })
    }
    loadAllVerdicts()
    const id = setInterval(loadAllVerdicts, 45_000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  // Active symbol verdict + lanes + signal history
  const fetchActiveData = useCallback(async () => {
    try {
      const [v, l, h] = await Promise.all([
        getVerdict(activeSymbol).catch(() => null),
        getLanes(activeSymbol).catch(() => []),
        getSignalHistory(activeSymbol, 20).catch(() => []),
      ])
      if (v) setVerdicts((prev) => ({ ...prev, [activeSymbol]: v }))
      setLanes(Array.isArray(l) ? l : [])
      setHistory(Array.isArray(h) ? h : [])
    } catch {}
    setLoadingSymbol(false)
  }, [activeSymbol])

  useEffect(() => {
    setLoadingSymbol(true)
    fetchActiveData()
    const id = setInterval(fetchActiveData, 30_000)
    return () => clearInterval(id)
  }, [fetchActiveData])

  // Quant Regime (active + peers for quadrant context)
  useEffect(() => {
    let alive = true
    const loadRegimes = async () => {
      setRegimeLoading(true)
      setRegimeError(false)
      try {
        const activeRes = await getQuantRegime(activeSymbol, '1h', 200)
        if (!alive) return
        setRegimes((prev) => ({ ...prev, [activeSymbol]: activeRes }))
      } catch {
        if (alive) setRegimeError(true)
      } finally {
        if (alive) setRegimeLoading(false)
      }

      // Background peer fetch
      SYMBOLS.filter((s) => s !== activeSymbol).forEach((sym) => {
        getQuantRegime(sym, '1h', 120)
          .then((r) => {
            if (alive && r) setRegimes((prev) => ({ ...prev, [sym]: r }))
          })
          .catch(() => {})
      })
    }
    loadRegimes()
    const id = setInterval(loadRegimes, 60_000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [activeSymbol])

  // Derivatives Positioning Strip (OI, Taker Volume, Coinbase Premium)
  useEffect(() => {
    let alive = true
    const loadDerivatives = async () => {
      setDerivLoading(true)
      const [oi, taker, cb] = await Promise.all([
        getOiSeries(activeSymbol, '1h', 48).catch(() => null),
        getTakerVolume(activeSymbol, '1h', 24).catch(() => null),
        getCoinbasePremium().catch(() => null),
      ])
      if (!alive) return
      setOiData(oi)
      setTakerData(taker)
      if (cb) {
        setCbPremium(cb)
        if (isFiniteNum(cb.premium_pct)) {
          setGlobalMeta((prev) => ({ ...prev, coinbase_premium_pct: cb.premium_pct }))
        }
      }
      setDerivLoading(false)
    }
    loadDerivatives()
    const id = setInterval(loadDerivatives, 60_000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [activeSymbol])

  // Risk & Carry telemetry (VaR/CVaR/Corr + Cross-Venue Funding Arb)
  useEffect(() => {
    let alive = true
    const loadRisk = async () => {
      setRiskLoading(true)
      const [rm, arb] = await Promise.all([
        getQuantRiskMetrics().catch(() => null),
        getQuantArbitrage().catch(() => null),
      ])
      if (!alive) return
      setRiskMetrics(rm)
      setArbitrage(arb)
      setRiskLoading(false)
    }
    loadRisk()
    const id = setInterval(loadRisk, 60_000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  // Slow desk data: Brief, Sessions, Geo-tagged News
  useEffect(() => {
    let alive = true
    const loadBrief = () =>
      getBrief()
        .then((b) => alive && setBrief(b || {}))
        .catch(() => {})
    const loadSessions = () =>
      getMarketSessions()
        .then((s) => alive && s && !s.error && setSessions(s))
        .catch(() => {})
    const loadNews = () =>
      getIntelNews()
        .then((n) => {
          if (!alive || !n) return
          const list = Array.isArray(n)
            ? n
            : Array.isArray(n.articles)
              ? n.articles
              : Array.isArray(n.news)
                ? n.news
                : Array.isArray(n.items)
                  ? n.items
                  : []
          setNewsItems(list)
          if (n.fear_greed) {
            setGlobalMeta((prev) => (prev.fear_greed ? prev : { ...prev, fear_greed: n.fear_greed }))
          }
        })
        .catch(() => {})

    loadBrief()
    loadSessions()
    loadNews()
    const bi = setInterval(loadBrief, 30 * 60 * 1000)
    const si = setInterval(loadSessions, 5 * 60 * 1000)
    const ni = setInterval(loadNews, 5 * 60 * 1000)
    return () => {
      alive = false
      clearInterval(bi)
      clearInterval(si)
      clearInterval(ni)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Live WebSocket stream with per-symbol freshness tracking
  useEffect(() => {
    const ws = createMarketWebSocket((msg) => {
      if (msg?.type === 'subscribed') setWsConnected(true)
      if (msg?.type === 'market' && Array.isArray(msg.data)) {
        setWsConnected(true)
        const now = Date.now()
        setLastTickMs(now)
        setMarkets((prev) => {
          const next = { ...prev }
          msg.data.forEach((m: any) => {
            if (!m?.symbol) return
            const prevEntry = next[m.symbol] || { symbol: m.symbol }
            const spark =
              Array.isArray(m.sparkline_24h) && m.sparkline_24h.length > 1
                ? m.sparkline_24h
                : prevEntry.sparkline_24h
            // Append live price to sparkline buffer cleanly if missing server series
            let nextSpark = spark
            if ((!nextSpark || nextSpark.length < 2) && isFiniteNum(m.price)) {
              const seed = Array.isArray(prevEntry.sparkline_24h) ? prevEntry.sparkline_24h : []
              nextSpark = [...seed.slice(-29), m.price]
            }
            next[m.symbol] = {
              ...prevEntry,
              symbol: m.symbol,
              price: isFiniteNum(m.price) ? m.price : prevEntry.price,
              change_24h_pct: isFiniteNum(m.change_24h_pct)
                ? m.change_24h_pct
                : prevEntry.change_24h_pct,
              funding_pct: isFiniteNum(m.funding_pct)
                ? m.funding_pct
                : isFiniteNum(m.funding)
                  ? m.funding
                  : prevEntry.funding_pct,
              cvd: isFiniteNum(m.cvd) ? m.cvd : prevEntry.cvd,
              vwap: isFiniteNum(m.vwap) ? m.vwap : prevEntry.vwap,
              rsi_14: isFiniteNum(m.rsi_14) ? m.rsi_14 : prevEntry.rsi_14,
              oi_delta_24h_pct: isFiniteNum(m.oi_delta_24h_pct)
                ? m.oi_delta_24h_pct
                : prevEntry.oi_delta_24h_pct,
              sparkline_24h: nextSpark,
              venue: m.source ? String(m.source).toUpperCase() : m.mode ? String(m.mode).toUpperCase() : prevEntry.venue,
              source: m.source ?? prevEntry.source,
            }
            lastUpdateRef.current[m.symbol] = now
          })
          return next
        })
      }
    })
    return () => ws.close()
  }, [])

  // FIXED per-symbol staleness watchdog & REST fallback (NEVER permanently disables!)
  useEffect(() => {
    const id = setInterval(async () => {
      const now = Date.now()
      const stale = SYMBOLS.filter((sym) => now - (lastUpdateRef.current[sym] || 0) > STALE_THRESHOLD_MS)
      setStaleSymbols(stale)

      if (stale.length === 0) return

      await Promise.all(
        stale.map(async (sym) => {
          try {
            const r = await getPrice(sym)
            if (r && isFiniteNum(r.price)) {
              setMarkets((prev) => ({
                ...prev,
                [sym]: {
                  ...prev[sym],
                  symbol: sym,
                  price: r.price,
                  source: 'rest',
                },
              }))
            }
          } catch {}
        })
      )
    }, 5_000)
    return () => clearInterval(id)
  }, [])

  const priceMap = useMemo(() => {
    const out: Record<string, number | null | undefined> = {}
    SYMBOLS.forEach((s) => {
      out[s] = markets[s]?.price
    })
    return out
  }, [markets])

  const cbPremBps = isFiniteNum(globalMeta.coinbase_premium_pct)
    ? globalMeta.coinbase_premium_pct * 100
    : isFiniteNum(cbPremium?.premium_pct)
      ? cbPremium.premium_pct * 100
      : null

  const currentVerdict = verdicts[activeSymbol]
  const currentMarket = markets[activeSymbol]
  const activeRegime = regimes[activeSymbol] || null

  const handleScanComplete = useCallback((snapshot: Record<string, any>) => {
    setVerdicts((prev) => {
      const next = { ...prev }
      Object.entries(snapshot).forEach(([sym, val]) => {
        if (val && typeof val === 'object') {
          next[sym] = { ...next[sym], ...val }
        }
      })
      return next
    })
  }, [])

  return (
    <div className="space-y-4">
      {/* 1. Sticky Top Command Tape */}
      <CommandTape
        activeSymbol={activeSymbol}
        onSelectSymbol={setActiveSymbol}
        prices={priceMap}
        fearGreed={globalMeta.fear_greed}
        btcDominance={globalMeta.btc_dominance}
        totalMcapUsd={globalMeta.total_mcap_usd}
        mcapChange24h={globalMeta.mcap_change_24h}
        coinbasePremiumBps={cbPremBps}
        macroRisk={globalMeta.macro_risk}
        wsConnected={wsConnected}
        lastTickMs={lastTickMs}
        staleSymbols={staleSymbols}
      />

      {/* 2. Hero Watchlist Trio */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-stretch">
        {SYMBOLS.map((sym) => {
          const m = markets[sym]
          const v = verdicts[sym]
          return (
            <WatchlistCard
              key={sym}
              symbol={sym}
              venue={m?.venue || 'PERP'}
              active={activeSymbol === sym}
              onSelect={() => setActiveSymbol(sym)}
              price={m?.price}
              change24hPct={m?.change_24h_pct}
              sparkline={m?.sparkline_24h}
              fundingPct={m?.funding_pct}
              cvd={m?.cvd}
              vwap={m?.vwap}
              rsi14={m?.rsi_14}
              oiDelta24hPct={m?.oi_delta_24h_pct}
              bias={v?.bias}
              tier={v?.tier}
              stale={staleSymbols.includes(sym)}
            />
          )
        })}
      </div>

      {/* 3. Main Institutional Command Deck */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left / Center Analytics Column */}
        <div className="xl:col-span-8 space-y-4 min-w-0">
          {/* Signature Centerpiece: Regime Orbital Matrix */}
          <RegimeOrbitalCard
            symbol={activeSymbol}
            regime={activeRegime}
            conviction={currentVerdict?.conviction}
            loading={regimeLoading}
            error={regimeError}
            otherRegimes={regimes}
          />

          {/* Verdict Ladder + Signed 4-Lane Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <VerdictCard
              symbol={activeSymbol}
              bias={currentVerdict?.bias}
              tier={currentVerdict?.tier}
              entryPrice={currentVerdict?.entry_price}
              stopLoss={currentVerdict?.stop_loss}
              tp1={currentVerdict?.tp1}
              tp2={currentVerdict?.tp2}
              reasoning={currentVerdict?.reasoning}
              currentPrice={currentMarket?.price}
              conviction={currentVerdict?.conviction}
              rrRatio={currentVerdict?.rr_ratio}
              consensus={currentVerdict?.consensus}
              loading={loadingSymbol}
            />
            <LaneBreakdown lanes={lanes} loading={loadingSymbol} />
          </div>

          {/* Derivatives Positioning Strip */}
          <DerivativesStrip
            symbol={activeSymbol}
            oiData={oiData}
            takerData={takerData}
            cbPremium={cbPremium}
            loading={derivLoading}
          />

          {/* Risk & Carry Telemetry Mini */}
          <RiskTelemetryMini
            risk={riskMetrics}
            arbitrage={arbitrage}
            loading={riskLoading}
          />
        </div>

        {/* Right Tabbed Tactical Rail + Interactive Globe */}
        <div className="xl:col-span-4 space-y-4 min-w-0">
          <div className="glass rounded-xl border border-white/[0.065] overflow-hidden">
            {/* Rail Tabs */}
            <div className="grid grid-cols-3 border-b border-white/[0.06] bg-dark-950/50">
              {(
                [
                  { id: 'RADAR', label: 'Radar', Icon: Radar },
                  { id: 'COPILOT', label: 'Copilot', Icon: MessageSquare },
                  { id: 'SIM', label: 'Sim', Icon: Sliders },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = railTab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRailTab(id)}
                    className={`relative py-2.5 flex items-center justify-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] transition-colors ${
                      active
                        ? 'text-accent-gold bg-accent-gold/[0.06]'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                    {active && (
                      <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-accent-gold" />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Rail Content */}
            <div className="p-4">
              {railTab === 'RADAR' && (
                <div className="space-y-4">
                  <MarketScanner
                    activeSymbol={activeSymbol}
                    onSelectSymbol={setActiveSymbol}
                    markets={markets}
                    verdicts={verdicts}
                    onScanComplete={handleScanComplete}
                  />

                  <SessionTimeline sessions={sessions} />

                  {/* Dense Monospaced Signal Tape */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="label-micro !text-[9px] text-text-secondary">
                        {coinOf(activeSymbol)} Signal Tape
                      </span>
                      <span className="font-mono text-[9.5px] text-text-muted tabular-nums">
                        {history.length} EVENTS
                      </span>
                    </div>
                    <div className="rounded-lg bg-dark-950/60 border border-white/[0.05] max-h-44 overflow-y-auto divide-y divide-white/[0.04] font-mono tabular-nums">
                      {history.length === 0 ? (
                        <div className="p-3 text-[10.5px] text-text-muted text-center">
                          No recorded signals for {coinOf(activeSymbol)} yet.
                        </div>
                      ) : (
                        history.slice(0, 12).map((h, i) => {
                          const b = (h?.bias || '').toUpperCase()
                          const bColor =
                            b === 'BULL'
                              ? 'text-accent-green'
                              : b === 'BEAR'
                                ? 'text-accent-red'
                                : 'text-accent-gold'
                          const dotColor =
                            b === 'BULL'
                              ? 'bg-accent-green'
                              : b === 'BEAR'
                                ? 'bg-accent-red'
                                : 'bg-accent-gold'
                          return (
                            <div
                              key={i}
                              className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] hover:bg-white/[0.02]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                                <span className="text-text-muted shrink-0">
                                  {h.time
                                    ? new Date(h.time).toLocaleTimeString([], {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : '—'}
                                </span>
                                {h.strategy && (
                                  <span className="text-text-secondary truncate">{h.strategy}</span>
                                )}
                              </div>
                              <span className={`font-semibold shrink-0 ${bColor}`}>{b || '—'}</span>
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

              {railTab === 'COPILOT' && <CopilotChat activeSymbol={activeSymbol} />}

              {railTab === 'SIM' && <SimulatorPanel activeSymbol={activeSymbol} />}
            </div>
          </div>

          {/* Interactive True Spherical Projection Globe */}
          <GlobeView news={newsItems} />
        </div>
      </div>

      {/* 4. Editorial Daily Desk Brief */}
      <div className="glass rounded-xl p-5 border border-white/[0.065] relative overflow-hidden">
        <span className="pointer-events-none absolute top-0 left-0 bottom-0 w-[2px] bg-gradient-to-b from-accent-gold via-accent-gold/40 to-transparent" />
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pl-2">
          <div>
            <div className="label-micro !text-[9px] text-accent-gold">Morning Intelligence</div>
            <h3 className="text-[15px] font-display font-semibold text-text-primary mt-0.5">
              Daily Desk Brief
            </h3>
          </div>
          <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] px-2 py-0.5 rounded border border-white/[0.08] bg-white/[0.03] text-text-secondary">
            {brief?.source === 'llm' ? 'AI DESK' : brief?.source === 'template' ? 'TEMPLATE' : 'SYNCING'}
          </span>
        </div>

        <div className="pl-2 max-h-64 overflow-y-auto pr-2">
          {!brief?.brief ? (
            <div className="font-mono text-xs text-text-muted animate-pulse">
              Synthesizing cross-asset desk brief...
            </div>
          ) : (
            <BriefBody text={brief.brief} />
          )}
        </div>
      </div>
    </div>
  )
}
