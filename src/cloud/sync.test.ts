// @vitest-environment jsdom
/**
 * Sync engine tests: a real SQLite database (sql.js) on this side, and a small in-memory stand-in
 * for the Supabase server that behaves like supabase/schema.sql (rows merged per column, the
 * version check). "The friend" is simulated by writing rows to the fake server directly.
 */
import initSqlJs from 'sql.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SqlStore, type Sql } from '../data/sqlStore'

// ---------------- fake server ----------------

type Row = Record<string, unknown>
type ServerRow = { universe_id: string; tbl: string; key: string; data: Row; updated_by?: string }

const server = {
  rows: new Map<string, ServerRow>(),
  /** Make the next upserts fail: 'transient' = no answer, number = HTTP status. */
  failUpsert: null as null | 'transient' | 'full' | number,
  /** Refuse upserts for rows whose key is in this set (400). */
  refuseKeys: new Set<string>(),
  upserts: [] as ServerRow[],
}
const sk = (r: { universe_id: string; tbl: string; key: string }) => `${r.universe_id}|${r.tbl}|${r.key}`

function query(table: string) {
  const filters: [string, string, unknown][] = []
  let order: string[] = []
  let range: [number, number] | null = null
  let mode: 'select' | 'delete' = 'select'
  const run = () => {
    if (table !== 'pv_rows') return { data: [], error: null, status: 200 }
    let list = [...server.rows.values()].filter((r) =>
      filters.every(([op, col, v]) => (op === 'eq' ? (r as Row)[col] === v : (v as unknown[]).includes((r as Row)[col]))),
    )
    if (mode === 'delete') {
      for (const r of list) server.rows.delete(sk(r))
      return { data: null, error: null, status: 204 }
    }
    if (order.length) list.sort((a, b) => order.map((c) => String((a as Row)[c]).localeCompare(String((b as Row)[c]))).find((x) => x) ?? 0)
    else list.reverse() // no fixed order: prove the code doesn't rely on one
    if (range) list = list.slice(range[0], range[1] + 1)
    return { data: list.map((r) => ({ ...r })), error: null, status: 200 }
  }
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => (filters.push(['eq', col, v]), q),
    in: (col: string, v: unknown[]) => (filters.push(['in', col, v]), q),
    order: (col: string) => (order.push(col), q),
    range: (a: number, b: number) => ((range = [a, b]), q),
    match: (o: Row) => {
      for (const [k, v] of Object.entries(o)) filters.push(['eq', k, v])
      return q
    },
    delete: () => ((mode = 'delete'), q),
    update: () => q,
    insert: async () => ({ error: null, status: 201 }),
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: async (input: ServerRow | ServerRow[]) => {
      if (table !== 'pv_rows') return { error: null, status: 201 }
      if (server.failUpsert === 'transient') return { error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }
      if (server.failUpsert === 'full') return { error: { message: 'storage full', code: 'PV002' }, status: 400 }
      if (typeof server.failUpsert === 'number') return { error: { message: 'Payload too large', code: '' }, status: server.failUpsert }
      const list = Array.isArray(input) ? input : [input]
      if (list.some((r) => server.refuseKeys.has(r.key))) return { error: { message: 'refused', code: '22P02' }, status: 400 }
      for (const r of list) {
        const old = server.rows.get(sk(r))
        server.rows.set(sk(r), { ...r, data: { ...(old?.data ?? {}), ...r.data } }) // old.data || new.data
        server.upserts.push(r)
      }
      return { error: null, status: 201 }
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  }
  return q
}

vi.mock('./client', () => ({
  supabase: {
    from: (t: string) => query(t),
    rpc: async (name: string) => (name === 'pv_sync_level' ? { data: 2, error: null } : { data: null, error: null }),
    channel: () => {
      // A stand-in live channel: tests trigger its handlers directly.
      const ch = {
        on(type: string, filter: { event: string }, fn: (p: unknown) => void) {
          live.handlers.push({ type, event: filter.event, fn })
          return ch
        },
        subscribe(cb?: (s: string) => void) {
          cb?.('SUBSCRIBED')
          return ch
        },
        unsubscribe() {},
        send: async (m: unknown) => (live.sent.push(m), 'ok'),
      }
      return ch
    },
  },
}))

