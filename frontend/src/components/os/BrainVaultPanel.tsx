'use client'
import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react'
import {
  deleteOsVaultKey,
  testOsLlm,
  updateOsLlmConfig,
  updateOsVault,
  type LlmProviderKey,
  type OsLlmConfig,
  type OsLlmTestResponse,
  type OsVaultResponse,
  type VaultEntryStatus,
  type VaultKeyName,
} from '@/lib/osApi'
import { isFiniteNum } from '@/components/dashboard/format'
import { OSS_COMPANIONS } from './osFormat'

interface BrainVaultPanelProps {
  llmConfig: OsLlmConfig | null
  vault: OsVaultResponse | null
  onRefresh: () => void
}

const PROVIDERS: Array<{ key: LlmProviderKey; label: string; defaultUrl: string; defaultModel: string }> = [
  {
    key: 'nvidia',
    label: 'NVIDIA NIM (Default)',
    defaultUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.3-70b-instruct',
  },
  {
    key: 'opencode',
    label: 'OpenCode / Custom OpenAI URL',
    defaultUrl: 'http://localhost:4096/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    key: 'gemini',
    label: 'Gemini API',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.0-flash',
  },
  {
    key: 'ollama',
    label: 'Local Ollama',
    defaultUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'llama3.2:3b',
  },
]

const VAULT_FIELDS: Array<{ key: VaultKeyName; label: string; placeholder: string; sensitive: boolean }> = [
  { key: 'nvidia_api_key', label: 'NVIDIA NIM API Key', placeholder: 'Enter NVIDIA key (write-only)', sensitive: true },
  { key: 'delta_api_key', label: 'Delta Exchange API Key', placeholder: 'Trade-only key (no withdrawals)', sensitive: true },
  { key: 'delta_api_secret', label: 'Delta Exchange API Secret', placeholder: 'Trade-only secret', sensitive: true },
  { key: 'gemini_api_key', label: 'Gemini API Key', placeholder: 'Enter Gemini API key', sensitive: true },
  { key: 'opencode_api_key', label: 'OpenCode / Custom API Key', placeholder: 'Enter OpenAI-compatible key', sensitive: true },
  { key: 'opencode_base_url', label: 'OpenCode / Custom Base URL', placeholder: 'https://...', sensitive: false },
  { key: 'binance_api_key', label: 'Binance API Key', placeholder: 'Optional read/trade key', sensitive: true },
  { key: 'bybit_api_key', label: 'Bybit API Key', placeholder: 'Optional read/trade key', sensitive: true },
  { key: 'hyperliquid_address', label: 'Hyperliquid Public Address', placeholder: '0x... (read-only address)', sensitive: false },
]

function parseVaultEntry(vault: OsVaultResponse | null, key: string): { configured: boolean; masked: string } {
  const map = (vault?.entries || vault?.keys || vault || {}) as Record<string, any>
  const raw = map[key]
  if (!raw) return { configured: false, masked: 'NOT SET' }
  if (typeof raw === 'boolean') return { configured: raw, masked: raw ? 'CONFIGURED' : 'NOT SET' }
  if (typeof raw === 'string') {
    if (key === 'delta_env') return { configured: true, masked: raw.toUpperCase() }
    return { configured: raw.length > 0, masked: raw || 'NOT SET' }
  }
  const entry = raw as VaultEntryStatus
  const ok = Boolean(entry.configured ?? entry.set)
  const tail = entry.masked || (entry.tail ? `••••${entry.tail}` : ok ? 'CONFIGURED' : 'NOT SET')
  return { configured: ok, masked: ok ? String(tail) : 'NOT SET' }
}

