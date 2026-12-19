'use client'
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { API_BASE, authLogin, authMe, authRegister } from '@/lib/api'

interface User {
  id: number
  email: string
  name: string
  plan: string
}

interface AuthContextType {
  user: User | null
  token: string | null
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, name: string) => Promise<void>
  logout: () => void
  loading: boolean
}

const DEMO_USER: User = { id: 1, email: 'demo@cryptointel.io', name: 'Demo User', plan: 'pro' }

const AuthContext = createContext<AuthContextType>({} as AuthContextType)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const t = typeof window !== 'undefined' ? window.localStorage.getItem('token') : null
    if (t && t !== 'demo-session') {
      setToken(t)
      authMe(t)
        .then((u) => setUser(u))
        .catch(() => {
          try { window.localStorage.removeItem('token') } catch {}
          setToken('demo-session')
          setUser(DEMO_USER)
        })
        .finally(() => setLoading(false))
    } else {
      // Demo session so terminal routes remain usable without auth backend
      setToken('demo-session')
      setUser(DEMO_USER)
      setLoading(false)
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const d = await authLogin(email, password)
    if (!d?.token) throw new Error('Invalid login response')
    window.localStorage.setItem('token', d.token)
    setToken(d.token)
    setUser(d.user)
  }, [])

  const register = useCallback(async (email: string, password: string, name: string) => {
    const d = await authRegister(email, password, name)
    if (!d?.token) throw new Error('Invalid registration response')
    window.localStorage.setItem('token', d.token)
    setToken(d.token)
    setUser(d.user)
  }, [])

  const logout = useCallback(() => {
    try { window.localStorage.removeItem('token') } catch {}
    setToken(null)
    setUser(null)
  }, [])

  // Keep reference to API_BASE exported for diagnostics if needed
  void API_BASE

  return (
    <AuthContext.Provider value={{ user, token, login, register, logout, loading }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
