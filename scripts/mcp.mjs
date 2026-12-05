// Starts the Providence MCP server, rebuilding it first if its code changed. (Used by .mcp.json.)
// Nothing may be printed to stdout here: that's the MCP connection.
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'mcp/dist/server.mjs')
const sources = ['mcp/server.ts', 'src/data/sqlStore.ts', 'src/data/types.ts', 'src/data/starterTemplates.ts', 'src/mcp/markdown.ts', 'src/calendar.ts'].map((p) => join(root, p))
const stale = !existsSync(out) || sources.some((s) => existsSync(s) && statSync(s).mtimeMs > statSync(out).mtimeMs)
if (stale) {
  const { build } = await import('esbuild')
  await build({
    entryPoints: [join(root, 'mcp/server.ts')],
    outfile: out,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'error',
  })
}
await import(pathToFileURL(out).href)
