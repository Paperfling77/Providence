import { ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Modal } from './ui'

const VIEW = 320 // on-screen crop box, px
const OUT = 512 // saved image size, px
const MAX_ZOOM = 5

/**
 * Square crop dialog: drag to move the image, scroll or use the slider to zoom.
 * The image always covers the whole crop box, so the result never has empty edges.
 */
export default function ImageCropper({ src, onSave, onClose }: { src: string; onSave: (dataUrl: string) => void; onClose: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 }) // image top-left within the crop box
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null)

  useEffect(() => {
    const i = new Image()
    i.onload = () => {
      const s = VIEW / Math.min(i.width, i.height)
      setImg(i)
      setZoom(1)
      setPos({ x: (VIEW - i.width * s) / 2, y: (VIEW - i.height * s) / 2 })
    }
    i.src = src
  }, [src])

  if (!img) return null
  const base = VIEW / Math.min(img.width, img.height)
  const scale = base * zoom
  const w = img.width * scale
  const h = img.height * scale

  const clamp = (p: { x: number; y: number }, sw = w, sh = h) => ({
    x: Math.min(0, Math.max(VIEW - sw, p.x)),
    y: Math.min(0, Math.max(VIEW - sh, p.y)),
  })

  /** Zoom while keeping the point under (cx, cy) in the crop box fixed. */
  const zoomTo = (z: number, cx = VIEW / 2, cy = VIEW / 2) => {
    const nz = Math.min(MAX_ZOOM, Math.max(1, z))
    const ns = base * nz
    const ix = (cx - pos.x) / scale
    const iy = (cy - pos.y) / scale
    setZoom(nz)
    setPos(clamp({ x: cx - ix * ns, y: cy - iy * ns }, img.width * ns, img.height * ns))
  }

  const save = () => {
    const c = document.createElement('canvas')
    c.width = c.height = OUT
    const side = VIEW / scale
    c.getContext('2d')!.drawImage(img, -pos.x / scale, -pos.y / scale, side, side, 0, 0, OUT, OUT)
    onSave(c.toDataURL('image/webp', 0.9))
    onClose()
  }

  return (
    <Modal title="Crop image" onClose={onClose} width="max-w-md">
      <div className="flex flex-col items-center">
        <div
          className="relative cursor-grab touch-none overflow-hidden rounded-2xl bg-sunken select-none active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (d) setPos(clamp({ x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }))
          }}
          onPointerUp={() => (drag.current = null)}
          onWheel={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top)
          }}
        >
          <img
            src={src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none"
            style={{ left: pos.x, top: pos.y, width: w, height: h }}
          />
          {/* rule-of-thirds guide */}
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 rounded-2xl ring-2 ring-white/70 ring-inset">
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="border border-white/15" />
            ))}
          </div>
        </div>

        <div className="mt-4 flex w-full items-center gap-3 px-2">
          <button className="btn-ghost !p-1" onClick={() => zoomTo(zoom / 1.25)} aria-label="Zoom out">
            <ZoomOut className="size-4" />
          </button>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(e) => zoomTo(Number(e.target.value))}
            className="flex-1 accent-[var(--accent)]"
            aria-label="Zoom"
          />
          <button className="btn-ghost !p-1" onClick={() => zoomTo(zoom * 1.25)} aria-label="Zoom in">
            <ZoomIn className="size-4" />
          </button>
        </div>
        <p className="mt-2 text-xs text-faint">Drag to reposition · scroll to zoom</p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save}>Save</button>
      </div>
    </Modal>
  )
}
