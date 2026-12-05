import { Check, ChevronDown, Map as MapIcon, Minus, Plus, Settings2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { allowedTemplates, type Entry, type EntryPatch, type FieldDef, type Ingredient } from '../data'
import { formatDate, naturalPrecision, toTicks } from '../calendar'
import { useUniverse } from '../universeContext'
import EntryPicker from './EntryPicker'
import { DateInput } from './timeline/TimelineDialogs'
import { EntryAvatar, Icon, useLiveDraft } from './ui'

type Save = (patch: EntryPatch) => void

/**
 * The entry's type (a Trait in code) and its fields. Every entry has one type; editing the type on
 * the Templates page changes the fields of every entry of that type.
 */
export default function TraitPanel({ entry, save }: { entry: Entry; save: Save }) {
  const { universe, traits, traitById, entries } = useUniverse()
  const t = entry.templateId ? traitById.get(entry.templateId) : undefined
  const sameType = t ? entries.filter((e) => e.templateId === t.id).length : 0

  return (
    <section className="card p-3">
      <div className="mb-2 flex items-center gap-1.5 px-1">
        <span className="text-accent" style={t?.color ? { color: t.color } : undefined}>
          <Icon name={t?.icon ?? 'layout-template'} className="size-4 shrink-0" />
        </span>
        <label className="relative flex min-w-0 items-center gap-1 rounded-md px-1 hover:bg-hover" title="Change this entry's template">
          <span className="truncate text-sm font-semibold">{t ? t.name : 'Choose template'}</span>
          <ChevronDown className="size-3.5 shrink-0 text-faint" />
          <select
            className="absolute inset-0 cursor-pointer opacity-0"
            value={entry.templateId ?? ''}
            onChange={(e) => save({ templateId: e.target.value || null })}
            aria-label="Template"
          >
            <option value="">No template</option>
            {traits.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </label>
        {t && <span className="truncate text-xs text-faint">{sameType} {sameType === 1 ? 'entry' : 'entries'}</span>}
        {t && (
          <Link to={`/u/${universe.id}/templates?card=${t.id}`} className="btn-ghost ml-auto !p-1 opacity-60 hover:opacity-100" title={`Edit the ${t.name} template (changes every ${t.name})`}>
            <Settings2 className="size-3.5" />
          </Link>
        )}
      </div>
      {t ? (
        <div className="space-y-2.5 px-1">
          {t.fields.map((f) => (
            <FieldInput key={f.id} def={f} entry={entry} value={entry.fields[f.id]} onChange={(v) => save({ fields: { [f.id]: v } })} />
          ))}
          {!t.fields.length && (
            <p className="text-xs text-faint">
              {t.name} has no fields yet.{' '}
              <Link to={`/u/${universe.id}/templates?card=${t.id}`} className="text-accent-ink hover:underline">Add some</Link>
            </p>
          )}
        </div>
      ) : (
        <p className="px-1 text-xs text-faint">Pick a template to give this entry its fields. Values you've entered before are kept.</p>
      )}
    </section>
  )
}

function FieldInput({ def, entry, value, onChange }: { def: FieldDef; entry: Entry; value: unknown; onChange: (v: unknown) => void }) {
  const label = <span className="mb-0.5 block text-xs font-medium text-muted">{def.name}</span>
  const { universe, traits } = useUniverse()
  const placeTemplates = traits.filter((t) => t.isPlace).map((t) => t.id)

  if (def.multiple && (def.kind === 'entry' || def.kind === 'text' || def.kind === 'number')) {
    // Older single values become a one-item list.
    const list = Array.isArray(value) ? value : value == null || value === '' ? [] : [value]
    const set = (next: unknown[]) => onChange(next.length ? next : null)
    return (
      <div>
        {label}
        {def.kind === 'entry' ? (
          <EntryList ids={list.filter((x): x is string => typeof x === 'string')} categoryId={allowedTemplates(def).length ? null : def.refCategoryId} templateIds={allowedTemplates(def)} self={entry.id} onChange={set} />
        ) : (
          <ValueList values={list.map(String)} number={def.kind === 'number'} unit={def.unit} onChange={(v) => set(def.kind === 'number' ? v.map(Number) : v)} />
        )}
      </div>
    )
  }
  // A field switched from list back to single shows its first value.
  if (Array.isArray(value) && def.kind !== 'multiselect' && def.kind !== 'ingredients') value = value[0]

  switch (def.kind) {
    case 'number':
      return (
        <label className="flex items-center gap-2">
          <span className="flex-1 text-sm text-muted">{def.name}</span>
          <CommitInput
            type="number"
            value={value == null ? '' : String(value)}
            onCommit={(v) => onChange(v === '' ? null : Number(v))}
            className="input w-24 !py-1 text-right"
          />
          <span className="w-6 text-xs text-faint">{def.unit}</span>
        </label>
      )
    case 'boolean':
      return (
        <label className="flex cursor-pointer items-center gap-2">
          <span className="flex-1 text-sm text-muted">{def.name}</span>
          <button
            onClick={() => onChange(!value || null)}
            className={`flex size-5 items-center justify-center rounded border ${value ? 'border-accent bg-accent text-white' : 'border-line-strong'}`}
          >
            {!!value && <Check className="size-3.5" />}
          </button>
        </label>
      )
    case 'select':
      return (
        <label className="flex items-center gap-2">
          <span className="flex-1 text-sm text-muted">{def.name}</span>
          <select className="input w-36 !py-1" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">—</option>
            {(def.choices ?? []).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )
    case 'multiselect': {
      const vals = Array.isArray(value) ? (value as string[]) : []
      return (
        <div>
          {label}
          <div className="flex flex-wrap gap-1">
            {(def.choices ?? []).map((c) => {
              const on = vals.includes(c)
              return (
                <button
                  key={c}
                  onClick={() => {
                    const next = on ? vals.filter((v) => v !== c) : [...vals, c]
                    onChange(next.length ? next : null)
                  }}
                  className={`rounded-full border px-2 py-0.5 text-xs ${on ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-hover'}`}
                >
                  {c}
                </button>
              )
            })}
            {!def.choices?.length && <span className="text-xs text-faint">No choices defined</span>}
          </div>
        </div>
      )
    }
    case 'entry':
      return (
        <div>
          {label}
          <EntryRef id={(value as string) ?? null} typeId={allowedTemplates(def).length ? null : def.refCategoryId} templateIds={allowedTemplates(def)} self={entry.id} onChange={onChange} />
        </div>
      )
    case 'location':
      // A place (an entry of a "place" template). The entry then shows up on that place's map.
      return (
        <div>
          {label}
          <EntryRef id={(value as string) ?? null} typeId={null} templateIds={placeTemplates} self={entry.id} onChange={onChange} />
          {typeof value === 'string' && value && (
            <Link to={`/u/${universe.id}/map/${value}`} className="mt-1 inline-flex items-center gap-1 text-xs text-accent-ink hover:underline">
              <MapIcon className="size-3" /> Open its map
            </Link>
          )}
        </div>
      )
    case 'date':
      return (
        <div>
          {label}
          <DateField range={!!def.range} value={value} onChange={onChange} />
        </div>
      )
    case 'ingredients':
      return (
        <div>
          {label}
          <Ingredients rows={Array.isArray(value) ? (value as Ingredient[]) : []} typeId={allowedTemplates(def).length ? null : def.refCategoryId} templateIds={allowedTemplates(def)} self={entry.id} onChange={onChange} />
        </div>
      )
    default:
      return (
        <div>
          {label}
          <CommitInput value={(value as string) ?? ''} onCommit={(v) => onChange(v.trim() || null)} className="input !py-1" />
        </div>
      )
  }
}

/** A list of linked entries, e.g. a faction's Members. */
function EntryList({ ids, categoryId, templateIds, self, onChange }: { ids: string[]; categoryId?: string | null; templateIds?: string[] | null; self: string; onChange: (v: string[]) => void }) {
  const { universe, entryById, entryIcon } = useUniverse()
  const [picking, setPicking] = useState(false)
  return (
    <div className="space-y-0.5">
      {ids.map((id, i) => {
        const e = entryById.get(id)
        return (
          <div key={id} className="group flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-hover">
            {e ? (
              <Link to={`/u/${universe.id}/e/${e.id}`} className="flex min-w-0 flex-1 items-center gap-1.5 text-sm hover:underline">
                <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
                <span className="truncate">{e.name}</span>
              </Link>
            ) : (
              <span className="flex-1 text-sm text-faint italic">Deleted entry</span>
            )}
            <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-danger" onClick={() => onChange(ids.filter((_, j) => j !== i))} aria-label="Remove">
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
      <button className="text-xs text-accent-ink hover:underline" onClick={() => setPicking(true)}>
        + Add
      </button>
      {picking && (
        <EntryPicker title="Add to list" categoryId={categoryId} templateIds={templateIds} exclude={[self, ...ids]} onPick={(id) => onChange([...ids, id])} onClose={() => setPicking(false)} />
      )}
    </div>
  )
}

/** A list of short text or number values. */
function ValueList({ values, number, unit, onChange }: { values: string[]; number: boolean; unit?: string; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const v = draft.trim()
    if (v && (!number || !isNaN(Number(v)))) onChange([...values, v])
    setDraft('')
  }
  return (
    <div className="space-y-1">
      {values.map((v, i) => (
        <div key={i} className="group flex items-center gap-1.5">
          <CommitInput
            type={number ? 'number' : 'text'}
            value={v}
            onCommit={(nv) => onChange(nv.trim() === '' ? values.filter((_, j) => j !== i) : values.map((x, j) => (j === i ? nv.trim() : x)))}
            className="input flex-1 !py-1"
          />
          {unit && <span className="text-xs text-faint">{unit}</span>}
          <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-danger" onClick={() => onChange(values.filter((_, j) => j !== i))} aria-label="Remove">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <input
        type={number ? 'number' : 'text'}
        className="input !py-1"
        placeholder="+ Add, then Enter"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
        onBlur={add}
      />
    </div>
  )
}

/** A moment (calendar ticks) or a period ({ start, end }) in the universe's calendar. */
function DateField({ range, value, onChange }: { range: boolean; value: unknown; onChange: (v: unknown) => void }) {
  const { calendar } = useUniverse()
  const v = value as number | { start: number; end: number } | null | undefined
  const start = typeof v === 'number' ? v : (v?.start ?? null)
  const end = typeof v === 'object' && v ? v.end : null
  if (start == null)
    return (
      <button className="w-full rounded-lg border border-dashed border-line-strong px-2 py-1 text-left text-sm text-faint hover:text-ink" onClick={() => onChange(range ? { start: 0, end: toTicks(calendar, { year: 1 }) } : 0)}>
        Set date…
      </button>
    )
  const set = (s: number, e: number | null) => onChange(range ? { start: s, end: e ?? s } : s)
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-1">
        <div className="flex-1">
          {range && <span className="text-[11px] text-faint">From</span>}
          <DateInput cal={calendar} value={start} onChange={(t) => set(t, end)} />
        </div>
        <button className="mt-1 text-faint hover:text-danger" onClick={() => onChange(null)} aria-label="Clear date" title="Clear">
          <X className="size-3.5" />
        </button>
      </div>
      {range && (
        <div>
          <span className="text-[11px] text-faint">Until</span>
          <DateInput cal={calendar} value={end ?? start} onChange={(t) => set(start, t)} />
          {end != null && end < start && <p className="text-[11px] text-danger">Ends before it starts.</p>}
        </div>
      )}
      <p className="text-[11px] text-faint">{formatDate(calendar, start, naturalPrecision(calendar, start))}{range && end != null ? ` – ${formatDate(calendar, end, naturalPrecision(calendar, end))}` : ''} · on the timeline</p>
    </div>
  )
}

/** Input that saves as you type (after a short pause) and shows collaborators' changes live. */
function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const ref = useRef<HTMLInputElement>(null)
  const { draft, setDraft, flush } = useLiveDraft(value, onCommit, ref)
  return (
    <input
      {...rest}
      ref={ref}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={flush}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

function EntryRef({ id, typeId, templateIds, self, onChange }: { id: string | null; typeId?: string | null; templateIds?: string[] | null; self: string; onChange: (v: string | null) => void }) {
  const { universe, entryById, entryIcon } = useUniverse()
  const [picking, setPicking] = useState(false)
  const e = id ? entryById.get(id) : undefined
  return (
    <>
      {id ? (
        <div className="group flex items-center gap-2 rounded-lg border border-line px-2 py-1">
          {e ? (
            <Link to={`/u/${universe.id}/e/${e.id}`} className="flex min-w-0 flex-1 items-center gap-2 text-sm hover:underline">
              <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
              <span className="truncate">{e.name}</span>
            </Link>
          ) : (
            <span className="flex-1 text-sm text-faint italic">Deleted entry</span>
          )}
          <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-danger" onClick={() => onChange(null)} aria-label="Clear">
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <button className="w-full rounded-lg border border-dashed border-line-strong px-2 py-1 text-left text-sm text-faint hover:text-ink" onClick={() => setPicking(true)}>
          Choose…
        </button>
      )}
      {picking && <EntryPicker title="Choose entry" categoryId={typeId} templateIds={templateIds} exclude={[self]} onPick={onChange} onClose={() => setPicking(false)} />}
    </>
  )
}

function Ingredients({ rows, typeId, templateIds, self, onChange }: { rows: Ingredient[]; typeId?: string | null; templateIds?: string[] | null; self: string; onChange: (v: Ingredient[] | null) => void }) {
  const { universe, entryById, entryIcon } = useUniverse()
  const [picking, setPicking] = useState(false)
  const set = (next: Ingredient[]) => onChange(next.length ? next : null)
  return (
    <div className="space-y-1">
      {rows.map((r, i) => {
        const e = entryById.get(r.id)
        return (
          <div key={r.id + i} className="group flex items-center gap-1.5">
            <div className="flex items-center rounded-md border border-line">
              <button className="px-1 text-faint hover:text-ink" onClick={() => set(rows.map((x, j) => (j === i ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))} aria-label="Less">
                <Minus className="size-3" />
              </button>
              <span className="min-w-5 text-center text-xs font-medium tabular-nums">{r.qty}</span>
              <button className="px-1 text-faint hover:text-ink" onClick={() => set(rows.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x)))} aria-label="More">
                <Plus className="size-3" />
              </button>
            </div>
            {e ? (
              <Link to={`/u/${universe.id}/e/${e.id}`} className="flex min-w-0 flex-1 items-center gap-1.5 text-sm hover:underline">
                <EntryAvatar entry={e} icon={entryIcon(e)} size="size-5" iconSize="size-3" rounded="rounded" />
                <span className="truncate">{e.name}</span>
              </Link>
            ) : (
              <span className="flex-1 text-sm text-faint italic">Deleted entry</span>
            )}
            <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-danger" onClick={() => set(rows.filter((_, j) => j !== i))} aria-label="Remove ingredient">
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
      <button className="text-xs text-accent-ink hover:underline" onClick={() => setPicking(true)}>
        + Add ingredient
      </button>
      {picking && (
        <EntryPicker
          title="Add ingredient"
          categoryId={typeId}
          templateIds={templateIds}
          exclude={[self, ...rows.map((r) => r.id)]}
          onPick={(id) => set([...rows, { id, qty: 1 }])}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}
