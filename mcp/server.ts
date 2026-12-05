/**
 * Providence MCP server: lets an AI assistant (Claude Code, Claude Desktop, …) read, review, revise
 * and generate universes. It works directly on the app's database (the same file the desktop app
 * uses) through the app's own data code, so links, @mentions, templates, history and syncing of
 * shared universes all behave exactly as if you'd made the change in the app.
 *
 * Safety: before its first change to a universe in a session it takes a History snapshot
 * ("Before AI changes"), so everything can be rolled back from the History page.
 *
 * Build: npm run mcp:build  →  mcp/dist/server.mjs   (registered in .mcp.json)
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { formatDate, naturalPrecision, normalize, toTicks, type Calendar } from '../src/calendar'
import { SCHEMA_VERSION, SqlStore, type Sql } from '../src/data/sqlStore'
import type { Category, Entry, EntrySummary, FieldDef, FieldKind, Ingredient, Trait, Universe } from '../src/data/types'
import { docToMarkdown, markdownToDoc } from '../src/mcp/markdown'

// ---------------- database ----------------

const DB_PATH = process.env.PROVIDENCE_DB ?? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'com.crownapps.providence', 'providence.db')
if (!existsSync(DB_PATH)) {
  console.error(`Providence database not found at ${DB_PATH}. Open the Providence app once, or set PROVIDENCE_DB.`)
  process.exit(1)
}
const sqlite = new DatabaseSync(DB_PATH)
sqlite.exec('PRAGMA busy_timeout = 8000')
sqlite.exec('PRAGMA foreign_keys = ON')
type Param = null | number | bigint | string | Uint8Array
const norm = (p: unknown[]) => p.map((v): Param => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Param)))
const sql: Sql = {
  select: async <T,>(q: string, p: unknown[] = []) => sqlite.prepare(q).all(...norm(p)) as T[],
  execute: async (q: string, p: unknown[] = []) => void sqlite.prepare(q).run(...norm(p)),
}
/** Tells the open app something changed, so it refreshes (and uploads changes of shared universes). */
const ping = () => sql.execute('INSERT INTO _ping (id, v) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET v = v + 1').catch(() => {})
const store = new SqlStore(sql, () => void ping())

const [{ user_version }] = sqlite.prepare('PRAGMA user_version').all() as { user_version: number }[]
if (Number(user_version) > SCHEMA_VERSION) {
  console.error(`The Providence app is newer than this MCP server (database v${user_version}, server knows v${SCHEMA_VERSION}). Rebuild it: npm run mcp:build`)
  process.exit(1)
}
if (Number(user_version) < SCHEMA_VERSION) await store.migrate()

// ---------------- lookups ----------------

class UserError extends Error {}
const norm1 = (s: string) => s.trim().toLowerCase()

async function universe(ref: string): Promise<Universe> {
  const all = await store.listUniverses()
  const hit = all.filter((u) => u.id === ref || norm1(u.name) === norm1(ref))
  if (hit.length === 1) return hit[0]
  if (!hit.length) throw new UserError(`No universe "${ref}". Universes: ${all.map((u) => u.name).join(', ') || 'none'}`)
  throw new UserError(`Several universes are called "${ref}"; use an id: ${hit.map((u) => `${u.name} (${u.id})`).join(', ')}`)
}

