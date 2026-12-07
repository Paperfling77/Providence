import { ArrowDown, ArrowUp, ChevronDown, Plus, Shapes, Trash2, FileText, LayoutList, MapPinned } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import ColorPicker, { tint } from '../components/ColorPicker'
import IconPicker from '../components/IconPicker'
import { Confirm, Icon, InlineInput } from '../components/ui'
import { allowedTemplates, db, type FieldDef, type FieldKind, type Trait } from '../data'
import { TRAIT_ICONS } from '../icons'
import { useUniverse } from '../universeContext'

const KINDS: { kind: FieldKind; label: string }[] = [
  { kind: 'text', label: 'Text' },
  { kind: 'number', label: 'Number' },
  { kind: 'boolean', label: 'Yes / no' },
  { kind: 'select', label: 'Dropdown' },
  { kind: 'multiselect', label: 'Multi-select' },
  { kind: 'entry', label: 'Entry link' },
  { kind: 'ingredients', label: 'Ingredient list' },
  { kind: 'date', label: 'Date' },
  { kind: 'location', label: 'Location' },
]

export default function EntryTypes() {
  return (
    <div className="mx-auto max-w-6xl px-10 py-10">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          <Shapes className="size-5" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Entry Types</h1>
          <p className="text-sm text-muted">
            Entry types are what your entries are: a Character, a Faction, a Location. Each sets the entry's fields, icon and colour, and the Web, map
            and overview are organised by them. Folders in the sidebar are just for tidying your workspace.
          </p>
        </div>
      </div>
      <TraitsEditor />
    </div>
  )
}

// ---------------- Traits ----------------

