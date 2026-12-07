import { useState, type ReactNode } from 'react'
import { CROWDS, SURFACES, WAVE_SIZES } from '../lib/ratings'
import { SCORE_CLASS } from './ScoreChip'

export interface AdminForecastShown {
  valid_at?: string
  fetched_at?: string
  past_at_fetch?: boolean
  timezone?: string
  marine_model?: string
  beach_orientation?: number
  conditions?: Record<string, number | boolean | null | undefined>
  score?: {
    value?: number
    label?: string
    reason?: string
    source?: string
    model_version?: string | null
    engine?: string
    waves?: number | null
    shape?: number | null
    comfort?: number | null
  }
  // past_session fields
  kind?: string
  note?: string
  provider?: string
  seen_at?: string
  hours_count?: number
  files?: unknown
}

export interface AdminWeatherMeasured {
  wind_kmh?: number | null
  wind_dir?: number | null
  gust_kmh?: number | null
  rain_mm?: number | null
  rain_24h_mm?: number | null
  temp_c?: number | null
  humidity_pct?: number | null
  sun_wm2?: number | null
  wind_station?: string | null
  weather_station?: string | null
  readings?: number | null
  measured_at?: string | null
}

export interface AdminBuoy {
  buoy_id: string
  observed_at: string
  wave_height: number | null
  wave_period: number | null
  wave_direction: number | null
  wind_speed: number | null
  wind_direction: number | null
}

export interface AdminCam {
  taken_at: string
  crowd_water: number | null
  crowd_beach: number | null
  quality: string | null
}

export interface AdminRating {
  id: number
  spot_id: string
  spot_name?: string | null
  surfed_at: string
  created_at: string
  overall: number
  wave_size: string | null
  surface: string | null
  crowd: string | null
  comment: string | null
  source: string
  device: string | null
  device_ratings?: number | null
  device_hidden?: number | null
  near_beach: boolean | null
  weather_problem?: boolean | null
  app_version: string | null
  hidden: boolean
  hidden_at?: string | null
  forecast_shown?: AdminForecastShown | null
  weather_measured?: AdminWeatherMeasured | null
  buoy?: AdminBuoy | null
  cam?: AdminCam | null
}

const SCORE_BG = SCORE_CLASS as Record<number, string>
const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

const labelOf = (items: readonly { id: string; label: string }[], id: string | null) =>
  id ? (items.find((i) => i.id === id)?.label ?? id) : null

const num = (v: unknown, digits = 1): string | null =>
  typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : null

const deg = (v: unknown): string | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  const d = ((Math.round(v) % 360) + 360) % 360
  return `${DIRS[Math.round(d / 22.5) % 16]} (${d}°)`
}

