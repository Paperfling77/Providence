import { Cloud, Mail, Trash2, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Confirm, Modal } from '../components/ui'
import type { Universe } from '../data'
import { AuthDialog, Avatar, useProfile } from './auth'
import { supabase } from './client'
import { forgetShared, sharedUniverses, shareUniverse, subscribeUniverse } from './sync'

interface Member {
  user_id: string
  role: string
  pv_profiles: { name: string; email: string; color: string } | null
}
interface Invite {
  email: string
  role: string
}

/** Share a universe: put it online, invite people by email, manage who has access. */
export default function ShareDialog({ universe, onClose }: { universe: Universe; onClose: () => void }) {
  const me = useProfile()
  const [shared, setShared] = useState<string | null | undefined>(undefined) // my role, null = not shared
  const [members, setMembers] = useState<Member[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'editor' | 'viewer'>('editor')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)

  const load = useCallback(async () => {
    const local = await sharedUniverses()
    setShared(local.get(universe.id) ?? null)
    if (!local.has(universe.id)) return
    const [m, i] = await Promise.all([
      supabase.from('pv_members').select('user_id, role').eq('universe_id', universe.id),
      supabase.from('pv_invites').select('email, role').eq('universe_id', universe.id),
    ])
    // Names come from profiles (members and profiles both point at the account, not at each other).
    const rows = (m.data as { user_id: string; role: string }[]) ?? []
    const ids = rows.map((r) => r.user_id)
    const { data: profiles } = ids.length ? await supabase.from('pv_profiles').select('id, name, email, color').in('id', ids) : { data: [] }
    const byId = new Map(((profiles as { id: string; name: string; email: string; color: string }[]) ?? []).map((p) => [p.id, p]))
    const order = { owner: 0, editor: 1, viewer: 2 } as Record<string, number>
    setMembers(
      rows
        .map((r) => ({ ...r, pv_profiles: byId.get(r.user_id) ?? null }))
        .sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9)),
    )
    if (m.error) setError(m.error.message)
    setInvites((i.data as Invite[]) ?? [])
  }, [universe.id])
  useEffect(() => {
    load()
  }, [load, me])

  if (!me) return <AuthDialog onClose={onClose} />
  const isOwner = shared === 'owner'

  const goOnline = async () => {
    setBusy(true)
    setError(null)
    try {
      await shareUniverse(universe.id, universe.name)
      subscribeUniverse(universe.id)
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  const invite = async (e: React.FormEvent) => {
    e.preventDefault()
    const addr = email.trim().toLowerCase()
    if (!addr) return
    setError(null)
    const { error: err } = await supabase.from('pv_invites').upsert({ universe_id: universe.id, email: addr, role })
    if (err) return setError(err.message)
    setEmail('')
    load()
  }

  return (
    <Modal title={`Share ${universe.name}`} onClose={onClose}>
      {shared === undefined ? null : shared === null ? (
        <div className="space-y-4">
          <div className="flex gap-3 rounded-lg bg-sunken p-3 text-sm text-muted">
            <Cloud className="size-5 shrink-0 text-accent" />
            <p>
              This puts <b className="text-ink">{universe.name}</b> online so you can invite people to view or edit it with you, with live cursors and
              co-editing. It keeps working on this device as before.
            </p>
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={busy} onClick={goOnline}>
              <Cloud className="size-4" /> {busy ? 'Uploading…' : 'Put online'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {isOwner && (
            <form onSubmit={invite} className="flex gap-2">
              <div className="relative flex-1">
                <Mail className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
                <input className="input !pl-8" type="email" placeholder="Invite by email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <select className="input w-28" value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')}>
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button className="btn-primary">
                <UserPlus className="size-4" />
              </button>
            </form>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}

          <div>
            <div className="label">People with access</div>
            <div className="divide-y divide-line rounded-lg border border-line">
              {members.map((m) => (
                <div key={m.user_id} className="flex items-center gap-2.5 px-3 py-2">
                  <Avatar name={m.pv_profiles?.name ?? '?'} color={m.pv_profiles?.color ?? '#64748b'} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {m.pv_profiles?.name ?? 'Unknown'} {m.user_id === me.id && <span className="text-faint">(you)</span>}
                    </div>
                    <div className="truncate text-xs text-faint">{m.pv_profiles?.email}</div>
                  </div>
                  {isOwner && m.role !== 'owner' ? (
                    <>
                      <select
                        className="input w-24 !py-1 text-xs"
                        value={m.role}
                        onChange={async (e) => (await supabase.from('pv_members').update({ role: e.target.value }).match({ universe_id: universe.id, user_id: m.user_id }), load())}
                      >
                        <option value="editor">Editor</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <button
                        className="btn-ghost !p-1 hover:text-danger"
                        title="Remove access"
                        onClick={async () => (await supabase.from('pv_members').delete().match({ universe_id: universe.id, user_id: m.user_id }), load())}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-muted capitalize">{m.role}</span>
                  )}
                </div>
              ))}
              {invites.map((i) => (
                <div key={i.email} className="flex items-center gap-2.5 px-3 py-2">
                  <span className="flex size-7 items-center justify-center rounded-full border border-dashed border-line-strong text-faint">
                    <Mail className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{i.email}</div>
                    <div className="text-xs text-faint">Invited as {i.role}; joins when they sign in with this email</div>
                  </div>
                  {isOwner && (
                    <button
                      className="btn-ghost !p-1 hover:text-danger"
                      title="Cancel invite"
                      onClick={async () => (await supabase.from('pv_invites').delete().match({ universe_id: universe.id, email: i.email }), load())}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-line pt-3">
            <button className="btn-ghost text-xs hover:text-danger" onClick={() => setStopping(true)}>
              {isOwner ? 'Take offline' : 'Leave universe'}
            </button>
            <button className="btn-primary" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
      {stopping && (
        <Confirm
          title={isOwner ? 'Take this universe offline?' : 'Leave this universe?'}
          confirmLabel={isOwner ? 'Take offline' : 'Leave'}
          message={
            isOwner
              ? 'The online copy is deleted and everyone else loses access. Your copy on this device stays as a private universe.'
              : 'You lose access to the online universe. The copy on this device stays as a private universe.'
          }
          onConfirm={async () => {
            if (isOwner) await supabase.from('pv_universes').delete().eq('id', universe.id)
            else await supabase.from('pv_members').delete().match({ universe_id: universe.id, user_id: me.id })
            await forgetShared(universe.id)
            onClose()
          }}
          onClose={() => setStopping(false)}
        />
      )}
    </Modal>
  )
}
