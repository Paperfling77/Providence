import { Search } from 'lucide-react'
import { useState } from 'react'
import { subtreeIds } from '../categories'
import { useUniverse } from '../universeContext'
import { EntryAvatar, Modal } from './ui'

/** Searchable list of entries in the current universe. */
export default function EntryPicker({
  title,
  categoryId,
  templateIds,
  exclude = [],
  onPick,
  onClose,
}: {
  title: string
  /** Only entries in this category or below it. */
  categoryId?: string | null
  /** Only entries using one of these templates (empty or missing = any). */
  templateIds?: string[] | null
  exclude?: string[]
  onPick: (id: string) => void
  onClose: () => void
}) {
  const { entries, categories, categoryById, traitById, entryIcon, entryKind } = useUniverse()
  const within = categoryId ? subtreeIds(categories, categoryId) : null
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const f = q.toLowerCase()
  const shown = entries
    .filter((e) => (!within || e.categoryIds.some((c) => within.has(c))) && (!templateIds?.length || (!!e.templateId && templateIds.includes(e.templateId))) && !exclude.includes(e.id) && e.name.toLowerCase().includes(f))
    .slice(0, 60)
  const pick = (id: string | undefined) => {
    if (!id) return
    onPick(id)
    onClose()
  }
  return (
    <Modal title={title} onClose={onClose} width="max-w-md">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
        <input
          autoFocus
          className="input !pl-8"
          placeholder={templateIds?.length ? `Search ${templateIds.map((t) => traitById.get(t)?.name ?? '').filter(Boolean).join(', ')}` : categoryId ? `Search ${categoryById.get(categoryId)?.name.toLowerCase()}` : 'Search entries'}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, shown.length - 1)))
            if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)))
            if (e.key === 'Enter') pick(shown[sel]?.id)
          }}
        />
      </div>
      <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-line p-1">
        {shown.map((e, i) => (
          <button
            key={e.id}
            onMouseEnter={() => setSel(i)}
            onClick={() => pick(e.id)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${i === sel ? 'bg-hover' : ''}`}
          >
            <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
            <span className="truncate">{e.name}</span>
            <span className="ml-auto text-xs text-faint">{entryKind(e)}</span>
          </button>
        ))}
        {!shown.length && <div className="px-2 py-1.5 text-sm text-faint">No entries found</div>}
      </div>
    </Modal>
  )
}
