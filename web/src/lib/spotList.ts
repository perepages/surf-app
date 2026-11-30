// Data for the home screen: every active spot with its conditions and score right now.
// Light on purpose: ONE forecast file for all spots (/api/forecast?spot=all, published hourly by
// jobs/collect_forecast.py; the app never calls Open-Meteo itself), one predictions query for
// all spots, and one small reports call per spot for crowd.
// The full 18-day forecast is only loaded when a spot is opened.

import { useCallback, useEffect, useRef, useState } from 'react'
import { decodeHours, getForecastFile, packHours, type FilePart, type HourConditions, type PackedHours } from './forecast'
import { CACHE_TTL_MS, OLD_AFTER_MS, SPOT_LIST_URL } from './forecastRequest'
import { readLastGood, writeLastGood } from './lastGood'
import type { AiPrediction } from './predictions'
import type { Crowd } from './ratings'
import { FALLBACK_SPOTS, SPOT_COLUMNS, spotFromRow, type Spot, type SpotRow } from './spot'
import { rpc, selectRows, supabaseConfigured } from './supabase'

export interface SpotNow {
  spot: Spot
  /** Conditions for the current hour, null if Open-Meteo had nothing for this spot. */
  hour: HourConditions | null
  /** The model's Waves / Shape for the current hour, when a model exists for this spot. */
  ai: AiPrediction | null
  /** Most common crowd in today's surfer reports (null = no reports, or none said). */
  crowd: Crowd | null
  reports: number
}

export interface SpotListData {
  spots: Spot[]
  /** spot id -> the last 72 h (wind/rain history) and the next 4 (unix s -> conditions). */
  hours: Record<string, HourConditions[]>
  /** spot id -> (valid_at unix s -> AI prediction). */
  ai: Record<string, Record<number, AiPrediction>>
  crowd: Record<string, { crowd: Crowd | null; count: number }>
  /** spot id -> AI model summary (from the home answer; missing on older saved copies). */
  model?: Record<string, HomeModel>
  /** Unix ms when the job asked Open-Meteo (oldest spot in the file). */
  fetchedAt: number
  /** Unix ms when this phone downloaded the file. */
  checkedAt: number
  /** Local date when crowd was read: a copy from another day isn't shown as today's. */
  crowdOn: string
}

export type SpotListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: SpotListData; stale: boolean; refreshing: boolean }

const SAVED_KEY = 'spot-list:v4' // v4: hours saved as columns (v3 was ~1 MB for 5 spots)

/** The home list's last copy saved on this phone (null if none). */
export function readSavedSpotList(): SpotListData | null {
  const s = readLastGood<Omit<SpotListData, 'hours'> & { hours: Record<string, PackedHours> }>(SAVED_KEY)
  if (!s?.hours) return null
  try {
    return { ...s, hours: Object.fromEntries(Object.entries(s.hours).map(([id, p]) => [id, decodeHours(p)])) }
  } catch {
    return null
  }
}

function writeSavedSpotList(d: SpotListData): void {
  writeLastGood(SAVED_KEY, { ...d, hours: Object.fromEntries(Object.entries(d.hours).map(([id, h]) => [id, packHours(h)])) })
  try {
    localStorage.removeItem('surf:last:spot-list:v3') // the old, bigger copy
  } catch {
    /* storage blocked */
  }
}
const CHECK_EVERY_MS = 5 * 60 * 1000
const todayKey = () => new Date().toDateString()

// ---------- spots ----------

async function loadActiveSpots(signal: AbortSignal): Promise<Spot[]> {
  const rows = await selectRows<SpotRow>('spots', `select=${SPOT_COLUMNS}&active=eq.true&order=id`, signal)
  const spots = rows.map(spotFromRow)
  // Each spot's own key too, so opening it starts with the right coordinates at once.
  for (const s of spots) writeLastGood(`spot:${s.id}`, s)
  return spots
}

// ---------- forecast: all spots in one file ----------

/** The hours around now for every spot in the file (the history the score needs + a day ahead). */
/** The home answer's other public data (web/api/forecast.ts homeExtras); any part may be missing. */
interface HomeExtras {
  spots?: SpotRow[]
  ai?: AiRow[]
  crowd?: Record<string, { count: number; crowd: Crowd | null }>
  model?: Record<string, HomeModelRow>
}

interface HomeModelRow {
  active: boolean
  scope: 'spot' | 'general' | null
  n_ratings: number | null
  n_spots: number | null
  compared: number
  ai_closer: number
  simple_closer: number
}

