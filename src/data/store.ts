import type {
  Category,
  Era,
  Snapshot,
  EntryVersion,
  EntryDate,
  EntryPlace,
  PageTemplate,
  RichDoc,
  PageTemplatePatch,
  MapInfo,
  MapPin,
  EraPatch,
  TimelineEvent,
  TimelineEventPatch,
  CategoryPatch,
  Entry,
  EntryPatch,
  EntrySummary,
  FieldDef,
  FieldPatch,
  Link,
  LinkView,
  Trait,
  TraitPatch,
  Universe,
  UniversePatch,
  UniverseExport,
} from './types'

/**
 * The one door to all data. The UI only ever talks to this interface.
 * Today it is backed by local SQLite (SqlStore). For multi-user, add a second implementation that
 * calls a hosted backend (e.g. Supabase or a small API server) and pick it in src/data/index.ts.
 */
export interface DataStore {
  listUniverses(): Promise<Universe[]>
  getUniverse(id: string): Promise<Universe | null>
  createUniverse(input: { name: string; description: string; icon: string; image?: string | null }): Promise<Universe>
  updateUniverse(id: string, patch: UniversePatch): Promise<void>
  deleteUniverse(id: string): Promise<void>


  listEntries(universeId: string): Promise<EntrySummary[]>
  getEntry(id: string): Promise<Entry | null>
  /** Without a templateId, the entry gets its categories' default entry type. */
  createEntry(universeId: string, categoryIds: string[], name: string, templateId?: string | null): Promise<Entry>
  updateEntry(id: string, patch: EntryPatch): Promise<void>
  deleteEntry(id: string): Promise<void>
  search(universeId: string, query: string, limit?: number): Promise<EntrySummary[]>
  listTags(universeId: string): Promise<string[]>

  /** Links to and from an entry. */
  listLinks(entryId: string): Promise<LinkView[]>
  listLinkLabels(universeId: string): Promise<string[]>
  /** Every link in a universe (for the Web). */
  listAllLinks(universeId: string): Promise<Link[]>
  listWebPositions(universeId: string): Promise<{ entryId: string; x: number; y: number }[]>
  saveWebPositions(universeId: string, list: { entryId: string; x: number; y: number }[], replaceAll?: boolean): Promise<void>
  createLink(universeId: string, fromId: string, toId: string, label: string): Promise<Link>
  updateLink(id: string, label: string): Promise<void>
  deleteLink(id: string): Promise<void>

  /** Traits (field templates) with their fields, in display order. */
  listTraits(universeId: string): Promise<Trait[]>
  listPageTemplates(universeId: string): Promise<PageTemplate[]>
  createPageTemplate(universeId: string, name: string, style?: PageTemplate['style'], body?: RichDoc | null): Promise<PageTemplate>
  updatePageTemplate(id: string, patch: PageTemplatePatch): Promise<void>
  deletePageTemplate(id: string): Promise<void>
  countTemplateUses(templateId: string): Promise<number>
  createTrait(universeId: string, name: string): Promise<Trait>
  updateTrait(id: string, patch: TraitPatch): Promise<void>
  deleteTrait(id: string): Promise<void>
  createField(traitId: string, input: Pick<FieldDef, 'name' | 'kind'>): Promise<FieldDef>
  updateField(id: string, patch: FieldPatch): Promise<void>
  deleteField(id: string): Promise<void>

  listCategories(universeId: string): Promise<Category[]>
  createCategory(universeId: string, parentId: string | null, input: { name: string; singular?: string; icon?: string }): Promise<Category>
  updateCategory(id: string, patch: CategoryPatch): Promise<void>
  /** Children move up to the deleted category's parent, and so do its entries (never deletes entries). */
  deleteCategory(id: string): Promise<void>

  // ---- Timeline ----
  /** The universe's calendar (raw JSON; normalise with calendar.ts). */
  getCalendar(universeId: string): Promise<unknown>
  setCalendar(universeId: string, calendar: unknown): Promise<void>
  listEras(universeId: string): Promise<Era[]>
  createEra(universeId: string, input: Omit<Era, 'id' | 'universeId'>): Promise<Era>
  updateEra(id: string, patch: EraPatch): Promise<void>
  /** Sub-eras move up to the deleted era's parent. */
  deleteEra(id: string): Promise<void>
  listEvents(universeId: string): Promise<TimelineEvent[]>
  /** Every filled-in Date field, for putting entries on the timeline automatically. */
  listEntryDates(universeId: string): Promise<EntryDate[]>
  listEntryPlaces(universeId: string): Promise<EntryPlace[]>
  listFieldValues(fieldId: string): Promise<{ entryId: string; value: unknown }[]>
  addAsset(universeId: string, data: string): Promise<string>
  getAsset(id: string): Promise<string | null>
  createEvent(universeId: string, input: Omit<TimelineEvent, 'id' | 'universeId'>): Promise<TimelineEvent>
  updateEvent(id: string, patch: TimelineEventPatch): Promise<void>
  deleteEvent(id: string): Promise<void>

  // ---- Backup ----
  /** Everything in a universe as plain data (images included), for a .providence.json file. */
  exportUniverse(universeId: string): Promise<UniverseExport>
  /** Adds an exported universe as a new universe (fresh ids, never overwrites). Returns its id. */
  importUniverse(data: UniverseExport): Promise<string>

  // ---- History ----
  listSnapshots(universeId: string): Promise<Snapshot[]>
  createSnapshot(universeId: string, reason: Snapshot['reason'], label?: string): Promise<Snapshot>
  getSnapshotData(id: string): Promise<UniverseExport | null>
  deleteSnapshot(id: string): Promise<void>
  /** Rolls a universe back to a snapshot (a "before-restore" snapshot is taken first). */
  restoreSnapshot(id: string): Promise<void>
  /** Replaces a universe's contents with an exported file (a snapshot of the current state is taken first). */
  replaceUniverse(universeId: string, data: UniverseExport): Promise<void>
  /** Distinct earlier versions of one entry found in its universe's snapshots, newest first. */
  listEntryVersions(entryId: string): Promise<EntryVersion[]>
  /** Puts one entry back the way it was in a snapshot (a universe snapshot is taken first). */
  restoreEntryVersion(entryId: string, snapshotId: string): Promise<void>
  /** Adds a snapshot as a separate new universe. Returns its id. */
  restoreSnapshotAsCopy(id: string): Promise<string>
  /** Takes an automatic snapshot of each universe edited since its last one (if enough time has passed). */
  autoSnapshot(minMinutes: number, quietSeconds: number, keepAuto: number): Promise<void>

  // ---- Maps ----
  getMap(universeId: string, owner: string): Promise<MapInfo | null>
  setMapImage(universeId: string, owner: string, image: string | null, width: number, height: number): Promise<void>
  listPins(universeId: string, owner: string): Promise<MapPin[]>
  /** Owners ("world" or entry ids) that have a map image or pins. */
  listMapOwners(universeId: string): Promise<string[]>
  addPin(universeId: string, owner: string, entryId: string, x: number, y: number): Promise<MapPin>
  movePin(id: string, x: number, y: number): Promise<void>
  removePin(id: string): Promise<void>
}
