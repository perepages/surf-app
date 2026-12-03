// Page footer on every screen: who we are, how to reach us, the other pages, data credit.
// The Open-Meteo credit is required word for word (licence), so it stays in English.

import { useState } from 'react'
import { CONTACT_EMAIL } from '../lib/site'
import { IconCheck, IconCopy, IconMail } from '../spot/Icons'
import { Logo } from '../spot/Logo'
import { useLang } from '../spot/strings'

export function SiteFooter() {
  const [, t] = useLang()
  const f = t.footer
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CONTACT_EMAIL)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // No clipboard (old browser / plain http): the address is on screen to select by hand.
    }
  }

  const link = 'text-mist underline-offset-4 hover:text-foam hover:underline'

  return (
    <footer className="mt-auto px-4 pt-16 pb-8 sm:px-10">
      <div className="border-t border-line pt-8">
        <div className="grid gap-8 sm:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,2fr)] sm:gap-10">
          <div>
            <Logo />
            <p className="mt-3 max-w-[34ch] text-sm leading-relaxed text-mist">{f.tagline}</p>
          </div>

          <div>
            <h2 className="text-xs font-semibold tracking-[0.12em] text-mist uppercase">{t.nav.contact}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="inline-flex min-w-0 items-center gap-2 rounded-[3px] border border-line px-3 py-2 font-semibold break-all text-foam hover:border-accent hover:text-accent"
              >
                <IconMail size={18} className="shrink-0" />
                {CONTACT_EMAIL}
              </a>
              <button
                type="button"
                onClick={copy}
                className="inline-flex items-center gap-1.5 rounded-[3px] px-2 py-2 text-sm text-mist hover:text-foam"
              >
                {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                <span aria-live="polite">{copied ? f.copied : f.copy}</span>
              </button>
            </div>
            <p className="mt-2 text-sm text-mist">{f.contactNote}</p>
          </div>

          <nav aria-label={f.pages}>
            <h2 className="text-xs font-semibold tracking-[0.12em] text-mist uppercase">{f.pages}</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm">
              <li>
                <a href="#how" className={link}>
                  {t.nav.how}
                </a>
              </li>
              <li>
                <a href="#about" className={link}>
                  {t.nav.about}
                </a>
              </li>
              <li>
                <a href="#privacy" className={link}>
                  {t.nav.privacy}
                </a>
              </li>
            </ul>
          </nav>
        </div>

        <p className="mt-8 text-xs text-mist">
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foam">
            Weather data by Open-Meteo.com
          </a>
        </p>
      </div>
    </footer>
  )
}
