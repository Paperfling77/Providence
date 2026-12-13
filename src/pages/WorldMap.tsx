import { ChevronRight, ExternalLink, Globe, ImagePlus, LogIn, MapPin as MapPinIcon, Maximize, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCursorSpace } from '../cloud/presence'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Confirm, EntryAvatar, Icon, readImage } from '../components/ui'
import { db, useQuery, type EntrySummary, type MapPin } from '../data'
import { useUniverse } from '../universeContext'

/** Blank maps are a canvas of this size (map units); uploaded images use their own pixel size. */
const BLANK_W = 2400
const BLANK_H = 1600

/**
 * The World Map, and a map for any location inside it. Each map is an uploaded image or a blank
 * canvas; location entries are placed on it as pins. "Go inside" opens the pinned location's own map.
 */
export default function WorldMap() {
  const { owner = 'world' } = useParams()
  const { universe, entries, entryById, entryIcon, entryKind, traitById, traits, editing } = useUniverse()
  const nav = useNavigate()
  const location = useLocation()
  const trail = ((location.state as { trail?: string[] } | null)?.trail ?? (owner === 'world' ? [] : ['world'])) as string[]

  const { data } = useQuery(
    async (s) => {
      const [map, pins, owners, places] = await Promise.all([
        s.getMap(universe.id, owner),
        s.listPins(universe.id, owner),
        s.listMapOwners(universe.id),
        s.listEntryPlaces(universe.id),
      ])
      return { map, pins, owners: new Set(owners), places }
    },
    [universe.id, owner],
  )
  const ownerEntry = owner === 'world' ? undefined : entryById.get(owner)
  const mapW = data?.map?.image ? data.map.width : BLANK_W
  const mapH = data?.map?.image ? data.map.height : BLANK_H

  const boxRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<{ x: number; y: number; k: number } | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [placing, setPlacing] = useState<string | null>(null) // entry id waiting to be placed
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null)
  const [q, setQ] = useState('')
  const [allEntries, setAllEntries] = useState(false)
  const [removingImage, setRemovingImage] = useState(false)

  const fit = () => {
    const el = boxRef.current
    if (!el) return
    const k = Math.min(el.clientWidth / mapW, el.clientHeight / mapH) * 0.92
    setView({ k, x: (el.clientWidth - mapW * k) / 2, y: (el.clientHeight - mapH * k) / 2 })
  }
  // Fit when the map (or its size) changes.
  useEffect(() => {
    if (data) fit()
    setSelected(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, mapW, mapH, !!data])

  // ---- zoom / pan ----
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((v) => {
        if (!v) return v
        const k = Math.min(8, Math.max(0.02, v.k * Math.exp(-e.deltaY * 0.0015)))
        const mx = e.clientX - r.left
        const my = e.clientY - r.top
        return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Cursors of other people are placed in map coordinates, so they line up at any zoom.
  useCursorSpace({
    name: 'map',
    toLocal: (cx, cy) => {
      const r = boxRef.current?.getBoundingClientRect()
      return r && view ? { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k } : null
    },
    toClient: (x, y) => {
      const r = boxRef.current?.getBoundingClientRect()
      return r && view ? { x: r.left + view.x + x * view.k, y: r.top + view.y + y * view.k } : { x: -9999, y: -9999 }
    },
  })

  const toMap = (cx: number, cy: number) => {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: (cx - r.left - view!.x) / view!.k, y: (cy - r.top - view!.y) / view!.k }
  }
  const inBounds = (p: { x: number; y: number }) => ({ x: Math.min(mapW, Math.max(0, p.x)), y: Math.min(mapH, Math.max(0, p.y)) })

  const drag = useRef<{ mode: 'pan' | 'pin'; pin?: MapPin; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null)
  const onBgDown = (e: React.PointerEvent) => {
    if (!view) return
    if (placing && editing) {
      const p = inBounds(toMap(e.clientX, e.clientY))
      db().addPin(universe.id, owner, placing, p.x, p.y)
      setPlacing(null)
      return
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  const onPinDown = (e: React.PointerEvent, pin: MapPin) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode: 'pin', pin, sx: e.clientX, sy: e.clientY, vx: 0, vy: 0, moved: false }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !view) return
    if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.moved = true
    if (d.mode === 'pan') setView({ ...view, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy })
    else if (d.moved && d.pin && editing) setDragPos({ id: d.pin.id, ...inBounds(toMap(e.clientX, e.clientY)) })
  }
  const onUp = async () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'pin' && d.pin) {
      if (d.moved && !editing) setDragPos(null)
      else if (d.moved && dragPos) await db().movePin(d.pin.id, dragPos.x, dragPos.y)
      else setSelected((s) => (s === d.pin!.id ? null : d.pin!.id))
      setDragPos(null)
    } else if (!d.moved) setSelected(null)
  }

  // ---- image ----
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadImage = async (f: File | undefined) => {
    if (!f) return
    const url = await readImage(f, 4096)
    const img = new Image()
    img.onload = () => {
      // Keep pins in the same relative place when the map size changes.
      const sx = img.width / mapW
      const sy = img.height / mapH
      Promise.all((data?.pins ?? []).map((p) => db().movePin(p.id, p.x * sx, p.y * sy))).then(() =>
        db().setMapImage(universe.id, owner, url, img.width, img.height),
      )
    }
    img.src = url
  }
  const removeImage = async () => {
    const sx = BLANK_W / mapW
    const sy = BLANK_H / mapH
    await Promise.all((data?.pins ?? []).map((p) => db().movePin(p.id, p.x * sx, p.y * sy)))
    await db().setMapImage(universe.id, owner, null, BLANK_W, BLANK_H)
  }

  // ---- placeable entries ----
  // Locations are entries whose template is marked "These are locations" (Templates page).
  const placeTemplates = new Set(traits.filter((t) => t.isPlace).map((t) => t.id))
  const isPlace = (e: { id: string; templateId: string | null }) => !!e.templateId && placeTemplates.has(e.templateId)
  const canEnter = (e: { id: string; templateId: string | null }) => !!data?.owners.has(e.id) || isPlace(e)
  const pinnedHere = new Set((data?.pins ?? []).map((p) => p.entryId))
  // ---- filter: show/hide pins by location template, or by a dropdown field such as "Kind" ----
  // Both choices are remembered per universe on this device.
  const locationTypes = traits.filter((t) => t.isPlace)
  const groupFields = locationTypes.flatMap((t) => t.fields.filter((f) => f.kind === 'select' || f.kind === 'multiselect').map((f) => ({ f, t })))
  const [groupBy, setGroupByState] = useState(() => localStorage.getItem(`providence.mapGroup.${universe.id}`) ?? 'template')
  const groupField = groupFields.find((g) => g.f.id === groupBy)
  const mode = groupField ? groupBy : 'template'
  const setGroupBy = (v: string) => (setGroupByState(v), localStorage.setItem(`providence.mapGroup.${universe.id}`, v))
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(`providence.mapHidden2.${universe.id}`) ?? '[]')))
  const setHidden = (next: Set<string>) => {
    setHiddenTypes(next)
    localStorage.setItem(`providence.mapHidden2.${universe.id}`, JSON.stringify([...next]))
  }
  const { data: fieldValues } = useQuery((s) => (groupField ? s.listFieldValues(groupField.f.id) : Promise.resolve([])), [groupField?.f.id])
  const valueMap = useMemo(() => new Map((fieldValues ?? []).map((v) => [v.entryId, v.value])), [fieldValues])
  /** Filter keys an entry falls under: its template, or its value(s) for the chosen field. */
  const keysOf = (e: { id: string; templateId: string | null }): string[] => {
    if (mode === 'template') return e.templateId ? [`t:${e.templateId}`] : []
    const v = valueMap.get(e.id)
    const vals = Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : [String(v)]
    return vals.length ? vals.map((x) => `f:${mode}:${x}`) : [`f:${mode}:`]
  }
  const isHidden = (e: { id: string; templateId: string | null }) => {
    const k = keysOf(e)
    return k.length > 0 && k.every((x) => hiddenTypes.has(x))
  }
  const filterRows: { key: string; label: string; icon?: string; color?: string }[] =
    mode === 'template'
      ? locationTypes.map((t) => ({ key: `t:${t.id}`, label: t.name, icon: t.icon, color: t.color }))
      : [...(groupField!.f.choices ?? []).map((c) => ({ key: `f:${mode}:${c}`, label: c })), { key: `f:${mode}:`, label: `No ${groupField!.f.name.toLowerCase()}` }]
  // Entries whose Location field says they're here, but that aren't pinned on this map yet.
  const locatedHere = useMemo(() => {
    if (owner === 'world') return []
    const ids = new Set((data?.places ?? []).filter((p) => p.placeId === owner).map((p) => p.entryId))
    const f = q.toLowerCase()
    return entries.filter((e) => ids.has(e.id) && !pinnedHere.has(e.id) && e.name.toLowerCase().includes(f))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, data?.places, data?.pins, owner, q])
  const candidates = useMemo(() => {
    const here = new Set(locatedHere.map((e) => e.id))
    const f = q.toLowerCase()
    return entries.filter(
      (e) =>
        e.id !== owner &&
        !pinnedHere.has(e.id) &&
        !here.has(e.id) &&
        !isHidden(e) &&
        (allEntries || !placeTemplates.size || isPlace(e)) &&
        e.name.toLowerCase().includes(f),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, allEntries, traits, q, data?.pins, owner, locatedHere, hiddenTypes, mode, valueMap])

  const goInside = (entryId: string) => nav(`/u/${universe.id}/map/${entryId}`, { state: { trail: [...trail, owner] } })
  const crumbName = (o: string) => (o === 'world' ? 'World' : (entryById.get(o)?.name ?? '?'))

  if (owner !== 'world' && !ownerEntry && entries.length) return <div className="p-10 text-muted">This location no longer exists.</div>

  const selPin = data?.pins.find((p) => p.id === selected)
  const selEntry = selPin ? entryById.get(selPin.entryId) : undefined

  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Toolbar */}
        <div className="flex items-center gap-2 border-b border-line bg-surface px-5 py-3">
          <nav className="flex min-w-0 items-center gap-1 text-sm">
            {trail.map((o, i) => (
              <span key={o + i} className="flex items-center gap-1">
                <Link to={o === 'world' ? `/u/${universe.id}/map` : `/u/${universe.id}/map/${o}`} state={{ trail: trail.slice(0, i) }} className="text-muted hover:text-ink">
                  {crumbName(o)}
                </Link>
                <ChevronRight className="size-3.5 text-faint" />
              </span>
            ))}
            <h1 className="flex items-center gap-1.5 truncate text-lg font-semibold">
              {owner === 'world' && <Globe className="size-4 text-accent" />}
              {crumbName(owner)}
            </h1>
            {ownerEntry && (
              <Link to={`/u/${universe.id}/e/${owner}`} className="btn-ghost !p-1" title="Open this location's entry">
                <ExternalLink className="size-3.5" />
              </Link>
            )}
          </nav>
          <div className="ml-auto flex gap-2">
            <button className="edit-only btn-secondary !py-1.5" onClick={() => fileRef.current?.click()}>
              <ImagePlus className="size-4" /> {data?.map?.image ? 'Replace image' : 'Upload map image'}
            </button>
            {data?.map?.image && (
              <button className="edit-only btn-secondary !px-2.5 !py-1.5" title="Remove image (keep pins on a blank map)" onClick={() => setRemovingImage(true)}>
                <Trash2 className="size-4" />
              </button>
            )}
            <button className="btn-secondary !px-2.5 !py-1.5" onClick={fit} title="Fit map">
              <Maximize className="size-4" />
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => (uploadImage(e.target.files?.[0]), (e.target.value = ''))} />
          </div>
        </div>

        {/* Map */}
        <div
          ref={boxRef}
          className={`no-native-drag relative min-h-0 flex-1 touch-none overflow-hidden bg-sunken select-none ${placing ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
          onPointerDown={onBgDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDragStart={(e) => e.preventDefault()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const id = e.dataTransfer.getData('text/entry-id')
            if (!id || !view || !editing) return
            const p = inBounds(toMap(e.clientX, e.clientY))
            db().addPin(universe.id, owner, id, p.x, p.y)
          }}
        >
          {view && (
            <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: mapW, height: mapH }}>
              {data?.map?.image ? (
                <img src={data.map.image} alt="" draggable={false} className="pointer-events-none size-full rounded-sm shadow-card" />
              ) : (
                <div
                  className="size-full rounded-xl border-2 border-dashed border-line-strong bg-surface"
                  style={{ backgroundImage: 'radial-gradient(var(--line-strong) 1.5px, transparent 1.5px)', backgroundSize: '40px 40px' }}
                />
              )}
            </div>
          )}

          {/* Pins (drawn at screen size so they stay readable at any zoom) */}
          {view &&
            data?.pins.map((p) => {
              const e = entryById.get(p.entryId)
              if (!e || isHidden(e)) return null
              const at = dragPos?.id === p.id ? dragPos : p
              const type = e.templateId ? traitById.get(e.templateId) : undefined
              const color = type?.color || 'var(--accent)'
              const hasMap = data.owners.has(e.id)
              return (
                <div
                  key={p.id}
                  className="absolute cursor-pointer"
                  // The pin's point (bottom of the stem: 40px head + 8px stem) sits exactly on the spot.
                  style={{ left: at.x * view.k + view.x, top: at.y * view.k + view.y, transform: 'translate(-50%, -48px)', zIndex: selected === p.id ? 5 : 1 }}
                  onPointerDown={(ev) => onPinDown(ev, p)}
                  onDoubleClick={() => canEnter(e) && goInside(e.id)}
                >
                  <div className="flex flex-col items-center">
                    <div className={`rounded-full border-2 bg-surface p-0.5 shadow-card ${selected === p.id ? 'ring-4 ring-accent/30' : ''}`} style={{ borderColor: color }}>
                      <EntryAvatar entry={e} icon={entryIcon(e)} size="size-8" iconSize="size-4" rounded="rounded-full" />
                    </div>
                    <div className="h-2 w-0.5" style={{ background: color }} />
                    <div className="mt-0.5 flex items-center gap-1 rounded-md bg-surface/90 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap shadow-card">
                      {e.name}
                      {hasMap && <span title="Has its own map" className="size-1.5 rounded-full bg-accent" />}
                    </div>
                  </div>
                </div>
              )
            })}

          {/* Filter: show or hide each kind of location (by template or by a field like Kind) */}
          {locationTypes.length > 0 && (
            <div className="card absolute top-3 left-3 z-10 w-56 p-3 text-sm" onPointerDown={(ev) => ev.stopPropagation()}>
              <div className="mb-2 flex items-center gap-2">
                <span className="label !mb-0">Sort by</span>
                <select className="input flex-1 !py-1 text-xs" value={mode} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="template">Entry type</option>
                  {groupFields.map(({ f, t }) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                      {locationTypes.length > 1 ? ` (${t.name})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="max-h-72 space-y-0.5 overflow-y-auto">
                {filterRows.map((r) => {
                  const n = (data?.pins ?? []).filter((p) => {
                    const e = entryById.get(p.entryId)
                    return e && keysOf(e).includes(r.key)
                  }).length
                  // Field values: only list the ones on this map (or hidden), so long dropdowns stay short.
                  if (mode !== 'template' && !n && !hiddenTypes.has(r.key)) return null
                  return (
                    <label key={r.key} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-hover">
                      <input
                        type="checkbox"
                        checked={!hiddenTypes.has(r.key)}
                        onChange={() => {
                          const next = new Set(hiddenTypes)
                          if (next.has(r.key)) next.delete(r.key)
                          else next.add(r.key)
                          setHidden(next)
                        }}
                        className="accent-[var(--accent)]"
                      />
                      {r.icon && (
                        <span style={r.color ? { color: r.color } : undefined} className="text-muted">
                          <Icon name={r.icon} className="size-3.5" />
                        </span>
                      )}
                      <span className={`flex-1 truncate ${n ? '' : 'text-faint'}`}>{r.label}</span>
                      <span className="text-xs text-faint">{n}</span>
                    </label>
                  )
                })}
              </div>
              <div className="mt-1.5 flex gap-2 px-1.5 text-xs">
                <button className="text-accent-ink hover:underline" onClick={() => setHidden(new Set([...hiddenTypes].filter((k) => !filterRows.some((r) => r.key === k))))}>All</button>
                <button className="text-accent-ink hover:underline" onClick={() => setHidden(new Set([...hiddenTypes, ...filterRows.map((r) => r.key)]))}>None</button>
              </div>
            </div>
          )}

          {/* Pin preview */}
          {view && selPin && selEntry && (
            <PinCard
              entry={selEntry}
              kind={entryKind(selEntry)}
              at={{ x: selPin.x * view.k + view.x, y: selPin.y * view.k + view.y }}
              hasMap={canEnter(selEntry)}
              onOpen={() => nav(`/u/${universe.id}/e/${selEntry.id}`)}
              onInside={() => goInside(selEntry.id)}
              onRemove={() => (db().removePin(selPin.id), setSelected(null))}
              onClose={() => setSelected(null)}
            />
          )}

          {placing && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-ink px-3 py-1.5 text-sm text-app shadow-card">
              Click the map to place {entryById.get(placing)?.name} · Esc to cancel
            </div>
          )}
          {!data?.pins.length && !placing && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-lg bg-surface/90 px-3 py-2 text-sm text-muted shadow-card">
              Drag a location from the right onto the map, or click one and then click the map.
            </div>
          )}
        </div>
      </div>

      {/* Side panel */}
      <aside className="flex h-64 w-full shrink-0 flex-col border-t border-line bg-surface md:h-auto md:w-64 md:border-t-0 md:border-l">
        <div className="border-b border-line p-3">
          <div className="label">Place on this map</div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-faint" />
            <input className="input !py-1.5 !pl-8" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={allEntries} onChange={(e) => setAllEntries(e.target.checked)} className="accent-[var(--accent)]" />
            Show all entries, not only locations
          </label>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {locatedHere.length > 0 && (
            <>
              <div className="label px-2" title="Their Location field says they're here">Located here, not placed yet</div>
              {locatedHere.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  icon={entryIcon(e)}
                  active={placing === e.id}
                  onClick={() => editing && setPlacing(placing === e.id ? null : e.id)}
                  draggable={editing}
                />
              ))}
              <div className="label mt-4 px-2">Other entries</div>
            </>
          )}
          {candidates.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              icon={entryIcon(e)}
              active={placing === e.id}
              onClick={() => editing && setPlacing(placing === e.id ? null : e.id)}
              draggable={editing}
            />
          ))}
          {!candidates.length && <p className="px-2 py-2 text-xs text-faint">Nothing left to place.</p>}

          {!!data?.pins.length && (
            <>
              <div className="label mt-4 px-2">On this map</div>
              {data.pins.map((p) => {
                const e = entryById.get(p.entryId)
                if (!e) return null
                return (
                  <div key={p.id} className={`group flex items-center ${isHidden(e) ? 'opacity-40' : ''}`} title={isHidden(e) ? 'Hidden by the filter' : undefined}>
                    <EntryRow entry={e} icon={entryIcon(e)} active={selected === p.id} onClick={() => setSelected(p.id)} />
                    {canEnter(e) && (
                      <button className="btn-ghost !p-1" title="Go inside" onClick={() => goInside(e.id)}>
                        <LogIn className="size-3.5" />
                      </button>
                    )}
                  </div>
                )
              })}
            </>
          )}
        </div>
      </aside>

      <EscListener onEsc={() => (setPlacing(null), setSelected(null))} />
      {removingImage && (
        <Confirm
          title="Remove map image?"
          message="The pins stay, on a blank map. You can upload a new image any time."
          confirmLabel="Remove"
          onConfirm={removeImage}
          onClose={() => setRemovingImage(false)}
        />
      )}
    </div>
  )
}

