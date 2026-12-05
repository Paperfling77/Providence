import { ImagePlus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Universe } from '../data'
import { UNIVERSE_ICONS } from '../icons'
import IconPicker from './IconPicker'
import ImageCropper from './ImageCropper'
import { isGif, Modal, readImage, UniverseMark } from './ui'

export default function UniverseForm({
  initial,
  onSave,
  onClose,
}: {
  initial?: Universe
  onSave: (v: { name: string; description: string; icon: string; image: string | null }) => void
  onClose: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [icon, setIcon] = useState(initial?.icon ?? 'globe')
  const [image, setImage] = useState<string | null>(initial?.image ?? null)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [showIcons, setShowIcons] = useState(!initial?.image)
  const fileRef = useRef<HTMLInputElement>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    onSave({ name: name.trim(), description: description.trim(), icon, image })
    onClose()
  }

  return (
    <Modal title={initial ? 'Edit universe' : 'New universe'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-start gap-4">
          {/* Cover image: click to upload (with crop); the icon is used when there's no image. */}
          <div className="group relative shrink-0">
            <button type="button" onClick={() => fileRef.current?.click()} title={image ? 'Change image' : 'Upload an image'} className="block">
              <UniverseMark universe={{ icon, image }} size="size-20" iconSize="size-9" rounded="rounded-2xl" />
              <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
                <ImagePlus className="size-5" />
              </span>
            </button>
            {image && (
              <button
                type="button"
                onClick={() => (setImage(null), setShowIcons(true))}
                title="Remove image (use the icon instead)"
                className="absolute -top-1.5 -right-1.5 hidden rounded-full border border-line bg-surface p-0.5 text-muted group-hover:block hover:text-danger"
              >
                <X className="size-3" />
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                const src = await readImage(f, 2048)
                if (isGif(src)) (setImage(src), setShowIcons(false))
                else setCropSrc(src)
              }}
            />
          </div>
          <div className="flex-1 space-y-3">
            <div>
              <label className="label" htmlFor="u-name">Name</label>
              <input id="u-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ascendancy" />
            </div>
            <div>
              <label className="label" htmlFor="u-desc">Description</label>
              <textarea id="u-desc" className="input min-h-16" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="A one-line pitch for this world" />
            </div>
          </div>
        </div>
        <p className="-mt-1 text-xs text-faint">Click the picture to upload an image for this universe.</p>

        {showIcons ? (
          <div>
            <span className="label">Icon {image ? '' : '(used when there is no image)'}</span>
            <IconPicker value={icon} onChange={setIcon} suggested={UNIVERSE_ICONS} />
          </div>
        ) : (
          <button type="button" className="text-xs text-accent-ink hover:underline" onClick={() => setShowIcons(true)}>
            Choose a fallback icon
          </button>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!name.trim()}>{initial ? 'Save' : 'Create universe'}</button>
        </div>
      </form>
      {cropSrc && (
        <ImageCropper
          src={cropSrc}
          onSave={(img) => {
            setImage(img)
            setShowIcons(false)
          }}
          onClose={() => setCropSrc(null)}
        />
      )}
    </Modal>
  )
}