/** Everything needed to translate names ↔ ids within one universe (fresh per tool call). */
async function context(u: Universe) {
  const [entries, traits, categories, calRaw] = await Promise.all([store.listEntries(u.id), store.listTraits(u.id), store.listCategories(u.id), store.getCalendar(u.id)])
  const cal = normalize(calRaw as Partial<Calendar>)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const traitById = new Map(traits.map((t) => [t.id, t]))
  const catById = new Map(categories.map((c) => [c.id, c]))
  const ctx = {
    u,
    entries,
    traits,
    categories,
    cal,
    byId,
    traitById,
    catById,
    entry(ref: string): EntrySummary {
      const hit = entries.filter((e) => e.id === ref || norm1(e.name) === norm1(ref))
      if (hit.length === 1) return hit[0]
      if (!hit.length) throw new UserError(`No entry "${ref}" in ${u.name}.`)
      throw new UserError(`Several entries are called "${ref}"; use an id: ${hit.map((e) => `${e.id} (${templateName(e.templateId)})`).join(', ')}`)
    },
    tryEntry(ref: string) {
      const hit = entries.filter((e) => e.id === ref || norm1(e.name) === norm1(ref))
      return hit.length === 1 ? hit[0] : null
    },
    template(ref: string): Trait {
      const hit = traits.filter((t) => t.id === ref || norm1(t.name) === norm1(ref))
      if (hit.length === 1) return hit[0]
      throw new UserError(`No template "${ref}". Templates: ${traits.map((t) => t.name).join(', ')}`)
    },
    /** A folder by name, or by path "Items/Weapons". */
    folder(ref: string): Category {
      const parts = ref.split('/').map((p) => p.trim()).filter(Boolean)
      let parent: string | null | undefined = undefined
      let cur: Category | undefined
      for (const part of parts) {
        const hit: Category[] = categories.filter((c) => (c.id === part || norm1(c.name) === norm1(part)) && (parent === undefined || c.parentId === parent))
        if (hit.length !== 1) throw new UserError(hit.length ? `Several folders match "${ref}"; give the full path like "Items/Weapons".` : `No folder "${ref}". Folders: ${categories.map(pathOf).join(', ')}`)
        cur = hit[0]
        parent = cur.id
      }
      if (!cur) throw new UserError('Empty folder name.')
      return cur
    },
    pathOf,
  }
  function templateName(id: string | null) {
    return id ? (traitById.get(id)?.name ?? '?') : 'no template'
  }
  function pathOf(c: Category): string {
    const up = c.parentId ? catById.get(c.parentId) : undefined
    return up ? `${pathOf(up)}/${c.name}` : c.name
  }
  return ctx
}
type Ctx = Awaited<ReturnType<typeof context>>

// ---------------- dates ----------------

const DateIn = z.object({
  year: z.number().int(),
  month: z.union([z.number().int(), z.string()]).optional().describe('1-based month number, or the month name from the universe calendar'),
  day: z.number().int().optional(),
})
type DateIn = z.infer<typeof DateIn>

function ticks(cal: Calendar, d: DateIn) {
  let month: number | undefined
  if (typeof d.month === 'string') {
    month = cal.months.findIndex((m) => norm1(m.name) === norm1(d.month as string))
    if (month < 0) throw new UserError(`No month "${d.month}" in this calendar. Months: ${cal.months.map((m) => m.name).join(', ')}`)
  } else if (typeof d.month === 'number') month = d.month - 1
  return toTicks(cal, { year: d.year, month, day: d.day })
}
const showDate = (cal: Calendar, t: number) => formatDate(cal, t, naturalPrecision(cal, t))

// ---------------- fields ----------------

const FieldValue = z.any().describe(
  'By field kind: text/number/boolean → the value (lists: an array); select → one of its choices (new choices are added); multiselect → array; ' +
    'entry/location → entry name (lists: array of names); ingredients → [{ "name": "Iron Ore", "qty": 2 }]; ' +
    'date → { "year": 312, "month": 3, "day": 14 } or a range { "start": {…}, "end": {…} }; null clears.',
)

/** Turns { "Field name": friendly value } into stored field values for an entry's template. */
async function fieldValues(ctx: Ctx, template: Trait, input: Record<string, unknown>, notes: string[]) {
  const out: Record<string, unknown> = {}
  for (const [name, raw] of Object.entries(input)) {
    const f = template.fields.find((x) => x.id === name || norm1(x.name) === norm1(name))
    if (!f) throw new UserError(`The ${template.name} template has no field "${name}". Fields: ${template.fields.map((x) => `${x.name} (${x.kind})`).join(', ')}`)
    out[f.id] = raw === null ? null : await convert(ctx, f, raw, notes)
  }
  return out
}