const live = { handlers: [] as { type: string; event: string; fn: (p: unknown) => void }[], sent: [] as unknown[] }
const fire = (type: string, event: string, p: unknown) => live.handlers.filter((h) => h.type === type && (h.event === event || h.event === '*')).forEach((h) => h.fn(p))
const settle = () => new Promise((r) => setTimeout(r, 50))

// ---------------- local database ----------------

let store: SqlStore
let runner: Sql
vi.mock('../data', () => ({
  db: () => store,
  sql: () => runner,
  refresh: () => {},
  onLocalWrite: () => () => {},
}))
vi.mock('../updates', () => ({ APP_VERSION: '9.9.9' }))

const sync = await import('./sync')
const SQL = await initSqlJs()

async function freshStore() {
  const db = new SQL.Database()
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
  store = new SqlStore(runner, () => {})
  await store.migrate()
}

async function sharedUniverse() {
  const u = await store.createUniverse({ name: 'Test', description: '', icon: 'globe' })
  sync.setSyncUser('me')
  await sync.shareUniverse(u.id, u.name)
  return u.id
}
const pending = async () => ((await runner.select<{ n: number }>('SELECT count(*) AS n FROM _changes'))[0].n)
const online = (uni: string, tbl: string, key: string) => server.rows.get(`${uni}|${tbl}|${key}`)?.data

beforeEach(async () => {
  live.handlers = []
  live.sent = []
  server.rows.clear()
  server.upserts = []
  server.failUpsert = null
  server.refuseKeys.clear()
  await freshStore()
})

// ---------------- tests ----------------

describe('local change log', () => {
  it('logs changes to shared universes only', async () => {
    const priv = await store.createUniverse({ name: 'Private', description: '', icon: 'globe' })
    await store.createEntry(priv.id, [], 'Hidden')
    expect(await pending()).toBe(0)
    const uni = await sharedUniverse()
    await store.createEntry(uni, [], 'Ana')
    expect(await pending()).toBeGreaterThan(0)
  })

  it('mutes only the row being applied, not your other edits', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'A')
    await runner.execute('DELETE FROM _changes')
    await runner.execute("INSERT INTO _applying (tbl, key) VALUES ('entries', ?)", [a.id])
    await runner.execute("UPDATE entries SET summary = 'remote' WHERE id = ?", [a.id])
    expect(await pending()).toBe(0)
    const b = await store.createEntry(uni, [], 'B')
    const logged = await runner.select<{ key: string }>("SELECT key FROM _changes WHERE tbl = 'entries'")
    expect(logged.map((r) => r.key)).toContain(b.id)
  })
})

