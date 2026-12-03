// Makes the share kit from src/lib/site.ts, using Chrome itself to draw (no image packages):
//   public/og.png                 1200x630  link preview (WhatsApp, Telegram, X, iMessage...)
//   share-kit/poster-a5.pdf       A5 poster with the QR code, ready to print
//   share-kit/poster-a5.png       the same poster as an image (to check it or send it)
//   share-kit/share-square.png    1080x1080 Instagram post / WhatsApp image
//   share-kit/share-story.png     1080x1920 Instagram / WhatsApp story
//   share-kit/qr-rate.svg|.png    the QR code alone (opens RATE_URL)
//
//   npm run share-kit       (CHROME_PATH overrides where Chrome is)
//
// Run it again after changing the address or the wording in src/lib/site.ts.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import QRCode from 'qrcode'
import { RATE_URL, SITE_URL } from '../src/lib/site.ts'

const web = fileURLToPath(new URL('..', import.meta.url))
const out = join(web, 'share-kit')
mkdirSync(out, { recursive: true })

const CHROME =
  process.env.CHROME_PATH ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find((p) => existsSync(p))
if (!CHROME) throw new Error('Chrome not found: set CHROME_PATH')

// App colours (src/index.css, MeridianSwell palette since 0.8.0). `abyss` = the dark panel
// background (slate blue), `ink` = dark text on white paper and on the score chips.
const C = {
  abyss: '#3f5b63', deep: '#36515a', kelp: '#2f4850', water: '#2a434a', foam: '#f2f4f3',
  mist: '#c6d3d6', glass: '#f8c672', sand: '#f8c672', ink: '#263f47',
  s: ['#ff7a66', '#f4c95d', '#3fa79a', '#5fe3c0', '#8b5cf6'],
}
const SHORT = RATE_URL.replace(/^https?:\/\//, '')
const HEADLINE = 'How were the waves today?'
const SUB = 'Rate them and help train a better forecast.'

const font = (file) => pathToFileURL(join(web, 'public', 'fonts', file)).href
const BASE_CSS = `
@font-face { font-family: 'Big Shoulders Display'; src: url('${font('big-shoulders-display-latin.woff2')}') format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Familjen Grotesk'; src: url('${font('familjen-grotesk-latin.woff2')}') format('woff2'); font-weight: 400 700; }
* { box-sizing: border-box; margin: 0; }
html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: 'Familjen Grotesk', system-ui, sans-serif; }
.display { font-family: 'Big Shoulders Display', 'Arial Narrow', Impact, sans-serif; font-weight: 800; text-transform: uppercase; line-height: .9; letter-spacing: .005em; }
`

/** Calm swell lines along the bottom (viewBox 1200 x 420). No sky: the page colour shows through. */
const wave = () => `
<svg viewBox="0 0 1200 420" preserveAspectRatio="xMaxYMax slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M0 250 C150 220 300 220 450 250 C600 280 750 280 900 250 C1050 220 1150 222 1200 232 L1200 420 L0 420 Z" fill="${C.deep}"/>
  <path d="M0 312 C150 286 300 286 450 312 C600 338 750 338 900 312 C1050 286 1150 288 1200 296 L1200 420 L0 420 Z" fill="${C.kelp}"/>
  <path d="M0 370 C150 350 300 350 450 370 C600 390 750 390 900 370 C1050 350 1150 352 1200 358 L1200 420 L0 420 Z" fill="${C.water}"/>
  <path d="M0 250 C150 220 300 220 450 250 C600 280 750 280 900 250 C1050 220 1150 222 1200 232" fill="none" stroke="${C.foam}" stroke-opacity=".5" stroke-width="3"/>
</svg>`

/** The 1-5 score scale the app uses, as the "rate it" hint. */
const chips = (size) => `
<div style="display:flex; gap:${size * 0.18}px">
  ${C.s.map((bg, i) => `<div class="display" style="width:${size}px; height:${size}px; border-radius:${size * 0.22}px; background:${bg};
     color:${i === 4 ? '#ffffff' : '#102a26'}; display:grid; place-items:center; font-size:${size * 0.62}px; line-height:1">${i + 1}</div>`).join('')}
</div>`

async function qrSvg(dark, light) {
  return QRCode.toString(RATE_URL, { type: 'svg', errorCorrectionLevel: 'M', margin: 0, color: { dark, light } })
}

function shot(html, file, width, height) {
  const dir = mkdtempSync(join(tmpdir(), 'surf-share-'))
  const page = join(dir, 'page.html')
  writeFileSync(page, html)
  const r = spawnSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--user-data-dir=${join(dir, 'profile')}`, '--virtual-time-budget=3000',
    `--window-size=${width},${height}`, `--screenshot=${file}`, pathToFileURL(page).href,
  ], { stdio: 'pipe' })
  rmSync(dir, { recursive: true, force: true })
  if (!existsSync(file)) throw new Error(`Chrome made no ${file}: ${r.stderr}`)
}

