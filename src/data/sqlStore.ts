import type { DataStore } from './store'
import { STARTER_CATEGORIES, STARTER_TRAITS, type StarterCategory } from './starterTemplates'
import type {
  Category,
  Era,
  Snapshot,
  EntryVersion,
  EntryDate,
  EntryPlace,
  PageTemplate,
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
  FieldValues,
  Ingredient,
  Link,
  LinkView,
  RichDoc,
  Trait,
  TraitPatch,
  Universe,
  UniversePatch,
  UniverseExport,
} from './types'

/** Minimal SQL runner. Implemented by Tauri's SQL plugin (desktop) and sql.js (browser preview). */
export interface Sql {
  select<T = Record<string, unknown>>(query: string, params?: unknown[]): Promise<T[]>
  execute(query: string, params?: unknown[]): Promise<void>
}

/**
 * How each synced table identifies a row and which universe it belongs to (as SQL over a
 * NEW./OLD. row). Shared with the cloud sync engine.
 */
export const SYNC_TABLES: { tbl: string; key: string; uni: string; pk: string[] }[] = [
  { tbl: 'universes', key: 'R.id', uni: 'R.id', pk: ['id'] },
  { tbl: 'entry_types', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'categories', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'traits', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'field_defs', key: 'R.id', uni: '(SELECT universe_id FROM traits WHERE id = R.trait_id)', pk: ['id'] },
  { tbl: 'entries', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'entry_categories', key: "R.entry_id || '|' || R.category_id", uni: '(SELECT universe_id FROM entries WHERE id = R.entry_id)', pk: ['entry_id', 'category_id'] },
  { tbl: 'links', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'eras', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'timeline_events', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'maps', key: 'R.owner', uni: 'R.universe_id', pk: ['universe_id', 'owner'] },
  { tbl: 'map_pins', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'web_positions', key: 'R.entry_id', uni: 'R.universe_id', pk: ['entry_id'] },
  { tbl: 'assets', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
  { tbl: 'page_templates', key: 'R.id', uni: 'R.universe_id', pk: ['id'] },
]

/** A row's sync key (as the triggers compute it), from its column values. */
export function syncKey(tbl: string, row: Record<string, unknown>) {
  if (tbl === 'entry_categories') return `${row.entry_id}|${row.category_id}`
  if (tbl === 'maps') return String(row.owner)
  const t = SYNC_TABLES.find((x) => x.tbl === tbl)
  return String(row[t?.pk[0] ?? 'id'])
}

/**
 * Triggers that log changed rows of shared universes into _changes. A row that is being written
 * because of someone else's change is listed in _applying while it's written, and isn't logged
 * (only that row: your own edits at the same moment still are).
 */
function syncTriggers(only?: string[], skip: string[] = []): string[] {
  const out: string[] = []
  for (const t of SYNC_TABLES) {
    if ((only && !only.includes(t.tbl)) || skip.includes(t.tbl)) continue
    for (const [op, row] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']] as const) {
      const key = t.key.replaceAll('R.', `${row}.`)
      const uni = t.uni.replaceAll('R.', `${row}.`)
      out.push(
        `CREATE TRIGGER sync_${t.tbl}_${op.toLowerCase()} AFTER ${op} ON ${t.tbl}
         WHEN (SELECT applying FROM _sync_flag) = 0 AND NOT EXISTS (SELECT 1 FROM _applying WHERE tbl = '${t.tbl}' AND key = ${key})
         BEGIN
           INSERT INTO _changes (tbl, key, universe_id)
             SELECT '${t.tbl}', ${key}, u FROM (SELECT ${uni} AS u) WHERE u IN (SELECT universe_id FROM _shared);
         END`,
      )
    }
  }
  return out
}

/** Ordered schema migrations; the index + 1 is stored in PRAGMA user_version. Only ever append. */
const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE universes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'globe', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE TABLE entry_types (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
      key TEXT NOT NULL, name TEXT NOT NULL, plural TEXT NOT NULL, icon TEXT NOT NULL, sort INTEGER NOT NULL,
      UNIQUE (universe_id, key))`,
    `CREATE TABLE entries (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
      type_id TEXT NOT NULL REFERENCES entry_types(id) ON DELETE CASCADE,
      name TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body TEXT, body_text TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]', image TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE INDEX entries_universe ON entries (universe_id, type_id)`,
    `CREATE TABLE links (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
      from_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      to_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL)`,
    `CREATE INDEX links_from ON links (from_id)`,
    `CREATE INDEX links_to ON links (to_id)`,
  ],
  [
    `ALTER TABLE universes ADD COLUMN templates_seeded INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE entries ADD COLUMN category_id TEXT`,
    `ALTER TABLE entries ADD COLUMN traits TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE entries ADD COLUMN fields TEXT NOT NULL DEFAULT '{}'`,
    `CREATE TABLE traits (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
      name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'sparkles', description TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL)`,
    `CREATE TABLE field_defs (
      id TEXT PRIMARY KEY, trait_id TEXT NOT NULL REFERENCES traits(id) ON DELETE CASCADE,
      name TEXT NOT NULL, kind TEXT NOT NULL, options TEXT NOT NULL DEFAULT '{}', sort INTEGER NOT NULL)`,
    `CREATE TABLE categories (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
      type_id TEXT NOT NULL REFERENCES entry_types(id) ON DELETE CASCADE, parent_id TEXT,
      name TEXT NOT NULL, default_traits TEXT NOT NULL DEFAULT '[]', sort INTEGER NOT NULL)`,
    `CREATE INDEX categories_universe ON categories (universe_id)`,
  ],
  [
    // Sections (entry_types) become top-level categories with the same ids, and entries can be in
    // several categories. entry_types / entries.type_id / categories.type_id / entries.category_id
    // are kept only as legacy columns (see LEGACY note in the class); nothing reads them any more.
    `ALTER TABLE categories ADD COLUMN singular TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT ''`,
    `UPDATE categories SET parent_id = type_id WHERE parent_id IS NULL`,
    `INSERT INTO categories (id, universe_id, type_id, parent_id, name, singular, icon, default_traits, sort)
       SELECT id, universe_id, id, NULL, plural, name, icon, '[]', sort FROM entry_types`,
    `CREATE TABLE entry_categories (
      entry_id TEXT NOT NULL, category_id TEXT NOT NULL, PRIMARY KEY (entry_id, category_id))`,
    `CREATE INDEX entry_categories_cat ON entry_categories (category_id)`,
    `INSERT INTO entry_categories (entry_id, category_id) SELECT id, COALESCE(category_id, type_id) FROM entries`,
  ],
  // v4: entries.parent_id ("Part of"). The feature was removed; the column is unused.
  [`ALTER TABLE entries ADD COLUMN parent_id TEXT`, `CREATE INDEX entries_parent ON entries (parent_id)`],
  // v5: entries get templates live from their categories; entries.traits now only holds per-entry
  // extras. The data clean-up for this runs in migrate() (it needs the category tree).
  [`SELECT 1`],
  // v6: one entry type per entry (template_id) and at most one default per category
  // (categories.default_traits now holds 0 or 1 id). The data step runs in migrate().
  [`ALTER TABLE entries ADD COLUMN template_id TEXT`],
  // v7: built-in Character / Location / Item entry types for existing universes (runs seedTemplates).
  [`SELECT 1`],
  // v8: entry type colours (starter types get theirs in migrate()).
  [`ALTER TABLE traits ADD COLUMN color TEXT NOT NULL DEFAULT ''`],
  // v9: timeline. Times are minutes since the start of year 0 in the universe's calendar.
  [
    `ALTER TABLE universes ADD COLUMN calendar TEXT`,
    `CREATE TABLE eras (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '', start REAL NOT NULL, "end" REAL NOT NULL)`,
    `CREATE INDEX eras_universe ON eras (universe_id)`,
    `CREATE TABLE timeline_events (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, entry_id TEXT, title TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '', image TEXT, color TEXT NOT NULL DEFAULT '', start REAL NOT NULL, "end" REAL)`,
    `CREATE INDEX timeline_events_universe ON timeline_events (universe_id)`,
  ],
  // v10: maps. owner = 'world' or a location entry id.
  [
    `CREATE TABLE maps (
      universe_id TEXT NOT NULL, owner TEXT NOT NULL, image TEXT, width REAL NOT NULL, height REAL NOT NULL,
      PRIMARY KEY (universe_id, owner))`,
    `CREATE TABLE map_pins (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, owner TEXT NOT NULL, entry_id TEXT NOT NULL,
      x REAL NOT NULL, y REAL NOT NULL)`,
    `CREATE INDEX map_pins_owner ON map_pins (universe_id, owner)`,
  ],
  // v11: folders are only for organising; field limits move from folders to templates (migrate()).
  [`SELECT 1`],
  // v12: change log for shared universes (see src/cloud/sync.ts).
  [
    `CREATE TABLE _shared (universe_id TEXT PRIMARY KEY, role TEXT NOT NULL DEFAULT 'owner')`,
    `CREATE TABLE _changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT NOT NULL, universe_id TEXT NOT NULL)`,
    `CREATE TABLE _sync_flag (applying INTEGER NOT NULL)`,
    `INSERT INTO _sync_flag (applying) VALUES (0)`,
    `CREATE TABLE IF NOT EXISTS _applying (tbl TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tbl, key))`,
    ...syncTriggers(undefined, ['web_positions', 'assets', 'page_templates']),
  ],
  // v13: history snapshots (full copies of a universe, kept on this device only).
  [
    `CREATE TABLE _snapshots (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, created_at TEXT NOT NULL, reason TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', entry_count INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL)`,
    `CREATE INDEX _snapshots_universe ON _snapshots (universe_id, created_at)`,
  ],
  // v14: universe cover images.
  [`ALTER TABLE universes ADD COLUMN image TEXT`],
  // v15: entry galleries (JSON list of { id, src, caption }).
  [`ALTER TABLE entries ADD COLUMN gallery TEXT NOT NULL DEFAULT '[]'`],
  // v16: where each entry sits on the Web, shared so everyone sees the same layout.
  [
    `CREATE TABLE web_positions (entry_id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL)`,
    `CREATE INDEX web_positions_universe ON web_positions (universe_id)`,
    `CREATE TABLE IF NOT EXISTS _applying (tbl TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tbl, key))`,
    ...syncTriggers(['web_positions']),
  ],
  // v17: audio clips on entries; template layouts (document templates for long-form lore).
  [`ALTER TABLE entries ADD COLUMN audio TEXT NOT NULL DEFAULT '[]'`, `ALTER TABLE traits ADD COLUMN layout TEXT NOT NULL DEFAULT 'standard'`],
  // v18: what each shared row looked like when last in step with the server (a hash per column),
  // so uploads send only what changed and incoming changes don't overwrite unsent edits.
  [`CREATE TABLE _synced (universe_id TEXT NOT NULL, tbl TEXT NOT NULL, key TEXT NOT NULL, hashes TEXT NOT NULL, PRIMARY KEY (universe_id, tbl, key))`],
  // v19: templates whose entries are places (own maps, pinning); was "the template named Location".
  [`ALTER TABLE traits ADD COLUMN is_place INTEGER NOT NULL DEFAULT 0`, `UPDATE traits SET is_place = 1 WHERE lower(name) = 'location'`],
  // v20: sync fixes. Per-row "being applied" marks (instead of one global switch that also hid your
  // own edits), a list of changes the server refused (kept, retried, never deleted by a download),
  // and images in descriptions stored as separate synced assets instead of inside the text.
  [
    `CREATE TABLE IF NOT EXISTS _applying (tbl TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (tbl, key))`,
    `CREATE TABLE IF NOT EXISTS _unsent (universe_id TEXT NOT NULL, tbl TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (universe_id, tbl, key))`,
    `CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, data TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS assets_universe ON assets (universe_id)`,
    ...SYNC_TABLES.filter((t) => t.tbl !== 'page_templates').flatMap((t) => ['insert', 'update', 'delete'].map((op) => `DROP TRIGGER IF EXISTS sync_${t.tbl}_${op}`)),
    ...syncTriggers(undefined, ['page_templates']),
  ],
  // v21: a counter other programs (the MCP server for AI assistants) bump after changing the
  // database, so the open app notices, refreshes and syncs the changes.
  [`CREATE TABLE IF NOT EXISTS _ping (id INTEGER PRIMARY KEY, v INTEGER NOT NULL)`, `INSERT OR IGNORE INTO _ping (id, v) VALUES (1, 0)`],
  // v22: this device's copy of shared descriptions' live-editing documents (Yjs), so reopening an
  // entry doesn't download them again; server_at = the server version this copy includes.
  [`CREATE TABLE IF NOT EXISTS _ydocs (universe_id TEXT NOT NULL, doc TEXT NOT NULL, state TEXT NOT NULL, server_at TEXT, PRIMARY KEY (universe_id, doc))`],
  // v23: page templates (Fandom-style infoboxes / notices / blocks inserted into entries).
  [
    `CREATE TABLE IF NOT EXISTS page_templates (
      id TEXT PRIMARY KEY, universe_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      style TEXT NOT NULL DEFAULT 'block', color TEXT NOT NULL DEFAULT '', body TEXT, sort INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS page_templates_universe ON page_templates (universe_id)`,
    ...syncTriggers(['page_templates']),
  ],
]

