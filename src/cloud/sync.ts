import type { RealtimeChannel } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { db, onLocalWrite, refresh, sql } from '../data'
import { SYNC_TABLES, syncKey } from '../data/sqlStore'
import { APP_VERSION } from '../updates'
import { roomStatus } from './roomStatus'
import { supabase } from './client'

/**
 * Keeps shared universes in step with Supabase.
 *
 * A shared universe is still a normal local universe: the app reads and writes the local database
 * as always. Triggers log every changed row of a shared universe into `_changes`; `flush()` uploads
 * those rows to `pv_rows` (or deletes them there). Rows changed by other people arrive over
 * realtime and are written locally with logging switched off, so they don't bounce back.
 * Changes are sent per column: only the columns you changed go up, and the server merges them
 * into the stored row, so two people editing different parts of the same entry (one adding an
 * image, the other typing) don't undo each other. Incoming changes skip columns you've changed
 * but not yet sent. Same column at once: the last write wins (descriptions are co-edited via Yjs).
 */

type Row = Record<string, unknown>
const byTable = new Map(SYNC_TABLES.map((t) => [t.tbl, t]))
const ORDER = SYNC_TABLES.map((t) => t.tbl) // parents before children

let userId: string | null = null
let started = false
let flushing = false
let flushAgain = false
let flushStarted = 0
let timer: number | undefined
const channels = new Map<string, RealtimeChannel>()
/** Timings for "Copy diagnostics": the last upload, and how long others' changes took to arrive. */
let lastUpload: { rows: number; ms: number; at: string } | null = null
const arrivals: number[] = []

/** Rows known to exist online (universe|table|key), so partial uploads needn't check again. */
const onlineKeys = new Set<string>()
const okey = (u: string, t: string, k: string) => `${u}|${t}|${k}`
/** Largest change sent directly to people in the universe (bigger ones arrive via the database feed). */
const DIRECT_MAX = 200_000

/** Live-update connection per shared universe, as last reported by Supabase. */
const liveStatus = new Map<string, 'connecting' | 'live' | 'down'>()
const columnCache = new Map<string, Set<string>>()
/** Remote rows that couldn't be applied yet (e.g. a link that arrived before its entry). */
let retry: RemoteRow[] = []
type RemoteRow = { universeId: string; tbl: string; key: string; data: Row }

// ---------------- upload problems (shown in the app) ----------------

let uploadProblem: string | null = null
const problemListeners = new Set<() => void>()
function setUploadProblem(msg: string | null) {
  if (msg === uploadProblem) return
  uploadProblem = msg
  problemListeners.forEach((fn) => fn())
}
let skippedList: string[] = []
function addSkipped(items: string[]) {
  skippedList = [...skippedList, ...items].slice(-50)
  problemListeners.forEach((fn) => fn())
}
/** Changes that couldn't be uploaded and were skipped (so others could go through). */
export function useSkippedUploads(): [string[], () => void] {
  const [list, setList] = useState(skippedList)
  useEffect(() => {
    const fn = () => setList(skippedList)
    problemListeners.add(fn)
    return () => void problemListeners.delete(fn)
  }, [])
  return [list, () => ((skippedList = []), problemListeners.forEach((fn) => fn()))]
}

/** Why changes on this device aren't reaching the server, or null when uploads are working. */
export function useUploadProblem() {
  const [p, setP] = useState(uploadProblem)
  useEffect(() => {
    const fn = () => setP(uploadProblem)
    problemListeners.add(fn)
    return () => void problemListeners.delete(fn)
  }, [])
  return p
}

// ---------------- holding and discarding waiting changes ----------------

/**
 * Universes whose waiting changes aren't being sent for now: paused by you, or a big batch left
 * over from last time (held on start so you can decide: send them, or discard them).
 */
const held = new Set<string>()
/** More waiting changes than this from a previous session are held rather than sent straight away. */
const HOLD_LEFTOVERS_OVER = 200
let leftoversChecked = false
async function holdLeftovers() {
  if (leftoversChecked) return
  leftoversChecked = true
  const rows = await sql().select<{ universe_id: string; n: number }>("SELECT universe_id, count(DISTINCT tbl || '|' || key) AS n FROM _changes GROUP BY universe_id")
  for (const r of rows) if (Number(r.n) > HOLD_LEFTOVERS_OVER) held.add(r.universe_id)
  if (rows.some((r) => held.has(r.universe_id))) problemListeners.forEach((fn) => fn())
}
const heldList = () => [...held]
const notIn = (col: string) => (held.size ? ` AND ${col} NOT IN (${heldList().map(() => '?').join(', ')})` : '')

/** For tests: forget holds, as on a fresh start. */
export function _resetHolds() {
  held.clear()
  leftoversChecked = false
}

