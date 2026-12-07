import { mergeAttributes, Node } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { ChartColumn, ChartLine, ChartPie, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Modal } from '../ui'

export type ChartKind = 'bar' | 'line' | 'pie'
export interface ChartRow {
  label: string
  value: number
}

/** Colours for chart series / slices: distinct, and readable on light and dark themes. */
const COLORS = ['#14b8a6', '#6366f1', '#f59e0b', '#ef4444', '#a855f7', '#22c55e', '#0ea5e9', '#ec4899']

/**
 * A chart block in a description: bar, line or pie, from a small list of labels and values.
 * Stored in the text itself, so it syncs and co-edits like everything else.
 */
export const Chart = Node.create({
  name: 'chart',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      kind: { default: 'bar' as ChartKind },
      title: { default: '' },
      rows: {
        default: [
          { label: 'A', value: 3 },
          { label: 'B', value: 5 },
          { label: 'C', value: 2 },
        ] as ChartRow[],
        parseHTML: (el) => JSON.parse(el.getAttribute('data-rows') || '[]'),
        renderHTML: (a) => ({ 'data-rows': JSON.stringify(a.rows) }),
      },
      /** Set when inserted, so its editor opens right away. */
      fresh: { default: false, rendered: false },
    }
  },
  parseHTML: () => [{ tag: 'div[data-chart]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-chart': '' })],
  addNodeView() {
    return ReactNodeViewRenderer(ChartView)
  },
})

function ChartView({ node, updateAttributes, editor, deleteNode, selected }: NodeViewProps) {
  const { kind, title, rows, fresh } = node.attrs as { kind: ChartKind; title: string; rows: ChartRow[]; fresh: boolean }
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (fresh && editor.isEditable) {
      setEditing(true)
      updateAttributes({ fresh: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <NodeViewWrapper className={`chart-block group relative my-3 rounded-lg border bg-sunken/40 p-3 ${selected ? 'border-accent' : 'border-line'}`} data-drag-handle>
      {title && <div className="mb-2 text-center text-sm font-semibold">{title}</div>}
      <ChartSvg kind={kind} rows={rows} />
      {editor.isEditable && (
        <button
          type="button"
          className="btn-secondary absolute top-2 right-2 !px-2 !py-1 text-xs opacity-0 transition group-hover:opacity-100"
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3" /> Edit chart
        </button>
      )}
      {editing && (
        <ChartEditor
          kind={kind}
          title={title}
          rows={rows}
          onSave={(v) => (updateAttributes(v), setEditing(false))}
          onDelete={() => (deleteNode(), setEditing(false))}
          onClose={() => setEditing(false)}
        />
      )}
    </NodeViewWrapper>
  )
}

/** Draws the chart (scales to the width available). */
export function ChartSvg({ kind, rows }: { kind: ChartKind; rows: ChartRow[] }) {
  const data = rows.filter((r) => Number.isFinite(r.value))
  if (!data.length) return <p className="py-6 text-center text-sm text-faint">No data yet.</p>
  const W = 600
  const H = 260
  if (kind === 'pie') {
    const total = data.reduce((s, r) => s + Math.max(0, r.value), 0) || 1
    let a = -Math.PI / 2
    const cx = 130
    const cy = H / 2
    const R = 110
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
        {data.map((r, i) => {
          const frac = Math.max(0, r.value) / total
          const a2 = a + frac * Math.PI * 2
          const large = a2 - a > Math.PI ? 1 : 0
          const p = frac >= 0.9999
            ? `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R} Z`
            : `M ${cx} ${cy} L ${cx + R * Math.cos(a)} ${cy + R * Math.sin(a)} A ${R} ${R} 0 ${large} 1 ${cx + R * Math.cos(a2)} ${cy + R * Math.sin(a2)} Z`
          a = a2
          return <path key={i} d={p} fill={COLORS[i % COLORS.length]} stroke="var(--surface)" strokeWidth="2" />
        })}
        {data.map((r, i) => (
          <g key={i} transform={`translate(280, ${30 + i * 26})`}>
            <rect width="14" height="14" rx="3" fill={COLORS[i % COLORS.length]} />
            <text x="22" y="12" fontSize="14" fill="var(--ink)">
              {r.label} · {r.value} ({Math.round((Math.max(0, r.value) / total) * 100)}%)
            </text>
          </g>
        ))}
      </svg>
    )
  }
  const max = Math.max(0, ...data.map((r) => r.value))
  const min = Math.min(0, ...data.map((r) => r.value))
  const pad = { l: 44, r: 12, t: 12, b: 34 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const y = (v: number) => pad.t + ih - ((v - min) / (max - min || 1)) * ih
  const ticks = [min, min + (max - min) / 2, max].map((v) => Math.round(v * 100) / 100)
  const step = iw / data.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={pad.l - 6} y={y(t) + 4} fontSize="12" textAnchor="end" fill="var(--faint)">{t}</text>
        </g>
      ))}
      {kind === 'bar'
        ? data.map((r, i) => (
            <rect key={i} x={pad.l + i * step + step * 0.18} width={step * 0.64} y={Math.min(y(r.value), y(0))} height={Math.abs(y(r.value) - y(0))} rx="3" fill={COLORS[0]} />
          ))
        : (
          <>
            <polyline fill="none" stroke={COLORS[1]} strokeWidth="3" strokeLinejoin="round" points={data.map((r, i) => `${pad.l + i * step + step / 2},${y(r.value)}`).join(' ')} />
            {data.map((r, i) => <circle key={i} cx={pad.l + i * step + step / 2} cy={y(r.value)} r="4" fill={COLORS[1]} />)}
          </>
        )}
      {data.map((r, i) => (
        <text key={i} x={pad.l + i * step + step / 2} y={H - 12} fontSize="12" textAnchor="middle" fill="var(--muted)">
          {r.label.length > 12 ? r.label.slice(0, 11) + '…' : r.label}
        </text>
      ))}
    </svg>
  )
}

