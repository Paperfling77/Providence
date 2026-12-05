import { ChevronRight, FolderPlus, Inbox, Pencil, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { childrenOf, iconOf, pathTo, subtreeIds } from '../categories'
import CategoryForm from '../components/CategoryForm'
import { Empty, EntryAvatar, Icon } from '../components/ui'
import { useUniverse } from '../universeContext'

/** Everything in a category and below it, with its subcategories as folders. "none" = uncategorized. */
export default function CategoryPage() {
  const { cid = '' } = useParams()
  const { universe, categories, categoryById, entries, newEntry, entryIcon } = useUniverse()
  const [filter, setFilter] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [form, setForm] = useState<'edit' | 'child' | null>(null)
  const none = cid === 'none'
  const cat = categoryById.get(cid)
  if (!none && !cat) return <div className="p-10 text-muted">This folder no longer exists.</div>

  const sub = cat ? subtreeIds(categories, cat.id) : new Set<string>()
  const inHere = none ? entries.filter((e) => !e.categoryIds.length) : entries.filter((e) => e.categoryIds.some((c) => sub.has(c)))
  const kids = cat ? childrenOf(categories, cat.id) : []
  const path = cat ? pathTo(categories, cat.id) : []
  const tags = [...new Set(inHere.flatMap((e) => e.tags))].sort()
  const f = filter.toLowerCase()
  const shown = inHere.filter((e) => (!f || e.name.toLowerCase().includes(f) || e.summary.toLowerCase().includes(f)) && (!tag || e.tags.includes(tag)))
  const countIn = (id: string) => {
    const ids = subtreeIds(categories, id)
    return entries.filter((e) => e.categoryIds.some((c) => ids.has(c))).length
  }
  /** The entry's category paths other than this page's, so you can see where else it is filed. */
  const otherPlaces = (ids: string[]) =>
    ids
      .filter((c) => c !== cid)
      .map((c) => pathTo(categories, c).map((x) => x.name).join(' › '))
      .filter(Boolean)

  return (
    <div className="mx-auto max-w-6xl px-10 py-10">
      {path.length > 1 && (
        <div className="mb-3 flex items-center gap-1 text-sm text-muted">
          {path.slice(0, -1).map((p) => (
            <span key={p.id} className="flex items-center gap-1">
              <Link to={`/u/${universe.id}/c/${p.id}`} className="hover:text-ink">{p.name}</Link>
              <ChevronRight className="size-3.5 text-faint" />
            </span>
          ))}
        </div>
      )}

      <div className="mb-6 flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          {none ? <Inbox className="size-5" /> : <Icon name={iconOf(categories, cid)} className="size-5" />}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{none ? 'Unfiled' : cat!.name}</h1>
        <span className="text-sm text-faint">{inHere.length}</span>
        {cat && (
          <button className="edit-only btn-ghost" title="Edit folder" onClick={() => setForm('edit')}>
            <Pencil className="size-3.5" />
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
            <input className="input w-52 !pl-8" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {cat && (
            <button className="edit-only btn-secondary" onClick={() => setForm('child')}>
              <FolderPlus className="size-4" /> Subfolder
            </button>
          )}
          <button className="edit-only btn-primary" onClick={() => newEntry(cat?.id ?? null)}>
            <Plus className="size-4" /> New entry
          </button>
        </div>
      </div>

      {kids.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {kids.map((k) => (
            <Link key={k.id} to={`/u/${universe.id}/c/${k.id}`} className="card flex items-center gap-2 px-3 py-2 text-sm hover:border-accent/50">
              <Icon name={iconOf(categories, k.id)} className="size-4 text-accent" />
              {k.name}
              <span className="text-xs text-faint">{countIn(k.id)}</span>
            </Link>
          ))}
        </div>
      )}

      {tags.length > 0 && (
        <div className="mb-5 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <button
              key={t}
              onClick={() => setTag(tag === t ? null : t)}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${tag === t ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-hover'}`}
            >
              #{t}
            </button>
          ))}
        </div>
      )}

      {inHere.length === 0 ? (
        <Empty icon={<Icon name={iconOf(categories, cid)} className="size-8" />} title="Nothing here yet">
          <button className="edit-only btn-primary mt-4" onClick={() => newEntry(cat?.id ?? null)}>
            <Plus className="size-4" /> New entry
          </button>
        </Empty>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((e) => {
            const where = cat ? e.categoryIds.filter((c) => sub.has(c) && c !== cat.id).map((c) => categoryById.get(c)?.name) : []
            const also = otherPlaces(e.categoryIds).filter((p) => !cat || !p.startsWith(path.map((x) => x.name).join(' › ')))
            return (
              <Link key={e.id} to={`/u/${universe.id}/e/${e.id}`} className="card overflow-hidden transition hover:border-accent/50">
                {e.image ? (
                  <img src={e.image} alt="" className="aspect-[4/3] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-sunken">
                    <EntryAvatar entry={e} icon={entryIcon(e)} size="size-14" iconSize="size-7" rounded="rounded-2xl" />
                  </div>
                )}
                <div className="p-3.5">
                  <div className="truncate font-medium">{e.name}</div>
                  {where.length > 0 && <div className="truncate text-xs text-accent-ink">{where.join(', ')}</div>}
                  {also.length > 0 && <div className="truncate text-xs text-faint">Also in {also.join(', ')}</div>}
                  <p className="mt-0.5 line-clamp-2 text-sm text-muted">{e.summary || ' '}</p>
                </div>
              </Link>
            )
          })}
          {!shown.length && <p className="text-sm text-faint">No matches.</p>}
        </div>
      )}

      {form === 'edit' && cat && <CategoryForm initial={cat} onClose={() => setForm(null)} />}
      {form === 'child' && cat && <CategoryForm parentId={cat.id} onClose={() => setForm(null)} />}
    </div>
  )
}
