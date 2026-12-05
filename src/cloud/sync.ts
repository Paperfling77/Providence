import type { RealtimeChannel } from '@supabase/supabase-js'
import { db, onLocalWrite, refresh, sql } from '../data'
import { SYNC_TABLES } from '../data/sqlStore'
import { supabase } from './client'

/**
 * Keeps shared universes in step with Supabase.
 *
 * A shared universe is still a normal local universe: the app reads and writes the local database
 * as always. Triggers log every changed row of a shared universe into `_changes`; `flush()` uploads
 * those rows to `pv_rows` (or deletes them there). Rows changed by other people arrive over
 * realtime and are written locally with logging switched off, so they don't bounce back.
 * Conflicts on the same row: the last write wins (descriptions are co-edited live via Yjs instead).
 */

type Row = Record<string, unknown>
const byTable = new Map(SYNC_TABLES.map((t) => [t.tbl, t]))
const ORDER = SYNC_TABLES.map((t) => t.tbl) // parents before children

let userId: string | null = null
let started = false
let flushing = false
let flushAgain = false
let timer: number | undefined
const channels = new Map<string, RealtimeChannel>()
const columnCache = new Map<string, Set<string>>()
/** Remote rows that couldn't be applied yet (e.g. a link that arrived before its entry). */
let retry: { tbl: string; data: Row }[] = []

export function setSyncUser(id: string | null) {
  userId = id
  if (id && !started) {
    started = true
    onLocalWrite(schedule)
  }
  if (id) schedule()
}

/** Universes this device shares (with the user's role in each). */
export async function sharedUniverses(): Promise<Map<string, string>> {
  const rows = await sql().select<{ universe_id: string; role: string }>('SELECT universe_id, role FROM _shared')
  return new Map(rows.map((r) => [r.universe_id, r.role]))
}

// ---------------- upload ----------------

function schedule() {
  if (!userId) return
  clearTimeout(timer)
  timer = window.setTimeout(flush, 400)
}

async function readRow(tbl: string, key: string, universeId: string): Promise<Row | null> {
  const t = byTable.get(tbl)!
  let rows: Row[]
  if (tbl === 'entry_categories') {
    const [a, b] = key.split('|')
    rows = await sql().select('SELECT * FROM entry_categories WHERE entry_id = ? AND category_id = ?', [a, b])
  } else if (tbl === 'maps') {
    rows = await sql().select('SELECT * FROM maps WHERE universe_id = ? AND owner = ?', [universeId, key])
  } else {
    rows = await sql().select(`SELECT * FROM ${t.tbl} WHERE id = ?`, [key])
  }
  return rows[0] ?? null
}

/** Uploads logged local changes. Failed uploads stay in the log and are retried. */
export async function flush() {
  if (!userId) return
  if (flushing) {
    flushAgain = true
    return
  }
  flushing = true
  try {
    // Viewers can't change the online copy; their local edits stay on their device.
    await sql().execute("DELETE FROM _changes WHERE universe_id IN (SELECT universe_id FROM _shared WHERE role = 'viewer')")
    const changes = await sql().select<{ seq: number; tbl: string; key: string; universe_id: string }>('SELECT * FROM _changes ORDER BY seq LIMIT 500')
    if (!changes.length) return
    // Latest change per row wins; the row's current local state is what gets uploaded.
    const latest = new Map<string, (typeof changes)[number]>()
    for (const c of changes) latest.set(`${c.universe_id}|${c.tbl}|${c.key}`, c)
    const upserts: Row[] = []
    const deletes: { universe_id: string; tbl: string; key: string }[] = []
    for (const c of latest.values()) {
      const row = await readRow(c.tbl, c.key, c.universe_id)
      if (row) upserts.push({ universe_id: c.universe_id, tbl: c.tbl, key: c.key, data: row, updated_by: userId, updated_at: new Date().toISOString() })
      else deletes.push({ universe_id: c.universe_id, tbl: c.tbl, key: c.key })
      if (c.tbl === 'universes' && row) await supabase.from('pv_universes').update({ name: row.name }).eq('id', c.universe_id)
    }
    for (let i = 0; i < upserts.length; i += 100) {
      const { error } = await supabase.from('pv_rows').upsert(upserts.slice(i, i + 100))
      if (error) throw error
    }
    for (const d of deletes) {
      const { error } = await supabase.from('pv_rows').delete().match(d)
      if (error) throw error
    }
    const maxSeq = changes[changes.length - 1].seq
    await sql().execute('DELETE FROM _changes WHERE seq <= ?', [maxSeq])
    if (changes.length === 500) flushAgain = true
  } catch (e) {
    console.warn('[sync] upload failed, will retry', e)
    clearTimeout(timer)
    timer = window.setTimeout(flush, 5000)
  } finally {
    flushing = false
    if (flushAgain) {
      flushAgain = false
      schedule()
    }
  }
}

