import { Camera, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { db, useQuery, type Entry, type EntryVersion } from '../data'
import { useUniverse } from '../universeContext'
import { Confirm, EntryAvatar, Modal } from './ui'

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const REASON: Record<EntryVersion['reason'], string> = { auto: 'Auto', backup: 'Backup', manual: 'Snapshot', 'before-restore': 'Before a restore' }

/** Plain text of a description (for previews). */
function text(doc: unknown): string {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return
    const o = n as { text?: string; type?: string; attrs?: { label?: string }; content?: unknown[] }
    if (o.text) out.push(o.text)
    if (o.type === 'mention') out.push('@' + (o.attrs?.label ?? ''))
    if (o.type === 'paragraph' || o.type === 'heading') out.push('\n')
    o.content?.forEach(walk)
  }
  walk(doc)
  return out.join('').trim()
}

/** Earlier versions of one entry (from the universe's snapshots), with a preview and Restore. */
export default function EntryHistory({ entry, onClose, onRestored }: { entry: Entry; onClose: () => void; onRestored: () => void }) {
  const { entryIcon, traitById, fieldById, categoryById } = useUniverse()
  const { data: versions, loading } = useQuery((s) => s.listEntryVersions(entry.id), [entry.id])
  const [selId, setSelId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const sel = versions?.find((v) => v.snapshotId === selId) ?? versions?.[0]

  /** What differs between that version and now, in plain words. */
  const changes = (old: Entry) => {
    const c: string[] = []
    if (old.name !== entry.name) c.push(`name was “${old.name}”`)
    if (old.summary !== entry.summary) c.push('summary')
    if (JSON.stringify(old.body) !== JSON.stringify(entry.body)) c.push('description')
    if (JSON.stringify(old.fields) !== JSON.stringify(entry.fields)) c.push('fields')
    if (JSON.stringify(old.tags) !== JSON.stringify(entry.tags)) c.push('tags')
    if (old.image !== entry.image) c.push('image')
    if (JSON.stringify(old.gallery) !== JSON.stringify(entry.gallery)) c.push('gallery')
    if (old.templateId !== entry.templateId) c.push('entry type')
    if ([...old.categoryIds].sort().join() !== [...entry.categoryIds].sort().join()) c.push('folders')
    return c
  }

  return (
    <Modal title={`History of ${entry.name}`} onClose={onClose} width="max-w-3xl">
      {loading && !versions ? (
        <p className="py-6 text-center text-sm text-faint">Looking through snapshots…</p>
      ) : !versions?.length ? (
        <div className="py-6 text-center text-sm text-muted">
          <p>No earlier versions of this entry yet.</p>
          <p className="mt-1 text-xs text-faint">
            Snapshots of the universe are taken automatically while you edit (at most every 30 minutes) and whenever you back up.
          </p>
          <button
            className="btn-secondary mt-3"
            onClick={async () => {
              await db().createSnapshot(entry.universeId, 'manual', `Snapshot from ${entry.name}`)
            }}
          >
            <Camera className="size-4" /> Take a snapshot now
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-[220px_1fr] gap-4">
          <div className="max-h-[60vh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {versions.map((v) => (
              <button
                key={v.snapshotId}
                onClick={() => setSelId(v.snapshotId)}
                className={`block w-full px-3 py-2 text-left ${sel?.snapshotId === v.snapshotId ? 'bg-accent-soft' : 'hover:bg-hover'}`}
              >
                <div className="text-sm font-medium">{when(v.createdAt)}</div>
                <div className="truncate text-xs text-faint">
                  {REASON[v.reason]} · {changes(v.entry).join(', ') || 'same'}
                </div>
              </button>
            ))}
          </div>

          {sel && (
            <div className="min-w-0">
              <div className="flex items-start gap-3">
                <EntryAvatar entry={sel.entry} icon={entryIcon(sel.entry)} size="size-14" iconSize="size-6" rounded="rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-semibold">{sel.entry.name}</div>
                  {sel.entry.summary && <div className="text-sm text-muted">{sel.entry.summary}</div>}
                  <div className="mt-0.5 text-xs text-faint">
                    {sel.entry.templateId ? (traitById.get(sel.entry.templateId)?.name ?? 'Entry type') : 'No entry type'}
                    {sel.entry.categoryIds.length > 0 && ` · in ${sel.entry.categoryIds.map((c) => categoryById.get(c)?.name ?? 'a deleted folder').join(', ')}`}
                    {sel.entry.gallery.length > 0 && ` · ${sel.entry.gallery.length} gallery images`}
                  </div>
                </div>
              </div>
              <p className="mt-2 text-xs text-accent-ink">Different from now: {changes(sel.entry).join(', ')}</p>

              {Object.keys(sel.entry.fields).length > 0 && (
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-lg bg-sunken p-3 text-xs">
                  {Object.entries(sel.entry.fields)
                    .filter(([id]) => fieldById.has(id))
                    .slice(0, 10)
                    .map(([id, v]) => (
                      <div key={id} className="contents">
                        <dt className="text-faint">{fieldById.get(id)!.name}</dt>
                        <dd className="truncate">{typeof v === 'object' ? JSON.stringify(v).length > 60 ? '(list)' : JSON.stringify(v) : String(v)}</dd>
                      </div>
                    ))}
                </dl>
              )}

              <div className="mt-3 max-h-56 overflow-y-auto rounded-lg border border-line p-3 text-sm whitespace-pre-wrap text-muted">
                {text(sel.entry.body) || <span className="text-faint">No description.</span>}
              </div>

              <div className="mt-4 flex justify-end">
                <button className="btn-primary" disabled={busy} onClick={() => setConfirm(true)}>
                  <RotateCcw className="size-4" /> Restore this version
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {confirm && sel && (
        <Confirm
          title={`Restore ${entry.name}?`}
          confirmLabel="Restore"
          message={
            <>
              {entry.name} goes back to how it was on <b className="text-ink">{when(sel.createdAt)}</b>. Only this entry changes. A snapshot is taken first,
              so you can undo this.
            </>
          }
          onConfirm={async () => {
            setBusy(true)
            await db().restoreEntryVersion(entry.id, sel.snapshotId)
            setBusy(false)
            onRestored()
            onClose()
          }}
          onClose={() => setConfirm(false)}
        />
      )}
    </Modal>
  )
}
