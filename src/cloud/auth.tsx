import type { Session } from '@supabase/supabase-js'
import { LogIn, LogOut, UserRound } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { SWATCHES } from '../components/ColorPicker'
import { Modal } from '../components/ui'
import { supabase } from './client'
import { setSyncUser } from './sync'
import { isTauri } from '../data/drivers'
import { WEB_APP_URL } from './config'

export interface Profile {
  id: string
  email: string
  name: string
  color: string
}

// ---- session store ----
let session: Session | null = null
let profile: Profile | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

async function onSignedIn(s: Session) {
  const u = s.user
  const { data } = await supabase.from('pv_profiles').select('*').eq('id', u.id).maybeSingle()
  if (data) profile = data as Profile
  else {
    profile = {
      id: u.id,
      email: u.email ?? '',
      name: (u.user_metadata?.name as string) || (u.email ?? 'Someone').split('@')[0],
      color: SWATCHES[Math.floor(Math.random() * SWATCHES.length)],
    }
    await supabase.from('pv_profiles').upsert(profile)
  }
  await supabase.rpc('pv_accept_invites')
  setSyncUser(u.id)
  emit()
}

supabase.auth.getSession().then(({ data }) => {
  session = data.session
  if (session) onSignedIn(session)
  emit()
})
supabase.auth.onAuthStateChange((event, s) => {
  const was = session?.user.id
  session = s
  if (!s) {
    profile = null
    setSyncUser(null)
  } else if (event === 'SIGNED_IN' && was !== s.user.id) onSignedIn(s)
  emit()
})

/** The signed-in user's profile (null when signed out). */
export function useProfile(): Profile | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => profile,
  )
}

export async function updateProfile(patch: Partial<Pick<Profile, 'name' | 'color'>>) {
  if (!profile) return
  profile = { ...profile, ...patch }
  emit()
  await supabase.from('pv_profiles').update(patch).eq('id', profile.id)
}

// ---- UI ----

/** Header button: "Sign in" or the signed-in user's avatar with a small menu. */
export function AccountButton() {
  const me = useProfile()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  if (!me)
    return (
      <>
        <button className="btn-secondary !py-1.5" onClick={() => setOpen(true)} title="Sign in to share universes and edit together">
          <LogIn className="size-4" /> Sign in
        </button>
        {open && <AuthDialog onClose={() => setOpen(false)} />}
      </>
    )
  return (
    <div className="relative">
      <button className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-hover" onClick={() => setMenu((m) => !m)}>
        <Avatar name={me.name} color={me.color} />
        <span className="text-sm">{me.name}</span>
      </button>
      {menu && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
          <div className="card absolute right-0 z-40 mt-1 w-64 p-3">
            <div className="text-xs text-faint">{me.email}</div>
            <label className="label mt-3">Display name</label>
            <input className="input !py-1" defaultValue={me.name} onBlur={(e) => e.target.value.trim() && updateProfile({ name: e.target.value.trim() })} />
            <label className="label mt-3">Your colour (cursor and avatar)</label>
            <div className="flex flex-wrap gap-1">
              {SWATCHES.map((c) => (
                <button key={c} className="size-5 rounded-full" style={{ background: c, boxShadow: me.color === c ? `0 0 0 2px var(--surface), 0 0 0 4px ${c}` : undefined }} onClick={() => updateProfile({ color: c })} />
              ))}
            </div>
            <button className="btn-ghost mt-3 w-full justify-start" onClick={() => supabase.auth.signOut()}>
              <LogOut className="size-4" /> Sign out
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export function Avatar({ name, color, size = 'size-7' }: { name: string; color: string; size?: string }) {
  return (
    <span className={`${size} inline-flex shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ring-2 ring-surface`} style={{ background: color }} title={name}>
      {name.trim().charAt(0).toUpperCase() || <UserRound className="size-3.5" />}
    </span>
  )
}

export function AuthDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const me = useProfile()
  useEffect(() => {
    if (me) onClose()
  }, [me, onClose])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const res =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            // The confirmation email opens the web version (the desktop app can't be opened from a link).
            options: { data: { name: name.trim() }, emailRedirectTo: isTauri() ? WEB_APP_URL : location.origin + location.pathname },
          })
    setBusy(false)
    if (res.error) return setMsg({ text: res.error.message, error: true })
    if (mode === 'up' && !res.data.session) setMsg({ text: 'Check your email to confirm your account, then sign in.' })
  }

  return (
    <Modal title={mode === 'in' ? 'Sign in' : 'Create account'} onClose={onClose} width="max-w-sm">
      <p className="-mt-2 mb-4 text-sm text-muted">An account lets you share universes and edit them together. Private universes stay on this device.</p>
      <form onSubmit={submit} className="space-y-3">
        {mode === 'up' && <input className="input" placeholder="Display name" value={name} onChange={(e) => setName(e.target.value)} />}
        <input className="input" type="email" autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input
          className="input"
          type="password"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          placeholder="Password (6+ characters)"
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {msg && <p className={`text-sm ${msg.error ? 'text-danger' : 'text-accent-ink'}`}>{msg.text}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="mt-3 w-full text-center text-xs text-accent-ink hover:underline" onClick={() => (setMode(mode === 'in' ? 'up' : 'in'), setMsg(null))}>
        {mode === 'in' ? 'No account yet? Create one' : 'Already have an account? Sign in'}
      </button>
    </Modal>
  )
}
