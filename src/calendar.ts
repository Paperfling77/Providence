/**
 * In-world calendars. A moment in time is stored as a single number: minutes since the start of
 * year 0 (negative = before year 0). The calendar turns that into "14 Frostfall 312, 09:30" and back.
 */

export interface Month {
  name: string
  days: number
}

export interface Calendar {
  months: Month[]
  hoursPerDay: number
  minutesPerHour: number
  /** Shown after positive years, e.g. "AE" → "312 AE". */
  yearLabel: string
  /** Shown after years before year 0, e.g. "BE" → "40 BE". Empty = a minus sign. */
  beforeLabel: string
}

export const DEFAULT_CALENDAR: Calendar = {
  months: [
    { name: 'January', days: 31 },
    { name: 'February', days: 28 },
    { name: 'March', days: 31 },
    { name: 'April', days: 30 },
    { name: 'May', days: 31 },
    { name: 'June', days: 30 },
    { name: 'July', days: 31 },
    { name: 'August', days: 31 },
    { name: 'September', days: 30 },
    { name: 'October', days: 31 },
    { name: 'November', days: 30 },
    { name: 'December', days: 31 },
  ],
  hoursPerDay: 24,
  minutesPerHour: 60,
  yearLabel: '',
  beforeLabel: '',
}

export interface DateParts {
  year: number
  month: number // 0-based
  day: number // 1-based
  hour: number
  minute: number
}

export function normalize(c: Partial<Calendar> | null | undefined): Calendar {
  const months = (c?.months ?? []).filter((m) => m && m.name && m.days > 0)
  return {
    months: months.length ? months : DEFAULT_CALENDAR.months,
    hoursPerDay: Math.max(1, Math.round(c?.hoursPerDay ?? 24)),
    minutesPerHour: Math.max(1, Math.round(c?.minutesPerHour ?? 60)),
    yearLabel: c?.yearLabel ?? '',
    beforeLabel: c?.beforeLabel ?? '',
  }
}

export const minutesPerDay = (c: Calendar) => c.hoursPerDay * c.minutesPerHour
export const daysPerYear = (c: Calendar) => c.months.reduce((n, m) => n + m.days, 0)
export const minutesPerYear = (c: Calendar) => daysPerYear(c) * minutesPerDay(c)

/** Minutes from the start of the year to the start of a month. */
function monthOffset(c: Calendar, month: number) {
  let days = 0
  for (let i = 0; i < month; i++) days += c.months[i].days
  return days * minutesPerDay(c)
}

export function toTicks(c: Calendar, p: Partial<DateParts>): number {
  const month = Math.min(Math.max(0, p.month ?? 0), c.months.length - 1)
  const day = Math.min(Math.max(1, p.day ?? 1), c.months[month].days)
  return (
    (p.year ?? 0) * minutesPerYear(c) +
    monthOffset(c, month) +
    (day - 1) * minutesPerDay(c) +
    (p.hour ?? 0) * c.minutesPerHour +
    (p.minute ?? 0)
  )
}

export function fromTicks(c: Calendar, t: number): DateParts {
  const mpy = minutesPerYear(c)
  const year = Math.floor(t / mpy)
  let rem = t - year * mpy
  const mpd = minutesPerDay(c)
  let dayOfYear = Math.floor(rem / mpd)
  rem -= dayOfYear * mpd
  let month = 0
  while (month < c.months.length - 1 && dayOfYear >= c.months[month].days) {
    dayOfYear -= c.months[month].days
    month++
  }
  const hour = Math.floor(rem / c.minutesPerHour)
  const minute = Math.floor(rem - hour * c.minutesPerHour)
  return { year, month, day: dayOfYear + 1, hour, minute }
}

export function yearText(c: Calendar, year: number) {
  if (year < 0 && c.beforeLabel) return `${-year} ${c.beforeLabel}`
  return c.yearLabel ? `${year} ${c.yearLabel}` : String(year)
}

