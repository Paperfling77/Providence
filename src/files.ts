import { isTauri } from './data/drivers'

/**
 * Saves text to a file the user picks. Desktop: a native Save dialog. Browser: a normal download.
 * Returns false if the user cancelled.
 */
export async function saveTextFile(suggestedName: string, text: string): Promise<boolean> {
  if (isTauri()) {
    const [{ save }, { writeTextFile }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')])
    const path = await save({ defaultPath: suggestedName, filters: [{ name: 'Providence universe', extensions: ['json'] }] })
    if (!path) return false
    await writeTextFile(path, text)
    return true
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return true
}

/** Lets the user pick a file and returns its text (works in the browser and the desktop app). */
export function openTextFile(accept = '.json,application/json'): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return resolve(null)
      f.text().then(resolve, () => resolve(null))
    }
    input.click()
  })
}

/** "Ascendancy" → "Ascendancy 2026-12-04.providence.json" */
export function exportFileName(name: string) {
  const safe = name.replace(/[\/:*?"<>|]+/g, '').trim() || 'Universe'
  return `${safe} ${new Date().toISOString().slice(0, 10)}.providence.json`
}
