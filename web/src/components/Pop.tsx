// Children pop once each time `on` turns true after the first render (never on
// page load, so saved favourites don't all bounce when the list appears).
import { useState, type ReactNode } from 'react'

export function Pop({ on, children, className = '' }: { on: boolean; children: ReactNode; className?: string }) {
  const [prev, setPrev] = useState(on)
  const [count, setCount] = useState(0)
  if (on !== prev) {
    setPrev(on)
    if (on) setCount((c) => c + 1)
  }
  // A new key restarts the CSS animation on every new "on".
  return (
    <span key={count} className={`inline-grid place-items-center ${on && count > 0 ? 'ux-pop' : ''} ${className}`}>
      {children}
    </span>
  )
}
