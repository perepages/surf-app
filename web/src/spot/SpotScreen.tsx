// The spot page, in three tiers: 1) the photo hero with the day's verdict; 2) hour by hour: one
// summary of the picked hour (size, open sea, wind + rose, tide) over a grid of every hour, with
// "why this score" folded under it; 3) rate, then "This week" (days that open) | "Spot info"
// (swells, the day, the beach), and forecast vs surfers.
// Scores come from resolveScore (same as everywhere). Strings: ./strings.ts (en / ca / es).
// Per-spot presentation settings (photo, beach facing, swell window): ./spotDesign.ts.

import { Pop } from '../components/Pop'
import { m } from 'framer-motion'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ErrorBoundary, SectionFailed } from '../components/ErrorBoundary'
import { useFavourites } from '../lib/favourites'
import { dayOfMonth, hh, hhmm, localDate, num, tideCm } from '../lib/format'
import { wavePower } from '../lib/conditions'
import { PowerMeter, TideMini, tideRangeCm } from '../components/Glyphs'
import { buildChartRows } from '../lib/chartData'
import { CHART_DAYS } from '../lib/reports'
import { compass } from '../lib/geo'
import { windRelation } from '../lib/geo'
import { linkClick, spotPath } from '../lib/route'
import { currentHour, readSavedSpotList } from '../lib/spotList'
import type { ModelInfo } from '../lib/modelInfo'
import type { ForecastDay, HourConditions } from '../lib/forecast'
import { usePrefs } from '../lib/prefs'
import { readLocalAlerts, syncAlerts } from '../lib/push'
import type { ReportsState } from '../lib/reports'
import { fmt, seriesOf, windowFactor } from '../scoring/physics'
import { messLine, warningText, wetsuitIn } from './physText'
import { resolveScore } from '../scoring/resolveScore'
import type { Score, ScoreValue } from '../scoring/types'
import type { useSpotForecast } from '../useSpotForecast'
import { IconArrow, IconBack, IconBell, IconCheck, IconCross, IconDash, IconStar, IconWarn } from './Icons'
import { designFor, type SpotDesign } from './spotDesign'
import { useLang, windName, type Lang, type Strings } from './strings'
import { breakingOf, levelOf, nextGoodWindow, sizeBand, surfaceIdx, trainsOf, windState } from './surfWords'
import { BAR_BG, HeroPhoto, kmhToKn, Pips, REL_STROKE, REL_TAG, REL_TEXT, splitName, TopBar, VERDICT_TEXT, wd } from './ui'
import { daySky, SHOW_RAIN_FROM, skyOf, type Sky } from '../lib/weather'
import { WeatherIcon } from './WeatherIcon'

const RateSheet = lazy(() => import('../components/RateSheet').then((m) => ({ default: m.RateSheet })))
const AlertSheet = lazy(() => import('../components/AlertSheet').then((m) => ({ default: m.AlertSheet })))
const ForecastVsSurfers = lazy(() => import('../components/ForecastVsSurfers'))

type ReadyState = Extract<ReturnType<typeof useSpotForecast>['state'], { status: 'ready' }>
type Scores = Map<number, Score>

interface Props extends ReadyState {
  now: number
  online: boolean
  reports: ReportsState
  model: ModelInfo | null
  onRatingSent: () => void
  /** Open the rating form at once (the /rate short link). */
  openRatingAtStart?: boolean
}

/** Daylight hours of a day (all hours if the day has no daylight data). */
const daylight = (day: ForecastDay) => {
  const light = day.hours.filter((h) => h.isDay)
  return light.length ? light : day.hours
}

/**
 * Another spot that scores higher at this hour, from the home list saved on this phone (no extra
 * download; only when that copy is under 3 h old and it's daylight here). Null otherwise.
 */
function betterNearby(spotId: string, thisValue: number, now: number, prefs: Parameters<typeof resolveScore>[4]) {
  const saved = readSavedSpotList()
  if (!saved || Date.now() - (saved.checkedAt ?? saved.fetchedAt) > 3 * 3600 * 1000) return null
  let best: { slug: string; name: string; v: number; word: number } | null = null
  for (const sp of saved.spots) {
    if (sp.id === spotId) continue
    const hours = saved.hours[sp.id]
    const h = currentHour(hours, now)
    if (!h || !h.isDay || now >= h.time + 3600) continue
    const v = resolveScore(h, sp, saved.ai?.[sp.id]?.[h.time], seriesOf(hours), prefs).value
    if (v > thisValue && (!best || v > best.v)) best = { slug: sp.id, name: designFor(sp.id)?.name ?? sp.name, v, word: v }
  }
  return best
}

const scoreOf = (scores: Scores, h: HourConditions): ScoreValue => scores.get(h.time)?.value ?? 1
const hourNum = (h: HourConditions, tz: string) => Number(hh(h.time, tz))
/** Supabase starts the collect job every 3 h at :07 UTC (migration 22); the new file reaches
 *  phones up to ~25 min later (job ~5 min + CDN cache 15 min). GitHub's own hourly schedule
 *  sometimes updates sooner. */
const PUBLISH_EVERY_S = 3 * 3600
const PUBLISH_AFTER_S = 32 * 60
/** Next guaranteed publish after both now and the current file's time. */
function nextPublish(now: number, fetchedS: number): number {
  const after = Math.max(now, fetchedS)
  const at = Math.floor(after / PUBLISH_EVERY_S) * PUBLISH_EVERY_S + PUBLISH_AFTER_S
  return at > after ? at : at + PUBLISH_EVERY_S
}

/** Highest score among `hours`, and the first run of hours that has it. */
function bestRun(hours: HourConditions[], scores: Scores) {
  if (!hours.length) return null
  const best = Math.max(...hours.map((h) => scoreOf(scores, h))) as ScoreValue
  const i0 = hours.findIndex((h) => scoreOf(scores, h) === best)
  let i1 = i0
  while (i1 + 1 < hours.length && scoreOf(scores, hours[i1 + 1]) === best) i1++
  return { best, start: hours[i0], end: hours[i1], all: i0 === 0 && i1 === hours.length - 1 }
}

