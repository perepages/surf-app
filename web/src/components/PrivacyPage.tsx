import { useState, type ReactNode } from 'react'
import { forgetDeviceId, storedDeviceId } from '../lib/ratings'
import { CONTACT_EMAIL } from '../lib/site'
import { useLang } from '../spot/strings'

/** Where people can ask for their ratings to be removed (lib/site.ts). */
const CONTACT = CONTACT_EMAIL

export function PrivacyPage() {
  const [id, setId] = useState(storedDeviceId)
  const [, t] = useLang()
  const p = t.privacy

  return (
    <main className="px-4 pt-6 pb-4 sm:px-8">
      <a href="#" className="text-mist underline underline-offset-2 hover:text-foam">
        {p.back}
      </a>
      <h1 className="mt-4 font-display text-5xl font-black">{p.title}</h1>
      <p className="mt-3 max-w-[60ch] text-lg">{p.lead}</p>

      <Section title={p.rateTitle}>
        <List items={p.rate} />
      </Section>

      <Section title={p.neverTitle}>
        <List items={p.never} />
      </Section>

      <Section title={p.countTitle}>
        <p>{p.count}</p>
      </Section>

      <Section title={p.whoTitle}>
        <p>{p.who}</p>
      </Section>

      <Section title={p.otherTitle}>
        <p>{p.other}</p>
      </Section>

      <Section title={p.phoneTitle}>
        <p>{p.phone}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-kelp px-3 py-2.5">
          <span className="text-sm text-mist">{p.deviceId}</span>
          <code className="text-sm break-all">{id ?? p.noId}</code>
          {id && (
            <button
              type="button"
              onClick={() => {
                forgetDeviceId()
                setId(null)
              }}
              className="ml-auto rounded-lg border border-kelp px-2.5 py-1 text-sm hover:border-mist"
            >
              {p.forget}
            </button>
          )}
        </div>
        <p className="mt-2 text-sm text-mist">
          {p.forgetNote}
          {CONTACT && p.contact(CONTACT)}
        </p>
      </Section>

      <Section title={p.alertsTitle}>
        <p>{p.alerts}</p>
      </Section>
    </main>
  )
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 max-w-[64ch]">
      <h2 className="mb-2 font-display text-2xl font-extrabold">{title}</h2>
      {children}
    </section>
  )
}
