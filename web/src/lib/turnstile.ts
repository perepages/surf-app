// Cloudflare Turnstile, invisible, for the rating form (docs/SECURITY.md section 4). No npm
// package: Cloudflare's script is loaded only when a rating is sent, and the token is checked by
// our server (/api/rate). Allowed by the Content-Security-Policy in vercel.json
// (script-src + frame-src https://challenges.cloudflare.com).
//
// Site key: VITE_TURNSTILE_SITE_KEY (public). Without it, Cloudflare's always-pass TEST key is
// used, which only works with the test secret, i.e. locally and on previews; a production build
// without the key fails on purpose (vite.config.ts).

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
/** Cloudflare's documented always-pass test site key. */
const TEST_SITE_KEY = '1x00000000000000000000AA'
const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() || TEST_SITE_KEY
const TOKEN_WAIT_MS = 20_000

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string
  execute(id: string): void
  reset(id: string): void
  remove(id: string): void
}
declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let loading: Promise<TurnstileApi> | null = null

function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT
    s.async = true
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('bot check did not start')))
    s.onerror = () => {
      loading = null
      reject(new Error('bot check could not load (offline?)'))
    }
    document.head.appendChild(s)
  })
  return loading
}

/**
 * One fresh Turnstile token for the action "rate". Invisible: a visitor only sees something if
 * Cloudflare needs an interaction (then a small box appears in `host`). Tokens are single use.
 */
export async function getRatingToken(host: HTMLElement): Promise<string> {
  const ts = await load()
  return new Promise<string>((resolve, reject) => {
    let id = ''
    const done = (fn: () => void) => {
      clearTimeout(timer)
      fn()
      try {
        ts.remove(id)
      } catch {
        /* already gone */
      }
    }
    const timer = setTimeout(() => done(() => reject(new Error('bot check took too long to answer'))), TOKEN_WAIT_MS)
    id = ts.render(host, {
      sitekey: SITE_KEY,
      action: 'rate',
      execution: 'execute',
      appearance: 'interaction-only',
      callback: (token: string) => done(() => resolve(token)),
      'error-callback': () => done(() => reject(new Error('bot check failed'))),
      'timeout-callback': () => done(() => reject(new Error('bot check took too long to answer'))),
    })
    ts.execute(id)
  })
}
