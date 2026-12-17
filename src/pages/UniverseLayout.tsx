import { ArrowLeft, ChevronRight, Menu, X, FolderPlus, Eye, Inbox, LayoutDashboard, LayoutTemplate, GanttChart, History as HistoryIcon, Map as MapIcon, Pencil, Plus, Search, Shapes, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router'
import { normalize, type Calendar } from '../calendar'
import { useScrollMemory } from '../navHistory'
import { childrenOf, iconOf, subtreeIds } from '../categories'
import { AuthDialog, Avatar, useProfile } from '../cloud/auth'
import { LiveCursors, PeerAvatars, RoomProvider, usePageViewers, useRoom, useViewers } from '../cloud/presence'
import { supabase } from '../cloud/client'
import { APP_VERSION, isNewer, OFFICIAL_BUILD } from '../updates'
import { discardWaiting, pauseSending, pullUniverse, resumeSending, sharedUniverses, subscribeUniverse, useConnection, useSkippedUploads, useUploadProblem } from '../cloud/sync'
import CategoryForm from '../components/CategoryForm'
import CommandPalette from '../components/CommandPalette'
import TemplateChooser from '../components/TemplateChooser'
import ThemeToggle from '../components/ThemeToggle'
import { Confirm, EntryAvatar, Icon, UniverseMark } from '../components/ui'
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
  // Edit / view mode, remembered per universe on this device.
  const [viewMode, setViewMode] = useState(() => localStorage.getItem(`providence.mode.${uid}`) === 'view')
  useEffect(() => setViewMode(localStorage.getItem(`providence.mode.${uid}`) === 'view'), [uid])
  const [dragKind, setDragKind] = useState<'entry' | 'folder' | null>(null)
  const [overUnfiled, setOverUnfiled] = useState(false)
  const [form, setForm] = useState<FormState>(null)
  const me = useProfile()
  const mainRef = useRef<HTMLElement>(null)
  useScrollMemory(mainRef)
  // Narrow screens (phones): the sidebar slides in from the left, and closes when you pick a page.
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setMenuOpen(false), [pathname])
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  // Shared universe? Then (when signed in) catch up with the online copy and listen for changes.
  const [role, setRole] = useState<string | null>(null)
  useEffect(() => {
    sharedUniverses().then((m) => setRole(m.get(uid) ?? null))
  }, [uid, data])
  const [syncError, setSyncError] = useState<string | null>(null)
  const uploadProblem = useUploadProblem()
  const [skippedUploads, clearSkipped] = useSkippedUploads()
  // Someone opened this shared universe with a newer Providence: this copy only views until updated.
  const [newerVersion, setNewerVersion] = useState<string | null>(null)
  useEffect(() => {
    setNewerVersion(null)
    if (!role || !me) return
    let live = true
    // Local builds only check (they report 0.0.0), so a not-yet-released version can't make the
    // server refuse everyone else's edits.
    supabase.rpc('pv_note_version', { u: uid, v: OFFICIAL_BUILD ? APP_VERSION : '0.0.0' }).then(({ data: v, error }) => {
      // (If the server hasn't been set up for this yet, carry on as before.)
      if (live && !error && typeof v === 'string' && isNewer(v, APP_VERSION)) setNewerVersion(v)
    })
    return () => {
      live = false
    }
  }, [uid, role, me?.id])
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
      canEdit: role !== 'viewer' && !newerVersion,
      editing: role !== 'viewer' && !newerVersion && !viewMode,
      setEditing: (on: boolean) => {
        localStorage.setItem(`providence.mode.${uid}`, on ? 'edit' : 'view')
        setViewMode(!on)
      },
    }
  }, [data, newEntry, role, viewMode, uid, newerVersion])

  if (data && !data.universe) return <OpenShared universeId={uid} />
  // The browser tab's title: the page you're on and the universe (also read out by screen readers).
  const pageTitle = useMemo(() => {
    if (!ctx) return null
    const part = pathname.split('/')[3] ?? ''
    const id = pathname.split('/')[4]
    const named: Record<string, string> = { web: 'Web', timeline: 'Timeline', map: 'World Map', types: 'Entry Types', templates: 'Templates', history: 'History' }
    if (part === 'e') return ctx.entries.find((e) => e.id === id)?.name || 'Untitled entry'
    if (part === 'c') return id === 'none' ? 'Unfiled' : ctx.categories.find((c) => c.id === id)?.name ?? null
    return named[part] ?? null
  }, [ctx, pathname])
  useEffect(() => {
    if (!ctx) return
    document.title = [pageTitle, ctx.universe.name, 'Providence'].filter(Boolean).join(' · ')
  }, [ctx, pageTitle])
  if (!ctx) return null
  const uncategorized = ctx.entries.filter((e) => !e.categoryIds.length)

  return (
    <UniverseContext.Provider value={ctx}>
      <RoomProvider universeId={uid} enabled={!!role && !!me}>
      <div className="flex h-full" data-mode={ctx.editing ? 'edit' : 'view'}>
        {menuOpen && <div className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
        <aside
          id="universe-menu"
          aria-label={`${ctx.universe.name} menu`}
          className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-line bg-surface shadow-xl transition-transform md:static md:z-auto md:w-64 md:translate-x-0 md:shadow-none ${menuOpen ? 'translate-x-0' : 'max-md:invisible -translate-x-full'}`}
        >
          <div className="border-b border-line p-3">
            <div className="mb-2 -ml-1 flex items-center justify-between">
              <Link to="/" className="btn-ghost text-xs">
                <ArrowLeft className="size-3.5" /> Universes
              </Link>
              <button type="button" className="btn-ghost !p-1.5 md:hidden" onClick={() => setMenuOpen(false)} aria-label="Close menu">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex items-center gap-2.5 px-1">
              <UniverseMark universe={ctx.universe} />
              <div className="min-w-0 flex-1 truncate font-semibold">{ctx.universe.name}</div>
              <PeerAvatars max={3} />
            </div>
            <ModeSwitch />
            <button
              onClick={() => setPaletteOpen(true)}
              className="mt-3 flex w-full items-center gap-2 rounded-lg border border-line bg-sunken px-2.5 py-1.5 text-sm text-faint hover:border-line-strong"
            >
              <Search className="size-3.5" /> Search
              <kbd className="ml-auto rounded border border-line bg-surface px-1.5 text-[10px] text-muted">Ctrl K</kbd>
            </button>
          </div>

          <nav
            className="flex-1 overflow-y-auto p-2"
            onDragStart={() => setDragKind(dragging?.kind ?? null)}
            onDragEnd={() => setDragKind(null)}
            // Dropping a folder on empty space moves it to the top level.
            onDragOver={(e) => dragging?.kind === 'folder' && e.preventDefault()}
            onDrop={(e) => {
              const d = dragging
              dragging = null
              setDragKind(null)
              if (d?.kind === 'folder') (e.preventDefault(), dropFolder(ctx.categories, d.id, null, 'into'))
            }}
          >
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

            {(uncategorized.length > 0 || dragKind === 'entry') && (
              <div
                className={`mt-3 rounded-md ${overUnfiled ? 'bg-accent-soft ring-1 ring-accent' : ''}`}
                onDragOver={(e) => {
                  if (dragging?.kind !== 'entry' || !dragging.from) return
                  e.preventDefault()
                  e.stopPropagation()
                  setOverUnfiled(true)
                }}
                onDragLeave={() => setOverUnfiled(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setOverUnfiled(false)
                  const d = dragging
                  dragging = null
                  if (d?.kind === 'entry') dropEntry(ctx.entries, d.id, d.from, null, false)
                }}
              >
                <NavLink to={`/u/${uid}/c/none`} className={navCls}>
                  <Inbox className="size-4" /> Unfiled
                  <UnfiledViewers ids={uncategorized.map((e) => e.id)} />
                  <span className="ml-auto text-xs text-faint">{uncategorized.length}</span>
                </NavLink>
              </div>
            )}

            <button className="edit-only btn-ghost mt-3 w-full justify-start text-xs" onClick={() => setForm({ parentId: null })}>
              <Plus className="size-3.5" /> New folder
            </button>
            <div className="mt-2 border-t border-line pt-2">
              <NavLink to={`/u/${uid}/types`} className={navCls}>
                <Shapes className="size-4" /> Entry Types
                <PageViewers path={`/u/${uid}/types`} />
              </NavLink>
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

          {role && me && <ConnectionStatus universeId={uid} role={role} name={data?.universe?.name ?? 'this universe'} />}
          <div className="flex items-center justify-between border-t border-line p-3">
            <span className="text-xs text-faint">Theme</span>
            <ThemeToggle />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line bg-surface px-2 py-1.5 md:hidden">
          <button type="button" className="btn-ghost !p-2" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen} aria-controls="universe-menu">
            <Menu className="size-5" />
          </button>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{ctx.universe.name}</span>
          <button type="button" className="btn-ghost !p-2" onClick={() => setPaletteOpen(true)} aria-label="Search">
            <Search className="size-5" />
          </button>
        </div>
        <main ref={mainRef} className="relative min-w-0 flex-1 overflow-y-auto">
          {role === 'viewer' && (
            <div className="sticky top-0 z-40 bg-sunken px-4 py-1.5 text-center text-xs text-muted">You have view-only access to this shared universe.</div>
          )}
          {newerVersion && (
            <div className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-accent-soft px-4 py-1.5 text-center text-xs text-accent-ink">
              Someone is using Providence {newerVersion} in this universe. Update (on the Universes page) to keep editing; until then you can view it.
            </div>
          )}
          {uploadProblem && role && role !== 'viewer' && (
            <div className="sticky top-0 z-40 bg-danger-soft px-4 py-1.5 text-center text-xs text-danger" title={uploadProblem}>
              {uploadProblem.length > 220 ? uploadProblem.slice(0, 220) + '…' : uploadProblem}
            </div>
          )}
          {skippedUploads.length > 0 && role && role !== 'viewer' && (
            <div className="sticky top-0 z-40 flex items-center gap-3 bg-amber-400/15 px-4 py-1.5 text-xs text-amber-600 dark:text-amber-300">
              <span className="min-w-0 flex-1 truncate" title={skippedUploads.join(String.fromCharCode(10))}>
                {skippedUploads.length === 1 ? 'One change' : `${skippedUploads.length} changes`} couldn't be uploaded and {skippedUploads.length === 1 ? 'was' : 'were'} skipped, so
                everything else could sync. They're still on this device. {skippedUploads[0]}
                {skippedUploads.length > 1 ? ` (+${skippedUploads.length - 1} more: hover to see)` : ''}
              </span>
              <button className="shrink-0 underline" onClick={clearSkipped}>Dismiss</button>
            </div>
          )}
          {syncError && <div className="sticky top-0 z-40 bg-danger-soft px-4 py-1.5 text-center text-xs text-danger">Couldn't sync: {syncError}</div>}
          <Outlet />
          {role && me && <LiveCursors box={mainRef} />}
        </main>
        </div>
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

/** What's being dragged in the sidebar (dataTransfer can't be read while hovering). */
let dragging: { kind: 'entry'; id: string; from: string | null } | { kind: 'folder'; id: string } | null = null
type DropAt = 'before' | 'into' | 'after'

/** Where a drop on a folder row lands: top/bottom edge = beside it (folders only), middle = inside. */
function dropZone(e: React.DragEvent): DropAt {
  if (dragging?.kind !== 'folder') return 'into'
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const f = (e.clientY - r.top) / r.height
  return f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'into'
}

/** Files an entry into a folder (moving it out of the one it was dragged from; Ctrl keeps both). */
async function dropEntry(entries: { id: string; categoryIds: string[] }[], id: string, from: string | null, to: string | null, copy: boolean) {
  const e = entries.find((x) => x.id === id)
  if (!e || from === to) return
  const ids = copy || !from ? [...e.categoryIds] : e.categoryIds.filter((c) => c !== from)
  if (to !== null && !ids.includes(to)) ids.push(to)
  await db().updateEntry(id, { categoryIds: ids })
}

/** Moves a folder inside another (or to the top level), or beside it, renumbering the siblings. */
async function dropFolder(categories: Category[], id: string, target: Category | null, at: DropAt) {
  if (target && (target.id === id || subtreeIds(categories, id).has(target.id))) return
  const parentId = at === 'into' || !target ? (target?.id ?? null) : target.parentId
  const siblings = childrenOf(categories, parentId).filter((c) => c.id !== id)
  let i = siblings.length
  if (target && at !== 'into') i = siblings.findIndex((c) => c.id === target.id) + (at === 'after' ? 1 : 0)
  const moving = categories.find((c) => c.id === id)!
  siblings.splice(i, 0, moving)
  for (const [n, c] of siblings.entries()) {
    if (c.id === id) await db().updateCategory(id, { parentId, sort: n })
    else if (c.sort !== n) await db().updateCategory(c.id, { sort: n })
  }
}

/** One category in the sidebar: its subcategories, then the entries filed directly in it. */
function TreeNode({ cat, depth, onEdit, onAddChild }: { cat: Category; depth: number; onEdit: (c: Category) => void; onAddChild: (parentId: string) => void }) {
  const { universe, categories, entries, newEntry, entryIcon, editing } = useUniverse()
  const [open, setOpen] = useState(depth === 0)
  const [over, setOver] = useState<DropAt | null>(null)
  const openTimer = useRef<number | undefined>(undefined)
  const kids = childrenOf(categories, cat.id)
  const direct = entries.filter((e) => e.categoryIds.includes(cat.id))
  const sub = subtreeIds(categories, cat.id)
  const total = entries.filter((e) => e.categoryIds.some((c) => sub.has(c))).length
  const hasContent = kids.length > 0 || direct.length > 0

  return (
    <div>
      <div
        className={`group relative flex items-center gap-0.5 rounded-md pr-1 ${over === 'into' ? 'bg-accent-soft ring-1 ring-accent' : ''}`}
        draggable={editing}
        onDragStart={(e) => {
          dragging = { kind: 'folder', id: cat.id }
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', cat.name)
        }}
        onDragEnd={() => (dragging = null)}
        onDragOver={(e) => {
          if (!dragging || (dragging.kind === 'folder' && (dragging.id === cat.id || subtreeIds(categories, dragging.id).has(cat.id)))) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = dragging.kind === 'entry' && e.ctrlKey ? 'copy' : 'move'
          const z = dropZone(e)
          setOver(z)
          // Hovering in the middle of a closed folder opens it, so you can drop deeper.
          if (z === 'into' && !open && openTimer.current === undefined) openTimer.current = window.setTimeout(() => setOpen(true), 600)
        }}
        onDragLeave={() => (setOver(null), window.clearTimeout(openTimer.current), (openTimer.current = undefined))}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const d = dragging
          const z = dropZone(e)
          setOver(null)
          window.clearTimeout(openTimer.current)
          openTimer.current = undefined
          dragging = null
          if (!d) return
          if (d.kind === 'entry') dropEntry(entries, d.id, d.from, cat.id, e.ctrlKey).then(() => setOpen(true))
          else dropFolder(categories, d.id, cat, z)
        }}
      >
        {over === 'before' && <span className="pointer-events-none absolute -top-px right-1 left-4 h-0.5 rounded bg-accent" />}
        {over === 'after' && <span className="pointer-events-none absolute right-1 -bottom-px left-4 h-0.5 rounded bg-accent" />}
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
        <div className="edit-only hidden shrink-0 group-hover:flex">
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
            <NavLink
              key={e.id}
              to={`/u/${universe.id}/e/${e.id}`}
              className={(a) => navCls(a) + ' !py-1 pl-5'}
              draggable={editing}
              onDragStart={(ev) => {
                dragging = { kind: 'entry', id: e.id, from: cat.id }
                ev.dataTransfer.effectAllowed = 'copyMove'
                ev.dataTransfer.setData('text/plain', e.name)
              }}
              onDragEnd={() => (dragging = null)}
            >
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

/** Whether this shared universe is connected, and how many of your changes are still waiting to go up. */
/** Waiting changes at or above this show Pause and Discard (small batches go out in a moment). */
const SHOW_CONTROLS_AT = 25

function ConnectionStatus({ universeId, role, name }: { universeId: string; role: string; name: string }) {
  const c = useConnection(universeId, true)
  const [confirming, setConfirming] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!c) return null
  const { state, waiting, problem, held } = c
  const dot = discarding || held ? 'bg-amber-400' : state === 'live' ? (waiting ? 'bg-amber-400' : 'bg-emerald-500') : state === 'connecting' ? 'bg-amber-400 animate-pulse' : 'bg-faint'
  const label = discarding ? 'Discarding…' : held && waiting ? 'Paused' : state === 'offline' ? 'Offline' : state === 'connecting' ? 'Connecting…' : waiting ? 'Sending…' : 'Live'
  const detail = waiting ? `${waiting} change${waiting === 1 ? '' : 's'} waiting` : 'All changes sent'
  const title =
    held && waiting
      ? "These changes are saved on this device but not being sent. Send them, or discard them to go back to the online copy."
      : state === 'offline'
        ? "No internet connection. Keep working: your changes are saved here and sent when you're back online."
        : state === 'connecting'
          ? "Joining the shared universe. Your changes are saved here and sent once it's connected."
          : waiting
            ? problem ?? 'Your latest changes are on their way to the server.'
            : "Connected: your changes have reached the server, and others' changes arrive live."
  const controls = role !== 'viewer' && !discarding && waiting > 0 && (held || waiting >= SHOW_CONTROLS_AT)
  const discard = async () => {
    setDiscarding(true)
    setError(null)
    try {
      await discardWaiting(universeId, role)
    } catch (e) {
      setError(`Couldn't reload the online copy: ${(e as Error).message ?? e}. Your changes are on hold; try again.`)
      pauseSending(universeId)
    } finally {
      setDiscarding(false)
    }
  }
  return (
    <div className="border-t border-line px-3 py-2 text-xs text-muted" title={title}>
      <div className="flex items-center gap-2">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} />
        <span className="font-medium text-ink">{label}</span>
        <span className="ml-auto truncate text-faint">{detail}</span>
      </div>
      {held && waiting > 0 && !discarding && <p className="mt-1.5">Not being sent. Send them, or discard them and go back to the online copy.</p>}
      {controls && (
        <div className="mt-1.5 flex gap-1.5">
          {held ? (
            <button className="btn-secondary flex-1 justify-center !px-2 !py-1 text-xs" onClick={() => resumeSending(universeId)}>Send them</button>
          ) : (
            <button className="btn-secondary flex-1 justify-center !px-2 !py-1 text-xs" onClick={() => pauseSending(universeId)}>Pause</button>
          )}
          <button className="btn-secondary flex-1 justify-center !px-2 !py-1 text-xs text-danger" onClick={() => setConfirming(true)}>Discard…</button>
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-danger">{error}</p>}
      {confirming && (
        <Confirm
          title="Discard waiting changes?"
          confirmLabel={`Discard ${waiting} change${waiting === 1 ? '' : 's'}`}
          message={
            <>
              <p>
                The {waiting} change{waiting === 1 ? '' : 's'} on this device that haven't reached the server will be thrown away, and {name} is reloaded from the online copy:
                the version everyone else sees now.
              </p>
              <p className="mt-2">A snapshot of how {name} looks on this device is added to History first, so you can still get it back.</p>
            </>
          }
          onConfirm={discard}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  )
}

/**
 * A link to a universe this device doesn't have yet (e.g. shared with you, opened in a new browser):
 * if you're a member online, download it and carry on to the linked page; otherwise say why not.
 */
function OpenShared({ universeId }: { universeId: string }) {
  const me = useProfile()
  const [state, setState] = useState<'checking' | 'signin' | 'nope' | 'error'>('checking')
  const [signingIn, setSigningIn] = useState(false)
  useEffect(() => {
    if (!me) return setState('signin')
    setState('checking')
    let live = true
    supabase
      .from('pv_members')
      .select('role')
      .eq('universe_id', universeId)
      .eq('user_id', me.id)
      .maybeSingle()
      .then(async ({ data, error }) => {
        if (!live) return
        if (error) return setState('error')
        if (!data) return setState('nope')
        try {
          await pullUniverse(universeId, (data as { role: string }).role) // the page then loads normally
        } catch {
          if (live) setState('error')
        }
      })
    return () => {
      live = false
    }
  }, [me?.id, universeId])
  const back = (
    <Link className="text-accent-ink underline" to="/">
      Back to universes
    </Link>
  )
  return (
    <div className="mx-auto max-w-md p-10 text-center">
      {state === 'checking' && <p className="text-muted">Opening the shared universe…</p>}
      {state === 'signin' && (
        <>
          <p className="mb-3 text-muted">This universe isn't on this device. If it's been shared with you, sign in to open it.</p>
          <button className="btn-primary" onClick={() => setSigningIn(true)}>Sign in</button>
          <p className="mt-4 text-sm">{back}</p>
          {signingIn && <AuthDialog onClose={() => setSigningIn(false)} />}
        </>
      )}
      {state === 'nope' && <p className="text-muted">This universe isn't on this device, and it hasn't been shared with your account. {back}</p>}
      {state === 'error' && <p className="text-muted">Couldn't reach the server to open this universe. Check your connection and try again. {back}</p>}
    </div>
  )
}

/** Switches between editing and just reading (view-only members only get Viewing). */
function ModeSwitch() {
  const { editing, canEdit, setEditing } = useUniverse()
  const opt = (on: boolean, label: string, icon: React.ReactNode) => (
    <button
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1 text-xs font-medium transition ${editing === on ? 'bg-surface text-ink shadow-sm' : 'text-faint hover:text-ink'}`}
      onClick={() => setEditing(on)}
      disabled={on && !canEdit}
      title={on && !canEdit ? 'You have view-only access' : undefined}
    >
      {icon} {label}
    </button>
  )
  return (
    <div className="mt-3 flex gap-1 rounded-lg bg-sunken p-0.5">
      {opt(true, 'Editing', <Pencil className="size-3" />)}
      {opt(false, 'Viewing', <Eye className="size-3" />)}
    </div>
  )
}

/** Tiny avatars of people currently looking at an entry (shown in the sidebar). */
function Viewers({ entryId }: { entryId: string }) {
  return <ViewerDots viewers={useViewers(entryId)} />
}
/** People on entries that aren't in any folder (those entries aren't listed in the sidebar). */
function UnfiledViewers({ ids }: { ids: string[] }) {
  const { peers } = useRoom()
  const set = new Set(ids)
  return <ViewerDots viewers={[...new Map(peers.filter((p) => p.entryId && set.has(p.entryId)).map((p) => [p.id, p])).values()]} />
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