/** Whether this universe's waiting changes are on hold. */
export const isHeld = (universeId: string) => held.has(universeId)
/** Stops sending this universe's changes for now (they keep waiting on this device). */
export function pauseSending(universeId: string) {
  held.add(universeId)
  problemListeners.forEach((fn) => fn())
}
/** Sends this universe's waiting changes again. */
export function resumeSending(universeId: string) {
  held.delete(universeId)
  problemListeners.forEach((fn) => fn())
  schedule()
}

/**
 * Throws away this universe's changes that haven't reached the server, and reloads it from the
 * online copy. A History snapshot is taken first, so nothing is lost for good.
 */
export async function discardWaiting(universeId: string, role: string) {
  held.add(universeId)
  problemListeners.forEach((fn) => fn())
  try {
    // An upload round already running stops sending this universe between batches; let it end.
    for (let waited = 0; flushing && waited < 60_000; waited += 100) await new Promise((r) => setTimeout(r, 100))
    await db().createSnapshot(universeId, 'before-restore', 'Before discarding unsent changes')
    await sql().execute('DELETE FROM _changes WHERE universe_id = ?', [universeId])
    await sql().execute('DELETE FROM _unsent WHERE universe_id = ?', [universeId])
    skippedList = []
    await pullUniverse(universeId, role, { upload: false })
  } finally {
    held.delete(universeId)
    setUploadProblem(null)
    problemListeners.forEach((fn) => fn())
    refresh()
  }
}

export function setSyncUser(id: string | null) {
  userId = id
  if (id && !started) {
    started = true
    onLocalWrite(schedule)
  }
  if (id) schedule()
}

// ---------------- per-column change tracking ----------------

