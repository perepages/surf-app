// /admin "Free plan" numbers: shapes the database's usage_summary() (read through admin_usage(),
// migration 25: admins only) into what the panel shows. Same limits as jobs/usage_check.py.
// (Moved here from the old api/admin.ts: no server-side code or secret key is needed any more.)

const isoDay = (d: Date) => d.toISOString().slice(0, 10)

/** Free-plan limits, checked 2026-11-26 on supabase.com/pricing, open-meteo.com/en/pricing and
 *  vercel.com/docs/plans/hobby. Same numbers in jobs/usage_check.py (nightly email alert). */
export const FREE_LIMITS = {
  dbBytes: 500e6, // Supabase: 500 MB database (over it: requests answer HTTP 402)
  storageBytes: 1e9, // Supabase: 1 GB file storage
  openMeteoPerDay: 10_000, // Open-Meteo non-commercial: 10,000 calls/day (also 5,000/h, 600/min), per IP
}
/** Warn from this share of a limit. */
export const ALERT_AT = 0.8

export interface UsageRow {
  measured_at: string
  db_bytes: number
  tables: { name: string; bytes: number; rows_estimate: number }[]
  storage: { bucket: string; files: number; bytes: number }[]
  api_calls: { day: string; service: string; calls: number; requests: number }[]
}

export function shapeUsage(u: UsageRow) {
  const storageBytes = u.storage.reduce((s, b) => s + b.bytes, 0)
  const today = isoDay(new Date())
  const om = u.api_calls.filter((a) => a.service === 'open-meteo')
  const omToday = om.find((a) => a.day === today)?.calls ?? 0
  const omMax = om.reduce((m, a) => Math.max(m, a.calls), 0)
  const metric = (key: string, label: string, used: number, limit: number, unit: 'bytes' | 'calls', note: string) => ({
    key,
    label,
    used,
    limit,
    unit,
    share: limit > 0 ? used / limit : 0,
    alert: limit > 0 && used / limit >= ALERT_AT,
    note,
  })
  return {
    measuredAt: u.measured_at,
    alertAt: ALERT_AT,
    metrics: [
      metric('db', 'Supabase database', u.db_bytes, FREE_LIMITS.dbBytes, 'bytes', 'Free: 500 MB. Measured now, same way as Supabase.'),
      metric('storage', 'Supabase file storage', storageBytes, FREE_LIMITS.storageBytes, 'bytes', 'Free: 1 GB. All buckets.'),
      metric('openMeteo', 'Open-Meteo calls today', omToday, FREE_LIMITS.openMeteoPerDay, 'calls',
        `Free: 10,000 a day. Counted by our jobs with Open-Meteo’s weighting (UTC day). Busiest of the last 30 days: ${Math.round(omMax)}.`),
    ],
    tables: u.tables,
    storage: u.storage,
    apiDays: om.map(({ day, calls, requests }) => ({ day, calls, requests })),
    // Shown as "check on the dashboard": no API gives these without a broad account token.
    notReadable: [
      { label: 'Supabase egress', limit: '5 GB + 5 GB cached a month', where: 'Supabase dashboard > Organization > Usage', url: 'https://supabase.com/dashboard/org/_/usage' },
      { label: 'Vercel data transfer', limit: '100 GB a month (10 GB origin)', where: 'Vercel dashboard > Usage', url: 'https://vercel.com/dashboard' },
      { label: 'Vercel requests + functions', limit: '1,000,000 CDN requests, 1,000,000 function calls a month', where: 'Vercel dashboard > Usage', url: 'https://vercel.com/dashboard' },
    ],
  }
}

