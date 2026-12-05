import { useSyncExternalStore } from 'react'

/**
 * Themes are CSS classes on <html> that set the colour variables in index.css.
 * To add one: write a `.theme-<name>` block in index.css, add an entry here, and (if it is dark)
 * set dark: true so native controls render dark. Also mirror it in the inline script in index.html.
 */
export const THEMES = [
  { id: 'system', label: 'System', classes: [] as string[] },
  { id: 'light', label: 'Light', classes: [] },
  { id: 'dark', label: 'Dark', classes: ['dark'] },
] as const

export type ThemeId = (typeof THEMES)[number]['id']

const KEY = 'providence.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
const ALL_CLASSES = [...new Set(THEMES.flatMap((t) => t.classes))]

function read(): ThemeId {
  const saved = localStorage.getItem(KEY)
  return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : 'system'
}

function apply() {
  const id = read()
  const root = document.documentElement
  root.classList.remove(...ALL_CLASSES)
  const classes = id === 'system' ? (media.matches ? ['dark'] : []) : THEMES.find((t) => t.id === id)!.classes
  root.classList.add(...classes)
}

export function setTheme(id: ThemeId) {
  localStorage.setItem(KEY, id)
  apply()
  listeners.forEach((l) => l())
}

media.addEventListener('change', apply)
apply()

export function useTheme(): ThemeId {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    read,
  )
}
