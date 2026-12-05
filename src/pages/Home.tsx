import { Download, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import ThemeToggle from '../components/ThemeToggle'
import { Confirm, Empty, Icon, timeAgo } from '../components/ui'
import UniverseForm from '../components/UniverseForm'
import { db, useQuery, type Universe, type UniverseExport } from '../data'
import { exportFileName, openTextFile, saveTextFile } from '../files'

export default function Home() {
  const nav = useNavigate()
  const { data: universes } = useQuery((s) => s.listUniverses(), [])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Universe | null>(null)
  const [deleting, setDeleting] = useState<Universe | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  const exportOne = async (u: Universe) => {
    try {
      const data = await db().exportUniverse(u.id)
      if (await saveTextFile(exportFileName(u.name), JSON.stringify(data))) setNotice({ text: `Exported ${u.name}.` })
    } catch (e) {
      setNotice({ text: `Export failed: ${(e as Error).message ?? e}`, error: true })
    }
  }
  const importOne = async () => {
    const text = await openTextFile()
    if (!text) return
    try {
      const id = await db().importUniverse(JSON.parse(text) as UniverseExport)
      nav(`/u/${id}`)
    } catch (e) {
      setNotice({ text: `Import failed: ${(e as Error).message ?? e}`, error: true })
    }
  }

  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-line bg-surface px-8 py-4">
        <div className="flex items-center gap-2.5">
          <div className="logo-gradient flex size-8 items-center justify-center rounded-lg text-white">
            <Sparkles className="size-4.5" />
          </div>
          <span className="text-lg font-semibold tracking-tight">Providence</span>
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-6xl px-8 py-10">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Universes</h1>
            <p className="mt-1 text-sm text-muted">Each universe holds its own characters, locations and items.</p>
          </div>
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={importOne} title="Add a universe from a .providence.json file">
              <Upload className="size-4" /> Import
            </button>
            <button className="btn-primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New universe
            </button>
          </div>
        </div>

        {notice && (
          <div className={`mb-5 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${notice.error ? 'border-danger/30 bg-danger-soft text-danger' : 'border-accent/30 bg-accent-soft text-accent-ink'}`}>
            {notice.text}
            <button className="ml-auto" onClick={() => setNotice(null)} aria-label="Dismiss">
              <X className="size-4" />
            </button>
          </div>
        )}

        {universes && universes.length === 0 && (
          <Empty icon={<Sparkles className="size-8" />} title="No universes yet">
            <button className="btn-primary mt-4" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Create your first universe
            </button>
          </Empty>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {universes?.map((u) => (
            <div key={u.id} className="card group relative transition hover:border-accent/50">
              <Link to={`/u/${u.id}`} className="block p-5">
                <div className="logo-gradient mb-4 flex size-11 items-center justify-center rounded-xl text-white">
                  <Icon name={u.icon} className="size-5.5" />
                </div>
                <div className="font-semibold">{u.name}</div>
                <p className="mt-1 line-clamp-2 min-h-10 text-sm text-muted">{u.description || 'No description'}</p>
                <div className="mt-4 flex items-center gap-3 text-xs text-faint">
                  <span>{u.entryCount ?? 0} entries</span>
                  <span>·</span>
                  <span>Edited {timeAgo(u.updatedAt)}</span>
                </div>
              </Link>
              <div className="absolute top-3 right-3 flex gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                <button className="btn-ghost" title="Export to a file" onClick={() => exportOne(u)}>
                  <Download className="size-3.5" />
                </button>
                <button className="btn-ghost" title="Edit" onClick={() => setEditing(u)}>
                  <Pencil className="size-3.5" />
                </button>
                <button className="btn-ghost hover:text-danger" title="Delete" onClick={() => setDeleting(u)}>
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </main>

      {creating && (
        <UniverseForm
          onClose={() => setCreating(false)}
          onSave={async (v) => {
            const u = await db().createUniverse(v)
            nav(`/u/${u.id}`)
          }}
        />
      )}
      {editing && <UniverseForm initial={editing} onClose={() => setEditing(null)} onSave={(v) => db().updateUniverse(editing.id, v)} />}
      {deleting && (
        <Confirm
          title="Delete universe?"
          message={
            <>
              <b className="text-ink">{deleting.name}</b> and all {deleting.entryCount ?? 0} of its entries will be permanently
              deleted. This can't be undone.
            </>
          }
          onConfirm={() => db().deleteUniverse(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
