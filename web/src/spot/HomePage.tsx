// Home: what opens at the bare address. The coast right now: a photo hero with the best spot at
// this hour, then every spot as one slim row (score now, size at the beach, wind state, the next
// good window, what the AI knows there), best first, favourites (saved on this phone) on top.
// List or map (Leaflet downloads only when opened).

import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react'
import { ErrorBoundary, SectionFailed } from '../components/ErrorBoundary'
import { useFavourites } from '../lib/favourites'
import { dayOfMonth, hh, hhmm, localDate, num } from '../lib/format'
import type { HourConditions } from '../lib/forecast'
import { usePrefs } from '../lib/prefs'
import { linkClick, spotPath } from '../lib/route'
import { spotsNow, type HomeModel, type SpotListState, type SpotNow } from '../lib/spotList'
import { seriesOf } from '../scoring/physics'
import { resolveScore } from '../scoring/resolveScore'
import type { Score, ScoreValue } from '../scoring/types'
import { IconStar } from './Icons'
import { Pop } from '../components/Pop'
import { designFor } from './spotDesign'
import { breakingOf, levelOf, nextGoodWindow, sizeBand, surfaceIdx, windState, type Window } from './surfWords'
import { useLang, windName, type Strings } from './strings'
import { BAR_BG, Pips, REL_TEXT, splitName, TopBar, VERDICT_TEXT, wd } from './ui'

const SpotMap = lazy(() => import('../components/SpotMap'))

/** Times on the home page are in the phone's own time zone (spots may be in several). */
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone

export interface RankedSpot extends SpotNow {
  score: Score | null
  favourite: boolean
  /** The daylight hours left today (or tomorrow's, after the last one), with their scores. */
  day: { label: 'today' | 'tomorrow'; hours: { hour: HourConditions; value: ScoreValue }[] }
  /** What the AI knows at this spot (null = unknown, e.g. an older saved copy). */
  model: HomeModel | null
  /** The first daylight run this week scoring 3+ (null = none in the file). */
  nextGood: Window | null
}

type View = 'list' | 'map'
const VIEW_KEY = 'surf:home-view'
const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'list'
  } catch {
    return 'list'
  }
}

/** Best first: score, then bigger waves, then name. Spots without data last. */
function rank(a: RankedSpot, b: RankedSpot) {
  return (
    (b.score?.value ?? 0) - (a.score?.value ?? 0) ||
    (b.hour?.waveHeight ?? -1) - (a.hour?.waveHeight ?? -1) ||
    a.spot.name.localeCompare(b.spot.name)
  )
}

const shortName = (s: RankedSpot) => designFor(s.spot.id)?.name ?? splitName(s.spot.name).town

