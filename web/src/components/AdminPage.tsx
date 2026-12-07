import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { adminRpc, sendLink, SignedOut, signOut, takeSessionFromUrl } from '../lib/adminAuth'
import { shapeUsage, type UsageRow } from '../lib/adminUsage'
import { AdminRatingRow, type AdminRating } from './AdminRatingRow'
import { UsagePanel, type Usage } from './AdminUsage'

// /admin: free-plan usage, visit counts and the latest ratings, with a button to hide spam.
// Sign-in: Supabase Auth email link (lib/adminAuth.ts), only for accounts in the database's
// `admins` table. Every action is a database function that checks is_admin() itself and logs
// hide/show with the admin's id (admin_log, migration 25). No password, no secret key in Vercel.

const TZ = 'Europe/Madrid' // shown times; the counts themselves are per UTC day

interface Day {
  day: string
  visits: number
  appVisits: number
  installs: number
  ratings: number
  hidden: number
}
interface Summary {
  days: Day[]
  latest: AdminRating[]
  ratingsCapped?: boolean
}

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  )
const dayLabel = (day: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${day}T00:00:00Z`))

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

export default function AdminPage() {
  const [email, setEmail] = useState('')
  const [who, setWho] = useState<string | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  const [linkSent, setLinkSent] = useState(false)
  const [data, setData] = useState<Summary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [usage, setUsage] = useState<Usage | null>(null)
  const [usageError, setUsageError] = useState<string | null>(null)

  const fail = (err: unknown) => {
    if (err instanceof SignedOut) setSignedIn(false)
    setError(message(err))
  }

  const load = async () => {
    setBusy(true)
    setError(null)
    try {
      setData(await adminRpc<Summary>('admin_summary'))
      // Separate call: a slow query must not block the rest of the page.
      adminRpc<UsageRow>('admin_usage')
        .then((u) => {
          setUsage(shapeUsage(u))
          setUsageError(null)
        })
        .catch((err: unknown) => setUsageError(message(err)))
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  // Coming back from the email link (or a reload in the same tab).
  useEffect(() => {
    const { session, error: linkError } = takeSessionFromUrl()
    if (linkError) setError(linkError)
    if (session) {
      setSignedIn(true)
      setWho(session.email)
      void load()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSend = async (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return
    setBusy(true)
    setError(null)
    try {
      await sendLink(email)
      setLinkSent(true)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  const lock = () => {
    void signOut()
    setSignedIn(false)
    setWho(null)
    setData(null)
    setError(null)
    setUsage(null)
    setUsageError(null)
    setLinkSent(false)
  }

  const setHidden = async (id: number, hidden: boolean) => {
    setError(null)
    try {
      await adminRpc('admin_set_hidden', { p_id: id, p_hidden: hidden })
      // Update this row right away, then refresh the counts.
      setData((d) => d && { ...d, latest: d.latest.map((r) => (r.id === id ? { ...r, hidden } : r)) })
      void load()
    } catch (err) {
      fail(err)
    }
  }

  if (!signedIn) {
    return (
      <main className="mx-auto max-w-md px-4 pt-16 pb-10">
        <h1 className="font-display text-5xl font-black">Admin</h1>
        {linkSent ? (
          <p role="status" className="mt-6 text-mist">
            If this address belongs to the admin account, a sign-in link is on its way. Open it on this device; it
            brings you back here.
          </p>
        ) : (
          <form onSubmit={onSend} className="mt-6 flex flex-col gap-3">
            <label htmlFor="admin-email" className="text-mist">
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-lg border border-kelp bg-deep px-3 py-2.5 text-foam outline-none focus:border-glass"
            />
            <button
              type="submit"
              disabled={busy || !email.trim()}
              className="rounded-lg bg-foam px-4 py-2.5 font-semibold text-abyss hover:bg-glass disabled:opacity-50"
            >
              {busy ? 'Sending…' : 'Email me a sign-in link'}
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-3 text-coral">
            {error}
          </p>
        )}
        <a href="/" className="mt-8 inline-block text-sm text-mist underline underline-offset-2 hover:text-foam">
          Back to the forecast
        </a>
      </main>
    )
  }

  const days = data?.days ?? []
  const sum = (n: number, f: (d: Day) => number) => days.slice(0, n).reduce((a, d) => a + f(d), 0)
  const maxVisits = Math.max(1, ...days.map((d) => d.visits + d.appVisits))

  return (
    <main className="mx-auto max-w-4xl px-4 pt-6 pb-10 sm:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto font-display text-5xl font-black">Admin</h1>
        <button type="button" onClick={() => void load()} disabled={busy} className="rounded-lg border border-kelp px-3 py-1.5 hover:border-mist disabled:opacity-50">
          {busy ? 'Loading…' : 'Refresh'}
        </button>
        {who && <span className="text-sm text-mist">{who}</span>}
        <button type="button" onClick={lock} className="rounded-lg border border-kelp px-3 py-1.5 hover:border-mist">
          Sign out
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-coral">
          {error}
        </p>
      )}

      <Section title="Free plan">
        <UsagePanel usage={usage} error={usageError} />
      </Section>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat title="Visits, 7 days" value={sum(7, (d) => d.visits + d.appVisits)} note={`${sum(30, (d) => d.visits + d.appVisits)} in 30 days`} />
        <Stat title="From installed app, 7 days" value={sum(7, (d) => d.appVisits)} note={`${sum(30, (d) => d.appVisits)} in 30 days`} />
        <Stat title="Installs, 7 days" value={sum(7, (d) => d.installs)} note={`${sum(30, (d) => d.installs)} in 30 days`} />
        <Stat title="Ratings, 7 days" value={sum(7, (d) => d.ratings)} note={`${sum(30, (d) => d.ratings)} in 30 days`} />
      </div>
      <p className="mt-2 text-sm text-mist">
        Visits = app opens (a reload counts again), counted only on the live site. Installs are reported by Chrome, Edge
        and Android only, never by iPhone. Hidden ratings aren’t counted.
      </p>
      {data?.ratingsCapped && (
        <p role="status" className="mt-2 text-sand">
          Over 1000 ratings in 30 days: the ratings numbers stop there and are too low.
        </p>
      )}

      <Section title="Last 30 days">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left tabular-nums">
            <thead className="text-sm text-mist">
              <tr>
                <th className="py-1.5 pr-3 font-normal">Day (UTC)</th>
                <th className="py-1.5 pr-3 font-normal">Visits</th>
                <th className="w-1/4 py-1.5 pr-3 font-normal" aria-hidden />
                <th className="py-1.5 pr-3 font-normal">Installed app</th>
                <th className="py-1.5 pr-3 font-normal">Installs</th>
                <th className="py-1.5 pr-3 font-normal">Ratings</th>
                <th className="py-1.5 font-normal">Hidden</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-t border-deep">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{dayLabel(d.day)}</td>
                  <td className="py-1.5 pr-3">{d.visits + d.appVisits}</td>
                  <td className="py-1.5 pr-3" aria-hidden>
                    <div className="h-2 rounded-full bg-s3" style={{ width: `${((d.visits + d.appVisits) / maxVisits) * 100}%` }} />
                  </td>
                  <td className="py-1.5 pr-3">{d.appVisits}</td>
                  <td className="py-1.5 pr-3">{d.installs}</td>
                  <td className="py-1.5 pr-3 font-semibold">{d.ratings}</td>
                  <td className="py-1.5 text-mist">{d.hidden || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={`Latest ${data?.latest.length ?? 0} ratings`}>
        {data?.latest.length === 0 && <p className="text-mist">No ratings yet.</p>}
        {data?.latest.length ? <p className="mb-3 text-sm text-mist">Click any rating to expand its stored forecast, weather, buoy and cam context.</p> : null}
        <ul className="space-y-3">
          {data?.latest.map((r) => (
            <AdminRatingRow key={r.id} rating={r} onToggleHidden={(id, h) => void setHidden(id, h)} formatWhen={when} />
          ))}
        </ul>
      </Section>
    </main>
  )
}

function Stat({ title, value, note }: { title: string; value: number; note: string }) {
  return (
    <div className="rounded-xl border border-kelp p-3">
      <p className="text-sm text-mist">{title}</p>
      <p className="font-display text-4xl font-extrabold tabular-nums">{value}</p>
      <p className="text-xs text-mist">{note}</p>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 font-display text-2xl font-extrabold">{title}</h2>
      {children}
    </section>
  )
}
