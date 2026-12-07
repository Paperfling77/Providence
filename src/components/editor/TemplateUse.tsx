import { mergeAttributes, Node } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { Images, LayoutTemplate, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useQuery, type PageTemplate } from '../../data'
import { useUniverse } from '../../universeContext'
import { Modal } from '../ui'
import RichView, { templateFields } from './RichView'

/**
 * A page template placed in a description. Only the template's id and this page's values are
 * stored here; the design comes from the template, so editing the template updates every page
 * that uses it, while each page keeps its own values (like a Fandom template).
 */
export const TemplateUse = Node.create({
  name: 'templateUse',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      templateId: { default: null, parseHTML: (el) => el.getAttribute('data-template'), renderHTML: (a) => ({ 'data-template': a.templateId }) },
      values: {
        default: {} as Record<string, string>,
        parseHTML: (el) => JSON.parse(el.getAttribute('data-values') || '{}'),
        renderHTML: (a) => ({ 'data-values': JSON.stringify(a.values ?? {}) }),
      },
      /** Set when inserted, so the "fill in" form opens right away. */
      fresh: { default: false, rendered: false },
    }
  },
  parseHTML: () => [{ tag: 'div[data-template]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes)],
  addNodeView() {
    return ReactNodeViewRenderer(TemplateUseView)
  },
})