export type Precision = 'year' | 'month' | 'day' | 'time'

const pad = (n: number) => String(n).padStart(2, '0')

export function formatDate(c: Calendar, t: number, precision: Precision = 'day') {
  const p = fromTicks(c, t)
  const y = yearText(c, p.year)
  const m = c.months[p.month].name
  if (precision === 'year') return y
  if (precision === 'month') return `${m} ${y}`
  const d = `${p.day} ${m} ${y}`
  return precision === 'time' ? `${d}, ${pad(p.hour)}:${pad(p.minute)}` : d
}

/** The coarsest precision that still shows this moment exactly (start of a year → "year"). */
export function naturalPrecision(c: Calendar, t: number): Precision {
  const p = fromTicks(c, t)
  if (p.hour || p.minute) return 'time'
  if (p.day > 1) return 'day'
  if (p.month > 0) return 'month'
  return 'year'
}

// ---- ruler ticks ----

export interface Tick {
  t: number
  label: string
  major: boolean
}

/**
 * Ruler marks between t0 and t1 for a zoom level, so neighbouring labels are at least
 * `minPx` apart. Works for any calendar (uneven months included).
 */
export function rulerTicks(c: Calendar, t0: number, t1: number, pxPerMinute: number, minPx = 90): Tick[] {
  const mpd = minutesPerDay(c)
  const mpy = minutesPerYear(c)
  const avgMonth = mpy / c.months.length
  const fits = (minutes: number) => minutes * pxPerMinute >= minPx
  const out: Tick[] = []
  const LIMIT = 400

  // Years (and multiples) when even a month is too narrow.
  if (!fits(avgMonth)) {
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9]
    const step = steps.find((s) => fits(s * mpy)) ?? 1e9
    const y0 = Math.floor(Math.floor(t0 / mpy) / step) * step
    for (let y = y0; y * mpy <= t1 && out.length < LIMIT; y += step) {
      out.push({ t: y * mpy, label: yearText(c, y), major: y % (step * 5) === 0 || step >= 1000 })
    }
    return out
  }
  // Months.
  if (!fits(mpd)) {
    const y0 = Math.floor(t0 / mpy)
    for (let y = y0; y * mpy <= t1 && out.length < LIMIT; y++) {
      for (let m = 0; m < c.months.length; m++) {
        const t = toTicks(c, { year: y, month: m })
        if (t < t0 - avgMonth || t > t1) continue
        out.push({ t, label: m === 0 ? yearText(c, y) : c.months[m].name, major: m === 0 })
      }
    }
    return out
  }
  // Days (every 1, 2, 5 or 10 days, restarting each month).
  if (!fits(c.minutesPerHour)) {
    const step = [1, 2, 5, 10].find((s) => fits(s * mpd)) ?? 10
    let t = Math.floor(t0 / mpd) * mpd
    while (t <= t1 && out.length < LIMIT) {
      const p = fromTicks(c, t)
      if (p.day === 1 || (p.day - 1) % step === 0) {
        out.push({ t, label: p.day === 1 ? `${c.months[p.month].name} ${yearText(c, p.year)}` : String(p.day), major: p.day === 1 })
      }
      t += mpd
    }
    return out
  }
  // Hours and minutes.
  const steps = [1, 5, 10, 15, 30].map((m) => m).concat([1, 2, 3, 6, 12].map((h) => h * c.minutesPerHour))
  const step = steps.find((s) => fits(s)) ?? c.minutesPerHour
  let t = Math.floor(t0 / step) * step
  while (t <= t1 && out.length < LIMIT) {
    const p = fromTicks(c, t)
    const startOfDay = p.hour === 0 && p.minute === 0
    out.push({ t, label: startOfDay ? `${p.day} ${c.months[p.month].name}` : `${pad(p.hour)}:${pad(p.minute)}`, major: startOfDay })
    t += step
  }
  return out
}