describe('uploading', () => {
  it('shares a universe with Web positions (each gets its own key)', async () => {
    const u = await store.createUniverse({ name: 'Webby', description: '', icon: 'globe' })
    const a = await store.createEntry(u.id, [], 'A')
    const b = await store.createEntry(u.id, [], 'B')
    await store.saveWebPositions(u.id, [
      { entryId: a.id, x: 1, y: 2 },
      { entryId: b.id, x: 3, y: 4 },
    ])
    sync.setSyncUser('me')
    await sync.shareUniverse(u.id, u.name)
    expect(online(u.id, 'web_positions', a.id)).toBeTruthy()
    expect(online(u.id, 'web_positions', b.id)).toBeTruthy()
  })

  it('uploads Web position changes (keyed by entry, not id)', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'A')
    await sync.flush()
    await store.saveWebPositions(uni, [{ entryId: a.id, x: 10, y: 20 }])
    await sync.flush()
    expect(online(uni, 'web_positions', a.id)).toMatchObject({ x: 10, y: 20 })
    expect(await pending()).toBe(0)
  })

  it('sends only changed columns, so a friend’s new image survives your rename', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    // The friend adds an image (lands on the server).
    const row = online(uni, 'entries', a.id)!
    server.rows.set(`${uni}|entries|${a.id}`, { universe_id: uni, tbl: 'entries', key: a.id, data: { ...row, image: 'data:image/png;base64,FRIEND' } })
    // Meanwhile you rename it.
    await store.updateEntry(a.id, { name: 'Ana Vel' })
    await sync.flush()
    expect(online(uni, 'entries', a.id)).toMatchObject({ name: 'Ana Vel', image: 'data:image/png;base64,FRIEND' })
    const last = server.upserts.at(-1)!
    expect(Object.keys(last.data)).not.toContain('image')
  })

  it('sends the whole row when it was deleted online meanwhile', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    server.rows.delete(`${uni}|entries|${a.id}`) // the friend deleted it
    await store.updateEntry(a.id, { summary: 'edited offline' })
    await sync.flush()
    expect(online(uni, 'entries', a.id)).toMatchObject({ name: 'Ana', summary: 'edited offline' })
  })

  it('keeps changes queued on connection trouble', async () => {
    const uni = await sharedUniverse()
    await store.createEntry(uni, [], 'Ana')
    server.failUpsert = 'transient'
    await sync.flush()
    expect(await pending()).toBeGreaterThan(0)
  })

  it('skips a refused row without blocking others, and keeps it locally', async () => {
    const uni = await sharedUniverse()
    const bad = await store.createEntry(uni, [], 'Bad')
    const good = await store.createEntry(uni, [], 'Good')
    server.refuseKeys.add(bad.id)
    await sync.flush()
    expect(online(uni, 'entries', good.id)).toBeTruthy()
    expect(online(uni, 'entries', bad.id)).toBeFalsy()
    expect(await pending()).toBe(0)
    // A download must not delete the refused (never uploaded) entry.
    server.refuseKeys.add(bad.id)
    await sync.pullUniverse(uni, 'owner')
    expect(await store.getEntry(bad.id)).toBeTruthy()
    // Once the server accepts it, it goes up on the next open.
    server.refuseKeys.clear()
    await sync.pullUniverse(uni, 'owner')
    expect(online(uni, 'entries', bad.id)).toBeTruthy()
  })

  it('keeps uploads waiting while storage is full, but still sends deletions', async () => {
    const uni = await sharedUniverse()
    const old = await store.createEntry(uni, [], 'Old')
    await sync.flush()
    server.failUpsert = 'full'
    const fresh = await store.createEntry(uni, [], 'New')
    await store.deleteEntry(old.id)
    await sync.flush()
    expect(online(uni, 'entries', old.id)).toBeFalsy() // the deletion made room
    expect(online(uni, 'entries', fresh.id)).toBeFalsy()
    expect(await pending()).toBeGreaterThan(0) // waiting, not skipped
    server.failUpsert = null
    await sync.flush()
    expect(online(uni, 'entries', fresh.id)).toMatchObject({ name: 'New' })
  })

  it('treats 413 Too Large as a refused row, not as connection trouble', async () => {
    const uni = await sharedUniverse()
    await store.createEntry(uni, [], 'Huge')
    server.failUpsert = 413
    await sync.flush()
    expect(await pending()).toBe(0) // skipped, not stuck forever
  })
})

