// @vitest-environment jsdom
/** The AI tools, run against a throwaway database (the same code the app runs for the assistant). */
import initSqlJs from 'sql.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { SqlStore, type Sql } from '../data/sqlStore'
import { runTool, setToolStore } from './tools'

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await runTool(name, args)
  if (r.isError) throw new Error(r.text)
  return r.text
}

beforeAll(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  const runner: Sql = {
    select: async (q, p = []) => {
      const st = db.prepare(q)
      st.bind(p as never)
      const out: never[] = []
      while (st.step()) out.push(st.getAsObject() as never)
      st.free()
      return out
    },
    execute: async (q, p = []) => void db.run(q, p as never),
  }
  const store = new SqlStore(runner, () => {})
  await store.migrate()
  setToolStore(store)
})

describe('AI tools', () => {
  it('builds entry types, a page template, and places it with {{Name|Field=value}}', async () => {
    await call('create_universe', { name: 'Test' })
    await call('create_entry_type', { universe: 'Test', name: 'Character', fields: [{ name: 'Role', kind: 'text' }] })
    const created = await call('create_template', {
      universe: 'Test',
      name: 'Character Infobox',
      style: 'infobox',
      design: '### {{Name}}\n\n| Field | Value |\n| --- | --- |\n| Role | {{Role}} |\n| Ally | {{Ally}} |',
    })
    expect(created).toContain('fields: Name, Role, Ally')
    await call('create_entries', {
      universe: 'Test',
      entries: [
        { name: 'Ana', entry_type: 'Character', fields: { Role: 'Knight' }, description: '{{Character Infobox|Name=Ana|Role=Knight|Ally=@[Thorne]}}\n\nA wandering ==knight== with a ~~past~~.' },
        { name: 'Thorne', entry_type: 'Character' },
      ],
    })
    const ana = await call('get_entry', { universe: 'Test', entry: 'Ana' })
    expect(ana).toContain('entry type: Character')
    expect(ana).toContain('{{Character Infobox|Name=Ana|Role=Knight|Ally=@[Thorne]}}')
    expect(ana).toContain('==knight==')
    expect(ana).toContain('~~past~~')
    const list = await call('list_templates', { universe: 'Test' })
    expect(list).toContain('Character Infobox (infobox)')
    expect(list).toContain('used in 1 entry')
    const overview = await call('get_universe', { universe: 'Test' })
    expect(overview).toContain('## Entry types')
    expect(overview).toContain('Character Infobox (infobox) fields: Name, Role, Ally')
  })

  it('warns about unknown templates instead of guessing', async () => {
    const r = await call('update_entry', { universe: 'Test', entry: 'Thorne', description: '{{Missing Box|x=1}}' })
    expect(r).toContain('No template called "Missing Box"')
  })
})
