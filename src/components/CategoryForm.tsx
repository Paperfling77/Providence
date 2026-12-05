import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { childrenOf, iconOf, pathTo, subtreeIds } from '../categories'
import { db, type Category } from '../data'
import { TYPE_ICONS } from '../icons'
import { useUniverse } from '../universeContext'
import IconPicker from './IconPicker'
import { Confirm, Icon, Modal } from './ui'

/**
 * Create or edit a folder. Folders only organise the workspace; an entry's template (not its
 * folder) decides what it is.
 */
export default function CategoryForm({ initial, parentId = null, onClose }: { initial?: Category; parentId?: string | null; onClose: () => void }) {
  const { universe, categories, categoryById, entries } = useUniverse()
  const nav = useNavigate()
  const parent = initial ? initial.parentId : parentId
  const isRoot = !parent
  const [name, setName] = useState(initial?.name ?? '')
  const [icon, setIcon] = useState(initial?.icon ?? (isRoot ? 'folder' : ''))
  const [deleting, setDeleting] = useState(false)

  const siblings = childrenOf(categories, parent)
  const idx = initial ? siblings.findIndex((c) => c.id === initial.id) : -1
  const where = parent ? pathTo(categories, parent).map((c) => c.name).join(' › ') : null
  const inheritedIcon = parent ? iconOf(categories, parent) : 'folder'
  const count = initial ? entries.filter((e) => e.categoryIds.some((c) => subtreeIds(categories, initial.id).has(c))).length : 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    if (!n) return
    if (initial) {
      await db().updateCategory(initial.id, { name: n, icon })
    } else {
      const c = await db().createCategory(universe.id, parent, { name: n, icon })
      nav(`/u/${universe.id}/c/${c.id}`)
    }
    onClose()
  }

  const move = async (dir: -1 | 1) => {
    const j = idx + dir
    if (j < 0 || j >= siblings.length) return
    const order = [...siblings]
    ;[order[idx], order[j]] = [order[j], order[idx]]
    for (const [k, c] of order.entries()) if (c.sort !== k) await db().updateCategory(c.id, { sort: k })
  }

  return (
    <Modal title={initial ? `Edit ${initial.name}` : isRoot ? 'New folder' : `New folder in ${categoryById.get(parent!)?.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {where && <p className="-mt-2 text-xs text-faint">Inside {where}</p>}
        <div>
          <label className="label" htmlFor="c-name">Name</label>
          <input id="c-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={isRoot ? 'Factions, Act One, Drafts…' : 'Goblin tribes'} />
        </div>

        <div>
          <span className="label">Icon</span>
          <IconPicker
            value={icon}
            onChange={setIcon}
            suggested={TYPE_ICONS}
            leading={
              !isRoot && (
                <button
                  type="button"
                  title="Same as parent"
                  onClick={() => setIcon('')}
                  className={`col-span-2 flex items-center justify-center gap-1 rounded-lg border text-xs ${icon === '' ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-hover'}`}
                >
                  <Icon name={inheritedIcon} className="size-3.5" /> Inherit
                </button>
              )
            }
          />
        </div>

        <div className="flex items-center gap-2 pt-1">
          {initial && (
            <>
              <button type="button" className="btn-ghost" disabled={idx <= 0} onClick={() => move(-1)} title="Move up">
                <ArrowUp className="size-4" />
              </button>
              <button type="button" className="btn-ghost" disabled={idx >= siblings.length - 1} onClick={() => move(1)} title="Move down">
                <ArrowDown className="size-4" />
              </button>
              <button type="button" className="btn-ghost hover:text-danger" onClick={() => setDeleting(true)} title="Delete folder">
                <Trash2 className="size-4" />
              </button>
            </>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!name.trim()}>{initial ? 'Save' : 'Create'}</button>
          </div>
        </div>
      </form>

      {deleting && initial && (
        <Confirm
          title={`Delete ${initial.name}?`}
          message={
            isRoot ? (
              <>
                Its subfolders move to the top level. Its {count} entries are kept: ones directly in{' '}
                <b className="text-ink">{initial.name}</b> show under Unfiled if they aren't in another folder.
              </>
            ) : (
              <>Its subfolders and entries move up one level. No entries are deleted.</>
            )
          }
          onConfirm={async () => {
            await db().deleteCategory(initial.id)
            onClose()
            nav(parent ? `/u/${universe.id}/c/${parent}` : `/u/${universe.id}`)
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </Modal>
  )
}
