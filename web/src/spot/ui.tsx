// Pieces shared by the home page and the spot page: top bar (logo, spots, language, your surf),
// score pips and colours, the duotone photo, wind colours, small helpers.

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ErrorBoundary, SectionFailed } from '../components/ErrorBoundary'
import { prefsSummary, usePrefs } from '../lib/prefs'
import { linkClick, spotPath } from '../lib/route'
import { promptInstall, useInstallMode } from '../lib/install'
import { IconBack, IconCross, IconInstall, IconSliders } from './Icons'
import { Logo } from './Logo'
import { SPOT_DESIGN } from './spotDesign'
import { LANGS, useLang, type Lang, type Strings } from './strings'

const PrefsSheet = lazy(() => import('../components/PrefsSheet').then((m) => ({ default: m.PrefsSheet })))
const InstallSheet = lazy(() => import('../components/InstallSheet').then((m) => ({ default: m.InstallSheet })))

/** Name without the "(beach)" part, and the beach on its own. */
export const splitName = (name: string) => ({
  town: name.replace(/\s*\(.*\)\s*$/, ''),
  beach: name.match(/\((.*)\)/)?.[1] ?? null,
})

/** Short weekday in the page language ("Fri" / "dv." / "vie"). */
export const wd = (t: Strings, unix: number, tz: string) => new Intl.DateTimeFormat(t.locale, { weekday: 'short', timeZone: tz }).format(unix * 1000)
export const kmhToKn = (k: number) => Math.round(k / 1.852)

// ---------------------------------------------------------------- colours

/** Verdict colour: 1 coral (skip), 2 sand (maybe), 3-4 green (go), 5 purple (epic). */
export const VERDICT_TEXT: Record<number, string> = { 1: 'text-coral-text', 2: 'text-sand', 3: 'text-glass', 4: 'text-glass', 5: 'text-epic-soft' }
export const SCORE_FILL: Record<number, string> = { 1: 'border-s1 bg-s1', 2: 'border-s2 bg-s2', 3: 'border-s3 bg-s3', 4: 'border-s4 bg-s4', 5: 'border-s5 bg-s5' }
/** Score blocks (hour bars, chips): background + readable text. */
export const BAR_BG: Record<number, string> = { 1: 'bg-s1 text-ink', 2: 'bg-s2 text-ink', 3: 'bg-s3 text-ink', 4: 'bg-s4 text-ink', 5: 'bg-s5 text-white' }
/** How the wind hits the beach: green offshore (helps), sand cross, coral onshore (spoils). */
export const REL_TEXT: Record<string, string> = { offshore: 'text-glass', cross: 'text-sand', onshore: 'text-coral-text' }
export const REL_TAG: Record<string, string> = { offshore: 'bg-glass/15 text-glass', cross: 'bg-sand/15 text-sand', onshore: 'bg-coral/20 text-coral-text' }
export const REL_STROKE: Record<string, string> = { offshore: 'var(--pos)', cross: 'var(--accent)', onshore: 'var(--neg)' }

export function Pips({ value, size = 10 }: { value: number; size?: number }) {
  return (
    <span className="flex gap-1.5" aria-hidden>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`rounded-full border ${i <= value ? SCORE_FILL[value] : 'border-mist/60'}`}
          style={{ width: size, height: size }}
        />
      ))}
    </span>
  )
}

// ---------------------------------------------------------------- photo

/**
 * The spot photo behind the hero text. 'light' (spot pages): the photo in colour, with an
 * off-white wash over the top two thirds where the text sits (dark-green text keeps >= 4.5:1)
 * fading out so the waves show below. 'duo': grey photo at low opacity over the page colour.
 * Phones get the small copy, desktops the large one.
 */
