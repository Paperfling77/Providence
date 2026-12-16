import Highlight from '@tiptap/extension-highlight'
import { TableKit } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import { Chart } from './editor/Chart'
import { Audio, audioNodes, GalleryBlock, mediaUniverse, ResizableImage } from './editor/Media'
import { TemplatePicker, TemplateUse } from './editor/TemplateUse'
import Mention from '@tiptap/extension-mention'
import Placeholder from '@tiptap/extension-placeholder'
import { EditorContent, ReactRenderer, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion'
import { AlignCenter, AlignLeft, AlignRight, AudioLines, Bold, BookmarkPlus, ChartColumn, Heading2, Heading3, Highlighter, ImagePlus, Italic, LayoutTemplate, List, ListOrdered, Minus, Quote, Search, Strikethrough, Table as TableIcon, Underline as UnderlineIcon, type LucideIcon } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { EntrySummary, RichDoc } from '../data'
import Collaboration from '@tiptap/extension-collaboration'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import type { RoomYProvider } from '../cloud/yjsProvider'
import { EntryLink } from './entryLink'
import { ProperNounSpellcheck } from './properNounSpellcheck'
import { openExternal } from '../updates'
import { db } from '../data'
import EntryHoverCard from './EntryHoverCard'
import { EntryAvatar, Modal, readImage } from './ui'

/** Which universe an editor's images are stored in. */
const editorUniverse = new WeakMap<Editor, string>()

/**
 * Puts image files into the text at the cursor (downscaled; GIFs keep their animation). The image
 * itself is stored as a separate asset and the text only holds "asset:<id>", so descriptions stay
 * small enough for live co-editing (big pictures inside the text didn't reach other people).
 */
async function insertImages(editor: Editor, files: File[], pos?: number) {
  const universeId = editorUniverse.get(editor)
  for (const f of files.filter((f) => f.type.startsWith('image/'))) {
    const data = await readImage(f, 1600)
    const src = universeId ? `asset:${await db().addAsset(universeId, data)}` : data
    const chain = editor.chain().focus()
    ;(pos != null ? chain.insertContentAt(pos, { type: 'image', attrs: { src } }) : chain.setImage({ src })).run()
  }
}



type Item = { entry: EntrySummary; icon: string; kind: string }

interface ListHandle {
  onKeyDown: (p: SuggestionKeyDownProps) => boolean
}

function MentionList({
  items,
  command,
  ref,
}: {
  items: Item[]
  command: (a: { id: string; label: string }) => void
  ref: Ref<ListHandle>
}) {
  const [sel, setSel] = useState(0)
  useEffect(() => setSel(0), [items])
  const pick = (i: number) => items[i] && command({ id: items[i].entry.id, label: items[i].entry.name })
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === 'ArrowDown') return setSel((s) => (s + 1) % Math.max(items.length, 1)), true
      if (event.key === 'ArrowUp') return setSel((s) => (s - 1 + items.length) % Math.max(items.length, 1)), true
      if (event.key === 'Enter' || event.key === 'Tab') return pick(sel), true
      return false
    },
  }))
  return (
    <div className="card w-64 overflow-hidden p-1">
      {items.length ? (
        items.map((it, i) => (
          <button
            key={it.entry.id}
            onMouseDown={(e) => {
              e.preventDefault()
              pick(i)
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${i === sel ? 'bg-hover' : ''}`}
          >
            <EntryAvatar entry={it.entry} icon={it.icon} size="size-5" iconSize="size-3" rounded="rounded" />
            <span className="truncate">{it.entry.name}</span>
            <span className="ml-auto text-xs text-faint">{it.kind}</span>
          </button>
        ))
      ) : (
        <div className="px-2 py-1.5 text-sm text-faint">No matching entries</div>
      )}
    </div>
  )
}

/** The word around the cursor (when nothing is selected), so buttons like Bold act on it. */
export function wordAtCursor(editor: Editor): { from: number; to: number } | null {
  const { selection } = editor.state
  if (!selection.empty) return null
  const $p = selection.$from
  if (!$p.parent.isTextblock) return null
  const text = $p.parent.textBetween(0, $p.parent.content.size, undefined, '\ufffc')
  const at = $p.parentOffset
  const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}'’_-]/u.test(ch)
  let a = at
  let b = at
  while (a > 0 && isWord(text[a - 1])) a--
  while (b < text.length && isWord(text[b])) b++
  if (a === b) return null
  const start = $p.start()
  return { from: start + a, to: start + b }
}

function Toolbar({ editor, onLink, onChart, onTemplate }: { editor: Editor; onLink: () => void; onChart?: () => void; onTemplate?: () => void }) {
  const universeId = editorUniverse.get(editor)
  // Buttons act on pointer-down (so the text keeps its selection). One that can't apply where the
  // cursor is shows as disabled with the reason, instead of seeming to ignore the click.
  const btn = (I: LucideIcon, title: string, active: boolean, run: () => void, blocked?: string) => (
    <button
      type="button"
      title={blocked ?? title}
      aria-disabled={!!blocked}
      onMouseDown={(e) => {
        e.preventDefault()
        if (!blocked) run()
      }}
      className={`rounded-md p-2 ${blocked ? 'cursor-not-allowed text-faint opacity-35' : active ? 'bg-accent-soft text-accent-ink' : 'text-faint hover:bg-hover hover:text-ink'}`}
    >
      <I className="size-4" />
    </button>
  )
  const sep = <span className="mx-1 w-px self-stretch bg-line" />
  const c = () => editor.chain().focus()
  /** Text styles: with nothing selected, apply to the word under the cursor (cursor stays put). */
  const markOnWord = (mark: 'bold' | 'italic' | 'underline' | 'strike' | 'highlight') => {
    const w = wordAtCursor(editor)
    const pos = editor.state.selection.from
    if (!w) return c().toggleMark(mark).run() // empty spot: applies to what you type next
    c().setTextSelection(w).toggleMark(mark).setTextSelection(pos).run()
  }
  const inList = editor.isActive('bulletList') || editor.isActive('orderedList')
  const inTable = editor.isActive('table')
  // With a picture selected, the align buttons line up the picture instead of text.
  const onImage = editor.isActive('image')
  const align = (a: 'left' | 'center' | 'right') => (onImage ? (editor.getAttributes('image').align || 'center') === a : editor.isActive({ textAlign: a }))
  const setAlign = (a: 'left' | 'center' | 'right') => (onImage ? c().updateAttributes('image', { align: a }).run() : c().setTextAlign(a).run())
  const tbtn = (label: string, title: string, run: () => void, danger = false) => (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => (e.preventDefault(), run())}
      className={`rounded-md px-2 py-1 text-xs ${danger ? 'text-faint hover:bg-hover hover:text-danger' : 'text-muted hover:bg-hover hover:text-ink'}`}
    >
      {label}
    </button>
  )
  return (
    // Sticks under the entry's top bar while you scroll through a long description.
    <div className="editor-toolbar sticky z-20 mb-2 border-b border-line bg-surface pb-2">
      <div className="flex flex-wrap items-center gap-0.5">
        {btn(Bold, 'Bold (Ctrl+B)', editor.isActive('bold'), () => markOnWord('bold'))}
        {btn(Italic, 'Italic (Ctrl+I)', editor.isActive('italic'), () => markOnWord('italic'))}
        {btn(UnderlineIcon, 'Underline (Ctrl+U)', editor.isActive('underline'), () => markOnWord('underline'))}
        {btn(Strikethrough, 'Strikethrough', editor.isActive('strike'), () => markOnWord('strike'))}
        {btn(Highlighter, 'Highlight', editor.isActive('highlight'), () => markOnWord('highlight'))}
        {sep}
        {btn(Heading2, 'Heading', editor.isActive('heading', { level: 2 }), () => c().toggleHeading({ level: 2 }).run())}
        {btn(Heading3, 'Subheading', editor.isActive('heading', { level: 3 }), () => c().toggleHeading({ level: 3 }).run())}
        {btn(List, 'Bullet list', editor.isActive('bulletList'), () => c().toggleBulletList().run())}
        {btn(ListOrdered, 'Numbered list', editor.isActive('orderedList'), () => c().toggleOrderedList().run())}
        {btn(
          Quote,
          'Quote',
          editor.isActive('blockquote'),
          () => c().toggleBlockquote().run(),
          !editor.isActive('blockquote') && !editor.can().toggleBlockquote() ? (inList ? "Quote: can't quote inside a list (turn the list off first)" : 'Quote: not available here') : undefined,
        )}
        {btn(Minus, 'Horizontal line', false, () => c().setHorizontalRule().run())}
        {sep}
        {btn(AlignLeft, 'Align left', align('left'), () => setAlign('left'))}
        {btn(AlignCenter, 'Centre', align('center'), () => setAlign('center'))}
        {btn(AlignRight, 'Align right', align('right'), () => setAlign('right'))}
        {sep}
        {btn(TableIcon, 'Insert a table', inTable, () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), inTable ? "You're already in a table" : undefined)}
        {onChart && btn(ChartColumn, 'Insert a chart', false, onChart)}
        {onTemplate && btn(LayoutTemplate, 'Insert a template', false, onTemplate)}
        {btn(ImagePlus, 'Insert an image (or paste / drop one into the text)', false, () => {
          const input = document.createElement('input')
          input.type = 'file'
          input.accept = 'image/*'
          input.multiple = true
          input.onchange = () => input.files && insertImages(editor, [...input.files])
          input.click()
        })}
        {btn(AudioLines, 'Insert a sound (voice line, music, ambience; up to 10 MB)', false, () => {
          const input = document.createElement('input')
          input.type = 'file'
          input.accept = 'audio/*'
          input.multiple = true
          input.onchange = async () => {
            if (!input.files) return
            const nodes = await audioNodes(universeId, [...input.files])
            if (nodes.length) editor.chain().focus().insertContent(nodes).run()
          }
          input.click()
        })}
        {btn(
          BookmarkPlus,
          editor.isActive('entryLink') ? 'Remove entry link' : 'Link the selected text (or the word at the cursor) to an entry (Ctrl+Shift+L)',
          editor.isActive('entryLink'),
          () => (editor.isActive('entryLink') ? c().unsetEntryLink().run() : onLink()),
        )}
        <span className="ml-auto hidden self-center text-xs whitespace-nowrap text-faint 2xl:block">Select text to link it · @ to mention</span>
      </div>
      {inTable && (
        // Table controls, while the cursor is in a table.
        <div className="mt-1 flex flex-wrap items-center gap-0.5 border-t border-line pt-1">
          <span className="mr-1 text-xs font-medium text-faint">Table</span>
          {tbtn('+ Row above', 'Add a row above', () => c().addRowBefore().run())}
          {tbtn('+ Row below', 'Add a row below', () => c().addRowAfter().run())}
          {tbtn('+ Column left', 'Add a column to the left', () => c().addColumnBefore().run())}
          {tbtn('+ Column right', 'Add a column to the right', () => c().addColumnAfter().run())}
          {tbtn('Header row', 'Turn the header row on or off', () => c().toggleHeaderRow().run())}
          {tbtn('Merge / split', 'Merge the selected cells, or split a merged cell', () => c().mergeOrSplit().run())}
          <span className="mx-1 w-px self-stretch bg-line" />
          {tbtn('− Row', 'Delete this row', () => c().deleteRow().run(), true)}
          {tbtn('− Column', 'Delete this column', () => c().deleteColumn().run(), true)}
          {tbtn('Delete table', 'Delete the whole table', () => c().deleteTable().run(), true)}
        </div>
      )}
    </div>
  )
}

/**
 * Prose editor for an entry's description. "@" opens a picker of other entries; picking one inserts a
 * mention, which the store turns into a link (shown under "Referenced by" on the other entry).
 */
export default function RichEditor({
  content,
  onChange,
  candidates,
  onOpenMention,
  collab,
  editable = true,
  universeId,
  allowTemplates = true,
  placeholder,
  onReady,
}: {
  content: RichDoc | null
  onChange: (doc: RichDoc) => void
  candidates: () => Item[]
  onOpenMention: (id: string) => void
  /** Live co-editing: a connected Yjs provider and how to show this user's cursor to others. */
  collab?: { provider: RoomYProvider; user: { name: string; color: string }; seed: boolean }
  /** False = read-only (view mode); @mentions still open their entries. */
  editable?: boolean
  /** Where images added to the text are stored. */
  universeId?: string
  /** Whether templates can be inserted (not inside a template's own design). */
  allowTemplates?: boolean
  /** Called with the editor once it exists (e.g. to insert content from outside). */
  onReady?: (editor: Editor) => void
  placeholder?: string
}) {
  const candRef = useRef(candidates)
  candRef.current = candidates
  const [, force] = useState(0)
  const [linking, setLinking] = useState(false)
  const [pickingTemplate, setPickingTemplate] = useState(false)
  // Preview card for the linked entry the mouse is resting on.
  const [hover, setHover] = useState<{ id: string; rect: DOMRect } | null>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!hover) return
    // Scrolling moves the link away from the card: close it.
    const close = () => setHover(null)
    window.addEventListener('scroll', close, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', close, { capture: true })
  }, [hover])
  const openLinker = () => {
    if (!editor) return
    // Nothing selected: link the word under the cursor.
    if (editor.state.selection.empty) {
      const w = wordAtCursor(editor)
      if (!w) return
      editor.chain().focus().setTextSelection(w).run()
    }
    setLinking(true)
  }
  const linkerRef = useRef(openLinker)
  linkerRef.current = openLinker

  const editor = useEditor({
    editable,
    extensions: [
      // With live co-editing, undo/redo comes from the shared document instead.
      // Web addresses become links as you type or paste them; clicking one opens it in the browser.
      StarterKit.configure({ link: { openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', HTMLAttributes: { class: 'web-link', rel: 'noopener noreferrer', target: null } }, ...(collab ? { undoRedo: false } : {}) }),
      ...(collab
        ? [Collaboration.configure({ document: collab.provider.doc }), CollaborationCaret.configure({ provider: collab.provider, user: collab.user })]
        : []),
      ProperNounSpellcheck,
      ResizableImage,
      Audio,
      GalleryBlock,
      Highlight,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TableKit.configure({ table: { resizable: false } }),
      Chart,
      TemplateUse,
      EntryLink.extend({
        addKeyboardShortcuts: () => ({ 'Mod-Shift-l': () => (linkerRef.current(), true) }),
      }),
      Placeholder.configure({ placeholder: placeholder ?? 'Write about this entry… Type @ to mention another entry.' }),
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        renderText: ({ node }) => `@${node.attrs.label}`,
        renderHTML: ({ options, node }) => ['span', options.HTMLAttributes, `@${node.attrs.label}`],
        suggestion: {
          items: ({ query }) => {
            const q = query.toLowerCase()
            return candRef.current()
              .filter((i) => i.entry.name.toLowerCase().includes(q))
              .sort((a, b) => Number(!a.entry.name.toLowerCase().startsWith(q)) - Number(!b.entry.name.toLowerCase().startsWith(q)))
              .slice(0, 8)
          },
          render: () => {
            let r: ReactRenderer<ListHandle, { items: Item[]; command: SuggestionProps['command'] }> | null = null
            const place = (p: SuggestionProps) => {
              const rect = p.clientRect?.()
              const el = r?.element as HTMLElement | undefined
              if (!rect || !el) return
              Object.assign(el.style, { position: 'fixed', zIndex: '60', left: `${rect.left}px`, top: `${rect.bottom + 6}px` })
            }
            return {
              onStart: (p) => {
                r = new ReactRenderer(MentionList, { props: { items: p.items, command: p.command }, editor: p.editor })
                document.body.appendChild(r.element)
                place(p)
              },
              onUpdate: (p) => {
                r?.updateProps({ items: p.items, command: p.command })
                place(p)
              },
              onKeyDown: (p) => {
                if (p.event.key === 'Escape') {
                  r?.element.remove()
                  return true
                }
                return r?.ref?.onKeyDown(p) ?? false
              },
              onExit: () => {
                r?.element.remove()
                r?.destroy()
                r = null
              },
            }
          },
        },
      }),
    ],
    // Shared documents get their content from the other editors / saved state (see effect below).
    content: collab ? undefined : ((content as JSONContent | null) ?? ''),
    onUpdate: ({ editor, transaction }) => {
      // In a shared description, changes typed by someone else arrive through the live document.
      // Only the person who typed saves them; everyone else gets the saved text through sync,
      // instead of every open copy uploading the same change again.
      if (collab && (transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return
      onChange(editor.getJSON() as RichDoc)
    },
    editorProps: {
      // Pasted or dropped image files go into the text.
      handlePaste: (_view, e) => {
        const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length || !editorRef.current) return false
        insertImages(editorRef.current, files)
        return true
      },
      handleDrop: (view, e) => {
        const files = [...((e as DragEvent).dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length || !editorRef.current) return false
        const at = view.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })
        e.preventDefault()
        insertImages(editorRef.current, files, at?.pos)
        return true
      },
    },
    onSelectionUpdate: () => force((n) => n + 1),
  })

  // A brand-new shared document starts from the entry's saved description (done once, by whoever opens it first).
  const seeded = useRef(false)
  const editorRef = useRef<Editor | null>(null)
  editorRef.current = editor
  if (editor && universeId) editorUniverse.set(editor, universeId)
  if (universeId) mediaUniverse.id = universeId

  // Web addresses written before links were supported become links too (once the text has loaded).
  useEffect(() => {
    if (!editor) return
    const linkify = () => {
      const link = editor.schema.marks.link
      if (!link) return
      const tr = editor.state.tr
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText || !node.text || node.marks.some((m) => m.type === link)) return
        for (const m of node.text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]']/g)) {
          tr.addMark(pos + m.index!, pos + m.index! + m[0].length, link.create({ href: m[0] }))
        }
      })
      if (tr.docChanged) editor.view.dispatch(tr)
    }
    const t = window.setTimeout(linkify, 300)
    return () => window.clearTimeout(t)
  }, [editor])
  useEffect(() => {
    if (editor && editor.isEditable !== editable) editor.setEditable(editable)
  }, [editor, editable])
  useEffect(() => {
    if (editor) onReady?.(editor)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  useEffect(() => {
    if (!editor || !collab?.seed || seeded.current) return
    seeded.current = true
    if (editor.isEmpty && content) editor.commands.setContent(content as JSONContent)
  }, [editor, collab, content])

  if (!editor) return null
  return (
    <div
      className="prose-editor"
      onMouseOver={(e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-type="mention"], [data-entry-id]')
        if (!el) return
        const id = el.getAttribute('data-id') ?? el.getAttribute('data-entry-id')
        if (!id) return
        clearTimeout(hoverTimer.current)
        if (hover?.id === id) return
        hoverTimer.current = window.setTimeout(() => setHover({ id, rect: el.getBoundingClientRect() }), 350)
      }}
      onMouseOut={(e) => {
        const from = (e.target as HTMLElement).closest('[data-type="mention"], [data-entry-id]')
        if (!from || from.contains(e.relatedTarget as Node)) return
        clearTimeout(hoverTimer.current)
        hoverTimer.current = window.setTimeout(() => setHover(null), 250)
      }}
      onClick={(e) => {
        const t = e.target as HTMLElement
        const href = t.closest('a.web-link, a[href^="http"]')?.getAttribute('href')
        if (href) {
          e.preventDefault()
          openExternal(href)
          return
        }
        const id = t.closest('[data-type="mention"]')?.getAttribute('data-id') ?? t.closest('[data-entry-id]')?.getAttribute('data-entry-id')
        if (id) onOpenMention(id)
      }}
    >
      {editable && (
        <Toolbar
          editor={editor}
          onLink={openLinker}
          onChart={() => editor.chain().focus().insertContent({ type: 'chart', attrs: { fresh: true } }).run()}
          onTemplate={allowTemplates ? () => setPickingTemplate(true) : undefined}
        />
      )}
      {pickingTemplate && (
        <TemplatePicker
          onGallery={() => {
            setPickingTemplate(false)
            editor.chain().focus().insertContent({ type: 'gallery', attrs: { items: [] } }).run()
          }}
          onPick={(t) => {
            setPickingTemplate(false)
            editor.chain().focus().insertContent({ type: 'templateUse', attrs: { templateId: t.id, values: {}, fresh: true } }).run()
          }}
          onClose={() => setPickingTemplate(false)}
        />
      )}
      <EditorContent editor={editor} />
      {hover && (
        <EntryHoverCard
          entryId={hover.id}
          anchor={hover.rect}
          onOpen={() => (setHover(null), onOpenMention(hover.id))}
          onEnter={() => clearTimeout(hoverTimer.current)}
          onLeave={() => {
            clearTimeout(hoverTimer.current)
            hoverTimer.current = window.setTimeout(() => setHover(null), 250)
          }}
        />
      )}
      {linking && (
        <EntryLinkPicker
          text={editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')}
          items={candidates()}
          onPick={(id) => editor.chain().focus().setEntryLink(id).run()}
          onClose={() => setLinking(false)}
        />
      )}
    </div>
  )
}

function EntryLinkPicker({ text, items, onPick, onClose }: { text: string; items: Item[]; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const f = q.toLowerCase()
  const shown = items.filter((i) => i.entry.name.toLowerCase().includes(f)).slice(0, 50)
  const pick = (i: Item | undefined) => {
    if (!i) return
    onPick(i.entry.id)
    onClose()
  }
  return (
    <Modal title={<>Link “{text.length > 40 ? text.slice(0, 40) + '…' : text}” to…</>} onClose={onClose} width="max-w-md">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
        <input
          autoFocus
          className="input !pl-8"
          placeholder="Search entries"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, shown.length - 1)))
            if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)))
            if (e.key === 'Enter') pick(shown[sel])
          }}
        />
      </div>
      <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-line p-1">
        {shown.map((it, i) => (
          <button
            key={it.entry.id}
            onMouseEnter={() => setSel(i)}
            onClick={() => pick(it)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${i === sel ? 'bg-hover' : ''}`}
          >
            <EntryAvatar entry={it.entry} icon={it.icon} size="size-5" iconSize="size-3" rounded="rounded" />
            <span className="truncate">{it.entry.name}</span>
            <span className="ml-auto text-xs text-faint">{it.kind}</span>
          </button>
        ))}
        {!shown.length && <div className="px-2 py-1.5 text-sm text-faint">No entries found</div>}
      </div>
    </Modal>
  )
}
