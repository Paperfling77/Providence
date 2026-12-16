// @vitest-environment jsdom
/** Shared descriptions open from this device's copy, and download only when the server has newer. */
import initSqlJs from 'sql.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { Sql } from '../data/sqlStore'

const server = { state: null as string | null, at: null as string | null, stateFetches: 0, beforeWrite: null as null | (() => void) }
vi.mock('./client', () => ({
  supabase: {
    from: () => {
      let cols = ''
      let mode: 'select' | 'update' | 'insert' = 'select'
      let row: { state: string; updated_at: string } = { state: '', updated_at: '' }
      const eqs: Record<string, string> = {}
      // Writes behave like the real table: an update only matches if updated_at is still the one we saw.
      const write = async () => {
        server.beforeWrite?.()
        server.beforeWrite = null
        if (mode === 'insert' && server.at) return { data: null, error: { code: '23505' } }
        if (mode === 'update' && !(server.at && Date.parse(server.at) === Date.parse(eqs.updated_at))) return { data: [], error: null }
        Object.assign(server, { state: row.state, at: row.updated_at })
        return { data: [{ updated_at: server.at }], error: null }
      }
      const q = {
        select: (c: string) => (mode === 'select' ? ((cols = c), q) : write()),
        match: () => q,
        eq: (c: string, v: string) => ((eqs[c] = v), q),
        update: (r: typeof row) => ((mode = 'update'), (row = r), q),
        insert: (r: typeof row) => ((mode = 'insert'), (row = r), q),
        maybeSingle: async () => {
          if (cols.includes('state')) server.stateFetches++
          return { data: server.at ? { state: server.state, updated_at: server.at } : null, error: null }
        },
      }
      return q
    },
  },
}))
let runner: Sql
vi.mock('../data', () => ({ sql: () => runner }))

const SQL = await initSqlJs()
const { RoomYProvider } = await import('./yjsProvider')
const room = () => ({ id: 'r', listen: () => () => {}, send: () => {}, onConnect: () => () => {} })

/** A pretend live connection between devices, which can be cut and restored. */
function liveBus() {
  type Fn = (p: Record<string, unknown>) => void
  const devices: { up: boolean; on: Map<string, Set<Fn>>; connect: Set<() => void> }[] = []
  return () => {
    const me = { up: true, on: new Map<string, Set<Fn>>(), connect: new Set<() => void>() }
    devices.push(me)
    return {
      room: {
        id: 'r',
        listen: (ev: string, fn: Fn) => {
          if (!me.on.has(ev)) me.on.set(ev, new Set())
          me.on.get(ev)!.add(fn)
          return () => void me.on.get(ev)?.delete(fn)
        },
        send: (ev: string, p: Record<string, unknown>) => {
          if (!me.up) return // dropped, like a broadcast while disconnected
          for (const d of devices) if (d !== me && d.up) queueMicrotask(() => d.on.get(ev)?.forEach((fn) => fn(structuredClone(p))))
        },
        onConnect: (fn: () => void) => (me.connect.add(fn), () => void me.connect.delete(fn)),
      },
      setUp(up: boolean) {
        me.up = up
        if (up) me.connect.forEach((fn) => fn())
      },
    }
  }
}
const settle = () => new Promise((r) => setTimeout(r, 30))
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const text = (p: InstanceType<typeof RoomYProvider>) => p.doc.getText('t').toString()

beforeEach(async () => {
  const db = new SQL.Database()
  db.run('CREATE TABLE _ydocs (universe_id TEXT NOT NULL, doc TEXT NOT NULL, state TEXT NOT NULL, server_at TEXT, PRIMARY KEY (universe_id, doc))')
  runner = {
    select: async (q, p = []) => {
      const st = db.prepare(q)
      st.bind(p as never)
      const out: never[] = []
      while (st.step()) out.push(st.getAsObject() as never)
      st.free()
      return out
    },
    execute: async (q, p = []) => void db.run(q, p as never),
  }
  const d = new Y.Doc()
  d.getText('t').insert(0, 'from server')
  Object.assign(server, { state: b64(Y.encodeStateAsUpdate(d)), at: '2026-01-01T00:00:00.000Z', stateFetches: 0 })
})

