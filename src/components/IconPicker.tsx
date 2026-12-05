import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ALL_ICON_NAMES } from '../icons'
import { Icon } from './ui'

const PAGE = 240

/**
 * Searchable grid of every Lucide icon. With no search, `suggested` icons are shown first.
 * Icons render in pages as you scroll, since there are over 2,000.
 */
export default function IconPicker({
  value,
  onChange,
  suggested = [],
  leading,
  autoFocus,
}: {
  value: string
  onChange: (name: string) => void
  suggested?: string[]
  /** Extra tile before the grid, e.g. "Inherit". */
  leading?: ReactNode
  autoFocus?: boolean
}) {
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const sentinel = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)

  const query = q.trim().toLowerCase().replace(/\s+/g, '-')
  const results = useMemo(() => {
    if (!query) return ALL_ICON_NAMES
    const starts = ALL_ICON_NAMES.filter((n) => n.startsWith(query))
    const has = ALL_ICON_NAMES.filter((n) => !n.startsWith(query) && n.includes(query))
    return [...starts, ...has]
  }, [query])

  useEffect(() => {
    setLimit(PAGE)
    box.current?.scrollTo({ top: 0 })
  }, [query])

  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((es) => es[0].isIntersecting && setLimit((l) => l + PAGE), { root: box.current, rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [results])

  const tile = (name: string) => (
    <button
      type="button"
      key={name}
      title={name}
      onClick={() => onChange(name)}
      className={`flex aspect-square items-center justify-center rounded-lg border ${value === name ? 'border-accent bg-accent-soft text-accent-ink' : 'border-transparent text-muted hover:border-line hover:bg-hover'}`}
    >
      <Icon name={name} />
    </button>
  )

  return (
    <div className="rounded-lg border border-line">
      <div className="relative border-b border-line">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-faint" />
        <input
          autoFocus={autoFocus}
          className="w-full bg-transparent py-2 pr-3 pl-8 text-sm outline-none placeholder:text-faint"
          placeholder={`Search ${ALL_ICON_NAMES.length.toLocaleString()} icons`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (results[0]) onChange(results[0])
            }
          }}
        />
        {value && (
          <span className="absolute top-2 right-2 flex items-center gap-1 rounded-md bg-sunken px-1.5 py-0.5 text-xs text-muted">
            <Icon name={value} className="size-3" /> {value}
          </span>
        )}
      </div>
      <div ref={box} className="h-56 overflow-y-auto p-1.5">
        {!query && (leading || suggested.length > 0) && (
          <>
            <div className="mb-1 px-1 text-[11px] font-medium tracking-wide text-faint uppercase">Suggested</div>
            <div className="mb-2 grid grid-cols-10 gap-1">
              {leading}
              {suggested.map(tile)}
            </div>
            <div className="mb-1 px-1 text-[11px] font-medium tracking-wide text-faint uppercase">All icons</div>
          </>
        )}
        <div className="grid grid-cols-10 gap-1">{results.slice(0, limit).map(tile)}</div>
        {!results.length && <p className="px-2 py-6 text-center text-sm text-faint">No icons match “{q}”</p>}
        {limit < results.length && <div ref={sentinel} className="h-4" />}
      </div>
    </div>
  )
}
