import { Check, FolderPlus, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { flatten, iconOf, pathTo } from '../categories'
import type { Entry, EntryPatch } from '../data'
import { useUniverse } from '../universeContext'
import { Icon } from './ui'

/**
 * The categories an entry is filed in, as removable chips, plus a picker to add more.
 * The entry's templates follow from these categories automatically.
 */
export default function CategorySelect({ entry, save }: { entry: Entry; save: (p: EntryPatch) => void }) {
  const { universe, categories } = useUniverse()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ids = entry.categoryIds

  const toggle = (id: string) => {
    if (ids.includes(id)) return save({ categoryIds: ids.filter((c) => c !== id) })
    save({ categoryIds: [...ids, id] })
  }
  const label = (id: string) => pathTo(categories, id).map((c) => c.name)
  const f = q.toLowerCase()
  const rows = flatten(categories).filter(({ cat }) => !f || label(cat.id).join(' ').toLowerCase().includes(f))

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ids.map((id) => {
        const parts = label(id)
        if (!parts.length) return null
        return (
          <span key={id} className="group flex items-center gap-1 rounded-full border border-line bg-surface py-0.5 pr-1.5 pl-2 text-xs text-muted">
            <Icon name={iconOf(categories, id)} className="size-3 text-accent" />
            <Link to={`/u/${universe.id}/c/${id}`} className="hover:text-ink">
              {parts.length > 1 && <span className="text-faint">{parts.slice(0, -1).join(' › ')} › </span>}
              <span className="font-medium text-ink">{parts[parts.length - 1]}</span>
            </Link>
            <button className="text-faint hover:text-danger" onClick={() => toggle(id)} aria-label={`Remove from ${parts.join(' › ')}`}>
              <X className="size-3" />
            </button>
          </span>
        )
      })}
      <div className="relative">
        <button className="flex items-center gap-1 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-xs text-faint hover:text-ink" onClick={() => setOpen((o) => !o)}>
          <FolderPlus className="size-3" /> {ids.length ? 'Add to folder' : 'Put in folder'}
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
            <div className="card absolute z-40 mt-1 w-72 p-1">
              <input autoFocus className="input mb-1 !py-1" placeholder="Search folders" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="max-h-72 overflow-y-auto">
                {rows.map(({ cat, depth }) => {
                  const on = ids.includes(cat.id)
                  return (
                    <button
                      key={cat.id}
                      onClick={() => toggle(cat.id)}
                      style={{ paddingLeft: 8 + (f ? 0 : depth * 14) }}
                      className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm hover:bg-hover"
                    >
                      <Icon name={iconOf(categories, cat.id)} className="size-3.5 shrink-0 text-muted" />
                      <span className="truncate">{f ? label(cat.id).join(' › ') : cat.name}</span>
                      {on && <Check className="ml-auto size-3.5 text-accent" />}
                    </button>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