describe('shared description documents', () => {
  it('downloads the first time, then reopens from this device without downloading', async () => {
    const first = new RoomYProvider(room(), 'u', 'body:e')
    await first.synced
    expect(text(first)).toBe('from server')
    expect(server.stateFetches).toBe(1)
    first.destroy() // writes the local copy
    await new Promise((r) => setTimeout(r, 20))

    const again = new RoomYProvider(room(), 'u', 'body:e')
    const t0 = performance.now()
    await again.synced
    expect(performance.now() - t0).toBeLessThan(300) // no waiting for the server or peers
    expect(text(again)).toBe('from server')
    await new Promise((r) => setTimeout(r, 20))
    expect(server.stateFetches).toBe(1) // only the tiny "last saved" check, no download
  })

  it('downloads again only when someone saved a newer version', async () => {
    const first = new RoomYProvider(room(), 'u', 'body:e')
    await first.synced
    first.destroy()
    await new Promise((r) => setTimeout(r, 20))
    // Someone else saves a newer version.
    const other = new Y.Doc()
    Y.applyUpdate(other, Uint8Array.from(atob(server.state!), (c) => c.charCodeAt(0)))
    other.getText('t').insert(0, 'edited ')
    Object.assign(server, { state: b64(Y.encodeStateAsUpdate(other)), at: '2026-01-02T00:00:00.000Z' })

    const again = new RoomYProvider(room(), 'u', 'body:e')
    await again.synced
    await new Promise((r) => setTimeout(r, 50)) // the newer version arrives in the background
    expect(server.stateFetches).toBe(2)
    expect(text(again)).toBe('edited from server')
  })

  // Each "device" below uses its own universe id so it gets its own local copy; the fake server
  // holds one document for all of them.

  it("saving never erases someone else's saved edits, even ones this copy never received", async () => {
    const a = new RoomYProvider(room(), 'device-a', 'body:e')
    const b = new RoomYProvider(room(), 'device-b', 'body:e')
    await Promise.all([a.synced, b.synced])
    a.doc.getText('t').insert(0, 'A ')
    await a.save()
    b.doc.getText('t').insert(b.doc.getText('t').length, ' B') // b never got A's edit live
    await b.save()
    const later = new RoomYProvider(room(), 'device-c', 'body:e')
    await later.synced
    expect(text(later)).toBe('A from server B')
    expect(text(b)).toBe('A from server B') // and b now shows A's edit too
  })

  it('merges and retries when someone saves at the same moment', async () => {
    const a = new RoomYProvider(room(), 'race-a', 'body:e')
    await a.synced
    a.doc.getText('t').insert(0, 'mine ')
    server.beforeWrite = () => {
      // Another device's save lands between a's check and a's write.
      const other = new Y.Doc()
      Y.applyUpdate(other, Uint8Array.from(atob(server.state!), (c) => c.charCodeAt(0)))
      other.getText('t').insert(other.getText('t').length, ' theirs')
      Object.assign(server, { state: b64(Y.encodeStateAsUpdate(other)), at: '2026-01-03T00:00:00.000Z' })
    }
    await a.save()
    const later = new RoomYProvider(room(), 'race-c', 'body:e')
    await later.synced
    expect(text(later)).toBe('mine from server theirs')
  })

  it('catches up both ways after a dropped connection', async () => {
    const join = liveBus()
    const da = join()
    const db = join()
    const a = new RoomYProvider(da.room, 'drop-a', 'body:e')
    const b = new RoomYProvider(db.room, 'drop-b', 'body:e')
    await Promise.all([a.synced, b.synced])
    a.doc.getText('t').insert(0, 'live ')
    await settle()
    expect(text(b)).toBe('live from server') // normally edits travel live
    db.setUp(false)
    b.doc.getText('t').insert(b.doc.getText('t').length, ' (typed offline)')
    a.doc.getText('t').insert(0, 'meanwhile ')
    await settle()
    expect(text(b)).not.toContain('meanwhile')
    db.setUp(true) // reconnected
    await settle()
    expect(text(a)).toBe('meanwhile live from server (typed offline)')
    expect(text(b)).toBe('meanwhile live from server (typed offline)')
  })
})
