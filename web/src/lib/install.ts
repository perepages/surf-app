// "Install app" button. Chrome, Edge and Samsung Internet (Android and desktop) fire
// `beforeinstallprompt` when the site can be installed: we keep the event and open the browser's
// own install dialog from the user's tap. iPhone/iPad never fire it: the button shows the
// Share > Add to Home Screen steps instead. Other Android browsers (Firefox, or Chrome after the
// dialog was dismissed): the steps for their menu. No button when the app is already open from
// its icon, right after an install, or on desktops without the event (Safari, Firefox).
//
// Imported from main.tsx so the listener exists before the event fires (it can come early).

import { useEffect, useState } from 'react'
import { isIos, isStandalone } from './push'

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallMode = 'prompt' | 'ios' | 'android' | null

let deferred: InstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((f) => f())

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // no mini-infobar: our button asks instead
    deferred = e as InstallPromptEvent
    changed()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    deferred = null
    changed()
  })
}

const isAndroid = () => /Android/i.test(navigator.userAgent)

export function installMode(): InstallMode {
  if (installed || isStandalone()) return null
  if (deferred) return 'prompt'
  if (isIos()) return 'ios'
  if (isAndroid()) return 'android'
  return null
}

/** How this browser can install the app right now (null = no button). */
export function useInstallMode(): InstallMode {
  const [mode, setMode] = useState(installMode)
  useEffect(() => {
    const update = () => setMode(installMode())
    listeners.add(update)
    update()
    return () => {
      listeners.delete(update)
    }
  }, [])
  return mode
}

/** Opens the browser's install dialog (only in mode 'prompt'). The event can be used once. */
export async function promptInstall(): Promise<void> {
  const e = deferred
  if (!e) return
  deferred = null
  try {
    await e.prompt()
    if ((await e.userChoice).outcome === 'accepted') installed = true
  } catch {
    // The browser refused (e.g. already shown): the button falls back to the written steps.
  }
  changed()
}
