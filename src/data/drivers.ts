import type { Sql } from './sqlStore'

export const isTauri = () => '__TAURI_INTERNALS__' in window

/** Browser preview only: ?profile=2 uses a separate local database (for testing two users side by side). */
const DEV_PROFILE = new URLSearchParams(location.search).get('profile')
export const DB_KEY = DEV_PROFILE ? `main-${DEV_PROFILE}` : 'main'

/** Desktop: a real SQLite file (providence.db) in the app's data folder, via tauri-plugin-sql. */
export async function tauriSql(): Promise<Sql> {
  const { default: Database } = await import('@tauri-apps/plugin-sql')
  const db = await Database.load('sqlite:providence.db')
  return {
    select: (q, p = []) => db.select(q, p),
    execute: async (q, p = []) => {
      await db.execute(q, p)
    },
  }
}

/** Writes any unsaved changes now (browser only; the desktop database saves as it goes). */
let flushBrowser: () => Promise<void> = () => Promise.resolve()
export const flushBrowserDb = () => flushBrowser()

/** Whether the browser refused to save (e.g. out of space), for a warning in the app. */
let saveError: Error | null = null
const saveListeners = new Set<() => void>()
function saveFailed(e: Error | null) {
  if ((e?.message ?? null) === (saveError?.message ?? null)) return
  saveError = e
  saveListeners.forEach((fn) => fn())
}
export function onSaveError(fn: (e: Error | null) => void) {
  const l = () => fn(saveError)
  saveListeners.add(l)
  return () => void saveListeners.delete(l)
}

/**
 * Browser (the web version, and npm run dev without Tauri): SQLite compiled to WebAssembly, saved to IndexedDB.
 * Same SQL as the desktop app.
 */
export async function browserSql(): Promise<Sql> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ])
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  // Ask the browser to keep Providence's data rather than clearing it when space runs low.
  navigator.storage?.persist?.().catch(() => {})
  const saved = await idb('get')
  const db = new SQL.Database(saved ?? undefined)

  // Saving copies the whole database, so it waits for a pause in typing (but never more than ~2s),
  // and anything unsaved is written as soon as the page is hidden or closed.
  let timer: number | undefined
  let since = 0
  const save = async () => {
    clearTimeout(timer)
    timer = undefined
    since = 0
    try {
      await idb('put', db.export())
      saveFailed(null)
    } catch (e) {
      console.error('[storage] could not save', e)
      saveFailed(e as Error)
    }
  }
  const persist = () => {
    const now = Date.now()
    if (!since) since = now
    clearTimeout(timer)
    timer = window.setTimeout(save, now - since > 2000 ? 0 : 400)
  }
  flushBrowser = () => (timer !== undefined ? save() : Promise.resolve())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flushBrowser())
  window.addEventListener('pagehide', () => void flushBrowser())

  return {
    select: async (q, p = []) => {
      const stmt = db.prepare(q)
      stmt.bind(p as never)
      const rows: never[] = []
      while (stmt.step()) rows.push(stmt.getAsObject() as never)
      stmt.free()
      return rows
    },
    execute: async (q, p = []) => {
      db.run(q, p as never)
      persist()
    },
  }
}

function idb(op: 'get'): Promise<Uint8Array | null>
function idb(op: 'put', data: Uint8Array): Promise<null>
function idb(op: 'get' | 'put', data?: Uint8Array): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('providence', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('db', op === 'get' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('db')
      const req = op === 'get' ? store.get(DB_KEY) : store.put(data, DB_KEY)
      req.onsuccess = () => resolve(op === 'get' ? ((req.result as Uint8Array) ?? null) : null)
      req.onerror = () => reject(req.error)
    }
  })
}
