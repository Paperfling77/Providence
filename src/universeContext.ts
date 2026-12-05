import { createContext, useContext } from 'react'
import type { Calendar } from './calendar'
import type { Category, EntrySummary, FieldDef, Trait, Universe } from './data'

export interface UniverseCtx {
  universe: Universe
  entries: EntrySummary[]
  entryById: Map<string, EntrySummary>
  traits: Trait[]
  traitById: Map<string, Trait>
  fieldById: Map<string, FieldDef>
  categories: Category[]
  /** The universe's in-world calendar (for date fields and the timeline). */
  calendar: Calendar
  categoryById: Map<string, Category>
  /** Top-level folders in the sidebar. */
  roots: Category[]
  /** Icon for an entry: its template's icon (folders are only for organising). */
  entryIcon: (e: Pick<EntrySummary, 'categoryIds' | 'templateId'>) => string
  /** Its template's colour, or '' for none. */
  entryColor: (e: Pick<EntrySummary, 'templateId'>) => string
  /** "Character", "Faction"… the entry's template name. */
  entryKind: (e: Pick<EntrySummary, 'templateId'>) => string
  /**
   * Creates an entry and opens it. Without a templateId the user is asked to choose a template
   * first (pass null for "no template").
   */
  newEntry: (folderId: string | null, name?: string, templateId?: string | null) => void
  openPalette: () => void
  /** Editing (true) or just reading (false). Always false for people with view-only access. */
  editing: boolean
  /** Whether this person may edit at all (not a viewer of a shared universe). */
  canEdit: boolean
  setEditing: (on: boolean) => void
}

export const UniverseContext = createContext<UniverseCtx | null>(null)

export function useUniverse() {
  const c = useContext(UniverseContext)
  if (!c) throw new Error('useUniverse outside UniverseLayout')
  return c
}
