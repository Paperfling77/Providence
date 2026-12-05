import { AudioLines, Music, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import type { AudioClip, Entry, EntryPatch } from '../data'
import { useUniverse } from '../universeContext'

/** Largest clip accepted (they are stored in the universe and synced to everyone). */
const MAX_MB = 10

function readFile(f: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(f)
  })
}

/**
 * Sound clips on an entry (voice lines, themes, ambience): add with the button or by dropping
 * files, play them inline, rename or remove them. The section stays hidden in view mode when empty.
 */
export default function AudioClips({ entry, save }: { entry: Entry; save: (p: EntryPatch) => void }) {
  const { editing } = useUniverse()
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const clips = entry.audio ?? []

  const add = async (files: FileList | File[]) => {
    if (!editing) return
    const list = [...files].filter((f) => f.type.startsWith('audio/'))
    if (!list.length) return
    const tooBig = list.filter((f) => f.size > MAX_MB * 1024 * 1024)
    setError(tooBig.length ? `${tooBig.map((f) => f.name).join(', ')}: larger than ${MAX_MB} MB, so not added.` : null)
    const added: AudioClip[] = []
    for (const f of list) if (f.size <= MAX_MB * 1024 * 1024) added.push({ id: crypto.randomUUID(), src: await readFile(f), name: f.name.replace(/\.[^.]+$/, '') })
    if (added.length) save({ audio: [...clips, ...added] })
  }
  const update = (id: string, patch: Partial<AudioClip>) => save({ audio: clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) })

  if (!editing && !clips.length) return null
  return (
    <section
      className={`card mt-6 p-4 ${dragging ? 'ring-2 ring-accent' : ''}`}
      onDragOver={(e) => {
        if (editing && e.dataTransfer.types.includes('Files')) (e.preventDefault(), setDragging(true))
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        add(e.dataTransfer.files)
      }}
    >
      <div className="mb-3 flex items-center gap-2">
        <AudioLines className="size-4 text-accent" />
        <h3 className="text-sm font-semibold">Audio</h3>
        {clips.length > 0 && <span className="text-xs text-faint">{clips.length}</span>}
        <button className="edit-only btn-ghost ml-auto !py-1 text-xs" onClick={() => fileRef.current?.click()}>
          <Plus className="size-3.5" /> Add audio
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {error && <p className="mb-2 text-xs text-danger">{error}</p>}
      {clips.length ? (
        <div className="space-y-2">
          {clips.map((c) => (
            <div key={c.id} className="group flex items-center gap-3 rounded-lg bg-sunken px-3 py-2">
              <Music className="size-4 shrink-0 text-faint" />
              <input
                className="w-40 min-w-0 shrink bg-transparent text-sm font-medium outline-none focus:underline"
                defaultValue={c.name}
                readOnly={!editing}
                onBlur={(e) => e.target.value.trim() !== c.name && update(c.id, { name: e.target.value.trim() || c.name })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
              <audio controls preload="metadata" src={c.src} className="h-8 min-w-0 flex-1" />
              <button
                className="edit-only text-faint opacity-0 group-hover:opacity-100 hover:text-danger"
                title="Remove clip"
                onClick={() => save({ audio: clips.filter((x) => x.id !== c.id) })}
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <button
          onClick={() => fileRef.current?.click()}
          className="w-full rounded-lg border border-dashed border-line-strong px-3 py-5 text-center text-sm text-faint hover:text-ink"
        >
          Drop sound files here, or click to add voice lines, themes, ambience… (up to {MAX_MB} MB each)
        </button>
      )}
    </section>
  )
}
