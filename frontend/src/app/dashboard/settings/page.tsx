'use client'
import React, { useEffect, useState, useCallback } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Send,
  Shield,
  Unlink,
  User,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import {
  connectTelegram as apiConnectTelegram,
  disconnectTelegram as apiDisconnectTelegram,
  getTelegramStatus,
  sendTelegramAlert,
} from '@/lib/api'

export default function SettingsPage() {
  const { token, user } = useAuth()
  const [botToken, setBotToken] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [chatId, setChatId] = useState('')
  const [connected, setConnected] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [testing, setTesting] = useState(false)
  const [statusBanner, setStatusBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      const d = await getTelegramStatus(token)
      setConnected(Boolean(d?.connected))
      if (d?.chat_id) setChatId(String(d.chat_id))
    } catch (e: any) {
      setStatusBanner({
        type: 'err',
        text: `Failed to fetch Telegram status: ${e?.message || 'backend unreachable'}`,
      })
    }
    setLoading(false)
  }, [token])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  const handleConnect = async () => {
    if (!botToken.trim() || !chatId.trim()) {
      setStatusBanner({ type: 'err', text: 'Enter both Bot Token and Chat ID.' })
      return
    }
    setSaving(true)
    setStatusBanner(null)
    try {
      await apiConnectTelegram(botToken.trim(), chatId.trim(), token)
      setConnected(true)
      setBotToken('')
      setShowToken(false)
      setStatusBanner({
        type: 'ok',
        text: 'Telegram connected — alerts are active. Check your chat for confirmation.',
      })
    } catch (e: any) {
      setStatusBanner({ type: 'err', text: e?.message || 'Failed to connect Telegram.' })
    }
    setSaving(false)
  }

  const handleDisconnect = async () => {
    setDisconnecting(true)
    setStatusBanner(null)
    try {
      await apiDisconnectTelegram(token)
      setConnected(false)
      setBotToken('')
      setShowToken(false)
      setStatusBanner({ type: 'ok', text: 'Telegram disconnected and bot token cleared.' })
    } catch (e: any) {
      setStatusBanner({ type: 'err', text: `Disconnect failed: ${e?.message || 'unknown error'}` })
    }
    setDisconnecting(false)
  }

  const handleTestAlert = async () => {
    setTesting(true)
    setStatusBanner(null)
    try {
      await sendTelegramAlert('Crypto Intel terminal test alert — delivery active.', token)
      setStatusBanner({ type: 'ok', text: 'Test alert dispatched to Telegram.' })
    } catch (e: any) {
      setStatusBanner({ type: 'err', text: `Test alert failed: ${e?.message || 'unknown error'}` })
    }
    setTesting(false)
  }

  if (loading) {
    return (
      <div className="max-w-2xl space-y-4">
        <div className="h-9 w-48 bg-dark-700/80 rounded-lg animate-pulse" />
        <div className="h-36 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
        <div className="h-56 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
      </div>
    )
  }

  return (
    <div className="max-w-2xl space-y-6 animate-fade-in">
      <div>
        <div className="label-micro text-accent-gold mb-1.5">Account &amp; Integrations</div>
        <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Settings</h1>
        <p className="text-text-secondary text-xs mt-0.5">Manage your operator profile and alert delivery channels</p>
      </div>

      {statusBanner && (
        <div
          className={`flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs border ${
            statusBanner.type === 'ok'
              ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
              : 'bg-accent-red/10 border-accent-red/30 text-accent-red'
          }`}
        >
          {statusBanner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Profile */}
      <div className="glass rounded-xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <User className="w-4 h-4 text-accent-gold" />
          <h2 className="text-sm font-semibold text-text-primary">Profile</h2>
        </div>
        <div className="space-y-3 text-xs">
          <div className="flex justify-between py-2 border-b border-white/[0.05]">
            <span className="text-text-secondary">Name</span>
            <span className="text-text-primary font-medium">{user?.name || '—'}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-white/[0.05]">
            <span className="text-text-secondary">Email</span>
            <span className="text-text-primary font-mono">{user?.email || '—'}</span>
          </div>
          <div className="flex justify-between py-2">
            <span className="text-text-secondary">Access Tier</span>
            <span className="text-accent-gold font-mono font-semibold uppercase">{user?.plan || 'free'}</span>
          </div>
        </div>
      </div>

      {/* Telegram */}
      <div className="glass rounded-xl p-6 hairline-gold">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-accent-gold" />
            <h2 className="text-sm font-semibold text-text-primary">Telegram Alert Relay</h2>
          </div>
          <span
            className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border ${
              connected
                ? 'bg-accent-green/12 text-accent-green border-accent-green/30'
                : 'bg-dark-850 text-text-muted border-white/[0.08]'
            }`}
          >
            {connected ? 'CONNECTED' : 'DISCONNECTED'}
          </span>
        </div>

        <p className="text-text-secondary text-xs leading-relaxed mb-5">
          Route strategy signals directly to Telegram. Create a bot with{' '}
          <a
            href="https://t.me/BotFather"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-gold hover:underline font-mono"
          >
            @BotFather
          </a>{' '}
          and fetch your Chat ID from{' '}
          <a
            href="https://t.me/userinfobot"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-gold hover:underline font-mono"
          >
            @userinfobot
          </a>
          .
        </p>

        {connected ? (
          <div className="space-y-4">
            <div className="bg-accent-green/10 border border-accent-green/25 text-accent-green px-4 py-3 rounded-lg text-xs flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Telegram alerts active{chatId ? ` · Chat ID ${chatId}` : ''}. Bot token is not echoed back for security.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={handleTestAlert}
                disabled={testing}
                className="flex items-center gap-1.5 bg-accent-gold/15 text-accent-gold border border-accent-gold/30 hover:bg-accent-gold/25 px-4 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testing ? 'Sending...' : 'Send Test Alert'}</span>
              </button>
              <button
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="flex items-center gap-1.5 bg-accent-red/10 text-accent-red border border-accent-red/25 hover:bg-accent-red/20 px-4 py-2 rounded-lg text-xs font-medium transition disabled:opacity-40"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{disconnecting ? 'Disconnecting...' : 'Disconnect'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label htmlFor="tg-bot-token" className="label-micro text-text-secondary block mb-1.5">
                Bot Token
              </label>
              <div className="relative">
                <input
                  id="tg-bot-token"
                  type={showToken ? 'text' : 'password'}
                  autoComplete="off"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  className="w-full bg-dark-850 text-text-primary rounded-lg pl-3.5 pr-10 py-2.5 border border-white/[0.09] focus:outline-none focus:border-accent-gold/50 text-xs font-mono placeholder:text-text-muted"
                  placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((prev) => !prev)}
                  aria-label={showToken ? 'Hide bot token' : 'Show bot token'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition p-1"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="tg-chat-id" className="label-micro text-text-secondary block mb-1.5">
                Chat ID
              </label>
              <input
                id="tg-chat-id"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                className="w-full bg-dark-850 text-text-primary rounded-lg px-3.5 py-2.5 border border-white/[0.09] focus:outline-none focus:border-accent-gold/50 text-xs font-mono placeholder:text-text-muted"
                placeholder="-1001234567890"
              />
            </div>

            <button
              onClick={handleConnect}
              disabled={saving}
              className="bg-accent-gold/18 text-accent-gold border border-accent-gold/35 px-5 py-2.5 rounded-lg text-xs font-semibold hover:bg-accent-gold/28 transition disabled:opacity-40"
            >
              {saving ? 'Connecting...' : 'Connect Telegram'}
            </button>
          </div>
        )}
      </div>

      {/* Setup guide */}
      <div className="glass rounded-xl p-6">
        <h2 className="text-sm font-semibold text-text-primary mb-3">Setup Checklist</h2>
        <ol className="space-y-2 text-xs text-text-secondary list-decimal list-inside leading-relaxed">
          <li>Open Telegram and message <span className="text-text-primary font-mono">@BotFather</span>.</li>
          <li>Send <span className="text-text-primary font-mono">/newbot</span> and copy the issued bot token.</li>
          <li>Message <span className="text-text-primary font-mono">@userinfobot</span> with <span className="text-text-primary font-mono">/start</span> to retrieve your numeric Chat ID.</li>
          <li>Paste both credentials above and click Connect to verify delivery.</li>
        </ol>
      </div>
    </div>
  )
}
