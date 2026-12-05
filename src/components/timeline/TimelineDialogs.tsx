import { Clock, ExternalLink, ImagePlus, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { fromTicks, minutesPerDay, normalize, toTicks, yearText, type Calendar } from '../../calendar'
import { db, type Era, type TimelineEvent } from '../../data'
import { useUniverse } from '../../universeContext'
import ColorPicker from '../ColorPicker'
import EntryPicker from '../EntryPicker'
import { Confirm, EntryAvatar, Modal, readImage } from '../ui'

// ---------------- Date input ----------------

/** Year / month / day, with optional time, in the universe's calendar. */
export function DateInput({ cal, value, onChange }: { cal: Calendar; value: number; onChange: (t: number) => void }) {
  const p = fromTicks(cal, value)
  const hasTime = p.hour !== 0 || p.minute !== 0
  const [showTime, setShowTime] = useState(hasTime)
  const set = (patch: Partial<typeof p>) => onChange(toTicks(cal, { ...p, ...patch }))
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input
        type="number"
        className="input w-16 !py-1 text-right"
        min={1}
        max={cal.months[p.month].days}
        value={p.day}
        onChange={(e) => set({ day: Number(e.target.value) || 1 })}
        aria-label="Day"
      />
      <select className="input w-36 !py-1" value={p.month} onChange={(e) => set({ month: Number(e.target.value) })} aria-label="Month">
        {cal.months.map((m, i) => (
          <option key={i} value={i}>{m.name}</option>
        ))}
      </select>
      <input type="number" className="input w-24 !py-1" value={p.year} onChange={(e) => set({ year: Math.trunc(Number(e.target.value) || 0) })} aria-label="Year" />
      <span className="text-xs text-faint">{yearText(cal, p.year) !== String(p.year) ? yearText(cal, p.year) : ''}</span>
      {showTime ? (
        <>
          <input type="number" className="input w-14 !py-1 text-right" min={0} max={cal.hoursPerDay - 1} value={p.hour} onChange={(e) => set({ hour: Math.max(0, Math.min(cal.hoursPerDay - 1, Number(e.target.value) || 0)) })} aria-label="Hour" />
          <span className="text-faint">:</span>
          <input type="number" className="input w-14 !py-1" min={0} max={cal.minutesPerHour - 1} value={p.minute} onChange={(e) => set({ minute: Math.max(0, Math.min(cal.minutesPerHour - 1, Number(e.target.value) || 0)) })} aria-label="Minute" />
          <button type="button" className="btn-ghost !p-1" title="Remove time" onClick={() => (setShowTime(false), set({ hour: 0, minute: 0 }))}>
            <X className="size-3.5" />
          </button>
        </>
      ) : (
        <button type="button" className="btn-ghost !px-1.5 !py-1 text-xs" onClick={() => setShowTime(true)}>
          <Clock className="size-3.5" /> Time
        </button>
      )}
    </div>
  )
}

// ---------------- Event dialog ----------------

