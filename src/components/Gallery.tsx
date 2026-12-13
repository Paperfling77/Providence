import { ChevronLeft, ChevronRight, ImagePlus, Images, Star, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Entry, EntryPatch, GalleryImage } from '../data'
import { readImage, useDialogFocus } from './ui'

/**
 * An entry's picture gallery: add several images at once (button or drag and drop), click one to
 * view it large with a caption, step through with the arrow keys, or make it the entry's main image.
 */
export default function Gallery({ entry, save }: { entry: Entry; save: (p: EntryPatch) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [adding, setAdding] = useState(0)
  const images = entry.gallery

  const add = async (files: FileList | File[]) => {
    if (!document.querySelector("[data-mode='edit']")) return // view mode
    const list = [...files].filter((f) => f.type.startsWith('image/'))
    if (!list.length) return
    setAdding(list.length)
    const added: GalleryImage[] = []
    for (const f of list) added.push({ id: crypto.randomUUID(), src: await readImage(f, 1600), caption: '' })
    save({ gallery: [...images, ...added] })
    setAdding(0)
  }
  const update = (id: string, patch: Partial<GalleryImage>) => save({ gallery: images.map((g) => (g.id === id ? { ...g, ...patch } : g)) })
  const remove = (id: string) => {
    save({ gallery: images.filter((g) => g.id !== id) })
    setOpen(null)
  }

  return (
    <section
      className={`card mt-6 p-4 ${dragging ? 'ring-2 ring-accent' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) (e.preventDefault(), setDragging(true))
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        add(e.dataTransfer.files)
      }}
    >
      <div className="mb-3 flex items-center gap-2">
        <Images className="size-4 text-accent" />
        <h3 className="text-sm font-semibold">Gallery</h3>
        {images.length > 0 && <span className="text-xs text-faint">{images.length}</span>}
        <button className="edit-only btn-ghost ml-auto !py-1 text-xs" onClick={() => fileRef.current?.click()}>
          <ImagePlus className="size-3.5" /> Add images
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {images.length || adding ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {images.map((g, i) => (
            <button key={g.id} onClick={() => setOpen(i)} className="group relative aspect-square overflow-hidden rounded-lg bg-sunken" title={g.caption || 'View'}>
              <img src={g.src} alt={g.caption} className="size-full object-cover transition group-hover:scale-105" />
              {g.caption && <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1.5 py-0.5 text-left text-[11px] text-white">{g.caption}</span>}
            </button>
          ))}
          {Array.from({ length: adding }, (_, i) => (
            <div key={`a${i}`} className="aspect-square animate-pulse rounded-lg bg-sunken" />
          ))}
        </div>
      ) : (
        <button
          onClick={() => fileRef.current?.click()}
          className="edit-only w-full rounded-lg border border-dashed border-line-strong px-3 py-6 text-center text-sm text-faint hover:text-ink"
        >
          Drop images here, or click to add reference art, maps, sketches…
        </button>
      )}

      {open != null && images[open] && (
        <Lightbox
          images={images}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onCaption={(id, caption) => update(id, { caption })}
          onRemove={remove}
          onMakeMain={(src) => save({ image: src })}
          isMain={(src) => entry.image === src}
        />
      )}
    </section>
  )
}

function Lightbox({
  images,
  index,
  onIndex,
  onClose,
  onCaption,
  onRemove,
  onMakeMain,
  isMain,
}: {
  images: GalleryImage[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  onCaption: (id: string, caption: string) => void
  onRemove: (id: string) => void
  onMakeMain: (src: string) => void
  isMain: (src: string) => boolean
}) {
  const g = images[index]
  const [caption, setCaption] = useState(g.caption)
  useEffect(() => setCaption(g.caption), [g.id, g.caption])
  const go = (d: number) => onIndex((index + d + images.length) % images.length)
  const box = useRef<HTMLDivElement>(null)
  useDialogFocus(box)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div ref={box} tabIndex={-1} className="fixed inset-0 z-50 flex flex-col bg-black/85 outline-none" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label="Picture viewer">
      <div className="flex items-center gap-2 px-4 py-3 text-white" onMouseDown={(e) => e.stopPropagation()}>
        <span className="text-sm text-white/70">
          {index + 1} / {images.length}
        </span>
        <input
          className="mx-4 flex-1 rounded-md bg-white/10 px-3 py-1.5 text-sm text-white outline-none placeholder:text-white/40 focus:bg-white/15"
          placeholder="Add a caption"
          readOnly={!document.querySelector("[data-mode='edit']")}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => caption !== g.caption && onCaption(g.id, caption.trim())}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <button className="edit-only flex items-center gap-1.5 rounded-md px-2 py-1 text-sm hover:bg-white/10" onClick={() => onMakeMain(g.src)} title="Use as the entry's main image">
          <Star className={`size-4 ${isMain(g.src) ? 'fill-yellow-300 text-yellow-300' : ''}`} /> {isMain(g.src) ? 'Main image' : 'Make main image'}
        </button>
        <button className="edit-only rounded-md p-1.5 hover:bg-white/10 hover:text-red-300" onClick={() => onRemove(g.id)} title="Remove from gallery">
          <Trash2 className="size-4" />
        </button>
        <button className="rounded-md p-1.5 hover:bg-white/10" onClick={onClose} aria-label="Close">
          <X className="size-5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-8">
        <img src={g.src} alt={g.caption} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" onMouseDown={(e) => e.stopPropagation()} />
        {images.length > 1 && (
          <>
            <button className="absolute left-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" onMouseDown={(e) => (e.stopPropagation(), go(-1))} aria-label="Previous">
              <ChevronLeft className="size-6" />
            </button>
            <button className="absolute right-3 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" onMouseDown={(e) => (e.stopPropagation(), go(1))} aria-label="Next">
              <ChevronRight className="size-6" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
