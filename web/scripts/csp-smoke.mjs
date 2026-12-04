// CSP smoke test: opens the built app in headless Chrome/Edge with the SAME headers as Vercel
// (scripts/serve-dist.mjs applies vercel.json) and fails if the Content-Security-Policy blocks
// anything: pages, the map (OpenStreetMap tiles + Leaflet), the rating form and Cloudflare
// Turnstile, /admin, the privacy page.
//
//   npm run build && npm run serve:dist -- 4177      (another terminal)
//   CHROME_PATH=".../chrome.exe" URL=http://localhost:4177 npm run csp:smoke
//
// The rating send is safe: without RATING_SIGNING_KEY the local /api/rate refuses before any
// database call (it still makes the browser load Turnstile, which is what is being tested).
// No packages: Chrome DevTools Protocol over the WebSocket built into Node.

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = (process.env.URL ?? 'http://localhost:4177').replace(/\/+$/, '')
const CHROME = process.env.CHROME_PATH
if (!CHROME) throw new Error('Set CHROME_PATH to your Chrome or Edge executable')
const PORT = 9334
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const RECORD = `
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(
    e.effectiveDirective + ' blocked ' + (e.blockedURI || 'inline') + ' (' + (e.sourceFile || '') + ':' + e.lineNumber + ')'));`

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'csp-smoke-'))
  // On GitHub's Linux runners Chrome's sandbox can't start (user namespaces are restricted), so
  // CI runs without it. Only our own local build is opened, so that's fine for this test.
  const linuxCi = process.platform === 'linux' && !!process.env.CI
  const args = ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check',
    ...(linuxCi ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : []), 'about:blank']
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  let chromeErr = ''
  proc.stderr.on('data', (d) => (chromeErr = (chromeErr + d).slice(-4000)))
  let exited = null
  proc.on('exit', (code) => (exited = code))
  proc.on('error', (e) => {
    chromeErr += e.message
    exited = -1
  })
  let ws
  // Up to 30 s: a cold runner can be slow to start a browser.
  for (let i = 0; i < 150 && !ws && exited === null; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      ws = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
    } catch { /* starting */ }
    if (!ws) await sleep(200)
  }
  if (!ws) {
    console.error(`Chrome: ${CHROME}${exited !== null ? ` (exited with code ${exited})` : ''}\n${chromeErr || '(no output)'}`)
    proc.kill()
    throw new Error('browser did not start')
  }
  const sock = new WebSocket(ws)
  await new Promise((r) => (sock.onopen = r))
  let id = 0
  const pending = new Map()
  const consoleErrors = []
  sock.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      consoleErrors.push(msg.params.entry.text)
    }
  }
  const send = (method, params = {}) => new Promise((r) => {
    const i = ++id
    pending.set(i, r)
    sock.send(JSON.stringify({ id: i, method, params }))
  })
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value

  await send('Page.enable')
  await send('Log.enable')
  await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD })

  const steps = [
    { name: 'home (list)', url: '/', setup: "localStorage.setItem('surf:home-view','list')" },
    { name: 'home (map, OSM tiles)', url: '/', setup: "localStorage.setItem('surf:home-view','map')", wait: 5000,
      check: "document.querySelectorAll('.leaflet-tile-loaded').length + ' tiles loaded'" },
    { name: 'spot page', url: '/spot/vilanova' },
    { name: 'rating form + Turnstile', url: '/rate', wait: 3000, act: `(async () => {
        const b = [...document.querySelectorAll('[role=radiogroup] [aria-checked]')].find((x) => /^3 /.test(x.getAttribute('aria-label') || ''));
        if (!b) return 'no score button';
        b.click(); await new Promise((r) => setTimeout(r, 300));
        const send = [...document.querySelectorAll('button')].find((x) => !x.disabled && /send|envia|enviar/i.test(x.textContent));
        if (!send) return 'no send button';
        send.click(); await new Promise((r) => setTimeout(r, 6000));
        return 'turnstile loaded: ' + !!window.turnstile + '; form says: ' + ((document.querySelector('[role=alert]') || {}).textContent || '-').slice(0, 90);
      })()` },
    { name: 'admin', url: '/admin' },
    { name: 'privacy', url: '/#privacy' },
  ]
  let failed = false
  for (const s of steps) {
    consoleErrors.length = 0
    if (s.setup) {
      await send('Page.navigate', { url: `${BASE}/robots.txt` })
      await sleep(500)
      await evaluate(s.setup)
    }
    await send('Page.navigate', { url: BASE + s.url })
    await sleep(s.wait ?? 2500)
    const extra = s.act ? await evaluate(s.act) : s.check ? await evaluate(s.check) : ''
    const violations = (await evaluate('window.__csp')) ?? []
    const cspConsole = consoleErrors.filter((t) => /Content Security Policy/i.test(t))
    const bad = violations.length + cspConsole.length > 0
    failed ||= bad
    console.log(`${bad ? 'FAIL' : 'OK  '} ${s.name}${extra ? ` — ${extra}` : ''}`)
    for (const v of [...violations, ...cspConsole]) console.log(`       ${v}`)
  }
  sock.close()
  proc.kill()
  await sleep(500)
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch { /* browser still closing */ }
  if (failed) {
    console.error('\nCSP blocked something: fix vercel.json (or the code) before deploying.')
    process.exit(1)
  }
  console.log('\nNo CSP violations.')
}

await main()