/** Is an AI model in use at a spot, what it learned from, and who was closer lately (14 days). */
export interface HomeModel {
  active: boolean
  scope: 'spot' | 'general' | null
  nRatings: number | null
  nSpots: number | null
  compared: number
  aiCloser: number
  simpleCloser: number
}

function modelFromRows(rows: Record<string, HomeModelRow>): Record<string, HomeModel> {
  const out: Record<string, HomeModel> = {}
  for (const [id, m] of Object.entries(rows)) {
    if (!m || typeof m !== 'object') continue
    out[id] = { active: !!m.active, scope: m.scope, nRatings: m.n_ratings, nSpots: m.n_spots, compared: m.compared ?? 0, aiCloser: m.ai_closer ?? 0, simpleCloser: m.simple_closer ?? 0 }
  }
  return out
}

async function loadHours(signal: AbortSignal): Promise<{ hours: Record<string, HourConditions[]>; fetchedAt: number; extras: HomeExtras }> {
  const file = await getForecastFile<{ fetchedAt: string; spots: Record<string, FilePart>; extras?: HomeExtras }>(SPOT_LIST_URL, signal)
  const hours: Record<string, HourConditions[]> = {}
  for (const [id, part] of Object.entries(file.spots)) hours[id] = decodeHours(part)
  return { hours, fetchedAt: Date.parse(file.fetchedAt) || Date.now(), extras: file.extras ?? {} }
}

// ---------- AI scores + crowd (from the extras, else from Supabase) ----------

interface AiRow {
  spot_id: string
  valid_at: string
  ai_score: number
  ai_waves: number | null
  ai_shape: number | null
}

function aiFromRows(rows: AiRow[]): SpotListData['ai'] {
  const out: SpotListData['ai'] = {}
  for (const r of rows) {
    const validAt = Math.round(Date.parse(r.valid_at) / 1000)
    ;(out[r.spot_id] ??= {})[validAt] = {
      validAt,
      aiScore: r.ai_score,
      aiWaves: r.ai_waves,
      aiShape: r.ai_shape,
      reason: null,
      modelVersion: null,
    }
  }
  return out
}

async function loadAi(spots: Spot[], signal: AbortSignal): Promise<SpotListData['ai'] | null> {
  if (!supabaseConfigured || !spots.length) return {}
  const now = Date.now() / 1000
  const iso = (u: number) => encodeURIComponent(new Date(u * 1000).toISOString())
  try {
    const rows = await selectRows<AiRow>(
      'predictions',
      [
        'select=spot_id,valid_at,ai_score,ai_waves,ai_shape',
        `spot_id=in.(${spots.map((s) => encodeURIComponent(s.id)).join(',')})`,
        `valid_at=gte.${iso(now - 2 * 3600)}`,
        `valid_at=lte.${iso(now + 36 * 3600)}`,
        'ai_waves=not.is.null',
      ].join('&'),
      signal,
    )
    return aiFromRows(rows)
  } catch (err) {
    if (signal.aborted) throw err
    return null // keep the last copy
  }
}

async function loadCrowd(spots: Spot[], signal: AbortSignal): Promise<SpotListData['crowd'] | null> {
  if (!supabaseConfigured || !spots.length) return {}
  const results = await Promise.allSettled(
    spots.map((s) => rpc<{ count: number; crowd: Crowd | null }>('spot_reports_today', { p_spot_id: s.id }, signal)),
  )
  if (signal.aborted) return null
  if (results.every((r) => r.status === 'rejected')) return null
  const out: SpotListData['crowd'] = {}
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') out[spots[i].id] = { crowd: r.value.crowd, count: r.value.count }
  })
  return out
}

// ---------- picking "now" ----------

/** The hour that contains `nowS` (or the closest one we have). */
export function currentHour(hours: HourConditions[] | undefined, nowS: number): HourConditions | null {
  if (!hours?.length) return null
  return hours.find((h) => nowS < h.time + 3600 && nowS >= h.time) ?? hours.find((h) => nowS < h.time + 3600) ?? hours.at(-1)!
}

export function spotsNow(data: SpotListData, nowS: number): SpotNow[] {
  const crowdToday = data.crowdOn === todayKey()
  return data.spots.map((spot) => {
    const hour = currentHour(data.hours[spot.id], nowS)
    const c = crowdToday ? data.crowd[spot.id] : undefined
    return {
      spot,
      hour,
      ai: hour ? (data.ai[spot.id]?.[hour.time] ?? null) : null,
      crowd: c?.crowd ?? null,
      reports: c?.count ?? 0,
    }
  })
}

