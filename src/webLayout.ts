import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'

/**
 * "Regenerate" layout for the Web: tries several arrangements and keeps the most readable one.
 *
 * 1. Finds clusters (groups of entries more linked to each other than to the rest).
 * 2. Places the clusters so related ones sit next to each other, then each entry near its
 *    cluster's centre (well-connected entries nearest the middle).
 * 3. Settles each try with forces, then scores it: crossing lines, overlapping dots and lines far
 *    longer or shorter than they should be all count against it. The best try wins.
 * 4. Entries with no links are tidied into a grid underneath, ordered by template.
 */

export interface LayoutNode {
  id: string
  r: number // dot radius
  group: string // template id, for arranging unlinked entries
}
export interface LayoutEdge {
  a: string
  b: string
  w: number // weight: connections/fields count more than mentions
}
type P = { x: number; y: number }

interface SNode extends SimulationNodeDatum {
  id: string
  r: number
  c: number // cluster index
}
interface SEdge extends SimulationLinkDatum<SNode> {
  w: number
  same: boolean
}

function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Weighted label propagation: each entry joins the cluster most of its link weight points into. */
function clusters(ids: string[], adj: Map<string, Map<string, number>>, rand: () => number) {
  const label = new Map(ids.map((id) => [id, id]))
  const order = [...ids]
  for (let round = 0; round < 25; round++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    let changed = false
    for (const id of order) {
      const score = new Map<string, number>()
      for (const [n, w] of adj.get(id) ?? []) score.set(label.get(n)!, (score.get(label.get(n)!) ?? 0) + w)
      let best = label.get(id)!
      let bestW = score.get(best) ?? 0
      for (const [l, w] of score) if (w > bestW + 1e-9) (best = l), (bestW = w)
      if (best !== label.get(id)) (label.set(id, best), (changed = true))
    }
    if (!changed) break
  }
  const index = new Map<string, number>()
  return new Map(ids.map((id) => [id, index.get(label.get(id)!) ?? index.set(label.get(id)!, index.size).get(label.get(id)!)!]))
}

function crosses(p1: P, p2: P, p3: P, p4: P) {
  const d = (a: P, b: P, c: P) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const d1 = d(p3, p4, p1)
  const d2 = d(p3, p4, p2)
  const d3 = d(p1, p2, p3)
  const d4 = d(p1, p2, p4)
  return d1 * d2 < 0 && d3 * d4 < 0
}

const ideal = (a: SNode, b: SNode) => 150 + a.r + b.r

/** Lower is better. */
function score(nodes: SNode[], edges: SEdge[]) {
  const at = (n: SNode | string | number) => n as SNode
  let crossings = 0
  const segs = edges.map((e) => [at(e.source), at(e.target)] as const)
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i]
    for (let j = i + 1; j < segs.length; j++) {
      const [c, d] = segs[j]
      if (a === c || a === d || b === c || b === d) continue
      if (crosses(a as P, b as P, c as P, d as P)) crossings++
    }
  }
  let overlap = 0
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]
      const b = nodes[j]
      const gap = Math.hypot(a.x! - b.x!, a.y! - b.y!) - (a.r + b.r + 24)
      if (gap < 0) overlap += -gap / (a.r + b.r)
    }
  let stretch = 0
  for (const [a, b] of segs) {
    const len = Math.hypot(a.x! - b.x!, a.y! - b.y!)
    stretch += (len / ideal(a, b) - 1) ** 2
  }
  return crossings * 4 + overlap * 30 + stretch
}