function ChartEditor({
  kind,
  title,
  rows,
  onSave,
  onDelete,
  onClose,
}: {
  kind: ChartKind
  title: string
  rows: ChartRow[]
  onSave: (v: { kind: ChartKind; title: string; rows: ChartRow[] }) => void
  onDelete: () => void
  onClose: () => void
}) {
  const [k, setK] = useState(kind)
  const [t, setT] = useState(title)
  const [r, setR] = useState<{ label: string; value: string }[]>(rows.map((x) => ({ label: x.label, value: String(x.value) })))
  const clean = r.filter((x) => x.label.trim() || x.value.trim()).map((x) => ({ label: x.label.trim(), value: Number(x.value) || 0 }))
  return (
    <Modal title="Chart" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex gap-2">
          {(
            [
              ['bar', ChartColumn, 'Bars'],
              ['line', ChartLine, 'Line'],
              ['pie', ChartPie, 'Pie'],
            ] as const
          ).map(([v, I, label]) => (
            <button key={v} type="button" onClick={() => setK(v)} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-2 text-sm ${k === v ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line hover:bg-hover'}`}>
              <I className="size-4" /> {label}
            </button>
          ))}
        </div>
        <div>
          <label className="label">Title</label>
          <input className="input" value={t} onChange={(e) => setT(e.target.value)} placeholder="Optional" />
        </div>
        <div>
          <div className="label">Data</div>
          <div className="max-h-64 space-y-1.5 overflow-y-auto">
            {r.map((row, i) => (
              <div key={i} className="flex gap-1.5">
                <input className="input flex-1 !py-1.5" placeholder="Label" value={row.label} onChange={(e) => setR(r.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <input className="input w-28 !py-1.5" placeholder="Value" inputMode="decimal" value={row.value} onChange={(e) => setR(r.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <button type="button" className="btn-ghost !p-1.5 hover:text-danger" onClick={() => setR(r.filter((_, j) => j !== i))} aria-label="Remove row">
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </div>
          <button type="button" className="btn-ghost mt-1.5 text-xs" onClick={() => setR([...r, { label: '', value: '' }])}>
            <Plus className="size-3.5" /> Add row
          </button>
        </div>
        <div className="rounded-lg border border-line p-2">
          <ChartSvg kind={k} rows={clean} />
        </div>
        <div className="flex items-center justify-between">
          <button type="button" className="btn-ghost text-xs hover:text-danger" onClick={onDelete}>
            <Trash2 className="size-3.5" /> Remove chart
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-primary" onClick={() => onSave({ kind: k, title: t.trim(), rows: clean })}>Save</button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
