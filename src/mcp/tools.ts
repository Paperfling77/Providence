/**
 * The Providence tools an AI assistant can use (review, revise, generate universes). They run
 * inside the Providence app, on the app's own data store, so the app is the only thing that ever
 * writes the database; the MCP server (mcp/server.ts) just forwards requests to the running app.
 *
 * Safety: the first change to a universe in each app session takes a History snapshot
 * ("Before AI changes"), so everything can be rolled back from the History page.
 */
import { z } from 'zod'
import { formatDate, naturalPrecision, normalize, toTicks, type Calendar } from '../calendar'
import type { DataStore } from '../data/store'
import type { Category, Entry, EntrySummary, FieldDef, FieldKind, Ingredient, Trait, Universe } from '../data/types'
import { docToMarkdown, markdownToDoc, templateFields } from './markdown'

let store: DataStore
/** The data store the tools work on (the app's own). */
export function setToolStore(s: DataStore) {
  store = s
}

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
      throw new UserError(`No entry type "${ref}". Entry types: ${traits.map((t) => t.name).join(', ')}`)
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
    return id ? (traitById.get(id)?.name ?? '?') : 'no entry type'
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
    if (!f) throw new UserError(`The ${template.name} entry type has no field "${name}". Fields: ${template.fields.map((x) => `${x.name} (${x.kind})`).join(', ')}`)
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

/** A picture as a data URL (the MCP server turns local file paths into these before sending). */
function imageFile(data: string) {
  if (!/^data:image\/(png|jpe?g|gif|webp);base64,/.test(data)) throw new UserError('Pictures must be PNG, JPG, GIF or WebP files.')
  if (data.length > 11_500_000) throw new UserError('Picture too large (over 8 MB).')
  return data
}

/** Markdown → stored description. Local picture files referenced with ![](C:\…) are stored in the universe. */
async function description(ctx: Ctx, md: string, notes: string[]) {
  const missing = new Set<string>()
  const unknownTpl = new Set<string>()
  const tpls = await store.listPageTemplates(ctx.u.id)
  const doc = markdownToDoc(
    md,
    (name) => {
      const e = ctx.tryEntry(name)
      return e ? { id: e.id, name: e.name } : null
    },
    missing,
    (name) => tpls.find((t) => t.id === name || norm1(t.name) === norm1(name))?.id ?? null,
    unknownTpl,
  )
  if (unknownTpl.size) notes.push(`No template called ${[...unknownTpl].map((n) => `"${n}"`).join(', ')}: left as text. Templates: ${tpls.map((t) => t.name).join(', ') || 'none yet (create_template)'}.`)
  for (const n of doc.content) {
    if (n.type !== 'image') continue
    const src = String(n.attrs?.src ?? '')
    // Pictures sent as data are stored separately (only a reference stays in the text).
    if (!src.startsWith('data:')) continue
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
  lines.push(`id: ${e.id} · entry type: ${t?.name ?? 'none'} · folders: ${folders.join(', ') || 'unfiled'}${e.tags.length ? ` · tags: ${e.tags.join(', ')}` : ''}`)
  if (e.summary) lines.push(`summary: ${e.summary}`)
  const f = readFields(ctx, e)
  if (Object.keys(f).length) lines.push('fields:', ...Object.entries(f).map(([k, v]) => `  ${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`))
  if (e.image) lines.push('has a main image')
  if (e.gallery?.length) lines.push(`gallery: ${e.gallery.length} image(s)`)
  if (e.audio?.length) lines.push(`audio: ${e.audio.map((a) => a.name).join(', ')}`)
  const tpls = await store.listPageTemplates(ctx.u.id)
  const body = docToMarkdown(e.body, (id) => ctx.byId.get(id)?.name ?? null, (id) => tpls.find((t) => t.id === id)?.name ?? null)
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

// ---------------- tool registry ----------------

/** What the assistant is told about Providence when it connects. */
export const INSTRUCTIONS =
  'Providence is a world-building app. Universes hold entries (characters, locations, items, lore documents…) that each have an entry type (with typed fields), sit in folders, and link to each other. ' +
  'Start with list_universes and get_universe. Descriptions are Markdown: @[Entry Name] links another entry; | pipe | tables |, ~~strike~~, ==highlight== and ```chart {json}``` blocks work too. ' +
  'Templates are separate: reusable page pieces (infoboxes, notices) placed in a description with {{Template Name|Field=value|…}} on its own line; each page fills in its own values (see list_templates). ' +
  'To build a universe from a document: create the entry types and folders it needs, then create_entries in one batch (so entries can reference each other), then eras/events for its history. ' +
  'Your first change to a universe takes a History snapshot, so the user can roll back from the History page.'

export interface ToolDef {
  name: string
  description: string
  shape: z.ZodRawShape
  run: (args: never) => Promise<string>
}
/** Every tool, in the order they're listed. The app runs them; the MCP server only forwards. */
export const TOOLS: ToolDef[] = []
function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>) => Promise<string>) {
  TOOLS.push({ name, description, shape, run: run as never })
}