export async function optimalLayout(input: LayoutNode[], links: LayoutEdge[], tries = 8): Promise<Map<string, P>> {
  const byId = new Map(input.map((n) => [n.id, n]))
  // Merge parallel links, drop self-links and links to hidden entries.
  const w = new Map<string, number>()
  for (const l of links) {
    if (l.a === l.b || !byId.has(l.a) || !byId.has(l.b)) continue
    const k = l.a < l.b ? `${l.a}\t${l.b}` : `${l.b}\t${l.a}`
    w.set(k, (w.get(k) ?? 0) + l.w)
  }
  const adj = new Map<string, Map<string, number>>()
  for (const [k, v] of w) {
    const [a, b] = k.split('\t')
    if (!adj.has(a)) adj.set(a, new Map())
    if (!adj.has(b)) adj.set(b, new Map())
    adj.get(a)!.set(b, v)
    adj.get(b)!.set(a, v)
  }
  const linked = input.filter((n) => adj.has(n.id))
  const lonely = input.filter((n) => !adj.has(n.id))
  const degree = (id: string) => [...(adj.get(id)?.values() ?? [])].reduce((s, x) => s + x, 0)
  const pairs = [...w].map(([k, v]) => [...k.split('\t'), v] as [string, string, number])
  if (pairs.length > 1500) tries = Math.min(tries, 3) // crossing checks get slow on huge webs

  let best: { s: number; pos: Map<string, P> } | null = null
  for (let t = 0; t < tries && linked.length; t++) {
    const rand = rng(1234 + t * 7919)
    const cl = clusters(linked.map((n) => n.id), adj, rand)
    const count = Math.max(...cl.values()) + 1

    // Lay the clusters out first, as big dots linked by how much they connect.
    const area = Array.from({ length: count }, () => 0)
    for (const n of linked) area[cl.get(n.id)!] += (n.r + 60) ** 2 * 3.2
    const cw = new Map<string, number>()
    for (const [a, b, v] of pairs) {
      const ca = cl.get(a)!
      const cb = cl.get(b)!
      if (ca !== cb) cw.set(`${Math.min(ca, cb)}|${Math.max(ca, cb)}`, (cw.get(`${Math.min(ca, cb)}|${Math.max(ca, cb)}`) ?? 0) + v)
    }
    const cnodes: SNode[] = area.map((a, i) => {
      const ang = rand() * Math.PI * 2
      const d = i === 0 ? 0 : 200 + rand() * 400
      return { id: String(i), r: Math.sqrt(a / Math.PI), c: i, x: Math.cos(ang) * d, y: Math.sin(ang) * d }
    })
    const cedges = [...cw].map(([k, v]) => {
      const [a, b] = k.split('|').map(Number)
      return { source: cnodes[a], target: cnodes[b], w: v, same: false } as SEdge
    })
    const csim = forceSimulation(cnodes)
      .force('link', forceLink<SNode, SEdge>(cedges).distance((e) => (e.source as SNode).r + (e.target as SNode).r + 60).strength((e) => Math.min(1, 0.15 + e.w * 0.05)))
      .force('charge', forceManyBody<SNode>().strength((n) => -40 - n.r * 2))
      .force('collide', forceCollide<SNode>((n) => n.r + 70).iterations(3))
      .force('x', forceX(0).strength(0.06))
      .force('y', forceY(0).strength(0.06))
      .stop()
    for (let i = 0; i < 400; i++) csim.tick()

    // Entries start in their cluster, busiest ones in the middle of it.
    const maxDeg = Math.max(1, ...linked.map((n) => degree(n.id)))
    const nodes: SNode[] = linked.map((n) => {
      const c = cnodes[cl.get(n.id)!]
      const ang = rand() * Math.PI * 2
      const d = c.r * (1 - degree(n.id) / maxDeg) * (0.3 + rand() * 0.7)
      return { id: n.id, r: n.r, c: cl.get(n.id)!, x: c.x! + Math.cos(ang) * d, y: c.y! + Math.sin(ang) * d }
    })
    const nById = new Map(nodes.map((n) => [n.id, n]))
    const edges: SEdge[] = pairs.map(([a, b, v]) => ({ source: nById.get(a)!, target: nById.get(b)!, w: v, same: cl.get(a) === cl.get(b) }))
    const sim = forceSimulation(nodes)
      .force(
        'link',
        forceLink<SNode, SEdge>(edges)
          .distance((e) => ideal(e.source as SNode, e.target as SNode) * (e.same ? 1 : 1.4))
          .strength((e) => (e.same ? 0.7 : 0.15) / Math.min(degree((e.source as SNode).id), degree((e.target as SNode).id), 4) ** 0.5),
      )
      .force('charge', forceManyBody<SNode>().strength((n) => -380 - 8 * n.r).distanceMax(900))
      .force('cx', forceX<SNode>((n) => cnodes[n.c].x!).strength(0.06))
      .force('cy', forceY<SNode>((n) => cnodes[n.c].y!).strength(0.06))
      .force('collide', forceCollide<SNode>((n) => n.r + 30).strength(1).iterations(3))
      .alphaDecay(0.008)
      .velocityDecay(0.45)
      .stop()
    for (let i = 0; i < 700 && sim.alpha() > 0.002; i++) sim.tick()
    // Final pass without the cluster pull, so lines settle at natural lengths.
    sim.force('cx', null).force('cy', null).alpha(0.15)
    for (let i = 0; i < 150; i++) sim.tick()

    const s = score(nodes, edges)
    if (!best || s < best.s) best = { s, pos: new Map(nodes.map((n) => [n.id, { x: n.x!, y: n.y! }])) }
    await new Promise((r) => setTimeout(r, 0)) // keep the window responsive between tries
  }

  const pos = best?.pos ?? new Map<string, P>()
  // Centre the linked part on 0,0.
  if (pos.size) {
    const xs = [...pos.values()].map((p) => p.x)
    const ys = [...pos.values()].map((p) => p.y)
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2
    for (const p of pos.values()) (p.x -= cx), (p.y -= cy)
  }

  // Unlinked entries: a neat grid below, ordered by template so each kind sits together.
  if (lonely.length) {
    const top = pos.size ? Math.max(...[...pos].map(([id, p]) => p.y + byId.get(id)!.r)) + 160 : 0
    const span = pos.size ? Math.max(...[...pos.values()].map((p) => Math.abs(p.x))) * 2 : 0
    const cell = Math.max(...lonely.map((n) => n.r)) * 2 + 70
    const perRow = Math.max(4, Math.min(Math.ceil(Math.sqrt(lonely.length * 2)), Math.floor(Math.max(span, 600) / cell)))
    const sorted = [...lonely].sort((a, b) => a.group.localeCompare(b.group))
    sorted.forEach((n, i) => {
      const row = Math.floor(i / perRow)
      const inRow = Math.min(perRow, sorted.length - row * perRow)
      pos.set(n.id, { x: ((i % perRow) - (inRow - 1) / 2) * cell, y: top + row * cell })
    })
  }
  return pos
}
