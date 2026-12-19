'use client'
import React, { useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Globe,
  ArrowLeftRight,
  Table2,
  Flame,
  Activity,
  Layers,
  ShieldAlert,
  Link2,
  BarChart3,
  Newspaper,
} from 'lucide-react'
import LiveModeBadge from '@/components/LiveModeBadge'
import FundingMatrixPanel from '@/components/intel/FundingMatrixPanel'
import ArbitragePanel from '@/components/intel/ArbitragePanel'
import LiquidationHeatmap from '@/components/intel/LiquidationHeatmap'
import ChartPatternsPanel from '@/components/intel/ChartPatternsPanel'
import OnChainPanel from '@/components/intel/OnChainPanel'
import MacroPanel from '@/components/intel/MacroPanel'
import NewsPanel from '@/components/intel/NewsPanel'
import WhaleWallsPanel from '@/components/intel/WhaleWallsPanel'
import FootprintPanel from '@/components/FootprintPanel'

const Globe3D = dynamic(() => import('@/components/intel/Globe3D'), { ssr: false })

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const TABS = [
  { id: 'globe', label: 'Global Radar', icon: Globe },
  { id: 'arbitrage', label: 'Arbitrage & Carry', icon: ArrowLeftRight },
  { id: 'funding', label: 'Funding Matrix', icon: Table2 },
  { id: 'liq', label: 'Liquidations', icon: Flame },
  { id: 'patterns', label: 'Patterns', icon: Activity },
  { id: 'footprint', label: 'Footprint', icon: Layers },
  { id: 'walls', label: 'Whale Walls', icon: ShieldAlert },
  { id: 'onchain', label: 'On-Chain', icon: Link2 },
  { id: 'macro', label: 'Macro', icon: BarChart3 },
  { id: 'news', label: 'News', icon: Newspaper },
] as const

export default function IntelPage() {
  const [tab, setTab] = useState<string>('globe')
  const [activeSymbol, setActiveSymbol] = useState('BTCUSDT')

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-display font-semibold tracking-tight text-text-primary">
            Market Intelligence
          </h1>
          <p className="text-[11px] font-mono text-text-muted mt-0.5">
            Funding carry arbitrage, liquidations, whale walls, patterns, on-chain, macro correlations, and geo-tagged news
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <LiveModeBadge />
          <div className="flex items-center bg-dark-900/90 border border-white/[0.07] rounded-lg p-0.5">
            {SYMBOLS.map((sym) => (
              <button
                key={sym}
                onClick={() => setActiveSymbol(sym)}
                className={`px-3 py-1 rounded text-[11px] font-mono font-semibold transition ${
                  activeSymbol === sym
                    ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30'
                    : 'text-text-secondary hover:text-text-primary border border-transparent'
                }`}
              >
                {sym.replace('USDT', '')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 flex-wrap">
        {TABS.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-mono font-medium transition border ${
                active
                  ? 'bg-accent-gold/15 text-accent-gold border-accent-gold/35'
                  : 'text-text-secondary hover:text-text-primary bg-dark-850/70 border-white/[0.06] hover:border-white/[0.12]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          )
        })}
      </div>

      {/* Content */}
      {tab === 'globe' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-8">
            <Globe3D height={460} />
          </div>
          <div className="col-span-12 lg:col-span-4">
            <NewsPanel />
          </div>
        </div>
      )}

      {tab === 'arbitrage' && (
        <div className="space-y-4">
          <ArbitragePanel />
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-12 lg:col-span-7">
              <FundingMatrixPanel />
            </div>
            <div className="col-span-12 lg:col-span-5">
              <MacroPanel />
            </div>
          </div>
        </div>
      )}

      {tab === 'funding' && (
        <div className="space-y-4">
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-12 lg:col-span-7">
              <FundingMatrixPanel />
            </div>
            <div className="col-span-12 lg:col-span-5">
              <NewsPanel />
            </div>
          </div>
          <ArbitragePanel />
        </div>
      )}

      {tab === 'liq' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <LiquidationHeatmap symbol={activeSymbol} />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <WhaleWallsPanel symbol={activeSymbol} />
          </div>
        </div>
      )}

      {tab === 'patterns' && (
        <div className="space-y-4">
          <ChartPatternsPanel symbol={activeSymbol} />
          <OnChainPanel />
        </div>
      )}

      {tab === 'footprint' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12">
            <FootprintPanel symbol={activeSymbol} />
          </div>
        </div>
      )}

      {tab === 'walls' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <WhaleWallsPanel symbol={activeSymbol} />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <LiquidationHeatmap symbol={activeSymbol} />
          </div>
        </div>
      )}

      {tab === 'onchain' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <OnChainPanel />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <MacroPanel />
          </div>
        </div>
      )}

      {tab === 'macro' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <MacroPanel />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <NewsPanel />
          </div>
        </div>
      )}

      {tab === 'news' && (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <NewsPanel />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <MacroPanel />
          </div>
        </div>
      )}
    </div>
  )
}
