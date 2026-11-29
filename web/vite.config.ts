import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { CACHE_TTL_MS, FETCHED_AT_KEY, forecastUrl } from './src/lib/forecastRequest.ts'
import { DEFAULT_SPOT_ID } from './src/lib/spots.config.ts'
import { SHARE_DESCRIPTION, SHARE_TITLE, SITE_URL } from './src/lib/site.ts'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * Writes dist/sw.js from sw/sw.template.js after a build: fills in every built file to
 * precache and a version hash of their contents, so each deploy gets a fresh cache.
 * (Done by hand instead of a PWA plugin: it's ~30 lines and needs no new dependency.)
 */
function serviceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'surf-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const root = join(process.cwd(), outDir)

      // Put the stylesheet straight into index.html (about 6 KB compressed). As a separate file it
      // blocks the first paint and, on a slow connection, shares bandwidth with the JavaScript.
      const html = join(root, 'index.html')
      const page = readFileSync(html, 'utf8')
      const link = page.match(/<link rel="stylesheet"[^>]*href="\/(assets\/[^"]+\.css)"[^>]*>/)
      if (link) {
        const css = readFileSync(join(root, link[1]), 'utf8')
        const usedElsewhere = readdirSync(join(root, 'assets')).some(
          (f) => f.endsWith('.js') && readFileSync(join(root, 'assets', f), 'utf8').includes(link[1]),
        )
        writeFileSync(html, page.replace(link[0], () => `<style>${css}</style>`))
        if (!usedElsewhere) rmSync(join(root, link[1]))
      }

      const files: string[] = []
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else files.push(relative(root, full).split(sep).join('/'))
        }
      }
      walk(root)
      // og.png is only fetched by link previews (WhatsApp etc.), never by the app itself.
      // Spot hero photos (photos/, ~150-500 KB each) are cached when a spot is opened, not all
      // on the first visit.
      const precache = files.filter((f) => f !== 'sw.js' && f !== 'og.png' && !f.startsWith('photos/')).sort()
      const hash = createHash('sha256')
      for (const f of precache) hash.update(f).update(readFileSync(join(root, f)))
      const sw = readFileSync(new URL('./sw/sw.template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', `${version}-${hash.digest('hex').slice(0, 10)}`)
        .replace('__PRECACHE__', JSON.stringify(precache.map((f) => `/${f}`)))
      writeFileSync(join(root, 'sw.js'), sw)
    },
  }
}

/**
 * Adds a tiny inline script to index.html that, on a spot's page (/spot/<id>, or /rate =
 * the default spot), starts downloading that spot's forecast file at once, in parallel with the
 * app's JavaScript, unless the copy saved on the phone is still fresh. The app picks the
 * response up by URL (forecast.ts takePrefetched). The home screen loads its own small file.
 */
function prefetchForecast(): Plugin {
  const template = forecastUrl('__ID__')
  const script = `(function(){try{
var path=location.pathname.replace(/[/]+$/,''),m=path.match(/^[/]spot[/]([a-z0-9-]+)$/),id=m?m[1]:(path==='/rate'||location.hash==='#rate')?${JSON.stringify(DEFAULT_SPOT_ID)}:null;if(!id)return;
var t=+localStorage.getItem(${JSON.stringify(FETCHED_AT_KEY)}+':'+id);if(t&&Date.now()-t<${CACHE_TTL_MS})return;
var p=window.__surfPrefetch={};
requestAnimationFrame(function(){setTimeout(function(){if(p.__started)return;
var u=${JSON.stringify(template)}.replace('__ID__',encodeURIComponent(id));p[u]=fetch(u).catch(function(){return null});
},0)});
}catch(e){}})()`
  // The requests start one frame after the first paint: just as early in practice (the app's
  // JavaScript takes far longer to arrive), and they don't count against the first paint.
  return {
    name: 'surf-prefetch-forecast',
    transformIndexHtml: () => [{ tag: 'script', children: script, injectTo: 'head-prepend' }],
  }
}

/** Fills %SITE_URL%, %SHARE_TITLE% and %SHARE_DESCRIPTION% in index.html from src/lib/site.ts. */
function shareTags(): Plugin {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  const values: Record<string, string> = { SITE_URL, SHARE_TITLE, SHARE_DESCRIPTION }
  return {
    name: 'surf-share-tags',
    transformIndexHtml: (html) => html.replace(/%(SITE_URL|SHARE_TITLE|SHARE_DESCRIPTION)%/g, (_, k: string) => esc(values[k])),
  }
}

