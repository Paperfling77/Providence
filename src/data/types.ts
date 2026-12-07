/** Core records. Everything the UI shows comes from these shapes, whichever backend stores them. */

export interface Universe {
  id: string
  name: string
  description: string
  icon: string
  /** Cover image (data URL); shown instead of the icon when set. */
  image: string | null // a key in src/icons.ts
  createdAt: string
  updatedAt: string
  entryCount?: number
}

/** TipTap document JSON. */
export type RichDoc = { type: 'doc'; content?: unknown[] }

/** What kind of value a custom field holds. */
export type FieldKind = 'text' | 'number' | 'boolean' | 'select' | 'multiselect' | 'entry' | 'ingredients' | 'date' | 'location'

export interface FieldDef {
  id: string
  traitId: string
  name: string
  kind: FieldKind
  unit?: string // number
  choices?: string[] // select / multiselect
  /** entry / ingredients: only allow entries using this template (e.g. Members → Character). */
  refTemplateId?: string | null
  /** entry / ingredients: only allow entries using one of these templates (e.g. Race → Character, Entity). */
  refTemplateIds?: string[]
  /** Older limit by folder; still honoured if refTemplateId isn't set. */
  refCategoryId?: string | null
  /** text / number / entry: holds a list of values instead of one (e.g. Members → many characters). */
  multiple?: boolean
  /** date: a period (from → until) instead of a single moment. Value is { start, end } in calendar ticks. */
  range?: boolean
  sort: number
}

/**
 * An entry type (called a trait in code): a named set of fields. Every entry has one, and editing it
 * changes the fields of every entry of that type.
 */
export interface Trait {
  id: string
  universeId: string
  name: string
  icon: string
  /** Hex colour for the icon and Web dots; empty = default accent. */
  color: string
  description: string
  sort: number
  /** 'document' = long-form writing (lore, narrative): a reading layout without the fields panel. */
  layout: TemplateLayout
  /** Entries of this template are places: they can have their own map and are offered for pinning. */
  isPlace: boolean
  fields: FieldDef[]
}
export type TemplateLayout = 'standard' | 'document'

/**
 * A page template (like a Fandom template): a reusable piece of content (infobox, notice, block)
 * inserted into entries. `{{Field}}` placeholders in its body are filled in per entry, so the
 * design lives here and every entry using it updates when it changes.
 */
export interface PageTemplate {
  id: string
  universeId: string
  name: string
  description: string
  /** block = plain content; infobox = a card beside the text; notice = a coloured banner. */
  style: PageTemplateStyle
  color: string
  body: RichDoc | null
  sort: number
  updatedAt: string
}
export type PageTemplateStyle = 'block' | 'infobox' | 'notice'
export type PageTemplatePatch = Partial<Pick<PageTemplate, 'name' | 'description' | 'style' | 'color' | 'body' | 'sort'>>

/**
 * A node in the universe's category tree. Top-level categories are the sidebar sections
 * (Characters, Items…); below them are subcategories (Weapon › Sword). Entries can be in several.
 * Entries placed in a category get its default traits (and its ancestors').
 */
export interface Category {
  id: string
  universeId: string
  parentId: string | null
  name: string // plural/display name: "Characters", "Swords" or "Sword"
  singular: string // for "New Character"; empty = derived from name
  icon: string // empty = inherit from parent
  /** Entry type given to new entries here (and below, unless a subcategory sets its own). */
  defaultTemplateId: string | null
  sort: number
}

export type Ingredient = { id: string; qty: number }
/** Field values keyed by FieldDef id. */
export type FieldValues = Record<string, unknown>

export interface Entry {
  id: string
  universeId: string
  categoryIds: string[]
  /** The entry's type (a Trait id): decides which fields it has. */
  templateId: string | null
  fields: FieldValues
  name: string
  summary: string
  body: RichDoc | null
  tags: string[]
  image: string | null // data URL
  /** Extra pictures shown in the entry's gallery. */
  gallery: GalleryImage[]
  /** Sound clips: voice lines, music, ambience… */
  audio: AudioClip[]
  createdAt: string
  updatedAt: string
}

export interface AudioClip {
  id: string
  src: string // data URL
  name: string
}

export interface GalleryImage {
  id: string
  src: string // data URL
  caption: string
}

