import { ArrowLeft, ArrowRight, Link2, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { db, useQuery, type Entry, type LinkView } from '../data'
import { useUniverse } from '../universeContext'
import { EntryAvatar, Icon, Modal } from './ui'

const DEFAULT_LABELS = ['ally of', 'enemy of', 'family of', 'lives in', 'located in', 'member of', 'owns', 'wields', 'created by', 'part of']

/**
 * Manual connections, plus entries that list this one in a field (a faction's Members, a recipe's
 * Ingredients), grouped under the linking entry's template ("Faction", "Item").
 * @mentions aren't listed: they are clickable links in the text itself.
 */
export default function Connections({ entry }: { entry: Entry }) {
  const { universe, entryIcon, fieldById, traitById } = useUniverse()
  const { data: links } = useQuery((s) => s.listLinks(entry.id), [entry.id])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<LinkView | null>(null)

  const manual = links?.filter((l) => l.link.source === 'manual') ?? []
  const usedIn = links?.filter((l) => l.link.source === 'field' && l.direction === 'in') ?? []
  // Group by the linking entry's template: "Faction", "Item"…
  const groups = new Map<string, { title: string; icon: string; color: string; views: LinkView[] }>()
  for (const l of usedIn) {
    const t = l.other.templateId ? traitById.get(l.other.templateId) : undefined
    const key = t?.id ?? 'other'
    if (!groups.has(key)) groups.set(key, { title: t?.name ?? 'Other', icon: t?.icon ?? 'file', color: t?.color ?? '', views: [] })
    groups.get(key)!.views.push(l)
  }

  const row = (l: LinkView, caption: React.ReactNode, editable: boolean) => (
    <div key={l.link.id} className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">
      <Link to={`/u/${universe.id}/e/${l.other.id}`} className="flex min-w-0 flex-1 items-center gap-2.5">
        <EntryAvatar entry={l.other} icon={entryIcon(l.other)} size="size-7" iconSize="size-3.5" rounded="rounded-md" />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">
            {l.other.name}
          </div>
          <div className="truncate text-xs text-muted">
            {caption}
          </div>
        </div>
      </Link>
      {editable && (
        <div className="flex opacity-0 group-hover:opacity-100">
          <button className="edit-only btn-ghost !p-1" title="Edit label" onClick={() => setEditing(l)}>
            <Pencil className="size-3.5" />
          </button>
          <button className="edit-only btn-ghost !p-1 hover:text-danger" title="Remove connection" onClick={() => db().deleteLink(l.link.id)}>
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div className="space-y-5">
      <section className="card p-3">
        <div className="mb-1 flex items-center justify-between px-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Link2 className="size-4 text-accent" /> Connections
          </h3>
          <button className="edit-only btn-ghost !p-1" title="Add connection" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
          </button>
        </div>
        {manual.map((l) =>
          row(
            l,
            l.direction === 'out' ? (
              <span className="flex items-center gap-1">
                {l.link.label || 'linked to'} <ArrowRight className="size-3" />
              </span>
            ) : (
              <span className="flex items-center gap-1">
                <ArrowLeft className="size-3" /> {l.link.label || 'linked to'}
              </span>
            ),
            true,
          ),
        )}
        {!manual.length && (
          <button onClick={() => setAdding(true)} className="edit-only w-full px-2 py-2 text-left text-sm text-faint hover:text-ink">
            Connect this to another entry…
          </button>
        )}
      </section>

      {[...groups.entries()].map(([key, g]) => (
        <section key={key} className="card p-3">
          <h3 className="mb-1 flex items-center gap-1.5 px-2 text-sm font-semibold">
            <span className="text-accent" style={g.color ? { color: g.color } : undefined}>
              <Icon name={g.icon} className="size-4" />
            </span>{' '}
            {g.title}
          </h3>
          {g.views.map((l) => row(l, fieldById.get(l.link.label)?.name ?? '', false))}
        </section>
      ))}

      {adding && <AddConnection entry={entry} onClose={() => setAdding(false)} />}
      {editing && <EditLabel view={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function useLabelSuggestions() {
  const { universe } = useUniverse()
  const { data } = useQuery((s) => s.listLinkLabels(universe.id), [universe.id])
  return [...new Set([...(data ?? []), ...DEFAULT_LABELS])]
}

function AddConnection({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const { universe, entries, entryIcon, entryKind } = useUniverse()
  const labels = useLabelSuggestions()
  const [q, setQ] = useState('')
  const [target, setTarget] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [reverse, setReverse] = useState(false)

  const options = useMemo(() => {
    const f = q.toLowerCase()
    return entries.filter((e) => e.id !== entry.id && e.name.toLowerCase().includes(f)).slice(0, 50)
  }, [entries, entry.id, q])
  const other = entries.find((e) => e.id === target)

  const save = async () => {
    if (!target) return
    const [from, to] = reverse ? [target, entry.id] : [entry.id, target]
    await db().createLink(universe.id, from, to, label.trim())
    onClose()
  }

  return (
    <Modal title="Add connection" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <span className="label">Connect to</span>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
            <input autoFocus className="input !pl-8" placeholder="Search entries" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-line p-1">
            {options.map((e) => (
              <button
                key={e.id}
                onClick={() => setTarget(e.id)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${target === e.id ? 'bg-accent-soft text-accent-ink' : 'hover:bg-hover'}`}
              >
                <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
                <span className="truncate">{e.name}</span>
                <span className="ml-auto text-xs text-faint">{entryKind(e)}</span>
              </button>
            ))}
            {!options.length && <div className="px-2 py-1.5 text-sm text-faint">No entries found</div>}
          </div>
        </div>

        <div>
          <label className="label" htmlFor="link-label">Relationship</label>
          <input
            id="link-label"
            className="input"
            list="link-labels"
            placeholder="e.g. wields, lives in, rival of"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <datalist id="link-labels">
            {labels.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        </div>

        {other && (
          <div className="flex items-center gap-2 rounded-lg bg-sunken px-3 py-2 text-sm">
            <span className="flex-1">
              <b>{reverse ? other.name : entry.name}</b> <span className="text-accent-ink">{label || 'is linked to'}</span>{' '}
              <b>{reverse ? entry.name : other.name}</b>
            </span>
            <button className="btn-ghost !px-2 text-xs" onClick={() => setReverse((r) => !r)} title="Swap direction">
              <ArrowLeft className="size-3" />
              <ArrowRight className="-ml-1.5 size-3" /> Swap
            </button>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!target} onClick={save}>Connect</button>
        </div>
      </div>
    </Modal>
  )
}

function EditLabel({ view, onClose }: { view: LinkView; onClose: () => void }) {
  const labels = useLabelSuggestions()
  const [label, setLabel] = useState(view.link.label)
  const save = async () => {
    await db().updateLink(view.link.id, label.trim())
    onClose()
  }
  return (
    <Modal title="Edit relationship" onClose={onClose} width="max-w-sm">
      <input autoFocus className="input" list="link-labels-edit" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <datalist id="link-labels-edit">
        {labels.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save}>Save</button>
      </div>
    </Modal>
  )
}
