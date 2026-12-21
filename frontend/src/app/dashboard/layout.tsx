'use client'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/context/AuthContext'
import {
  LayoutDashboard,
  LineChart,
  Satellite,
  Crosshair,
  Brain,
  Radio,
  Wallet,
  Settings,
  LogOut,
  Menu,
  X,
  Search,
  CornerDownLeft,
  ArrowUpRight,
  Cpu,
} from 'lucide-react'

const navGroups = [
  {
    label: 'Markets',
    items: [
      { href: '/dashboard/os', label: 'Quant OS', icon: Cpu, keywords: 'yaduveer quant os mission control arena challenge vault nvidia delta autopilot' },
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, keywords: 'overview home verdict brief' },
      { href: '/dashboard/market', label: 'Market Data', icon: LineChart, keywords: 'candlestick orderbook cvd footprint vwap' },
      { href: '/dashboard/intel', label: 'Intel Pro', icon: Satellite, keywords: 'globe funding arbitrage liquidations macro news onchain' },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { href: '/dashboard/analyze', label: 'Analyze', icon: Crosshair, keywords: 'lanes conviction regime technical flow' },
      { href: '/dashboard/strategies', label: 'Strategies', icon: Brain, keywords: 'backtest lab rules compile' },
      { href: '/dashboard/signals', label: 'Signals', icon: Radio, keywords: 'alerts graded history' },
    ],
  },
  {
    label: 'Execution',
    items: [
      { href: '/dashboard/paper', label: 'Paper Trading', icon: Wallet, keywords: 'positions pnl risk var scenario' },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/dashboard/settings', label: 'Settings', icon: Settings, keywords: 'telegram bot profile account' },
    ],
  },
]

const sectionTitles: Record<string, string> = {
  '/dashboard/os': 'Yaduveer Quant OS',
  '/dashboard': 'Dashboard',
  '/dashboard/analyze': 'Analyze',
  '/dashboard/market': 'Market Data',
  '/dashboard/intel': 'Intel Pro',
  '/dashboard/strategies': 'Strategies',
  '/dashboard/signals': 'Signals',
  '/dashboard/paper': 'Paper Trading',
  '/dashboard/settings': 'Settings',
}

interface PaletteItem {
  id: string
  group: string
  label: string
  sub: string
  href: string
  keywords: string
}

const PALETTE_ITEMS: PaletteItem[] = [
  ...navGroups.flatMap((g) =>
    g.items.map((item) => ({
      id: item.href,
      group: g.label,
      label: item.label,
      sub: item.href,
      href: item.href,
      keywords: `${item.label} ${g.label} ${item.keywords}`.toLowerCase(),
    }))
  ),
  {
    id: 'sym-btc',
    group: 'Quick Asset',
    label: 'BTC / USDT',
    sub: 'Analyze Bitcoin',
    href: '/dashboard/analyze?symbol=BTCUSDT',
    keywords: 'btc bitcoin usdt analyze quick asset',
  },
  {
    id: 'sym-eth',
    group: 'Quick Asset',
    label: 'ETH / USDT',
    sub: 'Analyze Ethereum',
    href: '/dashboard/analyze?symbol=ETHUSDT',
    keywords: 'eth ethereum usdt analyze quick asset',
  },
  {
    id: 'sym-sol',
    group: 'Quick Asset',
    label: 'SOL / USDT',
    sub: 'Analyze Solana',
    href: '/dashboard/analyze?symbol=SOLUSDT',
    keywords: 'sol solana usdt analyze quick asset',
  },
]

