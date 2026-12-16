import { type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useUniverse } from '../../universeContext'
import { useMedia } from './Media'
import { ChartSvg, type ChartKind, type ChartRow } from './Chart'

type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }

export { templateFields } from '../../mcp/markdown'

/**
 * Draws a stored description (read-only), filling `{{Field}}` placeholders from `values`.
 * In values, @[Entry Name] becomes a link to that entry. Empty fields show as a faint tag in
 * `showEmpty` mode (the template designer's preview), and as nothing on a page.
 */
export default function RichView({ doc, values = {}, showEmpty = false }: { doc: unknown; values?: Record<string, string>; showEmpty?: boolean }) {
  const { universe, entries } = useUniverse()
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]))
  const entryLink = (id: string, label: ReactNode, key: string | number) => (
    <Link key={key} to={`/u/${universe.id}/e/${id}`} className="mention" data-entry-id={id}>
      {label}
    </Link>
  )
  /** A filled-in value: plain text, with @[Entry] links. */
  const value = (v: string, key: string) => {
    const parts: ReactNode[] = []
    let at = 0
    for (const m of v.matchAll(/@\[([^\]]+)\]/g)) {
      parts.push(v.slice(at, m.index))
      const e = byName.get(m[1].trim().toLowerCase())
      parts.push(e ? entryLink(e.id, e.name, `${key}-${m.index}`) : m[1])
      at = m.index! + m[0].length
    }
    parts.push(v.slice(at))
    return parts
  }
  const text = (t: string, key: string): ReactNode[] => {
    const out: ReactNode[] = []
    let at = 0
    for (const m of t.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
      out.push(t.slice(at, m.index))
      const v = values[m[1]]
      if (v?.trim()) out.push(...value(v, `${key}-${m.index}`))
      else if (showEmpty) out.push(<span key={`${key}-${m.index}`} className="rounded bg-sunken px-1 text-faint">{m[1]}</span>)
      at = m.index! + m[0].length
    }
    out.push(t.slice(at))
    return out
  }
  const inline = (nodes: Node[] | undefined, k: string): ReactNode[] =>
    (nodes ?? []).map((n, i) => {
      const key = `${k}.${i}`
      if (n.type === 'hardBreak') return <br key={key} />
      if (n.type === 'mention') return entryLink(String(n.attrs?.id), `@${n.attrs?.label ?? ''}`, key)
      if (n.type !== 'text') return null
      let el: ReactNode = <>{text(n.text ?? '', key)}</>
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') el = <strong>{el}</strong>
        else if (m.type === 'italic') el = <em>{el}</em>
        else if (m.type === 'underline') el = <u>{el}</u>
        else if (m.type === 'strike') el = <s>{el}</s>
        else if (m.type === 'highlight') el = <mark>{el}</mark>
        else if (m.type === 'link') el = <a href={String(m.attrs?.href)} className="web-link">{el}</a>
        else if (m.type === 'entryLink') el = entryLink(String(m.attrs?.id), el, key + 'l')
      }
      return <span key={key}>{el}</span>
    })
  const align = (n: Node): CSSProperties | undefined => (n.attrs?.textAlign && n.attrs.textAlign !== 'left' ? { textAlign: n.attrs.textAlign as CSSProperties['textAlign'] } : undefined)
  const block = (nodes: Node[] | undefined, k: string): ReactNode[] =>
    (nodes ?? []).map((n, i) => {
      const key = `${k}.${i}`
      switch (n.type) {
        case 'paragraph':
          return <p key={key} style={align(n)}>{inline(n.content, key)}</p>
        case 'heading': {
          const H = `h${Math.min(3, Number(n.attrs?.level ?? 2))}` as 'h1' | 'h2' | 'h3'
          return <H key={key} style={align(n)}>{inline(n.content, key)}</H>
        }
        case 'bulletList':
          return <ul key={key}>{block(n.content, key)}</ul>
        case 'orderedList':
          return <ol key={key}>{block(n.content, key)}</ol>
        case 'listItem':
          return <li key={key}>{block(n.content, key)}</li>
        case 'blockquote':
          return <blockquote key={key}>{block(n.content, key)}</blockquote>
        case 'horizontalRule':
          return <hr key={key} />
        case 'table':
          return (
            <table key={key}>
              <tbody>{block(n.content, key)}</tbody>
            </table>
          )
        case 'tableRow':
          return <tr key={key}>{block(n.content, key)}</tr>
        case 'tableHeader':
          return <th key={key} colSpan={Number(n.attrs?.colspan ?? 1)} rowSpan={Number(n.attrs?.rowspan ?? 1)}>{block(n.content, key)}</th>
        case 'tableCell':
          return <td key={key} colSpan={Number(n.attrs?.colspan ?? 1)} rowSpan={Number(n.attrs?.rowspan ?? 1)}>{block(n.content, key)}</td>
        case 'image':
          return (
            <Picture
              key={key}
              src={String(n.attrs?.src ?? '')}
              alt={String(n.attrs?.alt ?? '')}
              width={n.attrs?.width as number | undefined}
              align={n.attrs?.align as string | undefined}
              caption={String(n.attrs?.caption ?? '')}
            />
          )
        case 'audio':
          return <Sound key={key} src={String(n.attrs?.src ?? '')} name={String(n.attrs?.name ?? '')} />
        case 'gallery':
          return (
            <div key={key} className="grid grid-cols-3 gap-2">
              {((n.attrs?.items as { src: string; caption: string }[]) ?? []).map((g, j) => (
                <Picture key={j} src={g.src} alt={g.caption} square />
              ))}
            </div>
          )
        case 'chart':
          return (
            <div key={key} className="my-3">
              {n.attrs?.title ? <div className="mb-1 text-center text-sm font-semibold">{String(n.attrs.title)}</div> : null}
              <ChartSvg kind={(n.attrs?.kind as ChartKind) ?? 'bar'} rows={(n.attrs?.rows as ChartRow[]) ?? []} />
            </div>
          )
        default:
          return n.content ? <div key={key}>{block(n.content, key)}</div> : null
      }
    })
  return <div className="rich-view prose-editor">{block((doc as Node | null)?.content, 'n')}</div>
}

/** A picture, including ones stored as assets ("asset:<id>"). */
function Picture({ src, alt, width, square, align, caption }: { src: string; alt: string; width?: number; square?: boolean; align?: string; caption?: string }) {
  const url = useMedia(src)
  if (!url) return <div className={`rounded-lg bg-sunken ${square ? 'aspect-square' : 'h-24'}`} />
  if (square) return <img src={url} alt={alt} title={alt} className="aspect-square w-full rounded-md object-cover" />
  const side = align === 'left' ? 'text-left' : align === 'right' ? 'text-right' : 'text-center'
  return (
    <figure className={side}>
      <div className="inline-block max-w-full align-top">
        <img src={url} alt={alt || caption || ''} style={{ width: width ? `${width}px` : undefined }} className="block" />
        {caption && <figcaption className={`w-0 min-w-full pt-1.5 text-sm text-muted ${side}`}>{caption}</figcaption>}
      </div>
    </figure>
  )
}

function Sound({ src, name }: { src: string; name: string }) {
  const url = useMedia(src)
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line px-2 py-1.5">
      <span className="truncate text-sm font-medium">{name}</span>
      {url && <audio controls preload="metadata" src={url} className="h-8 min-w-0 flex-1" />}
    </div>
  )
}
