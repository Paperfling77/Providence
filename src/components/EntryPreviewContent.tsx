import type { ReactNode } from 'react'
import { formatDate, naturalPrecision } from '../calendar'
import type { Entry } from '../data'
import { useUniverse } from '../universeContext'
import { Icon } from './ui'

/** Plain text of a description, with @mentions as names. */
export function bodyText(doc: unknown): string {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return
    const o = n as { text?: string; type?: string; attrs?: { label?: string }; content?: unknown[] }
    if (o.text) out.push(o.text)
    if (o.type === 'mention') out.push(o.attrs?.label ?? '')
    if (o.type === 'paragraph' || o.type === 'heading') out.push(' ')
    o.content?.forEach(walk)
  }
  walk(doc)
  return out.join('').replace(/\s+/g, ' ').trim()
}

/**
 * The body of an entry preview card (used by the Web and by link previews in descriptions):
 * picture, name and type, summary, a few field values, the start of the description, tags.
 * `meta` adds to the type line; `corner` sits top-right (e.g. a close button).
 */
export default function EntryPreviewContent({ entry: e, meta, corner }: { entry: Entry; meta?: ReactNode; corner?: ReactNode }) {
  const { traitById, entryById, entryIcon, entryKind, calendar } = useUniverse()
  const type = e.templateId ? traitById.get(e.templateId) : undefined

  const fmt = (kind: string, v: unknown, unit?: string): string => {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return ''
    if (kind === 'boolean') return v ? 'Yes' : ''
    if (kind === 'date') {
      const d = v as number | { start: number; end: number }
      const one = (t: number) => formatDate(calendar, t, naturalPrecision(calendar, t))
      return typeof d === 'number' ? one(d) : `${one(d.start)} – ${one(d.end)}`
    }
    if (kind === 'ingredients') return (v as { id: string; qty: number }[]).map((i) => `${i.qty}× ${entryById.get(i.id)?.name ?? '?'}`).join(', ')
    if (kind === 'entry' || kind === 'location') return (Array.isArray(v) ? v : [v]).map((id) => entryById.get(id as string)?.name ?? '?').join(', ')
    if (Array.isArray(v)) return v.join(', ')
    return `${v}${unit ? ' ' + unit : ''}`
  }
  const facts = (type?.fields ?? [])
    .map((f) => ({ name: f.name, value: fmt(f.kind, e.fields[f.id], f.unit) }))
    .filter((f) => f.value)
    .slice(0, 5)
  const text = bodyText(e.body).slice(0, 220)

  return (
    <>
      {e.image && <img src={e.image} alt="" className="h-28 w-full object-cover" />}
      <div className="p-4 pb-0">
        <div className="flex items-start gap-2.5">
          {!e.image && (
            <div
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink"
              style={type?.color ? { background: `color-mix(in srgb, ${type.color} 16%, transparent)`, color: type.color } : undefined}
            >
              <Icon name={entryIcon(e)} className="size-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{e.name}</div>
            <div className="flex items-center gap-1 text-xs text-muted">
              {type && <span className="size-2 rounded-full" style={{ background: type.color || 'var(--accent)' }} />}
              {type?.name ?? entryKind(e)}
              {meta}
            </div>
          </div>
          {corner}
        </div>
        {e.summary && <p className="mt-2 text-sm text-ink">{e.summary}</p>}
        {facts.length > 0 && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {facts.map((f) => (
              <div key={f.name} className="contents">
                <dt className="text-faint">{f.name}</dt>
                <dd className="truncate text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {text && <p className="mt-2 line-clamp-3 text-xs text-muted">{text}</p>}
        {e.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {e.tags.map((t) => (
              <span key={t} className="rounded-full bg-sunken px-2 py-0.5 text-[11px] text-muted">#{t}</span>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
