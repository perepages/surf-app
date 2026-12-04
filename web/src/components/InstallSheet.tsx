// "Put it on your phone" bottom sheet: the written steps for browsers that can't open an install
// dialog themselves (iPhone/iPad: Share > Add to Home Screen; Firefox & co.: the browser menu).

import { AnimatePresence, m } from 'framer-motion'
import { GrabBar, useSheetDrag } from './SheetDrag'
import { useEffect, useRef } from 'react'
import { useLang } from '../spot/strings'
import { IconShare } from '../spot/Icons'

interface Props {
  open: boolean
  ios: boolean
  onClose: () => void
}

export function InstallSheet(props: Props) {
  return <AnimatePresence>{props.open && <Sheet {...props} />}</AnimatePresence>
}

function Sheet({ ios, onClose }: Props) {
  const [, page] = useLang()
  const t = page.install
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    heading.current?.focus()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
      opener?.focus()
    }
  }, [onClose])

  const steps = ios ? t.ios : t.android
  const drag = useSheetDrag(onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <m.div className="absolute inset-0 bg-abyss/75" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
      <m.div
        {...drag.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        className="relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-y-auto rounded-t-3xl border-t border-kelp bg-deep"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 380, damping: 38 }}
      >
        <GrabBar />
        <div {...drag.handle} className="flex items-center justify-between px-5 pt-2 pb-2 sm:px-8">
          <h2 id="install-title" ref={heading} tabIndex={-1} className="font-display text-3xl font-extrabold outline-none">
            {t.title}
          </h2>
          <button type="button" onClick={onClose} className="ux-hit rounded-full px-3 py-1.5 font-semibold text-foam hover:bg-card">
            {t.done}
          </button>
        </div>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8">
          <p className="max-w-[46ch] text-sm text-mist">{t.lead}</p>
          <ol className="flex flex-col gap-3">
            {steps.map((s, i) => (
              <li key={i} className="flex items-start gap-3 rounded-2xl border border-line px-4 py-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-card font-mono text-sm text-foam" aria-hidden>
                  {i === 0 && ios ? <IconShare size={16} /> : i + 1}
                </span>
                <span className="pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
        </div>
      </m.div>
    </div>
  )
}
