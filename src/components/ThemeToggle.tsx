import { Monitor, Moon, Sun } from 'lucide-react'
import { setTheme, THEMES, useTheme, type ThemeId } from '../theme'

const ICON: Partial<Record<ThemeId, typeof Sun>> = { system: Monitor, light: Sun, dark: Moon }

export default function ThemeToggle() {
  const current = useTheme()
  return (
    <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => {
        const I = ICON[t.id] ?? Sun
        const on = t.id === current
        return (
          <button
            key={t.id}
            role="radio"
            aria-checked={on}
            title={t.label}
            onClick={() => setTheme(t.id)}
            className={`rounded-md p-1.5 ${on ? 'bg-surface text-ink shadow-card' : 'text-faint hover:text-ink'}`}
          >
            <I className="size-3.5" />
          </button>
        )
      })}
    </div>
  )
}
