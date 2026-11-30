// Opens a one-time /admin sign-in link in your browser WITHOUT sending an email (no email rate
// limit, nothing in your inbox). Laptop only: needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from
// the repo-root .env. The link is never printed (it signs you in; it works once, for 1 hour).
//
//   npm --prefix web run admin-link            -> https://meridianswell.vercel.app/admin
//   npm --prefix web run admin-link -- --local -> http://localhost:5173/admin (npm run dev)
//
// It signs in the account(s) listed in the database's `admins` table, nobody else.

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SITE_URL } from '../src/lib/site.ts'

const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL('../../.env', import.meta.url)), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2')]),
)
const raw = (env.SUPABASE_URL ?? '').replace(/\/+$/, '')
const BASE = /^https?:\/\//.test(raw) ? raw : `https://${raw}`
const KEY = env.SUPABASE_SERVICE_ROLE_KEY ?? ''
if (!raw || !KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing in .env')
const headers = { apikey: KEY, ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}), 'Content-Type': 'application/json' }
const target = process.argv.includes('--local') ? 'http://localhost:5173/admin' : `${SITE_URL}/admin`

async function get(path) {
  const r = await fetch(`${BASE}${path}`, { headers })
  if (!r.ok) throw new Error(`${path.split('?')[0]}: HTTP ${r.status}`)
  return r.json()
}

const admins = await get('/rest/v1/admins?select=user_id')
if (admins.length === 0) throw new Error('No row in public.admins: see docs/SECURITY-SETUP.md step 2')
const user = await get(`/auth/v1/admin/users/${admins[0].user_id}`)
const r = await fetch(`${BASE}/auth/v1/admin/generate_link`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ type: 'magiclink', email: user.email, redirect_to: target }),
})
const out = await r.json().catch(() => ({}))
const link = out.action_link ?? out.properties?.action_link
if (!r.ok || !link) throw new Error(`generate_link: HTTP ${r.status} ${out.msg ?? out.error_description ?? ''}`)

// Open it in the default browser without ever writing it to the terminal.
const [cmd, args] =
  process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', link]]
  : process.platform === 'darwin' ? ['open', [link]]
  : ['xdg-open', [link]]
spawn(cmd, args, { stdio: 'ignore', detached: true }).unref()
console.log(`Opened a one-time sign-in link for the admin account in your browser (goes to ${target}).`)