export function HomePage({ state, retry, now, online }: { state: SpotListState; retry: () => void; now: number; online: boolean }) {
  const [, t] = useLang()
  const [view, setView] = useState<View>(readView)
  const { ids: favIds, toggle } = useFavourites()
  const { prefs } = usePrefs()
  const choose = (v: View) => {
    setView(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* not remembered */
    }
  }

  useEffect(() => {
    document.title = `MeridianSwell · ${t.home.title}`
  }, [t])

  const ranked = useMemo<RankedSpot[]>(() => {
    if (state.status !== 'ready') return []
    return spotsNow(state.data, now)
      .map((s) => {
        const all = state.data.hours[s.spot.id] ?? []
        const series = seriesOf(all)
        const ai = state.data.ai[s.spot.id] ?? {}
        const cache = new Map<number, Score>()
        const scoreOf = (h: HourConditions) => {
          let sc = cache.get(h.time)
          if (!sc) cache.set(h.time, (sc = resolveScore(h, s.spot, ai[h.time] ?? undefined, series, prefs)))
          return sc
        }
        const today = localDate(now, LOCAL_TZ)
        const tomorrow = localDate(now + 86400, LOCAL_TZ)
        const light = (date: string) => all.filter((h) => h.isDay && h.time + 3600 > now && localDate(h.time, LOCAL_TZ) === date)
        const left = light(today)
        const dayHours = left.length ? left : light(tomorrow)
        const day = {
          label: (left.length ? 'today' : 'tomorrow') as 'today' | 'tomorrow',
          hours: dayHours.map((h) => ({ hour: h, value: scoreOf(h).value })),
        }
        const model = state.data.model?.[s.spot.id] ?? null
        const nextGood = nextGoodWindow(all, (h) => scoreOf(h).value, now)
        return { ...s, favourite: favIds.has(s.spot.id), score: s.hour ? scoreOf(s.hour) : null, day, model, nextGood }
      })
      .sort(rank)
  }, [state, now, favIds, prefs])

  const favourites = ranked.filter((s) => s.favourite)
  const others = ranked.filter((s) => !s.favourite)
  const fetchedS = state.status === 'ready' ? Math.floor(state.data.fetchedAt / 1000) : null

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-4 sm:px-10 sm:pt-6">
      <TopBar current={null} />

      {state.status === 'ready' && (!online || state.stale) && !state.refreshing && fetchedS != null && (
        <p role="status" className="mt-4 border-l-2 border-accent pl-3 text-sm text-stone2">
          {!online ? t.offline(hhmm(fetchedS, LOCAL_TZ)) : t.stale(hhmm(fetchedS, LOCAL_TZ))}
        </p>
      )}

      <main className="mt-5 flex flex-col gap-4 sm:mt-8 sm:gap-5">
        {state.status === 'loading' && <p className="font-display text-5xl font-extrabold text-mist">{t.loading}</p>}
        {state.status === 'error' && (
          <div className="flex flex-col gap-4">
            <p className="font-display text-5xl font-extrabold text-coral">{t.noForecast}</p>
            <p className="max-w-[50ch]">{t.loadFailed(state.message)}</p>
            <button type="button" onClick={retry} className="self-start rounded-[2px] bg-foam px-4 py-2 font-semibold text-abyss hover:bg-glass">
              {t.tryAgain}
            </button>
          </div>
        )}

        {state.status === 'ready' && ranked.length > 0 && <CoastHero t={t} ranked={ranked} now={now} fetchedS={fetchedS!} />}

        {state.status === 'ready' && (
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-[34px] leading-none font-extrabold sm:text-[40px]">{t.home.title}</h2>
              <p className="mt-1.5 text-sm text-mist">
                {t.home.count(ranked.length)}
                {favourites.length === 0 && ` · ${t.home.starHint}`}
              </p>
            </div>
            <div role="tablist" aria-label={t.home.showAs} className="flex rounded-[2px] border border-line p-0.5 text-sm font-medium">
              {(['list', 'map'] as const).map((v) => (
                <button
                  key={v}
                  role="tab"
                  type="button"
                  aria-selected={view === v}
                  onClick={() => choose(v)}
                  className={`h-9 rounded-[2px] px-4 ${view === v ? 'bg-foam text-abyss' : 'text-mist hover:text-foam'}`}
                >
                  {v === 'list' ? t.home.list : t.home.map}
                </button>
              ))}
            </div>
          </div>
        )}

        {state.status === 'ready' && view === 'list' && (
          <>
            {favourites.length > 0 && <SpotGroup t={t} title={t.home.yourSpots} spots={favourites} onStar={toggle} />}
            <SpotGroup t={t} title={favourites.length ? t.home.otherSpots : null} spots={others} onStar={toggle} />
          </>
        )}
        {state.status === 'ready' && view === 'map' && (
          <ErrorBoundary name="Map" fallback={<SectionFailed what="the map" />}>
            <Suspense fallback={<div className="h-[62dvh] rounded-[4px] border border-line bg-card" aria-hidden />}>
              <SpotMap spots={ranked} label={t.home.mapLabel} />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>
    </div>
  )
}

// ---------------------------------------------------------------- hero: the coast right now

function CoastHero({ t, ranked, now, fetchedS }: { t: Strings; ranked: RankedSpot[]; now: number; fetchedS: number }) {
  const best = ranked[0]
  const v = best.score?.value ?? 1
  const h = best.hour
  const dark = h != null && !h.isDay
  const design = designFor(best.spot.id)
  const name = shortName(best)
  const also = ranked.slice(1).filter((s) => s.score?.value === v && v >= 2).map(shortName)
  const period = h ? (h.swellPeriod ?? h.wavePeriod) : null
  const dir = h ? (h.swellDirection ?? h.waveDirection) : null
  const ws = h ? windState(h, best.spot.beachOrientation) : null
  const breaking = breakingOf(best.score)
  const band = sizeBand(breaking)
  const surf = surfaceIdx(best.score?.parts?.shape)
  const lvl = levelOf(breaking)
  const showBest = !dark && v >= 2
  const meta = [`${t.home.coastNow} · ${wd(t, now, LOCAL_TZ)} ${dayOfMonth(now, LOCAL_TZ)} · ${hhmm(now, LOCAL_TZ)}`, `${t.updated} ${hhmm(fetchedS, LOCAL_TZ)}`]

  const photo = design?.photo ?? null

  return (
    // Mockup 1: the photo is framed (inset from both sides) on the green page; the big name,
    // the label and the pips start left of the frame and run over it; "Open" sits on the
    // frame's bottom-right edge.
    <section aria-label={t.home.coastNow} className="relative isolate lg:min-h-[600px]">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-inner sm:aspect-[16/9] lg:absolute lg:top-0 lg:right-[7%] lg:bottom-16 lg:left-[8%] lg:aspect-auto lg:w-auto">
        {photo && (
          <img
            src={photo}
            srcSet={design?.thumb ? `${design.thumb} 640w, ${photo} 1600w` : undefined}
            sizes="(min-width: 1024px) 85vw, 100vw"
            alt=""
            decoding="async"
            className="absolute inset-0 size-full object-cover opacity-70 saturate-[.8]"
          />
        )}
        {/* Green tint + a darker corner where the text sits (white text keeps >= 4.5:1 there). */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(to top right, color-mix(in srgb, var(--sea) 92%, transparent) 0%, color-mix(in srgb, var(--sea) 55%, transparent) 45%, color-mix(in srgb, var(--sea) 25%, transparent) 100%)',
          }}
          aria-hidden
        />
        <p className="absolute top-4 left-4 font-mono text-[11px] tracking-[0.08em] text-stone2 uppercase sm:top-6 sm:left-6">{meta.join(' · ')}</p>
      </div>

      <div className="relative -mt-28 flex flex-col gap-3 sm:-mt-36 lg:mt-0 lg:flex lg:min-h-[600px] lg:justify-end lg:pb-24">
        {showBest ? (
          <>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <p className="font-display text-[22px] font-extrabold tracking-[0.04em] uppercase sm:text-[28px]">{t.home.bestNow}</p>
              <Pips value={v} size={16} />
            </div>
            <h1
              className="font-display leading-[0.86] font-extrabold uppercase"
              // Fits the name on one line: ~0.52 em per capital in this condensed face.
              style={{ fontSize: `clamp(44px, calc((100vw - 48px) / ${(name.length * 0.52).toFixed(2)}), 168px)` }}
            >
              {name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-mono text-base tnum">
                {v} {t.outOf}
              </span>
              <span className={`text-base font-bold ${VERDICT_TEXT[v]}`}>{t.scale[v]}</span>
              {best.score?.source === 'ai' && (
                <span className="rounded-[2px] border border-accent px-2 py-0.5 text-xs font-medium text-accent">{t.aiCorrected}</span>
              )}
            </div>
            {band && (
              <p className="text-lg font-semibold">
                {band.range} m {t.size.atBeach} · {t.size.words[band.idx]}
                {surf != null && <span className="font-normal text-stone2"> · {t.surface[surf]}</span>}
                {lvl && <span className="ml-3 rounded-[2px] border border-foam/40 px-2 py-0.5 align-middle text-xs font-semibold">{t.level[lvl]}</span>}
              </p>
            )}
            {h && (
              <p className="max-w-[60ch] text-[15px] leading-relaxed text-stone2">
                {num(period, 0)} s{dir != null && ` · ${windName(dir)}`}
                {h.windSpeed != null && ` – ${ws ? t.wind5[ws.state] : ''} ${Math.round(h.windSpeed)} km/h`}
                {h.windDirection != null && ` (${windName(h.windDirection)})`}
              </p>
            )}
            {also.length > 0 && also.length <= 2 && <p className="text-[15px] text-stone2">{t.home.alsoGood(also.join(', '))}</p>}
          </>
        ) : (
          <>
            <h1 className="font-display text-[64px] leading-[0.88] font-extrabold uppercase sm:text-[120px]">{dark ? t.home.night : t.home.flat}</h1>
            <p className="max-w-[48ch] text-[15px] text-stone2">{dark ? t.home.nightSub : t.home.flatSub}</p>
          </>
        )}
      </div>

      <a
        href={spotPath(best.spot.id)}
        onClick={linkClick}
        className="relative mt-5 flex h-14 items-center justify-center rounded-[2px] bg-foam px-10 font-display text-2xl font-extrabold tracking-[0.04em] text-abyss uppercase hover:bg-stone2 lg:absolute lg:right-[3%] lg:bottom-8 lg:mt-0 lg:h-16"
      >
        {t.home.open(name)}
      </a>
    </section>
  )
}

// ---------------------------------------------------------------- spot rows (full width)

function SpotGroup({ t, title, spots, onStar }: { t: Strings; title: string | null; spots: RankedSpot[]; onStar: (id: string) => void }) {
  if (!spots.length) return null
  return (
    <section aria-label={title ?? t.allSpots} className="flex flex-col gap-2">
      {title && <h3 className="font-mono text-[11px] tracking-[0.1em] text-mist uppercase">{title}</h3>}
      <ul className="border-t border-line">
        {spots.map((s) => (
          <SpotRow key={s.spot.id} t={t} s={s} onStar={onStar} />
        ))}
      </ul>
    </section>
  )
}

/** One line on the AI for this spot: who was closer lately, what it learned from, or that it isn't trained yet. */
function aiLine(t: Strings, m: HomeModel | null, aiNow: boolean): string {
  if (m?.active && m.compared > 0) return t.home.aiScore(m.aiCloser, m.compared)
  if (m?.active || aiNow) return t.learned(m?.nRatings ?? null, m?.scope === 'general' ? (m?.nSpots ?? null) : null)
  return t.home.aiNotYet
}

/**
 * One slim row per spot: score now, name, size at the beach, wind state, the next good window and
 * the AI line, with the star and "Open". Phones: name row, then the facts, then the AI line;
 * desktop: everything on one line.
 */
const SpotRow = memo(function SpotRow({ t, s, onStar }: { t: Strings; s: RankedSpot; onStar: (id: string) => void }) {
  const name = shortName(s)
  const h = s.hour
  const v = s.score?.value
  const ws = h ? windState(h, s.spot.beachOrientation) : null
  const band = sizeBand(breakingOf(s.score))
  const aiNow = s.score?.source === 'ai'
  const next = s.nextGood
    ? t.week.nextShort(
        localDate(s.nextGood.start.time, LOCAL_TZ) === localDate(Date.now() / 1000, LOCAL_TZ) ? t.today.toLowerCase() : wd(t, s.nextGood.start.time, LOCAL_TZ),
        hh(s.nextGood.start.time, LOCAL_TZ),
        hh(s.nextGood.end.time + 3600, LOCAL_TZ),
        s.nextGood.best,
      )
    : t.week.noneShort

  return (
    <li className="relative border-b border-line transition-colors hover:bg-card/40">
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-3.5 [grid-template-areas:'sq_nm_act'_'sq_facts_facts'_'._ai_ai'] lg:grid-cols-[2.5rem_11rem_minmax(0,1.3fr)_minmax(0,1fr)_auto] lg:gap-x-5 lg:px-3 lg:[grid-template-areas:'sq_nm_facts_ai_act']">
        <span
          className={`grid size-10 place-items-center self-start rounded-[2px] font-display text-2xl leading-none font-extrabold [grid-area:sq] lg:self-center ${v ? BAR_BG[v] : 'bg-inner text-mist'}`}
          aria-label={v ? `${v} / 5, ${t.scale[v]}` : t.home.noData}
        >
          {v ?? '–'}
        </span>
        {/* The whole row opens the spot (stretched link); the star stays its own button. */}
        <a
          href={spotPath(s.spot.id)}
          onClick={linkClick}
          className="min-w-0 truncate font-display text-[26px] leading-none font-extrabold [grid-area:nm] after:absolute after:inset-0 after:content-['']"
        >
          {name}
        </a>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13.5px] [grid-area:facts]">
          {h && (
            <span className="font-mono tnum">
              {band ? `${band.range} m · ${t.size.words[band.idx]}` : `${num(h.waveHeight)} m`}
            </span>
          )}
          {ws && h?.windSpeed != null && (
            <span className={`font-semibold ${REL_TEXT[ws.rel]}`}>
              {t.wind5[ws.state]} {Math.round(h.windSpeed)} km/h
            </span>
          )}
          {h && !h.isDay && <span className="text-mist">{t.home.afterDark}</span>}
          <span className={s.nextGood ? VERDICT_TEXT[s.nextGood.best] : 'text-mist'}>{next}</span>
        </p>
        <p className="flex items-start gap-1.5 text-[12px] text-stone2 [grid-area:ai]">
          <span className="mt-px rounded-[2px] border border-accent/70 px-1 font-mono text-[10px] leading-4 text-accent">AI</span>
          <span>{aiLine(t, s.model, aiNow)}</span>
        </p>
        <span className="relative z-10 flex items-center gap-1 [grid-area:act]">
          <button
            type="button"
            onClick={() => onStar(s.spot.id)}
            aria-pressed={s.favourite}
            aria-label={s.favourite ? t.home.removeFav(name) : t.home.addFav(name)}
            className={`grid size-11 place-items-center rounded-[2px] hover:bg-inner ${s.favourite ? 'text-accent' : 'text-mist'}`}
          >
            <Pop on={s.favourite}>
              <IconStar size={20} filled={s.favourite} />
            </Pop>
          </button>
          <a
            href={spotPath(s.spot.id)}
            onClick={linkClick}
            className="flex min-h-11 items-center text-sm font-semibold whitespace-nowrap underline decoration-accent decoration-2 underline-offset-4 hover:text-accent"
            aria-label={t.home.open(name)}
          >
            {t.home.openShort} →
          </a>
        </span>
      </div>
    </li>
  )
})
