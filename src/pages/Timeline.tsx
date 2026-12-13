import { CalendarCog, Layers, Maximize, Plus, StickyNote } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCursorSpace } from '../cloud/presence'
import { useNavigate } from 'react-router'
import {
  formatDate,
  fromTicks,
  minutesPerDay,
  minutesPerYear,
  naturalPrecision,
  normalize,
  rulerTicks,
  toTicks,
  type Calendar,
} from '../calendar'
import { CalendarDialog, EraDialog, EventDialog } from '../components/timeline/TimelineDialogs'
import { EntryAvatar } from '../components/ui'
import { useQuery, type Era, type TimelineEvent } from '../data'
import { useUniverse } from '../universeContext'

const RULER_H = 44
const ERA_ROW = 28
const LANE_H = 58
const CARD_W = 190
const MIN_PPM = 1e-10 // pixels per minute: fully zoomed out (millions of years)
const MAX_PPM = 20 // fully zoomed in (minutes)

/** A timeline item: a stored event, or (with `auto` = the field name) an entry's Date field. */
type TlEvent = TimelineEvent & { auto?: string }

interface View {
  start: number // ticks at the left edge
  ppm: number // pixels per minute
}

/**
 * Horizontal timeline: a ruler in the universe's own calendar, nested era bands, and events
 * (linked entries or quick notes) stacked in lanes so they never overlap.
 * Scroll to zoom around the cursor, drag to move, double-click empty space to add an event.
 */
