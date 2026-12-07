import { Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import changelog from '../../CHANGELOG.md?raw'
import { isTauri } from '../data/drivers'
import { APP_VERSION } from '../updates'

const SEEN_KEY = 'providence.seenVersion'

/** Compares "1.2.3" style versions. */
function newer(a: string, b: string) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}

/** Versions and their bullet points, from CHANGELOG.md (newest first). */
function parse(md: string) {
  const out: { version: string; notes: string[] }[] = []
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+v?(\d+\.\d+\.\d+)/.exec(line)
    if (h) out.push({ version: h[1], notes: [] })
    else if (out.length && /^\s*-\s+/.test(line)) out[out.length - 1].notes.push(line.replace(/^\s*-\s+/, ''))
  }
  return out
}

/**
 * After an update, shows what changed since the version this device last ran, on the page itself.
 * Dismissing it remembers the current version.
 */
export default function WhatsNew() {
  // Versions before this panel existed didn't record anything, so no record means 0.1.3 or older.
  // On the web, a first visit starts fresh (no backlog of notes).
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY) ?? (isTauri() ? '0.1.3' : APP_VERSION))
  const since = parse(changelog).filter((v) => newer(v.version, seen) && !newer(v.version, APP_VERSION))
  if (!since.length) return null
  const close = () => (localStorage.setItem(SEEN_KEY, APP_VERSION), setSeen(APP_VERSION))
  return (
    <section className="card mb-6 p-5">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="size-5 text-accent" />
        <h2 className="flex-1 text-base font-semibold">What's new in Providence {APP_VERSION}</h2>
        <button className="btn-ghost !p-1" title="Got it" onClick={close}>
          <X className="size-4" />
        </button>
      </div>
      <div className="max-h-80 space-y-4 overflow-y-auto pr-1">
        {since.map((v) => (
          <div key={v.version}>
            {since.length > 1 && <div className="mb-1 text-xs font-semibold text-faint">{v.version}</div>}
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {v.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-end">
        <button className="btn-primary" onClick={close}>Got it</button>
      </div>
    </section>
  )
}