/** Short fingerprint of a value (FNV-1a over its text and length), to spot changed columns cheaply. */
function hash(v: unknown) {
  const s = v === null || v === undefined ? '\u0000' : typeof v === 'string' ? v : String(v)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${s.length}`
}
async function getSynced(universeId: string, tbl: string, key: string): Promise<Record<string, string> | null> {
  const r = await sql().select<{ hashes: string }>('SELECT hashes FROM _synced WHERE universe_id = ? AND tbl = ? AND key = ?', [universeId, tbl, key])
  return r[0] ? JSON.parse(r[0].hashes) : null
}
async function setSynced(universeId: string, tbl: string, key: string, hashes: Record<string, string> | null) {
  if (!hashes) await sql().execute('DELETE FROM _synced WHERE universe_id = ? AND tbl = ? AND key = ?', [universeId, tbl, key])
  else
    await sql().execute(
      'INSERT INTO _synced (universe_id, tbl, key, hashes) VALUES (?, ?, ?, ?) ON CONFLICT (universe_id, tbl, key) DO UPDATE SET hashes = excluded.hashes',
      [universeId, tbl, key, JSON.stringify(hashes)],
    )
}
const hashRow = (row: Row) => Object.fromEntries(Object.entries(row).map(([c, v]) => [c, hash(v)]))

/**
 * Whether the server merges partial rows (set up by supabase/schema.sql, "mixed app versions").
 * Without it, sending only some columns would wipe the rest, so whole rows are sent instead.
 */
let serverLevel: number | null = null
/** "Function doesn't exist" (the server just hasn't been set up for it), as opposed to a failed call. */
const missingFn = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883'
/**
 * 0 = plain server, 1 = merges partial rows, 2 = also checks the sending app's version.
 * Only a definite answer is remembered; if the server can't be reached this throws, and the
 * upload is retried later (rather than guessing and sending whole rows).
 */
async function syncLevel(): Promise<number> {
  if (serverLevel !== null) return serverLevel
  const two = await supabase.rpc('pv_sync_level')
  if (!two.error && typeof two.data === 'number') return (serverLevel = two.data)
  if (!missingFn(two.error)) throw two.error ?? new Error("Couldn't reach the server")
  const one = await supabase.rpc('pv_version_num', { v: '1.0.0' })
  if (!one.error) return (serverLevel = 1)
  if (!missingFn(one.error)) throw one.error
  return (serverLevel = 0)
}

/**
 * Whether live channels are private (server level 3: members-only, editors-only edits). If the
 * server can't be asked right now, assume it's up to date.
 */
export async function liveIsPrivate(): Promise<boolean> {
  try {
    return (await syncLevel()) >= 3
  } catch {
    return true
  }
}

/** Universes this device shares (with the user's role in each). */
export async function sharedUniverses(): Promise<Map<string, string>> {
  const rows = await sql().select<{ universe_id: string; role: string }>('SELECT universe_id, role FROM _shared')
  return new Map(rows.map((r) => [r.universe_id, r.role]))
}

// ---------------- upload ----------------

/** Splits rows into upload batches of at most ~1.5 MB (images make some rows big). */
function sizedBatches(rows: Row[], maxBytes = 1_500_000, maxRows = 100): Row[][] {
  const out: Row[][] = []
  let cur: Row[] = []
  let size = 0
  for (const r of rows) {
    const n = JSON.stringify(r).length
    if (cur.length && (size + n > maxBytes || cur.length >= maxRows)) {
      out.push(cur)
      cur = []
      size = 0
    }
    cur.push(r)
    size += n
  }
  if (cur.length) out.push(cur)
  return out
}

function schedule() {
  if (!userId) return
  clearTimeout(timer)
  timer = window.setTimeout(flush, 150)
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
    // Each table's own key column (web_positions is keyed by entry_id, not id).
    rows = await sql().select(`SELECT * FROM ${t.tbl} WHERE ${t.pk[0]} = ?`, [key])
  }
  return rows[0] ?? null
}

type Change = { seq: number; tbl: string; key: string; universe_id: string }
type Err = { code?: string; message?: string; status?: number }

/**
 * Connection trouble, server hiccups and expired sign-ins fix themselves: retry. Anything else
 * (the server refusing this particular row, e.g. 413 too large) is a problem with the row.
 */
function isTransient(e: Err) {
  const st = e?.status ?? 0
  if (e?.code === 'PGRST301' || e?.code === 'PGRST303') return true // expired sign-in
  if (st === 401 || st === 408 || st === 429 || st >= 500) return true
  if (st >= 400) return false
  // No HTTP status: the request never got an answer (offline, timed out).
  return !e?.code || /fetch|network|timeout|socket|ECONN/i.test(String(e?.message ?? ''))
}
/** The server refused because this copy of Providence is older than one used in the universe. */
const isOutdated = (e: Err) => e?.code === 'P0001'
/** The server refused because the universe owner's shared storage is full (see schema.sql, limits). */
const isFull = (e: Err) => e?.code === 'PV002'
/** Refusals that apply to every change, not one row: keep the changes waiting instead of skipping. */
const mustWait = (e: Err) => isOutdated(e) || isFull(e)
/** Supabase results carry the HTTP status next to the error; keep them together. */
const withStatus = (r: { error: Err | null; status?: number }) => (r.error ? { ...r.error, status: r.status } : null)

async function rowLabel(tbl: string, key: string, universeId: string) {
  try {
    const row = await readRow(tbl, key, universeId)
    if (row && typeof row.name === 'string' && row.name) return `${row.name}`
    if (tbl === 'web_positions') return 'a Web position'
  } catch {
    /* fall through */
  }
  return `a ${tbl.replace(/_/g, ' ').replace(/s$/, '')}`
}

/**
 * The fast path: once a change is safely on the server, also send it straight to everyone who has
 * the universe open (instead of them waiting for the database's change feed and downloading the
 * row). Big changes (pictures, audio) only go the normal way.
 */
function sendDirect(universeId: string, tbl: string, key: string, data: Row, at: string) {
  const ch = channels.get(universeId)
  if (!ch) return
  const payload = { tbl, key, data, at, by: userId }
  if (JSON.stringify(payload).length > DIRECT_MAX) return
  ch.send({ type: 'broadcast', event: 'row', payload }).catch(() => {})
}

/**
 * Uploads logged local changes. Connection problems are retried; a row the server (or this
 * device) can't handle is skipped with a warning so it can't hold up everything else.
 */
export async function flush() {
  if (!userId) return
  // A round that has been running far too long is treated as stuck, so it can't block uploads.
  if (flushing && performance.now() - flushStarted < 60_000) {
    flushAgain = true
    return
  }
  flushing = true
  flushStarted = performance.now()
  const skipped: string[] = []
  const skip = async (c: Change, e: unknown) => {
    console.warn('[sync] skipped a change that could not be uploaded', c, e)
    // Remembered as unsent: kept on this device (a download won't remove it) and retried next time.
    await sql().execute('INSERT OR IGNORE INTO _unsent (universe_id, tbl, key) VALUES (?, ?, ?)', [c.universe_id, c.tbl, c.key])
    skipped.push(`${await rowLabel(c.tbl, c.key, c.universe_id)}: ${(e as Err)?.message ?? String(e)}`)
  }
  const sentOk = (c: { universe_id: string; tbl: string; key: string }) =>
    sql().execute('DELETE FROM _unsent WHERE universe_id = ? AND tbl = ? AND key = ?', [c.universe_id, c.tbl, c.key])
  try {
    // Viewers can't change the online copy; their local edits stay on their device.
    await sql().execute("DELETE FROM _changes WHERE universe_id IN (SELECT universe_id FROM _shared WHERE role = 'viewer')")
    await holdLeftovers()
    const heldAtStart = heldList()
    const changes = await sql().select<Change>(`SELECT * FROM _changes WHERE 1 = 1${notIn('universe_id')} ORDER BY seq LIMIT 500`, heldAtStart)
    if (!changes.length) return setUploadProblem(null)
    // Latest change per row wins; the row's current local state is what gets uploaded.
    const latest = new Map<string, Change>()
    for (const c of changes) latest.set(`${c.universe_id}|${c.tbl}|${c.key}`, c)
    const ups: { c: Change; row: Row; hashes: Record<string, string>; full: Row; partial: boolean }[] = []
    const deletes: Change[] = []
    const level = await syncLevel()
    const partial = level >= 1
    const started = performance.now()
    const renamed: { id: string; name: string }[] = []
    for (const c of latest.values()) {
      try {
        const row = await readRow(c.tbl, c.key, c.universe_id)
        if (!row) {
          deletes.push(c)
          continue
        }
        const now = hashRow(row)
        const before = partial ? await getSynced(c.universe_id, c.tbl, c.key) : null
        // Only the columns that differ from the last synced state (plus the key columns).
        let data = row
        if (before) {
          const pk = byTable.get(c.tbl)!.pk
          data = Object.fromEntries(Object.entries(row).filter(([col]) => pk.includes(col) || col === 'universe_id' || before[col] !== now[col]))
          if (Object.keys(data).every((col) => pk.includes(col) || col === 'universe_id')) continue // nothing really changed
        }
        ups.push({
          c,
          hashes: now,
          full: row,
          partial: data !== row,
          row: { universe_id: c.universe_id, tbl: c.tbl, key: c.key, data, updated_by: userId, updated_at: new Date().toISOString(), ...(level >= 2 ? { client_version: APP_VERSION } : {}) },
        })
        // The universe's online name only needs updating when it was renamed (every edit touches
        // the universe row's "last edited" time; that alone mustn't cost an extra request).
        if (c.tbl === 'universes' && (!before || before.name !== now.name)) renamed.push({ id: c.universe_id, name: String(row.name) })
      } catch (e) {
        await skip(c, e) // e.g. a row this device can't read
      }
    }

    // A partial row only makes sense if the row still exists online. If someone deleted it while
    // this device was offline, send the whole row instead (your edit brings it back, complete),
    // rather than leaving a fragment online that nobody can use.
    // (What we remember is only trusted while the live connection is up: it reports deletions.)
    const partials = ups.filter((u) => u.partial && !(liveStatus.get(u.c.universe_id) === 'live' && onlineKeys.has(okey(u.c.universe_id, u.c.tbl, u.c.key))))
    const byUni = new Map<string, typeof partials>()
    for (const u of partials) byUni.set(`${u.c.universe_id}	${u.c.tbl}`, [...(byUni.get(`${u.c.universe_id}	${u.c.tbl}`) ?? []), u])
    for (const [k, list] of byUni) {
      const [uni, tbl] = k.split('	')
      for (let i = 0; i < list.length; i += 100) {
        const part = list.slice(i, i + 100)
        const res = await supabase.from('pv_rows').select('key').eq('universe_id', uni).eq('tbl', tbl).in('key', part.map((u) => u.c.key))
        const error = withStatus(res)
        if (error) throw error
        const online = new Set(((res.data as { key: string }[]) ?? []).map((r) => r.key))
        for (const u of part) {
          if (online.has(u.c.key)) onlineKeys.add(okey(uni, tbl, u.c.key))
          else u.row.data = u.full
        }
      }
    }

    // Send each change straight to the people who have the universe open at the same moment it
    // goes to the server, so they see it right away (if the server refuses it, the next full
    // download puts them back in step).
    for (const u of ups) sendDirect(u.c.universe_id, u.c.tbl, u.c.key, u.row.data as Row, u.row.updated_at as string)

    // Upload in batches; if a batch is refused, send its rows one by one to find the bad ones.
    const byRow = new Map(ups.map((u) => [u.row, u]))
    // Storage full: still send deletions (they make room), then keep the uploads waiting.
    let full: Err | null = null
    for (const all of sizedBatches(ups.map((u) => u.row))) {
      // Paused or being discarded while this round runs: stop sending that universe now.
      const batch = all.filter((r) => !held.has(String(r.universe_id)))
      if (!batch.length) continue
      const error = withStatus(await supabase.from('pv_rows').upsert(batch))
      if (error && isFull(error)) {
        full = error
        break
      }
      if (!error) {
        for (const r of batch) {
          const u = byRow.get(r)!
          await setSynced(u.c.universe_id, u.c.tbl, u.c.key, u.hashes)
          await sentOk(u.c)
          onlineKeys.add(okey(u.c.universe_id, u.c.tbl, u.c.key))
        }
        continue
      }
      if (isTransient(error) || mustWait(error)) throw error
      for (const r of batch) {
        const u = byRow.get(r)!
        const one = withStatus(await supabase.from('pv_rows').upsert(r))
        if (!one) {
          await setSynced(u.c.universe_id, u.c.tbl, u.c.key, u.hashes)
          await sentOk(u.c)
          onlineKeys.add(okey(u.c.universe_id, u.c.tbl, u.c.key))
        } else if (isFull(one)) {
          full = one
          break
        } else if (isTransient(one) || mustWait(one)) throw one
        else await skip(u.c, one)
      }
      if (full) break
    }
    for (const d of deletes) {
      if (held.has(d.universe_id)) continue
      const error = withStatus(await supabase.from('pv_rows').delete().match({ universe_id: d.universe_id, tbl: d.tbl, key: d.key }))
      if (error && (isTransient(error) || mustWait(error))) throw error
      if (error) await skip(d, error)
      else {
        await setSynced(d.universe_id, d.tbl, d.key, null)
        await sentOk(d)
        onlineKeys.delete(okey(d.universe_id, d.tbl, d.key))
      }
    }

    if (full) throw full

    for (const r of renamed) supabase.from('pv_universes').update({ name: r.name }).eq('id', r.id).then(() => {}, () => {})
    if (ups.length) lastUpload = { rows: ups.length, ms: Math.round(performance.now() - started), at: new Date().toISOString() }

    // Everything in this round was either uploaded or skipped: clear it from the log.
    // (Except universes put on hold meanwhile: what wasn't sent for them keeps waiting.)
    const maxSeq = changes[changes.length - 1].seq
    await sql().execute(`DELETE FROM _changes WHERE seq <= ?${notIn('universe_id')}`, [maxSeq, ...heldList()])
    if (changes.length === 500) flushAgain = true
    if (skipped.length) addSkipped(skipped)
    setUploadProblem(null)
  } catch (e) {
    console.warn('[sync] upload failed, will retry', e)
    if (skipped.length) addSkipped(skipped)
    const pending = await sql().select<{ n: number }>('SELECT count(*) AS n FROM _changes').catch(() => [{ n: 0 }])
    const n = pending[0]?.n ?? 'Some'
    setUploadProblem(
      isOutdated(e as Err)
        ? `${n} changes are waiting: someone uses a newer Providence in this universe. Update (on the Universes page) and they'll be sent.`
        : isFull(e as Err)
          ? `${n} changes are waiting: ${(e as Err).message ?? 'the shared storage is full.'}`
          : `${n} changes haven't reached the server yet; retrying (${(e as Err)?.message ?? String(e)}).`,
    )
    clearTimeout(timer)
    timer = window.setTimeout(flush, isFull(e as Err) ? 60_000 : 5000)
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

