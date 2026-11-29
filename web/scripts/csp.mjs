// Content-Security-Policy upkeep (docs/SECURITY.md section 6).
//
// vercel.json's CSP allows inline <script>s only by their SHA-256 hash. index.html has two (the
// theme switch and the forecast prefetch from vite.config.ts); if either changes, its hash must
// change too, or the browser blocks it. The build calls checkCsp() and FAILS when vercel.json
// doesn't match dist/index.html, so a stale CSP can never be deployed.
//
//   npm run build          -> fails with "CSP out of date" if a script changed
//   npm run csp:update     -> writes the right hashes into vercel.json (after a build)
//
// No packages: Node's crypto + fs.

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const WEB = fileURLToPath(new URL('..', import.meta.url))
const VERCEL_JSON = `${WEB}vercel.json`
const DIST_HTML = `${WEB}dist/index.html`

/** 'sha256-…' for every inline <script> (no src) in the built page, in order. */
export function inlineScriptHashes(html) {
  const out = []
  // Browsers hash the text AFTER the HTML parser turns CRLF / CR into LF (HTML spec, input
  // stream preprocessing), so a Windows checkout must hash the same way as Linux.
  html = html.replace(/\r\n?/g, '\n')
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    out.push(`'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`)
  }
  return out
}

function cspEntry(config) {
  for (const block of config.headers ?? []) {
    for (const h of block.headers ?? []) {
      if (h.key.toLowerCase() === 'content-security-policy') return h
    }
  }
  throw new Error('vercel.json has no Content-Security-Policy header')
}

function scriptSrcHashes(csp) {
  const directive = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src '))
  return (directive ?? '').split(/\s+/).filter((t) => t.startsWith("'sha256-"))
}

/** Throws when the deployed CSP would block one of the page's inline scripts. */
export function checkCsp() {
  const want = inlineScriptHashes(readFileSync(DIST_HTML, 'utf8'))
  const have = scriptSrcHashes(cspEntry(JSON.parse(readFileSync(VERCEL_JSON, 'utf8'))).value)
  const missing = want.filter((h) => !have.includes(h))
  const extra = have.filter((h) => !want.includes(h))
  if (missing.length || extra.length) {
    throw new Error(
      `CSP out of date: vercel.json script-src must list exactly the inline scripts' hashes.\n` +
        `  missing: ${missing.join(' ') || '-'}\n  unused: ${extra.join(' ') || '-'}\n` +
        '  Fix: npm run csp:update (then commit vercel.json).',
    )
  }
  return want
}

function update() {
  const want = inlineScriptHashes(readFileSync(DIST_HTML, 'utf8'))
  const text = readFileSync(VERCEL_JSON, 'utf8')
  const config = JSON.parse(text)
  const entry = cspEntry(config)
  entry.value = entry.value
    .split(';')
    .map((d) => {
      const t = d.trim()
      if (!t.startsWith('script-src ')) return t
      const kept = t.split(/\s+/).filter((x) => !x.startsWith("'sha256-"))
      return [kept[0], kept[1], ...want, ...kept.slice(2)].join(' ')
    })
    .join('; ')
  writeFileSync(VERCEL_JSON, `${JSON.stringify(config, null, 2)}\n`)
  console.log(`vercel.json script-src now allows ${want.length} inline script(s):\n  ${want.join('\n  ')}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--update')) update()
  else console.log(`CSP matches: ${checkCsp().join(' ')}`)
}
