# Changelog

Providence shows the notes for every version newer than the one you last used, on the home screen
after an update. Add a section at the top for each release (`## x.y.z`, then `- ` bullet points).

## 0.1.19

- A shared universe with lots of changes waiting to be sent now has **Pause** and **Discard…** buttons under its sync status. Discard throws away the changes that haven't been sent and reloads the universe as it is online (a History snapshot is taken first, so nothing is lost for good).
- If you close Providence with more than 200 changes still waiting, they're held when you open it again, so you can choose: send them, or discard them.

## 0.1.18

- Forgot your password? The sign-in box has a "Forgot your password?" link: you get an email with a link to choose a new one (it opens Providence on the web; then sign in anywhere with the new password).
- Change your password from the account menu (click your name).

## 0.1.17

- Fixed: in shared universes, writing in a description could undo someone's work. Saving the shared description now merges in what others saved instead of replacing it; descriptions are always edited as the shared document (also before the live connection is up, or while it's down), and after a dropped connection everyone catches up on what they missed, both ways.
- Fixed: a change from someone whose computer clock was behind could be ignored.
- Pictures in descriptions can be aligned left, centre or right: select the picture and use the toolbar's align buttons, like with text.
- Pictures can have captions: select a picture and type under it.
- Web version on phones: inside a universe, the sidebar is a menu (☰ at the top left), and the World Map and Timeline fit small screens.
- Web version is safer with your data: changes are saved within a couple of seconds and as soon as you leave the page, and only one tab uses your universes at a time (a second tab offers "Use it here"), so tabs can't overwrite each other. If the browser refuses to save (e.g. out of space), you're warned.
- Accessibility: keyboard focus is clearly outlined, dialogs keep the keyboard inside them and return it where it was, the browser tab shows the page you're on, faint text is easier to read, and animations calm down if your system asks for reduced motion.

## 0.1.16

- Shared universes are more private: only the people a universe is shared with can join its live updates, and only editors can send changes. Your name and email are only visible to people you share a universe with.
- Sharing limits: each account can share up to 10 universes and up to 100 MB of shared content. If the space is full, your changes wait (with a message) instead of being lost; deleting pictures or sounds makes room.
- Update to keep live editing with others: older versions can't join the private live updates.

## 0.1.15

- Providence on the web: use it in a browser at https://paperfling77.github.io/Providence/ (your universes are saved in that browser; shared universes sync with the desktop app).
- Links to entries: the link button on an entry copies a web link. Anyone the universe is shared with can open it; if their browser doesn't have the universe yet, it's downloaded after they sign in.

## 0.1.14

- Pictures in descriptions can be resized: drag the corner handle (double-click it for full size).
- Sounds go in the description now: the sound button adds a player anywhere in the text.
- Galleries are a built-in template: Insert template → Gallery puts a grid of pictures in the text (add, caption, view large, remove).
- The Gallery and Audio sections at the bottom of entries are gone. Entries that still have pictures or sounds there show a "Move into the description" button, so nothing is lost.
- "Templates" (the kinds of entries, like Character or Location) are now called Entry Types.
- New Templates, like on a wiki: design an infobox, notice or block once, with {{Field}} spots, and insert it into any entry. Each page fills in its own values, and changing the template updates every page that uses it. Infoboxes sit beside the text.
- More formatting in descriptions: underline, strikethrough, highlight, horizontal lines and text alignment.
- Tables: insert one, then add or remove rows and columns, merge cells and toggle the header row.
- Charts: bar, line or pie charts from your own labels and values.
- The AI assistant tools understand all of this: entry types, templates ({{Name|Field=value}}), tables, charts, strikethrough and highlight.

## 0.1.13