/**
 * Writes someone else's change to one row without logging it for upload (so it doesn't bounce
 * back). Only that row is muted; your own edits to other rows meanwhile are still logged.
 */
async function asRemote<T>(tbl: string, key: string, fn: () => Promise<T>): Promise<T> {
  await sql().execute('INSERT OR IGNORE INTO _applying (tbl, key) VALUES (?, ?)', [tbl, key])
  try {
    return await fn()
  } finally {
    await sql().execute('DELETE FROM _applying WHERE tbl = ? AND key = ?', [tbl, key])
  }
}

/** Writes one remote row into the local database (insert or update in place; never replace, so nothing cascades). */
async function applyRow(universeId: string, tbl: string, key: string, data: Row) {
  const t = byTable.get(tbl)
  if (!t) return // a table this version doesn't have
  const known = await columns(tbl)
  let cols = Object.keys(data).filter((c) => known.has(c))
  // Columns changed here but not yet sent keep their local value (our upload will follow).
  const before = await getSynced(universeId, tbl, key)
  const local = before ? await readRow(tbl, key, universeId) : null
  if (before && local) {
    const dirty = new Set(Object.keys(local).filter((c) => !t.pk.includes(c) && hash(local[c]) !== before[c]))
    cols = cols.filter((c) => !dirty.has(c))
  }
  const set = cols.filter((c) => !t.pk.includes(c))
  await asRemote(tbl, key, () =>
    sql().execute(
      `INSERT INTO ${tbl} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
       ON CONFLICT (${t.pk.join(', ')}) DO ${set.length ? `UPDATE SET ${set.map((c) => `"${c}" = excluded."${c}"`).join(', ')}` : 'NOTHING'}`,
      cols.map((c) => data[c] as unknown),
    ),
  )
  // What we just took from the server now counts as in step with it.
  const hashes = { ...(before ?? {}) }
  for (const c of cols) hashes[c] = hash(data[c])
  if (!before && !local) {
    const row = await readRow(tbl, key, universeId)
    if (row) Object.assign(hashes, hashRow(row), Object.fromEntries(cols.map((c) => [c, hash(data[c])])))
  }
  await setSynced(universeId, tbl, key, hashes)
}

