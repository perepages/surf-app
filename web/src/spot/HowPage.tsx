// "#how": how to use the app (score, reading a spot, hour grid, wind words, rating, settings,
// installing), in the page language. Blue theme, same frame as the About page.

import { useEffect, type ReactNode } from 'react'
import { SCORE_CLASS, SCORE_WORD } from '../components/ScoreChip'
import { WindArrow } from '../components/Glyphs'
import { linkClick } from '../lib/route'
import type { ScoreValue } from '../scoring/types'
import { IconBell, IconSliders, IconStar } from './Icons'
import { useLang } from './strings'
import { InstallButton, TopBar } from './ui'

const SCORES: ScoreValue[] = [1, 2, 3, 4, 5]
// Sample hour grid: score, breaking height, hour, wind arrow (degrees) + its colour class.
const SAMPLE: { s: ScoreValue; m: string; h: string; rot: number; wind: string; night?: boolean }[] = [
  { s: 1, m: '0.3', h: '07', rot: 0, wind: 'text-glass', night: true },
  { s: 2, m: '0.5', h: '08', rot: 0, wind: 'text-glass' },
  { s: 3, m: '0.7', h: '09', rot: 30, wind: 'text-glass' },
  { s: 3, m: '0.7', h: '10', rot: 40, wind: 'text-glass' },
  { s: 3, m: '0.8', h: '11', rot: 90, wind: 'text-sand' },
  { s: 2, m: '0.7', h: '12', rot: 100, wind: 'text-sand' },
  { s: 2, m: '0.6', h: '13', rot: 180, wind: 'text-coral-text' },
  { s: 1, m: '0.4', h: '14', rot: 190, wind: 'text-coral-text' },
]

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 border-t border-line pt-8">
      <h2 className="font-display text-[30px] leading-none font-extrabold uppercase">{title}</h2>
      <div className="mt-4 flex flex-col gap-4 leading-relaxed">{children}</div>
    </section>
  )
}

const Num = ({ n }: { n: number }) => (
  <span className="font-display text-[30px] leading-none font-extrabold text-accent tabular-nums">{n}</span>
)

// Small numbered marker tying the sample card to the explanations under it.
const Mark = ({ n }: { n: number }) => (
  <span className="mr-1.5 inline-grid size-5 shrink-0 translate-y-[-2px] place-items-center rounded-full bg-accent align-middle font-sans text-[11px] font-bold text-[var(--on-solid)]" aria-hidden>
    {n}
  </span>
)