/** How a template is framed on a page. */
export function TemplateFrame({ template, children }: { template: Pick<PageTemplate, 'style' | 'color' | 'name'>; children: React.ReactNode }) {
  const color = template.color || 'var(--accent)'
  if (template.style === 'infobox')
    return (
      <aside className="template-infobox overflow-hidden rounded-xl border border-line bg-surface shadow-card" style={{ borderTop: `4px solid ${color}` }}>
        <div className="p-3">{children}</div>
      </aside>
    )
  if (template.style === 'notice')
    return (
      <div className="rounded-lg px-4 py-2" style={{ borderLeft: `4px solid ${color}`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
        {children}
      </div>
    )
  return <div>{children}</div>
}

function TemplateUseView({ node, updateAttributes, editor, deleteNode, selected }: NodeViewProps) {
  const { universe } = useUniverse()
  const { data: templates } = useQuery((s) => s.listPageTemplates(universe.id), [universe.id])
  const { templateId, values, fresh } = node.attrs as { templateId: string; values: Record<string, string>; fresh: boolean }
  const t = templates?.find((x) => x.id === templateId)
  const [filling, setFilling] = useState(false)
  useEffect(() => {
    if (fresh && editor.isEditable && t) {
      if (templateFields(t.body).length) setFilling(true)
      updateAttributes({ fresh: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!t])

  if (!templates) return <NodeViewWrapper />
  return (
    <NodeViewWrapper
      className={`template-use group relative my-2 ${t?.style === 'infobox' ? 'template-use-infobox' : ''} ${selected ? 'outline-2 outline-offset-2 outline-accent' : ''} rounded-lg`}
      data-drag-handle
    >
      {t ? (
        <TemplateFrame template={t}>
          <RichView doc={t.body} values={values} />
        </TemplateFrame>
      ) : (
        <div className="rounded-lg border border-dashed border-line-strong px-3 py-2 text-sm text-faint">This template was deleted.</div>
      )}
      {editor.isEditable && (
        <div className="absolute -top-3 right-2 z-10 hidden gap-1 group-hover:flex">
          {t && (
            <button type="button" className="btn-secondary !px-2 !py-0.5 text-xs" onClick={() => setFilling(true)} title="Fill in this page's values">
              <Pencil className="size-3" /> Fill in
            </button>
          )}
          {t && (
            <Link to={`/u/${universe.id}/templates?t=${t.id}`} className="btn-secondary !px-2 !py-0.5 text-xs" title="Edit the template's design (changes every page using it)">
              <LayoutTemplate className="size-3" /> Edit template
            </Link>
          )}
          <button type="button" className="btn-secondary !px-1.5 !py-0.5 text-xs hover:!text-danger" onClick={() => deleteNode()} title="Remove from this page">
            <Trash2 className="size-3" />
          </button>
        </div>
      )}
      {filling && t && <FillIn template={t} values={values} onSave={(v) => (updateAttributes({ values: v }), setFilling(false))} onClose={() => setFilling(false)} />}
    </NodeViewWrapper>
  )
}

/** The form for this page's values of a template's {{fields}}, with a live preview. */
function FillIn({ template, values, onSave, onClose }: { template: PageTemplate; values: Record<string, string>; onSave: (v: Record<string, string>) => void; onClose: () => void }) {
  const fields = templateFields(template.body)
  const [v, setV] = useState<Record<string, string>>(() => ({ ...values }))
  const extra = Object.keys(v).filter((k) => !fields.includes(k) && v[k]?.trim())
  return (
    <Modal title={template.name} onClose={onClose}>
      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="space-y-3">
          {fields.length ? (
            fields.map((f) => (
              <div key={f}>
                <label className="label">{f}</label>
                <textarea className="input min-h-9 !py-1.5" rows={1} value={v[f] ?? ''} onChange={(e) => setV({ ...v, [f]: e.target.value })} />
              </div>
            ))
          ) : (
            <p className="text-sm text-muted">This template has no fields to fill in.</p>
          )}
          {extra.length > 0 && <p className="text-xs text-faint">Values for fields the template no longer has are kept: {extra.join(', ')}.</p>}
          <p className="text-xs text-faint">Tip: write @[Entry Name] to link an entry.</p>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          <div className="label">Preview</div>
          <TemplateFrame template={template}>
            <RichView doc={template.body} values={v} showEmpty />
          </TemplateFrame>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" onClick={() => onSave(v)}>Save</button>
      </div>
    </Modal>
  )
}

/** Picks a template to insert into a description. */
export function TemplatePicker({ onPick, onGallery, onClose }: { onPick: (t: PageTemplate) => void; onGallery?: () => void; onClose: () => void }) {
  const { universe } = useUniverse()
  const { data: templates } = useQuery((s) => s.listPageTemplates(universe.id), [universe.id])
  return (
    <Modal title="Insert a template" onClose={onClose}>
      {onGallery && (
        <>
          <div className="label px-3">Built in</div>
          <button type="button" onClick={onGallery} className="mb-3 flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-hover">
            <Images className="mt-0.5 size-4 shrink-0 text-accent" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">Gallery</span>
              <span className="block text-xs text-muted">A grid of pictures; click one to view it large, with a caption</span>
            </span>
          </button>
          <div className="label px-3">Your templates</div>
        </>
      )}
      {templates && !templates.length ? (
        <div className="space-y-3 text-sm text-muted">
          <p>No templates yet. Templates are reusable pieces of content (infoboxes, notices…) that you design once and insert into any entry.</p>
          <Link to={`/u/${universe.id}/templates`} className="btn-primary inline-flex" onClick={onClose}>
            <Plus className="size-4" /> Create a template
          </Link>
        </div>
      ) : (
        <div className="space-y-1">
          {(templates ?? []).map((t) => (
            <button key={t.id} type="button" onClick={() => onPick(t)} className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-hover">
              <span className="mt-1 size-3 shrink-0 rounded-sm" style={{ background: t.color || 'var(--accent)' }} />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t.name}</span>
                <span className="block text-xs text-muted">
                  {t.style === 'infobox' ? 'Infobox' : t.style === 'notice' ? 'Notice' : 'Block'}
                  {templateFields(t.body).length ? ` · fields: ${templateFields(t.body).join(', ')}` : ''}
                  {t.description ? ` · ${t.description}` : ''}
                </span>
              </span>
            </button>
          ))}
          <Link to={`/u/${universe.id}/templates`} className="mt-2 block px-3 text-xs text-accent-ink hover:underline" onClick={onClose}>
            Manage templates
          </Link>
        </div>
      )}
    </Modal>
  )
}
