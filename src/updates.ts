import { useEffect, useState } from 'react'
import { isTauri } from './data/drivers'

/** Where releases are published. Each release is a git tag like v0.2.0 with the Windows installer attached. */
export const RELEASES_REPO = 'Paperfling77/Providence'
export const APP_VERSION = __APP_VERSION__

export interface UpdateInfo {
  version: string
  url: string // release page
  notes: string
}

/** "v1.2.10" > "1.2.9" */
function newer(a: string, b: string) {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d > 0
  }
  return false
}

/** Asks GitHub for the latest release. Returns it if it's newer than this copy of the app. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) return null
  const r = (await res.json()) as { tag_name: string; html_url: string; body?: string }
  return newer(r.tag_name, APP_VERSION) ? { version: r.tag_name.replace(/^v/, ''), url: r.html_url, notes: r.body ?? '' } : null
}

/** Opens a web page in the user's browser (desktop) or a new tab (browser). */
export async function openExternal(url: string) {
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } else window.open(url, '_blank', 'noopener')
}

const DISMISS_KEY = 'providence.update.dismissed'

/** Checks on start and every 6 hours. `dismiss` hides the notice for that version. */
export function useUpdateCheck() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState<'none' | 'error' | null>(null)

  const run = async (manual = false) => {
    setChecking(true)
    try {
      const u = await checkForUpdate()
      if (u && (manual || localStorage.getItem(DISMISS_KEY) !== u.version)) setUpdate(u)
      setChecked(u ? null : 'none')
    } catch {
      setChecked('error')
    }
    setChecking(false)
  }
  useEffect(() => {
    run()
    const t = window.setInterval(() => run(), 6 * 60 * 60 * 1000)
    return () => window.clearInterval(t)
  }, [])

  return {
    update,
    checking,
    /** Result of the last manual check when there was no update: 'none' or 'error'. */
    checked,
    check: () => run(true),
    dismiss: () => {
      if (update) localStorage.setItem(DISMISS_KEY, update.version)
      setUpdate(null)
    },
  }
}
