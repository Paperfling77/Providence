import { useEffect, useState } from 'react'
import { isTauri } from './data/drivers'

/** Where releases are published. Each release is a git tag like v0.2.0 with the Windows installer attached. */
export const RELEASES_REPO = 'Paperfling77/Providence'
export const APP_VERSION = __APP_VERSION__
/** True for builds made by the release workflow (not Start Providence.bat or npm run desktop). */
export const OFFICIAL_BUILD = import.meta.env.VITE_OFFICIAL_BUILD === '1'

export interface UpdateInfo {
  version: string
  url: string // release page
  notes: string
  /** Desktop: a signed update that can be downloaded and installed from inside the app. */
  native?: import('@tauri-apps/plugin-updater').Update
}

/** "v1.2.10" > "1.2.9" */
export function isNewer(a: string, b: string) {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d > 0
  }
  return false
}

/**
 * Looks for a newer version. On the desktop, Tauri's updater checks the release's signed latest.json
 * (so the update can be installed in-app); if that isn't available, falls back to GitHub's API.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (isTauri()) {
    try {
      const { check } = await import('@tauri-apps/plugin-updater')
      const u = await check()
      if (u) return { version: u.version, url: `https://github.com/${RELEASES_REPO}/releases/tag/v${u.version}`, notes: u.body ?? '', native: u }
    } catch (e) {
      console.warn('[updates] in-app updater unavailable, falling back to GitHub', e)
    }
  }
  return checkGitHub()
}

/** Downloads and installs a desktop update, reporting progress (0–1), then restarts the app. */
export async function installUpdate(u: UpdateInfo, onProgress: (fraction: number | null) => void) {
  if (!u.native) return openExternal(u.url)
  let total = 0
  let done = 0
  await u.native.downloadAndInstall((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength ?? 0
    if (ev.event === 'Progress') {
      done += ev.data.chunkLength
      onProgress(total ? done / total : null)
    }
    if (ev.event === 'Finished') onProgress(1)
  })
  const { relaunch } = await import('@tauri-apps/plugin-process')
  await relaunch()
}

async function checkGitHub(): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) return null
  const r = (await res.json()) as { tag_name: string; html_url: string; body?: string }
  return isNewer(r.tag_name, APP_VERSION) ? { version: r.tag_name.replace(/^v/, ''), url: r.html_url, notes: r.body ?? '' } : null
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
    if (!isTauri()) return // the web version is always the latest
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
