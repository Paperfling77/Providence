import type { RealtimeChannel } from '@supabase/supabase-js'
import { MousePointer2 } from 'lucide-react'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useLocation } from 'react-router'
import { Avatar, useProfile } from './auth'
import { supabase } from './client'

/** Someone else in the same shared universe. */
export interface Peer {
  id: string // user id
  session: string // one per open window
  name: string
  color: string
  path: string // the page they're on
  entryId: string | null
}

type Listener = (payload: Record<string, unknown>) => void
/** Broadcast events carried by a room (listeners must be known before the channel connects). */
export const ROOM_EVENTS = ['cursor', 'y-update', 'y-sync', 'y-aw'] as const
export type RoomEvent = (typeof ROOM_EVENTS)[number]

interface Room {
  peers: Peer[]
  channel: RealtimeChannel | null
  /** Subscribe to a broadcast event; returns an unsubscribe function. */
  listen: (event: RoomEvent, fn: Listener) => () => void
  send: (event: RoomEvent, payload: Record<string, unknown>) => void
}

const RoomContext = createContext<Room>({ peers: [], channel: null, listen: () => () => {}, send: () => {} })
export const useRoom = () => useContext(RoomContext)

/** This window's id (one person can have several windows open). */
export const SESSION = crypto.randomUUID()

/**
 * Joins the universe's realtime room: shares where you are (page / entry) and receives everyone
 * else's. Wrap the universe's pages in this when the universe is shared and you're signed in.
 */
export function RoomProvider({ universeId, enabled, children }: { universeId: string; enabled: boolean; children: ReactNode }) {
  const me = useProfile()
  const location = useLocation()
  const [peers, setPeers] = useState<Peer[]>([])
  const [channel, setChannel] = useState<RealtimeChannel | null>(null)
  const listeners = useRef(new Map<string, Set<Listener>>())
  const path = location.pathname
  const entryId = /\/e\/([^/]+)/.exec(path)?.[1] ?? null
  const [joins, setJoins] = useState(0) // bumps on every (re)connect, so we announce ourselves again

  useEffect(() => {
    if (!enabled || !me) return
    const ch = supabase.channel(`room:${universeId}`, { config: { presence: { key: SESSION }, broadcast: { self: false } } })
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<Peer>()
      const list = Object.values(state)
        .flat()
        .filter((p) => p.session !== SESSION)
      setPeers(list)
    })
    for (const ev of ROOM_EVENTS) ch.on('broadcast', { event: ev }, ({ payload }) => listeners.current.get(ev)?.forEach((fn) => fn(payload)))
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setChannel(ch)
        setJoins((n) => n + 1)
      }
    })
    return () => {
      setChannel(null)
      setPeers([])
      ch.unsubscribe()
    }
  }, [universeId, enabled, me?.id])

  // Tell everyone where we are whenever we move (or our name/colour changes).
  useEffect(() => {
    if (!channel || !me) return
    channel.track({ id: me.id, session: SESSION, name: me.name, color: me.color, path, entryId } satisfies Peer)
  }, [channel, me, path, entryId, joins])

  const listen = (event: RoomEvent, fn: Listener) => {
    if (!listeners.current.has(event)) listeners.current.set(event, new Set())
    listeners.current.get(event)!.add(fn)
    return () => void listeners.current.get(event)?.delete(fn)
  }
  const send = (event: RoomEvent, payload: Record<string, unknown>) => channel?.send({ type: 'broadcast', event, payload })

  return <RoomContext.Provider value={{ peers, channel, listen, send }}>{children}</RoomContext.Provider>
}

/** Small stacked avatars of people in the universe (optionally only those viewing one entry). */
export function PeerAvatars({ entryId, max = 5 }: { entryId?: string; max?: number }) {
  const { peers } = useRoom()
  // One avatar per person even if they have several windows open.
  const people = [...new Map(peers.filter((p) => !entryId || p.entryId === entryId).map((p) => [p.id, p])).values()]
  if (!people.length) return null
  return (
    <div className="flex -space-x-1.5">
      {people.slice(0, max).map((p) => (
        <span key={p.id} title={`${p.name}${p.entryId ? ' is viewing this' : ''}`}>
          <Avatar name={p.name} color={p.color} size="size-6" />
        </span>
      ))}
      {people.length > max && <span className="flex size-6 items-center justify-center rounded-full bg-sunken text-[10px] text-muted ring-2 ring-surface">+{people.length - max}</span>}
    </div>
  )
}

/** People viewing a given entry (for markers in the sidebar). */
export function useViewers(entryId: string) {
  const { peers } = useRoom()
  return [...new Map(peers.filter((p) => p.entryId === entryId).map((p) => [p.id, p])).values()]
}

/** People on a page (by path; `prefix` also counts its sub-pages). */
export function usePageViewers(path: string, prefix = false) {
  const { peers } = useRoom()
  const on = (p: Peer) => p.path === path || (prefix && p.path.startsWith(path + '/'))
  return [...new Map(peers.filter(on).map((p) => [p.id, p])).values()]
}

