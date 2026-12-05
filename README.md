# Providence

A desktop world builder: universes full of characters, locations and items, all linked together.

## Run it
Double-click **Start Providence.bat**. The first launch compiles the desktop shell (a few minutes);
after that it opens in seconds.

Needs Node.js 20+ and Rust (`winget install Rustlang.Rustup`) plus the Visual Studio C++ build tools.

Other commands:
- `npm run desktop` — the desktop app (same as the .bat)
- `npm run dev` — browser-only preview at http://localhost:5180 (data kept in the browser, separate from the desktop app's)
- `npm run desktop:build` — build an installer in `src-tauri/target/release/bundle`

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
