import {
  Anchor,
  BookOpen,
  Building2,
  Castle,
  Crown,
  Flame,
  FlaskConical,
  Gem,
  Folder,
  Flag,
  PawPrint,
  CalendarDays,
  Star,
  Bug,
  Ship,
  Church,
  Coins,
  Hammer,
  Leaf,
  Scroll,
  Zap,
  Heart,
  Globe,
  Landmark,
  MapPin,
  Moon,
  Mountain,
  Orbit,
  Rocket,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Sword,
  Swords,
  Trees,
  User,
  Users,
  Waves,
  Wand,
  icons as lucideIcons,
  type LucideIcon,
} from 'lucide-react'

/**
 * Icons are stored by name (a string in the database). Any Lucide icon works, by its kebab-case
 * name; these short aliases are kept because older data uses them.
 */
export const ICONS: Record<string, LucideIcon> = {
  globe: Globe,
  orbit: Orbit,
  sparkles: Sparkles,
  crown: Crown,
  castle: Castle,
  mountain: Mountain,
  moon: Moon,
  sun: Sun,
  flame: Flame,
  skull: Skull,
  swords: Swords,
  rocket: Rocket,
  trees: Trees,
  waves: Waves,
  gem: Gem,
  'book-open': BookOpen,
  anchor: Anchor,
  landmark: Landmark,
  wand: Wand,
  shield: Shield,
  hammer: Hammer,
  flask: FlaskConical,
  leaf: Leaf,
  scroll: Scroll,
  zap: Zap,
  heart: Heart,
  // entry types
  user: User,
  users: Users,
  'map-pin': MapPin,
  sword: Sword,
  building: Building2,
  flag: Flag,
  folder: Folder,
  'paw-print': PawPrint,
  calendar: CalendarDays,
  star: Star,
  bug: Bug,
  ship: Ship,
  church: Church,
  coins: Coins,
}

/** Icons offered when choosing a universe icon. */
export const UNIVERSE_ICONS = [
  'globe', 'orbit', 'sparkles', 'crown', 'castle', 'mountain', 'moon', 'sun', 'flame', 'skull',
  'swords', 'rocket', 'trees', 'waves', 'gem', 'book-open', 'anchor', 'landmark', 'wand', 'shield',
]

/** Icons offered for traits. */
export const TRAIT_ICONS = [
  'sparkles', 'swords', 'sword', 'shield', 'hammer', 'gem', 'flask', 'leaf', 'scroll', 'zap', 'heart', 'flame',
  'skull', 'crown', 'wand', 'book-open', 'user', 'users', 'map-pin', 'castle',
]

/** Icons offered for entry types (sidebar sections). */
export const TYPE_ICONS = [
  'folder', 'user', 'users', 'map-pin', 'sword', 'flag', 'shield', 'crown', 'castle', 'building', 'landmark', 'church', 'ship',
  'paw-print', 'bug', 'leaf', 'gem', 'coins', 'scroll', 'book-open', 'calendar', 'star', 'zap', 'flame', 'wand',
]

const toKebab = (pascal: string) =>
  pascal.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([a-zA-Z])(\d)/g, '$1-$2').toLowerCase()
const toPascal = (kebab: string) => kebab.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('')

/** Every Lucide icon, by kebab-case name ("map-pin"), sorted. Stored icon names use these. */
export const ALL_ICON_NAMES: string[] = Object.keys(lucideIcons).map(toKebab).sort()

/** Looks up a stored icon name: our short aliases first, then the full Lucide set. */
export function iconFor(name: string): LucideIcon {
  return ICONS[name] ?? (lucideIcons as Record<string, LucideIcon>)[toPascal(name)] ?? Sparkles
}