function pdf(html, file) {
  const dir = mkdtempSync(join(tmpdir(), 'surf-share-'))
  const page = join(dir, 'page.html')
  writeFileSync(page, html)
  rmSync(file, { force: true })
  const r = spawnSync(CHROME, [
    '--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'profile')}`,
    '--virtual-time-budget=3000', `--print-to-pdf=${file}`, pathToFileURL(page).href,
  ], { stdio: 'pipe' })
  rmSync(dir, { recursive: true, force: true })
  if (!existsSync(file)) throw new Error(`Chrome made no ${file}: ${r.stderr}`)
}

const doc = (css, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`

// ---------- Link preview 1200x630 (no QR: it's shown small, and the link is the tap target) ----------
function ogHtml() {
  return doc(`
    body { width:1200px; height:630px; overflow:hidden; background:${C.abyss}; color:${C.foam}; position:relative; }
    .sea { position:absolute; left:0; right:0; bottom:0; height:250px; }
    .sea svg { width:100%; height:100%; display:block; }
    .text { position:absolute; left:72px; top:56px; right:72px; }
    .brand { font-size:26px; letter-spacing:.14em; color:${C.glass}; margin-bottom:20px; }
    h1 { font-size:104px; max-width:720px; }
    p { margin-top:22px; font-size:34px; color:${C.mist}; max-width:640px; line-height:1.2; }
    .chips { position:absolute; right:72px; top:72px; }
  `, `
    <div class="text">
      <div class="display brand">MeridianSwell</div>
      <h1 class="display">${HEADLINE}</h1>
      <p>${SUB}</p>
    </div>
    <div class="chips">${chips(44)}</div>
    <div class="sea">${wave()}</div>`)
}

// ---------- Square 1080x1080 and story 1080x1920 ----------
function socialHtml(width, height, qr) {
  const story = height > width
  return doc(`
    body { width:${width}px; height:${height}px; overflow:hidden; background:${C.abyss}; color:${C.foam}; position:relative;
           display:flex; flex-direction:column; padding:${story ? '150px 84px 0' : '84px 84px 0'}; }
    body > * { flex:none; }
    .brand { font-size:${story ? 40 : 32}px; letter-spacing:.14em; color:${C.glass}; }
    h1 { font-size:${story ? 190 : 140}px; margin-top:${story ? 56 : 36}px; }
    p { margin-top:${story ? 44 : 30}px; font-size:${story ? 54 : 42}px; color:${C.mist}; line-height:1.2; max-width:${story ? 880 : 860}px; }
    .chips { margin-top:${story ? 60 : 40}px; }
    .cta { margin-top:${story ? 90 : 0}px; display:flex; align-items:center; gap:36px; ${story ? '' : 'position:absolute; right:84px; bottom:300px;'} }
    .qr { flex:none; background:#fff; padding:${story ? 26 : 18}px; border-radius:24px; width:${story ? 300 : 210}px; height:${story ? 300 : 210}px; }
    .qr svg { width:100%; height:100%; display:block; }
    .url { font-size:${story ? 46 : 34}px; font-weight:700; color:${C.foam}; }
    .url small { display:block; font-size:.62em; font-weight:400; color:${C.mist}; margin-bottom:8px; }
    .sea { position:absolute; left:0; right:0; bottom:0; height:${story ? 520 : 300}px; }
    .sea svg { width:100%; height:100%; display:block; }
  `, `
    <div class="display brand">MeridianSwell</div>
    <h1 class="display">${HEADLINE}</h1>
    <p>${SUB}</p>
    <div class="chips">${chips(story ? 92 : 72)}</div>
    ${story ? `<div class="cta"><div class="qr">${qr}</div><div class="url"><small>Rate in 3 taps</small>${SHORT}</div></div>` : `<div class="url" style="margin-top:44px"><small>Rate in 3 taps</small>${SHORT}</div>`}
    <div class="sea">${wave()}</div>`)
}

// ---------- A5 poster (148 x 210 mm). White paper; dark ink only in the wave panel. ----------
function posterHtml(qr) {
  return doc(`
    @page { size: 148mm 210mm; margin: 0; }
    html, body { width:148mm; height:210mm; }
    body { background:#fff; color:${C.ink}; padding:9mm; display:flex; flex-direction:column; overflow:hidden; }
    .panel { border-radius:5mm; overflow:hidden; background:${C.abyss}; color:${C.foam}; position:relative; height:90mm; flex:none; }
    .panel .sea { position:absolute; left:0; right:0; bottom:0; height:30mm; }
    .panel .sea svg { width:100%; height:100%; display:block; }
    .panel .text { position:absolute; left:7mm; right:7mm; top:7mm; }
    .brand { font-size:4.2mm; letter-spacing:.14em; color:${C.glass}; }
    h1 { font-size:17.5mm; margin-top:3mm; }
    .sub { margin-top:9mm; font-size:6.2mm; font-weight:700; line-height:1.15; color:${C.ink}; }
    .row { margin-top:9mm; display:flex; gap:7mm; align-items:center; }
    .qr { width:60mm; height:60mm; flex:none; }
    .qr svg { width:100%; height:100%; display:block; }
    .steps { font-size:4.1mm; line-height:1.35; }
    .steps b { display:block; font-size:5mm; margin-bottom:2mm; }
    .steps ol { padding-left:5mm; }
    .steps .url { margin-top:3mm; font-weight:700; font-size:3.9mm; word-break:break-all; }
    .chips { margin-top:3mm; }
    footer { margin-top:auto; display:flex; justify-content:space-between; font-size:2.8mm; color:#3d5560; }
  `, `
    <div class="panel">
      <div class="text">
        <div class="display brand">MeridianSwell · Platja de Vilanova</div>
        <h1 class="display">${HEADLINE}</h1>
      </div>
      <div class="sea">${wave()}</div>
    </div>
    <p class="sub">${SUB}</p>
    <div class="row">
      <div class="qr">${qr}</div>
      <div class="steps">
        <b>Scan with your phone camera</b>
        <ol><li>Pick when you surfed</li><li>Give it 1 to 5</li><li>Send</li></ol>
        <div class="chips">${chips(28)}</div>
        <div class="url">${SHORT}</div>
      </div>
    </div>
    <footer><span>Every rating teaches the forecast what "good" means here.</span><span>Weather data by Open-Meteo.com</span></footer>`)
}


// ---------- A6 flyer (105 x 148 mm) to hand out at the beach, 4 per A4 sheet. ----------
// Goal: take a look at the app (QR = home page), then rate after a session. One per language.
const FLYER = {
  ca: {
    head: 'Val la pena entrar a l’aigua?',
    sub: 'Una nota de l’1 al 5 per a cada hora a Vilanova, Sitges, Castelldefels, la Barceloneta i el Bogatell.',
    points: ['Onades a la platja, vent, pluja i marea d’un cop d’ull', 'Aprèn dels surfistes: valora la teva sessió en 3 tocs', 'Gratis. Sense anuncis, sense compte.'],
    scan: 'Escaneja-ho amb la càmera',
  },
  es: {
    head: '¿Vale la pena entrar al agua?',
    sub: 'Una nota del 1 al 5 para cada hora en Vilanova, Sitges, Castelldefels, la Barceloneta y el Bogatell.',
    points: ['Olas en la playa, viento, lluvia y marea de un vistazo', 'Aprende de los surfistas: valora tu sesión en 3 toques', 'Gratis. Sin anuncios, sin cuenta.'],
    scan: 'Escanéalo con la cámara',
  },
  en: {
    head: 'Is it worth paddling out?',
    sub: 'A 1 to 5 score for every hour at Vilanova, Sitges, Castelldefels, Barceloneta and Bogatell.',
    points: ['Waves at the beach, wind, rain and tide at a glance', 'Learns from surfers: rate your session in 3 taps', 'Free. No ads, no account.'],
    scan: 'Scan with your phone camera',
  },
}
const SITE_SHORT = SITE_URL.replace(/^https?:\/\//, '')

const FLYER_CSS = `
  .fl { width:105mm; height:148mm; padding:6mm; background:#fff; color:${C.ink}; display:flex; flex-direction:column; overflow:hidden; position:relative; }
  .fl .panel { border-radius:3.5mm; overflow:hidden; background:${C.abyss}; color:${C.foam}; position:relative; height:60mm; flex:none; }
  .fl .panel .sea { position:absolute; left:0; right:0; bottom:0; height:17mm; }
  .fl .panel .sea svg { width:100%; height:100%; display:block; }
  .fl .panel .text { position:absolute; left:5mm; right:5mm; top:5mm; }
  .fl .brand { font-size:3.3mm; letter-spacing:.16em; color:${C.glass}; }
  .fl h1 { font-size:11.2mm; margin-top:2.5mm; line-height:1.1; }
  .fl .chips { position:absolute; left:5mm; bottom:19.5mm; }
  .fl .sub { margin-top:4.5mm; font-size:3.7mm; font-weight:700; line-height:1.25; }
  .fl ul { margin-top:3mm; padding:0; list-style:none; font-size:3.25mm; line-height:1.3; display:flex; flex-direction:column; gap:1.4mm; }
  .fl li { display:flex; gap:2mm; }
  .fl li::before { content:''; flex:none; width:1.6mm; height:1.6mm; margin-top:1.2mm; border-radius:50%; background:${C.s[2]}; }
  .fl .row { margin-top:auto; display:flex; gap:4.5mm; align-items:center; }
  .fl .qr { width:31mm; height:31mm; flex:none; }
  .fl .qr svg { width:100%; height:100%; display:block; }
  .fl .scan { font-size:3.3mm; font-weight:700; line-height:1.25; }
  .fl .url { margin-top:1.8mm; font-size:3.4mm; font-weight:700; word-break:break-all; }
  .fl .credit { margin-top:3mm; font-size:2.2mm; color:#3d5560; }
`

function flyerBody(lang, qr) {
  const t = FLYER[lang]
  return `
  <div class="fl">
    <div class="panel">
      <div class="text">
        <div class="display brand">MeridianSwell</div>
        <h1 class="display">${t.head}</h1>
      </div>
      <div class="chips">${chips(17)}</div>
      <div class="sea">${wave()}</div>
    </div>
    <p class="sub">${t.sub}</p>
    <ul>${t.points.map((x) => `<li><span>${x}</span></li>`).join('')}</ul>
    <div class="row">
      <div class="qr">${qr}</div>
      <div>
        <div class="scan">${t.scan}</div>
        <div class="url">${SITE_SHORT}</div>
      </div>
    </div>
    <div class="credit">Weather data by Open-Meteo.com</div>
  </div>`
}

const flyerHtml = (lang, qr) =>
  doc(`@page { size: 105mm 148mm; margin: 0; } html, body { width:105mm; height:148mm; } ${FLYER_CSS}`, flyerBody(lang, qr)).replace('lang="en"', `lang="${lang}"`)

/** Four flyers on one A4 page (2 x 2 = 210 x 296 mm), thin grey cut lines between them. */
const flyerSheetHtml = (lang, qr) =>
  doc(`
    @page { size: 210mm 297mm; margin: 0; }
    html, body { width:210mm; height:297mm; }
    .sheet { display:grid; grid-template-columns:105mm 105mm; grid-template-rows:148mm 148mm; position:relative; }
    .cut-v { position:absolute; left:105mm; top:0; bottom:0; border-left:0.2mm dashed #b8c4c8; }
    .cut-h { position:absolute; top:148mm; left:0; right:0; border-top:0.2mm dashed #b8c4c8; }
    ${FLYER_CSS}`,
  `<div class="sheet">${[0, 1, 2, 3].map(() => flyerBody(lang, qr)).join('')}<div class="cut-v"></div><div class="cut-h"></div></div>`,
  ).replace('lang="en"', `lang="${lang}"`)

const qrDark = await qrSvg(C.ink, '#ffffff')
writeFileSync(join(out, 'qr-rate.svg'), qrDark)
await QRCode.toFile(join(out, 'qr-rate.png'), RATE_URL, { errorCorrectionLevel: 'M', margin: 4, width: 1200, color: { dark: C.ink, light: '#ffffff' } })

shot(ogHtml(), join(web, 'public', 'og.png'), 1200, 630)
shot(socialHtml(1080, 1080, qrDark), join(out, 'share-square.png'), 1080, 1080)
shot(socialHtml(1080, 1920, qrDark), join(out, 'share-story.png'), 1080, 1920)
const poster = posterHtml(qrDark)
pdf(poster, join(out, 'poster-a5.pdf'))
// 148 x 210 mm at 96 px/in = 559 x 794 px; the PNG copy is drawn at 3x (about 200 dpi).
shot(poster.replace('<style>', '<style>html{zoom:3}'), join(out, 'poster-a5.png'), 1677, 2382)

// Flyers: QR to the home page (look first; the rating form is one tap from every spot).
const qrSite = await QRCode.toString(SITE_URL, { type: 'svg', errorCorrectionLevel: 'M', margin: 0, color: { dark: C.ink, light: '#ffffff' } })
const flyers = join(out, 'flyers')
mkdirSync(flyers, { recursive: true })
for (const lang of Object.keys(FLYER)) {
  pdf(flyerHtml(lang, qrSite), join(flyers, `flyer-a6-${lang}.pdf`))
  pdf(flyerSheetHtml(lang, qrSite), join(flyers, `flyers-4-per-a4-${lang}.pdf`))
  // 105 x 148 mm at 96 px/in = 397 x 559 px; drawn at 3x for checking / sending.
  shot(flyerHtml(lang, qrSite).replace('<style>', '<style>html{zoom:3}'), join(flyers, `flyer-a6-${lang}.png`), 1191, 1677)
}

console.log(`Share kit for ${RATE_URL}:\n  public/og.png\n  share-kit/poster-a5.pdf, poster-a5.png, share-square.png, share-story.png, qr-rate.svg, qr-rate.png
  share-kit/flyers/ (A6 flyer + 4-per-A4 sheet, CA/ES/EN; QR = ${SITE_URL})`)
