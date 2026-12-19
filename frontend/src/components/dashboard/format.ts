export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const
export type SymbolKey = (typeof SYMBOLS)[number]

export function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function fmtPrice(p?: number | null, opts?: { prefix?: string }): string {
  if (!isFiniteNum(p) || p <= 0) return '—'
  const prefix = opts?.prefix ?? '$'
  if (p >= 1000) {
    return `${prefix}${p.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }
  if (p >= 10) {
    return `${prefix}${p.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }
  return `${prefix}${p.toFixed(4)}`
}

export function fmtExactLevel(p?: number | null): string {
  if (!isFiniteNum(p) || p <= 0) return '—'
  if (p >= 10000) {
    return `$${p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
  }
  if (p >= 100) {
    return `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  return `$${p.toFixed(4)}`
}

export function fmtPct(v?: number | null, digits = 2, signed = true): string {
  if (!isFiniteNum(v)) return '—'
  const sign = signed && v > 0 ? '+' : ''
  return `${sign}${v.toFixed(digits)}%`
}

export function fmtCompactUsd(v?: number | null): string {
  if (!isFiniteNum(v)) return '—'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`
  return `${sign}$${abs.toFixed(0)}`
}

export function fmtSignedUsd(v?: number | null): string {
  if (!isFiniteNum(v)) return '—'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : v > 0 ? '+' : ''
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function fmtCompactNum(v?: number | null, signed = false): string {
  if (!isFiniteNum(v)) return '—'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : signed && v > 0 ? '+' : ''
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`
  if (abs >= 10) return `${sign}${abs.toFixed(1)}`
  return `${sign}${abs.toFixed(2)}`
}

export function coinOf(symbol: string): string {
  return symbol.replace(/USDT$/i, '').toUpperCase()
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function fmtRelativeAge(ms?: number | null): string {
  if (!isFiniteNum(ms) || ms <= 0) return '—'
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  return `${min}m`
}
