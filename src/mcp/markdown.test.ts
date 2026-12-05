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
})
