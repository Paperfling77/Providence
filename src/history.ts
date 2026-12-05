import { db, type Universe } from './data'
import { exportFileName, saveTextFile } from './files'

/** How often automatic snapshots happen. */
export const AUTO_SNAPSHOT = {
  /** At most one automatic snapshot per universe this often… */
  everyMinutes: 30,
  /** …taken once editing has paused this long… */
  quietSeconds: 60,
  /** …keeping this many automatic snapshots per universe (backups are kept until you delete them). */
  keep: 30,
}

/** Starts the background check for automatic snapshots. */
export function startAutoSnapshots() {
  const run = () => db().autoSnapshot(AUTO_SNAPSHOT.everyMinutes, AUTO_SNAPSHOT.quietSeconds, AUTO_SNAPSHOT.keep).catch((e) => console.warn('[history]', e))
  window.setTimeout(run, 15_000)
  window.setInterval(run, 60_000)
}

/**
 * Backs a universe up: saves it to a file you choose and records a snapshot at the same moment,
 * so the History page shows exactly what each backup contained. Returns false if cancelled.
 */
export async function backUpUniverse(u: Pick<Universe, 'id' | 'name'>): Promise<boolean> {
  const name = exportFileName(u.name)
  const data = await db().exportUniverse(u.id)
  if (!(await saveTextFile(name, JSON.stringify(data)))) return false
  await db().createSnapshot(u.id, 'backup', name)
  return true
}
