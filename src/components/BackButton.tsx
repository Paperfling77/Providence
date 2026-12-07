import { ArrowLeft } from 'lucide-react'
import { useBack } from '../navHistory'
import { useUniverse } from '../universeContext'

/** A readable name for a page path inside the current universe ("Kael", "Factions", "Timeline"…). */
function usePageName() {
  const { universe, entryById, categoryById } = useUniverse()
  return (path: string) => {
    const base = `/u/${universe.id}`
    if (!path.startsWith(base)) return 'Universes'
    const rest = path.slice(base.length)
    const e = /^\/e\/([^/]+)/.exec(rest)
    if (e) return entryById.get(e[1])?.name ?? 'entry'
    const c = /^\/c\/([^/]+)/.exec(rest)
    if (c) return c[1] === 'none' ? 'Unfiled' : (categoryById.get(c[1])?.name ?? 'folder')
    if (rest.startsWith('/map')) return 'World Map'
    const named: Record<string, string> = { '': 'Overview', '/web': 'Web', '/timeline': 'Timeline', '/types': 'Entry Types', '/templates': 'Templates', '/history': 'History' }
    return named[rest] ?? 'previous page'
  }
}

/** Back: retraces the pages you've visited (not just "up a level"). Disabled when there's nowhere to go. */
export default function BackButton() {
  const { previous, back } = useBack()
  const name = usePageName()
  return (
    <button className="btn-ghost !px-2 !py-1 text-sm disabled:opacity-40" disabled={!previous} onClick={back} title={previous ? `Back to ${name(previous)} (Alt+←)` : 'Nowhere to go back to yet'}>
      <ArrowLeft className="size-4" />
      <span className="max-w-48 truncate">{previous ? name(previous) : 'Back'}</span>
    </button>
  )
}