export function SpotScreen(props: Props) {
  const { spot, forecast, stale, refreshing, ai, now, online, reports, model, onRatingSent, openRatingAtStart } = props
  const [lang, t] = useLang()
  const tz = forecast.timezone
  const design = designFor(spot.id)
  const facing = design?.facing ?? spot.beachOrientation
  const swellWindow =
    design?.swellWindow ??
    (spot.swellWindowMin != null && spot.swellWindowMax != null ? { from: spot.swellWindowMin, to: spot.swellWindowMax } : null)
  const { prefs } = usePrefs()

  // Same scores as the current page.
  const scores = useMemo(() => {
    const series = seriesOf(forecast.days.flatMap((d) => d.hours))
    const m = new Map<number, Score>()
    for (const d of forecast.days) for (const h of d.hours) m.set(h.time, resolveScore(h, spot, ai.get(h.time), series, prefs))
    return m
  }, [forecast, spot, ai, prefs])

  const today = localDate(now, tz)
  const days = useMemo(() => {
    const first = forecast.days.findIndex((d) => d.date >= today)
    return first <= 0 ? forecast.days : forecast.days.slice(first)
  }, [forecast, today])
  const allHours = useMemo(() => days.flatMap((d) => d.hours), [days])
  const nowIdx = Math.max(0, allHours.findIndex((h) => now < h.time + 3600))
  const nowHour = allHours[nowIdx]
  const todayIdx = Math.max(0, days.findIndex((d) => d.hours.some((h) => h.time === nowHour?.time)))

  // Day verdict: the best daylight hour still to come today, else tomorrow.
  const verdict = useMemo(() => {
    const todayDay = days[todayIdx]
    const left = todayDay ? daylight(todayDay).filter((h) => h.isDay && h.time + 3600 > now) : []
    const dayIdx = left.length ? todayIdx : todayIdx + 1
    const day = days[dayIdx]
    const run = bestRun(left.length ? left : day ? daylight(day).filter((h) => h.isDay) : [], scores)
    let nextGood: HourConditions | null = null
    if (run && run.best <= 2) {
      for (const d of days.slice(dayIdx + 1)) {
        const r = bestRun(daylight(d).filter((h) => h.isDay), scores)
        if (r && r.best >= 3) {
          nextGood = r.start
          break
        }
      }
    }
    return { dayIdx, run, nextGood }
  }, [days, todayIdx, now, scores])

  // Selected hour (bars are tappable). Default: the verdict's best hour.
  const [picked, setPicked] = useState<number | null>(null)
  const focusTime = picked ?? verdict.run?.start.time ?? nowHour?.time
  const focus = allHours.find((h) => h.time === focusTime) ?? nowHour
  const focusDayIdx = Math.max(0, days.findIndex((d) => d.hours.some((h) => h.time === focus?.time)))
  const focusScore = focus ? scores.get(focus.time) : undefined

  // Rating sheet (unchanged behaviour), alert sheet, settings sheet.
  const [rating, setRating] = useState(!!openRatingAtStart)
  const [ratingLoaded, setRatingLoaded] = useState(!!openRatingAtStart)
  const [picked15, setPicked15] = useState<ScoreValue | null>(null)
  const openRating = useCallback(() => {
    setRatingLoaded(true)
    setRating(true)
  }, [])
  const [alertMin, setAlertMin] = useState<number | null>(() => readLocalAlerts()[spot.id] ?? null)
  useEffect(() => {
    let live = true
    void syncAlerts().then((a) => live && setAlertMin(a[spot.id] ?? null))
    return () => {
      live = false
    }
  }, [spot.id])
  const [alertOpen, setAlertOpen] = useState(false)
  const [alertLoaded, setAlertLoaded] = useState(false)
  const { ids: favIds, toggle } = useFavourites()
  const favourite = favIds.has(spot.id)
  const { town } = splitName(spot.name)

  const name = design?.name ?? town
  useEffect(() => {
    document.title = `${name} · MeridianSwell`
  }, [name])

  const fetchedS = Math.floor(forecast.fetchedAt / 1000)
  // "Forecast vs surfers" / "Who called it?" (the last section of the current page).
  const chartRows = useMemo(
    () => buildChartRows(forecast, spot, ai, reports.status === 'ready' ? reports.daily : [], today, CHART_DAYS),
    [forecast, spot, ai, reports, today],
  )
  const nextDaysList = days.slice(todayIdx + 1)
  const nowValue = nowHour ? (scores.get(nowHour.time)?.value ?? 1) : 1
  const better = useMemo(
    () => (nowHour?.isDay ? betterNearby(spot.id, nowValue, now, prefs) : null),
    [spot.id, nowValue, now, prefs, nowHour],
  )

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-4 sm:px-10 sm:pt-6">
      <TopBar current={spot.id} />

      {(!online || (stale && !refreshing)) && (
        <p role="status" className="mt-4 border-l-2 border-accent pl-3 text-sm text-stone2">
          {!online ? t.offline(hhmm(fetchedS, tz)) : t.stale(hhmm(fetchedS, tz))}
        </p>
      )}

      <main className="mt-5 grid grid-cols-1 gap-4 sm:mt-8 lg:grid-cols-12 lg:gap-5">
        {/* Hero: the one dominant element. */}
        <Hero
          className="lg:col-span-12"
          t={t}
          design={design}
          slug={spot.id}
          name={name}
          tz={tz}
          now={now}
          fetchedS={fetchedS}
          dayLabel={verdict.dayIdx === todayIdx ? t.today : t.tomorrow}
          run={verdict.run}
          nextGood={verdict.nextGood}
          score={verdict.run ? scores.get(verdict.run.start.time) : undefined}
          facing={facing}
          learned={model?.active ? t.learned(model.nRatings, model.scope === 'general' ? model.nSpots : null) : null}
          alertMin={alertMin}
          favourite={favourite}
          onRate={openRating}
          onAlert={() => {
            setAlertLoaded(true)
            setAlertOpen(true)
          }}
          onSave={() => toggle(spot.id)}
          better={better}
          dark={nowHour && !nowHour.isDay ? (forecast.days.map((d) => d.sunrise).find((s): s is number => s != null && s > now) ?? null) : null}
        />

        {days.length > 0 && (
          <HourByHour
            className="lg:col-span-12"
            t={t}
            lang={lang}
            days={days.slice(todayIdx, todayIdx + 8)}
            dayIdx={Math.max(0, focusDayIdx - todayIdx)}
            scores={scores}
            tz={tz}
            facing={facing}
            selected={focus?.time ?? null}
            nowTime={nowHour?.time ?? null}
            onPick={setPicked}
            summary={
              focus ? (
                <HourSummary
                  t={t}
                  hour={focus}
                  next={allHours[allHours.indexOf(focus) + 1]}
                  day={days[focusDayIdx]}
                  score={focusScore}
                  tz={tz}
                  nowTime={nowHour?.time ?? null}
                  facing={facing}
                  window={swellWindow}
                />
              ) : null
            }
            why={
              focus && focusScore ? (
                <Why t={t} hour={focus} score={focusScore} facing={facing} win={swellWindow} model={model} />
              ) : null
            }
            whyLabel={focus && focusScore ? t.whyAt(focusScore.value, hhmm(focus.time, tz)) : null}
          />
        )}

        <RateBlock
          className="lg:col-span-12"
          t={t}
          picked={picked15}
          setPicked={setPicked15}
          onOpen={openRating}
          nowScore={nowHour ? scores.get(nowHour.time) : undefined}
          nowLabel={nowHour ? hhmm(nowHour.time, tz) : ''}
          reports={reports}
        />

        <MoreTabs
          className="lg:col-span-12"
          t={t}
          week={
            nextDaysList.length > 0 ? (
              <Week
                t={t}
                todayDay={days[todayIdx]}
                days={nextDaysList}
                allHours={allHours}
                scores={scores}
                tz={tz}
                now={now}
                nowHour={nowHour}
                facing={facing}
                onPick={(time) => {
                  setPicked(time)
                  document.getElementById('hours')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
              />
            ) : null
          }
          info={
            focus ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Swells className="lg:col-span-2" t={t} hour={focus} tz={tz} facing={facing} win={swellWindow} />
                <DayCard t={t} hour={focus} day={days[focusDayIdx]} tz={tz} wetsuit={wetsuitIn(t, focusScore?.physics?.wetsuit ?? null)} />
                <BeachCard t={t} hour={focus} facing={facing} window={swellWindow} />
              </div>
            ) : null
          }
        />
        {chartRows.length > 1 && (
          <NearScreen className="lg:col-span-12 [&>section]:mx-0 [&>section]:rounded-[4px]">
            <ErrorBoundary name="Who called it" fallback={<SectionFailed what="who called it" />}>
              <Suspense fallback={<div className="h-[34rem]" aria-hidden />}>
                <ForecastVsSurfers rows={chartRows} model={model} />
              </Suspense>
            </ErrorBoundary>
          </NearScreen>
        )}
      </main>

      {ratingLoaded && (
        <ErrorBoundary name="Rating form" fallback={<SectionFailed what="the rating form" />}>
          <Suspense fallback={null}>
            <RateSheet
              open={rating}
              onClose={() => setRating(false)}
              spot={spot}
              forecast={forecast}
              scores={scores}
              now={now}
              onSent={onRatingSent}
              initialOverall={picked15}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {alertLoaded && (
        <ErrorBoundary name="Alert" fallback={<SectionFailed what="the alert settings" />}>
          <Suspense fallback={null}>
            <AlertSheet open={alertOpen} onClose={() => setAlertOpen(false)} spotId={spot.id} town={name} current={alertMin} onChanged={setAlertMin} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  )
}

/** Renders children once the slot is within ~300 px of the screen (the chart is a big download). */
function NearScreen({ className, children }: { className: string; children: React.ReactNode }) {
  const [near, setNear] = useState(false)
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setNear(true)
          io.disconnect()
        }
      },
      { rootMargin: '300px 0px' },
    )
    io.observe(el)
  }, [])
  return (
    <div ref={near ? undefined : ref} className={className}>
      {near ? children : <div className="h-[34rem]" aria-hidden />}
    </div>
  )
}

// ---------------------------------------------------------------- hero

