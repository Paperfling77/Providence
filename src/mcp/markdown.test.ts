import { describe, expect, it } from 'vitest'
import { docToMarkdown, markdownToDoc } from './markdown'

const entries: Record<string, string> = { 'id-ana': 'Ana', 'id-varn': 'Varn' }
const resolve = (name: string) => {
  const id = Object.keys(entries).find((k) => entries[k].toLowerCase() === name.toLowerCase())
  return id ? { id, name: entries[id] } : null
}
const nameOf = (id: string) => entries[id] ?? null

describe('markdown ↔ description', () => {
  it('turns mentions into real entry links', () => {
    const missing = new Set<string>()
    const doc = markdownToDoc('@[Ana] was born in @[varn] and met @[Nobody].', resolve, missing)
    const p = doc.content[0].content!
    expect(p[0]).toMatchObject({ type: 'mention', attrs: { id: 'id-ana', label: 'Ana' } })
    expect(p.find((n) => n.type === 'mention' && n.attrs?.id === 'id-varn')).toBeTruthy()
    expect([...missing]).toEqual(['Nobody'])
  })

  it('round-trips headings, lists, quotes, emphasis and links', () => {
    const md = [
      '## Origins',
      'The **old** city of *Varn* was founded by @[Ana]. See [the wiki](https://example.com) and [her home](@Varn).',
      '- First point',
      '- Second point',
      '1. One',
      '2. Two',
      '> A quoted line',
      '---',
      '![A map](asset:1234)',
    ].join('\n\n')
    const back = docToMarkdown(markdownToDoc(md, resolve), nameOf)
    expect(back).toContain('## Origins')
    expect(back).toContain('The **old** city of *Varn* was founded by @[Ana].')
    expect(back).toContain('[the wiki](https://example.com)')
    expect(back).toContain('[her home](@Varn)')
    expect(back).toContain('- First point\n- Second point')
    expect(back).toContain('1. One\n2. Two')
    expect(back).toContain('> A quoted line')
    expect(back).toContain('---')
    expect(back).toContain('![A map](asset:1234)')
  })

  it('joins wrapped lines into one paragraph and separates paragraphs on blank lines', () => {
    const doc = markdownToDoc('line one\nline two\n\nnext paragraph', resolve)
    expect(doc.content).toHaveLength(2)
    expect(doc.content[0].content![0].text).toBe('line one line two')
  })

  it('shows renamed entries by their current name', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'id-ana', label: 'Old name' } }] }] }
    expect(docToMarkdown(doc, nameOf)).toBe('@[Ana]')
  })

  it('round-trips tables, charts, templates, strikethrough and highlight', () => {
    const tpl = (name: string) => (name.toLowerCase() === 'infobox' ? 'tpl-1' : null)
    const unknown = new Set<string>()
    const md = [
      '{{Infobox|Name=Ana|Leader=@[Varn]}}',
      '| Stat | Value |',
      '| --- | --- |',
      '| Strength | **12** |',
      '| Speed | 7 |',
      '```chart',
      '{"kind":"pie","title":"Factions","rows":[{"label":"A","value":2},{"label":"B","value":3}]}',
      '```',
      'Some ~~old~~ and ==important== text.',
      '{{Nope|x=1}}',
    ].join('\n')
    const doc = markdownToDoc(md, resolve, new Set(), tpl, unknown)
    expect(doc.content[0]).toMatchObject({ type: 'templateUse', attrs: { templateId: 'tpl-1', values: { Name: 'Ana', Leader: '@[Varn]' } } })
    expect(doc.content[1].type).toBe('table')
    expect(doc.content[1].content).toHaveLength(3)
    expect(doc.content[2]).toMatchObject({ type: 'chart', attrs: { kind: 'pie', title: 'Factions' } })
    expect([...unknown]).toEqual(['Nope'])
    const back = docToMarkdown(doc, nameOf, (id) => (id === 'tpl-1' ? 'Infobox' : null))
    expect(back).toContain('{{Infobox|Name=Ana|Leader=@[Varn]}}')
    expect(back).toContain('| Stat | Value |\n| --- | --- |\n| Strength | **12** |')
    expect(back).toContain('```chart')
    expect(back).toContain('~~old~~')
    expect(back).toContain('==important==')
  })

  it('round-trips picture captions, alignment and width', () => {
    const doc = markdownToDoc('![Gate](asset:1 "The north gate"){align=right width=320}\n\n![](asset:2)', resolve)
    expect(doc.content[0]).toMatchObject({ type: 'image', attrs: { src: 'asset:1', alt: 'Gate', caption: 'The north gate', align: 'right', width: 320 } })
    expect(doc.content[1]).toMatchObject({ type: 'image', attrs: { src: 'asset:2', caption: '', align: 'center', width: null } })
    const back = docToMarkdown(doc, nameOf)
    expect(back).toContain('![Gate](asset:1 "The north gate"){align=right width=320}')
    expect(back).toContain('![](asset:2)')
  })

  it('describes galleries and sounds for the assistant', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'gallery', attrs: { items: [{ src: 'asset:1', caption: 'The gate' }, { src: 'asset:2', caption: '' }] } },
        { type: 'audio', attrs: { src: 'asset:3', name: 'Main theme' } },
      ],
    }
    const md = docToMarkdown(doc, nameOf)
    expect(md).toContain('[gallery: 2 pictures (The gate)]')
    expect(md).toContain('[sound: Main theme]')
  })
})
