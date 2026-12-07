import { LayoutTemplate, Megaphone, PanelRight, Plus, Square, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import ColorPicker from '../components/ColorPicker'
import RichEditor from '../components/RichEditor'
import RichView, { templateFields } from '../components/editor/RichView'
import { TemplateFrame } from '../components/editor/TemplateUse'
import { Confirm, InlineInput } from '../components/ui'
import { db, useQuery, type PageTemplate, type PageTemplateStyle, type RichDoc } from '../data'
import { useUniverse } from '../universeContext'

const STYLES: [PageTemplateStyle, typeof Square, string, string][] = [
  ['infobox', PanelRight, 'Infobox', 'A card beside the text, like a wiki infobox'],
  ['notice', Megaphone, 'Notice', 'A coloured banner across the page'],
  ['block', Square, 'Block', 'Plain content, no frame'],
]

/** Starting designs, so a new template already shows how {{fields}} work. */
const STARTERS: Record<PageTemplateStyle, RichDoc> = {
  infobox: {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 3, textAlign: 'center' }, content: [{ type: 'text', text: '{{Name}}' }] },
      {
        type: 'table',
        content: [
          ['Type', '{{Type}}'],
          ['Affiliation', '{{Affiliation}}'],
          ['Status', '{{Status}}'],
        ].map(([k, v]) => ({
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: k }] }] },
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: v }] }] },
          ],
        })),
      },
    ],
  } as unknown as RichDoc,
  notice: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Note: ', marks: [{ type: 'bold' }] }, { type: 'text', text: '{{Message}}' }] }] } as unknown as RichDoc,
  block: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '{{Text}}' }] }] } as unknown as RichDoc,
}

/**
 * Templates (like Fandom's): reusable infoboxes, notices and blocks, designed once and inserted
 * into any entry. `{{Field}}` marks where each page fills in its own value.
 */
export default function Templates() {
  const { universe, editing } = useUniverse()
  const { data: templates } = useQuery((s) => s.listPageTemplates(universe.id), [universe.id])
  const [params] = useSearchParams()
  const [selId, setSelId] = useState<string | null>(params.get('t'))
  const sel = templates?.find((t) => t.id === selId) ?? templates?.[0]

  const create = async (style: PageTemplateStyle) => {
    const name = style === 'infobox' ? 'New infobox' : style === 'notice' ? 'New notice' : 'New block'
    const t = await db().createPageTemplate(universe.id, name, style, STARTERS[style])
    setSelId(t.id)
  }

  return (
    <div className="mx-auto max-w-6xl px-10 py-10">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          <LayoutTemplate className="size-5" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Templates</h1>
          <p className="text-sm text-muted">
            Reusable pieces you design once and insert into any entry: infoboxes, notices, blocks. Write {'{{Field name}}'} where each page fills in
            its own value. Change a template and every page using it updates, each keeping its own values.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-[200px_minmax(0,1fr)] gap-6">
        <div className="space-y-1">
          {(templates ?? []).map((t) => (
            <button
              key={t.id}
              onClick={() => setSelId(t.id)}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${t.id === sel?.id ? 'bg-accent-soft font-medium text-accent-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}
            >
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: t.color || 'var(--accent)' }} />
              <span className="truncate">{t.name}</span>
            </button>
          ))}
          {editing && (
            <div className="mt-2 space-y-0.5">
              {STYLES.map(([style, I, label]) => (
                <button key={style} className="btn-ghost w-full justify-start text-xs" onClick={() => create(style)}>
                  <Plus className="size-3.5" /> New {label.toLowerCase()} <I className="ml-auto size-3.5 opacity-50" />
                </button>
              ))}
            </div>
          )}
        </div>
        {sel ? <TemplateDetail key={sel.id} template={sel} onDeleted={() => setSelId(null)} /> : <p className="text-sm text-faint">No templates yet. Make one on the left.</p>}
      </div>
    </div>
  )
}

function TemplateDetail({ template: t, onDeleted }: { template: PageTemplate; onDeleted: () => void }) {
  const { universe, entries, entryIcon, entryKind, editing } = useUniverse()
  const [body, setBody] = useState<RichDoc | null>(t.body)
  const [deleting, setDeleting] = useState(false)
  const { data: uses } = useQuery((s) => s.countTemplateUses(t.id), [t.id])
  const fields = templateFields(body)

  // Save the design shortly after you stop typing (and when leaving).
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<RichDoc | null>(null)
  const flush = () => {
    window.clearTimeout(timer.current)
    if (pending.current) db().updatePageTemplate(t.id, { body: pending.current })
    pending.current = null
  }
  useEffect(() => flush, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <InlineInput value={t.name} onCommit={(v) => v.trim() && db().updatePageTemplate(t.id, { name: v.trim() })} className="text-xl font-semibold" />
            <InlineInput value={t.description} onCommit={(v) => db().updatePageTemplate(t.id, { description: v.trim() })} className="text-sm text-muted" placeholder="What is this template for?" multiline />
          </div>
          <span className="mt-1 text-xs text-faint">{uses == null ? '' : `Used in ${uses} ${uses === 1 ? 'entry' : 'entries'}`}</span>
          {editing && (
            <button className="btn-ghost hover:text-danger" title="Delete template" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
        <fieldset disabled={!editing} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <div className="label">Style</div>
            <div className="flex gap-1.5">
              {STYLES.map(([style, I, label, hint]) => (
                <button
                  key={style}
                  type="button"
                  title={hint}
                  onClick={() => db().updatePageTemplate(t.id, { style })}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-sm ${t.style === style ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line hover:bg-hover'}`}
                >
                  <I className="size-4" /> {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">Colour</div>
            <ColorPicker value={t.color} onChange={(c) => db().updatePageTemplate(t.id, { color: c })} />
          </div>
        </fieldset>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <div className="label">Design</div>
          <div className="card p-5">
            <RichEditor
              content={t.body}
              editable={editing}
              universeId={universe.id}
              allowTemplates={false}
              placeholder="Design the template. Write {{Field name}} wherever each page fills in its own value."
              candidates={() => entries.map((e) => ({ entry: e, icon: entryIcon(e), kind: entryKind(e) }))}
              onOpenMention={() => {}}
              onChange={(doc) => {
                setBody(doc)
                pending.current = doc
                window.clearTimeout(timer.current)
                timer.current = window.setTimeout(flush, 600)
              }}
            />
          </div>
          <p className="mt-2 text-xs text-faint">
            Fields found: {fields.length ? fields.map((f) => <code key={f} className="mx-0.5 rounded bg-sunken px-1">{f}</code>) : 'none yet (write {{Field name}} in the design)'}
          </p>
        </div>
        <div>
          <div className="label">Preview</div>
          <TemplateFrame template={t}>
            <RichView doc={body} showEmpty />
          </TemplateFrame>
        </div>
      </div>

      {deleting && (
        <Confirm
          title={`Delete ${t.name}?`}
          confirmLabel="Delete"
          message={uses ? `${uses} ${uses === 1 ? 'entry uses' : 'entries use'} it; they'll show "This template was deleted" where it was. You can restore it from History.` : 'No entries use it.'}
          onConfirm={async () => (await db().deletePageTemplate(t.id), onDeleted())}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  )
}