async function convert(ctx: Ctx, f: FieldDef, v: unknown, notes: string[]): Promise<unknown> {
  const list = (x: unknown) => (Array.isArray(x) ? x : [x])
  const ref = (name: unknown) => {
    const e = ctx.tryEntry(String(name))
    if (!e) throw new UserError(`Field "${f.name}": no entry "${name}" (create it first, or create entries together with create_entries).`)
    return e.id
  }
  switch (f.kind as FieldKind) {
    case 'text':
      return f.multiple ? list(v).map(String) : String(v)
    case 'number':
      return f.multiple ? list(v).map(Number) : Number(v)
    case 'boolean':
      return v === true || v === 'true' || v === 'yes'
    case 'select':
    case 'multiselect': {
      const vals = list(v).map(String)
      const choices = f.choices ?? []
      const fresh = vals.filter((x) => !choices.some((c) => norm1(c) === norm1(x)))
      if (fresh.length) {
        await store.updateField(f.id, { choices: [...choices, ...fresh] })
        f.choices = [...choices, ...fresh]
        notes.push(`Added ${fresh.map((x) => `"${x}"`).join(', ')} to the choices of "${f.name}".`)
      }
      const canon = vals.map((x) => (f.choices ?? []).find((c) => norm1(c) === norm1(x)) ?? x)
      return f.kind === 'select' ? canon[0] : canon
    }
    case 'entry':
      return f.multiple ? list(v).map(ref) : ref(Array.isArray(v) ? v[0] : v)
    case 'location':
      return ref(Array.isArray(v) ? v[0] : v)
    case 'ingredients':
      return list(v).map((i) => {
        const o = i as { name?: string; qty?: number }
        return { id: ref(o.name ?? i), qty: Number(o.qty ?? 1) } satisfies Ingredient
      })
    case 'date': {
      const o = v as DateIn & { start?: DateIn; end?: DateIn }
      if (o.start) return { start: ticks(ctx.cal, DateIn.parse(o.start)), end: o.end ? ticks(ctx.cal, DateIn.parse(o.end)) : ticks(ctx.cal, DateIn.parse(o.start)) }
      return ticks(ctx.cal, DateIn.parse(o))
    }
    default:
      return v
  }
}

/** Stored field values → { "Field name": readable value }. */
function readFields(ctx: Ctx, e: Entry): Record<string, unknown> {
  const t = e.templateId ? ctx.traitById.get(e.templateId) : undefined
  if (!t) return {}
  const name = (id: unknown) => ctx.byId.get(String(id))?.name ?? '(deleted entry)'
  const out: Record<string, unknown> = {}
  for (const f of t.fields) {
    const v = (e.fields as Record<string, unknown>)[f.id]
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue
    if (f.kind === 'entry' || f.kind === 'location') out[f.name] = Array.isArray(v) ? v.map(name) : name(v)
    else if (f.kind === 'ingredients') out[f.name] = (v as Ingredient[]).map((i) => `${name(i.id)} ×${i.qty}`)
    else if (f.kind === 'date') {
      const d = v as number | { start: number; end: number }
      out[f.name] = typeof d === 'number' ? showDate(ctx.cal, d) : `${showDate(ctx.cal, d.start)} – ${showDate(ctx.cal, d.end)}`
    } else out[f.name] = f.unit && typeof v === 'number' ? `${v} ${f.unit}` : v
  }
  return out
}

// ---------------- descriptions & images ----------------

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
function imageFile(path: string) {
  const mime = MIME[extname(path).toLowerCase()]
  if (!mime || !existsSync(path)) throw new UserError(`Image not found or not a picture: ${path}`)
  const buf = readFileSync(path)
  if (buf.length > 8 * 1024 * 1024) throw new UserError(`Image too large (over 8 MB): ${path}`)
  return `data:${mime};base64,${buf.toString('base64')}`
}

/** Markdown → stored description. Local picture files referenced with ![](C:\…) are stored in the universe. */
async function description(ctx: Ctx, md: string, notes: string[]) {
  const missing = new Set<string>()
  const doc = markdownToDoc(md, (name) => {
    const e = ctx.tryEntry(name)
    return e ? { id: e.id, name: e.name } : null
  }, missing)
  for (const n of doc.content) {
    if (n.type !== 'image') continue
    const src = String(n.attrs?.src ?? '')
    if (/^(https?:|data:|asset:)/.test(src)) continue
    n.attrs = { ...n.attrs, src: `asset:${await store.addAsset(ctx.u.id, imageFile(src))}` }
  }
  if (missing.size) notes.push(`No entry for ${[...missing].map((m) => `@[${m}]`).join(', ')}: left as plain text. Create those entries and update this text to link them.`)
  return doc
}

// ---------------- safety ----------------

