import { CornerDownLeft, Home, LayoutDashboard, Waypoints, GanttChart, Map as MapIcon, History as HistoryIcon, Moon, Plus, Search, Sun } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { flatten, iconOf, pathTo } from '../categories'
import { useQuery } from '../data'
import { setTheme } from '../theme'
import { useUniverse } from '../universeContext'
import { EntryAvatar, Icon, useDialogFocus } from './ui'

interface Item {
  id: string
  icon: ReactNode
  title: string
  hint?: string
  run: () => void
}

export default function CommandPalette({ onClose }: { onClose: () => void }) {
  const { universe, traits, categories, entryIcon, entryKind, newEntry } = useUniverse()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useDialogFocus(box)
  const { data: results } = useQuery((s) => s.search(universe.id, q, 20), [universe.id, q])

  const items = useMemo<Item[]>(() => {
    const go = (path: string) => () => nav(path)
    const entries: Item[] = (results ?? []).map((e) => ({
      id: e.id,
      icon: <EntryAvatar entry={e} icon={entryIcon(e)} size="size-6" iconSize="size-3.5" rounded="rounded-md" />,
      title: e.name,
      hint: entryKind(e),
      run: go(`/u/${universe.id}/e/${e.id}`),
    }))
    const ql = q.trim().toLowerCase()
    const actions: Item[] = [
      ...traits.map((t) => ({
        id: 'new-' + t.id,
        icon: <Plus className="size-4" />,
        title: ql ? `New ${t.name}: “${q.trim()}”` : `New ${t.name}`,
        run: () => newEntry(null, q.trim() || undefined, t.id),
      })),
      ...flatten(categories).map(({ cat }) => ({
        id: 'go-' + cat.id,
        icon: <Icon name={iconOf(categories, cat.id)} />,
        title: `Go to ${pathTo(categories, cat.id).map((x) => x.name).join(' › ')}`,
        run: go(`/u/${universe.id}/c/${cat.id}`),
      })),
      { id: 'overview', icon: <LayoutDashboard className="size-4" />, title: 'Go to Overview', run: go(`/u/${universe.id}`) },
      { id: 'web', icon: <Waypoints className="size-4" />, title: 'Go to Web', run: go(`/u/${universe.id}/web`) },
      { id: 'history', icon: <HistoryIcon className="size-4" />, title: 'Go to History', run: go(`/u/${universe.id}/history`) },
      { id: 'map', icon: <MapIcon className="size-4" />, title: 'Go to World Map', run: go(`/u/${universe.id}/map`) },
      { id: 'timeline', icon: <GanttChart className="size-4" />, title: 'Go to Timeline', run: go(`/u/${universe.id}/timeline`) },
      { id: 'home', icon: <Home className="size-4" />, title: 'All universes', run: go('/') },
      { id: 'light', icon: <Sun className="size-4" />, title: 'Theme: Light', run: () => setTheme('light') },
      { id: 'dark', icon: <Moon className="size-4" />, title: 'Theme: Dark', run: () => setTheme('dark') },
    ]
    // With a query, entry matches come first; actions are filtered unless they're "create" actions.
    const filtered = ql ? actions.filter((a) => a.id.startsWith('new-') || a.title.toLowerCase().includes(ql)) : actions
    return ql ? [...entries, ...filtered] : filtered
  }, [results, q, traits, categories, entryIcon, entryKind, universe.id, nav, newEntry])

  useEffect(() => setSel(0), [q])

  const run = (i: Item) => {
    onClose()
    i.run()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh]" onMouseDown={onClose}>
      <div ref={box} className="card w-full max-w-xl overflow-hidden" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Search">
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search className="size-4 text-faint" />
          <input
            autoFocus
            aria-label="Search or type a command"
            className="w-full bg-transparent py-3.5 text-sm outline-none placeholder:text-faint"
            placeholder={`Search ${universe.name} or type a command…`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSel((s) => Math.min(s + 1, items.length - 1))
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((s) => Math.max(s - 1, 0))
              }
              if (e.key === 'Enter' && items[sel]) run(items[sel])
            }}
          />
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.map((it, i) => (
            <button
              key={it.id}
              onMouseEnter={() => setSel(i)}
              onClick={() => run(it)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${i === sel ? 'bg-hover' : ''}`}
            >
              <span className="text-muted">{it.icon}</span>
              <span className="truncate">{it.title}</span>
              {it.hint && <span className="text-xs text-faint">{it.hint}</span>}
              {i === sel && <CornerDownLeft className="ml-auto size-3.5 text-faint" />}
            </button>
          ))}
          {!items.length && <div className="px-3 py-6 text-center text-sm text-faint">No matches</div>}
        </div>
      </div>
    </div>
  )
}
