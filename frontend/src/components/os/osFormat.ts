import { isFiniteNum } from '@/components/dashboard/format'
import type { RiskPresetKey } from '@/lib/osApi'

export function fmtInr(v?: number | null, digits = 0): string {
  if (!isFiniteNum(v)) return '—'
  const sign = v < 0 ? '-' : ''
  return `${sign}₹${Math.abs(v).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

export function fmtUsd(v?: number | null, digits = 2): string {
  if (!isFiniteNum(v)) return '—'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`
  if (abs >= 1e3) {
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`
  }
  return `${sign}$${abs.toFixed(digits)}`
}

export function fmtTs(ts?: number | string | null): string {
  if (ts === null || ts === undefined || ts === '') return '—'
  let ms: number
  if (typeof ts === 'number') {
    ms = ts < 1e12 ? ts * 1000 : ts
  } else {
    const parsed = Date.parse(ts)
    if (Number.isNaN(parsed)) return String(ts).slice(0, 19)
    ms = parsed
  }
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toISOString().slice(11, 19)
}

export function extractList<T>(res: unknown, keys: string[]): T[] {
  if (Array.isArray(res)) return res as T[]
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as T[]
    }
  }
  return []
}

export function normalizeWinRatePct(v?: number | null): number | null {
  if (!isFiniteNum(v)) return null
  if (v > 0 && v <= 1) return v * 100
  return v
}

export interface RiskPresetMeta {
  key: RiskPresetKey
  label: string
  badge: string
  riskSummary: string
  levCap: string
  bufferRule: string
  tone: string
}

export const RISK_PRESETS: RiskPresetMeta[] = [
  {
    key: 'safe_live',
    label: 'SAFE LIVE',
    badge: 'Live Ready',
    riskSummary: '1.0% - 2.0% risk / trade',
    levCap: 'Max 10x',
    bufferRule: 'Liq buffer >= 3.5x SL',
    tone: 'text-accent-green border-accent-green/35 bg-accent-green/10',
  },
  {
    key: 'balanced',
    label: 'BALANCED',
    badge: 'Hybrid',
    riskSummary: '3.0% - 5.0% risk / trade',
    levCap: 'Max 25x',
    bufferRule: 'Liq buffer >= 2.5x SL',
    tone: 'text-accent-blue border-accent-blue/35 bg-accent-blue/10',
  },
  {
    key: 'aggressive_paper',
    label: 'AGGRESSIVE PAPER',
    badge: '25x-75x Paper',
    riskSummary: '18 -> 12 -> 8 -> 5% ratchet',
    levCap: 'Cap 25x / 50x / 75x',
    bufferRule: 'Liq buffer >= 2.5x SL',
    tone: 'text-accent-gold border-accent-gold/40 bg-accent-gold/12',
  },
]

export const RATCHET_STAGES = [
  { tier: 'Stage 1', risk: '18%', range: 'Seed - 5x', note: 'Early ignition (paper only)' },
  { tier: 'Stage 2', risk: '12%', range: '5x - 25x', note: 'First vault lock activates' },
  { tier: 'Stage 3', risk: '8%', range: '25x - 100x', note: 'Capital preservation tilt' },
  { tier: 'Stage 4', risk: '5%', range: '100x+', note: 'Institutional step-down' },
]

export interface OssCompanionCard {
  name: string
  repo: string
  license: string
  role: string
  status: 'permissive' | 'warning'
  note: string
}

export const OSS_COMPANIONS: OssCompanionCard[] = [
  {
    name: 'reverse-api-engineer',
    repo: 'kalil0321/reverse-api-engineer',
    license: 'MIT',
    role: 'Dev-Time Feed Client Builder',
    status: 'permissive',
    note: 'Generates typed Python clients from authorized web HAR captures. Skip where official SDKs exist.',
  },
  {
    name: 'morluto/rea',
    repo: 'morluto/rea',
    license: 'MIT MCP',
    role: 'Deep Analysis & Audit MCP',
    status: 'permissive',
    note: 'External MCP toolkit for binary, JS/HAR, and protocol inspection outside the hot loop.',
  },
  {
    name: 'craft-anything',
    repo: 'storytold/craft-anything',
    license: 'MIT / Apache-2.0',
    role: 'UI Stand-In & Spec Reference',
    status: 'permissive',
    note: 'Clean-room UI parity diffs, OpenAPI export from recordings, and offline stand-in servers.',
  },
  {
    name: 'TradingAgents',
    repo: 'TauricResearch/TradingAgents',
    license: 'Apache-2.0',
    role: 'Multi-Agent Council Architecture',
    status: 'permissive',
    note: 'Blueprints Stage 1 analysts, bull vs bear debate, setup proposal, and veto gating.',
  },
  {
    name: 'LiquidityMapperFast',
    repo: 'LiquidityMapperFast',
    license: 'MIT',
    role: 'Orderbook & Liq Band Modeling',
    status: 'permissive',
    note: 'Fast Python/NumPy heatband reference for estimated liquidation clusters without paid APIs.',
  },
  {
    name: 'Hummingbot',
    repo: 'hummingbot/hummingbot',
    license: 'Apache-2.0',
    role: 'Arb & Market-Making Patterns',
    status: 'permissive',
    note: 'Reference engine for cross-venue funding carry, quoting loops, and inventory skew.',
  },
  {
    name: 'Jesse',
    repo: 'jesse-ai/jesse',
    license: 'MIT',
    role: 'Strategy & Backtest UX Reference',
    status: 'permissive',
    note: 'Clean trade lifecycle metrics, expectancy reporting, and disciplined research workflow.',
  },
  {
    name: 'Qlib',
    repo: 'microsoft/qlib',
    license: 'MIT',
    role: 'Quant Feature & Factor Research',
    status: 'permissive',
    note: 'Offline feature pipelines, IC checks, and walk-forward validation methodology.',
  },
  {
    name: 'flowdepth',
    repo: 'flowdepth',
    license: 'GPL / AGPL',
    role: 'External Study Only',
    status: 'warning',
    note: 'Copyleft license warning: do not bundle source into proprietary distributed builds.',
  },
  {
    name: 'edgedepth',
    repo: 'edgedepth',
    license: 'GPL / AGPL',
    role: 'External Study Only',
    status: 'warning',
    note: 'Copyleft license warning: keep isolated for reference only.',
  },
  {
    name: 'freqtrade',
    repo: 'freqtrade/freqtrade',
    license: 'GPL-3.0',
    role: 'External Study Only',
    status: 'warning',
    note: 'Strong copyleft (GPL-3.0): reference trailing-stop & FreqAI concepts without bundling.',
  },
]
