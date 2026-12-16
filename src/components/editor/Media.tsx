import { mergeAttributes, Node } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { ChevronLeft, ChevronRight, ImagePlus, Music, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { db } from '../../data'
import { readImage, useDialogFocus } from '../ui'
import { resolveAsset } from './assets'

/** A stored picture or sound: "asset:<id>" (kept separately, synced) or a plain URL / data URL. */
export function useMedia(src: string) {
  const [url, setUrl] = useState(src.startsWith('asset:') ? '' : src)
  useEffect(() => {
    let live = true
    if (src.startsWith('asset:')) resolveAsset(src.slice(6)).then((d) => live && setUrl(d ?? ''))
    else setUrl(src)
    return () => {
      live = false
    }
  }, [src])
  return url
}

/** Stores a file's data in the universe and returns "asset:<id>" (or the data itself without a universe). */
export async function storeMedia(universeId: string | undefined, data: string) {
  return universeId ? `asset:${await db().addAsset(universeId, data)}` : data
}

// ---------------- pictures (resizable) ----------------

/** Whether the editor can be edited right now (node views don't re-render when that changes). */
function useEditable(editor: NodeViewProps['editor']) {
  const [editable, setEditable] = useState(editor.isEditable)
  useEffect(() => {
    const check = () => setEditable(editor.isEditable)
    editor.on('update', check)
    editor.on('transaction', check)
    editor.on('focus', check)
    return () => {
      editor.off('update', check)
      editor.off('transaction', check)
      editor.off('focus', check)
    }
  }, [editor])
  return editable
}

/**
 * Pictures in the text. While editing, drag the corner handle to resize (the width is saved with
 * the description); double-click the handle to go back to full size.
 */
export const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => (el.getAttribute('width') ? Number(el.getAttribute('width')) : null),
        renderHTML: (a) => (a.width ? { width: a.width } : {}),
      },
      /** left / center / right, like text (set with the toolbar's align buttons while it's selected). */
      align: {
        default: 'center',
        parseHTML: (el) => el.getAttribute('data-align') || 'center',
        renderHTML: (a) => (a.align && a.align !== 'center' ? { 'data-align': a.align } : {}),
      },
      /** Shown under the picture. */
      caption: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-caption') || '',
        renderHTML: (a) => (a.caption ? { 'data-caption': a.caption } : {}),
      },
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView)
  },
}).configure({ allowBase64: true })

function ImageView({ node, updateAttributes, editor, selected }: NodeViewProps) {
  const src = useMedia(String(node.attrs.src ?? ''))
  const [drag, setDrag] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const width = drag ?? (node.attrs.width as number | null)
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const img = box.current?.querySelector('img')
    const max = box.current?.parentElement?.clientWidth ?? 800
    const start = img?.getBoundingClientRect().width ?? 300
    const x0 = e.clientX
    let w = start
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.min(max, Math.max(60, start + ev.clientX - x0)))
      setDrag(w)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrag(null)
      updateAttributes({ width: w >= max - 2 ? null : w })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const editable = useEditable(editor)
  const align = (node.attrs.align as string) || 'center'
  const caption = String(node.attrs.caption ?? '')
  const [draft, setDraft] = useState(caption)
  useEffect(() => setDraft(caption), [caption])
  const commitCaption = () => draft.trim() !== caption && updateAttributes({ caption: draft.trim() })
  const showCaption = editable ? selected || !!caption || draft !== caption : !!caption
  return (
    <NodeViewWrapper as="figure" className={`media-image my-3 ${ALIGN_CLASS[align] ?? 'text-center'}`} data-drag-handle>
      <div ref={box} className={`relative inline-block max-w-full align-top ${selected && editable ? 'outline-2 outline-offset-2 outline-accent' : ''} rounded-lg`}>
        <div className="relative">
          {src ? (
            <img src={src} alt={String(node.attrs.alt || caption || '')} style={{ width: width ? `${width}px` : undefined }} className="block max-w-full rounded-lg" draggable={false} />
          ) : (
            <div className="h-32 w-64 rounded-lg bg-sunken" />
          )}
          {editable && (
            <span
              title="Drag to resize · double-click for full size"
              onPointerDown={startResize}
              onDoubleClick={() => updateAttributes({ width: null })}
              className="absolute right-1 bottom-1 size-4 cursor-nwse-resize rounded-sm border-2 border-white bg-accent shadow"
            />
          )}
          {drag != null && <span className="absolute top-1 right-1 rounded bg-black/60 px-1.5 text-xs text-white">{drag}px</span>}
        </div>
        {showCaption && (
          // The caption takes the picture's width (min-w-full) without widening it (w-0).
          <figcaption className={`w-0 min-w-full pt-1.5 text-sm text-muted ${ALIGN_CLASS[align] ?? 'text-center'}`}>
            {editable ? (
              <textarea
                ref={(el) => {
                  // Grows with the text, so a long caption wraps under a narrow picture.
                  if (el) (el.style.height = 'auto'), (el.style.height = `${el.scrollHeight}px`)
                }}
                rows={1}
                className={`block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-faint focus:underline ${ALIGN_CLASS[align] ?? 'text-center'}`}
                value={draft}
                placeholder="Add a caption"
                aria-label="Picture caption"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitCaption}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())
                  if (e.key === 'Escape') (setDraft(caption), (e.target as HTMLTextAreaElement).blur())
                }}
              />
            ) : (
              caption
            )}
          </figcaption>
        )}
      </div>
    </NodeViewWrapper>
  )
}