describe('downloading', () => {
  it('applies a friend’s change and does not echo it back', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    const row = online(uni, 'entries', a.id)!
    server.rows.set(`${uni}|entries|${a.id}`, { universe_id: uni, tbl: 'entries', key: a.id, data: { ...row, summary: 'from friend' } })
    const before = server.upserts.length
    await sync.pullUniverse(uni, 'owner')
    expect((await store.getEntry(a.id))?.summary).toBe('from friend')
    expect(server.upserts.length).toBe(before)
  })

  it('does not overwrite your unsent edit with an incoming change', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    server.failUpsert = 'transient' // your edit can't go out yet
    await store.updateEntry(a.id, { summary: 'mine' })
    await sync.flush()
    const row = online(uni, 'entries', a.id)!
    server.rows.set(`${uni}|entries|${a.id}`, { universe_id: uni, tbl: 'entries', key: a.id, data: { ...row, summary: 'theirs' } })
    await sync.pullUniverse(uni, 'owner')
    expect((await store.getEntry(a.id))?.summary).toBe('mine')
  })

  it('downloads big universes completely (no rows lost between pages)', async () => {
    const uni = await sharedUniverse()
    const ids: string[] = []
    for (let i = 0; i < 230; i++) ids.push((await store.createEntry(uni, [], `E${i}`)).id)
    await sync.flush()
    await sync.flush()
    await sync.pullUniverse(uni, 'owner')
    for (const id of ids) expect(await store.getEntry(id)).toBeTruthy()
  })

  it('removes rows that were deleted online', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Gone')
    await sync.flush()
    server.rows.delete(`${uni}|entries|${a.id}`)
    await sync.pullUniverse(uni, 'owner')
    expect(await store.getEntry(a.id)).toBeFalsy()
  })
})

describe('holding and discarding waiting changes', () => {
  it('pause keeps changes waiting; resume sends them', async () => {
    const uni = await sharedUniverse()
    sync.pauseSending(uni)
    const a = await store.createEntry(uni, [], 'Held')
    await sync.flush()
    expect(online(uni, 'entries', a.id)).toBeFalsy()
    expect(await pending()).toBeGreaterThan(0)
    sync.resumeSending(uni)
    await sync.flush()
    expect(online(uni, 'entries', a.id)).toMatchObject({ name: 'Held' })
  })

  it('discard throws away unsent changes and reloads the online copy, with a snapshot first', async () => {
    const uni = await sharedUniverse()
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    const before = server.upserts.length
    sync.pauseSending(uni)
    await store.updateEntry(a.id, { summary: 'imported' })
    const added = await store.createEntry(uni, [], 'Imported')
    await store.deleteEntry(a.id) // even a deletion that wasn't sent
    await sync.flush()
    await sync.discardWaiting(uni, 'owner')
    expect(server.upserts.length).toBe(before) // nothing went out
    expect(await pending()).toBe(0)
    expect((await store.getEntry(a.id))?.summary).toBe('') // back as it is online
    expect(await store.getEntry(added.id)).toBeFalsy()
    expect(online(uni, 'entries', a.id)).toBeTruthy()
    expect((await store.listSnapshots(uni)).some((s) => s.label === 'Before discarding unsent changes')).toBe(true)
    expect(sync.isHeld(uni)).toBe(false)
    // Editing afterwards syncs normally.
    await store.updateEntry(a.id, { summary: 'after' })
    await sync.flush()
    expect(online(uni, 'entries', a.id)).toMatchObject({ summary: 'after' })
  })

  it('holds a big batch left over from last time instead of sending it on start', async () => {
    const uni = await sharedUniverse()
    sync.pauseSending(uni)
    for (let i = 0; i < 210; i++) await store.createEntry(uni, [], `E${i}`)
    sync._resetHolds() // as if the app was closed and opened again
    const before = server.upserts.length
    await sync.flush()
    expect(server.upserts.length).toBe(before)
    expect(sync.isHeld(uni)).toBe(true)
    // A small batch in another universe still goes out.
    const other = await sharedUniverse()
    const b = await store.createEntry(other, [], 'Small')
    await sync.flush()
    expect(online(other, 'entries', b.id)).toBeTruthy()
    sync.resumeSending(uni)
    await sync.flush()
    expect(server.upserts.length).toBeGreaterThan(before + 200)
  })
})

