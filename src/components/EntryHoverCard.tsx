import { ExternalLink } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useQuery } from '../data'
import EntryPreviewContent from './EntryPreviewContent'

const W = 300
const H = 340 // roughly the tallest card, for choosing above/below

/**
 * A preview of a linked entry, shown when you rest the mouse on an @mention or entry link in a
 * description. Placed below the link (or above, if there's no room), inside the window.
 */
export default function EntryHoverCard({
  entryId,
  anchor,
  onOpen,
  onEnter,
  onLeave,
}: {
  entryId: string
  anchor: DOMRect
  onOpen: () => void
  onEnter: () => void
  onLeave: () => void
}) {
  const { data: e } = useQuery((s) => s.getEntry(entryId), [entryId])
  if (!e) return null
  const below = anchor.bottom + 8 + H < window.innerHeight || anchor.top < H
  const left = Math.min(Math.max(8, anchor.left), window.innerWidth - W - 8)
  const style = below ? { left, top: anchor.bottom + 6, width: W } : { left, bottom: window.innerHeight - anchor.top + 6, width: W }
  return createPortal(
    <div className="card fixed z-[70] overflow-hidden" style={style} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <EntryPreviewContent entry={e} />
      <div className="p-4 pt-3">
        <button className="btn-primary w-full !py-1.5" onMouseDown={(ev) => ev.preventDefault()} onClick={onOpen}>
          <ExternalLink className="size-3.5" /> Open
        </button>
      </div>
    </div>,
    document.body,
  )
}