function TraitsEditor() {
  const { universe, traits, editing } = useUniverse()
  const [params] = useSearchParams()
  const [selId, setSelId] = useState<string | null>(params.get('card'))
  const sel = traits.find((t) => t.id === selId) ?? traits[0]

  return (
    <div className="grid grid-cols-[220px_1fr] gap-6">
      <div className="space-y-1">
        {traits.map((t) => (
          <button
            key={t.id}
            onClick={() => setSelId(t.id)}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${t.id === sel?.id ? 'bg-accent-soft font-medium text-accent-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}
          >
            <span style={t.color ? { color: t.color } : undefined}>
              <Icon name={t.icon} />
            </span>
            <span className="truncate">{t.name}</span>
            <span className="ml-auto text-xs text-faint">{t.fields.length}</span>
          </button>
        ))}
        <button
          className="edit-only btn-ghost mt-2 w-full justify-start"
          onClick={async () => setSelId((await db().createTrait(universe.id, 'New entry type')).id)}
        >
          <Plus className="size-4" /> New entry type
        </button>
      </div>
      {sel ? (
        <fieldset disabled={!editing} className="min-w-0">
          <TraitDetail key={sel.id} trait={sel} />
        </fieldset>
      ) : <p className="text-sm text-faint">No entry types yet.</p>}
    </div>
  )
}

function TraitDetail({ trait }: { trait: Trait }) {
  const [iconsOpen, setIconsOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [delField, setDelField] = useState<FieldDef | null>(null)
  const fields = trait.fields

  const move = async (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= fields.length) return
    const order = [...fields]
    ;[order[i], order[j]] = [order[j], order[i]]
    for (const [k, f] of order.entries()) if (f.sort !== k) await db().updateField(f.id, { sort: k })
  }

  return (
    <div className="card p-5">
      <div className="flex items-start gap-3">
        <div className="relative">
          <button className="flex size-11 items-center justify-center rounded-xl bg-accent-soft text-accent-ink hover:ring-2 hover:ring-accent/40" style={tint(trait.color)} onClick={() => setIconsOpen((o) => !o)} title="Change icon and colour">
            <Icon name={trait.icon} className="size-5" />
          </button>
          {iconsOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setIconsOpen(false)} />
              <div className="card absolute z-40 mt-1 w-[26rem] p-2">
                <div className="mb-2 px-1">
                  <div className="label">Colour</div>
                  <ColorPicker value={trait.color} onChange={(c) => db().updateTrait(trait.id, { color: c })} />
                </div>
                <div className="label px-1">Icon</div>
                <IconPicker
                  autoFocus
                  value={trait.icon}
                  suggested={TRAIT_ICONS}
                  onChange={(k) => {
                    db().updateTrait(trait.id, { icon: k })
                    setIconsOpen(false)
                  }}
                />
              </div>
            </>
          )}
        </div>
        <div className="flex-1">
          <InlineInput value={trait.name} onCommit={(v) => v.trim() && db().updateTrait(trait.id, { name: v.trim() })} className="text-xl font-semibold" />
          <InlineInput value={trait.description} onCommit={(v) => db().updateTrait(trait.id, { description: v.trim() })} className="text-sm text-muted" placeholder="What is this entry type for?" multiline />
        </div>
        <button className="btn-ghost hover:text-danger" title="Delete entry type" onClick={() => setDeleting(true)}>
          <Trash2 className="size-4" />
        </button>
      </div>

      <UsedBy trait={trait} />

      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted uppercase">Layout</h3>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ['standard', LayoutList, 'Standard entry', 'Description with a fields panel beside it. For characters, locations, items…'],
            ['document', FileText, 'Document', 'A wide reading page with an outline, for lore, history and narrative. Fields (if any) go at the end.'],
          ] as const
        ).map(([value, Ico, label, hint]) => (
          <button
            key={value}
            onClick={() => db().updateTrait(trait.id, { layout: value })}
            className={`flex items-start gap-2.5 rounded-lg border p-3 text-left ${trait.layout === value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover'}`}
          >
            <Ico className={`mt-0.5 size-4 shrink-0 ${trait.layout === value ? 'text-accent-ink' : 'text-faint'}`} />
            <span>
              <span className="block text-sm font-medium">{label}</span>
              <span className="block text-xs text-muted">{hint}</span>
            </span>
          </button>
        ))}
      </div>
      <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-line p-3 hover:bg-hover">
        <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={trait.isPlace} onChange={(e) => db().updateTrait(trait.id, { isPlace: e.target.checked })} />
        <span>
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <MapPinned className="size-4 text-accent" /> These are locations
          </span>
          <span className="block text-xs text-muted">
            Entries can have their own map, are offered for pinning, can be filtered on maps, and can be picked in Location fields (which put an entry on that location's map).
          </span>
        </span>
      </label>

      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted uppercase">Fields</h3>
      <div className="divide-y divide-line rounded-lg border border-line">
        {fields.map((f, i) => (
          <FieldRow key={f.id} field={f} first={i === 0} last={i === fields.length - 1} onMove={(d) => move(i, d)} onDelete={() => setDelField(f)} />
        ))}
        {!fields.length && <p className="px-3 py-4 text-sm text-faint">No fields yet.</p>}
      </div>
      <button className="btn-secondary mt-3" onClick={() => db().createField(trait.id, { name: 'New field', kind: 'text' })}>
        <Plus className="size-4" /> Add field
      </button>

      {deleting && (
        <Confirm
          title={`Delete ${trait.name}?`}
          message="Entries using it will have no entry type, and the values entered in its fields are no longer shown. This can't be undone."
          onConfirm={() => db().deleteTrait(trait.id)}
          onClose={() => setDeleting(false)}
        />
      )}
      {delField && (
        <Confirm
          title={`Delete field “${delField.name}”?`}
          message="Values entered in this field on every entry will no longer be shown. This can't be undone."
          onConfirm={() => db().deleteField(delField.id)}
          onClose={() => setDelField(null)}
        />
      )}
    </div>
  )
}

/** How many entries use this template. */
function UsedBy({ trait }: { trait: Trait }) {
  const { entries } = useUniverse()
  const count = entries.filter((e) => e.templateId === trait.id).length
  return (
    <p className="mt-4 text-xs text-muted">
      {count} {count === 1 ? 'entry uses' : 'entries use'} this entry type. Changes here apply to all of them.
    </p>
  )
}

