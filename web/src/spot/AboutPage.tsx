// "#about": what MeridianSwell is and how it works, in the page language. Green theme.

import { useEffect } from 'react'
import { linkClick } from '../lib/route'
import { CONTACT_EMAIL } from '../lib/site'
import { useLang } from './strings'
import { TopBar } from './ui'

export function AboutPage() {
  const [, t] = useLang()
  const a = t.about
  useEffect(() => {
    document.title = `${a.title}`
  }, [a.title])
  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-4 sm:px-10 sm:pt-6">
      <TopBar current={null} page="about" />
      <main className="mt-10 grid gap-10 sm:mt-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
        <div>
          <h1 className="font-display text-[56px] leading-[0.9] font-extrabold uppercase sm:text-[88px]">{a.title}</h1>
          <p className="mt-6 max-w-[40ch] text-lg leading-relaxed text-stone2">{a.lead}</p>
        </div>
        <div className="flex flex-col gap-10">
          <section>
            <h2 className="font-display text-[30px] leading-none font-extrabold uppercase">{a.howTitle}</h2>
            <ol className="mt-5 flex flex-col gap-4">
              {a.steps.map((step, i) => (
                <li key={i} className="flex gap-4">
                  <span className="font-display text-[34px] leading-none font-extrabold text-accent">{i + 1}</span>
                  <p className="leading-relaxed">{step}</p>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h2 className="font-display text-[30px] leading-none font-extrabold uppercase">{a.principlesTitle}</h2>
            <ul className="mt-5 flex flex-col gap-3">
              {a.principles.map((p, i) => (
                <li key={i} className="border-l-2 border-accent pl-4 leading-relaxed">
                  {p}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="font-display text-[30px] leading-none font-extrabold uppercase">{a.contactTitle}</h2>
            <p className="mt-4 leading-relaxed text-stone2">
              {a.contact}{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="break-all text-foam underline underline-offset-4 hover:text-accent">
                {CONTACT_EMAIL}
              </a>
            </p>
          </section>
          <section>
            <h2 className="font-display text-[30px] leading-none font-extrabold uppercase">{a.creditsTitle}</h2>
            <p className="mt-4 leading-relaxed text-stone2">{a.credits}</p>
            <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
              <a href="#privacy" className="underline underline-offset-4 hover:text-accent">
                {a.privacy}
              </a>
              <a href="/" onClick={linkClick} className="underline underline-offset-4 hover:text-accent">
                {a.back}
              </a>
            </p>
          </section>
        </div>
      </main>
    </div>
  )
}
