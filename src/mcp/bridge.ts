import { isTauri } from '../data/drivers'
import type { DataStore } from '../data/store'

/**
 * Answers AI-assistant tool calls forwarded by the desktop app's local bridge (see
 * src-tauri/src/lib.rs). The tools run here, on the app's own data store, so the app stays the only
 * program that writes the database. Changes show up and sync like any edit made in the app.
 */
export async function startAssistantBridge(store: DataStore) {
  if (!isTauri()) return
  const [{ listen }, { invoke }, tools] = await Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/core'), import('./tools')])
  tools.setToolStore(store)
  // One call at a time, in order, so a batch from the assistant can't interleave with itself.
  let queue = Promise.resolve()
  await listen<{ id: number; body: string }>('mcp-request', ({ payload }) => {
    queue = queue.then(async () => {
      let result: { text: string; isError?: boolean }
      try {
        const { tool, args } = JSON.parse(payload.body) as { tool: string; args: unknown }
        result = await tools.runTool(tool, args)
      } catch (e) {
        result = { text: `Error: ${(e as Error).message}`, isError: true }
      }
      await invoke('mcp_respond', { id: payload.id, body: JSON.stringify(result) })
    })
  })
}