async function deleteRow(tbl: string, key: string, universeId: string) {
  const t = byTable.get(tbl)
  if (!t) return // a table this version doesn't have
  await setSynced(universeId, tbl, key, null)
  await asRemote(tbl, key, async () => {
    if (tbl === 'entry_categories') {
      const [a, b] = key.split('|')
      await sql().execute('DELETE FROM entry_categories WHERE entry_id = ? AND category_id = ?', [a, b])
    } else if (tbl === 'maps') await sql().execute('DELETE FROM maps WHERE universe_id = ? AND owner = ?', [universeId, key])
    else await sql().execute(`DELETE FROM ${tbl} WHERE ${t.pk[0]} = ?`, [key])
  })
}

async function applyMany(rows: RemoteRow[]) {
  const failed: typeof rows = []
  for (const r of [...rows].sort((a, b) => ORDER.indexOf(a.tbl) - ORDER.indexOf(b.tbl))) {
    try {
      await applyRow(r.universeId, r.tbl, r.key, r.data)
    } catch {
      failed.push(r)
    }
  }
  return failed
}

/**
 * Downloads a whole shared universe into the local database (adding it if this device doesn't
 * have it yet) and removes local rows that were deleted online while away.
 */
export async function pullUniverse(universeId: string, role: string, { upload = true } = {}) {
  if (upload) {
    // Changes the server refused before get another try now.
    await sql().execute('INSERT INTO _changes (tbl, key, universe_id) SELECT tbl, key, universe_id FROM _unsent WHERE universe_id = ?', [universeId])
    // Upload our own unsent edits first, and never overwrite rows that still have unsent edits.
    await flush()
  }
  const pendingRows = await sql().select<{ tbl: string; key: string }>(
    'SELECT tbl, key FROM _changes WHERE universe_id = ? UNION SELECT tbl, key FROM _unsent WHERE universe_id = ?',
    [universeId, universeId],
  )
  const pending = new Set(pendingRows.map((r) => `${r.tbl}|${r.key}`))
  const remote: { tbl: string; key: string; data: Row }[] = []
  // Pages in a fixed order: without one, pages can overlap or skip rows, and skipped rows would
  // look deleted online.
  for (let from = 0; ; from += 200) {
    const { data, error } = await supabase
      .from('pv_rows')
      .select('tbl, key, data')
      .eq('universe_id', universeId)
      .order('tbl')
      .order('key')
      .range(from, from + 199)
    if (error) throw error
    remote.push(...(data as typeof remote))
    if (!data || data.length < 200) break
  }
  await sql().execute('INSERT INTO _shared (universe_id, role) VALUES (?, ?) ON CONFLICT (universe_id) DO UPDATE SET role = excluded.role', [universeId, role])
  for (const r of remote) onlineKeys.add(okey(universeId, r.tbl, r.key))
  retry = await applyMany(remote.filter((r) => !pending.has(`${r.tbl}|${r.key}`)).map((r) => ({ ...r, universeId })))
  if (retry.length) retry = await applyMany(retry)

  // Remove local rows that no longer exist online.
  const have = new Set(remote.map((r) => `${r.tbl}|${r.key}`))
  const local = await db().exportUniverse(universeId)
  for (const t of [...SYNC_TABLES].reverse()) {
    if (t.tbl === 'universes') continue // never remove the universe itself this way
    for (const row of local.tables[t.tbl] ?? []) {
      const key = syncKey(t.tbl, row)
      if (!have.has(`${t.tbl}|${key}`) && !pending.has(`${t.tbl}|${key}`)) await deleteRow(t.tbl, key, universeId)
    }
  }
  refresh()
}