export type EntrySummary = Pick<Entry, 'id' | 'universeId' | 'categoryIds' | 'templateId' | 'name' | 'summary' | 'tags' | 'image' | 'updatedAt'>

/**
 * "manual" links are made in the Connections panel; "mention" links come from @mentions and text links;
 * "field" links come from entry/ingredient fields (their label is the FieldDef id).
 */
export type LinkSource = 'manual' | 'mention' | 'field'

export interface Link {
  id: string
  universeId: string
  fromId: string
  toId: string
  label: string
  source: LinkSource
  createdAt: string
}

/** A link seen from one entry, with the entry on the other end filled in. */
export interface LinkView {
  link: Link
  direction: 'out' | 'in'
  other: EntrySummary
}

/** `fields` is merged into the existing values; set a key to null to clear it. */
export type EntryPatch = Partial<Pick<Entry, 'name' | 'summary' | 'body' | 'tags' | 'image' | 'gallery' | 'audio' | 'categoryIds' | 'templateId' | 'fields'>>
export type TraitPatch = Partial<Pick<Trait, 'name' | 'icon' | 'color' | 'description' | 'layout' | 'isPlace'>>
export type FieldPatch = Partial<Pick<FieldDef, 'name' | 'kind' | 'unit' | 'choices' | 'refCategoryId' | 'refTemplateId' | 'refTemplateIds' | 'multiple' | 'range' | 'sort'>>
export type CategoryPatch = Partial<Pick<Category, 'name' | 'singular' | 'icon' | 'parentId' | 'defaultTemplateId' | 'sort'>>
/** A period on the timeline. Eras nest (Third Age › Goblin Wars) via parentId. Times are calendar ticks. */
export interface Era {
  id: string
  universeId: string
  parentId: string | null
  name: string
  color: string
  start: number
  end: number
}

/** Something on the timeline: either linked to an entry, or a quick note (title, text, image). */
export interface TimelineEvent {
  id: string
  universeId: string
  entryId: string | null
  title: string
  text: string
  image: string | null
  color: string
  start: number
  /** null = a single moment */
  end: number | null
}

/**
 * A map. `owner` is "world" for the top-level map, or the id of the location entry it belongs to.
 * Pins are in map space: image pixels, or a fixed canvas for blank maps.
 */
export interface MapInfo {
  owner: string
  image: string | null
  width: number
  height: number
}

export interface MapPin {
  id: string
  owner: string
  entryId: string
  x: number
  y: number
}

/** File format for exported universes. */
export interface UniverseExport {
  format: 'providence-universe'
  /** Database schema version the rows come from. */
  schema: number
  exportedAt: string
  name: string
  tables: Record<string, Record<string, unknown>[]>
}

/** A date filled into an entry's Date field; shown on the timeline automatically. */
/** Where an entry is, from a Location field (it then belongs on that place's map). */
export interface EntryPlace {
  entryId: string
  placeId: string
  fieldName: string
}

export interface EntryDate {
  entryId: string
  fieldId: string
  fieldName: string
  start: number
  end: number | null
}

/** A saved copy of a whole universe at a point in time (kept on this device). */
export interface Snapshot {
  id: string
  universeId: string
  createdAt: string
  /** auto = taken after a stretch of editing; backup = taken when backing up; manual; before-restore */
  reason: 'auto' | 'backup' | 'manual' | 'before-restore'
  label: string
  entryCount: number
  size: number // bytes of the stored copy
}

/** How an entry looked in one snapshot (for per-entry history). */
export interface EntryVersion {
  snapshotId: string
  createdAt: string
  reason: Snapshot['reason']
  entry: Entry
}

export type EraPatch = Partial<Omit<Era, 'id' | 'universeId'>>
export type TimelineEventPatch = Partial<Omit<TimelineEvent, 'id' | 'universeId'>>

export type UniversePatch = Partial<Pick<Universe, 'name' | 'description' | 'icon' | 'image'>>

/** The templates an entry/ingredients field accepts (empty = any). */
export function allowedTemplates(f: Pick<FieldDef, 'refTemplateIds' | 'refTemplateId'>): string[] {
  if (f.refTemplateIds?.length) return f.refTemplateIds
  return f.refTemplateId ? [f.refTemplateId] : []
}