const snapshotted = new Set<string>()
/** First change to a universe in this session: take a History snapshot to roll back to. */
async function beforeChange(u: Universe) {
  if (snapshotted.has(u.id)) return
  snapshotted.add(u.id)
  await store.createSnapshot(u.id, 'manual', 'Before AI changes')
}

// ---------------- formatting ----------------

async function entryMarkdown(ctx: Ctx, id: string, withLinks = true) {
  const e = await store.getEntry(id)
  if (!e) throw new UserError('Entry not found.')
  const lines: string[] = []
  const t = e.templateId ? ctx.traitById.get(e.templateId) : undefined
  const folders = e.categoryIds.map((c) => ctx.catById.get(c)).filter(Boolean).map((c) => ctx.pathOf(c!))
  lines.push(`# ${e.name}`)
  lines.push(`id: ${e.id} · template: ${t?.name ?? 'none'} · folders: ${folders.join(', ') || 'unfiled'}${e.tags.length ? ` · tags: ${e.tags.join(', ')}` : ''}`)
  if (e.summary) lines.push(`summary: ${e.summary}`)
  const f = readFields(ctx, e)
  if (Object.keys(f).length) lines.push('fields:', ...Object.entries(f).map(([k, v]) => `  ${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`))
  if (e.image) lines.push('has a main image')
  if (e.gallery?.length) lines.push(`gallery: ${e.gallery.length} image(s)`)
  if (e.audio?.length) lines.push(`audio: ${e.audio.map((a) => a.name).join(', ')}`)
  const body = docToMarkdown(e.body, (id) => ctx.byId.get(id)?.name ?? null)
  lines.push('', body || '(no description)')
  if (withLinks) {
    const links = await store.listLinks(e.id)
    const manual = links.filter((l) => l.link.source === 'manual')
    const back = links.filter((l) => l.direction === 'in' && l.link.source !== 'manual')
    if (manual.length) lines.push('', 'connections:', ...manual.map((l) => `  ${l.direction === 'out' ? '→' : '←'} ${l.other.name}${l.link.label ? ` (${l.link.label})` : ''}`))
    if (back.length) lines.push('', `referenced by: ${[...new Set(back.map((l) => l.other.name))].join(', ')}`)
  }
  return lines.join('\n')
}

// ---------------- server ----------------

const server = new McpServer(
  { name: 'providence', version: '1.0.0' },
  {
    instructions:
      'Providence is a world-building app. Universes hold entries (characters, locations, items, lore documents…) that use templates (with typed fields), sit in folders, and link to each other. ' +
      'Start with list_universes and get_universe. Descriptions are Markdown; write @[Entry Name] to link another entry. ' +
      'To build a universe from a document: create templates/folders it needs, then create_entries in one batch (so entries can reference each other), then eras/events for its history. ' +
      'Your first change to a universe takes a History snapshot, so the user can roll back from the History page.',
  },
)

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean }
const ok = (text: string): Result => ({ content: [{ type: 'text', text }] })
function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>) => Promise<string>) {
  server.registerTool(name, { description, inputSchema: shape }, (async (args: z.infer<z.ZodObject<S>>) => {
    try {
      return ok(await run(args))
    } catch (e) {
      return { content: [{ type: 'text', text: e instanceof UserError ? e.message : `Error: ${(e as Error).message}` }], isError: true }
    }
  }) as never)
}

const Uni = z.string().describe('Universe name or id')

// ---- reading ----

tool('list_universes', 'Lists the universes in Providence with their entry counts.', {}, async () => {
  const us = await store.listUniverses()
  if (!us.length) return 'No universes yet.'
  const lines = []
  for (const u of us) lines.push(`- ${u.name} (${(await store.listEntries(u.id)).length} entries) id: ${u.id}${u.description ? ` — ${u.description}` : ''}`)
  return lines.join('\n')
})