/** Listens for other people's changes to a shared universe. Returns a stop function. */
export function subscribeUniverse(universeId: string) {
  channels.get(universeId)?.unsubscribe()
  const fetching = new Set<string>()
  let applyTimer: number | undefined
  /**
   * Newest version seen per row and sender, so a late copy of someone's earlier edit (the database
   * feed is slower than the direct path) is ignored. Times are only compared for the same sender:
   * they come from each person's own clock, and computers' clocks differ, so comparing two people's
   * times could throw away a newer change. (Between different people, the feed arrives in the
   * order the server saved things, so the last one applied is the right one.)
   */
  const seenAt = new Map<string, string>()
  const isOlder = (tbl: string, key: string, at: string | undefined, by: string | null | undefined) => {
    if (!at) return false
    const k = `${tbl}|${key}|${by ?? ''}`
    const prev = seenAt.get(k)
    if (prev && at < prev) return true
    seenAt.set(k, at)
    return false
  }
  /** Applies changes in arrival order (one batch at a time); for each row only its latest version. */
  let applying = Promise.resolve()
  const applyNow = (rows: RemoteRow[]) => {
    applying = applying.then(async () => {
      const latest = new Map<string, RemoteRow>()
      for (const r of [...retry, ...rows]) latest.set(`${r.tbl}|${r.key}`, r)
      retry = await applyMany([...latest.values()])
      refresh()
    })
  }
  const fetchAndApply = async () => {
    const wanted = [...fetching].map((k) => k.split('	') as [string, string])
    fetching.clear()
    const rows: RemoteRow[] = []
    // Fetch in small groups per table (rows with images can be large).
    const byTbl = new Map<string, string[]>()
    for (const [t, k] of wanted) byTbl.set(t, [...(byTbl.get(t) ?? []), k])
    for (const [t, keys] of byTbl) {
      for (let i = 0; i < keys.length; i += 20) {
        const part = keys.slice(i, i + 20)
        const { data, error } = await supabase.from('pv_rows').select('tbl, key, data').eq('universe_id', universeId).eq('tbl', t).in('key', part)
        if (error) {
          // Couldn't fetch (e.g. a connection blip): ask again shortly instead of losing the change.
          for (const k of part) fetching.add(`${t}\t${k}`)
          clearTimeout(applyTimer)
          applyTimer = window.setTimeout(fetchAndApply, 3000)
          continue
        }
        rows.push(...((data as { tbl: string; key: string; data: Row }[]) ?? []).map((r) => ({ ...r, universeId })))
      }
    }
    applyNow(rows)
  }
  // Private channels (level 3+): only members can listen and only editors can send.
  let stopped = false
  let ch: RealtimeChannel | null = null
  liveIsPrivate().then((priv) => {
    if (stopped) return
    ch = openRows(priv)
    channels.set(universeId, ch)
  })
  const openRows = (priv: boolean) => supabase
    .channel(`rows:${universeId}`, { config: { private: priv } })
    // Fast path: changes sent directly by the person who made them (see sendDirect).
    .on('broadcast', { event: 'row' }, ({ payload }) => {
      const r = payload as { tbl: string; key: string; data: Row; at?: string; by: string | null }
      if (!r?.tbl || !r.key || !r.data || r.by === userId || isOlder(r.tbl, r.key, r.at, r.by)) return
      if (r.at) arrivals.splice(0, Math.max(0, arrivals.length - 19), Date.now() - Date.parse(r.at))
      applyNow([{ universeId, tbl: r.tbl, key: r.key, data: r.data }])
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pv_rows', filter: `universe_id=eq.${universeId}` }, (p) => {
      if (p.eventType === 'DELETE') return // handled below (deletes can't be filtered)
      const r = p.new as { tbl: string; key: string; data?: Row; updated_by: string | null; updated_at?: string }
      if (r.updated_by === userId) return // our own upload coming back
      onlineKeys.add(okey(universeId, r.tbl, r.key))
      if (isOlder(r.tbl, r.key, r.updated_at, r.updated_by)) return // a newer version from them already arrived directly
      // The feed carries the whole (merged) row unless it's too big for it; then download it.
      const tooBig = ((p as unknown as { errors?: unknown[] }).errors ?? []).length > 0
      if (r.data && typeof r.data === 'object' && !tooBig) return applyNow([{ universeId, tbl: r.tbl, key: r.key, data: r.data }])
      fetching.add(`${r.tbl}	${r.key}`)
      clearTimeout(applyTimer)
      applyTimer = window.setTimeout(fetchAndApply, 30)
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'pv_rows' }, (p) => {
      const r = p.old as { universe_id: string; tbl: string; key: string }
      if (r.universe_id !== universeId) return
      onlineKeys.delete(okey(universeId, r.tbl, r.key))
      deleteRow(r.tbl, r.key, universeId).then(refresh, (e) => console.warn('[sync] remote delete failed', e))
    })
    .subscribe((status) => {
      liveStatus.set(universeId, status === 'SUBSCRIBED' ? 'live' : status === 'CLOSED' ? 'connecting' : 'down')
      // While disconnected we may miss deletions: forget what we knew to be online.
      if (status !== 'SUBSCRIBED') for (const k of [...onlineKeys]) if (k.startsWith(`${universeId}|`)) onlineKeys.delete(k)
      problemListeners.forEach((fn) => fn())
    })
  liveStatus.set(universeId, 'connecting')
  return () => {
    stopped = true
    ch?.unsubscribe()
    channels.delete(universeId)
    liveStatus.delete(universeId)
  }
}

