import { useCallback, useEffect, useState } from 'react'

/**
 * The fullscreen, chrome-free cast.
 *
 * The Fullscreen API is an enhancement, not the mechanism. iOS Safari will not fullscreen an
 * arbitrary element, and some embedded browsers refuse it outright, so the app hides its own chrome
 * and takes the viewport either way; the API only removes the browser's chrome on top. Because the
 * mode is ours to track, Esc works everywhere, including where the browser never entered fullscreen
 * ([#57](https://github.com/therebelrobot/patterncast/issues/57)).
 *
 * Nothing here touches the overlay, detection or calibration: the stage is the same stage, it just
 * gets more of the screen.
 */

/** How long a tap stays fresh before the controls step out of the picture. */
export const IMMERSIVE_IDLE_MS = 3_000

export interface ImmersiveControls {
  /** No tap for a moment, so the controls should get out of the way of the cloth. */
  readonly idle: boolean
  /** Enter or leave: also drives the browser's own fullscreen where it is willing. */
  toggle(): void
  /** Leave, however the person asked for it. */
  exit(): void
}

export function enterFullscreen(): void {
  if (!document.fullscreenEnabled || document.fullscreenElement) return
  // A refusal is fine: the app's own chrome is already hidden by the class.
  void document.documentElement.requestFullscreen?.().catch(() => undefined)
}

export function leaveFullscreen(): void {
  if (!document.fullscreenElement) return
  void document.exitFullscreen?.().catch(() => undefined)
}

/**
 * Tracks one immersive session. `active` belongs to the app shell — it is what hides the header,
 * the tabs and the footer — and this hook owns the rest: fullscreen, Esc, and the idle countdown.
 */
export function useImmersive(
  active: boolean,
  setActive: (next: boolean) => void,
  idleMs: number = IMMERSIVE_IDLE_MS
): ImmersiveControls {
  const [idle, setIdle] = useState(false)

  const exit = useCallback((): void => {
    setActive(false)
    leaveFullscreen()
  }, [setActive])

  const toggle = useCallback((): void => {
    if (active) {
      exit()
      return
    }
    setActive(true)
    enterFullscreen()
  }, [active, exit, setActive])

  // The person can leave fullscreen through the browser's own gesture or its Esc handling; the
  // class has to follow, or the header would stay hidden over a window that is no longer ours.
  useEffect(() => {
    const onChange = (): void => {
      if (!document.fullscreenElement) setActive(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [setActive])

  // Esc always gets out, whether or not the browser ever went fullscreen.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      exit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, exit])

  // A tap or a key brings the controls back and restarts the countdown. Pointer movement is
  // deliberately not a wake: a hand hovering over a tablet is not someone asking for a control.
  useEffect(() => {
    if (!active) {
      setIdle(false)
      return
    }

    let timer = window.setTimeout(() => setIdle(true), idleMs)
    const wake = (): void => {
      setIdle(false)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), idleMs)
    }

    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [active, idleMs])

  return { idle, toggle, exit }
}
