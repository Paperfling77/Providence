import { useEffect, useRef, useState } from 'react'
import { browserSql, isTauri, tauriSql } from './drivers'
import type { DataStore } from './store'
import { SqlStore, type Sql } from './sqlStore'

export * from './types'
export type { DataStore } from './store'

// ---- change notifications: any write bumps a version; live queries re-run. ----
let version = 0
const listeners = new Set<() => void>()
/** Called after every local write (the cloud sync uses this to upload changes). */
const writeHooks = new Set<() => void>()
function notify() {
  version++
  listeners.forEach((l) => l())
  writeHooks.forEach((h) => h())
}
/** Re-runs live queries without counting as a local write (used when applying others' changes). */
export function refresh() {
  version++
  listeners.forEach((l) => l())
}
export function onLocalWrite(fn: () => void) {
  writeHooks.add(fn)
  return () => writeHooks.delete(fn)
}

let store: DataStore | null = null
let rawSql: Sql | null = null
/** The underlying SQL runner (for the cloud sync engine). */
export function sql(): Sql {
  if (!rawSql) throw new Error('Store not initialised')
  return rawSql
}

/** Opens the database. Swap in a hosted-backend DataStore here when multi-user arrives. */
export async function initStore(): Promise<DataStore> {
  if (store) return store
  const runner = isTauri() ? await tauriSql() : await browserSql()
  rawSql = runner
  const s = new SqlStore(runner, notify)
  await s.migrate()
  store = s
  watchOutsideChanges(runner)
  return s
}

/**
 * Other programs (the MCP server an AI assistant uses) change the database directly and bump
 * _ping.v when they do. Seeing it change counts as a write: live queries refresh, and changes to
 * shared universes get uploaded.
 */
function watchOutsideChanges(runner: Sql) {
  let last: number | null = null
  const check = async () => {
    try {
      const [r] = await runner.select<{ v: number }>('SELECT v FROM _ping WHERE id = 1')
      const v = Number(r?.v ?? 0)
      if (last !== null && v !== last) notify()
      last = v
    } catch {
      /* table missing (older database) */
    }
  }
  check()
  window.setInterval(check, 1500)
}

export function db(): DataStore {
  if (!store) throw new Error('Store not initialised')
  return store
}

/**
 * Runs a read against the store and re-runs it whenever data changes.
 * `data` is undefined until the first result arrives.
 */
export function useQuery<T>(fn: (s: DataStore) => Promise<T>, deps: unknown[]): { data: T | undefined; loading: boolean } {
  const [data, setData] = useState<T | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [v, setV] = useState(version)
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    const l = () => setV(version)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])

  useEffect(() => {
    let live = true
    setLoading(true)
    fnRef.current(db()).then((r) => {
      if (!live) return
      setData(r)
      setLoading(false)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, ...deps])

  // Clear stale data when the thing being looked at changes (not on mere data refreshes).
  const depKey = JSON.stringify(deps)
  const lastKey = useRef(depKey)
  if (lastKey.current !== depKey) {
    lastKey.current = depKey
    if (data !== undefined) setData(undefined)
  }

  return { data, loading }
}