const coversNow = (d: SpotListData) => {
  const nowS = Date.now() / 1000
  return d.spots.every((s) => (d.hours[s.id] ?? []).some((h) => nowS >= h.time && nowS < h.time + 3600))
}
const fresh = (d: SpotListData) => Date.now() - (d.checkedAt ?? d.fetchedAt) < CACHE_TTL_MS && coversNow(d)
/** "Old" (banner) when the job hasn't published for hours, even if just downloaded. */
const isOld = (d: SpotListData) => Date.now() - d.fetchedAt > OLD_AFTER_MS

function savedState(): SpotListState {
  const saved = readSavedSpotList()
  if (!saved) return { status: 'loading' }
  const ok = fresh(saved)
  return { status: 'ready', data: saved, stale: !ok || isOld(saved), refreshing: !ok }
}

/**
 * Shows the saved list at once (instant, offline), then refreshes: spots, conditions, AI and
 * crowd in parallel. The forecast file covers every active spot, so it doesn't wait for the
 * spot list.
 */
export function useSpotList() {
  const [state, setState] = useState<SpotListState>(savedState)
  const controller = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    const { signal } = ac
    const saved = readSavedSpotList()
    const known = saved?.spots ?? readLastGood<Spot[]>('spots:list') ?? Object.values(FALLBACK_SPOTS)

    // Downloaded less than 15 min ago (and covers now): nothing to fetch.
    if (saved && fresh(saved)) {
      setState((prev) => (prev.status === 'ready' ? prev : { status: 'ready', data: saved, stale: isOld(saved), refreshing: false }))
      return
    }

    // One download: every spot's hours + the extras (spot list, AI scores, crowd). Supabase is
    // read directly only for a part the extras lack (or when the download failed).
    let file: Awaited<ReturnType<typeof loadHours>> | null = null
    let fileError: unknown = null
    try {
      file = await loadHours(signal)
    } catch (err) {
      if (signal.aborted) return
      fileError = err
    }
    const x = file?.extras ?? {}
    let spots = known
    let spotsLoaded = false
    if (Array.isArray(x.spots)) {
      spots = x.spots.map(spotFromRow)
      spotsLoaded = true
      for (const sp of spots) writeLastGood(`spot:${sp.id}`, sp)
    } else if (supabaseConfigured) {
      try {
        spots = await loadActiveSpots(signal)
        spotsLoaded = true
      } catch {
        if (signal.aborted) return
      }
    }
    if (spotsLoaded) writeLastGood('spots:list', spots)
    const [aiR, crowdR] = await Promise.allSettled([
      Array.isArray(x.ai) ? Promise.resolve(aiFromRows(x.ai)) : loadAi(spots, signal),
      x.crowd && typeof x.crowd === 'object' ? Promise.resolve(x.crowd) : loadCrowd(spots, signal),
    ])
    if (signal.aborted) return

    const hours = file?.hours ?? saved?.hours ?? null
    const fetchedAt = file?.fetchedAt ?? saved?.fetchedAt ?? 0
    const checkedAt = file ? Date.now() : (saved?.checkedAt ?? 0)

    if (!hours) {
      const reason = fileError
      setState({
        status: 'error',
        message: !navigator.onLine
          ? 'You’re offline and there’s no saved forecast on this phone yet.'
          : reason instanceof Error
            ? reason.message
            : 'The forecast didn’t load.',
      })
      return
    }
    const data: SpotListData = {
      spots,
      hours,
      ai: (aiR.status === 'fulfilled' && aiR.value) || saved?.ai || {},
      crowd: (crowdR.status === 'fulfilled' && crowdR.value) || (saved?.crowdOn === todayKey() ? saved.crowd : {}),
      crowdOn: crowdR.status === 'fulfilled' && crowdR.value ? todayKey() : (saved?.crowdOn ?? todayKey()),
      model: x.model && typeof x.model === 'object' ? modelFromRows(x.model) : (saved?.model ?? {}),
      fetchedAt,
      checkedAt,
    }
    writeSavedSpotList(data)
    setState({ status: 'ready', data, stale: !fresh(data) || isOld(data), refreshing: false })
  }, [])

  useEffect(() => {
    void load()
    return () => controller.current?.abort()
  }, [load])

  // Same rhythm as a spot's forecast: refresh when older than 30 min or the hour moved on,
  // checked every 5 min while visible, and when back online.
  const fetchedAt = state.status === 'ready' ? state.data.fetchedAt : 0
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return
      const saved = readSavedSpotList()
      if (!saved || !fresh(saved)) void load()
    }
    const onOnline = () => void load()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', onOnline)
    const timer = setInterval(check, CHECK_EVERY_MS)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', onOnline)
      clearInterval(timer)
    }
  }, [fetchedAt, load])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    void load()
  }, [load])

  return { state, retry }
}
