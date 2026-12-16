import { Check, Crop, ImagePlus, Link as LinkIcon, Loader2, Map as MapIcon, Trash2, X, History as HistoryIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useProfile } from '../cloud/auth'
import { PeerAvatars, useRoom } from '../cloud/presence'
import { getRoomDoc, type RoomYProvider } from '../cloud/yjsProvider'
import BackButton from '../components/BackButton'
import CategorySelect from '../components/CategorySelect'
import AudioClips from '../components/AudioClips'
import { WEB_APP_URL } from '../cloud/config'
import { isTauri } from '../data/drivers'
import { storeMedia } from '../components/editor/Media'
import type { Editor } from '@tiptap/react'
import Connections from '../components/Connections'
import EntryHistory from '../components/EntryHistory'
import Gallery from '../components/Gallery'
import ImageCropper from '../components/ImageCropper'
import RichEditor from '../components/RichEditor'
import TraitPanel from '../components/TraitPanel'
import { Confirm, EntryAvatar, InlineInput, isGif, readImage } from '../components/ui'
import { db, useQuery, type Entry, type EntryPatch, type RichDoc } from '../data'
import { useUniverse } from '../universeContext'

export default function EntryPage() {
  const { eid = '' } = useParams()
  const { data: entry, loading } = useQuery((s) => s.getEntry(eid), [eid])
  // Bumped after restoring an older version, so the editor reloads with the restored text.
  const [rev, setRev] = useState(0)
  if (!entry) return loading ? null : <div className="p-10 text-muted">This entry no longer exists.</div>
  return <EntryView key={`${entry.id}:${rev}`} entry={entry} onRestored={() => setRev((r) => r + 1)} />
}

