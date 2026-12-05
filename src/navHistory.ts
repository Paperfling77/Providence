import { useEffect, useSyncExternalStore } from 'react'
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
      emit()
      nav(previous)
    },
  }
}