const ALIGN_CLASS: Record<string, string> = { left: 'text-left', center: 'text-center', right: 'text-right' }

// ---------------- audio ----------------

/** A sound in the text: a player with a name. */
export const Audio = Node.create({
  name: 'audio',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: '' }, name: { default: '' } }
  },
  parseHTML: () => [{ tag: 'div[data-audio]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-audio': '' })],
  addNodeView() {
    return ReactNodeViewRenderer(AudioView)
  },
})

function AudioView({ node, updateAttributes, editor, deleteNode }: NodeViewProps) {
  const src = useMedia(String(node.attrs.src ?? ''))
  return (
    <NodeViewWrapper className="my-3" data-drag-handle>
      <div className="group flex items-center gap-3 rounded-lg border border-line bg-sunken/50 px-3 py-2">
        <Music className="size-4 shrink-0 text-faint" />
        <input
          className="w-40 min-w-0 shrink bg-transparent text-sm font-medium outline-none focus:underline"
          defaultValue={String(node.attrs.name ?? '')}
          readOnly={!editor.isEditable}
          placeholder="Name"
          onBlur={(e) => e.target.value !== node.attrs.name && updateAttributes({ name: e.target.value.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {src ? <audio controls preload="metadata" src={src} className="h-8 min-w-0 flex-1" /> : <span className="flex-1 text-xs text-faint">Loading…</span>}
        {editor.isEditable && (
          <button type="button" className="text-faint opacity-0 group-hover:opacity-100 hover:text-danger" title="Remove" onClick={() => deleteNode()}>
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
    </NodeViewWrapper>
  )
}

const AUDIO_MAX_MB = 10
/** Reads sound files and returns their nodes (stored as assets). Too-large files are reported. */
export async function audioNodes(universeId: string | undefined, files: File[]) {
  const nodes: { type: 'audio'; attrs: { src: string; name: string } }[] = []
  const tooBig: string[] = []
  for (const f of files.filter((f) => f.type.startsWith('audio/'))) {
    if (f.size > AUDIO_MAX_MB * 1024 * 1024) {
      tooBig.push(f.name)
      continue
    }
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader()
      r.onload = () => res(r.result as string)
      r.onerror = () => rej(r.error)
      r.readAsDataURL(f)
    })
    nodes.push({ type: 'audio', attrs: { src: await storeMedia(universeId, data), name: f.name.replace(/\.[^.]+$/, '') } })
  }
  if (tooBig.length) alert(`Not added (over ${AUDIO_MAX_MB} MB): ${tooBig.join(', ')}`)
  return nodes
}

// ---------------- gallery ----------------

export interface GalleryItem {
  src: string
  caption: string
}

/**
 * A gallery block (the built-in "Gallery" template): a grid of pictures in the text. Add pictures
 * with the button or by dropping them on it; click one to view it large, caption it or remove it.
 */
export const GalleryBlock = Node.create({
  name: 'gallery',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      items: {
        default: [] as GalleryItem[],
        parseHTML: (el) => JSON.parse(el.getAttribute('data-items') || '[]'),
        renderHTML: (a) => ({ 'data-items': JSON.stringify(a.items ?? []) }),
      },
    }
  },
  parseHTML: () => [{ tag: 'div[data-gallery]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-gallery': '' })],
  addNodeView() {
    return ReactNodeViewRenderer(GalleryView)
  },
})

/** Which universe new pictures are stored in (set by the editor). */
export const mediaUniverse = { id: undefined as string | undefined }