tool(
  'get_universe',
  'Overview of a universe: description, templates with their fields, folders, entry counts, calendar, eras. Read this before reviewing or adding to a universe.',
  { universe: Uni },
  async ({ universe: ref }) => {
    const u = await universe(ref)
    const ctx = await context(u)
    const eras = await store.listEras(u.id)
    const events = await store.listEvents(u.id)
    const count = (tid: string | null) => ctx.entries.filter((e) => e.templateId === tid).length
    const lines = [`# ${u.name}`, u.description || '(no description)', '', '## Templates']
    for (const t of ctx.traits) {
      lines.push(`- ${t.name} (${count(t.id)} entries)${t.layout === 'document' ? ' [document layout]' : ''}${t.isPlace ? ' [location]' : ''}${t.description ? ` — ${t.description}` : ''}`)
      for (const f of t.fields) {
        const targets = (f.refTemplateIds?.length ? f.refTemplateIds : f.refTemplateId ? [f.refTemplateId] : []).map((id) => ctx.traitById.get(id)?.name).filter(Boolean)
        lines.push(
          `    · ${f.name}: ${f.kind}${f.multiple ? ' list' : ''}${f.range ? ' range' : ''}${f.unit ? ` (${f.unit})` : ''}${f.choices?.length ? ` [${f.choices.join(' | ')}]` : ''}${targets.length ? ` → ${targets.join(', ')}` : ''}`,
        )
      }
    }
    if (count(null)) lines.push(`- (no template): ${count(null)} entries`)
    lines.push('', '## Folders')
    for (const c of ctx.categories) {
      const n = ctx.entries.filter((e) => e.categoryIds.includes(c.id)).length
      const def = c.defaultTemplateId ? ctx.traitById.get(c.defaultTemplateId)?.name : null
      lines.push(`- ${ctx.pathOf(c)} (${n})${def ? ` default template: ${def}` : ''}`)
    }
    lines.push('', '## Calendar', `${ctx.cal.months.length} months: ${ctx.cal.months.map((m) => `${m.name} (${m.days})`).join(', ')}; year label "${ctx.cal.yearLabel}"`)
    if (eras.length) lines.push('', '## Eras', ...eras.map((e) => `- ${e.name}: ${showDate(ctx.cal, e.start)} – ${showDate(ctx.cal, e.end)}`))
    lines.push('', `${events.length} timeline events. ${ctx.entries.length} entries in total.`)
    return lines.join('\n')
  },
)

tool(
  'list_entries',
  'Lists entries in a universe (name, template, folders, summary), optionally filtered by template, folder or a search text.',
  {
    universe: Uni,
    template: z.string().optional(),
    folder: z.string().optional().describe('Folder name or path like "Items/Weapons"'),
    search: z.string().optional().describe('Searches names, summaries and descriptions'),
    limit: z.number().int().optional().describe('Default 200'),
  },
  async ({ universe: ref, template, folder, search, limit }) => {
    const u = await universe(ref)
    const ctx = await context(u)
    let list = search ? await store.search(u.id, search, 500) : ctx.entries
    if (template) list = list.filter((e) => e.templateId === ctx.template(template).id)
    if (folder) list = list.filter((e) => e.categoryIds.includes(ctx.folder(folder).id))
    const shown = list.slice(0, limit ?? 200)
    if (!shown.length) return 'No entries match.'
    const lines = shown.map(
      (e) =>
        `- ${e.name} [${e.templateId ? ctx.traitById.get(e.templateId)?.name : 'no template'}]${e.categoryIds.length ? ` in ${e.categoryIds.map((c) => ctx.catById.get(c)).filter(Boolean).map((c) => ctx.pathOf(c!)).join(', ')}` : ''}${e.summary ? ` — ${e.summary}` : ''}`,
    )
    if (list.length > shown.length) lines.push(`…and ${list.length - shown.length} more (raise limit or filter).`)
    return lines.join('\n')
  },
)

tool(
  'get_entry',
  'One entry in full: summary, tags, fields, description (Markdown with @[mentions]), connections and what references it.',
  { universe: Uni, entry: z.string().describe('Entry name or id') },
  async ({ universe: ref, entry }) => {
    const ctx = await context(await universe(ref))
    return entryMarkdown(ctx, ctx.entry(entry).id)
  },
)

tool(
  'export_universe_text',
  'Every entry of a universe (or one template) in full, as one Markdown document, for reviewing a whole universe. Paged: use offset to continue.',
  { universe: Uni, template: z.string().optional(), offset: z.number().int().optional(), limit: z.number().int().optional().describe('Entries per page, default 40') },
  async ({ universe: ref, template, offset = 0, limit = 40 }) => {
    const ctx = await context(await universe(ref))
    const list = template ? ctx.entries.filter((e) => e.templateId === ctx.template(template).id) : ctx.entries
    const page = list.slice(offset, offset + limit)
    const parts = []
    for (const e of page) parts.push(await entryMarkdown(ctx, e.id, true))
    const more = offset + page.length < list.length ? `\n\n(${list.length - offset - page.length} more: call again with offset ${offset + page.length})` : ''
    return `Entries ${offset + 1}–${offset + page.length} of ${list.length}\n\n${parts.join('\n\n---\n\n')}${more}`
  },
)

