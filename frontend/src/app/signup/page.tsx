'use client'
import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowLeft, Eye, EyeOff, Terminal } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'

export default function SignupPage() {
  const { register } = useAuth()
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await register(email, password, name)
      router.push('/dashboard')
    } catch (err: any) {
      setError(err?.message || 'Registration failed')
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen bg-dark-900 flex items-center justify-center px-4">
      <div className="glass rounded-2xl p-8 w-full max-w-md hairline-gold animate-fade-in">
        <div className="text-center mb-8">
          <div className="w-11 h-11 rounded-xl bg-accent-gold/15 border border-accent-gold/35 flex items-center justify-center text-accent-gold mx-auto mb-4">
            <Terminal className="w-5 h-5" />
          </div>
          <div className="label-micro text-accent-gold mb-1.5">New Operator</div>
          <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Create account</h1>
          <p className="text-text-secondary text-xs mt-1">Get started with Crypto Intel Command Terminal</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="signup-name" className="label-micro text-text-secondary block mb-1.5">
              Name
            </label>
            <input
              id="signup-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              className="w-full bg-dark-850 text-text-primary rounded-lg px-3.5 py-2.5 border border-white/[0.09] text-sm focus:outline-none focus:border-accent-gold/50 placeholder:text-text-muted"
              placeholder="Your name"
            />
          </div>

          <div>
            <label htmlFor="signup-email" className="label-micro text-text-secondary block mb-1.5">
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              className="w-full bg-dark-850 text-text-primary rounded-lg px-3.5 py-2.5 border border-white/[0.09] text-sm focus:outline-none focus:border-accent-gold/50 placeholder:text-text-muted"
              placeholder="operator@example.com"
            />
          </div>

          <div>
            <label htmlFor="signup-password" className="label-micro text-text-secondary block mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                autoComplete="new-password"
                className="w-full bg-dark-850 text-text-primary rounded-lg pl-3.5 pr-10 py-2.5 border border-white/[0.09] text-sm focus:outline-none focus:border-accent-gold/50 placeholder:text-text-muted"
                placeholder="Min 6 characters"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition p-1"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 bg-accent-red/10 border border-accent-red/30 text-accent-red rounded-lg px-3 py-2 text-xs">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-accent-gold text-dark-950 py-2.5 rounded-lg text-sm font-semibold hover:brightness-110 transition disabled:opacity-40"
          >
            {loading ? 'Creating account...' : 'Create Account'}
          </button>
        </form>

        <p className="text-center text-xs text-text-secondary mt-6">
          Already have an account?{' '}
          <Link href="/login" className="text-accent-gold hover:underline font-medium">
            Sign in
          </Link>
        </p>
        <p className="text-center text-xs text-text-muted mt-3">
          <Link href="/" className="inline-flex items-center gap-1 hover:text-text-primary transition">
            <ArrowLeft className="w-3 h-3" />
            <span>Back to home</span>
          </Link>
        </p>
      </div>
    </div>
  )
}
