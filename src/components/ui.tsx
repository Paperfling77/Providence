import { X } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { UniverseContext } from '../universeContext'
import type { EntrySummary } from '../data'
import { iconFor } from '../icons'

export function Icon({ name, className = 'size-4' }: { name: string; className?: string }) {
  const C = iconFor(name)
  return <C className={className} />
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
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh]" onMouseDown={onClose}>
      <div className={`card w-full ${width} p-5`} onMouseDown={(e) => e.stopPropagation()} role="dialog">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost -mr-2" onClick={onClose} aria-label="Close">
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

/** Text input that only commits on blur/Enter, so typing isn't saved on every keystroke. */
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
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  useEffect(() => setDraft(value), [value])
  useEffect(() => {
    if (multiline && ref.current) {
      ref.current.style.height = 'auto'
      ref.current.style.height = ref.current.scrollHeight + 'px'
    }
  }, [draft, multiline])
  const commit = () => draft !== value && onCommit(draft)
  const props = {
    ref,
    id,
    value: draft,
    placeholder,
    className: `w-full resize-none bg-transparent outline-none placeholder:text-faint ${className ?? ''}`,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: commit,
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
