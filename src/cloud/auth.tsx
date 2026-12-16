import type { Session } from '@supabase/supabase-js'
import { KeyRound, LogIn, LogOut, UserRound } from 'lucide-react'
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

/** Where links in Providence's emails (password reset, confirming an account) lead. */
const emailLinkTarget = () => (isTauri() ? WEB_APP_URL : location.origin + location.pathname)

// ---- opened from an email link ----
// The sign-in service puts the link's details after "#" in the address (read here, before they're
// cleared): a password-reset link signs you in and then asks for a new password.
const linkInfo = new URLSearchParams(location.hash.replace(/^#\/?/, ''))
let recovery = {
  open: linkInfo.get('type') === 'recovery' || !!linkInfo.get('error_description'),
  error: linkInfo.get('error_description') ? 'That email link has expired or was already used. Ask for a new one below.' : null,
}
const recoveryListeners = new Set<() => void>()
const setRecovery = (r: typeof recovery) => ((recovery = r), recoveryListeners.forEach((l) => l()))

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
  if (event === 'PASSWORD_RECOVERY') setRecovery({ open: true, error: null })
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
  const [changing, setChanging] = useState(false)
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
            <button className="btn-ghost mt-3 w-full justify-start" onClick={() => (setChanging(true), setMenu(false))}>
              <KeyRound className="size-4" /> Change password
            </button>
            <button className="btn-ghost w-full justify-start" onClick={() => supabase.auth.signOut()}>
              <LogOut className="size-4" /> Sign out
            </button>
          </div>
        </>
      )}
      {changing && <NewPasswordDialog title="Change password" onClose={() => setChanging(false)} />}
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

export function AuthDialog({ onClose, start = 'in', note }: { onClose: () => void; start?: 'in' | 'up' | 'forgot'; note?: string }) {
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>(start)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(note ? { text: note, error: true } : null)
  const me = useProfile()
  useEffect(() => {
    if (me && mode !== 'forgot') onClose()
  }, [me, onClose, mode])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    if (mode === 'forgot') {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: emailLinkTarget() })
      setBusy(false)
      if (error) return setMsg({ text: /rate limit/i.test(error.message) ? 'Too many emails were sent recently. Please try again in an hour.' : error.message, error: true })
      return setMsg({
        text: `If there's an account for ${email.trim()}, an email with a link to choose a new password is on its way.${isTauri() ? ' The link opens Providence on the web; afterwards, sign in here with the new password.' : ''}`,
      })
    }
    const res =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            // The confirmation email opens the web version (the desktop app can't be opened from a link).
            options: { data: { name: name.trim() }, emailRedirectTo: emailLinkTarget() },
          })
    setBusy(false)
    if (res.error) return setMsg({ text: res.error.message, error: true })
    if (mode === 'up' && !res.data.session) setMsg({ text: 'Check your email to confirm your account, then sign in.' })
  }

  return (
    <Modal title={mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Reset your password'} onClose={onClose} width="max-w-sm">
      <p className="-mt-2 mb-4 text-sm text-muted">
        {mode === 'forgot'
          ? "Enter your account's email and we'll send you a link to choose a new password."
          : 'An account lets you share universes and edit them together. Private universes stay on this device.'}
      </p>
      <form onSubmit={submit} className="space-y-3">
        {mode === 'up' && <input className="input" placeholder="Display name" aria-label="Display name" value={name} onChange={(e) => setName(e.target.value)} />}
        <input className="input" type="email" autoComplete="email" placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        {mode !== 'forgot' && (
          <input
            className="input"
            type="password"
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            placeholder="Password (6+ characters)"
            aria-label="Password"
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        )}
        {mode === 'in' && (
          <button type="button" className="-mt-1 block text-xs text-accent-ink hover:underline" onClick={() => (setMode('forgot'), setMsg(null))}>
            Forgot your password?
          </button>
        )}
        {msg && <p role="status" className={`text-sm ${msg.error ? 'text-danger' : 'text-accent-ink'}`}>{msg.text}</p>}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}
        </button>
      </form>
      <button className="mt-3 w-full text-center text-xs text-accent-ink hover:underline" onClick={() => (setMode(mode === 'in' ? 'up' : 'in'), setMsg(null))}>
        {mode === 'in' ? 'No account yet? Create one' : mode === 'up' ? 'Already have an account? Sign in' : 'Back to sign in'}
      </button>
    </Modal>
  )
}

/** Choosing a new password: after a reset link, or "Change password" while signed in. */
function NewPasswordDialog({ title, onClose, onDone }: { title: string; onClose: () => void; onDone?: () => void }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [done, setDone] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== again) return setMsg({ text: "The two passwords don't match.", error: true })
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) return setMsg({ text: /different from the old/i.test(error.message) ? 'Choose a password different from your old one.' : error.message, error: true })
    setDone(true)
    onDone?.()
  }
  return (
    <Modal title={title} onClose={onClose} width="max-w-sm">
      {done ? (
        <>
          <p role="status" className="text-sm text-accent-ink">Your password has been changed. Use it to sign in from now on, on every device.</p>
          <button type="button" className="btn-primary mt-4 w-full" onClick={onClose}>
            Done
          </button>
        </>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <input className="input" type="password" autoComplete="new-password" placeholder="New password (6+ characters)" aria-label="New password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
          <input className="input" type="password" autoComplete="new-password" placeholder="New password again" aria-label="New password again" minLength={6} value={again} onChange={(e) => setAgain(e.target.value)} required />
          {msg && <p role="status" className={`text-sm ${msg.error ? 'text-danger' : 'text-accent-ink'}`}>{msg.text}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : 'Save new password'}</button>
        </form>
      )}
    </Modal>
  )
}

/**
 * Shown on top of whatever page is open when Providence was opened from a password-reset email:
 * choose a new password (the link already signed you in), or ask for a new link if it expired.
 */
export function PasswordRecovery() {
  const r = useSyncExternalStore(
    (l) => (recoveryListeners.add(l), () => void recoveryListeners.delete(l)),
    () => recovery,
  )
  const me = useProfile()
  const close = () => setRecovery({ open: false, error: null })
  if (!r.open) return null
  if (r.error) return <AuthDialog start="forgot" note={r.error} onClose={close} />
  if (!me) return null // still signing in from the link
  return <NewPasswordDialog title="Choose a new password" onClose={close} />
}