export default function BrainVaultPanel({ llmConfig, vault, onRefresh }: BrainVaultPanelProps) {
  // LLM Router local form state
  const [provider, setProvider] = useState<LlmProviderKey>('nvidia')
  const [model, setModel] = useState('meta/llama-3.3-70b-instruct')
  const [baseUrl, setBaseUrl] = useState('https://integrate.api.nvidia.com/v1')
  const [budget, setBudget] = useState<string>('250000')
  const [llmBusy, setLlmBusy] = useState(false)
  const [llmSavedMsg, setLlmSavedMsg] = useState<string | null>(null)
  const [testBusy, setTestBusy] = useState(false)
  const [testResult, setTestResult] = useState<OsLlmTestResponse | null>(null)

  // Vault write-only inputs (never prefilled with raw secrets!)
  const [drafts, setDrafts] = useState<Partial<Record<VaultKeyName, string>>>({})
  const [deltaEnv, setDeltaEnv] = useState<'india' | 'global' | 'testnet'>('india')
  const [vaultBusy, setVaultBusy] = useState(false)
  const [vaultMsg, setVaultMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!llmConfig) return
    const p = (llmConfig.active_provider || 'nvidia') as LlmProviderKey
    setProvider(p)
    const fallbackMeta = PROVIDERS.find((x) => x.key === p) || PROVIDERS[0]
    setModel(llmConfig.models?.[p] || fallbackMeta.defaultModel)
    setBaseUrl(llmConfig.base_urls?.[p] || fallbackMeta.defaultUrl)
    if (isFiniteNum(llmConfig.daily_token_budget)) {
      setBudget(String(llmConfig.daily_token_budget))
    }
  }, [llmConfig])

  useEffect(() => {
    const map = (vault?.entries || vault?.keys || vault || {}) as Record<string, any>
    const rawEnv = map.delta_env
    const val = typeof rawEnv === 'string' ? rawEnv : rawEnv?.value || rawEnv?.masked || ''
    if (val.toLowerCase() === 'global' || val.toLowerCase() === 'testnet' || val.toLowerCase() === 'india') {
      setDeltaEnv(val.toLowerCase() as 'india' | 'global' | 'testnet')
    }
  }, [vault])

  const handleProviderSelect = (next: LlmProviderKey) => {
    setProvider(next)
    const meta = PROVIDERS.find((x) => x.key === next) || PROVIDERS[0]
    setModel(llmConfig?.models?.[next] || meta.defaultModel)
    setBaseUrl(llmConfig?.base_urls?.[next] || meta.defaultUrl)
  }

  const handleSaveLlm = async (e: React.FormEvent) => {
    e.preventDefault()
    setLlmBusy(true)
    setLlmSavedMsg(null)
    try {
      await updateOsLlmConfig({
        active_provider: provider,
        models: { ...(llmConfig?.models || {}), [provider]: model.trim() },
        base_urls: { ...(llmConfig?.base_urls || {}), [provider]: baseUrl.trim() },
        daily_token_budget: Math.max(1000, Number(budget) || 250000),
      })
      setLlmSavedMsg('LLM router configuration saved.')
      onRefresh()
    } catch (err: any) {
      setLlmSavedMsg(`Error: ${err?.message || 'Failed to save LLM config'}`)
    } finally {
      setLlmBusy(false)
    }
  }

  const handleTestLlm = async () => {
    setTestBusy(true)
    setTestResult(null)
    try {
      const res = await testOsLlm()
      setTestResult(res)
    } catch (err: any) {
      setTestResult({ ok: false, status: 'error', error: err?.message || 'Connection test failed.' })
    } finally {
      setTestBusy(false)
    }
  }

  const handleSaveVault = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload: Partial<Record<VaultKeyName, string>> = { delta_env: deltaEnv }
    for (const [k, v] of Object.entries(drafts)) {
      if (typeof v === 'string' && v.trim()) {
        payload[k as VaultKeyName] = v.trim()
      }
    }
    setVaultBusy(true)
    setVaultMsg(null)
    try {
      await updateOsVault(payload)
      setDrafts({})
      setVaultMsg('Vault updated securely (write-only; raw values cleared from UI).')
      onRefresh()
    } catch (err: any) {
      setVaultMsg(`Error: ${err?.message || 'Failed to update vault'}`)
    } finally {
      setVaultBusy(false)
    }
  }

  const handleDeleteKey = async (key: VaultKeyName) => {
    setVaultBusy(true)
    setVaultMsg(null)
    try {
      await deleteOsVaultKey(key)
      setVaultMsg(`Removed ${key} from OS keyring vault.`)
      onRefresh()
    } catch (err: any) {
      setVaultMsg(`Error: ${err?.message || 'Delete failed'}`)
    } finally {
      setVaultBusy(false)
    }
  }

  const usedTokens = isFiniteNum(llmConfig?.tokens_used_today) ? llmConfig.tokens_used_today : 0
  const capTokens = Math.max(1, isFiniteNum(llmConfig?.daily_token_budget) ? llmConfig.daily_token_budget : 250000)
  const tokenPct = Math.min(100, (usedTokens / capTokens) * 100)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Multi-Provider LLM Router */}
        <section className="xl:col-span-5 glass rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <Cpu size={15} className="text-accent-gold" />
              <div>
                <h2 className="font-display font-semibold text-sm text-white leading-none">Multi-Provider LLM Router</h2>
                <p className="label-micro text-text-muted mt-1">Default: NVIDIA NIM OpenAI-compatible API</p>
              </div>
            </div>
            <span className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-accent-gold/12 border border-accent-gold/35 text-accent-gold">
              {provider.toUpperCase()}
            </span>
          </div>

          <form onSubmit={handleSaveLlm} className="mt-3 space-y-3 flex-1">
            <div>
              <span className="label-micro text-text-muted block mb-1.5">Active Provider</span>
              <div className="grid grid-cols-2 gap-1.5">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => handleProviderSelect(p.key)}
                    className={`px-2.5 py-2 rounded-lg border text-left font-mono text-[10.5px] transition-colors ${
                      provider === p.key
                        ? 'bg-accent-gold/15 border-accent-gold/45 text-white font-bold'
                        : 'bg-dark-950/70 border-white/[0.06] text-text-secondary hover:border-white/[0.15]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block">
              <span className="label-micro text-text-muted block mb-1">Model Identifier</span>
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-3 py-2 font-mono text-xs text-white focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="label-micro text-text-muted block mb-1">Endpoint Base URL</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-3 py-2 font-mono text-xs text-text-secondary focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="label-micro text-text-muted block mb-1">Daily Token Budget Cap</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-full rounded-lg bg-dark-950/80 border border-white/[0.08] px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-accent-gold/50 focus:outline-none"
              />
            </label>

            {/* Token Usage Bar */}
            <div className="rounded-lg bg-dark-950/70 border border-white/[0.06] p-2.5">
              <div className="flex items-center justify-between font-mono text-[10px] tabular-nums mb-1.5">
                <span className="text-text-muted">Tokens Used Today</span>
                <span className="text-white">
                  {usedTokens.toLocaleString()} / {capTokens.toLocaleString()} ({tokenPct.toFixed(1)}%)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-dark-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${tokenPct > 85 ? 'bg-accent-red' : 'bg-accent-gold'}`}
                  style={{ width: `${tokenPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={llmBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent-gold/20 border border-accent-gold/45 text-accent-gold hover:bg-accent-gold/30 font-mono text-[11px] font-bold disabled:opacity-50"
              >
                {llmBusy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                Save Router
              </button>
              <button
                type="button"
                onClick={handleTestLlm}
                disabled={testBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-dark-800 border border-white/[0.12] text-white hover:border-accent-green/45 hover:text-accent-green font-mono text-[11px] font-semibold disabled:opacity-50"
              >
                {testBusy ? <Loader2 size={12} className="animate-spin" /> : <Wifi size={12} />}
                Test Brain Connection
              </button>
            </div>

            {llmSavedMsg && (
              <div className="font-mono text-[11px] text-accent-green">{llmSavedMsg}</div>
            )}

            {testResult && (
              <div
                className={`rounded-lg border p-2.5 font-mono text-[11px] ${
                  testResult.ok
                    ? 'bg-accent-green/10 border-accent-green/35 text-accent-green'
                    : 'bg-accent-yellow/10 border-accent-yellow/35 text-accent-yellow'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  {testResult.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  <span>
                    {testResult.ok
                      ? `CONNECTED (${testResult.latency_ms ?? '—'} ms)`
                      : String(testResult.status || 'UNCONFIGURED / OFFLINE').toUpperCase()}
                  </span>
                </div>
                {(testResult.reply || testResult.error || testResult.message) && (
                  <div className="text-text-secondary mt-1 break-words">
                    {testResult.reply || testResult.error || testResult.message}
                  </div>
                )}
              </div>
            )}
          </form>
        </section>

        {/* Encrypted OS Keyring Vault */}
        <section className="xl:col-span-7 glass rounded-xl p-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-white/[0.06]">
            <div className="flex items-center gap-2">
              <KeyRound size={15} className="text-accent-gold" />
              <div>
                <h2 className="font-display font-semibold text-sm text-white leading-none">
                  Encrypted OS Keyring Vault
                </h2>
                <p className="label-micro text-text-muted mt-1">
                  Write-only secrets · NEVER echoed raw · {vault?.backend || 'OS Keyring + Fernet'}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-accent-green/10 border border-accent-green/30 text-accent-green font-mono text-[9.5px] font-semibold">
              <ShieldCheck size={11} />
              TRADE-ONLY KEYS
            </span>
          </div>

          <div className="mt-3 rounded-lg border border-accent-blue/25 bg-accent-blue/[0.06] px-3 py-2 text-[11px] text-text-secondary">
            Security rule: Always create <strong className="text-white">Trade-Only / Read-Only</strong> API keys with{' '}
            <strong className="text-white">withdrawals disabled</strong>. This UI only displays{' '}
            <span className="font-mono text-accent-green">CONFIGURED</span> /{' '}
            <span className="font-mono text-text-muted">NOT SET</span> and masked tails.
          </div>

          <form onSubmit={handleSaveVault} className="mt-3 space-y-2.5">
            {/* Delta Environment Selector */}
            <div className="flex items-center justify-between gap-3 rounded-lg bg-dark-950/65 border border-white/[0.06] px-3 py-2">
              <div>
                <div className="font-mono text-[11px] font-semibold text-white">Delta Exchange Environment</div>
                <div className="text-[10px] text-text-muted">Routes HMAC-SHA256 adapter endpoint</div>
              </div>
              <div className="inline-flex rounded-lg bg-dark-900 border border-white/[0.08] p-0.5 font-mono text-[10px]">
                {(['india', 'global', 'testnet'] as const).map((env) => (
                  <button
                    key={env}
                    type="button"
                    onClick={() => setDeltaEnv(env)}
                    className={`px-2.5 py-1 rounded-md uppercase transition-colors ${
                      deltaEnv === env ? 'bg-accent-gold/20 text-accent-gold font-bold' : 'text-text-muted hover:text-white'
                    }`}
                  >
                    {env}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {VAULT_FIELDS.map((field) => {
                const status = parseVaultEntry(vault, field.key)
                return (
                  <div key={field.key} className="rounded-lg bg-dark-950/65 border border-white/[0.06] p-2.5">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-mono text-[10.5px] font-semibold text-white truncate">{field.label}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`font-mono text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                            status.configured
                              ? 'border-accent-green/35 bg-accent-green/12 text-accent-green'
                              : 'border-white/[0.08] bg-dark-900 text-text-muted'
                          }`}
                        >
                          {status.configured ? `CONFIGURED ${status.masked !== 'CONFIGURED' ? `(${status.masked})` : ''}` : 'NOT SET'}
                        </span>
                        {status.configured && (
                          <button
                            type="button"
                            onClick={() => handleDeleteKey(field.key)}
                            disabled={vaultBusy}
                            className="text-text-muted hover:text-accent-red transition-colors"
                            title={`Delete ${field.key}`}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type={field.sensitive ? 'password' : 'text'}
                      autoComplete="new-password"
                      value={drafts[field.key] || ''}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full rounded-md bg-dark-900/90 border border-white/[0.08] px-2.5 py-1.5 font-mono text-[11px] text-white placeholder:text-text-muted focus:border-accent-gold/50 focus:outline-none"
                    />
                  </div>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="font-mono text-[10.5px] text-accent-green">{vaultMsg || ''}</span>
              <button
                type="submit"
                disabled={vaultBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent-gold/20 border border-accent-gold/50 text-accent-gold hover:bg-accent-gold/30 font-mono text-[11px] font-bold disabled:opacity-50"
              >
                {vaultBusy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                Save to Encrypted Vault
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Open-Source & Research Companion Deck */}
      <section className="glass rounded-xl p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-2">
            <BookOpen size={15} className="text-accent-gold" />
            <div>
              <h2 className="font-display font-semibold text-sm text-white leading-none">
                Open-Source &amp; Research Companion Deck
              </h2>
              <p className="label-micro text-text-muted mt-1">
                Verified permissive stack (MIT / Apache-2.0) vs copyleft license cautions (GPL / AGPL)
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 mt-3">
          {OSS_COMPANIONS.map((item) => {
            const warn = item.status === 'warning'
            return (
              <div
                key={item.name}
                className={`rounded-xl p-3 border transition-colors ${
                  warn
                    ? 'bg-accent-red/[0.05] border-accent-red/30'
                    : 'bg-dark-950/65 border-white/[0.06] hover:border-accent-gold/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-white truncate">{item.name}</div>
                    <div className="font-mono text-[9.5px] text-text-muted truncate mt-0.5">{item.repo}</div>
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border ${
                      warn
                        ? 'bg-accent-red/15 border-accent-red/40 text-accent-red'
                        : 'bg-accent-green/12 border-accent-green/35 text-accent-green'
                    }`}
                  >
                    {warn && <AlertTriangle size={9} />}
                    {item.license}
                  </span>
                </div>
                <div className="text-[10.5px] font-medium text-accent-gold mt-2">{item.role}</div>
                <p className="text-[10.5px] text-text-secondary mt-1 leading-snug">{item.note}</p>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