/** Runs one tool call (inside the app). User-facing problems come back as text with isError. */
export async function runTool(name: string, args: unknown): Promise<{ text: string; isError?: boolean }> {
  const t = TOOLS.find((x) => x.name === name)
  if (!t) return { text: `This version of Providence doesn't have the tool "${name}". Update Providence.`, isError: true }
  try {
    const parsed = z.object(t.shape).parse(args ?? {})
    return { text: await t.run(parsed as never) }
  } catch (e) {
    if (e instanceof UserError) return { text: e.message, isError: true }
    if (e instanceof z.ZodError) return { text: `Invalid arguments: ${e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, isError: true }
    return { text: `Error: ${(e as Error).message}`, isError: true }
  }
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
  'Overview of a universe: description, entry types with their fields, page templates, folders, entry counts, calendar, eras. Read this before reviewing or adding to a universe.',
  { universe: Uni },
  async ({ universe: ref }) => {
    const u = await universe(ref)
    const ctx = await context(u)
    const eras = await store.listEras(u.id)
    const events = await store.listEvents(u.id)
    const count = (tid: string | null) => ctx.entries.filter((e) => e.templateId === tid).length
    const lines = [`# ${u.name}`, u.description || '(no description)', '', '## Entry types']
    for (const t of ctx.traits) {
      lines.push(`- ${t.name} (${count(t.id)} entries)${t.layout === 'document' ? ' [document layout]' : ''}${t.isPlace ? ' [location]' : ''}${t.description ? ` — ${t.description}` : ''}`)
      for (const f of t.fields) {
        const targets = (f.refTemplateIds?.length ? f.refTemplateIds : f.refTemplateId ? [f.refTemplateId] : []).map((id) => ctx.traitById.get(id)?.name).filter(Boolean)
        lines.push(
          `    · ${f.name}: ${f.kind}${f.multiple ? ' list' : ''}${f.range ? ' range' : ''}${f.unit ? ` (${f.unit})` : ''}${f.choices?.length ? ` [${f.choices.join(' | ')}]` : ''}${targets.length ? ` → ${targets.join(', ')}` : ''}`,
        )
      }
    }
    if (count(null)) lines.push(`- (no entry type): ${count(null)} entries`)
    const tpls = await store.listPageTemplates(u.id)
    if (tpls.length) lines.push('', '## Templates (place with {{Name|Field=value}})', ...tpls.map((t) => `- ${t.name} (${t.style}) fields: ${templateFields(t.body).join(', ') || 'none'}${t.description ? ` — ${t.description}` : ''}`))
    lines.push('', '## Folders')
    for (const c of ctx.categories) {
      const n = ctx.entries.filter((e) => e.categoryIds.includes(c.id)).length
      const def = c.defaultTemplateId ? ctx.traitById.get(c.defaultTemplateId)?.name : null
      lines.push(`- ${ctx.pathOf(c)} (${n})${def ? ` default entry type: ${def}` : ''}`)
    }
    lines.push('', '## Calendar', `${ctx.cal.months.length} months: ${ctx.cal.months.map((m) => `${m.name} (${m.days})`).join(', ')}; year label "${ctx.cal.yearLabel}"`)
    if (eras.length) lines.push('', '## Eras', ...eras.map((e) => `- ${e.name}: ${showDate(ctx.cal, e.start)} – ${showDate(ctx.cal, e.end)}`))
    lines.push('', `${events.length} timeline events. ${ctx.entries.length} entries in total.`)
    return lines.join('\n')
  },
)

tool(
  'list_entries',
  'Lists entries in a universe (name, entry type, folders, summary), optionally filtered by entry type, folder or a search text.',
  {
    universe: Uni,
    entry_type: z.string().optional(),
    folder: z.string().optional().describe('Folder name or path like "Items/Weapons"'),
    search: z.string().optional().describe('Searches names, summaries and descriptions'),
    limit: z.number().int().optional().describe('Default 200'),
  },
  async ({ universe: ref, entry_type: template, folder, search, limit }) => {
    const u = await universe(ref)
    const ctx = await context(u)
    let list = search ? await store.search(u.id, search, 500) : ctx.entries
    if (template) list = list.filter((e) => e.templateId === ctx.template(template).id)
    if (folder) list = list.filter((e) => e.categoryIds.includes(ctx.folder(folder).id))
    const shown = list.slice(0, limit ?? 200)
    if (!shown.length) return 'No entries match.'
    const lines = shown.map(
      (e) =>
        `- ${e.name} [${e.templateId ? ctx.traitById.get(e.templateId)?.name : 'no entry type'}]${e.categoryIds.length ? ` in ${e.categoryIds.map((c) => ctx.catById.get(c)).filter(Boolean).map((c) => ctx.pathOf(c!)).join(', ')}` : ''}${e.summary ? ` — ${e.summary}` : ''}`,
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
  'Every entry of a universe (or of one entry type) in full, as one Markdown document, for reviewing a whole universe. Paged: use offset to continue.',
  { universe: Uni, entry_type: z.string().optional(), offset: z.number().int().optional(), limit: z.number().int().optional().describe('Entries per page, default 40') },
  async ({ universe: ref, entry_type: template, offset = 0, limit = 40 }) => {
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
  targets: z.array(z.string()).optional().describe('entry / ingredients: only entries of these entry types'),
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

tool('create_universe', 'Creates a new, empty universe (no entry types or folders yet).', { name: z.string(), description: z.string().optional() }, async ({ name, description }) => {
  const u = await store.createUniverse({ name, description: description ?? '', icon: 'globe' })
  snapshotted.add(u.id) // nothing to protect yet
  return `Created universe "${u.name}" (id ${u.id}). It starts empty: create the entry types and folders it needs (create_entry_type, create_folder), then entries.`
})

tool(
  'create_entry_type',
  'Adds an entry type (a kind of entry, e.g. Faction, Spell, Ship) with its fields. layout "document" is for long-form lore; is_location makes its entries places with maps.',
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
    if (ctx.traits.some((t) => norm1(t.name) === norm1(name))) throw new UserError(`An entry type "${name}" already exists; use add_fields to extend it.`)
    const t = await store.createTrait(u.id, name)
    await store.updateTrait(t.id, { ...(description ? { description } : {}), ...(icon ? { icon } : {}), ...(color ? { color } : {}), ...(layout ? { layout } : {}), ...(is_location !== undefined ? { isPlace: is_location } : {}) })
    if (fields?.length) await addFields(await context(u), t, fields)
    return `Created entry type "${name}" with ${fields?.length ?? 0} field(s).`
  },
)

tool(
  'add_fields',
  'Adds fields to an existing entry type.',
  { universe: Uni, entry_type: z.string(), fields: z.array(FieldSpec) },
  async ({ universe: ref, entry_type: template, fields }) => {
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
  'Creates a folder (optionally inside another), optionally with a default entry type for new entries in it.',
  { universe: Uni, name: z.string(), parent: z.string().optional().describe('Parent folder name or path'), default_entry_type: z.string().optional() },
  async ({ universe: ref, name, parent, default_entry_type: default_template }) => {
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
  entry_type: z.string().optional().describe('Entry type name; omit for the folder default or none'),
  folders: z.array(z.string()).optional().describe('Folder names or paths'),
  summary: z.string().optional().describe('One line'),
  tags: z.array(z.string()).optional(),
  fields: z.record(z.string(), FieldValue).optional().describe('{ "Field name": value }'),
  description: z.string().optional().describe('Markdown. @[Entry Name] links another entry; ![alt](C:\\path\\pic.png "caption"){align=right width=300} adds a picture from a file (caption and {…} optional)'),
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
    const templateId = spec.entry_type ? ctx.template(spec.entry_type).id : undefined
    const e = await store.createEntry(u.id, folders, spec.name, templateId ?? (folders.length ? undefined : null))
    made.push({ spec, id: e.id })
  }
  ctx = await context(u) // now includes the new entries, for references
  for (const { spec, id } of made) {
    const e = (await store.getEntry(id))!
    const t = e.templateId ? ctx.traitById.get(e.templateId) : undefined
    if (spec.fields && Object.keys(spec.fields).length && !t) throw new UserError(`"${spec.name}" has fields but no entry type.`)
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
    entry_type: z.string().optional(),
    folders: z.array(z.string()).optional().describe('Replaces the folders'),
    summary: z.string().optional(),
    tags: z.array(z.string()).optional().describe('Replaces the tags'),
    fields: z.record(z.string(), FieldValue).optional(),
    description: z.string().optional(),
    append_description: z.string().optional(),
    image_path: z.string().optional(),
  },
  async ({ universe: ref, entry, rename, entry_type: template, folders, summary, tags, fields, description: md, append_description, image_path }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const e = (await store.getEntry(ctx.entry(entry).id))!
    const notes: string[] = []
    const templateId = template ? ctx.template(template).id : e.templateId
    const t = templateId ? ctx.traitById.get(templateId) : undefined
    if (fields && !t) throw new UserError(`"${e.name}" has no entry type, so it has no fields. Set one with entry_type.`)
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

// ---- page templates ----

const TemplateStyle = z.enum(['infobox', 'notice', 'block']).describe('infobox = a card beside the text; notice = a coloured banner; block = plain content')

tool(
  'list_templates',
  "Lists the universe's page templates (reusable infoboxes, notices, blocks) with their {{Field}} names and design (Markdown). Place one in a description with {{Name|Field=value|…}} on its own line.",
  { universe: Uni },
  async ({ universe: ref }) => {
    const u = await universe(ref)
    const ctx = await context(u)
    const tpls = await store.listPageTemplates(u.id)
    if (!tpls.length) return 'No templates yet. Create one with create_template.'
    const parts = []
    for (const t of tpls) {
      const uses = await store.countTemplateUses(t.id)
      parts.push(
        [
          `## ${t.name} (${t.style}${t.color ? `, ${t.color}` : ''}) — used in ${uses} ${uses === 1 ? 'entry' : 'entries'}`,
          t.description,
          `fields: ${templateFields(t.body).join(', ') || 'none'}`,
          `use: {{${t.name}${templateFields(t.body).map((f) => `|${f}=…`).join('')}}}`,
          'design:',
          docToMarkdown(t.body, (id) => ctx.byId.get(id)?.name ?? null) || '(empty)',
        ]
          .filter(Boolean)
          .join('\n'),
      )
    }
    return parts.join('\n\n---\n\n')
  },
)

tool(
  'create_template',
  'Creates a page template (like a Fandom template): a reusable infobox, notice or block. Write the design in Markdown with {{Field name}} wherever each page fills in its own value (an infobox is usually a heading plus a | Field | {{Field}} | table). Then place it in entries with {{Name|Field=value}}.',
  { universe: Uni, name: z.string(), style: TemplateStyle, design: z.string().describe('Markdown with {{Field}} placeholders'), description: z.string().optional(), color: z.string().optional().describe('Hex colour like #22c55e') },
  async ({ universe: ref, name, style, design, description: about, color }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    if ((await store.listPageTemplates(u.id)).some((t) => norm1(t.name) === norm1(name))) throw new UserError(`A template "${name}" already exists; use update_template.`)
    const notes: string[] = []
    const body = await description(ctx, design, notes)
    const t = await store.createPageTemplate(u.id, name, style, body as never)
    if (about || color) await store.updatePageTemplate(t.id, { ...(about ? { description: about } : {}), ...(color ? { color } : {}) })
    return [`Created template "${name}" with fields: ${templateFields(body).join(', ') || 'none'}. Place it with {{${name}|…}}.`, ...notes].join('\n')
  },
)

tool(
  'update_template',
  'Changes a page template. A new design updates every entry using it (each keeps its own values).',
  { universe: Uni, template: z.string().describe('Template name or id'), rename: z.string().optional(), style: TemplateStyle.optional(), design: z.string().optional(), description: z.string().optional(), color: z.string().optional() },
  async ({ universe: ref, template, rename, style, design, description: about, color }) => {
    const u = await universe(ref)
    await beforeChange(u)
    const ctx = await context(u)
    const t = (await store.listPageTemplates(u.id)).find((x) => x.id === template || norm1(x.name) === norm1(template))
    if (!t) throw new UserError(`No template "${template}".`)
    const notes: string[] = []
    await store.updatePageTemplate(t.id, {
      ...(rename ? { name: rename } : {}),
      ...(style ? { style } : {}),
      ...(about !== undefined ? { description: about } : {}),
      ...(color ? { color } : {}),
      ...(design !== undefined ? { body: (await description(ctx, design, notes)) as never } : {}),
    })
    return [`Updated template "${rename ?? t.name}".`, ...notes].join('\n')
  },
)

tool('take_snapshot', 'Saves a History snapshot of a universe now (the user can roll back to it from the History page).', { universe: Uni, label: z.string().optional() }, async ({ universe: ref, label }) => {
  const u = await universe(ref)
  await store.createSnapshot(u.id, 'manual', label ?? 'Snapshot by AI assistant')
  return `Snapshot saved for ${u.name}.`
})

