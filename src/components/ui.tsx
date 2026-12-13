import { X } from 'lucide-react'
import { useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { UniverseContext } from '../universeContext'
import type { EntrySummary } from '../data'
import { iconFor } from '../icons'

export function Icon({ name, className = 'size-4' }: { name: string; className?: string }) {
  const C = iconFor(name)
  return <C className={className} />
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable=true]'

/**
 * Keyboard behaviour for a dialog: moves focus into it when it opens (unless something inside is
 * already focused), keeps Tab inside it, and puts focus back where it was when it closes.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>) {
  // Read while rendering, before an autofocused field inside the dialog takes focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    const box = ref.current
    if (!box) return
    const items = () => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
    const t = window.setTimeout(() => {
      if (box.contains(document.activeElement)) return
      const first = items().find((el) => !el.hasAttribute('data-keep')) ?? items()[0]
      ;(first ?? box).focus()
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const list = items()
      if (!list.length) return
      const first = list[0]
      const last = list[list.length - 1]
      if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) (e.preventDefault(), last.focus())
      else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) (e.preventDefault(), first.focus())
    }
    box.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(t)
      box.removeEventListener('keydown', onKey)
      if (before && document.contains(before)) before.focus()
    }
  }, [ref, before])
}

export function Modal({
  title,
  onClose,
  children,
  width = 'max-w-lg',
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  width?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogFocus(box)
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[12vh]" onMouseDown={onClose}>
      <div
        ref={box}
        tabIndex={-1}
        className={`card w-full ${width} p-5 outline-none`}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost -mr-2" onClick={onClose} aria-label="Close" data-keep disabled={false}>
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Confirm({
  title,
  message,
  confirmLabel = 'Delete',
  onConfirm,
  onClose,
}: {
  title: string
  message: ReactNode
  confirmLabel?: string
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Modal title={title} onClose={onClose} width="max-w-md">
      <div className="text-sm text-muted">{message}</div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-danger"
          autoFocus
          onClick={() => {
            onConfirm()
            onClose()
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}

/** Entry thumbnail: the entry's image, or its category icon on a tinted square. */
/** Entry thumbnail: its image, or its template's icon tinted in the template's colour. */
export function EntryAvatar({
  entry,
  icon,
  size = 'size-8',
  iconSize = 'size-4',
  rounded = 'rounded-lg',
}: {
  entry: Pick<EntrySummary, 'image' | 'name'> & { templateId?: string | null }
  icon?: string
  size?: string
  iconSize?: string
  rounded?: string
}) {
  const ctx = useContext(UniverseContext)
  const color = entry.templateId ? (ctx?.traitById.get(entry.templateId)?.color ?? '') : ''
  if (entry.image) return <img src={entry.image} alt="" className={`${size} ${rounded} shrink-0 object-cover`} />
  return (
    <div className={`${size} ${rounded} flex shrink-0 items-center justify-center bg-accent-soft text-accent-ink`} style={color ? { background: `color-mix(in srgb, ${color} 16%, transparent)`, color } : undefined}>
      <Icon name={icon ?? 'sparkles'} className={iconSize} />
    </div>
  )
}

/** Text input that saves as you type (shortly after a pause) and shows other people's changes live. */
export function InlineInput({
  value,
  onCommit,
  className,
  placeholder,
  multiline,
  id,
}: {
  id?: string
  value: string
  onCommit: (v: string) => void
  className?: string
  placeholder?: string
  multiline?: boolean
}) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  const { draft, setDraft, flush } = useLiveDraft(value, onCommit, ref)
  useEffect(() => {
    if (multiline && ref.current) {
      ref.current.style.height = 'auto'
      ref.current.style.height = ref.current.scrollHeight + 'px'
    }
  }, [draft, multiline])
  const props = {
    ref,
    id,
    value: draft,
    placeholder,
    className: `w-full resize-none bg-transparent outline-none placeholder:text-faint ${className ?? ''}`,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: flush,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !(multiline && e.shiftKey)) {
        e.preventDefault()
        ;(e.target as HTMLElement).blur()
      }
      if (e.key === 'Escape') {
        setDraft(value)
        setTimeout(() => (e.target as HTMLElement).blur())
      }
    },
  }
  return multiline ? <textarea rows={1} {...props} /> : <input {...props} />
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line-strong px-6 py-14 text-center">
      <div className="mb-3 text-faint">{icon}</div>
      <div className="font-medium">{title}</div>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  )
}

/** Resizes a picked image so the database stays small. */
export function readImage(file: File, max = 1024): Promise<string> {
  // GIFs are kept as they are: redrawing them would freeze the animation.
  if (file.type === 'image/gif' && file.size <= 8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.onerror = () => reject(r.error)
      r.readAsDataURL(file)
    })
  }
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * scale)
      c.height = Math.round(img.height * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(img.src)
      resolve(c.toDataURL('image/webp', 0.85))
    }
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString()
}

/** A universe's picture: its uploaded image, or its icon on the gradient tile. */
export function UniverseMark({
  universe,
  size = 'size-8',
  iconSize = 'size-4',
  rounded = 'rounded-lg',
}: {
  universe: { icon: string; image?: string | null }
  size?: string
  iconSize?: string
  rounded?: string
}) {
  if (universe.image) return <img src={universe.image} alt="" className={`${size} ${rounded} shrink-0 object-cover`} />
  return (
    <div className={`logo-gradient ${size} ${rounded} flex shrink-0 items-center justify-center text-white`}>
      <Icon name={universe.icon} className={iconSize} />
    </div>
  )
}

/** Animated images (GIFs) can't be cropped without losing their animation. */
export const isGif = (src: string | null | undefined) => !!src && src.startsWith('data:image/gif')

/**
 * Draft state for a text box that saves while you type: changes are committed shortly after you
 * pause (and on blur), so collaborators see them almost live. Updates from elsewhere replace the
 * draft unless you're typing in this box, so nobody's typing gets overwritten mid-word.
 */
export function useLiveDraft(value: string, onCommit: (v: string) => void, ref: React.RefObject<HTMLElement | null>, delay = 350) {
  const [draft, setDraftState] = useState(value)
  const sent = useRef(value)
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(draft)
  latest.current = draft
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  const flush = () => {
    clearTimeout(timer.current)
    if (latest.current !== sent.current) {
      sent.current = latest.current
      commitRef.current(latest.current)
    }
  }
  const setDraft = (v: string) => {
    setDraftState(v)
    latest.current = v
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, delay)
  }
  useEffect(() => {
    const typingHere = ref.current && document.activeElement === ref.current
    // Our own save coming back tidied (e.g. trimmed "Steel " → "Steel") while still typing: keep
    // what's in the box, or the space you just typed would vanish.
    if (typingHere && value !== sent.current && value === sent.current.trim()) return
    if (!typingHere || latest.current === sent.current) {
      setDraftState(value)
      latest.current = value
    }
    sent.current = value
  }, [value, ref])
  // Save anything pending when the box goes away.
  useEffect(() => () => flush(), []) // eslint-disable-line react-hooks/exhaustive-deps
  return { draft, setDraft, flush }
}