/** The database version this code expects (number of migrations). */
export const SCHEMA_VERSION = MIGRATIONS.length

const now = () => new Date().toISOString()
const uid = () => crypto.randomUUID()

type Row = Record<string, unknown>

const toUniverse = (r: Row): Universe => ({
  id: r.id as string,
  name: r.name as string,
  description: r.description as string,
  icon: r.icon as string,
  image: (r.image as string) ?? null,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
  entryCount: r.entry_count == null ? undefined : Number(r.entry_count),
})

const toSummary = (r: Row): EntrySummary => ({
  id: r.id as string,
  universeId: r.universe_id as string,
  categoryIds: r.cats ? String(r.cats).split(',') : [],
  templateId: (r.template_id as string) ?? null,
  name: r.name as string,
  summary: r.summary as string,
  tags: JSON.parse((r.tags as string) || '[]'),
  image: (r.image as string) ?? null,
  updatedAt: r.updated_at as string,
})

const toEntry = (r: Row): Entry => ({
  ...toSummary(r),
  body: r.body ? (JSON.parse(r.body as string) as RichDoc) : null,
  fields: JSON.parse((r.fields as string) || '{}'),
  gallery: JSON.parse((r.gallery as string) || '[]'),
  audio: JSON.parse((r.audio as string) || '[]'),
  createdAt: r.created_at as string,
})

const toLink = (r: Row, prefix = ''): Link => ({
  id: r[prefix + 'id'] as string,
  universeId: r[prefix + 'universe_id'] as string,
  fromId: r.from_id as string,
  toId: r.to_id as string,
  label: r.label as string,
  source: r.source as Link['source'],
  createdAt: r[prefix + 'created_at'] as string,
})

const toField = (r: Row): FieldDef => {
  const o = JSON.parse((r.options as string) || '{}')
  const { refTypeId, ...rest } = o // older name for refCategoryId (entry types are now categories with the same id)
  return {
    id: r.id as string,
    traitId: r.trait_id as string,
    name: r.name as string,
    kind: r.kind as FieldDef['kind'],
    sort: Number(r.sort),
    ...rest,
    refCategoryId: rest.refCategoryId ?? refTypeId ?? null,
  }
}

const toCategory = (r: Row): Category => ({
  id: r.id as string,
  universeId: r.universe_id as string,
  parentId: (r.parent_id as string) ?? null,
  name: r.name as string,
  singular: (r.singular as string) ?? '',
  icon: (r.icon as string) ?? '',
  defaultTemplateId: (JSON.parse((r.default_traits as string) || '[]') as string[])[0] ?? null,
  sort: Number(r.sort),
})

/** Entry ids referenced by an entry/ingredients field value. */
function fieldRefs(def: FieldDef, value: unknown): string[] {
  if (def.kind === 'location') return typeof value === 'string' ? [value] : []
  if (def.kind === 'entry') {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.filter((x): x is string => typeof x === 'string')
    return []
  }
  if (def.kind === 'ingredients' && Array.isArray(value)) return (value as Ingredient[]).map((i) => i?.id).filter((x): x is string => typeof x === 'string')
  return []
}

const SUMMARY_COLS = `e.id, e.universe_id, e.template_id, e.name, e.summary, e.tags, e.image, e.updated_at,
  (SELECT group_concat(ec.category_id) FROM entry_categories ec WHERE ec.entry_id = e.id) AS cats`

/** Walks a TipTap document, calling fn on every node. */
function walk(node: unknown, fn: (n: Record<string, unknown>) => void) {
  if (!node || typeof node !== 'object') return
  const n = node as Record<string, unknown>
  fn(n)
  if (Array.isArray(n.content)) n.content.forEach((c) => walk(c, fn))
}

function docText(doc: RichDoc | null): string {
  const parts: string[] = []
  walk(doc, (n) => {
    if (typeof n.text === 'string') parts.push(n.text)
    if (n.type === 'mention') parts.push(String((n.attrs as Row)?.label ?? ''))
  })
  return parts.join(' ')
}

function mentionIds(doc: RichDoc | null): Set<string> {
  const ids = new Set<string>()
  walk(doc, (n) => {
    if (n.type === 'mention') {
      const id = (n.attrs as Row)?.id
      if (typeof id === 'string') ids.add(id)
    }
    if (Array.isArray(n.marks)) {
      for (const m of n.marks as Row[]) {
        const id = (m.attrs as Row | undefined)?.id
        if (m.type === 'entryLink' && typeof id === 'string') ids.add(id)
      }
    }
  })
  return ids
}

export class SqlStore implements DataStore {
  private sql: Sql
  private onChange: () => void

  constructor(sql: Sql, onChange: () => void) {
    this.sql = sql
    this.onChange = onChange
  }

  async migrate() {
    await this.sql.execute('PRAGMA foreign_keys = ON')
    const [{ user_version }] = await this.sql.select<{ user_version: number }>('PRAGMA user_version')
    const from = Number(user_version)
    for (let v = from; v < MIGRATIONS.length; v++) {
      for (const stmt of MIGRATIONS[v]) await this.runMigrationStep(stmt)
      if (v === 4) await this.moveTemplatesToCategories()
      if (v === 5) await this.pickSingleEntryTypes()
      if (v === 10) await this.folderLimitsToTemplates()
      if (v === 16) await this.addDocumentTemplate()
      if (v === 7) {
        for (const t of STARTER_TRAITS) {
          if (t.color) await this.sql.execute(`UPDATE traits SET color = ? WHERE color = '' AND lower(name) = lower(?)`, [t.color, t.name])
        }
      }
      if (v === 6) {
        const us = await this.sql.select<{ id: string }>('SELECT id FROM universes')
        for (const u of us) await this.seedTemplates(u.id, { addCategories: false })
      }
      await this.sql.execute(`PRAGMA user_version = ${v + 1}`)
    }
    const unseeded = await this.sql.select<{ id: string }>('SELECT id FROM universes WHERE templates_seeded = 0')
    for (const u of unseeded) await this.seedTemplates(u.id)
  }

  /**
   * Runs one migration statement. If the app closed half-way through a migration last time, some
   * statements already ran; re-running them must not fail, so "already exists" errors are skipped.
   */
  private async runMigrationStep(stmt: string) {
    try {
      await this.sql.execute(stmt)
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      if (/duplicate column name|already exists|UNIQUE constraint failed/i.test(msg)) return
      throw err
    }
  }