function durationText(seconds: number): string {
  const abs = Math.abs(Math.round(seconds))
  if (abs < 60) return `${abs}s`
  const mins = Math.round(abs / 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

function submitDelay(surfedAt: string, createdAt: string): string | null {
  const s = Date.parse(surfedAt)
  const c = Date.parse(createdAt)
  if (!Number.isFinite(s) || !Number.isFinite(c)) return null
  const diff = (c - s) / 1000
  if (Math.abs(diff) < 1) return 'same second'
  return diff >= 0 ? `+${durationText(diff)} after` : `${durationText(diff)} before slot`
}

function leadHours(fetchedAt?: string, validAt?: string): string | null {
  if (!fetchedAt || !validAt) return null
  const f = Date.parse(fetchedAt)
  const v = Date.parse(validAt)
  if (!Number.isFinite(f) || !Number.isFinite(v)) return null
  const h = Math.round(((v - f) / 3600_000) * 10) / 10
  return `${h >= 0 ? '+' : ''}${h}h lead`
}

function waveLine(h: unknown, p: unknown, d: unknown): string | null {
  const hs = num(h, 2)
  if (!hs) return null
  const parts = [`${hs} m`]
  const ps = num(p, 1)
  if (ps) parts.push(`${ps} s`)
  const ds = deg(d)
  if (ds) parts.push(ds)
  return parts.join(' · ')
}

function windLine(speed: unknown, dir: unknown, gusts?: unknown): string | null {
  const ss = num(speed, 1)
  if (!ss) return null
  const parts = [`${ss} km/h`]
  const gs = num(gusts, 1)
  if (gs) parts.push(`gusts ${gs}`)
  const ds = deg(dir)
  if (ds) parts.push(ds)
  return parts.join(' · ')
}

export function AdminRatingRow({
  rating: r,
  onToggleHidden,
  formatWhen,
}: {
  rating: AdminRating
  onToggleHidden: (id: number, hidden: boolean) => void
  formatWhen: (iso: string) => string
}) {
  const [open, setOpen] = useState(false)
  const fs = r.forecast_shown
  const cond = fs?.conditions
  const sc = fs?.score
  const wm = r.weather_measured
  const delay = submitDelay(r.surfed_at, r.created_at)
  const lead = leadHours(fs?.fetched_at, fs?.valid_at)

  const summaryParts = [
    labelOf(WAVE_SIZES, r.wave_size),
    labelOf(SURFACES, r.surface),
    labelOf(CROWDS, r.crowd) && `crowd: ${labelOf(CROWDS, r.crowd)}`,
    r.weather_problem === true ? 'weather problem' : r.weather_problem === false ? 'weather ok' : null,
  ].filter(Boolean)

  const deviceMeta =
    r.device &&
    `device ${r.device}…${
      r.device_ratings != null
        ? ` (${r.device_ratings} total${r.device_hidden ? `, ${r.device_hidden} hidden` : ''})`
        : ''
    }`

  return (
    <li className={`rounded-xl border border-kelp p-3 transition-colors ${open ? 'bg-deep/40' : ''} ${r.hidden ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-start gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-glass"
        >
          <span className={`grid size-11 shrink-0 place-items-center rounded-lg font-display text-2xl font-extrabold ${SCORE_BG[r.overall]}`}>
            {r.overall}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
              <span>{r.spot_name || r.spot_id}</span>
              <span className="text-mist">·</span>
              <span>Surfed {formatWhen(r.surfed_at)}</span>
              {sc?.value != null && (
                <span className="rounded bg-deep px-1.5 py-0.5 text-xs font-normal text-mist">
                  App {sc.value}/5{sc.label ? ` (${sc.label})` : ''}
                </span>
              )}
              {r.hidden && <span className="rounded bg-coral px-1.5 py-0.5 text-xs text-abyss">hidden</span>}
            </p>
            <p className="text-sm text-mist">{summaryParts.join(' · ') || 'No details'}</p>
            {r.comment && <p className="mt-1.5 break-words">“{r.comment}”</p>}
            <p className="mt-1.5 text-xs text-mist">
              #{r.id} · sent {formatWhen(r.created_at)}
              {delay && ` (${delay})`} · {r.source}
              {deviceMeta && ` · ${deviceMeta}`}
              {r.near_beach && ' · at the beach'}
              {r.app_version && ` · v${r.app_version}`}
              <span className="ml-2 text-foam/80">{open ? '▴ Hide details' : '▾ Details'}</span>
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onToggleHidden(r.id, !r.hidden)}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold ${
            r.hidden ? 'border border-kelp hover:border-mist' : 'bg-coral text-abyss hover:opacity-90'
          }`}
        >
          {r.hidden ? 'Show again' : 'Hide as spam'}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-4 border-t border-kelp pt-3 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            <DetailGroup title="Submission">
              <DetailRow label="Spot" value={`${r.spot_name || r.spot_id} (${r.spot_id})`} />
              <DetailRow label="Surfed at" value={`${formatWhen(r.surfed_at)} · ${r.surfed_at}`} />
              <DetailRow label="Sent at" value={`${formatWhen(r.created_at)}${delay ? ` (${delay})` : ''}`} />
              <DetailRow label="Source / Version" value={`${r.source}${r.app_version ? ` · v${r.app_version}` : ''}`} />
              <DetailRow
                label="Device"
                value={
                  r.device
                    ? `${r.device}…${
                        r.device_ratings != null
                          ? ` (${r.device_ratings} rating${r.device_ratings === 1 ? '' : 's'}${
                              r.device_hidden ? `, ${r.device_hidden} hidden` : ''
                            })`
                          : ''
                      }`
                    : 'None'
                }
              />
              <DetailRow label="At the beach" value={r.near_beach === true ? 'Yes (≤ 3 km)' : 'No / not checked'} />
              <DetailRow
                label="Weather problem"
                value={r.weather_problem === true ? 'Yes' : r.weather_problem === false ? 'No' : 'Not answered'}
              />
              {r.hidden && (
                <DetailRow label="Hidden at" value={r.hidden_at ? formatWhen(r.hidden_at) : 'Yes'} />
              )}
            </DetailGroup>

            <DetailGroup title="Forecast shown to surfer">
              {!fs ? (
                <p className="text-mist">No forecast snapshot stored.</p>
              ) : fs.kind ? (
                <>
                  <DetailRow label="Kind" value={fs.kind} />
                  {fs.provider && <DetailRow label="Provider" value={fs.provider} />}
                  {fs.seen_at && <DetailRow label="Seen at" value={fs.seen_at} />}
                  {fs.hours_count != null && <DetailRow label="Stored hours" value={`${fs.hours_count}`} />}
                  {fs.note && <DetailRow label="Note" value={fs.note} />}
                </>
              ) : (
                <>
                  <DetailRow
                    label="App score"
                    value={
                      sc
                        ? `${sc.value ?? '–'}/5 (${sc.label ?? '–'}) · ${sc.source ?? '–'}${
                            sc.model_version ? ` ${sc.model_version}` : ''
                          }${sc.engine ? ` · ${sc.engine}` : ''}`
                        : '–'
                    }
                  />
                  {sc && (sc.waves != null || sc.shape != null || sc.comfort != null) && (
                    <DetailRow
                      label="Subscores"
                      value={`Waves ${sc.waves ?? '–'} · Shape ${sc.shape ?? '–'} · Comfort ${sc.comfort ?? '–'}`}
                    />
                  )}
                  {sc?.reason && <DetailRow label="Reason" value={sc.reason} />}
                  <DetailRow
                    label="Forecast timing"
                    value={`${fs.past_at_fetch ? 'Past hour at fetch' : 'Live forecast'}${lead ? ` · ${lead}` : ''}${
                      fs.marine_model ? ` · ${fs.marine_model}` : ''
                    }`}
                  />
                  {cond && (
                    <>
                      <DetailRow
                        label="Waves (total)"
                        value={waveLine(cond.wave_height, cond.wave_period, cond.wave_direction) ?? '–'}
                      />
                      {waveLine(cond.swell_wave_height, cond.swell_wave_period, cond.swell_wave_direction) && (
                        <DetailRow
                          label="Primary swell"
                          value={waveLine(cond.swell_wave_height, cond.swell_wave_period, cond.swell_wave_direction)!}
                        />
                      )}
                      {typeof cond.secondary_swell_wave_height === 'number' &&
                        cond.secondary_swell_wave_height > 0 && (
                          <DetailRow
                            label="Secondary swell"
                            value={
                              waveLine(
                                cond.secondary_swell_wave_height,
                                cond.secondary_swell_wave_period,
                                cond.secondary_swell_wave_direction,
                              ) ?? '–'
                            }
                          />
                        )}
                      {typeof cond.wind_wave_height === 'number' && cond.wind_wave_height > 0 && (
                        <DetailRow
                          label="Wind wave"
                          value={
                            waveLine(cond.wind_wave_height, cond.wind_wave_period, cond.wind_wave_direction) ?? '–'
                          }
                        />
                      )}
                      <DetailRow
                        label="Wind"
                        value={windLine(cond.wind_speed, cond.wind_direction, cond.wind_gusts) ?? '–'}
                      />
                      <DetailRow
                        label="Tide / Temps"
                        value={[
                          num(cond.sea_level_height, 2) && `tide ${num(cond.sea_level_height, 2)} m`,
                          num(cond.temperature_2m, 1) && `air ${num(cond.temperature_2m, 1)} °C`,
                          num(cond.sea_surface_temperature, 1) && `sea ${num(cond.sea_surface_temperature, 1)} °C`,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '–'}
                      />
                      {(typeof cond.precipitation === 'number' || typeof cond.precipitation_probability === 'number') && (
                        <DetailRow
                          label="Rain"
                          value={`${num(cond.precipitation, 1) ?? '0.0'} mm${
                            num(cond.precipitation_probability, 0)
                              ? ` (${num(cond.precipitation_probability, 0)}% prob)`
                              : ''
                          }`}
                        />
                      )}
                    </>
                  )}
                </>
              )}
            </DetailGroup>

            <DetailGroup title="Measured station weather (Meteocat)">
              {!wm ? (
                <p className="text-mist">No station data recorded.</p>
              ) : (
                <>
                  <DetailRow
                    label="Wind"
                    value={windLine(wm.wind_kmh, wm.wind_dir, wm.gust_kmh) ?? '–'}
                  />
                  <DetailRow
                    label="Rain"
                    value={`${num(wm.rain_mm, 1) ?? '–'} mm (session) · ${num(wm.rain_24h_mm, 1) ?? '–'} mm (24h)`}
                  />
                  <DetailRow
                    label="Temp / Humidity"
                    value={[
                      num(wm.temp_c, 1) && `${num(wm.temp_c, 1)} °C`,
                      num(wm.humidity_pct, 0) && `${num(wm.humidity_pct, 0)}%`,
                      num(wm.sun_wm2, 0) && `sun ${num(wm.sun_wm2, 0)} W/m²`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '–'}
                  />
                  <DetailRow
                    label="Stations"
                    value={[
                      wm.wind_station && `wind ${wm.wind_station}`,
                      wm.weather_station && `weather ${wm.weather_station}`,
                      wm.readings != null && `${wm.readings} readings`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '–'}
                  />
                </>
              )}
            </DetailGroup>

            <DetailGroup title="Nearby buoy & cam (±90 min)">
              {r.buoy ? (
                <>
                  <DetailRow
                    label={`Buoy ${r.buoy.buoy_id}`}
                    value={`${formatWhen(r.buoy.observed_at)} · ${
                      waveLine(r.buoy.wave_height, r.buoy.wave_period, r.buoy.wave_direction) ?? 'no wave data'
                    }`}
                  />
                  {windLine(r.buoy.wind_speed, r.buoy.wind_direction) && (
                    <DetailRow label="Buoy wind" value={windLine(r.buoy.wind_speed, r.buoy.wind_direction)!} />
                  )}
                </>
              ) : (
                <DetailRow label="Buoy (PORTUS)" value="No reading within ±90 min" />
              )}
              {r.cam ? (
                <DetailRow
                  label="Cam (Windy)"
                  value={`${formatWhen(r.cam.taken_at)} · ${r.cam.crowd_water ?? '–'} in water · ${
                    r.cam.crowd_beach ?? '–'
                  } on beach · ${r.cam.quality ?? '–'}`}
                />
              ) : (
                <DetailRow label="Cam (Windy)" value="No snapshot within ±90 min" />
              )}
            </DetailGroup>
          </div>

          {(fs || wm) && (
            <details className="rounded-lg border border-kelp/70 bg-deep/60 p-2.5 text-xs">
              <summary className="cursor-pointer font-semibold text-mist hover:text-foam">Raw stored JSON</summary>
              <pre className="mt-2 max-h-72 overflow-auto font-mono text-[11px] leading-relaxed text-foam/90">
                {JSON.stringify({ forecast_shown: fs ?? null, weather_measured: wm ?? null }, null, 2)}
              </pre>
            </details>
          )}
        </div>
      )}
    </li>
  )
}

function DetailGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-kelp/70 bg-deep/30 p-3">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-mist uppercase">{title}</h3>
      <dl className="space-y-1 text-xs">{children}</dl>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-t border-kelp/30 pt-1 first:border-t-0 first:pt-0">
      <dt className="text-mist">{label}</dt>
      <dd className="text-right font-medium text-foam tabular-nums">{value}</dd>
    </div>
  )
}