export function HowPage() {
  const [, t] = useLang()
  const h = t.how
  useEffect(() => {
    document.title = h.title
  }, [h.title])

  const sections: [string, string][] = [
    ['how-score', h.scoreTitle],
    ['how-read', h.readTitle],
    ['how-hours', h.hourTitle],
    ['how-wind', h.windTitle],
    ['how-rate', h.rateTitle],
    ['how-yours', h.yoursTitle],
    ['how-phone', h.phoneTitle],
  ]
  // In-page links: scroll without touching the address (the hash keeps "#how").
  const jump = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-4 sm:px-10 sm:pt-6">
      <TopBar current={null} page="how" />
      <main className="mt-10 grid gap-10 sm:mt-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <h1 className="font-display text-[52px] leading-[0.9] font-extrabold uppercase sm:text-[80px]">{h.title}</h1>
          <p className="mt-6 max-w-[40ch] text-lg leading-relaxed text-stone2">{h.lead}</p>
          <nav aria-label={h.contents} className="mt-8">
            <p className="text-xs font-semibold tracking-[0.12em] text-mist uppercase">{h.contents}</p>
            <ul className="mt-2 flex flex-col">
              {sections.map(([id, title]) => (
                <li key={id}>
                  <a href={`#${id}`} onClick={jump(id)} className="flex min-h-10 items-center hover:text-accent">
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="flex min-w-0 flex-col gap-10 pb-6">
          <Section id="how-score" title={h.scoreTitle}>
            <p>{h.scoreText}</p>
            <ul className="flex flex-col gap-2">
              {SCORES.map((s) => (
                <li key={s} className="flex items-center gap-3">
                  <span className={`grid size-11 shrink-0 place-items-center rounded-[3px] font-display text-2xl font-extrabold ${SCORE_CLASS[s]}`}>{s}</span>
                  <span className="w-14 shrink-0 text-sm font-bold tracking-wide">{SCORE_WORD[s].word}</span>
                  <span className="text-stone2">{h.scores[s]}</span>
                </li>
              ))}
            </ul>
            <p className="text-stone2">
              <span className="mr-1.5 inline-flex items-center rounded-full border-[1.5px] border-sand px-2.5 py-0.5 text-xs font-semibold text-sand">
                {t.aiCorrected}
              </span>
              {h.aiNote}
            </p>
          </Section>

          <Section id="how-read" title={h.readTitle}>
            <div className="rounded-[4px] border border-line bg-card p-4 sm:p-5">
              <p className="text-xs font-semibold tracking-[0.12em] text-mist uppercase">{h.sampleWhen}</p>
              <p className="mt-2 flex items-start gap-1 font-display text-[40px] leading-[0.95] font-extrabold uppercase">
                <Mark n={1} />
                <span>
                  <span className="text-foam">{t.worth}</span> <span className="text-accent">{t.goAt('10:00')}</span>
                </span>
              </p>
              <p className="mt-3 flex items-center gap-2">
                <span className={`rounded-[3px] px-2 py-0.5 font-bold ${SCORE_CLASS[3]}`}>3 / 5</span>
                <span className="font-semibold">{t.scale[3]}</span>
              </p>
              <p className="mt-2 text-stone2">
                <Mark n={2} />
                {h.sampleSize}
              </p>
              <p className="mt-2 text-sm text-mist">
                <Mark n={3} />
                {h.callouts[2][0]}: Sitges · 4/5
              </p>
            </div>
            <ol className="flex flex-col gap-3">
              {h.callouts.map(([name, text], i) => (
                <li key={i} className="flex gap-4">
                  <Num n={i + 1} />
                  <p>
                    <strong>{name}</strong> {text}
                  </p>
                </li>
              ))}
            </ol>
          </Section>

          <Section id="how-hours" title={h.hourTitle}>
            <p>{h.hourText}</p>
            <div className="rounded-[4px] border border-line bg-card p-3" aria-hidden>
              <table className="w-full border-separate border-spacing-x-1 text-center text-xs tabular-nums">
                <tbody>
                  <tr>
                    <th className="pr-2 text-left font-medium whitespace-nowrap text-mist">{t.hourRows.score}</th>
                    {SAMPLE.map((c) => (
                      <td key={c.h} className="h-16 align-bottom">
                        <div className={`relative mx-auto w-full rounded-[3px] ${SCORE_CLASS[c.s]}`} style={{ height: `${c.s * 20}%` }}>
                          {c.night && <span className="night-hatch absolute inset-0 rounded-[3px]" />}
                        </div>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="pr-2 text-left font-medium whitespace-nowrap text-mist">{t.hourRows.waves}</th>
                    {SAMPLE.map((c) => (
                      <td key={c.h} className="pt-1.5">{c.m}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="pr-2 text-left font-medium whitespace-nowrap text-mist">{t.hourRows.hour}</th>
                    {SAMPLE.map((c) => (
                      <td key={c.h} className={`pt-1 font-semibold ${c.h === '09' ? 'text-accent' : ''}`}>{c.h}</td>
                    ))}
                  </tr>
                  <tr>
                    <th className="pr-2 text-left font-medium whitespace-nowrap text-mist">{t.hourRows.wind}</th>
                    {SAMPLE.map((c) => (
                      <td key={c.h} className={`pt-1 ${c.wind}`}>
                        <WindArrow rotate={c.rot} size={14} className="mx-auto" />
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-2 text-stone2">
              {h.hourNotes.map((n, i) => (
                <li key={i} className="border-l-2 border-accent pl-4">
                  {n}
                </li>
              ))}
            </ul>
          </Section>

          <Section id="how-wind" title={h.windTitle}>
            <p>{h.windText}</p>
            <dl className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['offshore', 'text-glass'],
                  ['cross', 'text-sand'],
                  ['onshore', 'text-coral-text'],
                  ['glassy', 'text-foam'],
                ] as const
              ).map(([k, cls]) => (
                <div key={k} className="rounded-[4px] border border-line bg-card p-4">
                  <dt className={`font-display text-xl font-extrabold uppercase ${cls}`}>{t.wind5[k]}</dt>
                  <dd className="mt-1 text-stone2">{h.winds[k]}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="how-rate" title={h.rateTitle}>
            <p>{h.rateText}</p>
            <ol className="flex flex-col gap-3">
              {h.rateSteps.map((step, i) => (
                <li key={i} className="flex gap-4">
                  <Num n={i + 1} />
                  <p>{step}</p>
                </li>
              ))}
            </ol>
            <ul className="flex flex-col gap-2 text-stone2">
              {h.rateNotes.map((n, i) => (
                <li key={i} className="border-l-2 border-accent pl-4">
                  {n}
                </li>
              ))}
            </ul>
          </Section>

          <Section id="how-yours" title={h.yoursTitle}>
            <dl className="flex flex-col gap-4">
              {(
                [
                  [<IconSliders key="i" size={18} />, t.yourSurf, h.yourSurf],
                  [<IconBell key="i" size={18} />, t.alertMe, h.alert],
                  [<IconStar key="i" size={18} />, t.save, h.save],
                  [null, h.moreName, h.more],
                ] as const
              ).map(([icon, name, text]) => (
                <div key={name} className="flex gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-[3px] border border-line text-accent" aria-hidden>
                    {icon ?? '7'}
                  </span>
                  <div>
                    <dt className="font-semibold">{name}</dt>
                    <dd className="text-stone2">{text}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="how-phone" title={h.phoneTitle}>
            <dl className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['iPhone', h.iphone],
                  ['Android', h.android],
                ] as const
              ).map(([name, text]) => (
                <div key={name} className="rounded-[4px] border border-line bg-card p-4">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="mt-1 text-stone2">{text}</dd>
                </div>
              ))}
            </dl>
            <p className="text-stone2">{h.offline}</p>
            <p className="mt-2 flex flex-wrap gap-x-6 gap-y-3">
              <InstallButton variant="solid" />
              <a href="/" onClick={linkClick} className="inline-flex min-h-11 items-center rounded-[2px] bg-foam px-5 font-semibold text-[var(--on-solid)]">
                {h.open}
              </a>
              <a href="#about" className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-accent">
                {t.about.title}
              </a>
            </p>
          </Section>
        </div>
      </main>
    </div>
  )
}