function Hero(p: {
  className: string
  t: Strings
  design: SpotDesign | undefined
  slug: string
  name: string
  tz: string
  now: number
  fetchedS: number
  dayLabel: string
  run: ReturnType<typeof bestRun>
  nextGood: HourConditions | null
  score: Score | undefined
  facing: number
  learned: string | null
  alertMin: number | null
  favourite: boolean
  onRate: () => void
  onAlert: () => void
  onSave: () => void
  dark: number | null
  better: { slug: string; name: string; v: number } | null
}) {
  const { t, run, tz } = p
  const best = run?.best ?? 1
  // Same thresholds as the app's GO / MAYBE / SKIP: 3+ is a GO, 5 is EPIC.
  const headline = best === 5 ? t.epic : best >= 3 ? t.worth : best === 2 ? t.maybe : t.notToday
  const second =
    best >= 2 && run
      ? t.goAt(hhmm(run.start.time, tz))
      : p.nextGood
        ? t.nextGood(wd(t, p.nextGood.time, tz), hhmm(p.nextGood.time, tz))
        : t.noneSoon
  const h = run?.start
  const period = h ? (h.swellPeriod ?? h.wavePeriod) : null
  const dir = h ? (h.swellDirection ?? h.waveDirection) : null
  const ws = h ? windState(h, p.facing) : null
  const breaking = breakingOf(p.score)
  const band = sizeBand(breaking)
  const lvl = best >= 2 ? levelOf(breaking) : null
  const meta = [
    `${p.dayLabel} · ${wd(t, p.now, tz)} ${dayOfMonth(p.now, tz)}`,
    `${t.updated} ${hhmm(p.fetchedS, tz)}`,
    `${t.nextUpdate} ${hhmm(nextPublish(p.now, p.fetchedS), tz)}`,
  ]
  // Phones: the photo only carries the name, the verdict and the score; the rest sits in a plain
  // block under it. Wider screens: everything over the photo as before.
  const metaLine = <p className="font-mono text-[11px] tracking-[0.08em] text-stone2 uppercase">{meta.join(' · ')}</p>
  const details = (
    <>
      {band && (
        <p className="text-lg font-semibold sm:text-xl">
          {band.range} m {t.size.atBeach} · {t.size.words[band.idx]}
        </p>
      )}
      {h && (
        <p className="max-w-[60ch] font-mono text-sm leading-relaxed text-stone2">
          {t.size.openSea(num(h.waveHeight))} · {num(period, 0)} s{dir != null && ` · ${compass(dir)}`}
          {h.windSpeed != null && ` — ${ws ? t.wind5[ws.state] : ''} ${Math.round(h.windSpeed)} km/h`}
          {h.windDirection != null && ` (${windName(h.windDirection)})`}
        </p>
      )}
      {(lvl || p.better) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {lvl && <span className="rounded-[2px] border border-foam/40 px-2 py-0.5 text-xs font-semibold">{t.level[lvl]}</span>}
          {p.better && (
            <a href={spotPath(p.better.slug)} onClick={linkClick} className="ux-hit relative z-10 text-sm font-semibold underline decoration-accent decoration-2 underline-offset-4 hover:text-accent">
              {t.better(p.better.name, p.better.v, t.scale[p.better.v])} →
            </a>
          )}
        </div>
      )}
      {p.score?.source === 'ai' && <p className="max-w-[56ch] text-[15px]">{p.score.reason}</p>}
      {p.score?.source === 'ai' && p.learned && <p className="text-sm text-stone2">{p.learned}</p>}
      {p.dark != null && <p className="text-sm text-stone2">{t.darkNow(hhmm(p.dark, tz))}</p>}

      <div className="flex flex-wrap items-center gap-2 sm:mt-auto sm:pt-6">
        <button
          type="button"
          onClick={p.onRate}
          className="flex h-12 items-center rounded-[2px] bg-foam px-6 font-display text-xl font-extrabold tracking-[0.04em] text-abyss uppercase hover:bg-stone2"
        >
          {t.rateOpen}
        </button>
        <button
          type="button"
          onClick={p.onAlert}
          aria-haspopup="dialog"
          className={`flex h-12 items-center gap-2 rounded-[2px] border bg-sea/70 px-4 text-[15px] font-semibold hover:border-foam ${p.alertMin != null ? 'border-accent text-accent' : 'border-foam/40 text-foam'}`}
        >
          <IconBell size={17} />
          {p.alertMin != null ? t.alertOn(p.alertMin) : t.alertMe}
        </button>
        <button
          type="button"
          onClick={p.onSave}
          aria-pressed={p.favourite}
          className={`flex h-12 items-center gap-2 rounded-[2px] bg-sea/70 px-4 text-[15px] font-semibold hover:text-foam ${p.favourite ? 'text-accent' : 'text-stone2'}`}
        >
          <Pop on={p.favourite}>
            <IconStar size={17} filled={p.favourite} />
          </Pop>
          {p.favourite ? t.saved : t.save}
        </button>
      </div>
    </>
  )
  return (
    <section aria-label={p.name} className={`flex flex-col overflow-hidden rounded-[2px] ${p.className}`}>
      <div className="relative isolate flex min-h-[360px] flex-1 flex-col gap-4 p-5 sm:min-h-[520px] sm:gap-5 sm:p-10">
        <HeroPhoto src={p.design?.photo ?? null} thumb={p.design?.thumb} slug={p.slug} t={t} tone="light" />
        <div className="relative flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div>
            <h2 className="font-display text-[38px] leading-none font-extrabold sm:text-[44px]">{p.name}</h2>
            <p className="mt-1 text-sm text-stone2">{p.design ? `${p.design.beach} · ${p.design.municipality}` : ''}</p>
          </div>
          <div className="hidden sm:block">{metaLine}</div>
        </div>

        <div className="relative flex flex-1 flex-col gap-4">
          <h1 className="font-display text-[64px] leading-[0.88] font-extrabold uppercase sm:text-[136px]">
            {headline}
            <span className={`mt-2 block text-[32px] leading-[1] normal-case sm:text-[60px] ${VERDICT_TEXT[best]}`}>{second}</span>
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Pips value={best} size={12} />
            <span className="font-mono text-lg tnum" aria-label={`${best} of 5`}>
              {best} {t.outOf}
            </span>
            <span className={`text-lg font-bold ${VERDICT_TEXT[best]}`}>{t.scale[best]}</span>
            {p.score?.source === 'ai' && (
              <span className="rounded-[2px] border border-accent px-2 py-0.5 text-xs font-medium text-accent">{t.aiCorrected}</span>
            )}
            {p.score?.source === 'ai' && p.score.simple && <span className="text-sm text-stone2">{t.rulesSaid(p.score.simple.value)}</span>}
          </div>
          <div className="hidden sm:contents">{details}</div>
        </div>
      </div>
      <div className="flex flex-col gap-4 border-x border-b border-line bg-card p-5 sm:hidden">
        {metaLine}
        {details}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- readings (waves, period, wind + rose, power, tide)

/**
 * The picked hour at a glance, at the top of "Hour by hour": time + sky, size at the beach (drawn
 * next to a person), open sea, wind with the rose, tide with its small curve. Updates when an
 * hour is tapped. Phones: two columns, wind and tide full width.
 */
function HourSummary(p: {
  t: Strings
  hour: HourConditions
  next: HourConditions | undefined
  day: ForecastDay | undefined
  score: Score | undefined
  tz: string
  nowTime: number | null
  facing: number
  window: { from: number; to: number } | null
}) {
  const { t, hour, tz, facing } = p
  const band = sizeBand(breakingOf(p.score))
  const period = hour.swellPeriod ?? hour.wavePeriod
  const dir = hour.swellDirection ?? hour.waveDirection
  const ws = windState(hour, facing)
  const rel = ws?.rel ?? null
  const trend = p.next?.tide != null && hour.tide != null ? (p.next.tide > hour.tide ? t.rising : t.falling) : null
  const range = p.day ? tideRangeCm(p.day.hours) : null
  const sky = skyOf(hour)
  const chance = hour.precipProb != null && hour.precipProb >= SHOW_RAIN_FROM ? hour.precipProb : null
  const isToday = p.nowTime != null && localDate(p.nowTime, tz) === localDate(hour.time, tz)
  const label = 'font-mono text-[10.5px] tracking-[0.08em] text-mist uppercase'
  const big = 'font-mono text-[22px] leading-tight font-medium tnum'
  const unit = 'ml-1 text-[13px] text-mist'
  const small = 'text-[12.5px] text-stone2'

  // Phones/tablets: a 2-column grid. Row 1 = time | open sea; then one row each for waves, wind
  // and tide, numbers in the left column and the drawing filling the right one.
  // Desktop (lg): one row of 5 columns, small drawings beside the numbers (as before).
  const row = 'col-span-2 grid grid-cols-2 items-center gap-x-4 lg:col-span-1 lg:flex'
  const pic = 'flex min-w-0 justify-center'

  return (
    <div
      aria-live="polite"
      className="mt-5 grid grid-cols-2 gap-x-4 gap-y-6 border-b border-line pb-5 lg:grid-cols-[0.7fr_1.25fr_0.95fr_1.75fr_1.45fr] lg:items-start lg:gap-x-6 lg:gap-y-5"
    >
      <div>
        <p className={label}>{isToday ? t.today : `${wd(t, hour.time, tz)} ${dayOfMonth(hour.time, tz)}`}</p>
        <p className="font-mono text-[28px] leading-tight font-medium tnum">{hhmm(hour.time, tz)}</p>
        {sky && (
          <p className={`mt-0.5 flex items-center gap-1.5 ${small}`}>
            <WeatherIcon sky={sky} night={!hour.isDay} size={16} />
            {t.sky[sky]}
            {chance != null && <span className="font-mono">{chance}%</span>}
          </p>
        )}
      </div>

      <div className={`${row} max-lg:order-1 lg:items-end lg:gap-3`}>
        <div className="min-w-0">
          <p className={label}>
            {t.waves} · {t.size.atBeach}
          </p>
          <p className={`${big} whitespace-nowrap`}>
            {band ? band.range : num(hour.waveHeight)}
            <span className={unit}>m</span>
          </p>
          {band && <p className={small}>{t.size.words[band.idx]}</p>}
        </div>
        <div className={`${pic} text-foam lg:h-11 lg:w-24 lg:shrink`}>
          <span className="block aspect-[140/64] w-full lg:aspect-auto lg:h-full">
            <BeachWave meters={breakingOf(p.score)} label={band ? `${band.range} m` : ''} />
          </span>
        </div>
      </div>

      {hour.waveHeight != null && (
        <div>
          <p className={label}>{t.openSea}</p>
          <p className={big}>
            {num(hour.waveHeight)}
            <span className={unit}>m</span>
            {period != null && (
              <>
                <span className="ml-3">{num(period, 0)}</span>
                <span className={unit}>s</span>
              </>
            )}
          </p>
          {dir != null && <p className={small}>{t.from(compass(dir), windName(dir))}</p>}
        </div>
      )}

      {hour.windSpeed != null && (
        <div className={`${row} max-lg:order-2 lg:items-center lg:gap-3`}>
          <div className="flex min-w-0 flex-col gap-1">
            <p className={label}>{t.wind}</p>
            <p className={big}>
              {Math.round(hour.windSpeed)}
              <span className={unit}>km/h</span>
              <span className="ml-2 text-[13px] text-mist">{kmhToKn(hour.windSpeed)} kn</span>
            </p>
            {hour.windDirection != null && (
              <p className={`flex items-center gap-1 text-[13px] ${rel ? REL_TEXT[rel] : 'text-mist'}`}>
                <IconArrow size={14} rotate={(hour.windDirection + 180) % 360} />
                {windName(hour.windDirection)} · {compass(hour.windDirection)}
              </p>
            )}
            {ws && <span className={`self-start rounded-[2px] px-2 py-0.5 text-xs font-bold ${REL_TAG[ws.rel]}`}>{t.wind5[ws.state]}</span>}
            {hour.windGusts != null && <p className="font-mono text-[12px] text-mist">{t.gust(Math.round(hour.windGusts))}</p>}
          </div>
          <div className={pic}>
            <MiniRose t={t} facing={facing} window={p.window} swell={dir} wind={hour.windDirection} rel={rel} className="aspect-square w-full max-w-[150px] shrink-0 lg:size-[112px] lg:max-w-none" />
          </div>
        </div>
      )}

      {hour.tide != null && (
        <div className={`${row} max-lg:order-3 lg:items-end lg:gap-4`}>
          <div className="min-w-0 shrink-0">
            <p className={label}>{t.tide}</p>
            <p className={big}>
              {tideCm(hour.tide)}
              <span className={unit}>cm</span>
            </p>
            {trend && <p className={small}>{trend}</p>}
          </div>
          {p.day && (
            <div className="min-w-0 lg:flex-1">
              <div className="lg:max-w-[220px]">
                <TideMini hours={p.day.hours} now={hour.time} timezone={tz} className="block h-auto w-full lg:h-[30px] lg:w-[140px]" />
              </div>
              {range != null && <p className="text-center text-[11px] text-mist lg:text-left">{t.tideRange(range)}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The breaking wave drawn to scale next to a 1.7 m person (20 px per metre), so the height reads
 * at a glance. Capped at 2.6 m (taller waves just fill the box).
 */
function BeachWave({ meters, label }: { meters: number | null; label: string }) {
  const m = Math.min(2.6, Math.max(0.05, meters ?? 0))
  const a = m * 20
  const base = 60
  return (
    <svg viewBox="0 0 140 64" className="h-full w-full" role="img" aria-label={label}>
      <path
        d={`M0 ${base} C 14 ${base} 24 ${base - a} 46 ${base - a} C 62 ${base - a} 66 ${base - a * 0.55} 72 ${base} Z`}
        fill="currentColor"
        fillOpacity=".28"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d={`M0 ${base} H140`} stroke="currentColor" strokeWidth="1.4" />
      {/* person, 1.7 m = 34 px */}
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none">
        <circle cx="118" cy={base - 31} r="3" />
        <path d={`M118 ${base - 28} V${base - 12} M118 ${base - 12} L114 ${base} M118 ${base - 12} L122 ${base} M113 ${base - 23} L123 ${base - 23}`} />
      </g>
      <text x="118" y={base - 37} textAnchor="middle" fill="currentColor" opacity=".6" style={{ font: '500 8px var(--font-mono)' }}>
        1.7 m
      </text>
    </svg>
  )
}

/** The surf day at a glance: first/last light, water + wetsuit, air, UV with advice, wave power. */
function DayCard({ t, hour, day, tz, wetsuit }: { t: Strings; hour: HourConditions; day: ForecastDay | undefined; tz: string; wetsuit: string | null }) {
  const d = t.daySun
  // First/last light ~ 30 min before sunrise / after sunset (civil twilight on this coast).
  const first = day?.sunrise != null ? day.sunrise - 30 * 60 : null
  const last = day?.sunset != null ? day.sunset + 30 * 60 : null
  const uvs = day ? day.hours.map((h) => h.uvIndex).filter((x): x is number => x != null) : []
  const uv = uvs.length ? Math.max(...uvs) : null
  const power = wavePower(hour)
  const facts: [string, React.ReactNode, React.ReactNode][] = []
  if (first != null && last != null) facts.push([`${d.firstLight} · ${d.lastLight}`, `${hhmm(first, tz)} – ${hhmm(last, tz)}`, null])
  if (hour.seaTemp != null) facts.push([d.water, `${fmt(hour.seaTemp)}°C`, wetsuit ? `${d.wetsuit} ${wetsuit}` : null])
  if (hour.airTemp != null) facts.push([d.air, `${fmt(hour.airTemp)}°C`, null])
  if (uv != null) facts.push([d.uv, fmt(uv), d.uvAdvice[uv < 3 ? 0 : uv < 6 ? 1 : 2]])
  if (power)
    facts.push([
      t.power,
      `${power.kw.toFixed(1)} kW/m`,
      <span key="p" className="flex items-center gap-2">
        <PowerMeter level={power.level} />
        {t.powerWords[power.level]}
      </span>,
    ])
  if (!facts.length) return null
  return (
    <section aria-labelledby="day-title" className="rounded-[4px] bg-card p-5 sm:p-6">
      <h3 id="day-title" className="font-mono text-[11px] tracking-[0.1em] text-mist uppercase">
        {d.title}
      </h3>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {facts.map(([k, v, note]) => (
          <div key={k}>
            <dt className="text-[12px] text-mist">{k}</dt>
            <dd className="font-mono text-[17px] leading-tight tnum">{v}</dd>
            {note && <dd className="text-[12px] text-stone2">{note}</dd>}
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The beach: the wind/swell rose with its colour key, where the beach faces, the swell window. */
function BeachCard(p: { t: Strings; hour: HourConditions; facing: number; window: { from: number; to: number } | null }) {
  const { t, hour, facing } = p
  const dir = hour.swellDirection ?? hour.waveDirection
  const ws = windState(hour, facing)
  const b = t.beach
  const best = (facing + 180) % 360
  return (
    <section aria-labelledby="beach-title" className="rounded-[4px] bg-card p-5 sm:p-6">
      <h3 id="beach-title" className="font-mono text-[11px] tracking-[0.1em] text-mist uppercase">
        {b.title}
      </h3>
      <div className="mt-3 flex flex-wrap items-center gap-5">
        <MiniRose t={t} facing={facing} window={p.window} swell={dir} wind={hour.windDirection} rel={ws?.rel ?? null} />
        <dl className="grid min-w-[10rem] flex-1 gap-3">
          <div>
            <dt className="text-[12px] text-mist">{b.faces}</dt>
            <dd className="font-mono text-[17px] tnum">
              {compass(facing)} {Math.round(facing)}°
            </dd>
          </div>
          {p.window && (
            <div>
              <dt className="text-[12px] text-mist">{b.window}</dt>
              <dd className="font-mono text-[17px] tnum">
                {Math.round(p.window.from)}–{Math.round(p.window.to)}°
              </dd>
              <dd className="text-[12px] text-stone2">{b.range(compass(p.window.from), compass(p.window.to))}</dd>
            </div>
          )}
          <div>
            <dt className="text-[12px] text-mist">{b.bestWind}</dt>
            <dd className="font-mono text-[17px]">
              {compass(best)} · {windName(best)}
            </dd>
            <dd className="text-[12px] text-stone2">{b.bestWindSub}</dd>
          </div>
        </dl>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-stone2" aria-label={t.keyTitle}>
        <li className="flex items-center gap-1.5">
          <span className="h-[3px] w-4 rounded bg-foam" aria-hidden />
          {t.keySwell}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="flex h-[5px] w-6 overflow-hidden rounded" aria-hidden>
            <span className="flex-1 bg-glass" />
            <span className="flex-1 bg-sand" />
            <span className="flex-1 bg-coral" />
          </span>
          {t.keyWind}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-3 rounded-[2px] border border-foam/50 bg-foam/15" aria-hidden />
          {t.keyWindow}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="w-4 border-t border-dashed border-mist" aria-hidden />
          {t.keyFacing}
        </li>
      </ul>
    </section>
  )
}

// ---------------------------------------------------------------- swells (every wave train and how much reaches the beach)

const REACH_COLOR: Record<string, string> = { open: 'var(--pos)', part: 'var(--accent)', blocked: 'var(--neg)' }
const REACH_CLASS: Record<string, string> = { open: 'text-glass', part: 'text-sand', blocked: 'text-coral-text' }

/** A small compass: the beach's open side (light wedge), N, and where this wave group comes from. */
function SwellDial({ direction, reach, facing, win }: { direction: number | null; reach: string; facing: number; win: { from: number; to: number } | null }) {
  const [bx, by] = pt(facing, 50)
  const from = win?.from ?? (facing + 270) % 360
  const to = win?.to ?? (facing + 90) % 360
  return (
    <svg viewBox="0 0 240 240" className="size-[72px] shrink-0 sm:size-[84px]" aria-hidden>
      <circle cx={C} cy={C} r="96" fill="var(--inner)" stroke="var(--line)" strokeWidth="3" />
      <path d={sectorPath(from, to, 0, 96)} fill="var(--stone)" fillOpacity=".16" />
      <path d={`M${C} ${C} L${f1(bx)} ${f1(by)}`} stroke="var(--muted)" strokeWidth="3" strokeDasharray="6 8" />
      <text x={C} y="34" textAnchor="middle" fill="var(--muted)" style={{ font: '700 26px var(--font-ui)' }}>
        N
      </text>
      {direction != null && <Arrow deg={direction} color={REACH_COLOR[reach]} width={14} />}
      <circle cx={C} cy={C} r="7" fill="var(--stone)" />
    </svg>
  )
}

function Swells({ className, t, hour, tz, facing, win }: { className: string; t: Strings; hour: HourConditions; tz: string; facing: number; win: { from: number; to: number } | null }) {
  const trains = trainsOf(hour, { beachOrientation: facing, swellWindowMin: win?.from ?? null, swellWindowMax: win?.to ?? null })
  const w = t.swells
  return (
    <section aria-labelledby="swells-title" className={`rounded-[4px] border border-line bg-card p-5 sm:p-7 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="swells-title" className="font-display text-[34px] leading-none font-extrabold sm:text-[40px]">
          {w.title}
        </h2>
        <span className="font-mono text-[12px] text-mist">
          {wd(t, hour.time, tz)} · {hhmm(hour.time, tz)}
        </span>
      </div>
      <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-stone2">{w.intro}</p>
      {trains.length === 0 ? (
        <p className="mt-5 text-stone2">{w.none}</p>
      ) : (
        <ul className="mt-4 grid gap-3 lg:grid-cols-3">
          {trains.map((tr) => (
            <li key={tr.kind} className="flex items-start gap-4 rounded-[4px] border border-line p-3.5">
              <SwellDial direction={tr.direction} reach={tr.reach} facing={facing} win={win} />
              <div className="min-w-0">
                <p className="font-semibold">{w.kinds[tr.kind]}</p>
                <p className="font-mono text-[15px] tnum">
                  {num(tr.height)} m · {w.every(num(tr.period, 0))}
                </p>
                {tr.direction != null && <p className="text-sm text-stone2">{t.from(compass(tr.direction), windName(tr.direction))}</p>}
                <p className={`mt-1 text-sm font-semibold ${REACH_CLASS[tr.reach]}`}>{w.reachText[tr.reach]}</p>
                <p className="mt-0.5 text-[12px] text-mist">{w.share(Math.round(tr.share * 100))}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- wind rose (in the hour summary and in Spot info)

const C = 120
const pt = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180
  return [C + r * Math.sin(a), C - r * Math.cos(a)] as const
}
const f1 = (n: number) => n.toFixed(1)

function sectorPath(from: number, to: number, r0: number, r1: number) {
  const span = (((to - from) % 360) + 360) % 360
  const large = span > 180 ? 1 : 0
  const [ax, ay] = pt(from, r1)
  const [bx, by] = pt(to, r1)
  const [cx, cy] = pt(to, r0)
  const [dx, dy] = pt(from, r0)
  return `M${f1(ax)} ${f1(ay)} A${r1} ${r1} 0 ${large} 1 ${f1(bx)} ${f1(by)} L${f1(cx)} ${f1(cy)} A${r0} ${r0} 0 ${large} 0 ${f1(dx)} ${f1(dy)} Z`
}

function Arrow({ deg, color, width }: { deg: number; color: string; width: number }) {
  // Comes FROM deg: from the outer ring towards the centre.
  const [x0, y0] = pt(deg, 74)
  const [x1, y1] = pt(deg, 16)
  const [lx, ly] = pt(deg + 16, 30)
  const [rx, ry] = pt(deg - 16, 30)
  return (
    <g stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none">
      <path d={`M${f1(x0)} ${f1(y0)} L${f1(x1)} ${f1(y1)}`} />
      <path d={`M${f1(lx)} ${f1(ly)} L${f1(x1)} ${f1(y1)} L${f1(rx)} ${f1(ry)}`} />
    </g>
  )
}

/**
 * Outer band = which winds help (green: offshore, from the land), which spoil (red: onshore,
 * from the sea), cross-shore in sand. Inner ring = the swell window. Arrows: wind (coloured by
 * how it hits this beach) and swell (foam).
 */
function MiniRose(p: { t: Strings; facing: number; window: { from: number; to: number } | null; swell: number | null; wind: number | null; rel: string | null; className?: string }) {
  const { t, facing } = p
  const off = (facing + 180) % 360
  const [bx, by] = pt(facing, 50)
  const aria = t.roseAria(
    p.swell != null ? `${compass(p.swell)} (${windName(p.swell)})` : t.none,
    p.wind != null ? `${compass(p.wind)} (${windName(p.wind)})${p.rel ? `, ${t.rel[p.rel]}` : ''}` : t.none,
  )
  return (
    <svg viewBox="0 0 240 240" className={p.className ?? 'size-[148px] shrink-0 sm:size-[168px]'} role="img" aria-label={aria}>
      {/* wind quality band */}
      <path d={sectorPath(off - 45, off + 45, 80, 94)} fill="var(--pos)" fillOpacity=".75" />
      <path d={sectorPath(facing - 45, facing + 45, 80, 94)} fill="var(--neg)" fillOpacity=".75" />
      <path d={sectorPath(facing + 45, off - 45, 80, 94)} fill="var(--accent)" fillOpacity=".3" />
      <path d={sectorPath(off + 45, facing - 45, 80, 94)} fill="var(--accent)" fillOpacity=".3" />
      <circle cx={C} cy={C} r="78" fill="var(--inner)" stroke="var(--line)" />
      {p.window && <path d={sectorPath(p.window.from, p.window.to, 50, 78)} fill="var(--stone)" fillOpacity=".14" stroke="var(--stone)" strokeOpacity=".5" />}
      <path d={`M${C} ${C} L${f1(bx)} ${f1(by)}`} stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="3 4" />
      {(
        [
          ['N', 0],
          ['E', 90],
          ['S', 180],
          ['W', 270],
        ] as const
      ).map(([n, d]) => {
        const [x, y] = pt(d, 108)
        return (
          <text key={n} x={x} y={y + 6} textAnchor="middle" fill="var(--muted)" style={{ font: '700 17px var(--font-ui)' }}>
            {n}
          </text>
        )
      })}
      {p.swell != null && <Arrow deg={p.swell} color="var(--stone)" width={4} />}
      {p.wind != null && <Arrow deg={p.wind} color={p.rel ? REL_STROKE[p.rel] : 'var(--stone)'} width={6} />}
      <circle cx={C} cy={C} r="4" fill="var(--stone)" />
    </svg>
  )
}

// ---------------------------------------------------------------- hour by hour

/** ", Rain, 60% chance of rain" for an hour's screen-reader label ("" if unknown). */
function skyLabel(t: Strings, h: HourConditions): string {
  const sky = skyOf(h)
  if (!sky) return ''
  const chance = h.precipProb != null && h.precipProb >= SHOW_RAIN_FROM ? `, ${t.rainChance(h.precipProb)}` : ''
  return `, ${t.sky[sky]}${chance}`
}

function HourByHour(p: {
  className: string
  t: Strings
  lang: Lang
  days: ForecastDay[]
  dayIdx: number
  scores: Scores
  tz: string
  facing: number
  selected: number | null
  nowTime: number | null
  onPick: (time: number) => void
  summary: React.ReactNode
  why: React.ReactNode
  whyLabel: string | null
}) {
  const { t, tz, scores } = p
  const [dayIdx, setDayIdx] = useState(p.dayIdx)
  useEffect(() => setDayIdx(p.dayIdx), [p.dayIdx])
  const day = p.days[Math.min(dayIdx, p.days.length - 1)]
  const hours = day.hours.filter((h) => {
    const n = hourNum(h, tz)
    return n >= 6 && n <= 21
  })
  const light = hours.filter((h) => h.isDay)
  const run = bestRun(light, scores)
  const showRun = run && run.best >= 2 && !run.all
  const runStart = showRun ? hours.indexOf(run.start) : -1
  const runEnd = showRun ? hours.indexOf(run.end) : -1

  // Sea breeze (embat): first daylight hour from 10h where the wind turns onshore at >= 12 km/h.
  let embat = -1
  hours.forEach((h, i) => {
    if (embat >= 0 || i === 0 || !h.isDay || hourNum(h, tz) < 10) return
    const prev = hours[i - 1]
    const on = (x: HourConditions) => x.windDirection != null && x.windSpeed != null && x.windSpeed >= 12 && windRelation(x.windDirection, p.facing) === 'onshore'
    if (on(h) && !on(prev)) embat = i
  })

  const cols = hours.length
  return (
    <section id="hours" aria-labelledby="hours-title" className={`rounded-[4px] border border-line bg-card p-5 sm:p-7 ${p.className}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="hours-title" className="font-display text-[34px] leading-none font-extrabold sm:text-[40px]">
            {t.hourByHour}
          </h2>
          <p className="mt-1.5 text-sm text-mist">{t.tapHour}</p>
        </div>
        <div className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1" role="tablist">
          {p.days.map((d, i) => {
            const noon = d.hours[Math.floor(d.hours.length / 2)].time
            return (
              <button
                key={d.date}
                type="button"
                role="tab"
                aria-selected={i === dayIdx}
                onClick={() => {
                  setDayIdx(i)
                  // Show that day's best daylight hour in the summary.
                  const r = bestRun(daylight(d).filter((h) => h.isDay), scores)
                  if (r) p.onPick(r.start.time)
                }}
                className={`h-10 shrink-0 rounded-[2px] px-3 text-sm font-medium whitespace-nowrap ${i === dayIdx ? 'bg-foam text-abyss' : 'text-mist hover:text-foam'}`}
              >
                {i === 0 ? t.today : `${wd(t, noon, tz)} ${dayOfMonth(noon, tz)}`}
              </button>
            )
          })}
        </div>
      </div>

      {p.summary}

      {/* Every row has its name on the left, so the bar numbers read as scores and the metres as metres. */}
      <div className="mt-6 flex flex-col">
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] items-end">
          <span className="text-[10px] leading-tight text-mist sm:text-[11px] pb-1">{t.hourRows.score}</span>
          {/* Bars */}
          <div className="grid items-end gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {hours.map((h) => {
              const v = scoreOf(scores, h)
              const sel = h.time === p.selected
              const isNow = h.time === p.nowTime
              return (
                <button
                  key={h.time}
                  type="button"
                  onClick={() => p.onPick(h.time)}
                  aria-pressed={sel}
                  aria-label={`${hhmm(h.time, tz)}: ${v} / 5, ${t.scale[v]}${h.isDay ? '' : `, ${t.night}`}${skyLabel(t, h)}`}
                  // The whole column is the tap target (a low score's short bar is easy to miss).
                  className="flex items-end"
                  style={{ height: 'calc(var(--bar-base) + 5 * var(--bar-step))' }}
                >
                  <span
                    className={`relative flex w-full items-start justify-center rounded-[4px] pt-1 font-mono text-[11px] font-medium sm:text-xs ${BAR_BG[v]} ${h.isDay ? '' : 'opacity-60'} `}
                    style={{ height: `calc(var(--bar-base) + ${v} * var(--bar-step))` }}
                  >
                    {!h.isDay && <span className="night-hatch absolute inset-0 rounded-[4px]" aria-hidden />}
                    <span className="relative">{v}</span>
                    {isNow && <span className="absolute -top-2.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-foam" aria-hidden />}
                    {/* The selection ring slides from the last picked hour (shared layoutId). */}
                    {sel && (
                      <m.span
                        layoutId="hour-ring"
                        className="pointer-events-none absolute -inset-1 rounded-[6px] border-2 border-foam"
                        transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.7 }}
                        aria-hidden
                      />
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        {/* Wave height at the beach, every hour */}
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] mt-2 items-center">
          <span className="text-[10px] leading-tight text-mist sm:text-[11px]">{t.hourRows.waves}</span>
          <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {hours.map((h, i) => {
              const b = breakingOf(scores.get(h.time))
              // Phones: every other hour (like the hour labels), so the numbers don't run together.
              const odd = i % 2 === 1 && cols >= 12
              return (
                <span
                  key={h.time}
                  className={`text-center font-mono text-[10px] tnum sm:text-[12px] ${odd ? 'invisible sm:visible' : ''} ${h.isDay ? 'text-foam' : 'text-mist'} ${h.time === p.selected ? 'font-semibold' : ''}`}
                >
                  {b == null ? '–' : num(b, 1)}
                </span>
              )
            })}
          </div>
        </div>
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] mt-1 items-center">
          <span className="text-[10px] leading-tight text-mist sm:text-[11px]">{t.hourRows.hour}</span>
          {/* Hours */}
          <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
            {hours.map((h, i) => (
              <span key={h.time} className={`text-center font-mono text-[10px] sm:text-[11px] ${h.time === p.selected ? 'text-foam' : 'text-mist'}`}>
                {i % 2 === 0 || cols < 12 ? hh(h.time, tz) : ''}
                <span className="hidden sm:inline">{i % 2 === 0 || cols < 12 ? '' : hh(h.time, tz)}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] mt-1.5 items-start">
          <span className="text-[10px] leading-tight text-mist sm:text-[11px] pt-0.5">{t.hourRows.sky}</span>
          {/* Weather: icon + rain chance (from SHOW_RAIN_FROM %) under every hour */}
          <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
            {hours.map((h) => {
              const sky = skyOf(h)
              const chance = h.precipProb != null && h.precipProb >= SHOW_RAIN_FROM ? h.precipProb : null
              return (
                <span key={h.time} className="flex min-h-8 flex-col items-center gap-0.5" title={skyLabel(t, h).slice(2)}>
                  {sky && <WeatherIcon sky={sky} night={!h.isDay} size={15} className="sm:size-[18px]" />}
                  {chance != null && <span className="font-mono text-[9px] leading-none text-foam sm:text-[10px]">{chance}</span>}
                </span>
              )
            })}
          </div>
        </div>
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)] mt-1 items-center">
          <span className="text-[10px] leading-tight text-mist sm:text-[11px]">{t.hourRows.wind}</span>
          {/* Wind: arrow coloured by how it hits this beach */}
          <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
            {hours.map((h) => {
              const ws = windState(h, p.facing)
              return (
                <span key={h.time} className={`flex h-6 items-center justify-center ${ws ? REL_TEXT[ws.rel] : 'text-mist'} ${h.isDay ? '' : 'opacity-60'}`}>
                  {h.windDirection != null && <IconArrow size={14} rotate={(h.windDirection + 180) % 360} />}
                </span>
              )
            })}
          </div>
        </div>
        <div className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
          <span aria-hidden />
          {/* Best window bracket + embat marker */}
          <div className="relative mt-2 h-10" style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {showRun && (
              <div className="flex flex-col" style={{ gridColumn: `${runStart + 1} / ${runEnd + 2}`, gridRow: 1 }}>
                <span className="h-2 border-x-[1.5px] border-b-[1.5px] border-accent" />
                <span className="mt-1 font-mono text-[11px] whitespace-nowrap text-accent">
                  {t.bestWindow(hh(run.start.time, tz), hh(run.end.time + 3600, tz))}
                </span>
              </div>
            )}
            {embat >= 0 && (
              <div className="flex flex-col items-start" style={{ gridColumn: `${embat + 1} / span 4`, gridRow: showRun ? 2 : 1 }}>
                <span className="h-2 border-l-[1.5px] border-dashed border-stone2" />
                <span className="font-mono text-[11px] whitespace-nowrap text-stone2">{t.embat}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-4 text-xs text-stone2" aria-label="Key">
        {[1, 2, 3, 4, 5].map((v) => (
          <li key={v} className="flex items-center gap-1.5">
            <span className={`grid size-5 place-items-center rounded-[4px] font-mono text-[10px] ${BAR_BG[v]}`}>{v}</span>
            {t.scale[v]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="night-hatch size-5 rounded-[4px] border border-line" />
          {t.night}
        </li>
        <li className="flex items-center gap-1.5">
          <WeatherIcon sky="rain" size={16} />
          <span className="font-mono text-[10px] text-foam">40</span>
          {t.rainKey}
        </li>
      </ul>

      {p.why && p.whyLabel && (
        <details className="group mt-4 rounded-[2px] bg-inner">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 font-semibold [&::-webkit-details-marker]:hidden">
            {p.whyLabel}
            <IconBack size={16} className="-rotate-90 text-mist transition-transform group-open:rotate-90" />
          </summary>
          <div className="px-4 pb-5">{p.why}</div>
        </details>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- why this score (Waves / Shape / Comfort + reasons)

type Kind = 'pos' | 'neg' | 'neu'
interface Reason {
  kind: Kind
  title: string
  sub: string | null
}

function reasonsFor(t: Strings, hour: HourConditions, score: Score, facing: number, win: { from: number; to: number } | null): Reason[] {
  const out: Reason[] = []
  const f = score.physics?.features
  const waves = score.parts?.waves
  if (hour.waveHeight != null && waves != null) {
    const sub = f && f.breakingHeight > 0 ? t.whySizeSub(num(f.breakingHeight)) : null
    if (waves < 1.5) out.push({ kind: 'neg', title: t.whyFlat, sub: `${t.whySize(num(hour.waveHeight))}. ${sub ?? ''}`.trim() })
    else out.push({ kind: waves >= 3 ? 'pos' : 'neu', title: t.whySize(num(hour.waveHeight)), sub })
  }
  if (hour.windSpeed != null) {
    const kmh = Math.round(hour.windSpeed)
    if (kmh < 8) out.push({ kind: 'pos', title: t.whyCalm(kmh), sub: t.whyCalmSub })
    else if (hour.windDirection != null) {
      const rel = windRelation(hour.windDirection, facing)
      const kind: Kind = rel === 'offshore' ? 'pos' : rel === 'onshore' && kmh >= 12 ? 'neg' : 'neu'
      out.push({
        kind,
        title: t.whyWind(t.wind5[windState(hour, facing)?.state ?? rel], kmh, windName(hour.windDirection)),
        sub: rel === 'offshore' ? t.whyWindSubGood : rel === 'onshore' ? t.whyWindSubBad : t.whyWindSubCross,
      })
    }
  }
  // Same swell direction as the readings and the rose (primary swell, else total sea).
  const dir = hour.swellDirection ?? hour.waveDirection
  const size = hour.swellHeight ?? hour.waveHeight ?? 0
  if (dir != null && size > 0.1) {
    const wf = windowFactor(dir, { beachOrientation: facing, swellWindowMin: win?.from ?? null, swellWindowMax: win?.to ?? null })
    if (wf < 0.3) out.push({ kind: 'neg', title: t.whyBlocked(compass(dir)), sub: t.whyBlockedSub })
    else if (wf >= 0.9) out.push({ kind: 'pos', title: t.whyOpen(compass(dir)), sub: t.whyOpenSub })
  }
  const period = hour.swellPeriod ?? hour.wavePeriod
  if (period != null) {
    const kind: Kind = period < 6 ? 'neg' : period >= 9 ? 'pos' : 'neu'
    out.push({ kind, title: t.whyPeriod(Math.round(period)), sub: period < 6 ? t.periodShort : period >= 9 ? t.periodLong : t.periodMid })
  }
  return out.slice(0, 4)
}

const KIND_ICON: Record<Kind, { Icon: typeof IconCheck; cls: string }> = {
  pos: { Icon: IconCheck, cls: 'text-glass border-glass/60' },
  neg: { Icon: IconCross, cls: 'text-coral-text border-coral/60' },
  neu: { Icon: IconDash, cls: 'text-stone2 border-line' },
}

const PART_BG = ['', 'bg-s1', 'bg-s2', 'bg-s3', 'bg-s4', 'bg-s5']

/** Wave size: a wave next to a standing person (same height every time), so 1-5 reads as size. */
function WavesPic({ value }: { value: number }) {
  const a = 5 + (Math.min(5, Math.max(1, value)) - 1) * 8.5 // crest height in px
  return (
    <svg viewBox="0 0 120 56" className="h-full w-full" aria-hidden>
      <path d={`M0 50 C 14 50 22 ${50 - a} 42 ${50 - a} C 56 ${50 - a} 60 ${50 - a * 0.55} 66 50 Z`} fill="currentColor" fillOpacity=".28" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M0 50 H120" stroke="currentColor" strokeWidth="1.4" />
      {/* person: 1.7 m */}
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none">
        <circle cx="100" cy="29" r="2.6" />
        <path d="M100 32 V42 M100 42 L97 50 M100 42 L103 50 M96 36 L104 36" />
      </g>
    </svg>
  )
}

/** Surface: three water lines, rougher as the shape gets worse (glassy = flat lines). */
function ShapePic({ idx }: { idx: number }) {
  const r = [7, 5, 2.8, 1.2, 0][idx] ?? 0
  const step = idx <= 1 ? 7 : 12
  const line = (base: number, k: number) => {
    let d = `M0 ${base}`
    for (let x = step, i = 1; x <= 120; x += step, i++) d += ` L${x} ${(base + (i % 2 ? -r : r) * (0.7 + 0.3 * Math.sin(i * 1.7 + k))).toFixed(1)}`
    return d
  }
  return (
    <svg viewBox="0 0 120 56" className="h-full w-full" aria-hidden>
      {[12, 28, 44].map((b, k) => (
        <path key={b} d={line(b, k)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" opacity={1 - k * 0.2} />
      ))}
      {idx === 0 && [18, 54, 90].map((x) => <circle key={x} cx={x} cy={6} r="2" fill="currentColor" />)}
    </svg>
  )
}

/** One rating as a card: picture, word, 1-5 bar. Phones: a row (picture left); wider: a column. */
function RatingCard({ name, value, word, children }: { name: string; value: number; word: string; children: React.ReactNode }) {
  const v = Math.min(5, Math.max(1, Math.round(value)))
  return (
    <div className="flex items-center gap-3 rounded-[4px] border border-line p-3 sm:flex-col sm:items-stretch sm:gap-0" role="img" aria-label={`${name} ${fmt(value, 1)} / 5: ${word}`}>
      <div className="grid h-14 w-24 shrink-0 place-items-center text-foam sm:order-2 sm:my-2 sm:w-auto">{children}</div>
      <div className="min-w-0 flex-1 sm:contents">
        <div className="flex items-baseline justify-between gap-2 sm:order-1">
          <span className="text-xs font-medium text-mist">{name}</span>
          <span className="font-mono text-sm tnum">
            {fmt(value, 1)}
            <span className="text-mist">/5</span>
          </span>
        </div>
        <p className="mt-1 text-sm leading-tight font-semibold break-words sm:order-3 sm:mt-0">{word}</p>
        <div className="mt-2 flex gap-1 sm:order-4" aria-hidden>
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= v ? PART_BG[v] : 'bg-line'}`} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** The comfort picture: the sky that matches the comfort score and its cause. */
function comfortSky(value: number, key: string): Sky {
  if (key === 'dark') return 'clear'
  if (key === 'rain') return value < 1.5 ? 'storm' : 'rain'
  if (key === 'drizzle') return 'drizzle'
  if (key === 'cold') return 'cloudy'
  return value >= 4.5 ? 'clear' : value >= 3.5 ? 'partly' : 'cloudy'
}

function Why({ t, hour, score, facing, win, model }: { t: Strings; hour: HourConditions; score: Score; facing: number; win: { from: number; to: number } | null; model: ModelInfo | null }) {
  const reasons = reasonsFor(t, hour, score, facing, win)
  const trust = model?.active && model.compared > 0 ? model : null
  const filled = trust ? Math.round((trust.aiCloser / trust.compared) * 10) : 0
  const ph = score.physics
  const parts = score.parts
  const dark = ph?.features.daylight === false
  const causes = ph?.comfortCauses ?? []
  const comfortKey = dark ? 'dark' : causes.includes('rain') ? 'rain' : causes.includes('drizzle') ? 'drizzle' : causes.includes('cold_air') || causes.includes('cold_water') ? 'cold' : 'dry'
  const thunder = hour.weatherCode != null && [95, 96, 99].includes(hour.weatherCode)
  const rainy = (hour.precipProb ?? 0) > 20 || (hour.precipitation ?? 0) >= 0.1
  const mm = hour.precipitation != null && hour.precipitation >= 0.1 ? fmt(hour.precipitation, 1) : null
  const weather = thunder ? t.whyStorm : rainy ? t.rainLine(hour.precipProb ?? null, mm) : null
  const wavesIdx = !parts ? 0 : parts.waves < 1.5 ? 0 : parts.waves < 2.5 ? 1 : parts.waves < 3.5 ? 2 : parts.waves < 4.5 ? 3 : 4

  return (
    <div aria-label={t.why} className="pt-2">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
        <div className="flex flex-col gap-4">
          {parts && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
              <RatingCard name={t.waves} value={parts.waves} word={t.wavesNotes[wavesIdx]}>
                <WavesPic value={parts.waves} />
              </RatingCard>
              <RatingCard name={t.partShape} value={parts.shape} word={t.surface[surfaceIdx(parts.shape) ?? 2]}>
                <ShapePic idx={surfaceIdx(parts.shape) ?? 2} />
              </RatingCard>
              <RatingCard name={t.partComfort} value={parts.comfort} word={t.comfortNotes[comfortKey]}>
                <WeatherIcon sky={comfortSky(parts.comfort, comfortKey)} night={comfortKey === 'dark'} size={44} />
              </RatingCard>
            </div>
          )}
          {ph && ph.warnings.length > 0 && (
            <ul className="flex flex-col gap-1.5" aria-label={t.safety}>
              {ph.warnings.map((w) => (
                <li key={w.kind} role="alert" className="flex items-start gap-2 rounded-[2px] border border-coral/50 bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-text">
                  <IconWarn size={16} className="mt-0.5 shrink-0" /> {warningText(t, w)}
                </li>
              ))}
            </ul>
          )}
          {ph?.mess && (
            <div className="rounded-[2px] border border-sand/40 px-3 py-2">
              <p className="text-xs font-semibold tracking-[0.04em] text-sand uppercase">{t.messTitle}</p>
              <p className="text-sm leading-snug">{ph.messInfo ? messLine(t, ph.messInfo) : ph.mess}</p>
            </div>
          )}
          {weather && (
            <p className="text-sm">
              <span className={`font-semibold ${thunder ? 'text-coral-text' : 'text-foam'}`}>{weather}</span>
            </p>
          )}
        </div>
        <div>
          <ul className="divide-y divide-line lg:-mt-3.5">
            {reasons.map((r, i) => {
              const k = KIND_ICON[r.kind]
              return (
                <li key={i} className="flex gap-3.5 py-3.5">
                  <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border ${k.cls}`}>
                    <k.Icon size={15} />
                    <span className="sr-only">{r.kind === 'pos' ? 'for' : r.kind === 'neg' ? 'against' : 'neutral'}</span>
                  </span>
                  <div>
                    <p className="font-semibold">{r.title}</p>
                    {r.sub && <p className="mt-0.5 text-sm leading-snug text-stone2">{r.sub}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
          {trust && (
            <div className="mt-2 border-t border-line pt-4">
              <p className="text-sm font-semibold">{t.trustTitle}</p>
              <p className="mt-1 text-sm text-stone2">{t.trustLine(trust.aiCloser, trust.compared, trust.days)}</p>
              <div className="mt-2.5 flex gap-1" aria-hidden>
                {Array.from({ length: 10 }, (_, i) => (
                  <span key={i} className={`h-3 w-2 rounded-[2px] ${i < filled ? 'bg-accent' : 'bg-inner ring-1 ring-line'}`} />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- rate

function RateBlock(p: {
  className: string
  t: Strings
  picked: ScoreValue | null
  setPicked: (v: ScoreValue) => void
  onOpen: () => void
  nowScore: Score | undefined
  nowLabel: string
  reports: ReportsState
}) {
  const { t } = p
  const today = p.reports.status === 'ready' ? p.reports.today : null
  return (
    <section aria-labelledby="rate-title" className={`grid gap-5 rounded-[4px] border border-line p-5 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-center ${p.className}`}>
      <div>
        <h2 id="rate-title" className="font-display text-[34px] leading-none font-extrabold sm:text-[40px]">
          {t.rateTitle}
        </h2>
        <p className="mt-2 text-stone2">{t.rateSub}</p>
        {p.nowScore && <p className="mt-1 font-mono text-xs text-mist">{t.forecastSaid(p.nowScore.value, p.nowLabel)}</p>}
        {today && today.count >= 3 && today.avgOverall != null && (
          <p className="mt-1 font-mono text-xs text-mist">{t.reportsLine(today.count, today.avgOverall.toFixed(1))}</p>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            {([1, 2, 3, 4, 5] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={p.picked === v}
                aria-label={`${v} / 5, ${t.scale[v]}`}
                onClick={() => p.setPicked(v)}
                className={`size-14 rounded-[2px] border font-mono text-xl font-medium tnum ${p.picked === v ? 'border-accent bg-accent text-abyss' : 'border-line hover:border-foam'}`}
              >
                <Pop on={p.picked === v}>{v}</Pop>
              </button>
            ))}
          </div>
          <div className="flex justify-between text-[11px] text-mist" aria-hidden>
            <span>{t.scale[1]}</span>
            <span>{t.scale[5]}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={p.onOpen}
          className="flex h-14 items-center rounded-[2px] bg-foam px-5 text-[15px] font-semibold text-abyss hover:bg-accent"
        >
          {t.rateOpen}
        </button>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- this week: written summary + one column per day

/** "Today" / "Tomorrow" / "Sat" for a time, in the page language. */
function dayWord(t: Strings, unix: number, now: number, tz: string): string {
  const d = localDate(unix, tz)
  if (d === localDate(now, tz)) return t.today.toLowerCase()
  if (d === localDate(now + 86400, tz)) return t.tomorrow.toLowerCase()
  return wd(t, unix, tz)
}

function Week(p: {
  t: Strings
  todayDay: ForecastDay | undefined
  days: ForecastDay[]
  allHours: HourConditions[]
  scores: Scores
  tz: string
  now: number
  nowHour: HourConditions | undefined
  facing: number
  onPick: (time: number) => void
}) {
  const { t, days, scores, tz, now } = p
  const [open, setOpen] = useState<Set<string>>(() => new Set(days[0] ? [days[0].date] : []))
  const toggle = (date: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(date)) next.delete(date)
      else next.add(date)
      return next
    })
  const valueOf = (h: HourConditions) => scoreOf(scores, h)
  const sizeText = (h: HourConditions) => {
    const b = sizeBand(breakingOf(scores.get(h.time)))
    return b ? `${b.range} m (${t.size.words[b.idx]})` : ''
  }

  // The written summary: now, the next good window, and where the size is heading.
  const lines: string[] = []
  const nowScore = p.nowHour ? scores.get(p.nowHour.time) : undefined
  if (p.nowHour && nowScore && p.nowHour.isDay) {
    const surf = surfaceIdx(nowScore.parts?.shape)
    const ws = windState(p.nowHour, p.facing)
    const surfWord = surf != null ? t.surface[surf] : ''
    const windWord = ws ? t.wind5[ws.state].toLowerCase() : ''
    const parts = [sizeText(p.nowHour), surfWord, windWord === surfWord.toLowerCase() ? '' : windWord].filter(Boolean)
    lines.push(t.week.now(parts.join(', ')))
  }
  const good = nextGoodWindow(p.allHours, valueOf, now)
  lines.push(good ? t.week.next(dayWord(t, good.start.time, now, tz), hh(good.start.time, tz), hh(good.end.time + 3600, tz), sizeText(good.start)) : t.week.none)
  const all = [p.todayDay, ...days].filter((d): d is ForecastDay => !!d)
  const maxBreaking = all.map((d) => Math.max(0, ...daylight(d).filter((h) => h.isDay).map((h) => breakingOf(scores.get(h.time)) ?? 0)))
  const base = maxBreaking[0] ?? 0
  const up = maxBreaking.findIndex((m, i) => i > 0 && m >= Math.max(base * 1.5, base + 0.25) && m >= 0.4)
  const down = base >= 0.4 ? maxBreaking.findIndex((m, i) => i > 0 && m <= base * 0.6) : -1
  const noonOf = (d: ForecastDay) => d.hours[Math.floor(d.hours.length / 2)].time
  if (up > 0 && (down < 0 || up < down)) lines.push(t.week.builds(wd(t, noonOf(all[up]), tz)))
  else if (down > 0) lines.push(t.week.drops(wd(t, noonOf(all[down]), tz)))
  else lines.push(t.week.steady)

  return (
    <div className="pt-4">
      <p className="max-w-[70ch] text-[15px] leading-relaxed">{lines.join(' ')}</p>
      <ul className="mt-4 border-t border-line">
        {days.map((d) => {
          const light = daylight(d).filter((h) => h.isDay)
          const run = bestRun(light, scores)
          if (!run) return null
          const noon = noonOf(d)
          const when = run.best <= 1 ? t.noGoodHour : run.all ? t.allDay : t.bestAt(hh(run.start.time, tz), hh(run.end.time + 3600, tz))
          const maxB = Math.max(0, ...light.map((h) => breakingOf(scores.get(h.time)) ?? 0))
          const band = sizeBand(maxB)
          const { sky, rainChance } = daySky(light)
          const skyText = sky ? `${t.sky[sky]}${rainChance != null && rainChance >= SHOW_RAIN_FROM ? `, ${t.rainChance(rainChance)}` : ''}` : ''
          const at = run.start
          const ws = windState(at, p.facing)
          const isOpen = open.has(d.date)
          const blocks = light.filter((h) => hourNum(h, tz) % 2 === 0)
          return (
            <li key={d.date} className="border-b border-line">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`day-${d.date}`}
                onClick={() => toggle(d.date)}
                className="grid min-h-[60px] w-full grid-cols-[3.4rem_minmax(0,1fr)_auto_auto_1.1rem] items-center gap-x-2.5 py-2 text-left sm:grid-cols-[4.5rem_minmax(0,1fr)_auto_auto_1.1rem] sm:gap-x-4"
              >
                <span className="leading-tight">
                  <span className="block font-semibold">{wd(t, noon, tz)}</span>
                  <span className="font-mono text-xs text-mist">{dayOfMonth(noon, tz)}</span>
                </span>
                <span className="min-w-0">
                  <span className="block font-mono text-[15px] tnum">{band ? `${band.range} m` : '–'}</span>
                  <span className="block truncate text-[12.5px] text-mist">
                    {when}
                    {band ? ` · ${t.size.words[band.idx]}` : ''}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 font-mono text-[12.5px] text-stone2" title={skyText}>
                  {sky && <WeatherIcon sky={sky} size={18} />}
                  {at.windDirection != null && (
                    <span className={ws ? REL_TEXT[ws.rel] : 'text-mist'}>
                      <IconArrow size={15} rotate={(at.windDirection + 180) % 360} />
                    </span>
                  )}
                  {at.windSpeed != null && Math.round(at.windSpeed)}
                  <span className="sr-only">{skyText}</span>
                </span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap ${BAR_BG[run.best]}`}>{t.scale[run.best]}</span>
                <IconBack size={16} className={`text-mist transition-transform ${isOpen ? 'rotate-90' : '-rotate-90'}`} />
              </button>
              {isOpen && (
                <div id={`day-${d.date}`} className="pb-4">
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, blocks.length)}, minmax(0, 1fr))` }}>
                    {blocks.map((h) => {
                      const v = scoreOf(scores, h)
                      const b = breakingOf(scores.get(h.time))
                      const hw = windState(h, p.facing)
                      const hs = skyOf(h)
                      return (
                        <div key={h.time} className="flex flex-col items-center gap-1 rounded-[2px] bg-card px-1 py-2 text-center">
                          <span className="font-mono text-[11px] text-mist">{hh(h.time, tz)}h</span>
                          <span className={`grid size-6 place-items-center rounded-[2px] font-mono text-xs ${BAR_BG[v]}`}>{v}</span>
                          <span className="font-mono text-[12.5px] tnum">{b == null ? '–' : num(b, 1)} m</span>
                          {h.windSpeed != null && (
                            <span className={`flex items-center gap-0.5 font-mono text-[11px] ${hw ? REL_TEXT[hw.rel] : 'text-mist'}`}>
                              {h.windDirection != null && <IconArrow size={12} rotate={(h.windDirection + 180) % 360} />}
                              {Math.round(h.windSpeed)}
                            </span>
                          )}
                          {hs && <WeatherIcon sky={hs} size={14} />}
                        </div>
                      )
                    })}
                  </div>
                  <p className="mt-2.5 text-[13.5px] text-stone2">
                    {skyText && `${skyText}. `}
                    <button type="button" onClick={() => p.onPick(run.start.time)} className="ux-hit font-semibold text-foam underline decoration-accent decoration-2 underline-offset-4">
                      {t.seeHours} →
                    </button>
                  </p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** "This week" | "Spot info": the week's days that open, and the slower-changing spot details. */
function MoreTabs(p: {
  className: string
  t: Strings
  week: React.ReactNode
  info: React.ReactNode
}) {
  const { t } = p
  const [tab, setTab] = useState<'week' | 'info'>('week')
  const tabs = [
    ['week', t.week.title],
    ['info', t.tabInfo],
  ] as const
  return (
    <section aria-label={`${t.week.title} · ${t.tabInfo}`} className={p.className}>
      <div role="tablist" className="flex gap-6 border-b border-line">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`tab-${k}`}
            aria-selected={tab === k}
            aria-controls={`panel-${k}`}
            onClick={() => setTab(k)}
            className={`-mb-px min-h-12 border-b-[3px] font-display text-[26px] leading-none font-extrabold sm:text-[30px] ${tab === k ? 'border-foam text-foam' : 'border-transparent text-mist hover:text-foam'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="panel-week" aria-labelledby="tab-week" hidden={tab !== 'week'}>
        {p.week}
      </div>
      <div role="tabpanel" id="panel-info" aria-labelledby="tab-info" hidden={tab !== 'info'} className="pt-4">
        {p.info}
      </div>
    </section>
  )
}