// ---------------- download ----------------

async function columns(tbl: string) {
  let c = columnCache.get(tbl)
  if (!c) {
    c = new Set((await sql().select<{ name: string }>(`PRAGMA table_info(${tbl})`)).map((r) => r.name))
    columnCache.set(tbl, c)
  }
  return c
}

async function withLoggingOff<T>(fn: () => Promise<T>): Promise<T> {
  await sql().execute('UPDATE _sync_flag SET applying = 1')
  try {
    return await fn()
  } finally {
    await sql().execute('UPDATE _sync_flag SET applying = 0')
  }
}

/** Writes one remote row into the local database (insert or update in place; never replace, so nothing cascades). */
async function applyRow(tbl: string, data: Row) {
  const t = byTable.get(tbl)
  if (!t) return
  const known = await columns(tbl)
  const cols = Object.keys(data).filter((c) => known.has(c))
  const set = cols.filter((c) => !t.pk.includes(c))
  await sql().execute(
    `INSERT INTO ${tbl} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT (${t.pk.join(', ')}) DO ${set.length ? `UPDATE SET ${set.map((c) => `"${c}" = excluded."${c}"`).join(', ')}` : 'NOTHING'}`,
    cols.map((c) => data[c] as unknown),
  )
}

async function deleteRow(tbl: string, key: string, universeId: string) {
  if (tbl === 'entry_categories') {
    const [a, b] = key.split('|')
    await sql().execute('DELETE FROM entry_categories WHERE entry_id = ? AND category_id = ?', [a, b])
  } else if (tbl === 'maps') await sql().execute('DELETE FROM maps WHERE universe_id = ? AND owner = ?', [universeId, key])
  else await sql().execute(`DELETE FROM ${tbl} WHERE id = ?`, [key])
}

async function applyMany(rows: { tbl: string; data: Row }[]) {
  const failed: typeof rows = []
  await withLoggingOff(async () => {
    for (const r of [...rows].sort((a, b) => ORDER.indexOf(a.tbl) - ORDER.indexOf(b.tbl))) {
      try {
        await applyRow(r.tbl, r.data)
      } catch {
        failed.push(r)
      }
    }
  })
  return failed
}

/**
 * Downloads a whole shared universe into the local database (adding it if this device doesn't
 * have it yet) and removes local rows that were deleted online while away.
 */