// ---- writing ----

const FieldSpec = z.object({
  name: z.string(),
  kind: z.enum(['text', 'number', 'boolean', 'select', 'multiselect', 'entry', 'ingredients', 'date', 'location']),
  choices: z.array(z.string()).optional().describe('select / multiselect'),
  unit: z.string().optional().describe('number, e.g. "kg"'),
  multiple: z.boolean().optional().describe('text / number / entry: a list of values'),
  range: z.boolean().optional().describe('date: a start and end'),
  targets: z.array(z.string()).optional().describe('entry / ingredients: only entries of these templates'),
})

async function addFields(ctx: Ctx, t: Trait, fields: z.infer<typeof FieldSpec>[]) {
  for (const spec of fields) {
    const f = await store.createField(t.id, { name: spec.name, kind: spec.kind })
    const targets = (spec.targets ?? []).map((n) => ctx.template(n).id)
    await store.updateField(f.id, {
      ...(spec.choices ? { choices: spec.choices } : {}),
      ...(spec.unit ? { unit: spec.unit } : {}),
      ...(spec.multiple !== undefined ? { multiple: spec.multiple } : {}),
      ...(spec.range !== undefined ? { range: spec.range } : {}),
      ...(targets.length ? { refTemplateIds: targets } : {}),
    })
  }
}

tool('create_universe', 'Creates a new, empty universe (no templates or folders yet).', { name: z.string(), description: z.string().optional() }, async ({ name, description }) => {
  const u = await store.createUniverse({ name, description: description ?? '', icon: 'globe' })
  snapshotted.add(u.id) // nothing to protect yet
  return `Created universe "${u.name}" (id ${u.id}). It starts empty: create the templates and folders it needs (create_template, create_folder), then entries.`
})

tool(
  'create_template',
  'Adds a template (a kind of entry, e.g. Faction, Spell, Ship) with its fields. layout "document" is for long-form lore; is_location makes its entries places with maps.',
  {
    universe: Uni,
    name: z.string(),
    description: z.string().optional(),
    icon: z.string().optional().describe('A Lucide icon name, e.g. "shield", "flame", "ship"'),
    color: z.string().optional().describe('Hex colour like #22c55e'),
    layout: z.enum(['standard', 'document']).optional(),
    is_location: z.boolean().optional(),
    fields: z.array(FieldSpec).optional(),
  },
  async ({ universe: ref, name, description, icon, color, layout, is_location, fields }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    if (ctx.traits.some((t) => norm1(t.name) === norm1(name))) throw new UserError(`A template "${name}" already exists; use add_fields to extend it.`)
    const t = await store.createTrait(u.id, name)
    await store.updateTrait(t.id, { ...(description ? { description } : {}), ...(icon ? { icon } : {}), ...(color ? { color } : {}), ...(layout ? { layout } : {}), ...(is_location !== undefined ? { isPlace: is_location } : {}) })
    if (fields?.length) await addFields(await context(u), t, fields)
    return `Created template "${name}" with ${fields?.length ?? 0} field(s).`
  },
)

tool(
  'add_fields',
  'Adds fields to an existing template.',
  { universe: Uni, template: z.string(), fields: z.array(FieldSpec) },
  async ({ universe: ref, template, fields }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const t = ctx.template(template)
    const dupes = fields.filter((f) => t.fields.some((x) => norm1(x.name) === norm1(f.name)))
    if (dupes.length) throw new UserError(`${t.name} already has: ${dupes.map((f) => f.name).join(', ')}`)
    await addFields(ctx, t, fields)
    return `Added ${fields.length} field(s) to ${t.name}.`
  },
)

tool(
  'create_folder',
  'Creates a folder (optionally inside another), optionally with a default template for new entries in it.',
  { universe: Uni, name: z.string(), parent: z.string().optional().describe('Parent folder name or path'), default_template: z.string().optional() },
  async ({ universe: ref, name, parent, default_template }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const c = await store.createCategory(u.id, parent ? ctx.folder(parent).id : null, { name })
    if (default_template) await store.updateCategory(c.id, { defaultTemplateId: ctx.template(default_template).id })
    return `Created folder ${parent ? `${parent}/` : ''}${name}.`
  },
)

