import type { Category } from './data'

/** Helpers for walking a type's category tree (categories are stored flat with parentId). */

export function childrenOf(cats: Category[], parentId: string | null) {
  return cats.filter((c) => c.parentId === parentId).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
}

/** The category and its ancestors, root first. */
export function pathTo(cats: Category[], id: string | null): Category[] {
  const byId = new Map(cats.map((c) => [c.id, c]))
  const out: Category[] = []
  let cur = id ? byId.get(id) : undefined
  while (cur && out.length < 50) {
    out.unshift(cur)
    cur = cur.parentId ? byId.get(cur.parentId) : undefined
  }
  return out
}

/** The category id plus every descendant id. */
export function subtreeIds(cats: Category[], id: string): Set<string> {
  const ids = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const c of cats) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) ids.add(c.id), (grew = true)
  }
  return ids
}

/** Depth-first flattening for indented lists and <select>s. */
export function flatten(cats: Category[], parentId: string | null = null, depth = 0): { cat: Category; depth: number }[] {
  return childrenOf(cats, parentId).flatMap((c) => [{ cat: c, depth }, ...flatten(cats, c.id, depth + 1)])
}

/** The default entry type for new entries in a category: its own, else the nearest ancestor's. */
export function defaultTemplateFor(cats: Category[], id: string | null): string | null {
  const path = pathTo(cats, id)
  for (let i = path.length - 1; i >= 0; i--) if (path[i].defaultTemplateId) return path[i].defaultTemplateId
  return null
}

export function rootOf(cats: Category[], id: string): Category | undefined {
  return pathTo(cats, id)[0]
}

/** A category's icon, inherited from the nearest ancestor that has one. */
export function iconOf(cats: Category[], id: string | null | undefined): string {
  const path = pathTo(cats, id ?? null)
  for (let i = path.length - 1; i >= 0; i--) if (path[i].icon) return path[i].icon
  return 'folder'
}

/** "Weapon" for a category named "Weapons" with singular "Weapon"; falls back to the name. */
export function singularOf(cat: Category | undefined): string {
  return cat ? cat.singular || cat.name : 'Entry'
}

/** True if the entry is in the category or anywhere below it. */
export function entryIn(cats: Category[], entryCategoryIds: string[], catId: string): boolean {
  const ids = subtreeIds(cats, catId)
  return entryCategoryIds.some((c) => ids.has(c))
}