function EntryView({ entry, onRestored }: { entry: Entry; onRestored: () => void }) {
  const { universe, entries, entryIcon, entryKind, editing, traitById } = useUniverse()
  // Document templates (lore, narrative) get a reading layout with an outline instead of the fields panel.
  const template = entry.templateId ? traitById.get(entry.templateId) : undefined
  const isDoc = template?.layout === 'document'
  const docRef = useRef<HTMLDivElement>(null)
  // The description editor, for moving old gallery pictures and sounds into it.
  const editorRef = useRef<Editor | null>(null)
  const [, setEditorReady] = useState(false)
  const [moving, setMoving] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const moveIntoDescription = async () => {
    const ed = editorRef.current
    if (!ed) return
    setMoving(true)
    try {
      const content: Record<string, unknown>[] = []
      if (entry.gallery?.length) {
        const items = []
        for (const g of entry.gallery) items.push({ src: await storeMedia(universe.id, g.src), caption: g.caption })
        content.push({ type: 'gallery', attrs: { items } })
      }
      for (const a of entry.audio ?? []) content.push({ type: 'audio', attrs: { src: await storeMedia(universe.id, a.src), name: a.name } })
      // Through the editor, so it also reaches people editing a shared description live.
      ed.chain().insertContentAt(ed.state.doc.content.size, content).run()
      await save({ gallery: [], audio: [] })
    } finally {
      setMoving(false)
    }
  }
  // The description toolbar sticks just under this page's top bar: tell it the bar's height.
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = barRef.current
    if (!el) return
    const set = () => document.documentElement.style.setProperty('--entry-bar', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const room = useRoom()
  const me = useProfile()

  // Shared universe: the description is co-edited live through the universe's room.
  const [collab, setCollab] = useState<{ provider: RoomYProvider; seed: boolean } | null>(null)
  // The document is kept ready between visits (and on this device), so coming back is instant.
  useEffect(() => {
    // Shared universe: always edit the shared document, connected or not (edits made while
    // disconnected are exchanged when the connection comes back). Editing the saved text directly
    // instead would be overwritten by the shared document later.
    if (!room.id || !me) return
    const provider = getRoomDoc(room, universe.id, `body:${entry.id}`)
    provider.resume()
    let live = true
    if (provider.ready) setCollab({ provider, seed: !provider.hadState })
    else provider.synced.then((had) => live && setCollab({ provider, seed: !had }))
    return () => {
      live = false
      setCollab(null)
      provider.park()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id, me?.id, universe.id, entry.id])
  const waitingForCollab = !!room.id && !!me && !collab
  const nav = useNavigate()
  const location = useLocation()
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [deleting, setDeleting] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  const save = useCallback(
    async (patch: EntryPatch) => {
      setStatus('saving')
      await db().updateEntry(entry.id, patch)
      setStatus('saved')
    },
    [entry.id],
  )

  // Debounced description saving; flushes when leaving the entry.
  const pendingBody = useRef<RichDoc | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (pendingBody.current) {
      const body = pendingBody.current
      pendingBody.current = null
      save({ body })
    }
  }, [save])
  useEffect(() => flush, [flush])

  // A freshly created entry gets its name selected so you can type straight away.
  useEffect(() => {
    if ((location.state as { fresh?: boolean } | null)?.fresh) {
      const el = document.getElementById('entry-name') as HTMLInputElement | null
      el?.focus()
      el?.select()
      nav('.', { replace: true, state: null })
    }
  }, [location.state, nav])

  const fileRef = useRef<HTMLInputElement>(null)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const pickImage = async (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '' // so picking the same file again still fires
    if (!f) return
    const src = await readImage(f, 2048)
    if (isGif(src)) save({ image: src }) // keep the animation: no cropping for GIFs
    else setCropSrc(src)
  }

  return (
    <>
    {/* Top bar: Back retraces the pages you've visited; folders, viewers, save status and delete. */}
    <div ref={barRef} className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-surface/90 px-6 py-2 text-sm text-muted backdrop-blur">
      <BackButton />
      <span className="mx-1 h-5 w-px bg-line" />
      <fieldset disabled={!editing} className="contents">
        <CategorySelect entry={entry} save={save} />
      </fieldset>
      <span className="ml-2">
        <PeerAvatars entryId={entry.id} />
      </span>
      <span className="ml-auto flex items-center gap-1 text-xs text-faint">
        {status === 'saving' && <><Loader2 className="size-3 animate-spin" /> Saving</>}
        {status === 'saved' && <><Check className="size-3" /> Saved</>}
      </span>
      {template?.isPlace && (
        <Link to={`/u/${universe.id}/map/${entry.id}`} className="btn-ghost" title={`${entry.name}'s map`}>
          <MapIcon className="size-4" />
        </Link>
      )}
      <button
        className="btn-ghost"
        title="Copy a link to this entry (opens in the web version; works for anyone the universe is shared with)"
        onClick={async () => {
          await navigator.clipboard.writeText(`${isTauri() ? WEB_APP_URL : window.location.origin + window.location.pathname}#/u/${universe.id}/e/${entry.id}`)
          setLinkCopied(true)
          setTimeout(() => setLinkCopied(false), 1500)
        }}
      >
        {linkCopied ? <Check className="size-4 text-accent" /> : <LinkIcon className="size-4" />}
      </button>
      <button className="btn-ghost" title="This entry's history: see and restore earlier versions" onClick={() => setShowHistory(true)}>
        <HistoryIcon className="size-4" />
      </button>
      <button className="edit-only btn-ghost hover:text-danger" title="Delete entry" onClick={() => setDeleting(true)}>
        <Trash2 className="size-4" />
      </button>
    </div>
    <div className={`mx-auto grid grid-cols-1 gap-8 px-10 py-8 ${isDoc ? 'max-w-5xl lg:grid-cols-[1fr_200px]' : 'max-w-6xl lg:grid-cols-[1fr_300px]'}`}>
      <div className="min-w-0">

        <div className="flex items-start gap-5">
          <div className="group relative shrink-0">
            <button onClick={() => editing && fileRef.current?.click()} title={editing ? (entry.image ? 'Change image' : 'Add image') : undefined} className={`block ${editing ? '' : 'cursor-default'}`}>
              <EntryAvatar entry={entry} icon={entryIcon(entry)} size="size-24" iconSize="size-9" rounded="rounded-2xl" />
              <span className="edit-only absolute inset-0 flex items-center justify-center rounded-2xl bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
                <ImagePlus className="size-5" />
              </span>
            </button>
            {entry.image && editing && (
              <>
                <button
                  onClick={() => save({ image: null })}
                  title="Remove image"
                  className="absolute -top-1.5 -right-1.5 hidden rounded-full border border-line bg-surface p-0.5 text-muted group-hover:block hover:text-danger"
                >
                  <X className="size-3" />
                </button>
                {!isGif(entry.image) && <button
                  onClick={() => setCropSrc(entry.image)}
                  title="Crop image"
                  className="absolute -right-1.5 -bottom-1.5 hidden rounded-full border border-line bg-surface p-1 text-muted group-hover:block hover:text-ink"
                >
                  <Crop className="size-3" />
                </button>}
              </>
            )}
            {cropSrc && <ImageCropper src={cropSrc} onSave={(image) => save({ image })} onClose={() => setCropSrc(null)} />}
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
          </div>
          <fieldset disabled={!editing} className="min-w-0 flex-1 pt-1">
            <h1 className="sr-only">{entry.name || 'Untitled entry'}</h1>
            <label htmlFor="entry-name" className="sr-only">
              Name
            </label>
            <InlineInput
              id="entry-name"
              value={entry.name}
              onCommit={(v) => v.trim() && save({ name: v.trim() })}
              className="text-3xl font-semibold tracking-tight"
              placeholder="Name"
            />
            <InlineInput
              value={entry.summary}
              onCommit={(v) => save({ summary: v.trim() })}
              className="mt-1 text-muted"
              placeholder="One-line summary"
              multiline
            />
            <TagEditor tags={entry.tags} onChange={(tags) => save({ tags })} />
          </fieldset>
        </div>

        <div ref={docRef} className={isDoc ? 'doc-body mt-8 border-t border-line pt-6' : 'card mt-6 p-5'}>
          {waitingForCollab ? (
            <p className="py-6 text-center text-sm text-faint">Getting the shared description…</p>
          ) : (
          <RichEditor
            key={collab ? 'live' : 'local'}
            editable={editing}
            universeId={universe.id}
            collab={collab && me ? { provider: collab.provider, seed: collab.seed, user: { name: me.name, color: me.color } } : undefined}
            content={entry.body}
            candidates={() => entries.filter((e) => e.id !== entry.id).map((e) => ({ entry: e, icon: entryIcon(e), kind: entryKind(e) }))}
            onChange={(doc) => {
              pendingBody.current = doc
              setStatus('saving')
              clearTimeout(timer.current)
              timer.current = window.setTimeout(flush, 600)
            }}
            onReady={(ed) => {
              editorRef.current = ed
              setEditorReady(true)
            }}
            onOpenMention={(id) => {
              flush()
              nav(`/u/${universe.id}/e/${id}`)
            }}
          />
          )}
        </div>

        {/* Galleries and sounds now live in the description; older entries can move theirs there. */}
        {(entry.gallery?.length > 0 || entry.audio?.length > 0) && (
          <div className="mt-6">
            <div className="flex items-center gap-3 rounded-lg bg-sunken px-3 py-2 text-sm text-muted">
              <span className="flex-1">
                Galleries and sounds now go in the description (the Gallery template, and the sound button). This entry still has
                {entry.gallery?.length ? ` ${entry.gallery.length} picture${entry.gallery.length === 1 ? '' : 's'}` : ''}
                {entry.gallery?.length && entry.audio?.length ? ' and' : ''}
                {entry.audio?.length ? ` ${entry.audio.length} sound${entry.audio.length === 1 ? '' : 's'}` : ''} the old way.
              </span>
              {editing && (
                <button className="btn-primary shrink-0 !py-1.5 text-xs" disabled={!editorRef.current || moving} onClick={moveIntoDescription}>
                  {moving ? 'Moving…' : 'Move into the description'}
                </button>
              )}
            </div>
            {entry.gallery?.length > 0 && <Gallery entry={entry} save={save} />}
            {entry.audio?.length > 0 && <AudioClips entry={entry} save={save} />}
          </div>
        )}
        {isDoc && (
          <div className={`mt-6 grid gap-5 ${template!.fields.length ? 'sm:grid-cols-2' : ''}`}>
            {template!.fields.length > 0 && (
              <fieldset disabled={!editing} className="min-w-0">
                <TraitPanel entry={entry} save={save} />
              </fieldset>
            )}
            <Connections entry={entry} />
          </div>
        )}
      </div>

      {isDoc ? (
        <aside className="hidden lg:block">
          <Outline root={docRef} />
        </aside>
      ) : (
        <aside className="space-y-5">
          <fieldset disabled={!editing} className="min-w-0">
            <TraitPanel entry={entry} save={save} />
          </fieldset>
          <Connections entry={entry} />
        </aside>
      )}

      {showHistory && <EntryHistory entry={entry} onClose={() => setShowHistory(false)} onRestored={onRestored} />}
      {deleting && (
        <Confirm
          title={`Delete ${entry.name}?`}
          message="This entry and all of its connections will be permanently deleted. Mentions of it in other entries will stay as plain text. This can't be undone."
          onConfirm={async () => {
            pendingBody.current = null
            await db().deleteEntry(entry.id)
            nav(entry.categoryIds[0] ? `/u/${universe.id}/c/${entry.categoryIds[0]}` : `/u/${universe.id}`)
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
    </>
  )
}

function TagEditor({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const t = draft.trim().replace(/^#/, '')
    if (t && !tags.includes(t)) onChange([...tags, t])
    setDraft('')
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {tags.map((t) => (
        <span key={t} className="group flex items-center gap-1 rounded-full bg-sunken px-2.5 py-0.5 text-xs text-muted">
          #{t}
          <button className="hidden group-hover:block hover:text-danger" onClick={() => onChange(tags.filter((x) => x !== t))} aria-label={`Remove ${t}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          }
          if (e.key === 'Backspace' && !draft && tags.length) onChange(tags.slice(0, -1))
        }}
        onBlur={add}
        placeholder="+ tag"
        className="w-20 bg-transparent text-xs outline-none placeholder:text-faint"
      />
    </div>
  )
}

/** A document's headings as a clickable outline (kept up to date as the text changes). */
function Outline({ root }: { root: React.RefObject<HTMLDivElement | null> }) {
  const [heads, setHeads] = useState<{ el: HTMLElement; text: string; level: number }[]>([])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const scan = () =>
      setHeads(
        [...el.querySelectorAll<HTMLElement>('.ProseMirror h1, .ProseMirror h2, .ProseMirror h3')]
          .map((h) => ({ el: h, text: h.textContent?.trim() ?? '', level: Number(h.tagName[1]) }))
          .filter((h) => h.text),
      )
    scan()
    const obs = new MutationObserver(scan)
    obs.observe(el, { childList: true, subtree: true, characterData: true })
    return () => obs.disconnect()
  }, [root])
  return (
    <nav className="sticky top-16 text-sm">
      <div className="label">Outline</div>
      {heads.length ? (
        <ul className="space-y-1 border-l border-line">
          {heads.map((h, i) => (
            <li key={i}>
              <button
                className={`block w-full truncate py-0.5 text-left text-muted hover:text-ink ${h.level >= 3 ? 'pl-6 text-xs' : 'pl-3'}`}
                onClick={() => h.el.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                title={h.text}
              >
                {h.text}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-faint">Headings you add show up here.</p>
      )}
    </nav>
  )
}