interface CursorPos {
  session: string
  /** Which coordinate space x/y are in: "page" (scrolling page) or a page's own, e.g. "web". */
  space: string
  x: number
  y: number
  path: string
  at: number
}

/**
 * A page's own coordinate system for cursors. Pages you can zoom and drag (Web, World Map, Timeline)
 * register one, so a cursor points at the same thing for everyone whatever their zoom or scroll.
 */
export interface CursorSpace {
  name: string
  /** Screen point → page coordinates (null = not over the page's content). */
  toLocal: (clientX: number, clientY: number) => { x: number; y: number } | null
  /** Page coordinates → screen point. */
  toClient: (x: number, y: number) => { x: number; y: number }
}

let activeSpace: CursorSpace | null = null
/** Registers the current page's cursor space while it's mounted. The functions may read refs. */
export function useCursorSpace(space: CursorSpace) {
  const ref = useRef(space)
  ref.current = space
  useEffect(() => {
    const proxy: CursorSpace = {
      name: space.name,
      toLocal: (cx, cy) => ref.current.toLocal(cx, cy),
      toClient: (x, y) => ref.current.toClient(x, y),
    }
    activeSpace = proxy
    return () => {
      if (activeSpace === proxy) activeSpace = null
    }
  }, [space.name])
}

/**
 * Shows other people's mouse pointers on the page you're both looking at, and sends yours.
 * Positions use the page's own coordinates when it has them (see useCursorSpace); otherwise
 * they're relative to the scrolling content area `box`, so different window sizes line up.
 */
export function LiveCursors({ box }: { box: RefObject<HTMLElement | null> }) {
  const { peers, channel, listen, send } = useRoom()
  const location = useLocation()
  const [cursors, setCursors] = useState<Map<string, CursorPos>>(new Map())
  const [, setTick] = useState(0)
  const last = useRef(0)

  const pageSpace = (): CursorSpace => ({
    name: 'page',
    toLocal: (cx, cy) => {
      const el = box.current
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: (cx - r.left) / r.width, y: cy - r.top + el.scrollTop }
    },
    toClient: (x, y) => {
      const el = box.current!
      const r = el.getBoundingClientRect()
      return { x: r.left + x * r.width, y: r.top + y - el.scrollTop }
    },
  })

  // Receive.
  useEffect(() => {
    if (!channel) return
    const stop = listen('cursor', (payload) => {
      const c = payload as unknown as CursorPos
      setCursors((m) => new Map(m).set(c.session, { ...c, at: Date.now() }))
    })
    const sweep = window.setInterval(() => setCursors((m) => new Map([...m].filter(([, c]) => Date.now() - c.at < 8000))), 2000)
    return () => {
      window.clearInterval(sweep)
      stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel])

  // Send (throttled). Listens on the window so pages that capture the pointer still report it.
  useEffect(() => {
    if (!channel) return
    const onMove = (e: PointerEvent) => {
      const el = box.current
      if (!el) return
      const r = el.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
      const now = Date.now()
      if (now - last.current < 50) return
      last.current = now
      const space = activeSpace ?? pageSpace()
      const p = space.toLocal(e.clientX, e.clientY)
      if (!p) return
      send('cursor', { session: SESSION, space: space.name, x: p.x, y: p.y, path: location.pathname, at: now } satisfies CursorPos)
    }
    // Capture phase, so pages that stop pointer events (dragging the timeline, the map) still report it.
    window.addEventListener('pointermove', onMove, true)
    return () => window.removeEventListener('pointermove', onMove, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, channel, location.pathname])

  // While cursors are shown, redraw regularly so they follow your own zooming and scrolling.
  const visible = [...cursors.values()].filter((c) => c.path === location.pathname)
  useEffect(() => {
    if (!visible.length) return
    const t = window.setInterval(() => setTick((n) => n + 1), 60)
    return () => window.clearInterval(t)
  }, [visible.length])

  const el = box.current
  if (!el) return null
  const bounds = el.getBoundingClientRect()
  const space = activeSpace ?? pageSpace()
  return (
    // Fixed on top of everything, so pages with their own layers (maps, the web) can't hide it.
    <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {visible.map((c) => {
        const p = peers.find((x) => x.session === c.session)
        if (!p || c.space !== space.name) return null
        const at = space.toClient(c.x, c.y)
        if (at.x < bounds.left - 4 || at.x > bounds.right || at.y < bounds.top - 4 || at.y > bounds.bottom) return null
        return (
          <div key={c.session} className="absolute transition-[left,top] duration-75 ease-linear" style={{ left: at.x, top: at.y }}>
            <MousePointer2 className="size-5 -translate-x-0.5 -translate-y-0.5 drop-shadow" style={{ color: p.color, fill: p.color }} />
            <span className="ml-3 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow" style={{ background: p.color }}>
              {p.name}
            </span>
          </div>
        )
      })}
    </div>
  )
}
