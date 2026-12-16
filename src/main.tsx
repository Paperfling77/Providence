import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { supabase } from './cloud/client'
import { initStore } from './data'
import { flushBrowserDb, isTauri } from './data/drivers'
import { holdDatabase, openElsewhere } from './data/tabLock'
import { startAutoSnapshots } from './history'
import { startAssistantBridge } from './mcp/bridge'
import './index.css'
import './theme'

// Keeps the page from being frozen while Providence is in the background, so shared universes keep
// syncing (browser engines don't freeze a page that holds a lock).
navigator.locks?.request('providence-keep-syncing', () => new Promise(() => {})).catch(() => {})

const root = createRoot(document.getElementById('root')!)

/** Web: if Providence is open in another tab, offer to use it here instead (one tab at a time). */
async function claimDatabase() {
  if (isTauri()) return
  if (await openElsewhere())
    await new Promise<void>((use) =>
      root.render(
        <main className="flex min-h-screen items-center justify-center p-6">
          <div className="card max-w-md space-y-3 p-6 text-center">
            <h1 className="text-lg font-semibold">Providence is open in another tab</h1>
            <p className="text-sm text-muted">
              Your universes are saved in this browser, and only one tab can use them at a time (so they can't overwrite each other's
              changes).
            </p>
            <button type="button" className="btn-primary mx-auto" autoFocus onClick={() => (root.render(<p className="p-8 text-muted">Opening…</p>), use())}>
              Use it here
            </button>
          </div>
        </main>,
      ),
    )
  await holdDatabase(flushBrowserDb)
}

/**
 * Opened from an email link (password reset, account confirmation): the sign-in service reads the
 * link's details from the address first; then they're cleared so the page router starts at home.
 */
async function finishEmailLink() {
  if (!/(^|[#&/])(access_token|error_description)=/.test(location.hash)) return
  await supabase.auth.getSession().catch(() => {})
  history.replaceState(null, '', location.pathname + location.search + '#/')
}

finishEmailLink()
  .then(() => claimDatabase())
  .then(() => initStore())
  .then((store) => {
    startAssistantBridge(store).catch((e) => console.warn('AI-assistant bridge not started', e))
    return startAutoSnapshots()
  })
  .then(() =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch((err) => {
    console.error(err)
    root.render(
      <div style={{ padding: 32, fontFamily: 'system-ui' }}>
        <h1>Providence couldn't open its database</h1>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{String(err?.message ?? err)}</pre>
      </div>,
    )
  })