export async function pullUniverse(universeId: string, role: string) {
  // Upload our own unsent edits first, and never overwrite rows that still have unsent edits.
  await flush()
  const pendingRows = await sql().select<{ tbl: string; key: string }>('SELECT DISTINCT tbl, key FROM _changes WHERE universe_id = ?', [universeId])
  const pending = new Set(pendingRows.map((r) => `${r.tbl}|${r.key}`))
  const remote: { tbl: string; key: string; data: Row }[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('pv_rows').select('tbl, key, data').eq('universe_id', universeId).range(from, from + 999)
    if (error) throw error
    remote.push(...(data as typeof remote))
    if (!data || data.length < 1000) break
  }
  await sql().execute('INSERT INTO _shared (universe_id, role) VALUES (?, ?) ON CONFLICT (universe_id) DO UPDATE SET role = excluded.role', [universeId, role])
  retry = await applyMany(remote.filter((r) => !pending.has(`${r.tbl}|${r.key}`)))
  if (retry.length) retry = await applyMany(retry)

  // Remove local rows that no longer exist online.
  const have = new Set(remote.map((r) => `${r.tbl}|${r.key}`))
  const local = await db().exportUniverse(universeId)
  await withLoggingOff(async () => {
    for (const t of [...SYNC_TABLES].reverse()) {
      for (const row of local.tables[t.tbl] ?? []) {
        const key = t.tbl === 'entry_categories' ? `${row.entry_id}|${row.category_id}` : t.tbl === 'maps' ? String(row.owner) : String(row.id)
        if (!have.has(`${t.tbl}|${key}`) && !pending.has(`${t.tbl}|${key}`)) await deleteRow(t.tbl, key, universeId)
      }
    }
  })
  refresh()
}

/** Listens for other people's changes to a shared universe. Returns a stop function. */
export function subscribeUniverse(universeId: string) {
  channels.get(universeId)?.unsubscribe()
  let pending: { tbl: string; data: Row }[] = []
  let applyTimer: number | undefined
  const applyPending = () => {
    const batch = [...retry, ...pending]
    pending = []
    applyMany(batch).then((failed) => {
      retry = failed
      refresh()
    })
  }
  const ch = supabase
    .channel(`rows:${universeId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pv_rows', filter: `universe_id=eq.${universeId}` }, (p) => {
      if (p.eventType === 'DELETE') return // handled below (deletes can't be filtered)
      const r = p.new as { tbl: string; data: Row; updated_by: string | null }
      if (r.updated_by === userId) return // our own upload coming back
      pending.push({ tbl: r.tbl, data: r.data })
      clearTimeout(applyTimer)
      applyTimer = window.setTimeout(applyPending, 120)
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'pv_rows' }, (p) => {
      const r = p.old as { universe_id: string; tbl: string; key: string }
      if (r.universe_id !== universeId) return
      withLoggingOff(() => deleteRow(r.tbl, r.key, universeId)).then(refresh)
    })
    .subscribe()
  channels.set(universeId, ch)
  return () => {
    ch.unsubscribe()
    channels.delete(universeId)
  }
}

// ---------------- sharing ----------------

/** Puts a local universe online: creates it in Supabase (you become owner) and uploads everything. */
export async function shareUniverse(universeId: string, name: string) {
  if (!userId) throw new Error('Sign in first.')
  const { error } = await supabase.from('pv_universes').insert({ id: universeId, name, owner: userId })
  if (error && error.code !== '23505') throw error // 23505 = already shared
  await sql().execute("INSERT INTO _shared (universe_id, role) VALUES (?, 'owner') ON CONFLICT (universe_id) DO NOTHING", [universeId])
  const data = await db().exportUniverse(universeId)
  const rows: Row[] = []
  for (const t of SYNC_TABLES) {
    for (const row of data.tables[t.tbl] ?? []) {
      const key = t.tbl === 'entry_categories' ? `${row.entry_id}|${row.category_id}` : t.tbl === 'maps' ? String(row.owner) : String(row.id)
      rows.push({ universe_id: universeId, tbl: t.tbl, key, data: row, updated_by: userId })
    }
  }
  for (let i = 0; i < rows.length; i += 100) {
    const { error: e } = await supabase.from('pv_rows').upsert(rows.slice(i, i + 100))
    if (e) throw e
  }
  refresh()
}

/** Stops syncing a universe on this device (the local copy stays as a private universe). */
export async function forgetShared(universeId: string) {
  channels.get(universeId)?.unsubscribe()
  channels.delete(universeId)
  await sql().execute('DELETE FROM _shared WHERE universe_id = ?', [universeId])
  await sql().execute('DELETE FROM _changes WHERE universe_id = ?', [universeId])
  refresh()
}
