import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { sql } from '../data'
import { supabase } from './client'
import type { RoomEvent } from './presence'

type Room = {
  channel: unknown
  listen: (event: RoomEvent, fn: (p: Record<string, unknown>) => void) => () => void
  send: (event: RoomEvent, payload: Record<string, unknown>) => void
}

const toB64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))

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
  readonly channel: unknown
  private stops: (() => void)[] = []
  private saveTimer: number | undefined
  private localTimer: number | undefined
  private serverAt: string | null = null
  private universeId: string
  private name: string
  private room: Room

  constructor(room: Room, universeId: string, name: string) {
    this.room = room
    this.channel = room.channel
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
      // Someone opened the doc: send them what they're missing, plus our cursor.
      room.listen('y-sync', (p) => {
        if (p.doc !== name) return
        const diff = Y.encodeStateAsUpdate(this.doc, fromB64(p.sv as string))
        if (diff.length > 2) room.send('y-update', { doc: name, u: toB64(diff) })
        if (this.awareness.getLocalState()) room.send('y-aw', { doc: name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
      }),
    )

    this.synced = (async () => {
      const local = await this.readLocal()
      if (local) {
        Y.applyUpdate(this.doc, fromB64(local.state), this)
        this.hadState = true
        this.serverAt = local.server_at
      }
      // Ask people who have it open for anything we're missing (cheap, and instant).
      room.send('y-sync', { doc: name, sv: toB64(Y.encodeStateVector(this.doc)) })
      if (local) {
        // Show the local copy now; bring in a newer saved version in the background if there is one.
        this.refreshFromServer().catch(() => {})
      } else {
        await this.refreshFromServer().catch(() => {})
        await new Promise((r) => setTimeout(r, 700)) // give peers a moment to answer
      }
      this.ready = true
      return this.hadState
    })()
  }

  /** Downloads the saved document only if the server has a newer version than ours. */
  private async refreshFromServer() {
    const { data: meta } = await supabase.from('pv_ydocs').select('updated_at').match({ universe_id: this.universeId, doc: this.name }).maybeSingle()
    const at = (meta as { updated_at?: string } | null)?.updated_at
    if (!at || (this.serverAt && at <= this.serverAt)) return
    const { data } = await supabase.from('pv_ydocs').select('state, updated_at').match({ universe_id: this.universeId, doc: this.name }).maybeSingle()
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
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.save(), 1500)
  }

  async save() {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const at = new Date().toISOString()
    const { error } = await supabase.from('pv_ydocs').upsert({ universe_id: this.universeId, doc: this.name, state: toB64(Y.encodeStateAsUpdate(this.doc)), updated_at: at })
    if (!error) this.serverAt = at
    await this.writeLocal()
  }

  /** Leaving the entry: stop showing our cursor there; keep the document ready for next time. */
  park() {
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'leave')
    this.room.send('y-aw', { doc: this.name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
    if (this.saveTimer) void this.save()
    else if (this.localTimer) void this.writeLocal()
  }

  /** Coming back to the entry: let our cursor be shown again. */
  resume() {
    if (!this.awareness.getLocalState()) this.awareness.setLocalState({})
  }

  destroy() {
    this.stops.forEach((s) => s())
    this.park()
    clearTimeout(this.localTimer)
    this.awareness.destroy()
    this.doc.destroy()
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
    if (p.channel !== room.channel) {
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