const EntrySpec = {
  name: z.string(),
  template: z.string().optional().describe('Template name; omit for the folder default or none'),
  folders: z.array(z.string()).optional().describe('Folder names or paths'),
  summary: z.string().optional().describe('One line'),
  tags: z.array(z.string()).optional(),
  fields: z.record(z.string(), FieldValue).optional().describe('{ "Field name": value }'),
  description: z.string().optional().describe('Markdown. @[Entry Name] links another entry; ![caption](C:\\path\\pic.png) adds a picture from a file'),
  image_path: z.string().optional().describe('A picture file to use as the main image'),
}
type EntryIn = z.infer<z.ZodObject<typeof EntrySpec>>

/** Creates entries in two passes, so they can reference each other (fields and @mentions). */
async function createEntries(u: Universe, list: EntryIn[]) {
  await beforeChange(u)
  let ctx = await context(u)
  const notes: string[] = []
  const made: { spec: EntryIn; id: string }[] = []
  for (const spec of list) {
    if (ctx.tryEntry(spec.name) || made.some((m) => norm1(m.spec.name) === norm1(spec.name)))
      throw new UserError(`An entry "${spec.name}" already exists (or is listed twice). Use update_entry to change it.`)
  }
  for (const spec of list) {
    const folders = (spec.folders ?? []).map((f) => ctx.folder(f).id)
    const templateId = spec.template ? ctx.template(spec.template).id : undefined
    const e = await store.createEntry(u.id, folders, spec.name, templateId ?? (folders.length ? undefined : null))
    made.push({ spec, id: e.id })
  }
  ctx = await context(u) // now includes the new entries, for references
  for (const { spec, id } of made) {
    const e = (await store.getEntry(id))!
    const t = e.templateId ? ctx.traitById.get(e.templateId) : undefined
    if (spec.fields && Object.keys(spec.fields).length && !t) throw new UserError(`"${spec.name}" has fields but no template.`)
    await store.updateEntry(id, {
      ...(spec.summary !== undefined ? { summary: spec.summary } : {}),
      ...(spec.tags ? { tags: spec.tags } : {}),
      ...(spec.fields && t ? { fields: await fieldValues(ctx, t, spec.fields, notes) } : {}),
      ...(spec.description ? { body: (await description(ctx, spec.description, notes)) as never } : {}),
      ...(spec.image_path ? { image: imageFile(spec.image_path) } : {}),
    })
  }
  return { made, notes }
}

tool(
  'create_entry',
  'Creates one entry. To create several that reference each other, use create_entries.',
  { universe: Uni, ...EntrySpec },
  async ({ universe: ref, ...spec }) => {
    const { notes } = await createEntries(await universe(ref), [spec])
    return [`Created "${spec.name}".`, ...notes].join('\n')
  },
)

tool(
  'create_entries',
  'Creates many entries at once (e.g. everything found in a document). Entries in the same call can reference each other in fields and @[mentions].',
  { universe: Uni, entries: z.array(z.object(EntrySpec)) },
  async ({ universe: ref, entries }) => {
    const { made, notes } = await createEntries(await universe(ref), entries)
    return [`Created ${made.length} entries: ${made.map((m) => m.spec.name).join(', ')}.`, ...notes].join('\n')
  },
)