export function HeroPhoto({ src, thumb, slug, t, tone = 'duo' }: { src: string | null; thumb?: string | null; slug: string; t: Strings; tone?: 'duo' | 'light' }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  if (!src || failed) {
    // TODO: add web/public/photos/<slug>.jpg (and set `photo` in spot/spotDesign.ts).
    return (
      <div className="absolute inset-0 bg-inner" aria-hidden>
        <span className="absolute right-4 bottom-3 font-mono text-[11px] text-mist/80">{t.photoTodo(slug)}</span>
      </div>
    )
  }
  const img = (cls: string) => (
    <img
      src={src}
      srcSet={thumb ? `${thumb} 640w, ${src} 1600w` : undefined}
      sizes="(min-width: 1024px) 66vw, 100vw"
      alt=""
      decoding="async"
      onError={() => setFailed(true)}
      className={`absolute inset-0 size-full object-cover ${cls}`}
    />
  )
  if (tone === 'light') {
    return (
      <div className="absolute inset-0 bg-sea" aria-hidden>
        {img('object-[50%_70%]')}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(to bottom, color-mix(in srgb, var(--sea) 94%, transparent) 0%, color-mix(in srgb, var(--sea) 90%, transparent) 55%, color-mix(in srgb, var(--sea) 55%, transparent) 75%, transparent 92%)',
          }}
        />
      </div>
    )
  }
  return (
    <div className="absolute inset-0 bg-sea" aria-hidden>
      {img('opacity-[0.26] mix-blend-luminosity grayscale')}
      <div className="absolute inset-0 bg-sea/40 lg:bg-sea/15" />
    </div>
  )
}

// ---------------------------------------------------------------- top bar

type Page = 'home' | 'how' | 'about' | null

/**
 * Desktop: Home · About · CA ES EN on the left, the wordmark in the centre, the spots + "Your
 * surf" on the right. Phone: wordmark + language + settings, then one scrolling row of links.
 */
