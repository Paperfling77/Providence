/**
 * Providence MCP server: lets an AI assistant (Claude Code, Claude Desktop, …) read, review, revise
 * and generate universes.
 *
 * It never opens the database. Each tool call is forwarded to the running Providence app over its
 * local bridge (127.0.0.1, see src-tauri/src/lib.rs), and the app carries it out with its own data
 * code (src/mcp/tools.ts). So the app is the only program that ever writes the database, and
 * changes appear and sync exactly like edits made in the app. If Providence isn't open, the tools
 * say so.
 *
 * The one thing done here: picture files on this computer (image_path, or ![](C:\…) in Markdown)
 * are read and sent as data, since the app's window can't read arbitrary files itself.
 *
 * Build: the launcher (scripts/mcp.mjs) rebuilds this when the code changes.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { INSTRUCTIONS, TOOLS } from '../src/mcp/tools'

const BRIDGE = 'http://127.0.0.1:47319'

// ---------------- pictures from files ----------------

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
class LocalError extends Error {}
function fileToData(path: string) {
  if (/^(data:|https?:|asset:)/.test(path)) return path
  const mime = MIME[extname(path).toLowerCase()]
  if (!mime || !existsSync(path)) throw new LocalError(`Picture not found, or not a PNG/JPG/GIF/WebP file: ${path}`)
  const buf = readFileSync(path)
  if (buf.length > 8 * 1024 * 1024) throw new LocalError(`Picture too large (over 8 MB): ${path}`)
  return `data:${mime};base64,${buf.toString('base64')}`
}
/** ![caption](C:\path\pic.png) → ![caption](data:…) so the app can store the picture. */
const inlinePictures = (md: string) =>
  md.replace(/!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (_m, alt: string, src: string, title?: string) => `![${alt}](${fileToData(src)}${title ?? ''})`)

/** Converts local picture references in any tool's arguments into data. */
function prepare(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args }
  if (typeof out.image_path === 'string') out.image_path = fileToData(out.image_path)
  for (const k of ['description', 'append_description']) if (typeof out[k] === 'string') out[k] = inlinePictures(out[k] as string)
  if (Array.isArray(out.entries)) out.entries = out.entries.map((e) => prepare(e as Record<string, unknown>))
  return out
}

// ---------------- forwarding ----------------

async function forward(tool: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  let res: Response
  try {
    res = await fetch(`${BRIDGE}/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Providence-Bridge': '1' },
      body: JSON.stringify({ tool, args }),
    })
  } catch {
    return { text: "Providence isn't open (or is a version without AI-assistant support). Open the Providence app, then try again.", isError: true }
  }
  try {
    return (await res.json()) as { text: string; isError?: boolean }
  } catch {
    return { text: `Providence answered unexpectedly (HTTP ${res.status}).`, isError: true }
  }
}

// ---------------- server ----------------

const server = new McpServer({ name: 'providence', version: '2.0.0' }, { instructions: INSTRUCTIONS })
for (const t of TOOLS) {
  server.registerTool(t.name, { description: t.description, inputSchema: t.shape }, (async (args: Record<string, unknown>) => {
    try {
      const r = await forward(t.name, prepare(args ?? {}))
      return { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) }
    } catch (e) {
      return { content: [{ type: 'text', text: e instanceof LocalError ? e.message : `Error: ${(e as Error).message}` }], isError: true }
    }
  }) as never)
}

await server.connect(new StdioServerTransport())