  /** Gives existing universes the Document template (only that one: never revive deleted starters). */
  private async addDocumentTemplate() {
    const doc = STARTER_TRAITS.find((t) => t.key === 'document')!
    for (const u of await this.sql.select<{ id: string }>('SELECT id FROM universes')) {
      const have = await this.sql.select('SELECT 1 FROM traits WHERE universe_id = ? AND (layout = ? OR lower(name) = ?)', [u.id, 'document', 'document'])
      if (have.length) continue
      const [{ s }] = await this.sql.select<{ s: number }>('SELECT coalesce(max(sort), -1) + 1 AS s FROM traits WHERE universe_id = ?', [u.id])
      // A fixed id per universe, so members of a shared universe all add the same one (not one each).
      await this.sql.execute('INSERT OR IGNORE INTO traits (id, universe_id, name, icon, color, description, sort, layout) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        `${u.id}-document`, u.id, doc.name, doc.icon, doc.color, doc.description, Number(s), 'document',
      ])
    }
  }

  /**
   * Adds the starter categories and traits to a universe (once). Top-level starter categories that
   * already exist by name (e.g. converted from old sections) are reused, not duplicated.
   */
  private async seedTemplates(universeId: string, { addCategories = true } = {}) {
    // addCategories: false = only add missing entry types (for existing universes: never bring
    // back categories the user deleted or renamed).
    const existing = await this.listCategories(universeId)
    const rootIds: Record<string, string> = {}
    for (const c of STARTER_CATEGORIES) {
      const found = existing.find((e) => !e.parentId && e.name.toLowerCase() === c.name.toLowerCase())
      if (found) rootIds[c.name] = found.id
      else if (addCategories) rootIds[c.name] = (await this.insertCategory(universeId, null, c)).id
    }
    const traitIds: Record<string, string> = {}
    const existingTraits = await this.sql.select<{ id: string; name: string; sort: number }>('SELECT id, name, sort FROM traits WHERE universe_id = ?', [universeId])
    let nextSort = existingTraits.reduce((m, t) => Math.max(m, Number(t.sort)), -1) + 1
    for (const t of STARTER_TRAITS) {
      // Reuse a type with the same name (so re-seeding an older universe adds only what's missing).
      const have = existingTraits.find((e) => e.name.toLowerCase() === t.name.toLowerCase())
      if (have) {
        traitIds[t.key] = have.id
        continue
      }
      const id = uid()
      const i = nextSort++
      traitIds[t.key] = id
      await this.sql.execute('INSERT INTO traits (id, universe_id, name, icon, description, sort) VALUES (?, ?, ?, ?, ?, ?)', [
        id, universeId, t.name, t.icon, t.description, i,
      ])
      // The color column arrives in a later migration than this seed step may run in; v8 fills it then.
      if (t.color) await this.sql.execute('UPDATE traits SET color = ? WHERE id = ?', [t.color, id]).catch(() => {})
      if (t.layout) await this.sql.execute('UPDATE traits SET layout = ? WHERE id = ?', [t.layout, id]).catch(() => {})
      if (t.place) await this.sql.execute('UPDATE traits SET is_place = 1 WHERE id = ?', [id]).catch(() => {})
      for (const [j, f] of t.fields.entries()) {
        const options = { unit: f.unit, choices: f.choices, multiple: f.multiple, refTemplateKey: f.refTemplate }
        await this.sql.execute('INSERT INTO field_defs (id, trait_id, name, kind, options, sort) VALUES (?, ?, ?, ?, ?, ?)', [
          uid(), id, f.name, f.kind, JSON.stringify(options), j,
        ])
      }
    }
    // Resolve "refTemplateKey" (a starter key) to the real template id now that all templates exist.
    const pending = await this.sql.select<{ id: string; options: string }>(
      `SELECT f.id, f.options FROM field_defs f JOIN traits t ON t.id = f.trait_id WHERE t.universe_id = ? AND f.options LIKE '%refTemplateKey%'`,
      [universeId],
    )
    for (const f of pending) {
      const { refTemplateKey, ...o } = JSON.parse(f.options)
      if (refTemplateKey && traitIds[refTemplateKey]) o.refTemplateId = traitIds[refTemplateKey]
      await this.sql.execute('UPDATE field_defs SET options = ? WHERE id = ?', [JSON.stringify(o), f.id])
    }
    const addChildren = async (parentId: string, cats: StarterCategory[]) => {
      const siblings = (await this.listCategories(universeId)).filter((c) => c.parentId === parentId)
      for (const c of cats) {
        if (siblings.some((s) => s.name.toLowerCase() === c.name.toLowerCase() || s.name.toLowerCase() === c.singular?.toLowerCase())) continue
        const cat = await this.insertCategory(universeId, parentId, c, c.template ? [traitIds[c.template]].filter(Boolean) : [])
        if (c.children) await addChildren(cat.id, c.children)
      }
    }
    if (addCategories) for (const c of STARTER_CATEGORIES) if (c.children && rootIds[c.name]) await addChildren(rootIds[c.name], c.children)
    // Top-level defaults (Characters → Character…), only where none is set yet. Untyped entries
    // in those sections pick the new default up.
    for (const c of STARTER_CATEGORIES) {
      const rootId = rootIds[c.name]
      const typeId = c.template && traitIds[c.template]
      if (!rootId || !typeId) continue
      const [row] = await this.sql.select<{ default_traits: string }>('SELECT default_traits FROM categories WHERE id = ?', [rootId])
      if (row && (JSON.parse(row.default_traits || '[]') as string[]).length) continue
      await this.sql.execute('UPDATE categories SET default_traits = ? WHERE id = ?', [JSON.stringify([typeId]), rootId])
      await this.sql.execute(
        `WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
         UPDATE entries SET template_id = ?
         WHERE template_id IS NULL AND id IN (SELECT entry_id FROM entry_categories WHERE category_id IN (SELECT id FROM sub))`,
        [rootId, typeId],
      )
    }
    await this.sql.execute('UPDATE universes SET templates_seeded = 1 WHERE id = ?', [universeId])
  }

  // ---- Universes ----

  async listUniverses() {
    const rows = await this.sql.select(
      `SELECT u.*, (SELECT COUNT(*) FROM entries e WHERE e.universe_id = u.id) AS entry_count
       FROM universes u ORDER BY u.updated_at DESC`,
    )
    return rows.map(toUniverse)
  }

  async getUniverse(id: string) {
    const rows = await this.sql.select('SELECT * FROM universes WHERE id = ?', [id])
    return rows[0] ? toUniverse(rows[0]) : null
  }

  async createUniverse(input: { name: string; description: string; icon: string; image?: string | null }) {
    const id = uid()
    const t = now()
    // New universes start empty: no starter templates or folders (templates_seeded = 1 so they're
    // never added later either).
    await this.sql.execute(
      'INSERT INTO universes (id, name, description, icon, image, created_at, updated_at, templates_seeded) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      [id, input.name, input.description, input.icon, input.image ?? null, t, t],
    )
    this.onChange()
    return (await this.getUniverse(id))!
  }

  async updateUniverse(id: string, patch: UniversePatch) {
    const sets: string[] = []
    const vals: unknown[] = []
    for (const k of ['name', 'description', 'icon', 'image'] as const) {
      if (patch[k] !== undefined) {
        sets.push(`${k} = ?`)
        vals.push(patch[k])
      }
    }
    if (!sets.length) return
    await this.sql.execute(`UPDATE universes SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, [...vals, now(), id])
    this.onChange()
  }

  async deleteUniverse(id: string) {
    // Explicit child deletes so it works even where foreign keys are off.
    await this.sql.execute('DELETE FROM web_positions WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM assets WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM page_templates WHERE universe_id = ?', [id]).catch(() => {})
    await this.sql.execute('DELETE FROM _ydocs WHERE universe_id = ?', [id]).catch(() => {})
    await this.sql.execute('DELETE FROM links WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM entry_categories WHERE entry_id IN (SELECT id FROM entries WHERE universe_id = ?)', [id])
    await this.sql.execute('DELETE FROM entries WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM field_defs WHERE trait_id IN (SELECT id FROM traits WHERE universe_id = ?)', [id])
    await this.sql.execute('DELETE FROM traits WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM categories WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM entry_types WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM eras WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM timeline_events WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM maps WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM map_pins WHERE universe_id = ?', [id])
    await this.sql.execute('DELETE FROM universes WHERE id = ?', [id])
    await this.sql.execute('DELETE FROM _snapshots WHERE universe_id = ?', [id])
    this.onChange()
  }

  private touchUniverse(id: string) {
    return this.sql.execute('UPDATE universes SET updated_at = ? WHERE id = ?', [now(), id])
  }

  /**
   * LEGACY: entries.type_id and categories.type_id are NOT NULL foreign keys to entry_types, from
   * before sections became categories. Every top-level category gets a matching entry_types row
   * (same id) so those columns always have a valid value. These rows are never deleted, so the
   * foreign keys can never cascade-delete entries.
   */
  private async ensureLegacyType(universeId: string, rootId: string, name: string) {
    await this.sql.execute(
      `INSERT OR IGNORE INTO entry_types (id, universe_id, key, name, plural, icon, sort) VALUES (?, ?, ?, ?, ?, '', 0)`,
      [rootId, universeId, rootId, name, name],
    )
  }

  /** The top-level ancestor of a category (the category itself if it is top-level). */
  private async rootOf(categoryId: string): Promise<string | null> {
    let id: string | null = categoryId
    for (let i = 0; id && i < 50; i++) {
      const [r]: { parent_id: string | null }[] = await this.sql.select<{ parent_id: string | null }>('SELECT parent_id FROM categories WHERE id = ?', [id])
      if (!r) return null
      if (!r.parent_id) return id
      id = r.parent_id
    }
    return null
  }

  /** A valid legacy type id for an entry: the root of its first category, else any of the universe's. */
  private async legacyTypeFor(universeId: string, categoryIds: string[]) {
    for (const c of categoryIds) {
      const root = await this.rootOf(c)
      if (root) return root
    }
    const [any] = await this.sql.select<{ id: string }>('SELECT id FROM entry_types WHERE universe_id = ? LIMIT 1', [universeId])
    if (any) return any.id
    const id = uid()
    await this.ensureLegacyType(universeId, id, 'Entries')
    return id
  }

  private async insertCategory(universeId: string, parentId: string | null, c: { name: string; singular?: string; icon?: string }, defaultTraits: string[] = []) {
    const id = uid()
    const [{ n }] = await this.sql.select<{ n: number }>(
      'SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM categories WHERE universe_id = ? AND parent_id IS ?',
      [universeId, parentId],
    )
    if (!parentId) await this.ensureLegacyType(universeId, id, c.name)
    const typeId = parentId ? await this.rootOf(parentId) : id
    await this.sql.execute(
      `INSERT INTO categories (id, universe_id, type_id, parent_id, name, singular, icon, default_traits, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, universeId, typeId ?? id, parentId, c.name, c.singular ?? '', c.icon ?? '', JSON.stringify(defaultTraits), Number(n)],
    )
    return toCategory((await this.sql.select('SELECT * FROM categories WHERE id = ?', [id]))[0])
  }

  // ---- Entries ----

  async listEntries(universeId: string) {
    const rows = await this.sql.select(`SELECT ${SUMMARY_COLS} FROM entries e WHERE e.universe_id = ? ORDER BY e.name COLLATE NOCASE`, [universeId])
    return rows.map(toSummary)
  }

  async getEntry(id: string) {
    const rows = await this.sql.select(
      `SELECT e.*, (SELECT group_concat(ec.category_id) FROM entry_categories ec WHERE ec.entry_id = e.id) AS cats
       FROM entries e WHERE e.id = ?`,
      [id],
    )
    return rows[0] ? toEntry(rows[0]) : null
  }

  async createEntry(universeId: string, categoryIds: string[], name: string, templateId?: string | null) {
    const id = uid()
    const t = now()
    const typeId = await this.legacyTypeFor(universeId, categoryIds)
    const template = templateId === undefined ? await this.defaultTemplateFor(universeId, categoryIds) : templateId
    await this.sql.execute(
      `INSERT INTO entries (id, universe_id, type_id, template_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, universeId, typeId, template, name, t, t],
    )
    for (const c of new Set(categoryIds)) await this.sql.execute('INSERT INTO entry_categories (entry_id, category_id) VALUES (?, ?)', [id, c])
    await this.touchUniverse(universeId)
    this.onChange()
    return (await this.getEntry(id))!
  }

  async updateEntry(id: string, patch: EntryPatch) {
    const before = await this.getEntry(id)
    if (!before) return
    const sets: string[] = []
    const vals: unknown[] = []
    const set = (col: string, val: unknown) => {
      sets.push(`${col} = ?`)
      vals.push(val)
    }
    if (patch.name !== undefined) set('name', patch.name)
    if (patch.summary !== undefined) set('summary', patch.summary)
    if (patch.tags !== undefined) set('tags', JSON.stringify(patch.tags))
    if (patch.image !== undefined) set('image', patch.image)
    if (patch.gallery !== undefined) set('gallery', JSON.stringify(patch.gallery))
    if (patch.audio !== undefined) set('audio', JSON.stringify(patch.audio))
    if (patch.templateId !== undefined) set('template_id', patch.templateId)
    let fields: FieldValues | undefined
    if (patch.fields !== undefined) {
      fields = { ...before.fields, ...patch.fields }
      for (const k of Object.keys(fields)) if (fields[k] === null || fields[k] === undefined) delete fields[k]
      set('fields', JSON.stringify(fields))
    }
    if (patch.body !== undefined) {
      set('body', patch.body ? JSON.stringify(patch.body) : null)
      set('body_text', docText(patch.body))
    }
    if (patch.categoryIds !== undefined) {
      await this.sql.execute('DELETE FROM entry_categories WHERE entry_id = ?', [id])
      for (const c of new Set(patch.categoryIds)) await this.sql.execute('INSERT INTO entry_categories (entry_id, category_id) VALUES (?, ?)', [id, c])
      if (patch.categoryIds.length) set('type_id', await this.legacyTypeFor(before.universeId, patch.categoryIds))
    }
    if (!sets.length && patch.categoryIds === undefined) return
    await this.sql.execute(`UPDATE entries SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`, [...vals, now(), id])

    if (patch.body !== undefined) await this.syncMentions(before.universeId, id, patch.body)
    if (patch.fields !== undefined || patch.templateId !== undefined || patch.categoryIds !== undefined)
      await this.syncFieldLinks(before.universeId, id)
    if (patch.name !== undefined && patch.name !== before.name) await this.renameMentions(id, patch.name)
    await this.touchUniverse(before.universeId)
    this.onChange()
  }

  /** Keeps mention links matching the @mentions currently in an entry's description. */
  private async syncMentions(universeId: string, entryId: string, body: RichDoc | null) {
    const wanted = mentionIds(body)
    wanted.delete(entryId)
    const existing = await this.sql.select<{ id: string; to_id: string }>(
      `SELECT id, to_id FROM links WHERE from_id = ? AND source = 'mention'`,
      [entryId],
    )
    const have = new Set(existing.map((r) => r.to_id))
    for (const r of existing) {
      if (!wanted.has(r.to_id)) await this.sql.execute('DELETE FROM links WHERE id = ?', [r.id])
    }
    for (const toId of wanted) {
      if (have.has(toId)) continue
      const exists = await this.sql.select('SELECT 1 FROM entries WHERE id = ?', [toId])
      if (!exists.length) continue
      await this.sql.execute(
        `INSERT INTO links (id, universe_id, from_id, to_id, label, source, created_at) VALUES (?, ?, ?, ?, 'mentions', 'mention', ?)`,
        [uid(), universeId, entryId, toId, now()],
      )
    }
  }

  /** Template ids each category gives its entries: its own plus its ancestors'. */
  private async inheritedByCategory(universeId: string): Promise<Map<string, string[]>> {
    const cats = await this.listCategories(universeId)
    const byId = new Map(cats.map((c) => [c.id, c]))
    const out = new Map<string, string[]>()
    for (const c of cats) {
      const ids = new Set<string>()
      let cur: Category | undefined = c
      for (let i = 0; cur && i < 50; i++) {
        if (cur.defaultTemplateId) ids.add(cur.defaultTemplateId)
        cur = cur.parentId ? byId.get(cur.parentId) : undefined
      }
      out.set(c.id, [...ids])
    }
    return out
  }

  /** v5 clean-up: templates that used to be copied onto entries now come from their categories. */
  private async moveTemplatesToCategories() {
    const universes = await this.sql.select<{ id: string }>('SELECT id FROM universes')
    for (const u of universes) {
      const inherited = await this.inheritedByCategory(u.id)
      const rows = await this.sql.select(
        `SELECT e.*, (SELECT group_concat(ec.category_id) FROM entry_categories ec WHERE ec.entry_id = e.id) AS cats
         FROM entries e WHERE e.universe_id = ?`,
        [u.id],
      )
      for (const r of rows) {
        const e = toEntry(r)
        const traits = JSON.parse((r.traits as string) || '[]') as string[]
        const fromCats = new Set(e.categoryIds.flatMap((c) => inherited.get(c) ?? []))
        const extras = traits.filter((t) => !fromCats.has(t))
        if (extras.length !== traits.length) await this.sql.execute('UPDATE entries SET traits = ? WHERE id = ?', [JSON.stringify(extras), e.id])
      }
    }
  }

  /** v11: a field limited to a folder ("Locations") becomes limited to the matching template ("Location"). */
  private async folderLimitsToTemplates() {
    const fields = await this.sql.select<{ id: string; options: string; universe_id: string }>(
      `SELECT f.id, f.options, t.universe_id FROM field_defs f JOIN traits t ON t.id = f.trait_id WHERE f.options LIKE '%refCategoryId%' OR f.options LIKE '%refTypeId%'`,
    )
    for (const f of fields) {
      const o = JSON.parse(f.options)
      const catId = o.refCategoryId ?? o.refTypeId
      if (!catId || o.refTemplateId) continue
      const [cat] = await this.sql.select<{ name: string; singular: string }>('SELECT name, singular FROM categories WHERE id = ?', [catId])
      if (!cat) continue
      const want = [cat.singular, cat.name, cat.name.replace(/s$/i, '')].filter(Boolean).map((x) => x.toLowerCase())
      const traits = await this.sql.select<{ id: string; name: string }>('SELECT id, name FROM traits WHERE universe_id = ?', [f.universe_id])
      const match = traits.find((t) => want.includes(t.name.toLowerCase()))
      if (match) {
        o.refTemplateId = match.id
        delete o.refCategoryId
        delete o.refTypeId
        await this.sql.execute('UPDATE field_defs SET options = ? WHERE id = ?', [JSON.stringify(o), f.id])
      }
    }
  }

  /** v6: each category keeps only its first default; each entry gets exactly one entry type. */
  private async pickSingleEntryTypes() {
    const cats = await this.sql.select<{ id: string; default_traits: string }>('SELECT id, default_traits FROM categories')
    for (const c of cats) {
      const ids = JSON.parse(c.default_traits || '[]') as string[]
      if (ids.length > 1) await this.sql.execute('UPDATE categories SET default_traits = ? WHERE id = ?', [JSON.stringify(ids.slice(0, 1)), c.id])
    }
    const universes = await this.sql.select<{ id: string }>('SELECT id FROM universes')
    for (const u of universes) {
      const inherited = await this.inheritedByCategory(u.id)
      const rows = await this.sql.select(
        `SELECT e.*, (SELECT group_concat(ec.category_id) FROM entry_categories ec WHERE ec.entry_id = e.id) AS cats
         FROM entries e WHERE e.universe_id = ?`,
        [u.id],
      )
      for (const r of rows) {
        const e = toEntry(r)
        const extras = JSON.parse((r.traits as string) || '[]') as string[]
        const fromCats = e.categoryIds.map((c) => inherited.get(c)?.[0]).find(Boolean)
        const pick = fromCats ?? extras[0] ?? null
        if (pick) await this.sql.execute('UPDATE entries SET template_id = ? WHERE id = ?', [pick, e.id])
      }
    }
  }

  /** The default entry type for an entry in these categories (nearest category that sets one). */
  private async defaultTemplateFor(universeId: string, categoryIds: string[]): Promise<string | null> {
    const inherited = await this.inheritedByCategory(universeId)
    for (const c of categoryIds) {
      const t = inherited.get(c)?.[0]
      if (t) return t
    }
    return null
  }

  /** Re-syncs field links for every entry in a universe (after templates or categories change). */
  private async resyncFieldLinks(universeId: string) {
    const rows = await this.sql.select<{ id: string }>('SELECT id FROM entries WHERE universe_id = ?', [universeId])
    for (const r of rows) await this.syncFieldLinks(universeId, r.id)
  }

  /**
   * Rebuilds the "field" links (recipes, entry references) from the templates an entry has:
   * those from its categories plus its own extras.
   */
  private async syncFieldLinks(universeId: string, entryId: string) {
    // Fields come from the entry's one entry type.
    await this.sql.execute(`DELETE FROM links WHERE from_id = ? AND source = 'field'`, [entryId])
    const entry = await this.getEntry(entryId)
    if (!entry) return
    const traitIds = entry.templateId ? [entry.templateId] : []
    const values = entry.fields
    if (!traitIds.length) return
    const traits = await this.listTraits(universeId)
    const t = now()
    for (const trait of traits) {
      if (!traitIds.includes(trait.id)) continue
      for (const def of trait.fields) {
        for (const toId of new Set(fieldRefs(def, values[def.id]))) {
          if (toId === entryId) continue
          const exists = await this.sql.select('SELECT 1 FROM entries WHERE id = ?', [toId])
          if (!exists.length) continue
          await this.sql.execute(
            `INSERT INTO links (id, universe_id, from_id, to_id, label, source, created_at) VALUES (?, ?, ?, ?, ?, 'field', ?)`,
            [uid(), universeId, entryId, toId, def.id, t],
          )
        }
      }
    }
  }

  /** When an entry is renamed, update the @mention text everywhere it is mentioned. */
  private async renameMentions(entryId: string, name: string) {
    const rows = await this.sql.select<{ id: string; body: string }>(
      `SELECT e.id, e.body FROM entries e JOIN links l ON l.from_id = e.id
       WHERE l.to_id = ? AND l.source = 'mention' AND e.body IS NOT NULL`,
      [entryId],
    )
    for (const r of rows) {
      const doc = JSON.parse(r.body) as RichDoc
      walk(doc, (n) => {
        const attrs = n.attrs as Row | undefined
        if (n.type === 'mention' && attrs?.id === entryId) attrs.label = name
      })
      await this.sql.execute('UPDATE entries SET body = ?, body_text = ? WHERE id = ?', [
        JSON.stringify(doc),
        docText(doc),
        r.id,
      ])
    }
  }

  async deleteEntry(id: string) {
    const e = await this.getEntry(id)
    await this.sql.execute('DELETE FROM links WHERE from_id = ? OR to_id = ?', [id, id])
    await this.sql.execute('DELETE FROM entry_categories WHERE entry_id = ?', [id])
    // Its pins and its own map go; its timeline events stay, as notes with the entry's name.
    await this.sql.execute('DELETE FROM map_pins WHERE entry_id = ? OR owner = ?', [id, id])
    await this.sql.execute('DELETE FROM web_positions WHERE entry_id = ?', [id])
    await this.sql.execute('DELETE FROM maps WHERE owner = ?', [id])
    if (e) await this.sql.execute('UPDATE timeline_events SET entry_id = NULL, title = ? WHERE entry_id = ?', [e.name, id])
    await this.sql.execute('DELETE FROM entries WHERE id = ?', [id])
    if (e) await this.touchUniverse(e.universeId)
    this.onChange()
  }

  async search(universeId: string, query: string, limit = 30) {
    const q = query.trim()
    if (!q) return []
    const like = `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%`
    const rows = await this.sql.select(
      `SELECT ${SUMMARY_COLS},
         CASE WHEN e.name LIKE ? ESCAPE '\\' THEN 0 WHEN e.tags LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END AS rank
       FROM entries e
       WHERE e.universe_id = ? AND (e.name LIKE ? ESCAPE '\\' OR e.summary LIKE ? ESCAPE '\\'
         OR e.tags LIKE ? ESCAPE '\\' OR e.body_text LIKE ? ESCAPE '\\')
       ORDER BY rank, e.name COLLATE NOCASE LIMIT ?`,
      [like, like, universeId, like, like, like, like, limit],
    )
    return rows.map(toSummary)
  }

  async listTags(universeId: string) {
    const rows = await this.sql.select<{ tags: string }>(
      `SELECT tags FROM entries WHERE universe_id = ? AND tags != '[]'`,
      [universeId],
    )
    const all = new Set<string>()
    rows.forEach((r) => (JSON.parse(r.tags) as string[]).forEach((t) => all.add(t)))
    return [...all].sort((a, b) => a.localeCompare(b))
  }

  // ---- Links ----

  async listLinks(entryId: string) {
    const rows = await this.sql.select(
      `SELECT l.id AS l_id, l.universe_id AS l_universe_id, l.from_id, l.to_id, l.label, l.source,
              l.created_at AS l_created_at, ${SUMMARY_COLS}
       FROM links l JOIN entries e ON e.id = CASE WHEN l.from_id = ? THEN l.to_id ELSE l.from_id END
       WHERE l.from_id = ? OR l.to_id = ?
       ORDER BY e.name COLLATE NOCASE`,
      [entryId, entryId, entryId],
    )
    return rows.map(
      (r): LinkView => ({
        link: toLink(r, 'l_'),
        direction: r.from_id === entryId ? 'out' : 'in',
        other: toSummary(r),
      }),
    )
  }

  async listWebPositions(universeId: string) {
    const rows = await this.sql.select<{ entry_id: string; x: number; y: number }>('SELECT entry_id, x, y FROM web_positions WHERE universe_id = ?', [universeId])
    return rows.map((r) => ({ entryId: r.entry_id, x: r.x, y: r.y }))
  }

  /** Saves where entries sit on the Web (only rows that actually moved are written). */
  async saveWebPositions(universeId: string, list: { entryId: string; x: number; y: number }[], replaceAll = false) {
    if (replaceAll) await this.sql.execute('DELETE FROM web_positions WHERE universe_id = ?', [universeId])
    for (const p of list) {
      const x = Math.round(p.x * 10) / 10
      const y = Math.round(p.y * 10) / 10
      await this.sql.execute(
        `INSERT INTO web_positions (entry_id, universe_id, x, y) VALUES (?, ?, ?, ?)
         ON CONFLICT (entry_id) DO UPDATE SET x = excluded.x, y = excluded.y
         WHERE abs(web_positions.x - excluded.x) > 0.5 OR abs(web_positions.y - excluded.y) > 0.5`,
        [p.entryId, universeId, x, y],
      )
    }
    this.onChange()
  }

  async listAllLinks(universeId: string) {
    const rows = await this.sql.select('SELECT * FROM links WHERE universe_id = ?', [universeId])
    return rows.map((r) => toLink(r))
  }

  async listLinkLabels(universeId: string) {
    const rows = await this.sql.select<{ label: string }>(
      `SELECT label, COUNT(*) AS n FROM links WHERE universe_id = ? AND source = 'manual' AND label != ''
       GROUP BY label ORDER BY n DESC LIMIT 50`,
      [universeId],
    )
    return rows.map((r) => r.label)
  }

  async createLink(universeId: string, fromId: string, toId: string, label: string) {
    const link: Link = { id: uid(), universeId, fromId, toId, label, source: 'manual', createdAt: now() }
    await this.sql.execute(
      `INSERT INTO links (id, universe_id, from_id, to_id, label, source, created_at) VALUES (?, ?, ?, ?, ?, 'manual', ?)`,
      [link.id, universeId, fromId, toId, label, link.createdAt],
    )
    this.onChange()
    return link
  }

  async updateLink(id: string, label: string) {
    await this.sql.execute('UPDATE links SET label = ? WHERE id = ?', [label, id])
    this.onChange()
  }

  async deleteLink(id: string) {
    await this.sql.execute('DELETE FROM links WHERE id = ?', [id])
    this.onChange()
  }

  // ---- Traits & fields ----

  async listTraits(universeId: string) {
    const [traits, fields] = await Promise.all([
      this.sql.select('SELECT * FROM traits WHERE universe_id = ? ORDER BY sort, name', [universeId]),
      this.sql.select(
        'SELECT f.* FROM field_defs f JOIN traits t ON t.id = f.trait_id WHERE t.universe_id = ? ORDER BY f.sort',
        [universeId],
      ),
    ])
    const defs = fields.map(toField)
    return traits.map(
      (r): Trait => ({
        id: r.id as string,
        universeId: r.universe_id as string,
        name: r.name as string,
        icon: r.icon as string,
        color: (r.color as string) ?? '',
        description: r.description as string,
        sort: Number(r.sort),
        layout: r.layout === 'document' ? 'document' : 'standard',
        isPlace: Number(r.is_place) === 1,
        fields: defs.filter((f) => f.traitId === r.id),
      }),
    )
  }

  // ---- Page templates ----

  async listPageTemplates(universeId: string) {
    const rows = await this.sql.select('SELECT * FROM page_templates WHERE universe_id = ? ORDER BY sort, name', [universeId])
    return rows.map(
      (r): PageTemplate => ({
        id: r.id as string,
        universeId: r.universe_id as string,
        name: r.name as string,
        description: (r.description as string) ?? '',
        style: (['infobox', 'notice'].includes(r.style as string) ? r.style : 'block') as PageTemplate['style'],
        color: (r.color as string) ?? '',
        body: r.body ? (JSON.parse(r.body as string) as RichDoc) : null,
        sort: Number(r.sort),
        updatedAt: r.updated_at as string,
      }),
    )
  }

  async createPageTemplate(universeId: string, name: string, style: PageTemplate['style'] = 'block', body: RichDoc | null = null) {
    const id = uid()
    const [{ n }] = await this.sql.select<{ n: number }>('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM page_templates WHERE universe_id = ?', [universeId])
    await this.sql.execute('INSERT INTO page_templates (id, universe_id, name, style, body, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      id, universeId, name, style, body ? JSON.stringify(body) : null, Number(n), now(),
    ])
    await this.touchUniverse(universeId)
    this.onChange()
    return (await this.listPageTemplates(universeId)).find((t) => t.id === id)!
  }

  async updatePageTemplate(id: string, patch: PageTemplatePatch) {
    const sets: string[] = []
    const vals: unknown[] = []
    for (const k of ['name', 'description', 'style', 'color', 'sort'] as const) {
      if (patch[k] !== undefined) (sets.push(`${k} = ?`), vals.push(patch[k]))
    }
    if (patch.body !== undefined) (sets.push('body = ?'), vals.push(patch.body ? JSON.stringify(patch.body) : null))
    if (!sets.length) return
    await this.sql.execute(`UPDATE page_templates SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, [...vals, now(), id])
    this.onChange()
  }

  async deletePageTemplate(id: string) {
    await this.sql.execute('DELETE FROM page_templates WHERE id = ?', [id])
    this.onChange()
  }

  /** How many entries use a page template (it appears in their descriptions). */
  async countTemplateUses(templateId: string) {
    const [{ n }] = await this.sql.select<{ n: number }>('SELECT count(*) AS n FROM entries WHERE body LIKE ?', [`%"templateId":"${templateId}"%`])
    return Number(n)
  }

  async createTrait(universeId: string, name: string) {
    const id = uid()
    const [{ n }] = await this.sql.select<{ n: number }>('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM traits WHERE universe_id = ?', [universeId])
    await this.sql.execute('INSERT INTO traits (id, universe_id, name, icon, description, sort) VALUES (?, ?, ?, ?, ?, ?)', [
      id, universeId, name, 'sparkles', '', Number(n),
    ])
    this.onChange()
    return (await this.listTraits(universeId)).find((t) => t.id === id)!
  }

  async updateTrait(id: string, patch: TraitPatch) {
    for (const k of ['name', 'icon', 'color', 'description', 'layout'] as const) {
      if (patch[k] !== undefined) await this.sql.execute(`UPDATE traits SET ${k} = ? WHERE id = ?`, [patch[k], id])
    }
    if (patch.isPlace !== undefined) await this.sql.execute('UPDATE traits SET is_place = ? WHERE id = ?', [patch.isPlace ? 1 : 0, id])
    this.onChange()
  }

  async deleteTrait(id: string) {
    const fields = await this.sql.select<{ id: string }>('SELECT id FROM field_defs WHERE trait_id = ?', [id])
    for (const f of fields) await this.sql.execute(`DELETE FROM links WHERE source = 'field' AND label = ?`, [f.id])
    await this.sql.execute('DELETE FROM field_defs WHERE trait_id = ?', [id])
    await this.sql.execute('DELETE FROM traits WHERE id = ?', [id])
    // Detach from entries and categories (stored as JSON id lists).
    const like = `%"${id}"%`
    await this.sql.execute('UPDATE entries SET template_id = NULL WHERE template_id = ?', [id])
    const cats = await this.sql.select<{ id: string; default_traits: string }>('SELECT id, default_traits FROM categories WHERE default_traits LIKE ?', [like])
    for (const c of cats) {
      const next = (JSON.parse(c.default_traits) as string[]).filter((t) => t !== id)
      await this.sql.execute('UPDATE categories SET default_traits = ? WHERE id = ?', [JSON.stringify(next), c.id])
    }
    this.onChange()
  }

  async createField(traitId: string, input: Pick<FieldDef, 'name' | 'kind'>) {
    const id = uid()
    const [{ n }] = await this.sql.select<{ n: number }>('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM field_defs WHERE trait_id = ?', [traitId])
    await this.sql.execute('INSERT INTO field_defs (id, trait_id, name, kind, options, sort) VALUES (?, ?, ?, ?, ?, ?)', [
      id, traitId, input.name, input.kind, '{}', Number(n),
    ])
    this.onChange()
    return toField((await this.sql.select('SELECT * FROM field_defs WHERE id = ?', [id]))[0])
  }

  async updateField(id: string, patch: FieldPatch) {
    const [row] = await this.sql.select('SELECT * FROM field_defs WHERE id = ?', [id])
    if (!row) return
    const cur = toField(row)
    const next = { ...cur, ...patch }
    const options = { unit: next.unit, choices: next.choices, refCategoryId: next.refCategoryId, refTemplateId: next.refTemplateId, refTemplateIds: next.refTemplateIds?.length ? next.refTemplateIds : undefined, multiple: next.multiple || undefined, range: next.range || undefined }
    await this.sql.execute('UPDATE field_defs SET name = ?, kind = ?, options = ?, sort = ? WHERE id = ?', [
      next.name, next.kind, JSON.stringify(options), next.sort, id,
    ])
    if (patch.kind && patch.kind !== cur.kind) {
      // The old values no longer fit; their links would be stale.
      await this.sql.execute(`DELETE FROM links WHERE source = 'field' AND label = ?`, [id])
    }
    this.onChange()
  }

  async deleteField(id: string) {
    await this.sql.execute(`DELETE FROM links WHERE source = 'field' AND label = ?`, [id])
    await this.sql.execute('DELETE FROM field_defs WHERE id = ?', [id])
    this.onChange()
  }

  // ---- Categories ----

  async listCategories(universeId: string) {
    const rows = await this.sql.select('SELECT * FROM categories WHERE universe_id = ? ORDER BY sort, name COLLATE NOCASE', [universeId])
    return rows.map(toCategory)
  }

  async createCategory(universeId: string, parentId: string | null, input: { name: string; singular?: string; icon?: string }) {
    const c = await this.insertCategory(universeId, parentId, input)
    this.onChange()
    return c
  }

  async updateCategory(id: string, patch: CategoryPatch) {
    if (patch.name !== undefined) await this.sql.execute('UPDATE categories SET name = ? WHERE id = ?', [patch.name, id])
    if (patch.singular !== undefined) await this.sql.execute('UPDATE categories SET singular = ? WHERE id = ?', [patch.singular, id])
    if (patch.icon !== undefined) await this.sql.execute('UPDATE categories SET icon = ? WHERE id = ?', [patch.icon, id])
    if (patch.parentId !== undefined) await this.sql.execute('UPDATE categories SET parent_id = ? WHERE id = ?', [patch.parentId, id])
    if (patch.sort !== undefined) await this.sql.execute('UPDATE categories SET sort = ? WHERE id = ?', [patch.sort, id])
    if (patch.defaultTemplateId !== undefined) {
      const [row] = await this.sql.select('SELECT * FROM categories WHERE id = ?', [id])
      if (row) {
        const old = toCategory(row).defaultTemplateId
        await this.sql.execute('UPDATE categories SET default_traits = ? WHERE id = ?', [JSON.stringify(patch.defaultTemplateId ? [patch.defaultTemplateId] : []), id])
        // Entries in this category (or below) that had the old default, or no type, follow the change.
        await this.sql.execute(
          `WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
           UPDATE entries SET template_id = ?
           WHERE id IN (SELECT entry_id FROM entry_categories WHERE category_id IN (SELECT id FROM sub))
             AND (template_id IS NULL OR template_id IS ?)`,
          [id, patch.defaultTemplateId, old],
        )
        await this.resyncFieldLinks(row.universe_id as string)
      }
    }
    this.onChange()
  }

  async deleteCategory(id: string) {
    const [row] = await this.sql.select('SELECT * FROM categories WHERE id = ?', [id])
    if (!row) return
    const parent = (row.parent_id as string) ?? null
    await this.sql.execute('UPDATE categories SET parent_id = ? WHERE parent_id = ?', [parent, id])
    if (parent) {
      // Entries move up to the parent (unless they are already in it).
      await this.sql.execute(
        `UPDATE OR IGNORE entry_categories SET category_id = ? WHERE category_id = ?`,
        [parent, id],
      )
    }
    await this.sql.execute('DELETE FROM entry_categories WHERE category_id = ?', [id])
    // Fields limited to this category now accept any entry.
    const refs = await this.sql.select<{ id: string; options: string }>('SELECT id, options FROM field_defs WHERE options LIKE ?', [`%"${id}"%`])
    for (const r of refs) {
      const o = JSON.parse(r.options)
      if (o.refCategoryId === id) o.refCategoryId = parent
      if (o.refTypeId === id) o.refTypeId = parent
      await this.sql.execute('UPDATE field_defs SET options = ? WHERE id = ?', [JSON.stringify(o), r.id])
    }
    await this.sql.execute('DELETE FROM categories WHERE id = ?', [id])
    await this.resyncFieldLinks(row.universe_id as string)
    this.onChange()
  }

  // ---- Timeline ----

  async getCalendar(universeId: string) {
    const [r] = await this.sql.select<{ calendar: string | null }>('SELECT calendar FROM universes WHERE id = ?', [universeId])
    return r?.calendar ? JSON.parse(r.calendar) : null
  }

  async setCalendar(universeId: string, calendar: unknown) {
    await this.sql.execute('UPDATE universes SET calendar = ? WHERE id = ?', [JSON.stringify(calendar), universeId])
    this.onChange()
  }

  async listEras(universeId: string) {
    const rows = await this.sql.select('SELECT * FROM eras WHERE universe_id = ? ORDER BY start', [universeId])
    return rows.map(
      (r): Era => ({
        id: r.id as string,
        universeId: r.universe_id as string,
        parentId: (r.parent_id as string) ?? null,
        name: r.name as string,
        color: r.color as string,
        start: Number(r.start),
        end: Number(r.end),
      }),
    )
  }

  async createEra(universeId: string, input: Omit<Era, 'id' | 'universeId'>) {
    const era: Era = { id: uid(), universeId, ...input }
    await this.sql.execute('INSERT INTO eras (id, universe_id, parent_id, name, color, start, "end") VALUES (?, ?, ?, ?, ?, ?, ?)', [
      era.id, universeId, era.parentId, era.name, era.color, era.start, era.end,
    ])
    this.onChange()
    return era
  }

  async updateEra(id: string, patch: EraPatch) {
    const cols: Record<string, string> = { parentId: 'parent_id', name: 'name', color: 'color', start: 'start', end: '"end"' }
    for (const [k, col] of Object.entries(cols)) {
      const v = (patch as Record<string, unknown>)[k]
      if (v !== undefined) await this.sql.execute(`UPDATE eras SET ${col} = ? WHERE id = ?`, [v, id])
    }
    this.onChange()
  }

  async deleteEra(id: string) {
    const [r] = await this.sql.select<{ parent_id: string | null }>('SELECT parent_id FROM eras WHERE id = ?', [id])
    await this.sql.execute('UPDATE eras SET parent_id = ? WHERE parent_id = ?', [r?.parent_id ?? null, id])
    await this.sql.execute('DELETE FROM eras WHERE id = ?', [id])
    this.onChange()
  }

  async listEvents(universeId: string) {
    const rows = await this.sql.select('SELECT * FROM timeline_events WHERE universe_id = ? ORDER BY start', [universeId])
    return rows.map(
      (r): TimelineEvent => ({
        id: r.id as string,
        universeId: r.universe_id as string,
        entryId: (r.entry_id as string) ?? null,
        title: r.title as string,
        text: r.text as string,
        image: (r.image as string) ?? null,
        color: r.color as string,
        start: Number(r.start),
        end: r.end == null ? null : Number(r.end),
      }),
    )
  }

  /** Stores an image (data URL) for use inside descriptions; returns its id. Synced like other rows. */
  async addAsset(universeId: string, data: string) {
    const id = uid()
    await this.sql.execute('INSERT INTO assets (id, universe_id, data) VALUES (?, ?, ?)', [id, universeId, data])
    return id
  }

  async getAsset(id: string) {
    const r = await this.sql.select<{ data: string }>('SELECT data FROM assets WHERE id = ?', [id])
    return r[0]?.data ?? null
  }

  /** Each entry's value for one field (entries that have a value). */
  async listFieldValues(fieldId: string) {
    const [f] = await this.sql.select<{ trait_id: string }>('SELECT trait_id FROM field_defs WHERE id = ?', [fieldId])
    if (!f) return []
    const rows = await this.sql.select<{ id: string; fields: string }>('SELECT id, fields FROM entries WHERE template_id = ?', [f.trait_id])
    return rows
      .map((r) => ({ entryId: r.id, value: (JSON.parse(r.fields || '{}') as FieldValues)[fieldId] }))
      .filter((r) => r.value !== undefined && r.value !== null && r.value !== '')
  }

  /** Entries placed somewhere by a Location field. */
  async listEntryPlaces(universeId: string) {
    const traits = await this.listTraits(universeId)
    const locFields = new Map<string, FieldDef[]>()
    for (const t of traits) {
      const ls = t.fields.filter((f) => f.kind === 'location')
      if (ls.length) locFields.set(t.id, ls)
    }
    if (!locFields.size) return []
    const ids = [...locFields.keys()]
    const rows = await this.sql.select<{ id: string; template_id: string; fields: string }>(
      `SELECT id, template_id, fields FROM entries WHERE universe_id = ? AND template_id IN (${ids.map(() => '?').join(',')})`,
      [universeId, ...ids],
    )
    const out: EntryPlace[] = []
    for (const r of rows) {
      const values = JSON.parse(r.fields || '{}') as FieldValues
      for (const f of locFields.get(r.template_id) ?? []) {
        const v = values[f.id]
        if (typeof v === 'string' && v) out.push({ entryId: r.id, placeId: v, fieldName: f.name })
      }
    }
    return out
  }

  async listEntryDates(universeId: string) {
    const traits = await this.listTraits(universeId)
    const dateFields = new Map<string, FieldDef[]>()
    for (const t of traits) {
      const ds = t.fields.filter((f) => f.kind === 'date')
      if (ds.length) dateFields.set(t.id, ds)
    }
    if (!dateFields.size) return []
    const ids = [...dateFields.keys()]
    const rows = await this.sql.select<{ id: string; template_id: string; fields: string }>(
      `SELECT id, template_id, fields FROM entries WHERE universe_id = ? AND template_id IN (${ids.map(() => '?').join(',')})`,
      [universeId, ...ids],
    )
    const out: EntryDate[] = []
    for (const r of rows) {
      const values = JSON.parse(r.fields || '{}') as FieldValues
      for (const f of dateFields.get(r.template_id) ?? []) {
        const v = values[f.id] as number | { start: number; end: number } | undefined
        if (typeof v === 'number') out.push({ entryId: r.id, fieldId: f.id, fieldName: f.name, start: v, end: null })
        else if (v && typeof v.start === 'number')
          out.push({ entryId: r.id, fieldId: f.id, fieldName: f.name, start: v.start, end: f.range && v.end > v.start ? v.end : null })
      }
    }
    return out
  }

  async createEvent(universeId: string, input: Omit<TimelineEvent, 'id' | 'universeId'>) {
    const ev: TimelineEvent = { id: uid(), universeId, ...input }
    await this.sql.execute(
      'INSERT INTO timeline_events (id, universe_id, entry_id, title, text, image, color, start, "end") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [ev.id, universeId, ev.entryId, ev.title, ev.text, ev.image, ev.color, ev.start, ev.end],
    )
    this.onChange()
    return ev
  }

  async updateEvent(id: string, patch: TimelineEventPatch) {
    const cols: Record<string, string> = { entryId: 'entry_id', title: 'title', text: 'text', image: 'image', color: 'color', start: 'start', end: '"end"' }
    for (const [k, col] of Object.entries(cols)) {
      const v = (patch as Record<string, unknown>)[k]
      if (v !== undefined) await this.sql.execute(`UPDATE timeline_events SET ${col} = ? WHERE id = ?`, [v, id])
    }
    this.onChange()
  }

  async deleteEvent(id: string) {
    await this.sql.execute('DELETE FROM timeline_events WHERE id = ?', [id])
    this.onChange()
  }

  // ---- Maps ----

  async getMap(universeId: string, owner: string) {
    const [r] = await this.sql.select('SELECT * FROM maps WHERE universe_id = ? AND owner = ?', [universeId, owner])
    return r ? ({ owner, image: (r.image as string) ?? null, width: Number(r.width), height: Number(r.height) } as MapInfo) : null
  }

  async setMapImage(universeId: string, owner: string, image: string | null, width: number, height: number) {
    await this.sql.execute('DELETE FROM maps WHERE universe_id = ? AND owner = ?', [universeId, owner])
    await this.sql.execute('INSERT INTO maps (universe_id, owner, image, width, height) VALUES (?, ?, ?, ?, ?)', [universeId, owner, image, width, height])
    this.onChange()
  }

  async listPins(universeId: string, owner: string) {
    const rows = await this.sql.select('SELECT * FROM map_pins WHERE universe_id = ? AND owner = ?', [universeId, owner])
    return rows.map((r): MapPin => ({ id: r.id as string, owner, entryId: r.entry_id as string, x: Number(r.x), y: Number(r.y) }))
  }

  async listMapOwners(universeId: string) {
    const rows = await this.sql.select<{ owner: string }>(
      `SELECT owner FROM maps WHERE universe_id = ? AND image IS NOT NULL UNION SELECT owner FROM map_pins WHERE universe_id = ?`,
      [universeId, universeId],
    )
    return rows.map((r) => r.owner)
  }

  async addPin(universeId: string, owner: string, entryId: string, x: number, y: number) {
    const pin: MapPin = { id: uid(), owner, entryId, x, y }
    await this.sql.execute('INSERT INTO map_pins (id, universe_id, owner, entry_id, x, y) VALUES (?, ?, ?, ?, ?, ?)', [pin.id, universeId, owner, entryId, x, y])
    this.onChange()
    return pin
  }

  async movePin(id: string, x: number, y: number) {
    await this.sql.execute('UPDATE map_pins SET x = ?, y = ? WHERE id = ?', [x, y, id])
    this.onChange()
  }

  async removePin(id: string) {
    await this.sql.execute('DELETE FROM map_pins WHERE id = ?', [id])
    this.onChange()
  }

  // ---- Backup ----

  /** Tables and how to find a universe's rows in each. Order matters for import. */
  private static BACKUP_TABLES: [string, string][] = [
    ['universes', 'id = ?'],
    ['entry_types', 'universe_id = ?'],
    ['categories', 'universe_id = ?'],
    ['traits', 'universe_id = ?'],
    ['field_defs', 'trait_id IN (SELECT id FROM traits WHERE universe_id = ?)'],
    ['entries', 'universe_id = ?'],
    ['entry_categories', 'entry_id IN (SELECT id FROM entries WHERE universe_id = ?)'],
    ['links', 'universe_id = ?'],
    ['eras', 'universe_id = ?'],
    ['timeline_events', 'universe_id = ?'],
    ['maps', 'universe_id = ?'],
    ['map_pins', 'universe_id = ?'],
    ['web_positions', 'universe_id = ?'],
    ['assets', 'universe_id = ?'],
    ['page_templates', 'universe_id = ?'],
  ]

  async exportUniverse(universeId: string): Promise<UniverseExport> {
    const tables: Record<string, Record<string, unknown>[]> = {}
    for (const [t, where] of SqlStore.BACKUP_TABLES) tables[t] = await this.sql.select(`SELECT * FROM ${t} WHERE ${where}`, [universeId])
    const [{ user_version }] = await this.sql.select<{ user_version: number }>('PRAGMA user_version')
    return {
      format: 'providence-universe',
      schema: Number(user_version),
      exportedAt: now(),
      name: String(tables.universes[0]?.name ?? 'Universe'),
      tables,
    }
  }

  async importUniverse(data: UniverseExport) {
    if (data?.format !== 'providence-universe' || !data.tables?.universes?.length) throw new Error("This file isn't a Providence universe export.")
    const [{ user_version }] = await this.sql.select<{ user_version: number }>('PRAGMA user_version')
    if (data.schema > Number(user_version)) throw new Error('This file was made by a newer version of Providence. Update the app and try again.')

    // Every id gets replaced with a fresh one, wherever it appears (including inside JSON text
    // such as descriptions, field values and category defaults), so imports never collide.
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
    const ids = new Map<string, string>()
    for (const rows of Object.values(data.tables))
      for (const r of rows) for (const v of Object.values(r)) if (typeof v === 'string' && !v.startsWith('data:')) for (const m of v.match(UUID) ?? []) if (!ids.has(m)) ids.set(m, uid())
    const remap = (v: unknown) => (typeof v === 'string' && !v.startsWith('data:') ? v.replace(UUID, (m) => ids.get(m) ?? m) : v)

    // Only copy columns this database knows about.
    const known = new Map<string, Set<string>>()
    for (const [t] of SqlStore.BACKUP_TABLES) {
      const cols = await this.sql.select<{ name: string }>(`PRAGMA table_info(${t})`)
      known.set(t, new Set(cols.map((c) => c.name)))
    }

    const names = new Set((await this.sql.select<{ name: string }>('SELECT name FROM universes')).map((r) => r.name))
    let newId = ''
    for (const [t] of SqlStore.BACKUP_TABLES) {
      for (const row of data.tables[t] ?? []) {
        const cols = Object.keys(row).filter((c) => known.get(t)!.has(c))
        const vals = cols.map((c) => remap(row[c]))
        if (t === 'universes') {
          newId = String(vals[cols.indexOf('id')])
          const i = cols.indexOf('name')
          if (i >= 0 && names.has(String(vals[i]))) vals[i] = `${vals[i]} (imported)`
          const u = cols.indexOf('updated_at')
          if (u >= 0) vals[u] = now()
        }
        await this.sql.execute(
          `INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          vals,
        )
      }
    }
    this.onChange()
    return newId
  }

  // ---- History ----

  async listSnapshots(universeId: string) {
    const rows = await this.sql.select(
      'SELECT id, universe_id, created_at, reason, label, entry_count, size FROM _snapshots WHERE universe_id = ? ORDER BY created_at DESC',
      [universeId],
    )
    return rows.map(
      (r): Snapshot => ({
        id: r.id as string,
        universeId: r.universe_id as string,
        createdAt: r.created_at as string,
        reason: r.reason as Snapshot['reason'],
        label: r.label as string,
        entryCount: Number(r.entry_count),
        size: Number(r.size),
      }),
    )
  }

  async createSnapshot(universeId: string, reason: Snapshot['reason'], label = '') {
    const data = await this.exportUniverse(universeId)
    const json = JSON.stringify(data)
    const snap: Snapshot = { id: uid(), universeId, createdAt: now(), reason, label, entryCount: data.tables.entries?.length ?? 0, size: json.length }
    await this.sql.execute(
      'INSERT INTO _snapshots (id, universe_id, created_at, reason, label, entry_count, size, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [snap.id, universeId, snap.createdAt, reason, label, snap.entryCount, snap.size, json],
    )
    this.onChange()
    return snap
  }

  async getSnapshotData(id: string) {
    const [r] = await this.sql.select<{ data: string }>('SELECT data FROM _snapshots WHERE id = ?', [id])
    return r ? (JSON.parse(r.data) as UniverseExport) : null
  }

  async deleteSnapshot(id: string) {
    await this.sql.execute('DELETE FROM _snapshots WHERE id = ?', [id])
    this.onChange()
  }

  async restoreSnapshotAsCopy(id: string) {
    const data = await this.getSnapshotData(id)
    if (!data) throw new Error('Snapshot not found.')
    const [r] = await this.sql.select<{ created_at: string }>('SELECT created_at FROM _snapshots WHERE id = ?', [id])
    const when = new Date(r.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    data.tables.universes[0] = { ...data.tables.universes[0], name: `${data.name} (${when})` }
    return this.importUniverse(data)
  }

  async restoreSnapshot(id: string) {
    const data = await this.getSnapshotData(id)
    if (!data) throw new Error('Snapshot not found.')
    const universeId = String(data.tables.universes[0].id)
    await this.createSnapshot(universeId, 'before-restore', 'Before rolling back')
    await this.replaceContents(universeId, data)
  }

  async replaceUniverse(universeId: string, data: UniverseExport) {
    if (data?.format !== 'providence-universe' || !data.tables?.universes?.length) throw new Error("This file isn't a Providence universe export.")
    const [{ user_version }] = await this.sql.select<{ user_version: number }>('PRAGMA user_version')
    if (data.schema > Number(user_version)) throw new Error('This file was made by a newer version of Providence. Update the app and try again.')
    await this.createSnapshot(universeId, 'before-restore', 'Before importing a file')
    await this.replaceContents(universeId, data)
  }

  /**
   * Clears a universe's contents (keeping the universe itself) and fills it from exported data.
   * Data from this same universe keeps its ids (so links and shared copies still match); data from
   * another universe gets fresh ids, with its universe id mapped onto this one.
   */
  private async replaceContents(universeId: string, data: UniverseExport) {
    const fromId = String(data.tables.universes[0].id)
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
    const ids = new Map<string, string>([[fromId, universeId]])
    if (fromId !== universeId) {
      for (const rows of Object.values(data.tables))
        for (const r of rows) for (const v of Object.values(r)) if (typeof v === 'string' && !v.startsWith('data:')) for (const m of v.match(UUID) ?? []) if (!ids.has(m)) ids.set(m, uid())
    }
    const remap = (v: unknown) => (fromId !== universeId && typeof v === 'string' && !v.startsWith('data:') ? v.replace(UUID, (m) => ids.get(m) ?? m) : v)

    for (const [t, where] of [...SqlStore.BACKUP_TABLES].reverse()) {
      if (t === 'universes') continue
      await this.sql.execute(`DELETE FROM ${t} WHERE ${where}`, [universeId])
    }
    const known = new Map<string, Set<string>>()
    for (const [t] of SqlStore.BACKUP_TABLES) known.set(t, new Set((await this.sql.select<{ name: string }>(`PRAGMA table_info(${t})`)).map((c) => c.name)))
    for (const [t] of SqlStore.BACKUP_TABLES) {
      for (const row of data.tables[t] ?? []) {
        const cols = Object.keys(row).filter((c) => known.get(t)!.has(c) && !(t === 'universes' && c === 'id'))
        if (t === 'universes') {
          await this.sql.execute(`UPDATE universes SET ${cols.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => (c === 'updated_at' ? now() : remap(row[c]))), universeId])
        } else {
          await this.sql.execute(`INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => remap(row[c])))
        }
      }
    }
    this.onChange()
  }

  async autoSnapshot(minMinutes: number, quietSeconds: number, keepAuto: number) {
    const rows = await this.sql.select<{ id: string; updated_at: string; last: string | null }>(
      'SELECT u.id, u.updated_at, (SELECT MAX(created_at) FROM _snapshots s WHERE s.universe_id = u.id) AS last FROM universes u',
    )
    const t = Date.now()
    for (const r of rows) {
      const edited = new Date(r.updated_at).getTime()
      const last = r.last ? new Date(r.last).getTime() : 0
      const changedSince = edited > last
      const longEnough = t - last >= minMinutes * 60_000
      const quiet = t - edited >= quietSeconds * 1000 // wait for a pause in editing
      if (!changedSince || !longEnough || !quiet) continue
      await this.createSnapshot(r.id, 'auto')
      // Keep only the newest automatic snapshots (backups and manual ones are kept until deleted).
      await this.sql.execute(
        `DELETE FROM _snapshots WHERE universe_id = ? AND reason = 'auto' AND id NOT IN (
           SELECT id FROM _snapshots WHERE universe_id = ? AND reason = 'auto' ORDER BY created_at DESC LIMIT ?)`,
        [r.id, r.id, keepAuto],
      )
    }
  }

  // ---- Per-entry history (from universe snapshots) ----

  /** An entry as stored in a snapshot, in the same shape the app uses. */
  private entryFromSnapshot(data: UniverseExport, entryId: string): Entry | null {
    const row = (data.tables.entries ?? []).find((r) => r.id === entryId)
    if (!row) return null
    const cats = (data.tables.entry_categories ?? []).filter((r) => r.entry_id === entryId).map((r) => String(r.category_id))
    return toEntry({ ...row, cats: cats.join(',') })
  }

  async listEntryVersions(entryId: string) {
    const current = await this.getEntry(entryId)
    if (!current) return []
    const sig = (e: Entry) => JSON.stringify([e.name, e.summary, e.body, e.tags, e.image, e.gallery, e.audio, e.fields, e.templateId, [...e.categoryIds].sort()])
    const snaps = await this.sql.select<{ id: string; created_at: string; reason: string; data: string }>(
      'SELECT id, created_at, reason, data FROM _snapshots WHERE universe_id = ? ORDER BY created_at DESC',
      [current.universeId],
    )
    const out: EntryVersion[] = []
    let last = sig(current)
    for (const s of snaps) {
      const e = this.entryFromSnapshot(JSON.parse(s.data) as UniverseExport, entryId)
      if (!e) continue
      const k = sig(e)
      if (k === last) continue // same as the next-newer version: not a separate version
      last = k
      out.push({ snapshotId: s.id, createdAt: s.created_at, reason: s.reason as Snapshot['reason'], entry: e })
    }
    return out
  }

  async restoreEntryVersion(entryId: string, snapshotId: string) {
    const current = await this.getEntry(entryId)
    const data = await this.getSnapshotData(snapshotId)
    const old = data && this.entryFromSnapshot(data, entryId)
    if (!current || !old) throw new Error('That version is no longer available.')
    await this.createSnapshot(current.universeId, 'before-restore', `Before restoring ${current.name}`)
    // Field values: put back the old ones and clear any added since.
    const fields: FieldValues = { ...old.fields }
    for (const k of Object.keys(current.fields)) if (!(k in fields)) fields[k] = null
    // Only folders that still exist.
    const cats = new Set((await this.listCategories(current.universeId)).map((c) => c.id))
    await this.updateEntry(entryId, {
      name: old.name,
      summary: old.summary,
      body: old.body,
      tags: old.tags,
      image: old.image,
      gallery: old.gallery,
      audio: old.audio ?? [],
      templateId: old.templateId,
      categoryIds: old.categoryIds.filter((c) => cats.has(c)),
      fields,
    })
  }
}