tool(
  'update_entry',
  'Changes an entry. Only what you pass changes. fields are merged (null clears one). description replaces the text; append_description adds to the end.',
  {
    universe: Uni,
    entry: z.string().describe('Entry name or id'),
    rename: z.string().optional(),
    template: z.string().optional(),
    folders: z.array(z.string()).optional().describe('Replaces the folders'),
    summary: z.string().optional(),
    tags: z.array(z.string()).optional().describe('Replaces the tags'),
    fields: z.record(z.string(), FieldValue).optional(),
    description: z.string().optional(),
    append_description: z.string().optional(),
    image_path: z.string().optional(),
  },
  async ({ universe: ref, entry, rename, template, folders, summary, tags, fields, description: md, append_description, image_path }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const e = (await store.getEntry(ctx.entry(entry).id))!
    const notes: string[] = []
    const templateId = template ? ctx.template(template).id : e.templateId
    const t = templateId ? ctx.traitById.get(templateId) : undefined
    if (fields && !t) throw new UserError(`"${e.name}" has no template, so it has no fields. Set one with template.`)
    let body: unknown
    if (md !== undefined) body = await description(ctx, md, notes)
    else if (append_description) {
      const add = await description(ctx, append_description, notes)
      const cur = (e.body as { content?: unknown[] } | null)?.content ?? []
      body = { type: 'doc', content: [...cur, ...add.content] }
    }
    await store.updateEntry(e.id, {
      ...(rename ? { name: rename } : {}),
      ...(template ? { templateId } : {}),
      ...(folders ? { categoryIds: folders.map((f) => ctx.folder(f).id) } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(tags ? { tags } : {}),
      ...(fields && t ? { fields: await fieldValues(ctx, t, fields, notes) } : {}),
      ...(body ? { body: body as never } : {}),
      ...(image_path ? { image: imageFile(image_path) } : {}),
    })
    return [`Updated "${rename ?? e.name}".`, ...notes].join('\n')
  },
)

tool(
  'delete_entry',
  'Deletes an entry (its links and map pins go too). The History snapshot taken before your first change can bring it back.',
  { universe: Uni, entry: z.string() },
  async ({ universe: ref, entry }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const e = (await context(u)).entry(entry)
    await store.deleteEntry(e.id)
    return `Deleted "${e.name}".`
  },
)

tool(
  'connect_entries',
  'Adds a labelled connection between two entries (e.g. "rules", "member of", "wields"). Shown on both entries and on the Web.',
  { universe: Uni, from: z.string(), to: z.string(), label: z.string().describe('Reads from → to, e.g. "rules"') },
  async ({ universe: ref, from, to, label }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const a = ctx.entry(from)
    const b = ctx.entry(to)
    await store.createLink(u.id, a.id, b.id, label)
    return `Connected ${a.name} → ${label} → ${b.name}.`
  },
)

tool(
  'add_era',
  'Adds an era (a period) to the timeline. Dates use the universe calendar; month can be a number (1-based) or a month name.',
  { universe: Uni, name: z.string(), start: DateIn, end: DateIn, parent: z.string().optional().describe('Name of an era this one is inside'), color: z.string().optional() },
  async ({ universe: ref, name, start, end, parent, color }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const eras = await store.listEras(u.id)
    const parentId = parent ? (eras.find((e) => norm1(e.name) === norm1(parent))?.id ?? null) : null
    if (parent && !parentId) throw new UserError(`No era "${parent}". Eras: ${eras.map((e) => e.name).join(', ') || 'none'}`)
    await store.createEra(u.id, { name, parentId, color: color ?? '', start: ticks(ctx.cal, start), end: ticks(ctx.cal, end) })
    return `Added era "${name}" (${showDate(ctx.cal, ticks(ctx.cal, start))} – ${showDate(ctx.cal, ticks(ctx.cal, end))}).`
  },
)

tool(
  'add_event',
  'Adds an event to the timeline, either about an entry or as a note with a title and text.',
  { universe: Uni, at: DateIn, end: DateIn.optional(), entry: z.string().optional(), title: z.string().optional(), text: z.string().optional(), color: z.string().optional() },
  async ({ universe: ref, at, end, entry, title, text, color }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const e = entry ? ctx.entry(entry) : null
    if (!e && !title) throw new UserError('Give an entry or a title.')
    await store.createEvent(u.id, { entryId: e?.id ?? null, title: e?.name ?? title!, text: text ?? '', image: null, color: color ?? '', start: ticks(ctx.cal, at), end: end ? ticks(ctx.cal, end) : null })
    return `Added "${e?.name ?? title}" at ${showDate(ctx.cal, ticks(ctx.cal, at))}.`
  },
)

tool('take_snapshot', 'Saves a History snapshot of a universe now (the user can roll back to it from the History page).', { universe: Uni, label: z.string().optional() }, async ({ universe: ref, label }) => {
  const u = await universe(ref)
  await store.createSnapshot(u.id, 'manual', label ?? 'Snapshot by AI assistant')
  return `Snapshot saved for ${u.name}.`
})

await server.connect(new StdioServerTransport())
