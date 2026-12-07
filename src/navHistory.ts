import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * The pages you've visited in Providence, newest last, so Back retraces your steps (entry → entry →
 * folder…). Kept for this session, up to MAX pages. Going back removes pages from the end;
 * visiting a new page adds one.
 */
const MAX = 50
let stack: string[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
let goingBack = false
/** Set when Back was used, so the page being returned to gets its scroll position back. */
let backPending = false

function visit(path: string) {
  if (goingBack) {
    goingBack = false
    return
  }
  if (stack[stack.length - 1] === path) return
  stack = [...stack, path].slice(-MAX)
  emit()
}

/** Records every page change. Call once, high in the tree (inside the router). */
export function useTrackPages() {
  const location = useLocation()
  useEffect(() => visit(location.pathname), [location.pathname])
}

/** The page Back would go to (null if there's nowhere to go), and a function that goes there. */
export function useBack(): { previous: string | null; back: () => void } {
  const nav = useNavigate()
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => stack,
  )
  const previous = s.length > 1 ? s[s.length - 2] : null
  return {
    previous,
    back: () => {
      if (!previous) return
      stack = stack.slice(0, -1)
      goingBack = true
      backPending = true
      emit()
      nav(previous)
    },
  }
}

// ---------------- scroll positions ----------------

/** How far down each page was scrolled (by path), remembered for this session. */
const positions = new Map<string, number>()

/**
 * Remembers how far each page in `box` (the scrolling content area) was scrolled, and puts it
 * back when you return with Back. Going to a page any other way starts at the top.
 */
export function useScrollMemory(box: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation()
  const current = useRef(pathname)
  current.current = pathname

  // Listened for at the document (scroll events reach it when capturing), because the content
  // area only appears once the universe has loaded.
  useEffect(() => {
    const onScroll = (e: Event) => {
      if (box.current && e.target === box.current) positions.set(current.current, box.current.scrollTop)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [box])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const back = backPending
    backPending = false
    const target = back ? (positions.get(pathname) ?? 0) : 0
    el.scrollTop = target
    if (!target) return
    // The page may still be filling in (description, pictures): keep restoring for a moment until
    // it's tall enough, unless you start scrolling yourself.
    let stop = false
    const cancel = () => (stop = true)
    const until = performance.now() + 1500
    let timer: number | undefined
    const step = () => {
      if (stop) return
      el.scrollTop = target
      if (Math.abs(el.scrollTop - target) > 1 && performance.now() < until) timer = window.setTimeout(step, 30)
      else positions.set(pathname, el.scrollTop)
    }
    timer = window.setTimeout(step, 0)
    el.addEventListener('wheel', cancel, { passive: true, once: true })
    el.addEventListener('pointerdown', cancel, { once: true })
    window.addEventListener('keydown', cancel, { once: true })
    return () => {
      stop = true
      window.clearTimeout(timer)
      el.removeEventListener('wheel', cancel)
      el.removeEventListener('pointerdown', cancel)
      window.removeEventListener('keydown', cancel)
    }
  }, [pathname, box])
}
