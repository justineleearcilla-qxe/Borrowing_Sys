import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react'
import { api, apiErrorMessage, resetCsrfTokenCache } from '../api/client'
import type { User } from '../types'

interface AuthContextValue {
  user: User | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  loginWithGoogle: (credential: string) => Promise<void>
  register: (payload: { name: string; email: string; department?: string }) => Promise<string>
  registerTraditional: (payload: {
    name: string
    email: string
    password: string
    department?: string
  }) => Promise<string>
  completeRegistration: (token: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState<boolean>(true)

  useEffect(() => {
    api
      .get<User>('/auth/me')
      .then((res) => {
        setUser(res.data)
      })
      .catch(() => {
        setUser(null)
      })
      .finally(() => setLoading(false))
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    try {
      const res = await api.post('/auth/login', { email, password })
      setUser(res.data.user)
    } catch (e) {
      throw new Error(apiErrorMessage(e, 'Login failed'))
    }
  }, [])

  const loginWithGoogle = useCallback(async (credential: string) => {
    try {
      const res = await api.post('/auth/google', { credential })
      setUser(res.data.user)
    } catch (e) {
      throw new Error(apiErrorMessage(e, 'Google sign-in failed'))
    }
  }, [])

  const register = useCallback(
    async (payload: { name: string; email: string; department?: string }) => {
      try {
        const res = await api.post<{ message: string }>('/auth/register', payload)
        return res.data.message
      } catch (e) {
        throw new Error(apiErrorMessage(e, 'Registration failed'))
      }
    },
    []
  )

  const registerTraditional = useCallback(
    async (payload: {
      name: string
      email: string
      password: string
      department?: string
    }) => {
      try {
        const res = await api.post<{ message: string }>(
          '/auth/register/traditional',
          payload
        )
        return res.data.message
      } catch (e) {
        throw new Error(apiErrorMessage(e, 'Registration failed'))
      }
    },
    []
  )

  const completeRegistration = useCallback(
    async (token: string, password: string) => {
      try {
        const res = await api.post<{ user: User }>('/auth/register/verify', {
          token,
          password,
        })
        setUser(res.data.user)
      } catch (e) {
        throw new Error(apiErrorMessage(e, 'Could not verify your email'))
      }
    },
    []
  )

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout')
    } catch {
      /* ignore logout errors - always clear local state */
    }
    resetCsrfTokenCache()
    setUser(null)
  }, [])

  return <AuthContext.Provider value={{ user, loading, login, loginWithGoogle, register, registerTraditional, completeRegistration, logout }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
