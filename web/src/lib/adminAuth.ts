// /admin sign-in with Supabase Auth (docs/SECURITY.md section 5): an email link, no password.
// Only accounts in the database's `admins` table can do anything; every admin function checks
// is_admin() itself (migration 25), so this file only carries the session. No package: Supabase
// Auth's REST API.
//
// Setup (once, in the Supabase dashboard): add your user under Authentication > Users, add it to
// `admins`, add https://meridianswell.vercel.app/admin (and http://localhost:5173/admin) to
// Authentication > URL Configuration > Redirect URLs, and turn OFF "Allow new users to sign up".
// The session lives in sessionStorage: closing the tab signs you out.

import { SUPABASE_TIMEOUT_MS, withTimeout } from './http'

const rawUrl = ((import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '').replace(/\/+$/, '')
const BASE = /^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`
const KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''
const STORE = 'surf:admin-session'

export interface Session {
  accessToken: string
  refreshToken: string
  expiresAt: number // unix seconds
  email: string | null
}

export class SignedOut extends Error {}

const read = (): Session | null => {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as Session | null
    return s && typeof s.accessToken === 'string' ? s : null
  } catch {
    return null
  }
}
const write = (s: Session | null) => {
  try {
    if (s) sessionStorage.setItem(STORE, JSON.stringify(s))
    else sessionStorage.removeItem(STORE)
  } catch {
    /* storage blocked: the session lasts until reload */
  }
}

const emailOf = (jwt: string): string | null => {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return (JSON.parse(atob(part)) as { email?: string }).email ?? null
  } catch {
    return null
  }
}

async function auth(path: string, body: unknown, token?: string): Promise<Response> {
  return withTimeout(undefined, SUPABASE_TIMEOUT_MS, 'Sign-in', (signal) =>
    fetch(`${BASE}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal,
    }),
  )
}

/** Emails a sign-in link that comes back to /admin. Only existing users get one (no sign-ups). */
export async function sendLink(email: string): Promise<void> {
  const redirect = `${window.location.origin}/admin`
  const res = await auth(`otp?redirect_to=${encodeURIComponent(redirect)}`, { email: email.trim(), create_user: false })
  if (!res.ok) {
    const out = (await res.json().catch(() => ({}))) as { msg?: string; error_description?: string; message?: string }
    throw new Error(out.msg ?? out.error_description ?? out.message ?? `HTTP ${res.status}`)
  }
}

/**
 * After clicking the email link Supabase sends us back to /admin#access_token=…: keep the
 * session, then remove the tokens from the address bar (and so from history).
 */
export function takeSessionFromUrl(): { session: Session | null; error: string | null } {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const query = new URLSearchParams(window.location.search)
  // Supabase reports a bad link in the hash, or in the query on some error paths.
  const failed = hash.has('error') ? hash : query.has('error') ? query : null
  if (!hash.has('access_token') && !failed) return { session: read(), error: null }
  window.history.replaceState(null, '', window.location.pathname)
  if (failed) {
    const code = failed.get('error_code') ?? ''
    if (code === 'otp_expired' || failed.get('error') === 'access_denied')
      return {
        session: null,
        error:
          'That sign-in link was already used or has expired (links work once, for 1 hour; some email ' +
          'apps open links to scan them). Ask for a new one.',
      }
    return { session: null, error: failed.get('error_description') ?? failed.get('error') }
  }
  const accessToken = hash.get('access_token') ?? ''
  const session: Session = {
    accessToken,
    refreshToken: hash.get('refresh_token') ?? '',
    expiresAt: Number(hash.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(hash.get('expires_in') ?? 3600),
    email: emailOf(accessToken),
  }
  write(session)
  return { session, error: null }
}

async function fresh(): Promise<Session> {
  const s = read()
  if (!s) throw new SignedOut('Signed out')
  if (s.expiresAt - 60 > Date.now() / 1000) return s
  const res = await auth('token?grant_type=refresh_token', { refresh_token: s.refreshToken })
  if (!res.ok) {
    write(null)
    throw new SignedOut('Your session ended: sign in again')
  }
  const out = (await res.json()) as { access_token: string; refresh_token: string; expires_at?: number; expires_in?: number }
  const next: Session = {
    accessToken: out.access_token,
    refreshToken: out.refresh_token,
    expiresAt: out.expires_at ?? Math.floor(Date.now() / 1000) + (out.expires_in ?? 3600),
    email: emailOf(out.access_token),
  }
  write(next)
  return next
}

/** Calls an admin_* database function as the signed-in user. */
export async function adminRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const s = await fresh()
  return withTimeout(undefined, 20_000, 'The database', async (signal) => {
    const res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${s.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal,
    })
    const text = await res.text()
    if (res.status === 401) {
      write(null)
      const why = (() => {
        try {
          return (JSON.parse(text) as { message?: string }).message
        } catch {
          return undefined
        }
      })()
      throw new SignedOut(`Your session ended: sign in again${why ? ` (${why})` : ''}`)
    }
    if (!res.ok) {
      const msg = (() => {
        try {
          return (JSON.parse(text) as { message?: string }).message
        } catch {
          return undefined
        }
      })()
      if (msg?.includes('not an admin')) throw new Error('This account is not an admin.')
      if (res.status === 404) throw new Error('Database not ready: apply migration 25 in the SQL editor.')
      throw new Error(msg ?? `HTTP ${res.status}`)
    }
    return (text ? JSON.parse(text) : null) as T
  })
}

export async function signOut(): Promise<void> {
  const s = read()
  write(null)
  if (s) await auth('logout', {}, s.accessToken).catch(() => undefined)
}
