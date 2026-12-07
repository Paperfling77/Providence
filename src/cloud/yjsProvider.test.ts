// @vitest-environment jsdom
/** Shared descriptions open from this device's copy, and download only when the server has newer. */
import initSqlJs from 'sql.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import type { Sql } from '../data/sqlStore'

const server = { state: null as string | null, at: null as string | null, stateFetches: 0 }
vi.mock('./client', () => ({
  supabase: {
    from: () => {
      let cols = ''
      const q = {
        select: (c: string) => ((cols = c), q),
        match: () => q,
        maybeSingle: async () => {
          if (cols.includes('state')) server.stateFetches++
          return { data: server.at ? { state: server.state, updated_at: server.at } : null, error: null }
        },
        upsert: async (r: { state: string; updated_at: string }) => ((server.state = r.state), (server.at = r.updated_at), { error: null }),
      }
      return q
    },
  },
}))
let runner: Sql
vi.mock('../data', () => ({ sql: () => runner }))

const SQL = await initSqlJs()
const { RoomYProvider } = await import('./yjsProvider')
const room = () => ({ channel: {}, listen: () => () => {}, send: () => {} })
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
})