export interface Connection {
  /** offline = no network; connecting = joining or rejoining; live = receiving others' changes. */
  state: 'offline' | 'connecting' | 'live'
  /** Changes on this device for this universe not yet on the server (incl. ones it refused). */
  waiting: number
  /** Why uploads aren't going through, if they aren't. */
  problem: string | null
  /** Waiting changes are on hold (paused, or a big batch left from last time). */
  held: boolean
}

/** The universe's connection and upload state, kept up to date (for the sidebar indicator). */
export function useConnection(universeId: string, enabled: boolean): Connection | null {
  const [c, setC] = useState<Connection | null>(null)
  useEffect(() => {
    if (!enabled) return setC(null)
    let live = true
    const check = async () => {
      const [{ n }] = await sql().select<{ n: number }>(
        'SELECT (SELECT count(DISTINCT tbl || key) FROM _changes WHERE universe_id = ?) + (SELECT count(*) FROM _unsent WHERE universe_id = ?) AS n',
        [universeId, universeId],
      )
      const s = liveStatus.get(universeId)
      if (live)
        setC({
          state: !navigator.onLine ? 'offline' : s === 'live' ? 'live' : 'connecting',
          waiting: Number(n),
          problem: uploadProblem,
          held: held.has(universeId),
        })
    }
    check()
    const t = window.setInterval(check, 2000)
    problemListeners.add(check)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => {
      live = false
      window.clearInterval(t)
      problemListeners.delete(check)
      window.removeEventListener('online', check)
      window.removeEventListener('offline', check)
    }
  }, [universeId, enabled])
  return c
}

