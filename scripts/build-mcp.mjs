// Builds the Providence MCP server (mcp/server.ts) into one file: mcp/dist/server.mjs.
import { build } from 'esbuild'

await build({
  entryPoints: ['mcp/server.ts'],
  outfile: 'mcp/dist/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Some bundled packages still use require(); give ESM output a working one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
})
