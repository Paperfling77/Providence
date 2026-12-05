import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { supabase } from './client'
import type { RoomEvent } from './presence'

type Room = {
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
 * the merged document is also saved to `pv_ydocs` so people who open it later start from it.
 */
export class RoomYProvider {
  doc = new Y.Doc()
  awareness = new Awareness(this.doc)
  /** True once stored state has loaded and peers have had a moment to send theirs. */
  synced: Promise<boolean>
  /** Whether a stored or peer state existed (false = this is a brand-new shared document). */
  private hadState = false
  private stops: (() => void)[] = []
  private saveTimer: number | undefined
  private universeId: string
  private name: string
  private room: Room

  constructor(room: Room, universeId: string, name: string) {
    this.room = room
    this.universeId = universeId
    this.name = name

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === this) return // came from the network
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
        room.send('y-aw', { doc: name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
      }),
    )

    this.synced = (async () => {
      const { data } = await supabase.from('pv_ydocs').select('state').match({ universe_id: universeId, doc: name }).maybeSingle()
      if (data?.state) {
        this.hadState = true
        Y.applyUpdate(this.doc, fromB64(data.state), this)
      }
      room.send('y-sync', { doc: name, sv: toB64(Y.encodeStateVector(this.doc)) })
      await new Promise((r) => setTimeout(r, 700))
      return this.hadState
    })()
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.save(), 1500)
  }

  async save() {
    clearTimeout(this.saveTimer)
    await supabase.from('pv_ydocs').upsert({ universe_id: this.universeId, doc: this.name, state: toB64(Y.encodeStateAsUpdate(this.doc)), updated_at: new Date().toISOString() })
  }

  destroy() {
    this.stops.forEach((s) => s())
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'leave')
    this.room.send('y-aw', { doc: this.name, u: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
    if (this.saveTimer) this.save()
    this.awareness.destroy()
    this.doc.destroy()
  }
}