function UtcClock() {
  const [now, setNow] = useState<string | null>(null)
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString().slice(11, 19))
    tick()
    const i = setInterval(tick, 1000)
    return () => clearInterval(i)
  }, [])
  return (
    <div className="hidden md:flex items-center gap-2 font-mono text-xs text-text-secondary tabular-nums">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full rounded-full bg-accent-green opacity-60 animate-ping" />
        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-accent-green" />
      </span>
      <span className="text-accent-green/90 font-semibold text-[10px] tracking-[0.14em]">LIVE</span>
      <span className="text-text-muted">{now || '--:--:--'} UTC</span>
    </div>
  )
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return PALETTE_ITEMS
    return PALETTE_ITEMS.filter((item) => item.keywords.includes(q) || item.label.toLowerCase().includes(q))
  }, [query])

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
      const id = requestAnimationFrame(() => inputRef.current?.focus())
      return () => cancelAnimationFrame(id)
    }
  }, [open])

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault()
        router.push(filtered[activeIdx].href)
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, filtered, activeIdx, router, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/70 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div
        className="w-full max-w-lg rounded-xl bg-dark-900/95 border border-white/[0.1] shadow-[0_24px_80px_-16px_rgba(0,0,0,0.85)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.06]">
          <Search size={15} className="text-accent-gold shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page or asset (BTC, ETH, SOL)..."
            className="flex-1 bg-transparent text-[13px] text-white placeholder:text-text-muted focus:outline-none"
          />
          <button
            onClick={onClose}
            className="font-mono text-[10px] text-text-muted hover:text-white px-1.5 py-0.5 rounded border border-white/[0.08]"
          >
            ESC
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-text-muted">No matching routes or assets.</div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIdx
              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    router.push(item.href)
                    onClose()
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left transition-colors ${
                    selected ? 'bg-accent-gold/12 text-white border border-accent-gold/25' : 'text-text-secondary hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium truncate">{item.label}</span>
                      <span className="label-micro text-text-muted">{item.group}</span>
                    </div>
                    <div className="font-mono text-[10px] text-text-muted truncate mt-0.5">{item.sub}</div>
                  </div>
                  {selected ? (
                    <CornerDownLeft size={13} className="text-accent-gold shrink-0" />
                  ) : (
                    <ArrowUpRight size={13} className="text-text-muted/60 shrink-0" />
                  )}
                </button>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-white/[0.06] bg-dark-950/60 font-mono text-[10px] text-text-muted">
          <span>Arrows to navigate · Enter to open</span>
          <span>Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  )
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, logout: authLogout } = useAuth()
  const pathname = usePathname()
  const router = useRouter()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  // Close mobile drawer automatically on route change
  useEffect(() => {
    setSidebarOpen(false)
  }, [pathname])

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const demoUser = user || { name: 'Demo User', email: 'demo@cryptointel.io' }
  const handleLogout = () => {
    authLogout()
    router.push('/login')
  }
  const sectionTitle = sectionTitles[pathname] || 'Crypto Intel'

  return (
    <div className="min-h-screen flex">
      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 inset-y-0 left-0 z-40 w-60 h-screen bg-dark-950/95 backdrop-blur-xl border-r border-white/[0.055] transform ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 transition-transform duration-200 flex flex-col`}
      >
        <div className="px-5 pt-5 pb-4 flex items-center justify-between">
          <Link href="/dashboard" className="flex items-center gap-3 group">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#e8c273] to-[#b8873a] flex items-center justify-center text-dark-950 font-display font-extrabold text-[13px] tracking-tight shadow-[0_0_20px_-4px_rgba(217,168,78,0.45)] group-hover:shadow-[0_0_26px_-2px_rgba(217,168,78,0.6)] transition-shadow">
              CI
            </div>
            <div>
              <div className="font-display font-bold text-[15px] text-white leading-none tracking-tight">Crypto Intel</div>
              <div className="label-micro mt-1.5 text-text-muted">Terminal v4.2</div>
            </div>
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-text-secondary hover:text-white p-1"
            aria-label="Close sidebar"
          >
            <X size={16} strokeWidth={1.9} />
          </button>
        </div>

        <nav className="flex-1 px-3 pb-4 space-y-4 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="label-micro px-3 pb-1.5 text-text-muted">{group.label}</div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = pathname === item.href
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`group relative flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-all ${
                        active
                          ? 'bg-white/[0.06] text-white'
                          : 'text-text-secondary hover:text-white hover:bg-white/[0.035]'
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[2.5px] rounded-full bg-accent-gold shadow-[0_0_8px_rgba(217,168,78,0.8)]" />
                      )}
                      <Icon
                        size={15}
                        strokeWidth={1.9}
                        className={active ? 'text-accent-gold' : 'text-text-muted group-hover:text-white transition-colors'}
                      />
                      <span>{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-4 py-4 border-t border-white/[0.055]">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="w-8 h-8 rounded-full bg-dark-700 border border-white/10 flex items-center justify-center text-[11px] font-bold text-accent-gold">
              {(demoUser.name || demoUser.email || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-white truncate">{demoUser.name || demoUser.email}</div>
              <div className="text-[10px] text-text-muted">Free · all features unlocked</div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 text-[13px] text-text-muted hover:text-accent-red transition-colors"
          >
            <LogOut size={14} strokeWidth={1.9} /> Sign out
          </button>
        </div>
      </aside>

      {/* Overlay for mobile */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-h-screen min-w-0">
        <header className="sticky top-0 z-20 bg-dark-950/75 backdrop-blur-xl border-b border-white/[0.055] px-4 lg:px-6 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="lg:hidden text-text-secondary hover:text-white p-1 -ml-1"
              aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              {sidebarOpen ? <X size={18} strokeWidth={1.9} /> : <Menu size={18} strokeWidth={1.9} />}
            </button>
            <span className="font-display font-semibold text-sm text-text-secondary truncate">{sectionTitle}</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md bg-dark-850/90 border border-white/[0.07] hover:border-accent-gold/35 text-text-muted hover:text-text-secondary text-xs transition-colors"
              aria-label="Open command palette"
            >
              <Search size={12} />
              <span>Search...</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-dark-700 text-text-muted border border-white/[0.06]">
                Ctrl K
              </kbd>
            </button>
            <UtcClock />
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-6 overflow-auto">{children}</main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  )
}