export function EventDialog({ cal, initial, at, onClose }: { cal: Calendar; initial?: TimelineEvent; at?: number; onClose: () => void }) {
  const { universe, entryById, entryIcon } = useUniverse()
  const nav = useNavigate()
  const [kind, setKind] = useState<'entry' | 'note'>(initial ? (initial.entryId ? 'entry' : 'note') : 'entry')
  const [entryId, setEntryId] = useState<string | null>(initial?.entryId ?? null)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [image, setImage] = useState<string | null>(initial?.image ?? null)
  const [color, setColor] = useState(initial?.color ?? '')
  const [start, setStart] = useState(initial?.start ?? at ?? 0)
  const [end, setEnd] = useState<number | null>(initial?.end ?? null)
  const [picking, setPicking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const entry = entryId ? entryById.get(entryId) : undefined

  const valid = kind === 'entry' ? !!entryId : !!title.trim()
  const save = async () => {
    if (!valid) return
    const data = {
      entryId: kind === 'entry' ? entryId : null,
      title: kind === 'entry' ? (entry?.name ?? title) : title.trim(),
      text: kind === 'note' ? text : '',
      image: kind === 'note' ? image : null,
      color,
      start,
      end: end != null && end > start ? end : null,
    }
    if (initial) await db().updateEvent(initial.id, data)
    else await db().createEvent(universe.id, data)
    onClose()
  }

  return (
    <Modal title={initial ? 'Edit event' : 'New event'} onClose={onClose}>
      <div className="space-y-4">
        <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5 text-sm">
          {(['entry', 'note'] as const).map((k) => (
            <button key={k} onClick={() => setKind(k)} className={`rounded-md px-3 py-1 ${kind === k ? 'bg-surface font-medium shadow-card' : 'text-muted'}`}>
              {k === 'entry' ? 'Link an entry' : 'Quick note'}
            </button>
          ))}
        </div>

        {kind === 'entry' ? (
          <div>
            <span className="label">Entry</span>
            {entry ? (
              <div className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5">
                <EntryAvatar entry={entry} icon={entryIcon(entry)} size="size-7" iconSize="size-3.5" rounded="rounded-md" />
                <span className="flex-1 truncate text-sm font-medium">{entry.name}</span>
                <button className="btn-ghost !p-1 text-xs" onClick={() => setPicking(true)}>Change</button>
                <button className="btn-ghost !p-1" title="Open entry" onClick={() => nav(`/u/${universe.id}/e/${entry.id}`)}>
                  <ExternalLink className="size-3.5" />
                </button>
              </div>
            ) : (
              <button className="w-full rounded-lg border border-dashed border-line-strong px-3 py-2 text-left text-sm text-faint hover:text-ink" onClick={() => setPicking(true)}>
                Choose an entry (an event, battle, birth…)
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <input className="input" autoFocus placeholder="What happened?" value={title} onChange={(e) => setTitle(e.target.value)} />
            <textarea className="input min-h-16" placeholder="A few words (optional)" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex items-center gap-2">
              {image && <img src={image} alt="" className="size-12 rounded-md object-cover" />}
              <label className="btn-secondary cursor-pointer !py-1 text-xs">
                <ImagePlus className="size-3.5" /> {image ? 'Change image' : 'Add image'}
                <input type="file" accept="image/*" className="hidden" onChange={async (e) => e.target.files?.[0] && setImage(await readImage(e.target.files[0], 512))} />
              </label>
              {image && (
                <button className="btn-ghost !p-1 text-xs" onClick={() => setImage(null)}>Remove</button>
              )}
            </div>
          </div>
        )}

        <div>
          <span className="label">{end != null ? 'From' : 'When'}</span>
          <DateInput cal={cal} value={start} onChange={setStart} />
        </div>
        {end != null ? (
          <div>
            <span className="label flex items-center justify-between">
              Until
              <button className="text-xs font-normal normal-case text-faint hover:text-ink" onClick={() => setEnd(null)}>A single moment instead</button>
            </span>
            <DateInput cal={cal} value={end} onChange={setEnd} />
            {end <= start && <p className="mt-1 text-xs text-danger">The end must be after the start.</p>}
          </div>
        ) : (
          <button className="text-xs text-accent-ink hover:underline" onClick={() => setEnd(start + minutesPerDay(cal) * 30)}>
            + Spans a period of time
          </button>
        )}

        <div>
          <span className="label">Colour</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>

        <div className="flex items-center gap-2 pt-1">
          {initial && (
            <button className="btn-ghost hover:text-danger" onClick={() => setDeleting(true)} title="Delete event">
              <Trash2 className="size-4" />
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!valid} onClick={save}>{initial ? 'Save' : 'Add to timeline'}</button>
          </div>
        </div>
      </div>
      {picking && <EntryPicker title="Link an entry" onPick={(id) => setEntryId(id)} onClose={() => setPicking(false)} />}
      {deleting && initial && (
        <Confirm
          title="Delete this event?"
          message={initial.entryId ? 'It is removed from the timeline. The entry itself is not deleted.' : "It is removed from the timeline. This can't be undone."}
          onConfirm={async () => {
            await db().deleteEvent(initial.id)
            onClose()
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </Modal>
  )
}

// ---------------- Era dialog ----------------

export function EraDialog({ cal, eras, initial, range, onClose }: { cal: Calendar; eras: Era[]; initial?: Era; range?: { start: number; end: number }; onClose: () => void }) {
  const { universe } = useUniverse()
  const [name, setName] = useState(initial?.name ?? '')
  const [color, setColor] = useState(initial?.color ?? '')
  const [start, setStart] = useState(initial?.start ?? range?.start ?? 0)
  const [end, setEnd] = useState(initial?.end ?? range?.end ?? toTicks(cal, { year: 100 }))
  // Default parent: the smallest other era that contains this one.
  const contains = (e: Era) => e.id !== initial?.id && e.start <= start && e.end >= end
  const guess = eras.filter(contains).sort((a, b) => a.end - a.start - (b.end - b.start))[0]
  const [parentId, setParentId] = useState<string | null>(initial ? initial.parentId : (guess?.id ?? null))
  const [deleting, setDeleting] = useState(false)

  // Eras that can't be parents: this one and anything inside it.
  const below = new Set<string>()
  if (initial) {
    below.add(initial.id)
    let grew = true
    while (grew) {
      grew = false
      for (const e of eras) if (e.parentId && below.has(e.parentId) && !below.has(e.id)) below.add(e.id), (grew = true)
    }
  }

  const valid = name.trim() && end > start
  const save = async () => {
    if (!valid) return
    const data = { name: name.trim(), color, start, end, parentId }
    if (initial) await db().updateEra(initial.id, data)
    else await db().createEra(universe.id, data)
    onClose()
  }

  return (
    <Modal title={initial ? 'Edit era' : 'New era'} onClose={onClose}>
      <div className="space-y-4">
        <input className="input" autoFocus placeholder="Third Age, The Goblin Wars…" value={name} onChange={(e) => setName(e.target.value)} />
        <div>
          <span className="label">From</span>
          <DateInput cal={cal} value={start} onChange={setStart} />
        </div>
        <div>
          <span className="label">Until</span>
          <DateInput cal={cal} value={end} onChange={setEnd} />
          {end <= start && <p className="mt-1 text-xs text-danger">The end must be after the start.</p>}
        </div>
        <div>
          <span className="label">Inside</span>
          <select className="input" value={parentId ?? ''} onChange={(e) => setParentId(e.target.value || null)}>
            <option value="">Nothing (top level)</option>
            {eras.filter((e) => !below.has(e.id)).map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        </div>
        <div>
          <span className="label">Colour</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        <div className="flex items-center gap-2 pt-1">
          {initial && (
            <button className="btn-ghost hover:text-danger" onClick={() => setDeleting(true)} title="Delete era">
              <Trash2 className="size-4" />
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!valid} onClick={save}>{initial ? 'Save' : 'Create era'}</button>
          </div>
        </div>
      </div>
      {deleting && initial && (
        <Confirm
          title={`Delete ${initial.name}?`}
          message="Eras inside it move up one level. Events are not affected."
          onConfirm={async () => {
            await db().deleteEra(initial.id)
            onClose()
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </Modal>
  )
}

// ---------------- Calendar dialog ----------------

export function CalendarDialog({ cal, onClose }: { cal: Calendar; onClose: () => void }) {
  const { universe } = useUniverse()
  const [c, setC] = useState<Calendar>(cal)
  const setMonth = (i: number, patch: Partial<Calendar['months'][number]>) => setC({ ...c, months: c.months.map((m, j) => (j === i ? { ...m, ...patch } : m)) })
  const days = c.months.reduce((n, m) => n + (m.days || 0), 0)

  return (
    <Modal title="Calendar" onClose={onClose} width="max-w-xl">
      <div className="space-y-4">
        <p className="text-xs text-faint">
          Dates are stored as a position in time, so changing month lengths or the number of hours moves existing events slightly to fit the new calendar.
        </p>
        <div>
          <span className="label">Months · {days} days a year</span>
          <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
            {c.months.map((m, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-5 text-right text-xs text-faint">{i + 1}</span>
                <input className="input flex-1 !py-1" value={m.name} onChange={(e) => setMonth(i, { name: e.target.value })} />
                <input type="number" min={1} className="input w-20 !py-1 text-right" value={m.days} onChange={(e) => setMonth(i, { days: Math.max(1, Number(e.target.value) || 1) })} />
                <span className="text-xs text-faint">days</span>
                <button className="btn-ghost !p-1 hover:text-danger" disabled={c.months.length <= 1} onClick={() => setC({ ...c, months: c.months.filter((_, j) => j !== i) })} aria-label="Remove month">
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
          <button className="btn-ghost mt-1 text-xs" onClick={() => setC({ ...c, months: [...c.months, { name: `Month ${c.months.length + 1}`, days: 30 }] })}>
            <Plus className="size-3.5" /> Add month
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="label">Hours in a day</span>
            <input type="number" min={1} className="input" value={c.hoursPerDay} onChange={(e) => setC({ ...c, hoursPerDay: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
          <label>
            <span className="label">Minutes in an hour</span>
            <input type="number" min={1} className="input" value={c.minutesPerHour} onChange={(e) => setC({ ...c, minutesPerHour: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
          <label>
            <span className="label">Year label (after year 0)</span>
            <input className="input" placeholder="e.g. AE" value={c.yearLabel} onChange={(e) => setC({ ...c, yearLabel: e.target.value })} />
          </label>
          <label>
            <span className="label">Label before year 0</span>
            <input className="input" placeholder="e.g. BE (blank = minus sign)" value={c.beforeLabel} onChange={(e) => setC({ ...c, beforeLabel: e.target.value })} />
          </label>
        </div>
        <p className="text-xs text-muted">
          Preview: {yearText(normalize(c), 312)} · {yearText(normalize(c), -40)}
        </p>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className="btn-primary"
            onClick={async () => {
              await db().setCalendar(universe.id, normalize(c))
              onClose()
            }}
          >
            Save calendar
          </button>
        </div>
      </div>
    </Modal>
  )
}

