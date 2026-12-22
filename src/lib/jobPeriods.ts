export const MAX_CONTRACT_MONTHS = 120

export interface Period {
  from: string
  to: string
}

export const monthIndex = (iso: string): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1

export const monthKey = (index: number): string => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`

export const addMonths = (month: string, n: number): string => monthKey(monthIndex(month) + n)

export const nextMonth = (month: string): string => addMonths(month, 1)

export const lastDayOf = (month: string): string => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`

export const monthsPeriod = (first: string, last: string = first): Period => ({ from: `${first}-01`, to: lastDayOf(last) })

export const monthPeriod = (day: string): Period => monthsPeriod(day.slice(0, 7))

export const isWholeMonths = (p: Period): boolean => p.from.endsWith('-01') && lastDayOf(p.to.slice(0, 7)) === p.to

export const isSingleMonth = (p: Period): boolean => isWholeMonths(p) && p.from.slice(0, 7) === p.to.slice(0, 7)

export const spanMonths = (from: string, to: string): number => monthIndex(to) - monthIndex(from) + 1

export const spansMonths = (start?: string | null, end?: string | null): boolean => !!start && !!end && start.slice(0, 7) < end.slice(0, 7)

export function shiftPeriod(p: Period, direction: 1 | -1): Period {
  const size = spanMonths(p.from, p.to)
  if (isWholeMonths(p)) return monthsPeriod(addMonths(p.from.slice(0, 7), direction * size), addMonths(p.to.slice(0, 7), direction * size))
  return monthPeriod(direction < 0 ? addMonths(p.from.slice(0, 7), -1) : p.to)
}

export const PERIOD_PRESETS = ['thisMonth', 'lastMonth', 'lastThree', 'thisQuarter', 'thisYear', 'lastYear'] as const
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]

export function presetPeriod(preset: PeriodPreset, today: string): Period {
  const month = today.slice(0, 7)
  const year = today.slice(0, 4)
  if (preset === 'thisMonth') return monthsPeriod(month)
  if (preset === 'lastMonth') return monthsPeriod(addMonths(month, -1))
  if (preset === 'lastThree') return monthsPeriod(addMonths(month, -2), month)
  if (preset === 'thisQuarter') {
    const first = monthKey(monthIndex(month) - (monthIndex(month) % 3))
    return monthsPeriod(first, addMonths(first, 2))
  }
  if (preset === 'thisYear') return monthsPeriod(`${year}-01`, `${year}-12`)
  return monthsPeriod(addMonths(`${year}-01`, -12), addMonths(`${year}-12`, -12))
}

export interface Occurrence {
  month: string
  start: string
  end: string
  index: number
}

export function contractOccurrences(start: string, end: string, period?: Period): Occurrence[] {
  const first = monthIndex(start)
  const last = Math.min(monthIndex(end), first + MAX_CONTRACT_MONTHS - 1)
  const from = period ? Math.max(first, monthIndex(period.from)) : first
  const to = period ? Math.min(last, monthIndex(period.to)) : last
  const out: Occurrence[] = []
  for (let i = from; i <= to; i++) {
    const month = monthKey(i)
    const day = i === monthIndex(end) ? end : lastDayOf(month)
    if (period && (day < period.from || day > period.to)) continue
    out.push({ month, start: i === first ? start : `${month}-01`, end: day, index: i - first + 1 })
  }
  return out
}

export interface SeriesDates {
  repeat: boolean
  contract: boolean
  start?: string | null
  end?: string | null
}

export function becomesContract(before: SeriesDates | null, next: Omit<SeriesDates, 'contract'>): boolean {
  if (!next.repeat) return false
  if (before?.contract) return true
  const keepsRolling = !!before?.repeat && spansMonths(before.start, before.end)
  return !keepsRolling && spansMonths(next.start, next.end)
}
