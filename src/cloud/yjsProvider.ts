import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { sql } from '../data'
import { supabase } from './client'
import type { RoomEvent } from './presence'

type Room = {
  id: string | null
  listen: (event: RoomEvent, fn: (p: Record<string, unknown>) => void) => () => void
  send: (event: RoomEvent, payload: Record<string, unknown>) => void
  onConnect: (fn: () => void) => () => void
}

const toB64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))
/** Same moment? (The server and this app may write the same time in different formats.) */
const sameTime = (a: string | null, b: string | null) => !!a && !!b && Date.parse(a) === Date.parse(b)

/**
 * Connects a Yjs document (one entry's description) to the universe's realtime room, so several
 * people can type in it at once. Updates and cursor positions ("awareness") travel as broadcasts;
 * the merged document is saved to `pv_ydocs` for people who open it later.
 *
 * A copy is also kept on this device (`_ydocs`), so opening an entry is instant: the local copy
 * loads first, then only the server's "last saved" time is checked, and the document is
 * downloaded only if someone saved a newer version. Peers editing right now send what's missing.
 */
export class RoomYProvider {
  doc = new Y.Doc()
  awareness = new Awareness(this.doc)
  /** True once the document is ready to show (local copy loaded, or the server/peers asked). */
  synced: Promise<boolean>
  ready = false
  /** Whether a stored or peer state existed (false = this is a brand-new shared document). */
  hadState = false
  /** The room this document talks through (a new room, e.g. after leaving the universe, starts over). */
  readonly roomId: string | null
  private stops: (() => void)[] = []
  private saveTimer: number | undefined
  private localTimer: number | undefined
  private serverAt: string | null = null
  /** Edits not yet in the saved copy. */
  private unsaved = false
  private saving = false
  private saveAgain = false
  /** True while the saved copy can't be reached and there's nothing on this device yet. */
  offline = false
  private universeId: string
  private name: string
  private room: Room

