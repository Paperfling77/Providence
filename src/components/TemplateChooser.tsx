import { CornerDownLeft, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { subtreeIds } from '../categories'
import { useUniverse } from '../universeContext'
import { tint } from './ColorPicker'
import { Icon, Modal } from './ui'

/**
 * "What are you making?" Every new entry starts by picking a template. The one used most in the
 * target folder is preselected, so Enter is usually enough.
 */
export default function TemplateChooser({ folderId, onPick, onClose }: { folderId: string | null; onPick: (templateId: string | null) => void; onClose: () => void }) {
  const { traits, entries, categories, categoryById } = useUniverse()
  const [q, setQ] = useState('')

  const usual = useMemo(() => {
    const ids = folderId ? subtreeIds(categories, folderId) : null
    const counts = new Map<string, number>()
    for (const e of entries) {
      if (!e.templateId || (ids && !e.categoryIds.some((c) => ids.has(c)))) continue
      counts.set(e.templateId, (counts.get(e.templateId) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }, [entries, categories, folderId])

  const f = q.toLowerCase()
  const options = [...traits.map((t) => ({ id: t.id as string | null, name: t.name, icon: t.icon, color: t.color, description: t.description })), { id: null, name: 'No entry type', icon: 'file', color: '', description: 'Just a page with a description.' }].filter(
    (o) => !f || o.name.toLowerCase().includes(f),
  )
  // The template used most in this folder goes first (and is selected).
  options.sort((a, b) => Number(b.id === usual && !!usual) - Number(a.id === usual && !!usual))
  const [sel, setSel] = useState(0)

  return (
    <Modal title={folderId ? `New entry in ${categoryById.get(folderId)?.name}` : 'New entry'} onClose={onClose}>
      <p className="-mt-2 mb-3 text-sm text-muted">Choose an entry type. It decides the entry's fields, icon and colour.</p>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
        <input
          autoFocus
          className="input !pl-8"
          placeholder="Search entry types"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, options.length - 1)))
            if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)))
            if (e.key === 'Enter' && options[sel]) onPick(options[sel].id)
          }}
        />
      </div>
      <div className="mt-2 max-h-80 overflow-y-auto">
        {options.map((o, i) => (
          <button
            key={o.id ?? 'none'}
            onMouseEnter={() => setSel(i)}
            onClick={() => onPick(o.id)}
            className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left ${i === sel ? 'bg-hover' : ''}`}
          >
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink" style={tint(o.color)}>
              <Icon name={o.icon} className="size-4.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                {o.name}
                {o.id === usual && o.id && <span className="rounded-full bg-sunken px-1.5 py-0.5 text-[10px] text-muted">usual here</span>}
              </div>
              {o.description && <div className="truncate text-xs text-faint">{o.description}</div>}
            </div>
            {i === sel && <CornerDownLeft className="size-3.5 text-faint" />}
          </button>
        ))}
      </div>
    </Modal>
  )
}