describe('backups', () => {
  it('import gives images in descriptions new ids that still match their assets', async () => {
    const u = await store.createUniverse({ name: 'Pics', description: '', icon: 'globe' })
    const e = await store.createEntry(u.id, [], 'Ana')
    const asset = await store.addAsset(u.id, 'data:image/png;base64,AAAA')
    await store.updateEntry(e.id, { body: { type: 'doc', content: [{ type: 'image', attrs: { src: `asset:${asset}` } }] } as never })
    const copy = await store.importUniverse(await store.exportUniverse(u.id))
    const [entry] = (await store.listEntries(copy)) as { id: string }[]
    const full = await store.getEntry(entry.id)
    const src = JSON.stringify(full?.body).match(/asset:([0-9a-f-]{36})/)![1]
    expect(src).not.toBe(asset)
    expect(await store.getAsset(src)).toBe('data:image/png;base64,AAAA')
  })
})

describe('live updates', () => {
  it('sends each uploaded change directly to people in the universe', async () => {
    const uni = await sharedUniverse()
    sync.subscribeUniverse(uni)
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    await store.updateEntry(a.id, { summary: 'fresh' })
    await sync.flush()
    const msgs = live.sent as { event: string; payload: { key: string; data: Row } }[]
    const mine = msgs.filter((m) => m.event === 'row' && m.payload.key === a.id).at(-1)
    expect(mine?.payload.data.summary).toBe('fresh')
    // Only the changed columns travel (plus keys), not the whole row.
    expect(Object.keys(mine!.payload.data)).not.toContain('name')
  })

  it('applies a direct change without downloading, and ignores an older copy arriving later', async () => {
    const uni = await sharedUniverse()
    sync.subscribeUniverse(uni)
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    const row = (await runner.select<Row>('SELECT * FROM entries WHERE id = ?', [a.id]))[0]
    fire('broadcast', 'row', { payload: { tbl: 'entries', key: a.id, data: { ...row, summary: 'v2' }, at: '2026-01-01T00:00:02Z', by: 'friend' } })
    await settle()
    expect((await store.getEntry(a.id))?.summary).toBe('v2')
    // The database feed's copy of an earlier edit arrives late: it must not undo v2.
    fire('postgres_changes', 'INSERT', { eventType: 'UPDATE', new: { tbl: 'entries', key: a.id, data: { ...row, summary: 'v1' }, updated_by: 'friend', updated_at: '2026-01-01T00:00:01Z' } })
    await settle()
    expect((await store.getEntry(a.id))?.summary).toBe('v2')
  })

  it("applies a newer change from someone whose clock is behind (times only compare per person)", async () => {
    const uni = await sharedUniverse()
    sync.subscribeUniverse(uni)
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    const row = (await runner.select<Row>('SELECT * FROM entries WHERE id = ?', [a.id]))[0]
    fire('broadcast', 'row', { payload: { tbl: 'entries', key: a.id, data: { ...row, summary: 'first (fast clock)' }, at: '2026-01-01T00:05:00Z', by: 'fast-friend' } })
    await settle()
    // A later edit by someone else, whose computer's clock is five minutes behind.
    fire('broadcast', 'row', { payload: { tbl: 'entries', key: a.id, data: { ...row, summary: 'second (slow clock)' }, at: '2026-01-01T00:01:00Z', by: 'slow-friend' } })
    await settle()
    expect((await store.getEntry(a.id))?.summary).toBe('second (slow clock)')
  })

  it('applies the database feed row directly when it carries one', async () => {
    const uni = await sharedUniverse()
    sync.subscribeUniverse(uni)
    const a = await store.createEntry(uni, [], 'Ana')
    await sync.flush()
    const row = (await runner.select<Row>('SELECT * FROM entries WHERE id = ?', [a.id]))[0]
    fire('postgres_changes', 'INSERT', { eventType: 'UPDATE', new: { tbl: 'entries', key: a.id, data: { ...row, summary: 'from feed' }, updated_by: 'friend', updated_at: '2026-01-01T00:00:05Z' } })
    await settle()
    expect((await store.getEntry(a.id))?.summary).toBe('from feed')
  })
})
