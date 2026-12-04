// Swipe a bottom sheet down to close it. Only the grab bar + header start a
// drag, so the sheet's own content still scrolls normally.
import { useDragControls, type PanInfo } from 'framer-motion'
import type { PointerEvent } from 'react'

const CLOSE_AFTER_PX = 110
const CLOSE_SPEED = 600

export function useSheetDrag(onClose: () => void) {
  const controls = useDragControls()
  return {
    sheet: {
      drag: 'y' as const,
      dragControls: controls,
      dragListener: false,
      dragConstraints: { top: 0, bottom: 0 },
      dragElastic: { top: 0, bottom: 0.7 },
      onDragEnd: (_: unknown, info: PanInfo) => {
        if (info.offset.y > CLOSE_AFTER_PX || info.velocity.y > CLOSE_SPEED) onClose()
      },
    },
    handle: {
      onPointerDown: (e: PointerEvent) => controls.start(e),
      style: { touchAction: 'none' as const },
    },
  }
}

/** The visible grab bar, like the sheets in other phone apps. */
export function GrabBar() {
  return (
    <div className="flex cursor-grab justify-center pt-2.5" aria-hidden>
      <span className="h-1 w-10 rounded-full bg-line" />
    </div>
  )
}
