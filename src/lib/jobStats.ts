import type { Job, PricedJob } from '#/data/jobs'
import { localDay } from './day'
import { foldJobText } from './jobs'

export interface JobFilter {
  q?: string
  client?: string | null
  kind?: string | null
  noAmount?: boolean
}

export type JobSort = 'dateAsc' | 'dateDesc' | 'amountAsc' | 'amountDesc'

export interface Tally {
  jobs: number
  amount: number
  missing: number
  notBillable: number
}

export interface ClientRow extends Tally {
  client: string
  parent?: string
  months: Record<string, Tally>
}

export interface ClientGroup extends Tally {
  name: string
  clients: ClientRow[]
  months: Record<string, Tally>
}

export interface JobsTotals extends Tally {
  undated: number
  firms: ClientRow[]
  groups: ClientGroup[]
  months: (Tally & { month: string })[]
}

const priced = (j: Job): Partial<PricedJob> => j as PricedJob

export const jobDay = (j: Job): string => j.occurrence?.end ?? j.end ?? localDay(j.createdAt)
export const jobMonth = (j: Job): string => j.occurrence?.month ?? jobDay(j).slice(0, 7)
export const jobKey = (j: Job): string => (j.occurrence ? `${j.id}:${j.occurrence.month}` : j.id)
export const clientGroup = (j: Job): string => j.parent ?? j.client
export const isMissing = (j: Job): boolean => 'amount' in j && !priced(j).notBillable && priced(j).amount == null
const minor = (j: Job): number => (priced(j).notBillable ? 0 : Math.round((priced(j).amount ?? 0) * 100))

export function filterJobs<T extends Job>(jobs: T[], f: JobFilter): T[] {
  const needle = foldJobText(f.q?.trim() ?? '')
  return jobs.filter(
    (j) =>
      (!f.client || j.client === f.client || j.parent === f.client) &&
      (!f.kind || j.kind === f.kind) &&
      (!f.noAmount || isMissing(j)) &&
      (!needle || foldJobText([j.title, j.client, j.parent ?? '', j.unit ?? '', j.note ?? '', ...(j.items ?? []).flatMap((i) => [i.title, i.unit ?? ''])].join(' ')).includes(needle)),
  )
}

export function sortJobs<T extends Job>(jobs: T[], sort: JobSort): T[] {
  const direction = sort.endsWith('Asc') ? 1 : -1
  return [...jobs].sort((a, b) => {
    const tie = a.id.localeCompare(b.id)
    if (sort.startsWith('amount')) {
      const av = priced(a).notBillable ? null : priced(a).amount
      const bv = priced(b).notBillable ? null : priced(b).amount
      if (av == null || bv == null) return av == null && bv == null ? tie || jobMonth(a).localeCompare(jobMonth(b)) : av == null ? 1 : -1
      return direction * (av - bv) || tie || jobMonth(a).localeCompare(jobMonth(b))
    }
    return direction * jobDay(a).localeCompare(jobDay(b)) || b.createdAt.localeCompare(a.createdAt) || tie
  })
}

const tally = (): Tally => ({ jobs: 0, amount: 0, missing: 0, notBillable: 0 })

function add(to: Tally, j: Job): void {
  to.jobs++
  if (priced(j).notBillable) to.notBillable++
  else if (isMissing(j)) to.missing++
  to.amount += minor(j)
}

const scaled = <T extends Tally>(v: T): T => ({ ...v, amount: v.amount / 100 })
const scaledMonths = (months: Record<string, Tally>) => Object.fromEntries(Object.entries(months).map(([k, v]) => [k, scaled(v)]))

export function tallyJobs(jobs: Job[]): Tally {
  const total = tally()
  for (const j of jobs) add(total, j)
  return scaled(total)
}

export function summarizeJobs(jobs: Job[], locale = 'tr'): JobsTotals {
  const total = tally()
  const months = new Map<string, Tally & { month: string }>()
  const firms = new Map<string, ClientRow>()
  const groups = new Map<string, ClientGroup>()
  let undated = 0
  for (const j of jobs) {
    const month = jobMonth(j)
    const name = clientGroup(j)
    const firm = firms.get(j.client) ?? { ...tally(), client: j.client, ...(j.parent ? { parent: j.parent } : {}), months: {} }
    const group = groups.get(name) ?? { ...tally(), name, clients: [], months: {} }
    const inMonth = months.get(month) ?? { ...tally(), month }
    if (!firms.has(j.client)) group.clients.push(firm)
    firms.set(j.client, firm)
    groups.set(name, group)
    months.set(month, inMonth)
    for (const target of [total, inMonth, firm, group, (firm.months[month] ??= tally()), (group.months[month] ??= tally())]) add(target, j)
    if (!j.end) undated++
  }
  const byAmount = (a: Tally, b: Tally) => b.amount - a.amount
  const finish = (f: ClientRow): ClientRow => ({ ...scaled(f), months: scaledMonths(f.months) })
  const orderedClients = (list: ClientRow[]) => list.map(finish).sort((a, b) => byAmount(a, b) || a.client.localeCompare(b.client, locale))
  return {
    ...scaled(total),
    undated,
    firms: orderedClients([...firms.values()]),
    groups: [...groups.values()]
      .map((g) => ({ ...scaled(g), clients: orderedClients(g.clients), months: scaledMonths(g.months) }))
      .sort((a, b) => byAmount(a, b) || a.name.localeCompare(b.name, locale)),
    months: [...months.values()].map(scaled).sort((a, b) => a.month.localeCompare(b.month)),
  }
}
