// Surf-reading helpers shared by the home and spot pages: size at the beach in body words,
// five wind states, surface words, level, swell trains with their power, and the next good
// window. Presentation only: the numbers come from the forecast and the physics score.

import { angleDiff } from '../lib/geo'
import type { HourConditions } from '../lib/forecast'
import { windowFactor, type PhysicsSpot } from '../scoring/physics'
import type { Score, ScoreValue } from '../scoring/types'

// ---------------------------------------------------------------- size at the beach

/**
 * Breaking-height bands (m) and their body words (index into strings `size.words`):
 * 0 flat, 1 ankle-knee, 2 knee-thigh, 3 thigh-waist, 4 waist-chest, 5 chest-head,
 * 6 head-overhead, 7 well overhead.
 */
const BANDS: [number, number][] = [
  [0, 0.2],
  [0.2, 0.4],
  [0.4, 0.6],
  [0.6, 0.8],
  [0.8, 1.1],
  [1.1, 1.4],
  [1.4, 1.9],
  [1.9, Infinity],
]

export interface SizeBand {
  /** Index into `t.size.words`. */
  idx: number
  /** "0.6–0.8" (no unit) or "1.9+". */
  range: string
}

/** The breaking height at the beach (physics, incl. shelter and size bias) as a band. */
export function sizeBand(breaking: number | null | undefined): SizeBand | null {
  if (breaking == null || !Number.isFinite(breaking)) return null
  const idx = Math.max(0, BANDS.findIndex(([, hi]) => breaking < hi))
  const [lo, hi] = BANDS[idx]
  const f = (x: number) => (x === 0 ? '0' : x.toFixed(1))
  const range = hi === Infinity ? `${f(lo)}+` : `${f(lo)}–${f(hi)}`
  return { idx, range }
}

/** Breaking height of an hour from its score (physics features), or null. */
export const breakingOf = (score: Score | undefined | null) => score?.physics?.features.breakingHeight ?? null

// ---------------------------------------------------------------- wind

export type WindState = 'glassy' | 'offshore' | 'crossOff' | 'cross' | 'crossOn' | 'onshore'
/** For colours: helps / neutral / spoils. */
export type WindRel = 'offshore' | 'cross' | 'onshore'

/** Five wind states by angle from straight offshore (+ glassy when there's hardly any wind). */
export function windState(h: HourConditions, facing: number): { state: WindState; rel: WindRel } | null {
  if (h.windDirection == null) return null
  if (h.windSpeed != null && h.windSpeed < 5) return { state: 'glassy', rel: 'offshore' }
  const fromLand = (facing + 180) % 360
  const d = angleDiff(h.windDirection, fromLand)
  if (d <= 30) return { state: 'offshore', rel: 'offshore' }
  if (d <= 67.5) return { state: 'crossOff', rel: 'offshore' }
  if (d <= 112.5) return { state: 'cross', rel: 'cross' }
  if (d <= 150) return { state: 'crossOn', rel: 'onshore' }
  return { state: 'onshore', rel: 'onshore' }
}

// ---------------------------------------------------------------- surface + level

/** Surface word index (strings `surface`): 0 blown out .. 4 glassy, from the Shape score. */
export function surfaceIdx(shape: number | null | undefined): number | null {
  if (shape == null) return null
  return shape >= 4.5 ? 4 : shape >= 3.6 ? 3 : shape >= 2.6 ? 2 : shape >= 1.6 ? 1 : 0
}

export type Level = 'beginner' | 'intermediate' | 'experienced'

/** Who the waves suit, from the breaking height (null when too small to matter). */
export function levelOf(breaking: number | null): Level | null {
  if (breaking == null || breaking < 0.3) return null
  if (breaking < 0.8) return 'beginner'
  if (breaking < 1.5) return 'intermediate'
  return 'experienced'
}

// ---------------------------------------------------------------- swell trains

export interface Train {
  kind: 'swell' | 'secondary' | 'wind'
  height: number
  period: number
  direction: number | null
  /** Deep-water wave power, kW per metre of wave front (0.49 x H² x T). */
  power: number
  /** Share of all trains' power, 0..1. */
  share: number
  /** How much of it reaches this beach: 'open' >= 0.9, 'part' >= 0.3, else 'blocked'. */
  reach: 'open' | 'part' | 'blocked'
}

export function trainsOf(h: HourConditions, spot: PhysicsSpot): Train[] {
  const raw: [Train['kind'], number | null | undefined, number | null | undefined, number | null | undefined][] = [
    ['swell', h.swellHeight, h.swellPeriod, h.swellDirection],
    ['secondary', h.secondarySwellHeight, h.secondarySwellPeriod, h.secondarySwellDirection],
    ['wind', h.windWaveHeight, h.windWavePeriod, h.windWaveDirection],
  ]
  const list = raw
    .filter(([, hgt, per]) => hgt != null && per != null && hgt >= 0.05)
    .map(([kind, hgt, per, dir]) => {
      const wf = windowFactor(dir ?? null, spot)
      return {
        kind,
        height: hgt!,
        period: per!,
        direction: dir ?? null,
        power: 0.49 * hgt! * hgt! * per!,
        share: 0,
        reach: (wf >= 0.9 ? 'open' : wf >= 0.3 ? 'part' : 'blocked') as Train['reach'],
      }
    })
  const total = list.reduce((a, x) => a + x.power, 0)
  for (const x of list) x.share = total > 0 ? x.power / total : 0
  return list
}

// ---------------------------------------------------------------- windows

export interface Window {
  best: ScoreValue
  start: HourConditions
  end: HourConditions
}

/** Highest score among daylight `hours`, and the first run of hours that has it. */
export function bestWindow(hours: HourConditions[], valueOf: (h: HourConditions) => ScoreValue): Window | null {
  if (!hours.length) return null
  const vals = hours.map(valueOf)
  const best = Math.max(...vals) as ScoreValue
  const i0 = vals.indexOf(best)
  let i1 = i0
  while (i1 + 1 < hours.length && vals[i1 + 1] === best && hours[i1 + 1].time - hours[i1].time === 3600) i1++
  return { best, start: hours[i0], end: hours[i1] }
}

/** The first daylight run from `from` on with a score of at least `min` (3 = GO), or null. */
export function nextGoodWindow(hours: HourConditions[], valueOf: (h: HourConditions) => ScoreValue, from: number, min = 3): Window | null {
  const light = hours.filter((h) => h.isDay && h.time + 3600 > from)
  const i0 = light.findIndex((h) => valueOf(h) >= min)
  if (i0 < 0) return null
  let i1 = i0
  let best = valueOf(light[i0])
  while (i1 + 1 < light.length && valueOf(light[i1 + 1]) >= min && light[i1 + 1].time - light[i1].time === 3600) {
    i1++
    best = Math.max(best, valueOf(light[i1])) as ScoreValue
  }
  return { best, start: light[i0], end: light[i1] }
}
