import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import { ArrowRight, Crosshair, ExternalLink, Maximize, Route, Search, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCursorSpace } from '../cloud/presence'
import { useNavigate } from 'react-router'
import { formatDate, naturalPrecision } from '../calendar'
import { Icon } from '../components/ui'
import { db, useQuery, type EntrySummary, type Link } from '../data'
import { useUniverse } from '../universeContext'
import { optimalLayout } from '../webLayout'

type Kind = 'manual' | 'mention' | 'field'
const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'manual', label: 'Connections' },
  { kind: 'field', label: 'Fields' },
  { kind: 'mention', label: 'Mentions' },
]

interface Node extends SimulationNodeDatum {
  id: string
  entry: EntrySummary
  root: string // template id, or 'none'
}
interface Edge extends SimulationLinkDatum<Node> {
  id: string
  kind: Kind
  label: string
}

/** A fallback colour per template, spread around the hue wheel so they stay distinct in both themes. */
function hueFor(i: number) {
  return (i * 137.5 + 170) % 360
}

/** Graph of every entry and how they connect, with filters by section and link kind. */
export default function Web() {
  const { universe, entries, categories, fieldById, entryIcon, traits, editing } = useUniverse()
  const nav = useNavigate()
  const { data: links } = useQuery((s) => s.listAllLinks(universe.id), [universe.id])

  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set())
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(['manual', 'field', 'mention']))
  const [hideLonely, setHideLonely] = useState(false)
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [focus, setFocus] = useState(false) // show only the selected entry's neighbourhood
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [, setTick] = useState(0)

  const svgRef = useRef<SVGSVGElement>(null)
  const positions = useRef(new Map<string, { x: number; y: number }>())
  const simRef = useRef<Simulation<Node, Edge> | null>(null)
  const nodesRef = useRef<Node[]>([])
  const userMoved = useRef(false)
  const fitRef = useRef<() => void>(() => {})

  // Templates are what entries are: they colour and filter the web. Templates without a colour get one from the hue wheel.
  const colorOf = (templateId: string | null) => {
    if (!templateId) return 'var(--faint)'
    const i = traits.findIndex((t) => t.id === templateId)
    const t = traits[i]
    return t?.color || `hsl(${hueFor(Math.max(0, i))} 65% 50%)`
  }

  // ---- build the visible graph ----
  const graph = useMemo(() => {
    const allEdges: Edge[] = []
    const seen = new Set<string>()
    for (const l of links ?? ([] as Link[])) {
      const kind = l.source as Kind
      const key = [l.fromId, l.toId].sort().join('|') + kind
      if (seen.has(key)) continue
      seen.add(key)
      const label = kind === 'field' ? (fieldById.get(l.label)?.name ?? '') : kind === 'manual' ? l.label : ''
      allEdges.push({ id: l.id, source: l.fromId, target: l.toId, kind, label })
    }

    let visible = entries.filter((e) => !hiddenTypes.has(e.templateId ?? 'none'))
    const ids = new Set(visible.map((e) => e.id))
    let edges = allEdges.filter((e) => kinds.has(e.kind) && ids.has(e.source as string) && ids.has(e.target as string))

    if (focus && selected && ids.has(selected)) {
      const near = new Set([selected])
      for (const e of edges) {
        if (e.source === selected) near.add(e.target as string)
        if (e.target === selected) near.add(e.source as string)
      }
      visible = visible.filter((e) => near.has(e.id))
      edges = edges.filter((e) => near.has(e.source as string) && near.has(e.target as string))
    } else if (hideLonely) {
      const linked = new Set(edges.flatMap((e) => [e.source as string, e.target as string]))
      visible = visible.filter((e) => linked.has(e.id))
    }

    const nodes: Node[] = visible.map((e) => {
      const p = positions.current.get(e.id)
      return { id: e.id, entry: e, root: e.templateId ?? 'none', x: p?.x, y: p?.y }
    })
    return { nodes, edges }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, links, hiddenTypes, kinds, hideLonely, focus, focus ? selected : null, categories, fieldById])

  // ---- size: entries with more links are bigger; connections and fields count more than mentions ----
  const { radius, bridge } = useMemo(() => {
    const w = new Map<string, number>()
    const seen = new Set<string>()
    for (const l of links ?? []) {
      const key = [l.fromId, l.toId].sort().join('|') + l.source
      if (seen.has(key)) continue
      seen.add(key)
      const v = l.source === 'mention' ? 1 : 3
      w.set(l.fromId, (w.get(l.fromId) ?? 0) + v)
      w.set(l.toId, (w.get(l.toId) ?? 0) + v)
    }
    // How much an entry holds the web together: share of shortest paths passing through it.
    const bridge = betweenness(
      entries.map((e) => e.id),
      (links ?? []).map((l) => [l.fromId, l.toId] as [string, string]),
    )
    // Popularity = link weight, plus a bridge bonus worth up to ~the busiest entry's link weight.
    const maxW = Math.max(3, ...w.values())
    const score = new Map(entries.map((e) => [e.id, (w.get(e.id) ?? 0) + (bridge.get(e.id) ?? 0) * maxW]))
    const maxS = Math.max(1, ...score.values())
    const r = new Map<string, number>()
    // Steeper curve than before: lonely entries stay small, hubs and bridges get big.
    for (const e of entries) r.set(e.id, 11 + 59 * Math.pow((score.get(e.id) ?? 0) / maxS, 0.65))
    return { radius: r, bridge }
  }, [links, entries])

  // ---- layout: shared and stable ----
  // Where each entry sits is saved (and synced to everyone in a shared universe). Placed entries stay
  // put; only new ones are laid out, next to what they link to. "Tidy" lays everything out afresh.
  const { data: saved } = useQuery((s) => s.listWebPositions(universe.id), [universe.id])
  const shownOnce = useRef(false)

  // Positions others moved (or that loaded from disk) replace ours, except the node being dragged.
  useEffect(() => {
    if (!saved) return
    let moved = false
    for (const p of saved) {
      if (drag.current?.id === p.entryId) continue
      const cur = positions.current.get(p.entryId)
      if (cur && Math.abs(cur.x - p.x) < 1 && Math.abs(cur.y - p.y) < 1) continue
      positions.current.set(p.entryId, { x: p.x, y: p.y })
      const n = nodesRef.current.find((n) => n.id === p.entryId)
      if (n) (n.x = n.fx = p.x), (n.y = n.fy = p.y)
      moved = true
    }
    if (moved) setTick((t) => t + 1)
  }, [saved])

  useEffect(() => {
    if (!saved) return
    for (const p of saved) if (!positions.current.has(p.entryId)) positions.current.set(p.entryId, { x: p.x, y: p.y })

    const nodes = graph.nodes
    const edges = graph.edges.map((e) => ({ ...e }))
    const linked = new Set(edges.flatMap((e) => [e.source as string, e.target as string]))
    nodesRef.current = nodes
    simRef.current?.stop()

    // Placed entries are pinned; new ones start beside the placed entries they link to.
    const fresh: Node[] = []
    for (const n of nodes) {
      const p = positions.current.get(n.id)
      if (p) {
        n.x = n.fx = p.x
        n.y = n.fy = p.y
        continue
      }
      const near = edges
        .filter((e) => e.source === n.id || e.target === n.id)
        .map((e) => positions.current.get((e.source === n.id ? e.target : e.source) as string))
        .filter(Boolean) as { x: number; y: number }[]
      const ax = near.length ? near.reduce((s, p) => s + p.x, 0) / near.length : 0
      const ay = near.length ? near.reduce((s, p) => s + p.y, 0) / near.length : 0
      const a = Math.random() * Math.PI * 2
      const d = near.length ? 120 : positions.current.size ? 300 : 50
      n.x = ax + Math.cos(a) * d * Math.random()
      n.y = ay + Math.sin(a) * d * Math.random()
      n.fx = n.fy = null
      fresh.push(n)
    }
    const first = !shownOnce.current
    shownOnce.current = true
    if (!fresh.length) {
      setTick((t) => t + 1)
      if (first && !userMoved.current) requestAnimationFrame(() => requestAnimationFrame(() => fitRef.current()))
      return
    }
    const everything = fresh.length === nodes.length

    const sim = forceSimulation<Node, Edge>(nodes)
      .force('link', forceLink<Node, Edge>(edges).id((d) => d.id).distance((e) => 150 + (radius.get(e.source as string) ?? 16) + (radius.get(e.target as string) ?? 16)))
      // Repulsion only acts nearby, and a gentle pull to the middle keeps loose entries from drifting away.
      .force('charge', forceManyBody<Node>().strength((n) => -420 - 8 * (radius.get(n.id) ?? 16)).distanceMax(1000))
      .force('x', forceX<Node>(0).strength((n) => (linked.has(n.id) ? 0.025 : 0.08)))
      .force('y', forceY<Node>(0).strength((n) => (linked.has(n.id) ? 0.025 : 0.08)))
      .force('collide', forceCollide<Node>((n) => (radius.get(n.id) ?? 16) + 34).strength(1).iterations(3))
      .alpha(everything ? 1 : 0.6)
      .alphaDecay(everything ? 0.012 : 0.03)
      .velocityDecay(0.5)
      .stop()
    // Settle off-screen (quiet steps untangle far better than animating), then pin and save.
    for (let i = 0; i < 500 && sim.alpha() > 0.01; i++) sim.tick()
    for (const n of nodes) {
      positions.current.set(n.id, { x: n.x!, y: n.y! })
      n.fx = n.x
      n.fy = n.y
    }
    simRef.current = sim
    setTick((t) => t + 1)
    db().saveWebPositions(universe.id, (everything ? nodes : fresh).map((n) => ({ entryId: n.id, x: n.x!, y: n.y! })))
    if ((first || everything) && !userMoved.current) requestAnimationFrame(() => requestAnimationFrame(() => fitRef.current()))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, !!saved])

  // Centre the view on first load.
  const sized = useRef(false)
  useEffect(() => {
    const el = svgRef.current
    if (!el || sized.current) return
    sized.current = true
    const r = el.getBoundingClientRect()
    setView({ x: r.width / 2, y: r.height / 2, k: 1 })
  }, [])

  // ---- regenerate: a fresh, well-arranged layout of every entry (see webLayout.ts) ----
  const [arranging, setArranging] = useState(false)
  const regenerate = async () => {
    setArranging(true)
    try {
      const pos = await optimalLayout(
        entries.map((e) => ({ id: e.id, r: radius.get(e.id) ?? 16, group: e.templateId ?? 'none' })),
        (links ?? []).map((l) => ({ a: l.fromId, b: l.toId, w: l.source === 'mention' ? 1 : 3 })),
      )
      positions.current = new Map(pos)
      for (const n of nodesRef.current) {
        const p = pos.get(n.id)
        if (p) (n.x = n.fx = p.x), (n.y = n.fy = p.y)
      }
      setTick((t) => t + 1)
      await db().saveWebPositions(universe.id, [...pos].map(([entryId, p]) => ({ entryId, ...p })), true)
      requestAnimationFrame(() => fitRef.current())
    } finally {
      setArranging(false)
    }
  }

  const fit = () => {
    const el = svgRef.current
    const ns = nodesRef.current
    if (!el || !ns.length) return
    const r = el.getBoundingClientRect()
    const rr = (n: Node) => (radius.get(n.id) ?? 16) + 20
    const [x0, x1, y0, y1] = [
      Math.min(...ns.map((n) => (n.x ?? 0) - rr(n))),
      Math.max(...ns.map((n) => (n.x ?? 0) + rr(n))),
      Math.min(...ns.map((n) => (n.y ?? 0) - rr(n))),
      Math.max(...ns.map((n) => (n.y ?? 0) + rr(n) + 16)),
    ]
    const k = Math.min(2, Math.max(0.1, Math.min(r.width / (x1 - x0 + 60), r.height / (y1 - y0 + 60))))
    const left = 290 // filter panel width
    const k2 = Math.min(k, Math.max(0.1, (r.width - left) / (x1 - x0 + 60)))
    setView({ k: k2, x: left + (r.width - left) / 2 - ((x0 + x1) / 2) * k2, y: r.height / 2 - ((y0 + y1) / 2) * k2 })
  }

  fitRef.current = fit

  // ---- pan / zoom / drag ----
  const drag = useRef<{ mode: 'pan' | 'node'; id?: string; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null)
  const toWorld = (cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }
  }

  // Cursors of other people are placed in web coordinates, so they point at the same node at any zoom.
  useCursorSpace({
    name: 'web',
    toLocal: (cx, cy) => (svgRef.current ? toWorld(cx, cy) : null),
    toClient: (x, y) => {
      const r = svgRef.current?.getBoundingClientRect()
      return r ? { x: r.left + view.x + x * view.k, y: r.top + view.y + y * view.k } : { x: -9999, y: -9999 }
    },
  })

  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      userMoved.current = true
      const r = el.getBoundingClientRect()
      setView((v) => {
        const k = Math.min(4, Math.max(0.08, v.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)))
        const mx = e.clientX - r.left
        const my = e.clientY - r.top
        return { k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (e: React.PointerEvent, id?: string) => {
    e.stopPropagation()
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    drag.current = { mode: id ? 'node' : 'pan', id, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false }
    if (id) {
      const n = nodesRef.current.find((n) => n.id === id)
      if (n) {
        n.fx = n.x
        n.fy = n.y
      }
    }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.moved = true
    if (d.mode === 'pan' && d.moved) userMoved.current = true
    if (d.mode === 'pan') setView((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }))
    else {
      const n = nodesRef.current.find((n) => n.id === d.id)
      if (n && editing) {
        const p = toWorld(e.clientX, e.clientY)
        n.x = n.fx = p.x
        n.y = n.fy = p.y
        positions.current.set(n.id, p)
        setTick((t) => t + 1)
      }
    }
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'node') {
      const n = nodesRef.current.find((n) => n.id === d.id)
      if (n && d.moved && editing) db().saveWebPositions(universe.id, [{ entryId: n.id, x: n.x!, y: n.y! }])
      if (!d.moved && d.id) setSelected((s) => (s === d.id ? null : d.id!))
    } else if (!d.moved) setSelected(null)
  }

  // ---- highlight ----
  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const e of graph.edges) {
      const s = typeof e.source === 'string' ? e.source : (e.source as Node).id
      const t = typeof e.target === 'string' ? e.target : (e.target as Node).id
      if (!m.has(s)) m.set(s, new Set())
      if (!m.has(t)) m.set(t, new Set())
      m.get(s)!.add(t)
      m.get(t)!.add(s)
    }
    return m
  }, [graph])
  const ql = q.trim().toLowerCase()
  const active = hover ?? selected
  // ---- path finding: shortest chain of links (any kind, either direction) over what's visible ----
  const [path, setPath] = useState<{ ids: string[]; from: string; to: string } | null>(null)
  const findPath = (from: string, to: string) => {
    const prev = new Map<string, string | null>([[from, null]])
    const queue = [from]
    while (queue.length) {
      const cur = queue.shift()!
      if (cur === to) break
      for (const n of neighbours.get(cur) ?? []) if (!prev.has(n)) prev.set(n, cur), queue.push(n)
    }
    if (!prev.has(to)) return setPath({ ids: [], from, to })
    const ids: string[] = []
    for (let c: string | null = to; c; c = prev.get(c) ?? null) ids.unshift(c)
    setPath({ ids, from, to })
  }
  const onPath = new Set(path?.ids ?? [])
  const pathEdge = (a: string, b: string) => {
    const ids = path?.ids ?? []
    const i = ids.indexOf(a)
    return i >= 0 && (ids[i + 1] === b || ids[i - 1] === b)
  }

  const isLit = (id: string) => {
    if (path?.ids.length) return onPath.has(id)
    if (ql) return graph.nodes.find((n) => n.id === id)?.entry.name.toLowerCase().includes(ql) ?? false
    if (!active) return true
    return id === active || !!neighbours.get(active)?.has(id)
  }

  const pos = (id: string) => positions.current.get(id) ?? { x: 0, y: 0 }
  const sel = selected ? entries.find((e) => e.id === selected) : undefined
  const counts = useMemo(() => {
    const c = new Map<string, number>()
    for (const e of entries) c.set(e.templateId ?? 'none', (c.get(e.templateId ?? 'none') ?? 0) + 1)
    return c
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, categories])

  const toggle = <T,>(set: Set<T>, v: T) => {
    const n = new Set(set)
    if (n.has(v)) n.delete(v)
    else n.add(v)
    return n
  }

  return (
    <div className="relative h-full overflow-hidden bg-app">
      <svg
        ref={svgRef}
        className="no-native-drag h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={(e) => onPointerDown(e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        // The desktop window may start dragging a label or picture as "text/image to drop somewhere",
        // which cancels our pan/drag. Never let it, and treat a cancel like letting go.
        onDragStart={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onPointerCancel={onPointerUp}
      >
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {graph.edges.map((e) => {
            const s = pos(typeof e.source === 'string' ? e.source : (e.source as Node).id)
            const t = pos(typeof e.target === 'string' ? e.target : (e.target as Node).id)
            const sid = typeof e.source === 'string' ? e.source : (e.source as Node).id
            const tid = typeof e.target === 'string' ? e.target : (e.target as Node).id
            const lit = path?.ids.length ? pathEdge(sid, tid) : active ? sid === active || tid === active : !ql
            return (
              <g key={e.id} opacity={lit ? 1 : 0.12}>
                <line
                  x1={s.x}
                  y1={s.y}
                  x2={t.x}
                  y2={t.y}
                  stroke={e.kind === 'manual' ? 'var(--accent)' : e.kind === 'field' ? 'var(--muted)' : 'var(--faint)'}
                  strokeWidth={(e.kind === 'manual' ? 2 : 1.5) / Math.sqrt(view.k)}
                  strokeDasharray={e.kind === 'mention' ? '5 4' : undefined}
                  strokeLinecap="round"
                />
                {active && lit && e.label && (
                  <text x={(s.x + t.x) / 2} y={(s.y + t.y) / 2 - 4} textAnchor="middle" fontSize={10} fill="var(--muted)" className="pointer-events-none">
                    {e.label}
                  </text>
                )}
              </g>
            )
          })}
          {graph.nodes.map((n) => {
            const p = pos(n.id)
            const lit = isLit(n.id)
            // Entry type colour first; otherwise a colour per section.
            const color = colorOf(n.entry.templateId)
            const r = (radius.get(n.id) ?? 16) + (n.id === selected ? 3 : 0)
            const showLabel = view.k > 0.55 || n.id === active || lit !== (active != null || !!ql) ? true : false
            return (
              <g
                key={n.id}
                transform={`translate(${p.x},${p.y})`}
                opacity={lit ? 1 : 0.18}
                className="cursor-pointer"
                onPointerDown={(e) => onPointerDown(e, n.id)}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover(null)}
                onDoubleClick={() => nav(`/u/${universe.id}/e/${n.id}`)}
              >
                <circle r={r + 3} fill="var(--app)" stroke={color} strokeWidth={n.id === selected ? 3 : 2} />
                {n.entry.image ? (
                  <>
                    <clipPath id={`c-${n.id}`}>
                      <circle r={r} />
                    </clipPath>
                    <image href={n.entry.image} x={-r} y={-r} width={r * 2} height={r * 2} clipPath={`url(#c-${n.id})`} preserveAspectRatio="xMidYMid slice" />
                  </>
                ) : (
                  <>
                    <circle r={r} fill={color} opacity={0.18} />
                    <foreignObject x={-r * 0.5} y={-r * 0.5} width={r} height={r} className="pointer-events-none">
                      <div style={{ color, width: r, height: r }} className="flex items-center justify-center">
                        <Icon name={entryIcon(n.entry)} className="size-full" />
                      </div>
                    </foreignObject>
                  </>
                )}
                {showLabel && (
                  <text y={r + 15} textAnchor="middle" fontSize={12 / Math.max(0.7, Math.min(1.4, view.k))} fill="var(--ink)" className="pointer-events-none" style={{ paintOrder: 'stroke', stroke: 'var(--app)', strokeWidth: 3 }}>
                    {n.entry.name}
                  </text>
                )}
              </g>
            )
          })}
        </g>
      </svg>

      {/* Filters */}
      <div className="card absolute top-4 left-4 w-64 p-3 text-sm">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-faint" />
          <input className="input !py-1.5 !pl-8" placeholder="Find in web" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="label">Templates</div>
        <div className="mb-3 space-y-0.5">
          {[...traits.map((t) => ({ id: t.id, name: t.name, icon: t.icon, color: colorOf(t.id) })), { id: 'none', name: 'No template', icon: 'file', color: 'var(--faint)' }]
            .filter((t) => counts.get(t.id))
            .map((t) => {
              const on = !hiddenTypes.has(t.id)
              return (
                <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-hover">
                  <input type="checkbox" checked={on} onChange={() => setHiddenTypes((s) => toggle(s, t.id))} className="accent-[var(--accent)]" />
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
                  <Icon name={t.icon} className="size-3.5 text-muted" />
                  <span className={`truncate ${on ? '' : 'text-faint'}`}>{t.name}</span>
                  <span className="ml-auto text-xs text-faint">{counts.get(t.id) ?? 0}</span>
                </label>
              )
            })}
          <div className="flex gap-2 px-1.5 pt-1 text-xs">
            <button className="text-accent-ink hover:underline" onClick={() => setHiddenTypes(new Set())}>All</button>
            <button className="text-accent-ink hover:underline" onClick={() => setHiddenTypes(new Set([...traits.map((t) => t.id), 'none']))}>None</button>
          </div>
        </div>
        <div className="label">Lines</div>
        <div className="mb-3 flex flex-wrap gap-1">
          {KINDS.map((k) => (
            <button
              key={k.kind}
              onClick={() => setKinds((s) => toggle(s, k.kind))}
              className={`rounded-full border px-2 py-0.5 text-xs ${kinds.has(k.kind) ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-faint'}`}
            >
              <svg width="14" height="6" className="mr-1 inline-block align-middle">
                <line x1="0" y1="3" x2="14" y2="3" stroke={k.kind === 'manual' ? 'var(--accent)' : k.kind === 'field' ? 'var(--muted)' : 'var(--faint)'} strokeWidth="2" strokeDasharray={k.kind === 'mention' ? '4 2' : undefined} />
              </svg>
              {k.label}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 px-1.5 text-xs text-muted">
          <input type="checkbox" checked={hideLonely} onChange={(e) => setHideLonely(e.target.checked)} className="accent-[var(--accent)]" />
          Hide entries with no lines
        </label>
      </div>

      {/* View controls */}
      <div className="absolute right-4 bottom-4 flex gap-1">
        <button
          className="edit-only btn-secondary !px-2.5"
          onClick={regenerate}
          disabled={arranging}
          title="Regenerate: find a clear arrangement for the whole web (groups related entries, avoids crossing lines). Changes it for everyone."
        >
          <Sparkles className={`size-4 ${arranging ? 'animate-spin' : ''}`} /> {arranging ? 'Arranging…' : 'Regenerate'}
        </button>
        <button className="btn-secondary !px-2.5" onClick={fit} title="Fit everything in view">
          <Maximize className="size-4" />
        </button>
      </div>
      {path && (
        <div className="card absolute bottom-14 left-1/2 flex max-w-[70%] -translate-x-1/2 items-center gap-2 px-3 py-2 text-sm">
          <Route className="size-4 shrink-0 text-accent" />
          {path.ids.length ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {path.ids.map((id, i) => (
                  <span key={id} className="flex items-center gap-1">
                    {i > 0 && <ArrowRight className="size-3 text-faint" />}
                    <button className="font-medium hover:underline" onClick={() => setSelected(id)}>
                      {entries.find((e) => e.id === id)?.name}
                    </button>
                  </span>
                ))}
              </div>
              <span className="shrink-0 text-xs text-faint">
                {path.ids.length - 1} {path.ids.length === 2 ? 'step' : 'steps'}
              </span>
            </>
          ) : (
            <span className="text-muted">
              No path between {entries.find((e) => e.id === path.from)?.name} and {entries.find((e) => e.id === path.to)?.name}
              {kinds.size < 3 || hiddenTypes.size ? ' with the current filters' : ''}.
            </span>
          )}
          <button className="btn-ghost ml-1 !p-1" onClick={() => setPath(null)} aria-label="Clear path">
            <X className="size-3.5" />
          </button>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-4 left-4 text-xs text-faint">
        {graph.nodes.length} entries · {graph.edges.length} lines · scroll to zoom, drag to move, double-click to open
      </div>

      {/* Entry preview, next to the clicked dot */}
      {sel && (
        <EntryPreview
          entryId={sel.id}
          at={(() => {
            const p = pos(sel.id)
            return { x: p.x * view.k + view.x, y: p.y * view.k + view.y, r: ((radius.get(sel.id) ?? 16) + 6) * view.k }
          })()}
          bounds={svgRef.current?.getBoundingClientRect()}
          links={neighbours.get(sel.id)?.size ?? 0}
          bridge={bridge.get(sel.id) ?? 0}
          focus={focus}
          onFocus={() => setFocus((f) => !f)}
          onPathTo={(to) => findPath(sel.id, to)}
          onClose={() => (setSelected(null), setFocus(false))}
        />
      )}
    </div>
  )
}

/** A small card about an entry: image, type, summary, a few field values, tags, description start. */
function EntryPreview({
  entryId,
  at,
  bounds,
  links,
  bridge,
  focus,
  onFocus,
  onPathTo,
  onClose,
}: {
  entryId: string
  at: { x: number; y: number; r: number }
  bounds?: DOMRect
  links: number
  bridge: number
  focus: boolean
  onFocus: () => void
  onPathTo: (entryId: string) => void
  onClose: () => void
}) {
  const [pathQ, setPathQ] = useState<string | null>(null)
  const { entries } = useUniverse()
  const { universe, traitById, entryById, entryIcon, entryKind, calendar } = useUniverse()
  const nav = useNavigate()
  const { data: e } = useQuery((s) => s.getEntry(entryId), [entryId])
  if (!e) return null
  const type = e.templateId ? traitById.get(e.templateId) : undefined
  const W = 300
  const width = bounds?.width ?? 1200
  const height = bounds?.height ?? 800
  // Right of the dot if there's room, else left; keep inside the view vertically.
  const left = at.x + at.r + 12 + W < width ? at.x + at.r + 12 : Math.max(8, at.x - at.r - 12 - W)
  const top = Math.min(Math.max(8, at.y - 60), height - 330)

  const fmt = (kind: string, v: unknown, unit?: string): string => {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return ''
    if (kind === 'boolean') return v ? 'Yes' : ''
    if (kind === 'date') {
      const d = v as number | { start: number; end: number }
      const one = (t: number) => formatDate(calendar, t, naturalPrecision(calendar, t))
      return typeof d === 'number' ? one(d) : `${one(d.start)} – ${one(d.end)}`
    }
    if (kind === 'ingredients') return (v as { id: string; qty: number }[]).map((i) => `${i.qty}× ${entryById.get(i.id)?.name ?? '?'}`).join(', ')
    if (kind === 'entry' || kind === 'location') return (Array.isArray(v) ? v : [v]).map((id) => entryById.get(id as string)?.name ?? '?').join(', ')
    if (Array.isArray(v)) return v.join(', ')
    return `${v}${unit ? ' ' + unit : ''}`
  }
  const facts = (type?.fields ?? [])
    .map((f) => ({ name: f.name, value: fmt(f.kind, e.fields[f.id], f.unit) }))
    .filter((f) => f.value)
    .slice(0, 5)
  const text = bodyText(e.body).slice(0, 220)

  return (
    <div className="card absolute z-10 overflow-hidden" style={{ left, top, width: W }} onPointerDown={(ev) => ev.stopPropagation()}>
      {e.image && <img src={e.image} alt="" className="h-28 w-full object-cover" />}
      <div className="p-4">
        <div className="flex items-start gap-2.5">
          {!e.image && (
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink" style={type?.color ? { background: `color-mix(in srgb, ${type.color} 16%, transparent)`, color: type.color } : undefined}>
              <Icon name={entryIcon(e)} className="size-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{e.name}</div>
            <div className="flex items-center gap-1 text-xs text-muted">
              {type && <span className="size-2 rounded-full" style={{ background: type.color || 'var(--accent)' }} />}
              {type?.name ?? entryKind(e)} · {links} {links === 1 ? 'link' : 'links'}
              {bridge >= 0.5 && <span className="ml-1 rounded-full bg-accent-soft px-1.5 text-[10px] text-accent-ink" title="Many connections between other entries pass through this one">bridge</span>}
            </div>
          </div>
          <button className="btn-ghost -mt-1 -mr-2 !p-1" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        {e.summary && <p className="mt-2 text-sm text-ink">{e.summary}</p>}
        {facts.length > 0 && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {facts.map((f) => (
              <div key={f.name} className="contents">
                <dt className="text-faint">{f.name}</dt>
                <dd className="truncate text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {text && <p className="mt-2 line-clamp-3 text-xs text-muted">{text}</p>}
        {e.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {e.tags.map((t) => (
              <span key={t} className="rounded-full bg-sunken px-2 py-0.5 text-[11px] text-muted">#{t}</span>
            ))}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <button className="btn-primary flex-1 !py-1.5" onClick={() => nav(`/u/${universe.id}/e/${e.id}`)}>
            <ExternalLink className="size-3.5" /> Open
          </button>
          <button className={`btn-secondary !py-1.5 ${focus ? '!border-accent !text-accent-ink' : ''}`} onClick={onFocus} title="Show only this entry and its direct links">
            <Crosshair className="size-3.5" /> {focus ? 'Show all' : 'Focus'}
          </button>
          <button className={`btn-secondary !px-2 !py-1.5 ${pathQ != null ? '!border-accent !text-accent-ink' : ''}`} onClick={() => setPathQ((v) => (v == null ? '' : null))} title="Find the shortest path to another entry">
            <Route className="size-3.5" />
          </button>
        </div>
        {pathQ != null && (
          <div className="mt-2">
            <input autoFocus className="input !py-1.5 text-sm" placeholder="Path to…" value={pathQ} onChange={(ev) => setPathQ(ev.target.value)} onKeyDown={(ev) => {
              const first = entries.find((x) => x.id !== entryId && x.name.toLowerCase().includes(pathQ.toLowerCase()))
              if (ev.key === 'Enter' && first) onPathTo(first.id)
            }} />
            {pathQ && (
              <div className="mt-1 max-h-40 overflow-y-auto">
                {entries
                  .filter((x) => x.id !== entryId && x.name.toLowerCase().includes(pathQ.toLowerCase()))
                  .slice(0, 8)
                  .map((x) => (
                    <button key={x.id} onClick={() => onPathTo(x.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-hover">
                      <Icon name={entryIcon(x)} className="size-3.5 text-muted" />
                      <span className="truncate">{x.name}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Plain text of a description, with @mentions as names. */
function bodyText(doc: unknown): string {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return
    const o = n as { text?: string; type?: string; attrs?: { label?: string }; content?: unknown[] }
    if (o.text) out.push(o.text)
    if (o.type === 'mention') out.push(o.attrs?.label ?? '')
    if (o.type === 'paragraph' || o.type === 'heading') out.push(' ')
    o.content?.forEach(walk)
  }
  walk(doc)
  return out.join('').replace(/\s+/g, ' ').trim()
}

/**
 * Betweenness centrality (Brandes), normalised to 0–1: for each entry, the share of shortest
 * paths between other entries that pass through it. Bridges between clusters score high.
 */
function betweenness(ids: string[], edges: [string, string][]): Map<string, number> {
  const adj = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]))
  for (const [a, b] of edges) {
    if (a === b || !adj.has(a) || !adj.has(b)) continue
    adj.get(a)!.add(b)
    adj.get(b)!.add(a)
  }
  const cb = new Map<string, number>(ids.map((id) => [id, 0]))
  for (const s of ids) {
    const stack: string[] = []
    const pred = new Map<string, string[]>()
    const sigma = new Map<string, number>([[s, 1]])
    const dist = new Map<string, number>([[s, 0]])
    const queue = [s]
    for (let qi = 0; qi < queue.length; qi++) {
      const v = queue[qi]
      stack.push(v)
      for (const w of adj.get(v)!) {
        if (!dist.has(w)) {
          dist.set(w, dist.get(v)! + 1)
          queue.push(w)
        }
        if (dist.get(w) === dist.get(v)! + 1) {
          sigma.set(w, (sigma.get(w) ?? 0) + sigma.get(v)!)
          if (!pred.has(w)) pred.set(w, [])
          pred.get(w)!.push(v)
        }
      }
    }
    const delta = new Map<string, number>()
    while (stack.length) {
      const w = stack.pop()!
      for (const v of pred.get(w) ?? []) delta.set(v, (delta.get(v) ?? 0) + (sigma.get(v)! / sigma.get(w)!) * (1 + (delta.get(w) ?? 0)))
      if (w !== s) cb.set(w, cb.get(w)! + (delta.get(w) ?? 0))
    }
  }
  const max = Math.max(...cb.values(), 0)
  if (max > 0) for (const [k, v] of cb) cb.set(k, v / max)
  return cb
}