export function TopBar({ current, page = null }: { current: string | null; page?: Page }) {
  const [lang, t, setLang] = useLang()
  const { prefs } = usePrefs()
  const prefsSet = !!prefsSummary(prefs)
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // Phone: the spots (+ Home, About, language) live in a menu behind one button.
  const [menu, setMenu] = useState(false)
  const menuBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    const onDown = (e: PointerEvent) => !menuBox.current?.contains(e.target as Node) && setMenu(false)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [menu])
  const currentName = SPOT_DESIGN.find((s) => s.slug === current)?.name
  const onPrefs = () => {
    setLoaded(true)
    setOpen(true)
  }
  const link = (on: boolean) =>
    `-mb-px flex min-h-11 items-center border-b-2 whitespace-nowrap ${on ? 'border-accent text-foam' : 'border-transparent text-mist hover:text-foam'}`
  // Desktop: fixed-width slots, so switching language changes the words, never where things sit.
  // Phone / tablet: natural widths (short "Guide" label on phones), so the row fits next to the Spots button.
  const pageLinks = (phone: boolean) => (
    <>
      <li className={phone ? 'mr-4 shrink-0' : 'w-[4.5rem] shrink-0'}>
        <a href="/" onClick={linkClick} aria-current={page === 'home' ? 'page' : undefined} className={link(page === 'home')}>
          {t.nav.home}
        </a>
      </li>
      <li className={phone ? 'mr-4 shrink-0' : 'w-[7.5rem] shrink-0'}>
        <a href="#how" aria-current={page === 'how' ? 'page' : undefined} className={link(page === 'how')}>
          {phone ? (
            <>
              <span className="sm:hidden">{t.nav.howShort}</span>
              <span className="hidden sm:inline">{t.nav.how}</span>
            </>
          ) : (
            t.nav.how
          )}
        </a>
      </li>
      <li className={phone ? 'shrink-0' : 'w-[6rem] shrink-0'}>
        <a href="#about" aria-current={page === 'about' ? 'page' : undefined} className={link(page === 'about')}>
          {t.nav.about}
        </a>
      </li>
    </>
  )
  const spotLinks = SPOT_DESIGN.map((s) => (
    <li key={s.slug}>
      <a href={spotPath(s.slug)} onClick={linkClick} aria-current={s.slug === current ? 'page' : undefined} className={link(s.slug === current)}>
        {s.name}
      </a>
    </li>
  ))
  const settingsIcon = (
    <button
      type="button"
      onClick={onPrefs}
      aria-haspopup="dialog"
      aria-label={t.yourSurf}
      title={t.yourSurf}
      className={`grid size-11 shrink-0 place-items-center rounded-[2px] hover:bg-inner ${prefsSet ? 'text-accent' : 'text-stone2'}`}
    >
      <IconSliders />
    </button>
  )

  return (
    <header className="text-sm font-medium">
      {/* Phone / tablet: logo + language + Your surf on top; Home, About and the Spots button
          (a menu with just the spots) below. */}
      <div ref={menuBox} className="relative flex flex-col gap-2 xl:hidden">
        <div className="flex items-center justify-between gap-3">
          <a href="/" onClick={linkClick} className="flex min-w-0 shrink items-center gap-2 text-foam" aria-label={t.allSpots}>
            {current && <IconBack size={16} className="shrink-0 text-mist" />}
            <Logo />
          </a>
          <div className="flex items-center gap-1">
            <LangToggle lang={lang} setLang={setLang} />
            {settingsIcon}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-b border-line">
          <nav aria-label={t.nav.menu}>
            <ul className="flex">{pageLinks(true)}</ul>
          </nav>
          <button
            type="button"
            aria-expanded={menu}
            aria-controls="phone-menu"
            onClick={() => setMenu((m) => !m)}
            className={`mb-1 flex h-10 shrink-0 items-center gap-1.5 rounded-[2px] border px-3 text-sm font-semibold ${menu ? 'border-foam text-foam' : 'border-line text-foam'}`}
          >
            {currentName ?? t.spots}
            <IconBack size={14} className={`transition-transform ${menu ? 'rotate-90' : '-rotate-90'}`} />
          </button>
        </div>
        {menu && (
          <nav
            id="phone-menu"
            aria-label={t.spots}
            className="absolute top-full right-0 z-40 mt-1 w-64 max-w-full rounded-[4px] border border-line bg-card p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
          >
            <ul>
              {SPOT_DESIGN.map((s) => {
                const on = s.slug === current
                return (
                  <li key={s.slug}>
                    <a
                      href={spotPath(s.slug)}
                      onClick={(e) => {
                        setMenu(false)
                        linkClick(e)
                      }}
                      aria-current={on ? 'page' : undefined}
                      className={`flex min-h-12 items-center justify-between gap-3 rounded-[2px] px-3 text-base hover:bg-inner ${on ? 'font-semibold text-foam' : 'text-stone2'}`}
                    >
                      <span className="flex items-center gap-2">
                        {on && <span className="size-1.5 rounded-full bg-accent" aria-hidden />}
                        {s.name}
                      </span>
                      <span className="text-xs text-mist">{s.municipality}</span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}
        <InstallStrip />
      </div>

      {/* Desktop (from 1280 px: below that the five spot names + page links don't fit one row) */}
      <div className="hidden grid-cols-[1fr_auto_1fr] items-center gap-8 xl:grid">
        <div className="flex items-center gap-4">
          <nav aria-label={t.nav.menu}>
            <ul className="flex">{pageLinks(false)}</ul>
          </nav>
          <LangToggle lang={lang} setLang={setLang} />
          <button
            type="button"
            onClick={onPrefs}
            aria-haspopup="dialog"
            className={`flex h-11 w-[9.5rem] shrink-0 items-center gap-2 px-2 text-left hover:text-foam ${prefsSet ? 'text-accent' : 'text-mist'}`}
          >
            <IconSliders size={16} className="shrink-0" />
            <span className="truncate">{t.yourSurf}</span>
          </button>
          <InstallButton variant="bar" />
        </div>
        <a href="/" onClick={linkClick} className="text-foam" aria-label={t.allSpots}>
          <Logo />
        </a>
        <nav aria-label={t.spots} className="flex justify-end">
          <ul className="flex gap-5">{spotLinks}</ul>
        </nav>
      </div>

      {loaded && (
        <ErrorBoundary name="Your surf" fallback={<SectionFailed what="your settings" />}>
          <Suspense fallback={null}>
            <PrefsSheet open={open} onClose={() => setOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )}
    </header>
  )
}

/** CA ES EN as plain words; the chosen one underlined. */
function LangToggle({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const [, t] = useLang()
  return (
    <div className="flex items-center gap-0.5 text-xs font-semibold" role="group" aria-label={t.language}>
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={lang === l}
          onClick={() => setLang(l)}
          className={`ux-hit-lang h-10 w-9 shrink-0 uppercase underline-offset-[6px] ${lang === l ? 'text-foam underline decoration-accent decoration-2' : 'text-mist hover:text-foam'}`}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

/**
 * "Install app": opens the browser's own install dialog where there is one (Chrome, Edge,
 * Samsung), else a sheet with the steps (iPhone: Share > Add to Home Screen; other Android
 * browsers: the menu). Renders nothing when the app is installed or can't be installed here.
 * 'bar' = icon only (desktop top bar, which is full at 1280 px); 'link' = the phone strip's text;
 * 'solid' = a full button for pages.
 */
export function InstallButton({ variant }: { variant: 'bar' | 'solid' | 'link' }) {
  const [, t] = useLang()
  const mode = useInstallMode()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  if (!mode && !open) return null
  const onClick = () => {
    if (mode === 'prompt') return void promptInstall()
    setLoaded(true)
    setOpen(true)
  }
  const cls =
    variant === 'bar'
      ? 'grid size-11 shrink-0 place-items-center rounded-[2px] text-mist hover:bg-inner hover:text-foam'
      : variant === 'link'
        ? 'flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left font-semibold text-foam'
        : 'inline-flex min-h-11 items-center gap-2 rounded-[2px] bg-foam px-5 font-semibold text-[var(--on-solid)]'
  return (
    <>
      {mode && (
        <button type="button" onClick={onClick} aria-haspopup={mode === 'prompt' ? undefined : 'dialog'} aria-label={t.install.button} title={t.install.button} className={cls}>
          <IconInstall size={variant === 'bar' ? 16 : 18} className="shrink-0" />
          {variant === 'link' ? (
            <span className="min-w-0">
              {t.install.strip} <span className="whitespace-nowrap text-accent underline underline-offset-4">{t.install.button}</span>
            </span>
          ) : variant === 'solid' ? (
            t.install.button
          ) : null}
        </button>
      )}
      {loaded && (
        <ErrorBoundary name="Install" fallback={<SectionFailed what="the install steps" />}>
          <Suspense fallback={null}>
            <InstallSheet open={open} ios={mode === 'ios'} onClose={() => setOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  )
}

const STRIP_HIDDEN = 'surf:install-strip-hidden'

/** Phones / tablets: a slim "Put it on your phone · Install app" line under the top bar, with ✕. */
function InstallStrip() {
  const [, t] = useLang()
  const mode = useInstallMode()
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(STRIP_HIDDEN) === '1'
    } catch {
      return false
    }
  })
  if (!mode || hidden) return null
  const hide = () => {
    setHidden(true)
    try {
      localStorage.setItem(STRIP_HIDDEN, '1')
    } catch {
      // private mode: hidden until the page reloads
    }
  }
  return (
    <div className="flex items-center gap-2 border-b border-line text-sm">
      <InstallButton variant="link" />
      <button type="button" onClick={hide} aria-label={t.install.hide} title={t.install.hide} className="grid size-11 shrink-0 place-items-center text-mist hover:text-foam">
        <IconCross size={16} />
      </button>
    </div>
  )
}
