import { Camera, Copy, Download, History as HistoryIcon, Minus, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Confirm, Empty } from '../components/ui'
import { db, useQuery, type Snapshot, type UniverseExport } from '../data'
import { exportFileName, saveTextFile } from '../files'
import { AUTO_SNAPSHOT, backUpUniverse } from '../history'
import { useUniverse } from '../universeContext'

const REASON: Record<Snapshot['reason'], { label: string; cls: string }> = {
  auto: { label: 'Auto', cls: 'bg-sunken text-muted' },
  backup: { label: 'Backup', cls: 'bg-accent-soft text-accent-ink' },
  manual: { label: 'Snapshot', cls: 'bg-accent-soft text-accent-ink' },
  'before-restore': { label: 'Before rollback', cls: 'bg-danger-soft text-danger' },
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Snapshots of this universe over time: compare with now, roll back, restore as a copy, download. */
export default function History() {
  const { universe } = useUniverse()
  const nav = useNavigate()
  const { data: snaps } = useQuery((s) => s.listSnapshots(universe.id), [universe.id])
  const [selId, setSelId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'rollback' | 'delete' | null>(null)
  const sel = snaps?.find((s) => s.id === selId) ?? snaps?.[0]

  const takeNow = async () => {
    setBusy('snap')
    const s = await db().createSnapshot(universe.id, 'manual')
    setSelId(s.id)
    setBusy(null)
  }

  return (
    <div className="mx-auto max-w-6xl px-10 py-10">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          <HistoryIcon className="size-5" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">History</h1>
          <p className="text-sm text-muted">
            A snapshot is taken automatically after you've been editing (at most every {AUTO_SNAPSHOT.everyMinutes} minutes, the newest{' '}
            {AUTO_SNAPSHOT.keep} are kept) and every time you back up. Snapshots are stored on this device.
          </p>
        </div>
        <div className="ml-auto flex shrink-0 gap-2">
          <button className="edit-only btn-secondary" disabled={!!busy} onClick={takeNow}>
            <Camera className="size-4" /> Snapshot now
          </button>
          <button className="btn-primary" disabled={!!busy} onClick={() => backUpUniverse(universe)}>
            <Download className="size-4" /> Back up
          </button>
        </div>
      </div>

      {snaps && !snaps.length ? (
        <Empty icon={<HistoryIcon className="size-8" />} title="No snapshots yet">
          One will appear after you've been editing for a while, or take one now.
        </Empty>
      ) : (
        <div className="grid grid-cols-[340px_1fr] gap-6">
          <div className="card max-h-[70vh] divide-y divide-line overflow-y-auto">
            {snaps?.map((s) => (
              <button key={s.id} onClick={() => setSelId(s.id)} className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${sel?.id === s.id ? 'bg-accent-soft' : 'hover:bg-hover'}`}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{when(s.createdAt)}</div>
                  <div className="truncate text-xs text-faint">
                    {s.entryCount} entries · {kb(s.size)}
                    {s.label && ` · ${s.label}`}
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${REASON[s.reason].cls}`}>{REASON[s.reason].label}</span>
              </button>
            ))}
          </div>

          {sel && (
            <div className="space-y-4">
              <div className="card p-5">
                <div className="flex items-start gap-3">
                  <div className="flex-1">
                    <div className="text-lg font-semibold">{when(sel.createdAt)}</div>
                    <div className="text-sm text-muted">
                      {REASON[sel.reason].label} · {sel.entryCount} entries · {kb(sel.size)}
                      {sel.label && ` · ${sel.label}`}
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="edit-only btn-primary" disabled={!!busy} onClick={() => setConfirm('rollback')}>
                    <RotateCcw className="size-4" /> Roll back to this
                  </button>
                  <button
                    className="btn-secondary"
                    disabled={!!busy}
                    onClick={async () => {
                      setBusy('copy')
                      const id = await db().restoreSnapshotAsCopy(sel.id)
                      setBusy(null)
                      nav(`/u/${id}`)
                    }}
                  >
                    <Copy className="size-4" /> Restore as a copy
                  </button>
                  <button
                    className="btn-secondary"
                    onClick={async () => {
                      const data = await db().getSnapshotData(sel.id)
                      if (data) await saveTextFile(exportFileName(`${universe.name} ${sel.createdAt.slice(0, 16).replace(/[:T]/g, '-')}`), JSON.stringify(data))
                    }}
                  >
                    <Download className="size-4" /> Download
                  </button>
                  <button className="edit-only btn-ghost ml-auto hover:text-danger" title="Delete snapshot" onClick={() => setConfirm('delete')}>
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </div>
              <Changes snapshotId={sel.id} />
            </div>
          )}
        </div>
      )}

      {confirm === 'rollback' && sel && (
        <Confirm
          title="Roll back to this snapshot?"
          confirmLabel="Roll back"
          message={
            <>
              {universe.name} goes back to how it was on <b className="text-ink">{when(sel.createdAt)}</b>. A snapshot of how it is right now is taken
              first, so you can undo this from History.
            </>
          }
          onConfirm={async () => {
            setBusy('rollback')
            await db().restoreSnapshot(sel.id)
            setBusy(null)
          }}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === 'delete' && sel && (
        <Confirm
          title="Delete this snapshot?"
          message="The universe itself isn't affected. This can't be undone."
          onConfirm={() => (db().deleteSnapshot(sel.id), setSelId(null))}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  )
}

/** What changed between a snapshot and now: entries added, removed and edited. */
function Changes({ snapshotId }: { snapshotId: string }) {
  const { universe } = useUniverse()
  const { data } = useQuery(
    async (s) => {
      const [then, now] = await Promise.all([s.getSnapshotData(snapshotId), s.exportUniverse(universe.id)])
      return then ? diff(then, now) : null
    },
    [snapshotId, universe.id],
  )
  if (!data) return null
  const { added, removed, changed, other } = data
  const nothing = !added.length && !removed.length && !changed.length && !other.length
  const List = ({ icon, title, names, cls }: { icon: React.ReactNode; title: string; names: string[]; cls: string }) =>
    names.length ? (
      <div>
        <div className={`mb-1 flex items-center gap-1.5 text-sm font-medium ${cls}`}>
          {icon} {title} ({names.length})
        </div>
        <div className="flex flex-wrap gap-1">
          {names.slice(0, 60).map((n, i) => (
            <span key={n + i} className="rounded-md bg-sunken px-2 py-0.5 text-xs">{n}</span>
          ))}
          {names.length > 60 && <span className="text-xs text-faint">+{names.length - 60} more</span>}
        </div>
      </div>
    ) : null
  return (
    <div className="card space-y-4 p-5">
      <h3 className="text-sm font-semibold">Changes since this snapshot</h3>
      {nothing && <p className="text-sm text-faint">Nothing has changed since then.</p>}
      <List icon={<Plus className="size-4" />} title="New entries" names={added} cls="text-accent-ink" />
      <List icon={<Pencil className="size-3.5" />} title="Edited entries" names={changed} cls="text-ink" />
      <List icon={<Minus className="size-4" />} title="Deleted entries" names={removed} cls="text-danger" />
      {other.length > 0 && <p className="text-xs text-muted">Also changed: {other.join(', ')}.</p>}
    </div>
  )
}

function diff(then: UniverseExport, now: UniverseExport) {
  const byId = (rows: Record<string, unknown>[] = []) => new Map(rows.map((r) => [String(r.id), r]))
  const a = byId(then.tables.entries)
  const b = byId(now.tables.entries)
  const added = [...b.values()].filter((r) => !a.has(String(r.id))).map((r) => String(r.name))
  const removed = [...a.values()].filter((r) => !b.has(String(r.id))).map((r) => String(r.name))
  const contentOf = (r: Record<string, unknown>) => JSON.stringify([r.name, r.summary, r.body, r.tags, r.image, r.fields, r.template_id])
  const changed = [...b.values()].filter((r) => a.has(String(r.id)) && contentOf(a.get(String(r.id))!) !== contentOf(r)).map((r) => String(r.name))
  const other: string[] = []
  const sig = (t: string, d: UniverseExport) => JSON.stringify(d.tables[t] ?? [])
  const labels: Record<string, string> = {
    links: 'connections',
    traits: 'entry types',
    field_defs: 'entry type fields',
    categories: 'folders',
    eras: 'eras',
    timeline_events: 'timeline events',
    maps: 'maps',
    map_pins: 'map pins',
  }
  for (const [t, label] of Object.entries(labels)) if (sig(t, then) !== sig(t, now)) other.push(label)
  return { added, removed, changed, other }
}
