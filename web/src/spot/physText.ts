// The physics score's own sentences (safety warnings, "why the waves are messy", wetsuit) in the
// page language. physics.ts keeps its English text (it must match jobs/physics.py word for word);
// this file says the same things from the numbers it returns alongside.

import { fmt, type MessInfo, type Warning } from '../scoring/physics'
import type { Strings } from './strings'

export function warningText(t: Strings, w: Warning): string {
  const p = t.phys
  switch (w.kind) {
    case 'thunder':
      return p.thunder
    case 'water_quality':
      return w.mm != null ? p.waterQuality(fmt(w.mm, 0)) : w.text
    case 'rip':
      return p.rip
    case 'too_big':
      return w.height != null && w.limit != null ? p.tooBig(fmt(w.height, 1), fmt(w.limit, 1)) : w.text
    default:
      return w.text
  }
}

export function messLine(t: Strings, m: MessInfo): string {
  const p = t.phys
  const what = p.trains[m.part] ?? m.part
  const from = p.from(m.from)
  if (m.kind === 'against') return p.against(what, from, m.main)
  if (m.kind === 'wind') return p.windOnTop(from, m.main)
  return p.crossing(what, from, m.main, fmt(m.angle, 0))
}

export const wetsuitIn = (t: Strings, w: string | null) => (w == null ? null : (t.phys.wetsuit[w] ?? w))
