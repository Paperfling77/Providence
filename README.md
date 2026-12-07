# Providence

A desktop world builder: universes full of characters, locations and items, all linked together.

## Download

Get the latest Windows installer from the [Releases page](https://github.com/Paperfling77/Providence/releases/latest)
(`Providence_x.y.z_x64-setup.exe`). Providence checks for new versions on its home screen; installing a
new version over the old one keeps your universes.

## Releasing a new version

1. Add the release notes at the top of `CHANGELOG.md` (the app shows them after updating), bump
   `version` in `package.json` (the desktop app reads it too) and commit.
2. `git tag v0.2.0` then `git push origin main --tags`.
3. GitHub Actions (`.github/workflows/release.yml`) builds the installer and publishes the release.

Updates are signed: the release workflow signs builds with the `TAURI_SIGNING_PRIVATE_KEY` repository
secret, and the app checks them against the public key in `src-tauri/tauri.conf.json` before installing.
The private key lives only at `%USERPROFILE%\.tauri\providence.key` (never commit it). If it's lost,
generate a new pair with `npx tauri signer generate`, update the public key in the config and the
secret on GitHub; copies older than that change will need one manual reinstall.

## Run it (from the source code)
Double-click **Start Providence.bat**. It opens the Providence desktop app. If the code changed since the
last build it rebuilds first (the very first build takes several minutes; later ones are quicker and only
happen after changes). Nothing else needs to be running.

Needs Node.js 20+ and Rust (`winget install Rustlang.Rustup`) plus the Visual Studio C++ build tools.

For development: `npm run desktop` runs the app with live reloading. `npm run desktop:build` builds the
installer in `src-tauri/target/release/bundle`.

The web version is published to GitHub Pages (https://paperfling77.github.io/Providence/) by
`.github/workflows/web.yml` whenever a release is tagged, so it's always the same version as the
desktop app. In a browser, universes are stored in that browser (IndexedDB); shared universes sync
the same way as on the desktop. `npm run dev` runs it locally.

## AI assistant (MCP)
Providence includes an MCP server so Claude (Claude Code, or any MCP client) can review, revise and
generate universes, e.g. "read this lore document and build the universe from it".

- In Claude Code, opened in this folder, it's registered by `.mcp.json` (approve it when asked).
  For other clients, run `node scripts/mcp.mjs` from this folder as a stdio MCP server.
- **Providence must be open.** The MCP server never touches the database: it forwards each tool
  call to the running app over a local bridge (127.0.0.1:47319, local requests only), and the app
  carries it out with its own data code. The app stays the only program that writes the database,
  and changes appear and sync like edits made in the app.
- Before its first change to a universe in a session it saves a History snapshot named
  "Before AI changes", so anything can be rolled back from the History page.
- Tools: list_universes, get_universe, list_entries, get_entry, export_universe_text,
  create_universe, create_entry_type, add_fields, create_folder, create_entry, create_entries,
  update_entry, delete_entry, connect_entries, add_era, add_event, list_templates,
  create_template, update_template, take_snapshot.
- Descriptions are Markdown: `@[Entry Name]` links an entry, `[text](@Entry Name)` links with your
  own wording, `![caption](C:\path\picture.png)` adds a picture from a file.
  Tables (`| a | b |`), `~~strike~~`, `==highlight==`, ```` ```chart {json}``` ```` blocks, and
  `{{Template Name|Field=value}}` on its own line (places a page template) work too.
- Code: `src/mcp/tools.ts` (the tools, run inside the app), `src/mcp/bridge.ts` + `src-tauri/src/lib.rs`
  (the bridge), `mcp/server.ts` (the forwarding MCP server), `src/mcp/markdown.ts` (Markdown ↔ descriptions). The launcher
  rebuilds it when the code changes; `npm run mcp:build` type-checks and builds it by hand.

## Tests
`npm test` runs the sync engine tests (`src/cloud/sync.test.ts`): a real SQLite database against a
small in-memory stand-in for the Supabase server. Run them before releasing.

## Where data lives
One SQLite file, `providence.db`, in `%APPDATA%\com.crownapps.providence\`. Back it up by copying that file.

## Layout
- `src/data/` — the data layer. `store.ts` is the interface the whole UI uses; `sqlStore.ts` is the
  SQLite implementation (with schema migrations); `drivers.ts` picks Tauri's SQLite or a browser
  WebAssembly SQLite for previews. **Multi-user later:** write a hosted-backend `DataStore`
  (e.g. Supabase) and select it in `src/data/index.ts`; the UI doesn't change.
- `src/pages/`, `src/components/` — the React UI.
- `src/index.css` + `src/theme.ts` — themes. Every colour is a CSS variable; a new theme is one CSS block plus one line in `THEMES`.
- `src/icons.ts` — the Lucide icons available for universes and entry types.
- `src-tauri/` — the desktop shell (Tauri 2 + SQL plugin).

## Concepts
- **Entry types** (Character, Location, Item) are stored as data per universe, so new kinds can be added without schema changes.
- **Connections** are labelled links ("wields", "lives in") shown on both entries.
- **@mentions** in a description create links automatically; the other entry lists them under *Referenced by*. Renaming an entry updates every mention of it.