/**
 * `npm run dev` only: runs the Vercel functions api/forecast.ts and api/rate.ts inside Vite, so
 * the forecast and ratings work locally. Server-side values (RATING_SIGNING_KEY, TURNSTILE_*) come from the root .env and stay
 * on this machine; only VITE_* values ever reach the browser.
 */
function devApi(): Plugin {
  return {
    name: 'surf-dev-api',
    apply: 'serve',
    configureServer(server) {
      const env = loadEnv(server.config.mode, resolve(server.config.root, '..'), '')
      // Preview forecast files built on this laptop before they're published:
      // `python -m jobs.collect_forecast --dry-run --save-files explore_out/forecast-files`, then
      // LOCAL_FORECAST_FILES=explore_out/forecast-files (path from the repo root) in .env or the
      // shell. The forecast function's storage reads are then answered from that folder. Dev only.
      const localFiles = (process.env.LOCAL_FORECAST_FILES ?? env.LOCAL_FORECAST_FILES ?? '').trim()
      if (localFiles) {
        const dir = resolve(server.config.root, '..', localFiles)
        const realFetch = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          const m = url.match(/\/storage\/v1\/object\/(?:authenticated\/)?forecast-files\/(.+)$/)
          if (!m) return realFetch(input, init)
          try {
            const body = readFileSync(join(dir, decodeURIComponent(m[1])), 'utf8')
            return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
          } catch {
            return new Response('{"error":"not_found"}', { status: 400 })
          }
        }
        server.config.logger.info(`  forecast files from ${dir} (LOCAL_FORECAST_FILES)`)
      }
      const routes: Record<string, (r: Request, e: Record<string, string | undefined>) => Promise<Response>> = {
        '/api/forecast': async (r, e) =>
          ((await server.ssrLoadModule('/api/forecast.ts')) as typeof import('./api/forecast.ts')).handleForecast(r, e),
        '/api/rate': async (r, e) => ((await server.ssrLoadModule('/api/rate.ts')) as typeof import('./api/rate.ts')).handleRate(r, e),
      }
      for (const [route, handle] of Object.entries(routes)) {
        server.middlewares.use(route, async (req, res) => {
          try {
            const chunks: Buffer[] = []
            for await (const c of req) chunks.push(c as Buffer)
            const headers = new Headers()
            for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
            // Connect strips the mount path from req.url; put it back (the query string stays).
            const request = new Request(`http://localhost${route}${(req.url ?? '').replace(/^\/(?=\?|$)/, '')}`, {
              method: req.method,
              headers,
              body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
            })
            const response = await handle(request, { ...process.env, ...env })
            res.statusCode = response.status
            response.headers.forEach((v, k) => res.setHeader(k, v))
            res.end(Buffer.from(await response.arrayBuffer()))
          } catch (err) {
            res.statusCode = 500
            res.end(String(err))
          }
        })
      }
    },
  }
}

/**
 * Build only, last: the Content-Security-Policy in vercel.json must allow exactly the inline
 * scripts of the built index.html (by hash). Otherwise the build fails: `npm run csp:update`.
 */
function cspCheck(): Plugin {
  return {
    name: 'surf-csp-check',
    apply: 'build',
    async closeBundle() {
      const { checkCsp } = (await import('./scripts/csp.mjs' as string)) as { checkCsp: () => string[] }
      checkCsp()
    },
  }
}

// A production deploy without the Turnstile site key would ship a rating form that can never
// pass the server's check (the fallback is Cloudflare's test key): stop the build instead.
if (process.env.VERCEL_ENV === 'production' && !process.env.VITE_TURNSTILE_SITE_KEY?.trim()) {
  throw new Error('VITE_TURNSTILE_SITE_KEY is not set for Production in Vercel (see docs/SECURITY-SETUP.md)')
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), shareTags(), prefetchForecast(), serviceWorker(), devApi(), cspCheck()],
  // Read .env from the repo root so there is one .env for web/ and jobs/.
  envDir: '..',
  // Sent with each rating so training can tell app versions apart.
  define: {
    __APP_VERSION__: JSON.stringify(version),
    // Visits are counted only in Vercel's production build, whatever its address (vercel.app
    // name, redirect, custom domain). Previews and local builds never count.
    __COUNT_VISITS__: JSON.stringify(process.env.VERCEL_ENV === 'production'),
  },
})
