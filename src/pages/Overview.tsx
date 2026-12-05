import { Download, Pencil, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { tint } from '../components/ColorPicker'
import { EntryAvatar, Icon, timeAgo } from '../components/ui'
import UniverseForm from '../components/UniverseForm'
import ShareDialog from '../cloud/ShareDialog'
import { db } from '../data'
import { backUpUniverse } from '../history'
import { useUniverse } from '../universeContext'

export default function Overview() {
  const { universe, traits, entries, entryIcon, entryKind, newEntry } = useUniverse()
  const [editing, setEditing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const recent = [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)

  return (
    <div className="mx-auto max-w-5xl px-10 py-10">
      <div className="flex items-start gap-4">
        <div className="logo-gradient flex size-14 shrink-0 items-center justify-center rounded-2xl text-white">
          <Icon name={universe.icon} className="size-7" />
        </div>
        <div className="flex-1">
          <h1 className="text-3xl font-semibold tracking-tight">{universe.name}</h1>
          <p className="mt-1 text-muted">{universe.description || 'No description yet.'}</p>
        </div>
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
        <button className="btn-secondary" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" /> Edit
        </button>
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
              <button className="btn-ghost" title={`New ${t.name}`} onClick={() => newEntry(null, undefined, t.id)}>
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
        <p className="text-sm text-faint">Nothing yet. Use the + buttons to add your first entry.</p>
      )}

      {sharing && <ShareDialog universe={universe} onClose={() => setSharing(false)} />}
      {editing && <UniverseForm initial={universe} onClose={() => setEditing(false)} onSave={(v) => db().updateUniverse(universe.id, v)} />}
    </div>
  )
}