export default function Timeline() {
  const { universe, entryById, entryIcon, traitById, editing } = useUniverse()
  const nav = useNavigate()
  const { data: raw } = useQuery(
    async (s) => {
      const [calendar, eras, ownEvents, dates] = await Promise.all([
        s.getCalendar(universe.id),
        s.listEras(universe.id),
        s.listEvents(universe.id),
        s.listEntryDates(universe.id),
      ])
      // Entries with a Date field appear automatically (they can't be edited here; open the entry).
      const auto: TlEvent[] = dates.map((d) => ({
        id: `auto:${d.entryId}:${d.fieldId}`,
        universeId: universe.id,
        entryId: d.entryId,
        title: '',
        text: '',
        image: null,
        color: '',
        start: d.start,
        end: d.end,
        auto: d.fieldName,
      }))
      return { cal: normalize(calendar as Partial<Calendar>), eras, ownEvents: ownEvents as TlEvent[], auto }
    },
    [universe.id],
  )
  const [showDates, setShowDates] = useState(() => localStorage.getItem('providence.timeline.dates') !== 'off')
  useEffect(() => localStorage.setItem('providence.timeline.dates', showDates ? 'on' : 'off'), [showDates])
  const data = useMemo(
    () => (raw ? { cal: raw.cal, eras: raw.eras, events: showDates ? [...raw.ownEvents, ...raw.auto] : raw.ownEvents, autoCount: raw.auto.length } : undefined),
    [raw, showDates],
  )
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1000)
  const [boxH, setBoxH] = useState(600)
  const [view, setView] = useState<View | null>(null)
  const [dialog, setDialog] = useState<
    { kind: 'event'; initial?: TimelineEvent; at?: number } | { kind: 'era'; initial?: Era } | { kind: 'calendar' } | null
  >(null)

  // Track the canvas width.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = () => (setWidth(el.clientWidth), setBoxH(el.clientHeight))
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [])

  // Remember the view per universe.
  const viewKey = `providence.timeline.${universe.id}`
  useEffect(() => {
    if (view) localStorage.setItem(viewKey, JSON.stringify(view))
  }, [view, viewKey])

  const cal = data?.cal
  const fit = () => {
    if (!data) return
    const times = [...data.eras.flatMap((e) => [e.start, e.end]), ...data.events.flatMap((e) => [e.start, e.end ?? e.start])]
    const mpy = minutesPerYear(data.cal)
    let t0 = times.length ? Math.min(...times) : 0
    let t1 = times.length ? Math.max(...times) : 100 * mpy
    if (t1 - t0 < mpy) {
      t0 -= mpy / 2
      t1 += mpy / 2
    }
    const pad = (t1 - t0) * 0.08
    const ppm = clamp((width - 40) / (t1 - t0 + pad * 2))
    setView({ start: t0 - pad, ppm })
  }

  // First view: saved, else fit everything.
  useEffect(() => {
    if (!data || view) return
    const saved = localStorage.getItem(viewKey)
    if (saved) {
      try {
        const v = JSON.parse(saved) as View
        if (Number.isFinite(v.start) && v.ppm > 0) return setView(v)
      } catch {
        /* ignore */
      }
    }
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  // ---- zoom & pan ----
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((v) => {
        if (!v) return v
        // Horizontal trackpad swipes (or shift+wheel) move; vertical wheel zooms.
        const dx = e.shiftKey ? e.deltaY : e.deltaX
        if (Math.abs(dx) > Math.abs(e.deltaY) || e.shiftKey) return { ...v, start: v.start + dx / v.ppm }
        const mx = e.clientX - r.left
        const at = v.start + mx / v.ppm
        const ppm = clamp(v.ppm * Math.exp(-e.deltaY * 0.0015))
        return { ppm, start: at - mx / ppm }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (!view || (e.target as HTMLElement).closest('[data-item]')) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, start: view.start, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !view) return
    if (Math.abs(e.clientX - d.x) > 3) d.moved = true
    setView({ ...view, start: d.start - (e.clientX - d.x) / view.ppm })
  }
  const onPointerUp = () => (drag.current = null)

  // ---- layout ----
  const layout = useMemo(() => {
    if (!data || !view) return null
    const { eras, events } = data
    const x = (t: number) => (t - view.start) * view.ppm

    // Era depth from nesting.
    const byId = new Map(eras.map((e) => [e.id, e]))
    const depthOf = (e: Era) => {
      let d = 0
      let cur = e.parentId ? byId.get(e.parentId) : undefined
      while (cur && d < 20) {
        d++
        cur = cur.parentId ? byId.get(cur.parentId) : undefined
      }
      return d
    }
    const eraRows = eras.map((e) => ({ era: e, depth: depthOf(e), x0: x(e.start), x1: x(e.end) }))
    const eraDepth = eras.length ? Math.max(...eraRows.map((r) => r.depth)) + 1 : 0

    // Events into lanes: each card needs CARD_W px (or its bar length) of free space.
    const laneEnds: number[] = []
    const placed = [...events]
      .sort((a, b) => a.start - b.start)
      .map((ev) => {
        const x0 = x(ev.start)
        const x1 = ev.end != null ? x(ev.end) : x0
        const right = Math.max(x0 + CARD_W, x1) + 8
        let lane = laneEnds.findIndex((end) => end <= x0)
        if (lane === -1) {
          lane = laneEnds.length
          laneEnds.push(right)
        } else laneEnds[lane] = right
        return { ev, x0, x1, lane }
      })
    return { eraRows, eraDepth, placed, lanes: laneEnds.length }
  }, [data, view])

  // Cursors of other people: x is a moment in time, y is the position in the scrolling lanes.
  useCursorSpace({
    name: 'timeline',
    toLocal: (cx, cy) => {
      const el = boxRef.current
      if (!el || !view) return null
      const r = el.getBoundingClientRect()
      return { x: view.start + (cx - r.left) / view.ppm, y: cy - r.top + el.scrollTop }
    },
    toClient: (x, y) => {
      const el = boxRef.current
      if (!el || !view) return { x: -9999, y: -9999 }
      const r = el.getBoundingClientRect()
      return { x: r.left + (x - view.start) * view.ppm, y: r.top + y - el.scrollTop }
    },
  })

  if (!data || !view || !layout || !cal) return <div ref={boxRef} className="h-full" />

  const x = (t: number) => (t - view.start) * view.ppm
  const t0 = view.start
  const t1 = view.start + width / view.ppm
  const ticks = rulerTicks(cal, t0, t1, view.ppm)
  const eventsTop = RULER_H + layout.eraDepth * ERA_ROW + 16
  const height = Math.max(boxH, eventsTop + Math.max(3, layout.lanes) * LANE_H + 40)

  /** Snap a click to a sensible unit for the zoom level (day, month or year). */
  const snap = (t: number) => {
    const p = fromTicks(cal, t)
    if (view.ppm * minutesPerDay(cal) >= 24) return toTicks(cal, { year: p.year, month: p.month, day: p.day })
    if (view.ppm * (minutesPerYear(cal) / cal.months.length) >= 24) return toTicks(cal, { year: p.year, month: p.month })
    return toTicks(cal, { year: p.year })
  }
  const centre = snap(view.start + width / 2 / view.ppm)

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-3 md:px-5">
        <h1 className="mr-2 text-lg font-semibold">Timeline</h1>
        <button className="edit-only btn-primary !py-1.5" onClick={() => setDialog({ kind: 'event', at: centre })}>
          <Plus className="size-4" /> Event
        </button>
        <button className="edit-only btn-secondary !py-1.5" onClick={() => setDialog({ kind: 'era' })}>
          <Layers className="size-4" /> Era
        </button>
        {data.autoCount > 0 && (
          <label className="ml-1 flex cursor-pointer items-center gap-1.5 text-xs text-muted" title="Entries with a Date field appear on the timeline automatically">
            <input type="checkbox" checked={showDates} onChange={(e) => setShowDates(e.target.checked)} className="accent-[var(--accent)]" />
            Entry dates ({data.autoCount})
          </label>
        )}
        <span className="ml-2 text-xs text-faint max-md:hidden">Scroll to zoom · drag to move · double-click to add</span>
        <div className="ml-auto flex gap-2">
          <button className="edit-only btn-secondary !py-1.5" onClick={() => setDialog({ kind: 'calendar' })}>
            <CalendarCog className="size-4" /> Calendar
          </button>
          <button className="btn-secondary !px-2.5 !py-1.5" onClick={fit} title="Fit everything">
            <Maximize className="size-4" />
          </button>
        </div>
      </div>

      <div
        ref={boxRef}
        className="no-native-drag relative min-h-0 flex-1 cursor-grab touch-none overflow-x-hidden overflow-y-auto select-none active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDragStart={(e) => e.preventDefault()}
        onDoubleClick={(e) => {
          if (!editing || (e.target as HTMLElement).closest('[data-item]')) return
          const r = boxRef.current!.getBoundingClientRect()
          setDialog({ kind: 'event', at: snap(view.start + (e.clientX - r.left) / view.ppm) })
        }}
      >
        <div className="relative" style={{ height }}>
          {/* Ruler grid */}
          <svg className="pointer-events-none absolute inset-0" width={width} height={height}>
            {ticks.map((tk) => (
              <line key={tk.t} x1={x(tk.t)} x2={x(tk.t)} y1={RULER_H - (tk.major ? 14 : 8)} y2={height} stroke="var(--line)" strokeWidth={tk.major ? 1.5 : 1} strokeDasharray={tk.major ? undefined : '2 4'} />
            ))}
            {/* Year 0 */}
            {x(0) >= 0 && x(0) <= width && <line x1={x(0)} x2={x(0)} y1={0} y2={height} stroke="var(--accent)" strokeOpacity={0.35} strokeWidth={2} />}
          </svg>
          <div className="sticky top-0 z-10 h-[44px] border-b border-line bg-surface/90 backdrop-blur">
            {ticks.map((tk) => (
              <span
                key={tk.t}
                className={`absolute top-2 -translate-x-1/2 text-xs whitespace-nowrap ${tk.major ? 'font-semibold text-ink' : 'text-muted'}`}
                style={{ left: x(tk.t) }}
              >
                {tk.label}
              </span>
            ))}
          </div>

          {/* Eras */}
          {layout.eraRows.map(({ era, depth, x0, x1 }) => {
            if (x1 < 0 || x0 > width) return null
            // Zoomed far out, short eras shrink to slivers: fade them out, then hide them.
            const span = x1 - x0
            if (span < 6) return null
            const fade = Math.min(1, (span - 6) / 18)
            const l = Math.max(x0, -4)
            const w = Math.min(x1, width + 4) - l
            const color = era.color || 'var(--accent)'
            return (
              <div
                key={era.id}
                data-item
                onClick={() => setDialog({ kind: 'era', initial: era })}
                title={`${era.name}: ${formatDate(cal, era.start, naturalPrecision(cal, era.start))} – ${formatDate(cal, era.end, naturalPrecision(cal, era.end))}`}
                className={`absolute flex cursor-pointer items-center overflow-hidden rounded-md border text-xs font-medium hover:brightness-110 ${span > 40 ? 'px-2' : ''}`}
                style={{
                  opacity: fade,
                  top: RULER_H + 8 + depth * ERA_ROW,
                  height: ERA_ROW - 4,
                  left: l,
                  width: w,
                  background: `color-mix(in srgb, ${color} 18%, var(--surface))`,
                  borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
                  color: era.color || 'var(--accent-ink)',
                }}
              >
                <span className="sticky left-2 truncate">{era.name}</span>
              </div>
            )
          })}

          {/* Events */}
          {layout.placed.map(({ ev, x0, x1, lane }) => {
            if (Math.max(x0 + CARD_W, x1) < 0 || x0 > width) return null
            const top = eventsTop + lane * LANE_H
            const entry = ev.entryId ? entryById.get(ev.entryId) : undefined
            const type = entry?.templateId ? traitById.get(entry.templateId) : undefined
            const color = ev.color || type?.color || 'var(--accent)'
            const title = entry?.name ?? ev.title
            const date = (ev.auto ? `${ev.auto} · ` : '') + formatDate(cal, ev.start, naturalPrecision(cal, ev.start)) + (ev.end != null ? ` – ${formatDate(cal, ev.end, naturalPrecision(cal, ev.end))}` : '')
            return (
              <div key={ev.id}>
                {/* marker on the time it happens */}
                <div className="pointer-events-none absolute w-px" style={{ left: x0, top: RULER_H, height: top - RULER_H + 4, background: color, opacity: 0.5 }} />
                {ev.end != null && (
                  <div className="pointer-events-none absolute h-1.5 rounded-full" style={{ left: x0, width: Math.max(2, x1 - x0), top: top - 6, background: color, opacity: 0.7 }} />
                )}
                <button
                  data-item
                  onClick={() => (ev.auto ? nav(`/u/${universe.id}/e/${ev.entryId}`) : setDialog({ kind: 'event', initial: ev }))}
                  className="card absolute flex items-center gap-2 overflow-hidden !rounded-lg border-l-4 p-1.5 pr-2.5 text-left hover:border-accent/50"
                  style={{ left: x0, top, width: CARD_W, height: LANE_H - 10, borderLeftColor: color }}
                  title={ev.text || title}
                >
                  {entry ? (
                    <EntryAvatar entry={entry} icon={entryIcon(entry)} size="size-8" iconSize="size-4" rounded="rounded-md" />
                  ) : ev.image ? (
                    <img src={ev.image} alt="" className="size-8 shrink-0 rounded-md object-cover" />
                  ) : (
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-md" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)`, color }}>
                      <StickyNote className="size-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{title}</div>
                    <div className="truncate text-[11px] text-muted">{date}</div>
                  </div>
                </button>
              </div>
            )
          })}

          {!data.events.length && !data.eras.length && (
            <div className="pointer-events-none absolute inset-x-0 text-center text-sm text-faint" style={{ top: eventsTop + 40 }}>
              Nothing on the timeline yet. Double-click anywhere to add an event, or use the buttons above.
            </div>
          )}
        </div>
      </div>

      <fieldset disabled={!editing} className="contents">
      {dialog?.kind === 'event' && <EventDialog cal={cal} initial={dialog.initial} at={dialog.at} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'era' && (
        <EraDialog
          cal={cal}
          eras={data.eras}
          initial={dialog.initial}
          range={{ start: snap(t0 + (t1 - t0) * 0.25), end: snap(t0 + (t1 - t0) * 0.75) }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'calendar' && <CalendarDialog cal={cal} onClose={() => setDialog(null)} />}
      </fieldset>
    </div>
  )
}

function clamp(ppm: number) {
  return Math.min(MAX_PPM, Math.max(MIN_PPM, ppm))
}