  constructor(room: Room, universeId: string, name: string) {
    this.room = room
    this.roomId = room.id
    this.universeId = universeId
    this.name = name

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      this.hadState = true
      this.scheduleLocal()
      if (origin === this) return // came from the network or the local copy
      room.send('y-update', { doc: name, u: toB64(update) })
      this.scheduleSave()
    })
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === this) return
      room.send('y-aw', { doc: name, u: toB64(encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed])) })
    })
    this.stops.push(
      room.listen('y-update', (p) => {
        if (p.doc !== name) return
        this.hadState = true
        Y.applyUpdate(this.doc, fromB64(p.u as string), this)
      }),
      room.listen('y-aw', (p) => {
        if (p.doc === name) applyAwarenessUpdate(this.awareness, fromB64(p.u as string), this)
      }),
      // Someone opened the doc (or reconnected): send them what they're missing, plus our cursor,
      // and if they asked, tell them what we have so they can send us what *we're* missing
      // (e.g. what they typed while they were offline).
      room.listen('y-sync', (p) => {
        if (p.doc !== name) return
        const diff = Y.encodeStateAsUpdate(this.doc, fromB64(p.sv as string))
        if (diff.length > 2) room.send('y-update', { doc: name, u: toB64(diff) })
        if (p.ask) room.send('y-sync', { doc: name, sv: toB64(Y.encodeStateVector(this.doc)) })
        if (this.awareness.getLocalState()) room.send('y-aw', { doc: name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
      }),
      // Back online: catch up both ways, and make sure the saved copy has everything.
      room.onConnect(() => {
        room.send('y-sync', { doc: name, sv: toB64(Y.encodeStateVector(this.doc)), ask: true })
        if (this.unsaved) this.scheduleSave()
      }),
    )

    this.synced = (async () => {
      const local = await this.readLocal()
      if (local) {
        Y.applyUpdate(this.doc, fromB64(local.state), this)
        this.hadState = true
        this.serverAt = local.server_at
      }
      // Ask people who have it open for anything we're missing (cheap, and instant), and offer ours.
      room.send('y-sync', { doc: name, sv: toB64(Y.encodeStateVector(this.doc)), ask: true })
      if (local) {
        // Show the local copy now; bring in a newer saved version in the background if there is one.
        this.refreshFromServer().catch(() => {})
      } else {
        // Nothing on this device: we must know what the server has before showing (and maybe
        // seeding) the document, or a fresh copy could be started next to the real one.
        for (let wait = 1000; ; wait = Math.min(wait * 2, 15_000)) {
          try {
            await this.refreshFromServer()
            break
          } catch {
            this.offline = true
            await new Promise((r) => setTimeout(r, wait))
          }
        }
        this.offline = false
        await new Promise((r) => setTimeout(r, 700)) // give peers a moment to answer
      }
      this.ready = true
      return this.hadState
    })()
  }

  /**
   * Downloads the saved document if it changed since we last saw it, and merges it in (merging never
   * loses anyone's edits). Compares the saved time for equality only: computers' clocks differ,
   * so "older/newer" between them can't be trusted. Throws if the server can't be reached.
   */
  private async refreshFromServer() {
    const key = { universe_id: this.universeId, doc: this.name }
    const meta = await supabase.from('pv_ydocs').select('updated_at').match(key).maybeSingle()
    if (meta.error) throw meta.error
    const at = (meta.data as { updated_at?: string } | null)?.updated_at
    if (!at) return void (this.serverAt = null) // nothing saved (any more): the next save creates it
    if (sameTime(at, this.serverAt)) return
    const { data, error } = await supabase.from('pv_ydocs').select('state, updated_at').match(key).maybeSingle()
    if (error) throw error
    const row = data as { state?: string; updated_at?: string } | null
    if (!row?.state) return
    Y.applyUpdate(this.doc, fromB64(row.state), this) // merging is safe whatever order things arrive in
    this.hadState = true
    this.serverAt = row.updated_at ?? at
    this.scheduleLocal()
  }

  private async readLocal() {
    try {
      const r = await sql().select<{ state: string; server_at: string | null }>('SELECT state, server_at FROM _ydocs WHERE universe_id = ? AND doc = ?', [this.universeId, this.name])
      return r[0] ?? null
    } catch {
      return null // older database without the table
    }
  }

  /** Keeps this device's copy up to date (debounced). */
  private scheduleLocal() {
    clearTimeout(this.localTimer)
    this.localTimer = window.setTimeout(() => void this.writeLocal(), 1000)
  }
  private async writeLocal() {
    clearTimeout(this.localTimer)
    this.localTimer = undefined
    await sql()
      .execute(
        'INSERT INTO _ydocs (universe_id, doc, state, server_at) VALUES (?, ?, ?, ?) ON CONFLICT (universe_id, doc) DO UPDATE SET state = excluded.state, server_at = excluded.server_at',
        [this.universeId, this.name, toB64(Y.encodeStateAsUpdate(this.doc)), this.serverAt],
      )
      .catch(() => {})
  }

  private scheduleSave() {
    this.unsaved = true
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.save(), 1500)
  }

  /**
   * Saves the document for people who open it later. Others may have saved edits this copy never
   * received (e.g. while it was disconnected), so their saved copy is merged in first, and the write
   * only goes through if nobody saved in between (otherwise: merge again and retry). A plain
   * overwrite would erase their edits from the saved copy.
   */
  async save() {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    if (this.saving) return void (this.saveAgain = true)
    this.saving = true
    const key = { universe_id: this.universeId, doc: this.name }
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        await this.refreshFromServer()
        const state = toB64(Y.encodeStateAsUpdate(this.doc))
        const at = new Date().toISOString()
        const res = this.serverAt
          ? await supabase.from('pv_ydocs').update({ state, updated_at: at }).match(key).eq('updated_at', this.serverAt).select('updated_at')
          : await supabase.from('pv_ydocs').insert({ ...key, state, updated_at: at }).select('updated_at')
        if (res.error && res.error.code !== '23505') throw res.error // 23505: someone created it first
        const saved = (res.data as { updated_at: string }[] | null)?.[0]
        if (saved) {
          this.serverAt = saved.updated_at
          this.unsaved = false
          break
        }
        // Someone saved in between: go round again (their version gets merged in).
      }
    } catch (e) {
      console.warn('[yjs] save failed, will retry', e)
      this.saveTimer = window.setTimeout(() => void this.save(), 5000)
    } finally {
      this.saving = false
    }
    await this.writeLocal()
    if (this.saveAgain) (this.saveAgain = false), void this.save()
  }

  /** Leaving the entry: stop showing our cursor there; keep the document ready for next time. */
  park(): Promise<void> {
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'leave')
    this.room.send('y-aw', { doc: this.name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
    if (this.saveTimer || this.unsaved) return this.save()
    if (this.localTimer) return this.writeLocal()
    return Promise.resolve()
  }

  /** Coming back to the entry: let our cursor be shown again. */
  resume() {
    if (!this.awareness.getLocalState()) this.awareness.setLocalState({})
  }

  destroy() {
    this.stops.forEach((s) => s())
    const saving = this.park()
    clearTimeout(this.localTimer)
    this.awareness.destroy()
    // Finish saving (it reads the document) before letting it go.
    void saving.catch(() => {}).finally(() => this.doc.destroy())
  }
}

// ---------------- keeping opened documents ready ----------------

const KEEP = 25
const open = new Map<string, RoomYProvider>()

/**
 * The live document for one description, reused while the app runs (most recently used 25), so
 * going back to an entry is instant. A new room connection (reconnect, other universe) starts over.
 */
export function getRoomDoc(room: Room, universeId: string, name: string): RoomYProvider {
  for (const [k, p] of open) {
    if (p.roomId !== room.id) {
      p.destroy()
      open.delete(k)
    }
  }
  const key = `${universeId}|${name}`
  let p = open.get(key)
  if (p) open.delete(key) // re-insert as most recent
  else p = new RoomYProvider(room, universeId, name)
  open.set(key, p)
  while (open.size > KEEP) {
    const [oldKey, old] = open.entries().next().value as [string, RoomYProvider]
    old.destroy()
    open.delete(oldKey)
  }
  return p
}
