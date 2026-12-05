import { Download, History as HistoryIcon, LayoutTemplate, Pencil, Plus, Upload, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { tint } from '../components/ColorPicker'
import { EntryAvatar, Icon, timeAgo, UniverseMark } from '../components/ui'
import UniverseForm from '../components/UniverseForm'
import ShareDialog from '../cloud/ShareDialog'
import { Modal } from '../components/ui'
import { db, type UniverseExport } from '../data'
import { openTextFile } from '../files'
import { backUpUniverse } from '../history'
import { useUniverse } from '../universeContext'

export default function Overview() {
  const { universe, traits, entries, entryIcon, entryKind, newEntry } = useUniverse()
  const [editing, setEditing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const nav = useNavigate()
  const [importing, setImporting] = useState<UniverseExport | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const startImport = async () => {
    const text = await openTextFile()
    if (!text) return
    try {
      const data = JSON.parse(text) as UniverseExport
      if (data?.format !== 'providence-universe') throw new Error("This file isn't a Providence universe export.")
      setImportError(null)
      setImporting(data)
    } catch (e) {
      setNotice(`Import failed: ${(e as Error).message}`)
    }
  }
  const recent = [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)

  return (
    <div className="mx-auto max-w-5xl px-10 py-10">
      <div className="flex flex-wrap items-start gap-4">
        <UniverseMark universe={universe} size="size-14" iconSize="size-7" rounded="rounded-2xl" />
        <div className="min-w-56 flex-1">
          <h1 className="text-3xl font-semibold tracking-tight">{universe.name}</h1>
          <p className="mt-1 text-muted">{universe.description || 'No description yet.'}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
        <button className="btn-secondary" onClick={() => setSharing(true)} title="Invite people to view or edit this universe with you">
          <Users className="size-3.5" /> Share
        </button>
        <button
          className="btn-secondary"
          title="Save the whole universe to a file and record a snapshot in History"
          onClick={async () => (await backUpUniverse(universe)) && setNotice(`Backed up. A snapshot was added to History.`)}
        >
          <Download className="size-3.5" /> Back up
        </button>
        <button className="edit-only btn-secondary" onClick={startImport} title="Bring in a .providence.json file">
          <Upload className="size-3.5" /> Import
        </button>
        <Link to={`/u/${universe.id}/history`} className="btn-secondary" title="Snapshots of this universe over time">
          <HistoryIcon className="size-3.5" /> History
        </Link>
        <button className="edit-only btn-secondary" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" /> Edit
        </button>
        </div>
      </div>

      {notice && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm text-accent-ink">
          {notice}
          <Link to={`/u/${universe.id}/history`} className="font-medium underline">Open History</Link>
          <button className="ml-auto text-xs" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {traits.map((t) => {
          const n = entries.filter((e) => e.templateId === t.id).length
          return (
            <div key={t.id} className="card flex items-center gap-4 p-4">
              <Link to={`/u/${universe.id}/templates?card=${t.id}`} className="flex flex-1 items-center gap-4" title={`Edit the ${t.name} template`}>
                <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink" style={tint(t.color)}>
                  <Icon name={t.icon} className="size-5" />
                </div>
                <div>
                  <div className="text-2xl font-semibold">{n}</div>
                  <div className="text-sm text-muted">{t.name}</div>
                </div>
              </Link>
              <button className="edit-only btn-ghost" title={`New ${t.name}`} onClick={() => newEntry(null, undefined, t.id)}>
                <Plus className="size-4" />
              </button>
            </div>
          )
        })}
      </div>

      <h2 className="mt-10 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Recently edited</h2>
      {recent.length ? (
        <div className="card divide-y divide-line">
          {recent.map((e) => (
            <Link key={e.id} to={`/u/${universe.id}/e/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-hover">
              <EntryAvatar entry={e} icon={entryIcon(e)} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{e.name}</div>
                <div className="truncate text-sm text-muted">{e.summary || entryKind(e)}</div>
              </div>
              <span className="text-xs text-faint">{timeAgo(e.updatedAt)}</span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="card edit-only max-w-xl p-5">
          <h3 className="font-semibold">An empty universe</h3>
          <p className="mt-1 text-sm text-muted">
            Start with templates (the kinds of things in your world, like Character or Faction, with their fields), make folders in the sidebar to
            organise, or just write a first entry.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/u/${universe.id}/templates`} className="btn-primary">
              <LayoutTemplate className="size-4" /> Set up templates
            </Link>
            <button className="btn-secondary" onClick={() => newEntry(null)}>
              <Plus className="size-4" /> New entry
            </button>
          </div>
        </div>
      )}

      {importing && (
        <Modal title={`Import “${importing.name}”`} onClose={() => setImporting(null)}>
          <p className="-mt-2 mb-4 text-sm text-muted">
            {importing.tables.entries?.length ?? 0} entries, saved {new Date(importing.exportedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.
            What should happen with it?
          </p>
          <div className="space-y-2">
            <button
              className="card flex w-full items-start gap-3 p-3 text-left hover:border-accent/50"
              onClick={async () => {
                try {
                  const id = await db().importUniverse(importing)
                  setImporting(null)
                  nav(`/u/${id}`)
                } catch (e) {
                  setImportError((e as Error).message)
                }
              }}
            >
              <Plus className="mt-0.5 size-4 text-accent" />
              <span>
                <span className="block text-sm font-medium">Add it as a new universe</span>
                <span className="block text-xs text-muted">{universe.name} stays as it is.</span>
              </span>
            </button>
            <button
              className="card flex w-full items-start gap-3 p-3 text-left hover:border-danger/50"
              onClick={async () => {
                try {
                  await db().replaceUniverse(universe.id, importing)
                  setImporting(null)
                  setNotice(`${universe.name} was replaced with the imported file. The previous version is in History.`)
                } catch (e) {
                  setImportError((e as Error).message)
                }
              }}
            >
              <Upload className="mt-0.5 size-4 text-danger" />
              <span>
                <span className="block text-sm font-medium">Replace {universe.name} with it</span>
                <span className="block text-xs text-muted">Everything in {universe.name} is replaced. A snapshot is taken first, so you can undo this from History.</span>
              </span>
            </button>
          </div>
          {importError && <p className="mt-3 text-sm text-danger">{importError}</p>}
        </Modal>
      )}
      {sharing && <ShareDialog universe={universe} onClose={() => setSharing(false)} />}
      {editing && <UniverseForm initial={universe} onClose={() => setEditing(false)} onSave={(v) => db().updateUniverse(universe.id, v)} />}
    </div>
  )
}