// ---------------- diagnostics ----------------

/**
 * A plain-text report of this device's sync state (no content, no keys), for "Copy diagnostics":
 * what's queued, what was refused, and the last problem.
 */
export async function diagnostics(appVersion: string, official: boolean) {
  const lines: string[] = []
  const [{ user_version }] = await sql().select<{ user_version: number }>('PRAGMA user_version')
  lines.push(`Providence ${appVersion}${official ? '' : ' (local build)'} · database v${user_version}`)
  lines.push(`Signed in: ${userId ? `yes (${userId.slice(0, 8)}…)` : 'no'} · server sync level: ${serverLevel ?? 'not checked yet'}`)
  const shared = await sql().select<{ universe_id: string; role: string; name: string | null }>(
    'SELECT s.universe_id, s.role, u.name FROM _shared s LEFT JOIN universes u ON u.id = s.universe_id',
  )
  if (!shared.length) lines.push('No shared universes on this device.')
  for (const s of shared) {
    const q = await sql().select<{ tbl: string; n: number; oldest: number }>(
      'SELECT tbl, count(*) AS n, min(seq) AS oldest FROM _changes WHERE universe_id = ? GROUP BY tbl',
      [s.universe_id],
    )
    const unsent = await sql().select<{ tbl: string; n: number }>('SELECT tbl, count(*) AS n FROM _unsent WHERE universe_id = ? GROUP BY tbl', [s.universe_id])
    lines.push('')
    lines.push(`${s.name ?? '(missing locally)'} [${s.universe_id.slice(0, 8)}…] role: ${s.role}`)
    lines.push(`  waiting to upload: ${q.length ? q.map((r) => `${r.tbl} ${r.n}`).join(', ') : 'nothing'}`)
    lines.push(`  refused by the server (kept here): ${unsent.length ? unsent.map((r) => `${r.tbl} ${r.n}`).join(', ') : 'none'}`)
    lines.push(`  live updates: ${liveStatus.get(s.universe_id) ?? 'not open'}`)
    const room = roomStatus.get(s.universe_id)
    lines.push(
      `  presence (avatars, cursors): ${room ? `${room.state}${room.error ? ` (${room.error})` : ''}, you're ${room.lastAnnounce === 'ok' ? 'visible' : `not visible yet (${room.lastAnnounce ?? 'not announced'})`}, ${room.peers} other ${room.peers === 1 ? 'person' : 'people'} here` : 'not open'}`,
    )
  }
  lines.push('')
  lines.push(`Last upload: ${lastUpload ? `${lastUpload.rows} change(s) in ${lastUpload.ms} ms at ${lastUpload.at}` : 'none this session'}`)
  if (arrivals.length) {
    const sorted = [...arrivals].sort((a, b) => a - b)
    lines.push(`Others' changes arrived after (ms, last ${sorted.length}; includes clock difference): median ${sorted[Math.floor(sorted.length / 2)]}, slowest ${sorted.at(-1)}`)
  }
  lines.push(`Upload problem: ${uploadProblem ?? 'none'}`)
  if (skippedList.length) lines.push(`Skipped this session:\n  ${skippedList.join('\n  ')}`)
  return lines.join('\n')
}

// ---------------- sharing ----------------

/** Puts a local universe online: creates it in Supabase (you become owner) and uploads everything. */
export async function shareUniverse(universeId: string, name: string) {
  if (!userId) throw new Error('Sign in first.')
  const { error } = await supabase.from('pv_universes').insert({ id: universeId, name, owner: userId })
  if (error && error.code !== '23505') throw error // 23505 = already shared
  await sql().execute("INSERT INTO _shared (universe_id, role) VALUES (?, 'owner') ON CONFLICT (universe_id) DO NOTHING", [universeId])
  const data = await db().exportUniverse(universeId)
  const level = await syncLevel()
  const rows: Row[] = []
  for (const t of SYNC_TABLES) {
    for (const row of data.tables[t.tbl] ?? []) {
      const key = syncKey(t.tbl, row)
      rows.push({ universe_id: universeId, tbl: t.tbl, key, data: row, updated_by: userId, ...(level >= 2 ? { client_version: APP_VERSION } : {}) })
    }
  }
  for (const batch of sizedBatches(rows)) {
    const { error: e } = await supabase.from('pv_rows').upsert(batch)
    if (e) throw e
  }
  for (const r of rows) await setSynced(universeId, String(r.tbl), String(r.key), hashRow(r.data as Row))
  refresh()
}

/** Stops syncing a universe on this device (the local copy stays as a private universe). */
export async function forgetShared(universeId: string) {
  channels.get(universeId)?.unsubscribe()
  channels.delete(universeId)
  await sql().execute('DELETE FROM _shared WHERE universe_id = ?', [universeId])
  await sql().execute('DELETE FROM _changes WHERE universe_id = ?', [universeId])
  await sql().execute('DELETE FROM _unsent WHERE universe_id = ?', [universeId])
  refresh()
}