function GalleryView({ node, updateAttributes, editor, deleteNode, selected }: NodeViewProps) {
  const items = (node.attrs.items as GalleryItem[]) ?? []
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(0)
  const [over, setOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const editable = editor.isEditable
  const add = async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith('image/'))
    if (!pics.length || !editable) return
    setAdding(pics.length)
    const added: GalleryItem[] = []
    for (const f of pics) added.push({ src: await storeMedia(mediaUniverse.id, await readImage(f, 1600)), caption: '' })
    updateAttributes({ items: [...((node.attrs.items as GalleryItem[]) ?? []), ...added] })
    setAdding(0)
  }
  return (
    <NodeViewWrapper
      className={`my-3 rounded-lg border p-2 ${over ? 'border-accent ring-2 ring-accent/30' : selected ? 'border-accent' : 'border-line'}`}
      data-drag-handle
      onDragOver={(e: React.DragEvent) => editable && e.dataTransfer.types.includes('Files') && (e.preventDefault(), e.stopPropagation(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e: React.DragEvent) => {
        if (!editable || !e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        add([...e.dataTransfer.files])
      }}
    >
      {items.length || adding ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {items.map((g, i) => (
            <GalleryThumb key={i} item={g} onClick={() => setOpen(i)} />
          ))}
          {Array.from({ length: adding }, (_, i) => (
            <div key={`a${i}`} className="aspect-square animate-pulse rounded-md bg-sunken" />
          ))}
        </div>
      ) : (
        <p className="py-4 text-center text-sm text-faint">{editable ? 'An empty gallery. Add pictures, or drop them here.' : 'An empty gallery.'}</p>
      )}
      {editable && (
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className="btn-ghost !py-1 text-xs" onClick={() => fileRef.current?.click()}>
            <ImagePlus className="size-3.5" /> Add pictures
          </button>
          <button type="button" className="btn-ghost ml-auto !py-1 text-xs hover:text-danger" onClick={() => deleteNode()}>
            <Trash2 className="size-3.5" /> Remove gallery
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) add([...e.target.files])
              e.target.value = ''
            }}
          />
        </div>
      )}
      {open != null && items[open] && (
        <GalleryViewer
          items={items}
          index={open}
          editable={editable}
          onIndex={setOpen}
          onCaption={(caption) => updateAttributes({ items: items.map((g, i) => (i === open ? { ...g, caption } : g)) })}
          onRemove={() => {
            updateAttributes({ items: items.filter((_, i) => i !== open) })
            setOpen(null)
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </NodeViewWrapper>
  )
}

function GalleryThumb({ item, onClick }: { item: GalleryItem; onClick: () => void }) {
  const src = useMedia(item.src)
  return (
    <button type="button" onClick={onClick} className="group relative aspect-square overflow-hidden rounded-md bg-sunken" title={item.caption || 'View'}>
      {src && <img src={src} alt={item.caption} className="size-full object-cover transition group-hover:scale-105" draggable={false} />}
      {item.caption && <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1.5 py-0.5 text-left text-[11px] text-white">{item.caption}</span>}
    </button>
  )
}

function GalleryViewer({
  items,
  index,
  editable,
  onIndex,
  onCaption,
  onRemove,
  onClose,
}: {
  items: GalleryItem[]
  index: number
  editable: boolean
  onIndex: (i: number) => void
  onCaption: (c: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  const g = items[index]
  const src = useMedia(g.src)
  const [caption, setCaption] = useState(g.caption)
  useEffect(() => setCaption(g.caption), [g.caption, index])
  const go = (d: number) => onIndex((index + d + items.length) % items.length)
  const box = useRef<HTMLDivElement>(null)
  useDialogFocus(box)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      className="fixed inset-0 z-[80] flex flex-col bg-black/90 text-white outline-none"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Picture viewer"
    >
      <div className="flex items-center gap-2 px-4 py-3">
        <span className="text-sm text-white/70">{index + 1} / {items.length}</span>
        <input
          className="mx-4 flex-1 rounded-md bg-white/10 px-3 py-1.5 text-sm text-white outline-none placeholder:text-white/40 focus:bg-white/15"
          placeholder={editable ? 'Add a caption' : ''}
          readOnly={!editable}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => caption !== g.caption && onCaption(caption.trim())}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {editable && (
          <button className="rounded-md p-1.5 hover:bg-white/10 hover:text-red-300" onClick={onRemove} title="Remove from gallery">
            <Trash2 className="size-4" />
          </button>
        )}
        <button className="rounded-md p-1.5 hover:bg-white/10" onClick={onClose} aria-label="Close">
          <X className="size-5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {src && <img src={src} alt={g.caption} className="max-h-full max-w-full rounded-lg object-contain" />}
        {items.length > 1 && (
          <>
            <button className="absolute left-3 rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => go(-1)} aria-label="Previous">
              <ChevronLeft className="size-6" />
            </button>
            <button className="absolute right-3 rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => go(1)} aria-label="Next">
              <ChevronRight className="size-6" />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
