import { ArrowLeft, ChevronRight, FolderPlus, Inbox, LayoutDashboard, LayoutTemplate, GanttChart, History as HistoryIcon, Map as MapIcon, Pencil, Plus, Search, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router'
import { normalize, type Calendar } from '../calendar'
import { childrenOf, iconOf, subtreeIds } from '../categories'
import { Avatar, useProfile } from '../cloud/auth'
import { LiveCursors, PeerAvatars, RoomProvider, usePageViewers, useViewers } from '../cloud/presence'
import { pullUniverse, sharedUniverses, subscribeUniverse } from '../cloud/sync'
import CategoryForm from '../components/CategoryForm'
import CommandPalette from '../components/CommandPalette'
import TemplateChooser from '../components/TemplateChooser'
import ThemeToggle from '../components/ThemeToggle'
import { EntryAvatar, Icon, UniverseMark } from '../components/ui'
import { db, useQuery, type Category } from '../data'
import { UniverseContext, useUniverse, type UniverseCtx } from '../universeContext'

const navCls = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${isActive ? 'bg-accent-soft text-accent-ink font-medium' : 'text-muted hover:bg-hover hover:text-ink'}`

type FormState = { edit: Category } | { parentId: string | null } | null

export default function UniverseLayout() {
  const { uid = '' } = useParams()
  const nav = useNavigate()
  const { data } = useQuery(
    async (s) => {
      const [universe, entries, traits, categories, calendar] = await Promise.all([
        s.getUniverse(uid),
        s.listEntries(uid),
        s.listTraits(uid),
        s.listCategories(uid),
        s.getCalendar(uid),
      ])
      return { universe, entries, traits, categories, calendar: normalize(calendar as Partial<Calendar>) }
    },
    [uid],
  )
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [form, setForm] = useState<FormState>(null)
  const me = useProfile()
  const mainRef = useRef<HTMLElement>(null)

  // Shared universe? Then (when signed in) catch up with the online copy and listen for changes.
  const [role, setRole] = useState<string | null>(null)
  useEffect(() => {
    sharedUniverses().then((m) => setRole(m.get(uid) ?? null))
  }, [uid, data])
  const [syncError, setSyncError] = useState<string | null>(null)
  useEffect(() => {
    if (!role || !me) return
    setSyncError(null)
    pullUniverse(uid, role).catch((e) => setSyncError((e as Error).message))
    return subscribeUniverse(uid)
  }, [uid, role, me?.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const traitList = data?.traits
  const [choosing, setChoosing] = useState<{ folderId: string | null; name?: string } | null>(null)
  const newEntry = useCallback(
    (folderId: string | null, name?: string, templateId?: string | null) => {
      if (templateId === undefined) return setChoosing({ folderId, name })
      const t = traitList?.find((x) => x.id === templateId)
      db()
        .createEntry(uid, folderId ? [folderId] : [], name ?? `New ${t?.name ?? 'entry'}`, templateId)
        .then((e) => nav(`/u/${uid}/e/${e.id}`, { state: { fresh: !name } }))
    },
    [traitList, nav, uid],
  )

  const ctx = useMemo<UniverseCtx | null>(() => {
    if (!data?.universe) return null
    const categories = data.categories
    const categoryById = new Map(categories.map((c) => [c.id, c]))
    return {
      universe: data.universe,
      entries: data.entries,
      entryById: new Map(data.entries.map((e) => [e.id, e])),
      traits: data.traits,
      traitById: new Map(data.traits.map((t) => [t.id, t])),
      fieldById: new Map(data.traits.flatMap((t) => t.fields.map((f) => [f.id, f] as const))),
      categories,
      calendar: data.calendar,
      categoryById,
      roots: childrenOf(categories, null),
      entryIcon: (e) => {
        const t = e.templateId ? data.traits.find((x) => x.id === e.templateId) : undefined
        return t?.icon || (e.categoryIds[0] ? iconOf(categories, e.categoryIds[0]) : 'sparkles')
      },
      entryColor: (e) => (e.templateId ? (data.traits.find((x) => x.id === e.templateId)?.color ?? '') : ''),
      entryKind: (e) => (e.templateId ? (data.traits.find((x) => x.id === e.templateId)?.name ?? 'Entry') : 'Entry'),
      newEntry,
      openPalette: () => setPaletteOpen(true),
    }
  }, [data, newEntry])

  if (data && !data.universe) {
    return (
      <div className="p-10">
        Universe not found. <Link className="text-accent-ink underline" to="/">Back to universes</Link>
      </div>
    )
  }
  if (!ctx) return null
  const uncategorized = ctx.entries.filter((e) => !e.categoryIds.length)

  return (
    <UniverseContext.Provider value={ctx}>
      <RoomProvider universeId={uid} enabled={!!role && !!me}>
      <div className="flex h-full">
        <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-surface">
          <div className="border-b border-line p-3">
            <Link to="/" className="btn-ghost mb-2 -ml-1 text-xs">
              <ArrowLeft className="size-3.5" /> Universes
            </Link>
            <div className="flex items-center gap-2.5 px-1">
              <UniverseMark universe={ctx.universe} />
              <div className="min-w-0 flex-1 truncate font-semibold">{ctx.universe.name}</div>
              <PeerAvatars max={3} />
            </div>
            <button
              onClick={() => setPaletteOpen(true)}
              className="mt-3 flex w-full items-center gap-2 rounded-lg border border-line bg-sunken px-2.5 py-1.5 text-sm text-faint hover:border-line-strong"
            >
              <Search className="size-3.5" /> Search
              <kbd className="ml-auto rounded border border-line bg-surface px-1.5 text-[10px] text-muted">Ctrl K</kbd>
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto p-2">
            <NavLink to={`/u/${uid}`} end className={navCls}>
              <LayoutDashboard className="size-4" /> Overview
              <PageViewers path={`/u/${uid}`} />
            </NavLink>
            <NavLink to={`/u/${uid}/web`} className={navCls}>
              <Waypoints className="size-4" /> Web
              <PageViewers path={`/u/${uid}/web`} />
            </NavLink>
            <NavLink to={`/u/${uid}/timeline`} className={navCls}>
              <GanttChart className="size-4" /> Timeline
              <PageViewers path={`/u/${uid}/timeline`} />
            </NavLink>
            <NavLink to={`/u/${uid}/map`} className={navCls}>
              <MapIcon className="size-4" /> World Map
              <PageViewers path={`/u/${uid}/map`} />
            </NavLink>

            {ctx.roots.map((c) => (
              <div key={c.id} className="mt-3">
                <TreeNode cat={c} depth={0} onEdit={(cat) => setForm({ edit: cat })} onAddChild={(parentId) => setForm({ parentId })} />
              </div>
            ))}

            {uncategorized.length > 0 && (
              <div className="mt-3">
                <NavLink to={`/u/${uid}/c/none`} className={navCls}>
                  <Inbox className="size-4" /> Unfiled
                  <span className="ml-auto text-xs text-faint">{uncategorized.length}</span>
                </NavLink>
              </div>
            )}

            <button className="btn-ghost mt-3 w-full justify-start text-xs" onClick={() => setForm({ parentId: null })}>
              <Plus className="size-3.5" /> New folder
            </button>
            <div className="mt-2 border-t border-line pt-2">
              <NavLink to={`/u/${uid}/templates`} className={navCls}>
                <LayoutTemplate className="size-4" /> Templates
              <PageViewers path={`/u/${uid}/templates`} />
              </NavLink>
              <NavLink to={`/u/${uid}/history`} className={navCls}>
                <HistoryIcon className="size-4" /> History
              <PageViewers path={`/u/${uid}/history`} />
              </NavLink>
            </div>
          </nav>

          <div className="flex items-center justify-between border-t border-line p-3">
            <span className="text-xs text-faint">Theme</span>
            <ThemeToggle />
          </div>
        </aside>

        <main ref={mainRef} className="relative min-w-0 flex-1 overflow-y-auto">
          {role === 'viewer' && (
            <div className="sticky top-0 z-40 bg-sunken px-4 py-1.5 text-center text-xs text-muted">You can view this shared universe. Changes you make won't be saved online.</div>
          )}
          {syncError && <div className="sticky top-0 z-40 bg-danger-soft px-4 py-1.5 text-center text-xs text-danger">Couldn't sync: {syncError}</div>}
          <Outlet />
          {role && me && <LiveCursors box={mainRef} />}
        </main>
      </div>
      {form && <CategoryForm {...('edit' in form ? { initial: form.edit } : { parentId: form.parentId })} onClose={() => setForm(null)} />}
      {choosing && (
        <TemplateChooser
          folderId={choosing.folderId}
          onPick={(templateId) => (newEntry(choosing.folderId, choosing.name, templateId), setChoosing(null))}
          onClose={() => setChoosing(null)}
        />
      )}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
      </RoomProvider>
    </UniverseContext.Provider>
  )
}

/** One category in the sidebar: its subcategories, then the entries filed directly in it. */
function TreeNode({ cat, depth, onEdit, onAddChild }: { cat: Category; depth: number; onEdit: (c: Category) => void; onAddChild: (parentId: string) => void }) {
  const { universe, categories, entries, newEntry, entryIcon } = useUniverse()
  const [open, setOpen] = useState(depth === 0)
  const kids = childrenOf(categories, cat.id)
  const direct = entries.filter((e) => e.categoryIds.includes(cat.id))
  const sub = subtreeIds(categories, cat.id)
  const total = entries.filter((e) => e.categoryIds.some((c) => sub.has(c))).length
  const hasContent = kids.length > 0 || direct.length > 0

  return (
    <div>
      <div className="group flex items-center gap-0.5 pr-1">
        <button
          className={`text-faint hover:text-ink ${hasContent || depth === 0 ? '' : 'invisible'}`}
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? 'Collapse' : 'Expand'}
        >
          <ChevronRight className={`size-3.5 transition ${open ? 'rotate-90' : ''}`} />
        </button>
        <NavLink to={`/u/${universe.id}/c/${cat.id}`} className={(a) => navCls(a) + ' min-w-0 flex-1 !px-1.5'}>
          <Icon name={iconOf(categories, cat.id)} className="size-4 shrink-0" />
          <span className="truncate">{cat.name}</span>
          <span className="ml-auto text-xs text-faint group-hover:hidden">{total}</span>
        </NavLink>
        <div className="hidden shrink-0 group-hover:flex">
          <button className="btn-ghost !p-1" title="Edit folder" onClick={() => onEdit(cat)}>
            <Pencil className="size-3" />
          </button>
          <button className="btn-ghost !p-1" title="Add subfolder" onClick={() => (setOpen(true), onAddChild(cat.id))}>
            <FolderPlus className="size-3.5" />
          </button>
          <button className="btn-ghost !p-1" title={`New entry in ${cat.name}`} onClick={() => newEntry(cat.id)}>
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>
      {open && (
        <div className="mt-0.5 ml-[7px] border-l border-line pl-1.5">
          {kids.map((k) => (
            <TreeNode key={k.id} cat={k} depth={depth + 1} onEdit={onEdit} onAddChild={onAddChild} />
          ))}
          {direct.map((e) => (
            <NavLink key={e.id} to={`/u/${universe.id}/e/${e.id}`} className={(a) => navCls(a) + ' !py-1 pl-5'}>
              <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
              <span className="truncate">{e.name}</span>
              <Viewers entryId={e.id} />
            </NavLink>
          ))}
          {!hasContent && depth === 0 && <div className="px-2 py-1 pl-5 text-xs text-faint">None yet</div>}
        </div>
      )}
    </div>
  )
}

/** Tiny avatars of people currently looking at an entry (shown in the sidebar). */
function Viewers({ entryId }: { entryId: string }) {
  return <ViewerDots viewers={useViewers(entryId)} />
}
/** Tiny avatars of people on one of the universe's pages (Web, Timeline, …). */
function PageViewers({ path }: { path: string }) {
  return <ViewerDots viewers={usePageViewers(path)} />
}
function ViewerDots({ viewers }: { viewers: ReturnType<typeof useViewers> }) {
  if (!viewers.length) return null
  return (
    <span className="ml-auto flex -space-x-1">
      {viewers.slice(0, 3).map((p) => (
        <Avatar key={p.id} name={p.name} color={p.color} size="size-4 text-[8px]" />
      ))}
    </span>
  )
}
