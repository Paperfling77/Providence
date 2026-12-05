// Checks a release is ready before it's built (run by the release workflow, or `npm run release-check`):
//  - package.json's version matches the tag being released (when there is one)
//  - CHANGELOG.md has notes for that version (the app shows them as "What's new")
import { readFileSync } from 'node:fs'

const fail = (msg) => {
  console.error(`Release check failed: ${msg}`)
  process.exit(1)
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : process.argv[2]
if (tag && tag.replace(/^v/, '') !== version) {
  fail(`the tag is ${tag} but package.json says ${version}. Bump "version" in package.json to match, commit, and tag again.`)
}

const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const lines = changelog.split(/\r?\n/)
const start = lines.findIndex((l) => new RegExp(`^##\\s+v?${version.replace(/\./g, '\\.')}\\s*$`).test(l))
if (start < 0) fail(`CHANGELOG.md has no "## ${version}" section. Add the notes users will see in "What's new".`)
const notes = []
for (const l of lines.slice(start + 1)) {
  if (/^##\s/.test(l)) break
  if (/^\s*-\s+\S/.test(l)) notes.push(l)
}
if (!notes.length) fail(`the "## ${version}" section of CHANGELOG.md has no "- " bullet points.`)

console.log(`Release check passed: ${version}${tag ? ` (tag ${tag})` : ''}, ${notes.length} changelog notes.`)
