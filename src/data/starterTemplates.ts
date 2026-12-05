import type { FieldKind } from './types'

/**
 * Traits and categories every universe starts with. They are ordinary data afterwards:
 * edit, rename or delete them on the Templates page.
 */

export interface StarterField {
  name: string
  kind: FieldKind
  unit?: string
  choices?: string[]
  multiple?: boolean
  /** Key of a starter template ("location") to limit entry picks to. */
  refTemplate?: string
}

export interface StarterTrait {
  key: string
  name: string
  icon: string
  color?: string
  description: string
  layout?: 'document'
  place?: boolean
  fields: StarterField[]
}

export const STARTER_TRAITS: StarterTrait[] = [
  {
    key: 'character',
    color: '#14b8a6',
    name: 'Character',
    icon: 'user',
    description: 'People and creatures with a story.',
    fields: [
      { name: 'Aliases', kind: 'text', multiple: true },
      { name: 'Species', kind: 'text' },
      { name: 'Age', kind: 'number' },
      { name: 'Status', kind: 'select', choices: ['Alive', 'Dead', 'Missing', 'Unknown'] },
      { name: 'Home', kind: 'location' },
    ],
  },
  {
    key: 'location',
    place: true,
    color: '#d946ef',
    name: 'Location',
    icon: 'map-pin',
    description: 'Places, from continents down to single rooms.',
    fields: [
      { name: 'Kind', kind: 'select', choices: ['World', 'Continent', 'Region', 'Kingdom', 'City', 'Town', 'Village', 'Landmark', 'Dungeon', 'Building'] },
      { name: 'Population', kind: 'number' },
      { name: 'Ruler', kind: 'entry', refTemplate: 'character' },
      { name: 'Climate', kind: 'text' },
    ],
  },
  {
    key: 'item',
    color: '#84cc16',
    name: 'Item',
    icon: 'sword',
    description: 'Objects that can be owned, found or used.',
    fields: [
      { name: 'Rarity', kind: 'select', choices: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'] },
      { name: 'Value', kind: 'number' },
      { name: 'Weight', kind: 'number', unit: 'kg' },
    ],
  },
  {
    key: 'weapon',
    color: '#ef4444',
    name: 'Weapon',
    icon: 'swords',
    description: 'Combat stats for anything used to attack.',
    fields: [
      { name: 'Damage', kind: 'number' },
      { name: 'Attack speed', kind: 'number', unit: '/s' },
      { name: 'Range', kind: 'number', unit: 'm' },
      { name: 'Damage type', kind: 'select', choices: ['Slashing', 'Piercing', 'Blunt', 'Fire', 'Ice', 'Lightning', 'Magic'] },
    ],
  },
  {
    key: 'armor',
    color: '#3b82f6',
    name: 'Armor',
    icon: 'shield',
    description: 'Protective gear.',
    fields: [
      { name: 'Defense', kind: 'number' },
      { name: 'Slot', kind: 'select', choices: ['Head', 'Chest', 'Hands', 'Legs', 'Feet', 'Shield', 'Accessory'] },
      { name: 'Weight', kind: 'number', unit: 'kg' },
    ],
  },
  {
    key: 'craftable',
    color: '#f59e0b',
    name: 'Craftable',
    icon: 'hammer',
    description: 'Made from other items. Ingredients show “Used in” on each ingredient.',
    fields: [
      { name: 'Ingredients', kind: 'ingredients' },
      { name: 'Crafting station', kind: 'entry' },
      { name: 'Output quantity', kind: 'number' },
    ],
  },
  {
    key: 'material',
    color: '#a855f7',
    name: 'Material',
    icon: 'gem',
    description: 'Raw or refined resources.',
    fields: [
      { name: 'Rarity', kind: 'select', choices: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'] },
      { name: 'Source', kind: 'text' },
      { name: 'Stack size', kind: 'number' },
    ],
  },
  {
    key: 'document',
    color: '#64748b',
    name: 'Document',
    icon: 'scroll-text',
    description: 'Long-form writing: lore, history, narrative. Link entries with @ and add images in the text.',
    layout: 'document',
    fields: [],
  },
]

export interface StarterCategory {
  name: string
  singular?: string
  icon?: string
  template?: string // StarterTrait key: default entry type
  children?: StarterCategory[]
}

/** The category tree; top-level entries are the sidebar sections. */
export const STARTER_CATEGORIES: StarterCategory[] = [
  { name: 'Characters', singular: 'Character', icon: 'user', template: 'character' },
  { name: 'Locations', singular: 'Location', icon: 'map-pin', template: 'location' },
  {
    name: 'Items',
    singular: 'Item',
    icon: 'sword',
    template: 'item',
    children: [
      { name: 'Weapons', singular: 'Weapon', template: 'weapon', children: [{ name: 'Swords', singular: 'Sword' }, { name: 'Axes', singular: 'Axe' }, { name: 'Bows', singular: 'Bow' }, { name: 'Staves', singular: 'Staff' }] },
      { name: 'Armor', singular: 'Armor', template: 'armor', children: [{ name: 'Helmets', singular: 'Helmet' }, { name: 'Chestplates', singular: 'Chestplate' }, { name: 'Boots', singular: 'Boots' }, { name: 'Shields', singular: 'Shield' }] },
      { name: 'Materials', singular: 'Material', template: 'material', children: [{ name: 'Metals', singular: 'Metal' }, { name: 'Woods', singular: 'Wood' }, { name: 'Gems', singular: 'Gem' }] },
      { name: 'Consumables', singular: 'Consumable' },
    ],
  },
]
