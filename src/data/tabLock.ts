import { DB_KEY } from './drivers'

/**
 * The web version keeps the database in memory and saves it whole, so two tabs would overwrite each
 * other's changes. Only one tab holds the database; another tab can ask for it, and the first one
 * saves and steps aside (it then shows "open in another tab").
 */
const LOCK = `providence-database-${DB_KEY}`
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`providence-tabs-${DB_KEY}`) : null

/** True if another tab has Providence open. */
export async function openElsewhere(): Promise<boolean> {
  if (!navigator.locks) return false
  const state = await navigator.locks.query()
  return !!state.held?.some((l) => l.name === LOCK)
}

/**
 * Takes the database for this tab: asks the tab that has it to hand over and waits for it (or, if
 * that tab doesn't answer within a few seconds, takes it anyway). `beforeHandOver` runs when a later
 * tab asks; it should save everything.
 */
export function holdDatabase(beforeHandOver: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return Promise.resolve()
  channel?.postMessage('hand-over')
  return new Promise<void>((acquired) => {
    let held = false
    const holder = () => {
      held = true
      acquired()
      return new Promise<void>((release) => {
        channel?.addEventListener('message', async (e) => {
          if (e.data !== 'hand-over') return
          try {
            await beforeHandOver()
          } finally {
            release()
            location.reload()
          }
        })
      })
    }
    const waiting = new AbortController()
    navigator.locks.request(LOCK, { signal: waiting.signal }, holder).catch(() => held && location.reload())
    // The other tab didn't answer (e.g. it's frozen): take it anyway.
    window.setTimeout(() => {
      if (held) return
      waiting.abort()
      navigator.locks.request(LOCK, { steal: true }, holder).catch(() => held && location.reload())
    }, 5000)
  })
}
