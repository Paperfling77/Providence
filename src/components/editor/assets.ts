import { db } from '../../data'

/** Looks up an asset's picture (waiting a while if it hasn't synced to this device yet). */
const assetCache = new Map<string, Promise<string | null>>()
export function resolveAsset(id: string): Promise<string | null> {
  let p = assetCache.get(id)
  if (!p) {
    p = (async () => {
      for (let i = 0; i < 90; i++) {
        const d = await db().getAsset(id)
        if (d) return d
        await new Promise((r) => setTimeout(r, 2000))
      }
      return null
    })()
    p.then((d) => d ?? assetCache.delete(id))
    assetCache.set(id, p)
  }
  return p
}
