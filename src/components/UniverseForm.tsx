import { useState } from 'react'
import type { Universe } from '../data'
import { UNIVERSE_ICONS } from '../icons'
import IconPicker from './IconPicker'
import { Modal } from './ui'

export default function UniverseForm({
  initial,
  onSave,
  onClose,
}: {
  initial?: Universe
  onSave: (v: { name: string; description: string; icon: string }) => void
  onClose: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [icon, setIcon] = useState(initial?.icon ?? 'globe')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    onSave({ name: name.trim(), description: description.trim(), icon })
    onClose()
  }

  return (
    <Modal title={initial ? 'Edit universe' : 'New universe'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="u-name">Name</label>
          <input id="u-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ascendancy" />
        </div>
        <div>
          <label className="label" htmlFor="u-desc">Description</label>
          <textarea
            id="u-desc"
            className="input min-h-20"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A one-line pitch for this world"
          />
        </div>
        <div>
          <span className="label">Icon</span>
          <IconPicker value={icon} onChange={setIcon} suggested={UNIVERSE_ICONS} />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!name.trim()}>{initial ? 'Save' : 'Create universe'}</button>
        </div>
      </form>
    </Modal>
  )
}
