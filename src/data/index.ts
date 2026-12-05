import { useEffect, useRef, useState } from 'react'
import { browserSql, isTauri, tauriSql } from './drivers'
import type { DataStore } from './store'
import { SqlStore } from './sqlStore'

export * from './types'
export type { DataStore } from './store'

// ---- change notifications: any write bumps a version; live queries re-run. ----
let version = 0
const listeners = new Set<() => void>()
function notify() {
  version++
  listeners.forEach((l) => l())
}

let store: DataStore | null = null

/** Opens the database. Swap in a hosted-backend DataStore here when multi-user arrives. */
export async function initStore(): Promise<DataStore> {
  if (store) return store
  const sql = isTauri() ? await tauriSql() : await browserSql()
  const s = new SqlStore(sql, notify)
  await s.migrate()
  store = s
  return s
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
