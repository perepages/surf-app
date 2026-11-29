// Rating API (Vercel function): POST /api/rate  {"rating": {...}, "token": "<Turnstile token>"}
//
// The only way a community rating gets into the database (docs/SECURITY.md sections 2-4):
//   1. checks the request shape and size;
//   2. verifies the Cloudflare Turnstile token with Cloudflare (server-side, secret key);
//   3. signs (time | client IP | rating JSON) with RATING_SIGNING_KEY and calls the database
//      function submit_rating() with the PUBLIC key. The database checks the signature, every
//      field, and the per-device + per-network limits (migration 25). A request that skips this
//      function can't produce a valid signature, so it can't skip Turnstile.
//
// Env (Vercel, server-side only, never VITE_*):
//   TURNSTILE_SECRET_KEY   Cloudflare Turnstile secret for the site's widget
//   RATING_SIGNING_KEY     64 hex chars, same value as the database's rating_signing_key
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY   the public URL + key (same as the app)
// Outside Vercel production (npm run dev, previews) a missing TURNSTILE_SECRET_KEY falls back to
// Cloudflare's documented always-pass TEST secret, so local work needs no account.
// No packages: Node's crypto + fetch.

import { createHmac } from 'node:crypto'

type Env = Record<string, string | undefined>

const MAX_BODY_BYTES = 20_000
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
/** Cloudflare's always-pass test secret (developers.cloudflare.com/turnstile/troubleshooting/testing). */
export const TURNSTILE_TEST_SECRET = '1x0000000000000000000000000000000AA'
/** Where the widget may run. Test keys report "example.com". */
const HOSTNAMES = new Set(['meridianswell.vercel.app', 'isitworthsurf.vercel.app', 'localhost'])
const ACTION = 'rate'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

/** The visitor's IP. On Vercel, x-forwarded-for is set by Vercel itself (clients can't forge it). */
export function clientIp(request: Request): string {
  const first = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  const ip = first || (request.headers.get('x-real-ip') ?? '').trim()
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : 'unknown'
}

export function sign(key: Buffer, ts: number, ip: string, payload: string): string {
  return createHmac('sha256', key).update(`${ts}|${ip}|${payload}`, 'utf8').digest('hex')
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<string | null> {
  const form = new URLSearchParams({ secret, response: token })
  if (ip !== 'unknown') form.set('remoteip', ip)
  const res = await fetch(SITEVERIFY, { method: 'POST', body: form, signal: AbortSignal.timeout(8000) })
  if (!res.ok) return `Turnstile check failed (HTTP ${res.status})`
  const out = (await res.json()) as { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] }
  if (!out.success) return `Turnstile said no (${(out['error-codes'] ?? []).join(', ') || 'no reason'})`
  if (secret !== TURNSTILE_TEST_SECRET) {
    if (out.action !== ACTION) return 'Turnstile token is for another form'
    if (!out.hostname || !HOSTNAMES.has(out.hostname)) return 'Turnstile token is for another site'
  }
  return null
}

export async function handleRate(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: 'Use POST' })

  const production = env.VERCEL_ENV === 'production'
  const secret = (env.TURNSTILE_SECRET_KEY ?? '').trim() || (production ? '' : TURNSTILE_TEST_SECRET)
  const keyHex = (env.RATING_SIGNING_KEY ?? '').trim()
  const base = (env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const anon = (env.VITE_SUPABASE_ANON_KEY ?? '').trim()
  if (!secret || !/^[0-9a-f]{64}$/i.test(keyHex) || !base || !anon) {
    return json(503, { error: 'Ratings are switched off on the server (missing configuration).' })
  }

  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return json(413, { error: 'Rating too large' })
  let body: { rating?: unknown; token?: unknown }
  try {
    body = JSON.parse(text) as typeof body
  } catch {
    return json(400, { error: 'Body must be JSON' })
  }
  if (typeof body !== 'object' || body === null || typeof body.token !== 'string' || body.token.length > 4096 ||
      typeof body.rating !== 'object' || body.rating === null || Array.isArray(body.rating)) {
    return json(400, { error: 'Send {"rating": {...}, "token": "..."}' })
  }

  const ip = clientIp(request)
  try {
    const problem = await verifyTurnstile(secret, body.token, ip)
    if (problem) return json(403, { error: `bot_check: ${problem}` })
  } catch (err) {
    console.error('rate API turnstile', err)
    return json(502, { error: 'bot_check: Cloudflare did not answer' })
  }

  const payload = JSON.stringify(body.rating)
  const ts = Math.floor(Date.now() / 1000)
  const sig = sign(Buffer.from(keyHex, 'hex'), ts, ip, payload)
  const headers: Record<string, string> = { apikey: anon, 'Content-Type': 'application/json' }
  if (anon.startsWith('eyJ')) headers.Authorization = `Bearer ${anon}`
  let res: Response
  try {
    res = await fetch(`${/^https?:\/\//.test(base) ? base : `https://${base}`}/rest/v1/rpc/submit_rating`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_rating: payload, p_ip: ip, p_ts: ts, p_sig: sig }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    console.error('rate API database', err)
    return json(502, { error: 'The database did not answer' })
  }
  if (res.ok) return json(200, { ok: true })
  // Pass on the database's own words (rate_limit…, bad_request…): the app explains them.
  const detail = (await res.json().catch(() => ({}))) as { message?: string }
  const message = typeof detail.message === 'string' ? detail.message.slice(0, 300) : `HTTP ${res.status}`
  const status = res.status === 401 || res.status === 403 ? 403 : res.status >= 500 ? 502 : 400
  return json(status, { error: message })
}

// Vercel (Node runtime, web-standard handler).
export function POST(request: Request): Promise<Response> {
  return handleRate(request, process.env)
}
export function GET(request: Request): Promise<Response> {
  return handleRate(request, process.env)
}