- Back returns you to where you were: if you scroll down a long entry, open a linked entry, then go Back (button, Alt+← or the mouse's back button), you're back at the same spot.
- Hover previews in descriptions: rest the mouse on an @mention or entry link to see a card with its picture, type, summary, key fields and tags, with an Open button (like on the Web).

## 0.1.12

- The formatting toolbar stays at the top while you scroll through a long description, so you don't have to scroll back up to format text.
- Opening an entry in a shared universe is instant: its description is kept on this device and only downloaded again when someone has saved a newer version (no more "Connecting to the shared description…" every time).
- Fixed: shared universes could take up to a minute to upload or receive changes while Providence was behind other windows or minimised; Windows was slowing the app down in the background. Syncing now keeps full speed, and the live connection stays up.
- Every save is quicker: no extra server request per edit, and changes reach others at the same moment they're uploaded.
- Copy diagnostics now shows how long the last upload took and how quickly others' changes are arriving.

## 0.1.11

- Much faster syncing in shared universes: changes go straight to everyone who has the universe open as soon as they're saved, instead of waiting for the database feed and a download. Uploads also start sooner and skip a check they no longer need.

## 0.1.10

- Fixed: dragging the Web (and the maps and timeline) could stop working in the desktop app, because the window tried to drag labels or pictures out instead.
- New universes start empty: no starter templates or folders. The Overview shows where to begin (set up templates, or write a first entry).
- Works with AI assistants: with Providence open, Claude can read, review, revise and build universes (for example from a lore document). Providence itself makes every change, so they appear instantly, sync to shared universes, and a "Before AI changes" snapshot is saved first so you can roll back from History.

## 0.1.9

- Fixed: people in a shared universe could stay invisible to each other (no avatar) if announcing where they were didn't go through the first time; the app now keeps trying, and re-announces every minute. Cursors send a little less often to leave room for this.
- Copy diagnostics now also says whether you're visible to others and how many people are in each shared universe.
- Formatting buttons no longer seem to ignore clicks: Bold, Italic and entry links work on the word under the cursor when nothing is selected, buttons that can't apply where the cursor is (like Quote inside a list) are greyed out with the reason, and the buttons are a little bigger.
- Shared universes show their connection at the bottom of the sidebar: Live, Sending, Connecting or Offline, with how many of your changes are still waiting to go up.

## 0.1.8

- Editing an entry that someone else deleted while you were offline now restores it complete, instead of leaving a broken fragment online.
- In shared descriptions, only the person typing saves the change (before, everyone with it open uploaded the same edit).
- "Copy diagnostics" on the home screen copies a short report of what's waiting to sync (no universe content), to paste when something isn't syncing.

## 0.1.7

- Fixed: in shared universes, your changes could stop reaching everyone else after you opened the Web (an error with saved Web positions blocked all uploads). Changes made since then are kept on your device and upload automatically after updating.
- Uploads no longer get stuck: if one change can't be uploaded, it's skipped with a warning at the top of the universe and everything else carries on. Connection problems are retried, and if your copy is out of date you're told to update.
- Sync is sturdier: changes the server refuses are kept on your device and tried again (never removed by a download), downloads can no longer miss rows and delete them locally, your own edits made while someone else's change arrives are no longer lost, and other people's changes are re-fetched after a connection blip.
- Large pictures or sounds the server can't take no longer hold up everything else.
- Sharing a universe works again after its Web has been opened.
- Pictures in descriptions are stored separately, so they reach people editing at the same time.
- Typing a space in a name or summary no longer gets swallowed when you pause.
- Test builds made on your own computer no longer stop others in a shared universe from editing.

## 0.1.6

- Location templates: on the Templates page, tick "These are locations" on any template (cities, regions, planets…). Its entries can have their own map, are offered for pinning, and get a map button on their page.
- Map filter: show or hide locations on maps by template, or sort by a dropdown field such as Kind (City, Region…) if you use one Location template for everything.
- New Location field: pick where an entry is (the starter Character's Home now works this way). The entry is then listed on that location's map under "Located here", ready to pin, much like Date fields put entries on the timeline.
- Fixed: in shared universes, GIFs, images and sounds you added could vanish a few seconds later. Changes now sync piece by piece, so someone else's edit to the same entry no longer undoes yours.
- Fixed: after a dropped connection you could stop showing up for others on entries until you reopened the universe. Unfiled shows who is on entries that aren't in a folder.
- Copies of Providence older than the newest one used in a shared universe can no longer upload changes (they could undo newer edits). Everyone should update to 0.1.6.

## 0.1.5

- New Document template for lore, history and narrative: a wide reading page with an outline of its headings. Any template can use this layout (Templates → Layout).
- Images in descriptions: use the image button, or paste or drop pictures straight into the text.
- Audio on entries: add voice lines, music or ambience (up to 10 MB each) and play them on the entry.
- Web addresses in descriptions are highlighted as links; click one to open it in your browser.
- Editing / Viewing switch under the universe name. Viewing makes everything read-only and hides the editing buttons, so you can read without changing things by accident. People with view-only access are always in Viewing.
- Safer shared universes across versions: an older copy can no longer erase details it doesn't understand, and if someone uses a newer Providence in a universe, older copies switch to viewing with a prompt to update.
- The Web's Regenerate button finds a clear arrangement: related entries are grouped, lines cross as little as possible, and unlinked entries sit in a tidy grid underneath.

## 0.1.4

- Drag and drop in the sidebar: drag entries into other folders (hold Ctrl to keep them in both), drag folders into, above or below other folders, or onto empty space to make them top-level. Drag an entry onto Unfiled to take it out of its folder.
- Fields save as you type and update live for everyone in a shared universe.
- The Web keeps its layout, shared with everyone: new entries and connections only place the new node. Drag nodes to move them for everyone. The sparkles button lays the whole web out again.
- Other people's cursors point at the right place on the Web, World Map and Timeline whatever your zoom or scroll, and now show on the map.
- The sidebar shows who is on Overview, Web, Timeline, World Map, Templates and History.
- Eras fade out on the Timeline when zoomed too far out to read.
- GIFs keep animating. Large images now sync to other people reliably.
- The Share dialog lists everyone who has access.
- This "What's new" panel.

## 0.1.3

- Install updates from inside the app.

## 0.1.2

- Entry history, galleries, Back navigation and universe images.