function FieldRow({ field, first, last, onMove, onDelete }: { field: FieldDef; first: boolean; last: boolean; onMove: (d: -1 | 1) => void; onDelete: () => void }) {
  const [choices, setChoices] = useState((field.choices ?? []).join(', '))
  useEffect(() => setChoices((field.choices ?? []).join(', ')), [field.choices])
  const hasChoices = field.kind === 'select' || field.kind === 'multiselect'
  const hasRef = field.kind === 'entry' || field.kind === 'ingredients'

  return (
    <div className="group flex flex-wrap items-center gap-2 px-3 py-2">
      <div className="flex flex-col">
        <button disabled={first} className="text-faint hover:text-ink disabled:opacity-20" onClick={() => onMove(-1)} aria-label="Move up">
          <ArrowUp className="size-3" />
        </button>
        <button disabled={last} className="text-faint hover:text-ink disabled:opacity-20" onClick={() => onMove(1)} aria-label="Move down">
          <ArrowDown className="size-3" />
        </button>
      </div>
      <div className="w-44">
        <InlineInput value={field.name} onCommit={(v) => v.trim() && db().updateField(field.id, { name: v.trim() })} className="text-sm font-medium" />
      </div>
      <select className="input w-36 !py-1" value={field.kind} onChange={(e) => db().updateField(field.id, { kind: e.target.value as FieldKind })}>
        {KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>{k.label}</option>
        ))}
      </select>
      {(field.kind === 'text' || field.kind === 'number' || field.kind === 'entry') && (
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-muted hover:bg-hover" title="Hold several values instead of one">
          <input
            type="checkbox"
            className="accent-[var(--accent)]"
            checked={!!field.multiple}
            onChange={(e) => db().updateField(field.id, { multiple: e.target.checked })}
          />
          List
        </label>
      )}
      {field.kind === 'date' && (
        <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-muted hover:bg-hover" title="A start and end instead of one moment">
          <input type="checkbox" className="accent-[var(--accent)]" checked={!!field.range} onChange={(e) => db().updateField(field.id, { range: e.target.checked })} />
          Period
        </label>
      )}
      {field.kind === 'number' && (
        <input
          className="input w-24 !py-1"
          placeholder="Unit"
          defaultValue={field.unit ?? ''}
          onBlur={(e) => db().updateField(field.id, { unit: e.target.value.trim() || undefined })}
        />
      )}
      {hasChoices && (
        <input
          className="input min-w-48 flex-1 !py-1"
          placeholder="Choices, separated by commas"
          value={choices}
          onChange={(e) => setChoices(e.target.value)}
          onBlur={() =>
            db().updateField(field.id, {
              choices: choices.split(',').map((c) => c.trim()).filter(Boolean),
            })
          }
        />
      )}
      {hasRef && <AllowedTemplates field={field} />}
      <button className="btn-ghost ml-auto !p-1 opacity-0 group-hover:opacity-100 hover:text-danger" onClick={onDelete} aria-label="Delete field">
        <Trash2 className="size-3.5" />
      </button>
    </div>
  )
}

/** Which templates an entry-link / ingredient field accepts: any, or a chosen set (e.g. Character + Entity). */
function AllowedTemplates({ field }: { field: FieldDef }) {
  const { traits, traitById } = useUniverse()
  const [open, setOpen] = useState(false)
  const allowed = allowedTemplates(field)
  const set = (ids: string[]) => db().updateField(field.id, { refTemplateIds: ids, refTemplateId: null, refCategoryId: null })
  const names = allowed.map((id) => traitById.get(id)?.name).filter(Boolean)

  return (
    <div className="relative">
      <button className="input flex w-52 items-center gap-1 !py-1 text-left" onClick={() => setOpen((o) => !o)} title="Which kinds of entries can be picked">
        <span className="truncate">{names.length ? `${names.join(', ')} only` : 'Any entry'}</span>
        <ChevronDown className="ml-auto size-3.5 shrink-0 text-faint" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="card absolute z-40 mt-1 max-h-72 w-60 overflow-y-auto p-1">
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-hover">
              <input type="checkbox" checked={!allowed.length} onChange={() => set([])} className="accent-[var(--accent)]" />
              Any entry
            </label>
            <div className="my-1 border-t border-line" />
            {traits.map((t) => (
              <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-hover">
                <input
                  type="checkbox"
                  checked={allowed.includes(t.id)}
                  onChange={() => set(allowed.includes(t.id) ? allowed.filter((x) => x !== t.id) : [...allowed, t.id])}
                  className="accent-[var(--accent)]"
                />
                <span style={t.color ? { color: t.color } : undefined}>
                  <Icon name={t.icon} className="size-3.5" />
                </span>
                {t.name}
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