function EntryRow({ entry, icon, active, onClick, draggable }: { entry: EntrySummary; icon: string; active: boolean; onClick: () => void; draggable?: boolean }) {
  return (
    <button
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/entry-id', entry.id)}
      onClick={onClick}
      className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${active ? 'bg-accent-soft text-accent-ink' : 'hover:bg-hover'}`}
    >
      <EntryAvatar entry={entry} icon={icon} size="size-5" iconSize="size-3" rounded="rounded" />
      <span className="truncate">{entry.name}</span>
    </button>
  )
}

function PinCard({
  entry,
  kind,
  at,
  hasMap,
  onOpen,
  onInside,
  onRemove,
  onClose,
}: {
  entry: EntrySummary
  kind: string
  at: { x: number; y: number }
  hasMap: boolean
  onOpen: () => void
  onInside: () => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <div className="card absolute z-10 w-64 overflow-hidden" style={{ left: at.x + 24, top: Math.max(8, at.y - 90) }} onPointerDown={(e) => e.stopPropagation()}>
      {entry.image && <img src={entry.image} alt="" className="h-24 w-full object-cover" />}
      <div className="p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{entry.name}</div>
            <div className="text-xs text-muted">{kind}</div>
          </div>
          <button className="btn-ghost -mt-1 -mr-1 !p-1" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        {entry.summary && <p className="mt-1 line-clamp-3 text-sm text-muted">{entry.summary}</p>}
        <div className="mt-3 flex gap-1.5">
          <button className="btn-primary flex-1 !px-2 !py-1.5 text-xs" onClick={onInside}>
            <LogIn className="size-3.5" /> {hasMap ? 'Go inside' : 'Make its map'}
          </button>
          <button className="btn-secondary !px-2 !py-1.5 text-xs" onClick={onOpen} title="Open entry">
            <ExternalLink className="size-3.5" />
          </button>
          <button className="edit-only btn-secondary !px-2 !py-1.5 text-xs hover:!text-danger" onClick={onRemove} title="Remove pin (the entry is kept)">
            <MapPinIcon className="size-3.5" />
            <X className="-ml-1 size-3" />
          </button>
        </div>
      </div>
    </div>
  )
}

function EscListener({ onEsc }: { onEsc: () => void }) {
  const ref = useRef(onEsc)
  ref.current = onEsc
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && ref.current()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  return null
}
