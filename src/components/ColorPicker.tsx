import { Check } from 'lucide-react'

/** Preset swatches that read well on light and dark backgrounds. */
export const SWATCHES = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#78716c', '#64748b',
]

/** Swatches plus a custom colour. Empty value = the default accent. */
export default function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const custom = value && !SWATCHES.includes(value)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        title="Default"
        onClick={() => onChange('')}
        className={`flex size-6 items-center justify-center rounded-full border text-[10px] text-faint ${!value ? 'border-accent ring-2 ring-accent/30' : 'border-line-strong'}`}
      >
        –
      </button>
      {SWATCHES.map((c) => (
        <button
          type="button"
          key={c}
          title={c}
          onClick={() => onChange(c)}
          className="flex size-6 items-center justify-center rounded-full text-white"
          style={{ background: c, boxShadow: value === c ? `0 0 0 2px var(--surface), 0 0 0 4px ${c}` : undefined }}
        >
          {value === c && <Check className="size-3.5" />}
        </button>
      ))}
      <label
        title="Custom colour"
        className="relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-line-strong"
        style={custom ? { background: value, boxShadow: `0 0 0 2px var(--surface), 0 0 0 4px ${value}` } : { background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
      >
        <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={value || '#14b8a6'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}

/** Soft background + strong foreground for an icon tile in a given colour (falls back to accent). */
export function tint(color: string | undefined) {
  return color ? { background: `color-mix(in srgb, ${color} 16%, transparent)`, color } : undefined
}
