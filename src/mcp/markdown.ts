/**
 * Converts entry descriptions (TipTap JSON) to and from a small, predictable Markdown, so an AI
 * assistant (via the MCP server) can read and write them as text.
 *
 * Supported: # / ## / ### headings, paragraphs, - and 1. lists, > quotes, --- rules,
 * **bold**, *italic*, [text](https://…) web links, ![caption](url) images,
 * @[Entry Name] mentions (become real links to the entry), and [text](@Entry Name) links that show
 * your own wording but point at an entry.
 */

type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }
export type Doc = { type: 'doc'; content: Node[] }

/** Looks up an entry by name: its id and current name, or null if there's no such entry. */
export type Resolve = (name: string) => { id: string; name: string } | null

// ---------------- Markdown → description ----------------

export function markdownToDoc(md: string, resolve: Resolve, unresolved: Set<string> = new Set()): Doc {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: Node[] = []
  let para: string[] = []
  const flushPara = () => {
    if (para.length) out.push({ type: 'paragraph', content: inline(para.join(' '), resolve, unresolved) })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    if (!t) {
      flushPara()
      continue
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(t)
    if (h) {
      flushPara()
      out.push({ type: 'heading', attrs: { level: h[1].length }, content: inline(h[2], resolve, unresolved) })
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) {
      flushPara()
      out.push({ type: 'horizontalRule' })
      continue
    }
    const img = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t)
    if (img) {
      flushPara()
      out.push({ type: 'image', attrs: { src: img[2], alt: img[1] || null } })
      continue
    }
    if (/^>\s?/.test(t)) {
      flushPara()
      const quote: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      i--
      out.push({ type: 'blockquote', content: markdownToDoc(quote.join('\n'), resolve, unresolved).content })
      continue
    }
    const bullet = /^[-*]\s+/.test(t)
    const ordered = /^\d+[.)]\s+/.test(t)
    if (bullet || ordered) {
      flushPara()
      const items: Node[] = []
      const re = bullet ? /^\s*[-*]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/
      for (;;) {
        if (i < lines.length && re.test(lines[i])) {
          items.push({ type: 'listItem', content: [{ type: 'paragraph', content: inline(re.exec(lines[i])![1], resolve, unresolved) }] })
          i++
          continue
        }
        // Blank lines between items still make one list.
        let j = i
        while (j < lines.length && !lines[j].trim()) j++
        if (j > i && j < lines.length && re.test(lines[j])) {
          i = j
          continue
        }
        break
      }
      i--
      out.push({ type: bullet ? 'bulletList' : 'orderedList', content: items })
      continue
    }
    para.push(t)
  }
  flushPara()
  return { type: 'doc', content: out.length ? out : [{ type: 'paragraph' }] }
}

type Mark = { type: string; attrs?: Record<string, unknown> }

/** Inline text: bold, italic, links, mentions. */
function inline(text: string, resolve: Resolve, unresolved: Set<string>, marks: Mark[] = []): Node[] {
  const out: Node[] = []
  const push = (t: string, m: Mark[]) => {
    if (!t) return
    const last = out[out.length - 1]
    if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(m)) last.text += t
    else out.push(m.length ? { type: 'text', text: t, marks: m } : { type: 'text', text: t })
  }
  // Order matters: mentions and links before emphasis.
  const re = /@\[([^\]]+)\]|\[([^\]]+)\]\((@?)([^)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/g
  let at = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(text.slice(at, m.index), marks)
    at = m.index + m[0].length
    if (m[1] !== undefined) {
      const hit = resolve(m[1].trim())
      if (hit) out.push({ type: 'mention', attrs: { id: hit.id, label: hit.name } })
      else (unresolved.add(m[1].trim()), push(m[1], marks))
    } else if (m[2] !== undefined) {
      if (m[3] === '@') {
        const hit = resolve(m[4].trim())
        if (hit) out.push(...inline(m[2], resolve, unresolved, [...marks, { type: 'entryLink', attrs: { id: hit.id } }]))
        else (unresolved.add(m[4].trim()), out.push(...inline(m[2], resolve, unresolved, marks)))
      } else out.push(...inline(m[2], resolve, unresolved, [...marks, { type: 'link', attrs: { href: m[4].trim() } }]))
    } else if (m[5] !== undefined || m[6] !== undefined) out.push(...inline(m[5] ?? m[6], resolve, unresolved, [...marks, { type: 'bold' }]))
    else out.push(...inline(m[7] ?? m[8], resolve, unresolved, [...marks, { type: 'italic' }]))
  }
  push(text.slice(at), marks)
  // Merge neighbouring text nodes with identical marks (from recursion).
  const merged: Node[] = []
  for (const n of out) {
    const last = merged[merged.length - 1]
    if (n.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) last.text += n.text ?? ''
    else merged.push(n)
  }
  return merged
}

// ---------------- description → Markdown ----------------

/** nameOf: an entry's current name by id (mentions keep their saved label as a fallback). */
export function docToMarkdown(doc: unknown, nameOf: (id: string) => string | null): string {
  const d = doc as Doc | null
  if (!d?.content?.length) return ''
  return blocks(d.content, nameOf).join('\n\n').trim()
}

function blocks(nodes: Node[], nameOf: (id: string) => string | null): string[] {
  const out: string[] = []
  for (const n of nodes) {
    switch (n.type) {
      case 'heading':
        out.push(`${'#'.repeat(Math.min(3, Number(n.attrs?.level ?? 2)))} ${inlineMd(n.content, nameOf)}`)
        break
      case 'paragraph':
        out.push(inlineMd(n.content, nameOf))
        break
      case 'bulletList':
      case 'orderedList':
        out.push(
          (n.content ?? [])
            .map((li, i) => {
              const inner = blocks(li.content ?? [], nameOf).join('\n').replace(/\n/g, '\n   ')
              return `${n.type === 'bulletList' ? '-' : `${i + 1}.`} ${inner}`
            })
            .join('\n'),
        )
        break
      case 'blockquote':
        out.push(blocks(n.content ?? [], nameOf).map((b) => b.split('\n').map((l) => `> ${l}`).join('\n')).join('\n>\n'))
        break
      case 'horizontalRule':
        out.push('---')
        break
      case 'image': {
        const src = String(n.attrs?.src ?? '')
        // Stored pictures are referenced as asset:<id>; data URLs are shortened (they're huge).
        out.push(`![${n.attrs?.alt ?? ''}](${src.startsWith('data:') ? 'embedded-image' : src})`)
        break
      }
      case 'codeBlock':
        out.push('```\n' + (n.content ?? []).map((c) => c.text ?? '').join('') + '\n```')
        break
      default:
        if (n.content) out.push(...blocks(n.content, nameOf))
    }
  }
  return out
}

function inlineMd(nodes: Node[] | undefined, nameOf: (id: string) => string | null): string {
  let s = ''
  for (const n of nodes ?? []) {
    if (n.type === 'mention') s += `@[${nameOf(String(n.attrs?.id)) ?? n.attrs?.label ?? '?'}]`
    else if (n.type === 'hardBreak') s += '  \n'
    else if (n.type === 'text') {
      let t = n.text ?? ''
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') t = `**${t}**`
        else if (m.type === 'italic') t = `*${t}*`
        else if (m.type === 'link') t = `[${t}](${m.attrs?.href})`
        else if (m.type === 'entryLink') t = `[${t}](@${nameOf(String(m.attrs?.id)) ?? '?'})`
      }
      s += t
    }
  }
  return s
}
