import { ArrowUpCircle, Cloud, CloudDownload, Download, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import ThemeToggle from '../components/ThemeToggle'
import { Confirm, Empty, timeAgo, UniverseMark } from '../components/ui'
import UniverseForm from '../components/UniverseForm'
import WhatsNew from '../components/WhatsNew'
import { db, useQuery, type Universe, type UniverseExport } from '../data'
import { isTauri } from '../data/drivers'
import { openTextFile } from '../files'
import { backUpUniverse } from '../history'
import { APP_VERSION, installUpdate, OFFICIAL_BUILD, openExternal, RELEASES_REPO, useUpdateCheck } from '../updates'
import { diagnostics } from '../cloud/sync'
import { AccountButton, useProfile } from '../cloud/auth'
import { supabase } from '../cloud/client'
import { forgetShared, pullUniverse, sharedUniverses } from '../cloud/sync'

export default function Home() {
  const nav = useNavigate()
  const { data: universes } = useQuery((s) => s.listUniverses(), [])
  useEffect(() => void (document.title = 'Providence'), [])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Universe | null>(null)
  const [deleting, setDeleting] = useState<Universe | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const me = useProfile()
  const updates = useUpdateCheck()
  const [copied, setCopied] = useState(false)
  const [installing, setInstalling] = useState<number | null>(null)
  const [shared, setShared] = useState<Map<string, string>>(new Map())
  const [remote, setRemote] = useState<{ id: string; name: string; role: string }[]>([])
  const [opening, setOpening] = useState<string | null>(null)

  // Which local universes are shared, and which online universes this account can open.
  useEffect(() => {
    sharedUniverses().then(setShared)
    if (!me) return setRemote([])
    supabase
      .from('pv_members')
      .select('role, pv_universes(id, name)')
      .eq('user_id', me.id)
      .then(({ data }) => {
        const rows = (data ?? []) as unknown as { role: string; pv_universes: { id: string; name: string } | null }[]
        setRemote(rows.filter((r) => r.pv_universes).map((r) => ({ id: r.pv_universes!.id, name: r.pv_universes!.name, role: r.role })))
      })
  }, [me, universes])

  const openRemote = async (u: { id: string; role: string }) => {
    setOpening(u.id)
    try {
      await pullUniverse(u.id, u.role)
      nav(`/u/${u.id}`)
    } catch (e) {
      setNotice({ text: `Couldn't open: ${(e as Error).message ?? e}`, error: true })
    }
    setOpening(null)
  }
  const localIds = new Set((universes ?? []).map((u) => u.id))
  const notHere = remote.filter((r) => !localIds.has(r.id))

  const exportOne = async (u: Universe) => {
    try {
      if (await backUpUniverse(u)) setNotice({ text: `Backed up ${u.name}. A snapshot was added to its History.` })
    } catch (e) {
      setNotice({ text: `Backup failed: ${(e as Error).message ?? e}`, error: true })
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
          <span className="text-xs text-faint">v{APP_VERSION}</span>
        </div>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <AccountButton />
        </div>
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

        <WhatsNew />

        {!isTauri() && (
          <p className="mb-5 rounded-lg bg-sunken px-3 py-2 text-xs text-muted">
            You're using the web version. Your universes are saved in this browser; share a universe (or back it up) to keep it safe and use it on other
            devices.
          </p>
        )}
        {isTauri() && updates.update && (
          <div className="mb-5 flex items-center gap-3 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm text-accent-ink">
            <ArrowUpCircle className="size-4 shrink-0" />
            <span>
              <b>Providence {updates.update.version}</b> is available (you have {APP_VERSION}).
            </span>
            {installing != null ? (
              <span className="ml-auto flex items-center gap-2 text-xs">
                <span className="h-1.5 w-32 overflow-hidden rounded-full bg-accent/20">
                  <span className="block h-full bg-accent transition-[width]" style={{ width: `${Math.round((installing || 0.05) * 100)}%` }} />
                </span>
                {installing >= 1 ? 'Installing… Providence will restart' : 'Downloading…'}
              </span>
            ) : (
              <>
                <button
                  className="btn-primary ml-auto !py-1"
                  onClick={async () => {
                    const u = updates.update!
                    if (!u.native) return openExternal(u.url)
                    setInstalling(0)
                    try {
                      await installUpdate(u, (f) => setInstalling(f ?? 0))
                    } catch (e) {
                      setInstalling(null)
                      setNotice({ text: `Update failed: ${(e as Error).message ?? e}. You can download it from GitHub instead.`, error: true })
                    }
                  }}
                >
                  <Download className="size-3.5" /> {updates.update.native ? 'Update now' : 'Download'}
                </button>
                <button className="text-xs underline" onClick={updates.dismiss}>Later</button>
              </>
            )}
          </div>
        )}

        {notice && (
          <div className={`mb-5 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${notice.error ? 'border-danger/30 bg-danger-soft text-danger' : 'border-accent/30 bg-accent-soft text-accent-ink'}`}>
            {notice.text}
            <button className="ml-auto" onClick={() => setNotice(null)} aria-label="Dismiss">
              <X className="size-4" />
            </button>
          </div>
        )}

        {notHere.length > 0 && (
          <div className="mb-8">
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Shared with you</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {notHere.map((r) => (
                <button key={r.id} onClick={() => openRemote(r)} disabled={!!opening} className="card flex items-center gap-3 p-4 text-left hover:border-accent/50">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
                    <CloudDownload className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{r.name}</div>
                    <div className="text-xs text-muted capitalize">{opening === r.id ? 'Downloading…' : `${r.role} · click to open`}</div>
                  </div>
                </button>
              ))}
            </div>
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
              {/* With an image, it becomes the card's cover; otherwise the icon tile. */}
              {u.image && <img src={u.image} alt="" className="h-32 w-full rounded-t-xl object-cover" />}
              <Link to={`/u/${u.id}`} className="block p-5">
                {!u.image && (
                  <div className="mb-4">
                    <UniverseMark universe={u} size="size-11" iconSize="size-5.5" rounded="rounded-xl" />
                  </div>
                )}
                <div className="flex items-center gap-1.5 font-semibold">
                  {u.name}
                  {shared.has(u.id) && (
                    <span className="flex items-center gap-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent-ink" title="Shared online">
                      <Cloud className="size-3" /> {shared.get(u.id) === 'owner' ? 'Shared' : shared.get(u.id)}
                    </span>
                  )}
                </div>
                <p className="mt-1 line-clamp-2 min-h-10 text-sm text-muted">{u.description || 'No description'}</p>
                <div className="mt-4 flex items-center gap-3 text-xs text-faint">
                  <span>{u.entryCount ?? 0} entries</span>
                  <span>·</span>
                  <span>Edited {timeAgo(u.updatedAt)}</span>
                </div>
              </Link>
              <div className="absolute top-3 right-3 flex gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                <button className="btn-ghost" title="Back up to a file (also adds a snapshot to History)" onClick={() => exportOne(u)}>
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
        <footer className="mt-12 flex items-center gap-3 border-t border-line pt-4 text-xs text-faint">
          Providence v{APP_VERSION}
          {isTauri() ? (
            <>
              <button className="hover:text-ink hover:underline" disabled={updates.checking} onClick={updates.check}>
                {updates.checking ? 'Checking…' : 'Check for updates'}
              </button>
              {!updates.checking && updates.checked === 'none' && <span>You're up to date.</span>}
              {!updates.checking && updates.checked === 'error' && <span>Couldn't reach GitHub.</span>}
            </>
          ) : (
            <span>
              Web version ·{' '}
              <button className="hover:text-ink hover:underline" onClick={() => openExternal(`https://github.com/${RELEASES_REPO}/releases/latest`)}>
                Get the desktop app
              </button>
            </span>
          )}
          <button
            className="ml-auto hover:text-ink hover:underline"
            title="Copies a short report of this device's sync state (no universe content) to paste when something isn't syncing"
            onClick={async () => {
              await navigator.clipboard.writeText(await diagnostics(APP_VERSION, OFFICIAL_BUILD))
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            }}
          >
            {copied ? 'Copied!' : 'Copy diagnostics'}
          </button>
          <button className="hover:text-ink hover:underline" onClick={() => openExternal(`https://github.com/${RELEASES_REPO}/releases`)}>
            All releases
          </button>
        </footer>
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
              {shared.has(deleting.id) ? (
                <>
                  <b className="text-ink">{deleting.name}</b> is removed from this device only. The shared online copy and everyone else's access stay;
                  you can open it again from Shared with you.
                </>
              ) : (
                <>
                  <b className="text-ink">{deleting.name}</b> and all {deleting.entryCount ?? 0} of its entries will be permanently deleted. This can't be
                  undone.
                </>
              )}
            </>
          }
          onConfirm={async () => {
            // A shared universe is only removed from this device; the online copy is untouched.
            if (shared.has(deleting.id)) await forgetShared(deleting.id)
            await db().deleteUniverse(deleting.id)
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
