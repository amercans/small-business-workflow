import { describe, expect, it } from 'vitest'
import type { Job, PricedJob } from '#/data/jobs'
import { localDay } from './day'
import { suggestedPrice } from './jobs'
import { addMonths, becomesContract, contractOccurrences, isSingleMonth, lastDayOf, MAX_CONTRACT_MONTHS, presetPeriod, shiftPeriod, spanMonths } from './jobPeriods'
import { clientGroup, filterJobs, jobKey, sortJobs, summarizeJobs, tallyJobs } from './jobStats'

describe('job periods', () => {
  it('crosses year ends and leap years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(lastDayOf('2028-02')).toBe('2028-02-29')
    expect(spanMonths('2026-11-30', '2027-02-01')).toBe(4)
  })

  it('builds every preset from the current day', () => {
    const at = (p: Parameters<typeof presetPeriod>[0], day = '2027-01-15') => Object.values(presetPeriod(p, day)).join('/')
    expect(at('thisMonth')).toBe('2027-01-01/2027-01-31')
    expect(at('lastMonth')).toBe('2026-12-01/2026-12-31')
    expect(at('lastThree')).toBe('2026-11-01/2027-01-31')
    expect(at('thisQuarter')).toBe('2027-01-01/2027-03-31')
    expect(at('thisQuarter', '2026-12-31')).toBe('2026-10-01/2026-12-31')
    expect(at('thisYear')).toBe('2027-01-01/2027-12-31')
    expect(at('lastYear')).toBe('2026-01-01/2026-12-31')
  })

  it('moves a period by its own length', () => {
    expect(shiftPeriod({ from: '2026-10-01', to: '2026-10-31' }, 1)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(shiftPeriod({ from: '2026-10-01', to: '2026-12-31' }, -1)).toEqual({ from: '2026-07-01', to: '2026-09-30' })
    expect(isSingleMonth(shiftPeriod({ from: '2026-10-05', to: '2026-10-09' }, 1))).toBe(true)
  })

  it('uses the configured time zone for the day of a timestamp', () => {
    expect(localDay('2026-10-31T22:30:00.000Z')).toBe('2026-11-01')
    expect(localDay('2026-10-31T20:30:00.000Z')).toBe('2026-10-31')
  })
})

describe('contract months', () => {
  it('counts the first and last month whatever the day', () => {
    expect(contractOccurrences('2026-10-31', '2027-01-01')).toEqual([
      { month: '2026-10', start: '2026-10-31', end: '2026-10-31', index: 1 },
      { month: '2026-11', start: '2026-11-01', end: '2026-11-30', index: 2 },
      { month: '2026-12', start: '2026-12-01', end: '2026-12-31', index: 3 },
      { month: '2027-01', start: '2027-01-01', end: '2027-01-01', index: 4 },
    ])
  })

  it('keeps the position within the whole contract and never expands past the cap', () => {
    expect(contractOccurrences('2026-10-15', '2027-03-15', { from: '2027-01-01', to: '2027-02-28' }).map((o) => [o.month, o.index])).toEqual([['2027-01', 4], ['2027-02', 5]])
    expect(contractOccurrences('2026-10-15', '2027-03-15', { from: '2027-04-01', to: '2030-01-31' })).toEqual([])
    expect(contractOccurrences('2000-01-01', '2999-12-31')).toHaveLength(MAX_CONTRACT_MONTHS)
  })

  it('only new multi-month repeats become contracts', () => {
    const long = { start: '2026-10-01', end: '2026-12-31' }, short = { start: '2026-10-01', end: '2026-10-31' }
    expect(becomesContract(null, { repeat: true, ...long })).toBe(true)
    expect(becomesContract(null, { repeat: true, ...short })).toBe(false)
    expect(becomesContract(null, { repeat: false, ...long })).toBe(false)
    expect(becomesContract({ repeat: true, contract: false, ...long }, { repeat: true, ...long })).toBe(false)
    expect(becomesContract({ repeat: true, contract: false, ...short }, { repeat: true, ...long })).toBe(true)
    expect(becomesContract({ repeat: true, contract: true, ...long }, { repeat: true, ...short })).toBe(true)
  })
})

describe('job statistics', () => {
  const job = (over: Partial<PricedJob>): PricedJob => ({
    id: 'a', client: 'Harbor Books', title: 'Newsletter', unit: null, kind: 'design', status: 'done', start: null, end: '2026-10-10', note: null,
    createdAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z', version: 1, amount: 100, notBillable: false, ...over,
  })
  const rows = [
    job({ id: 'a', amount: 0.1 }),
    job({ id: 'b', client: 'Harbor Books Online', parent: 'Harbor Books', title: 'Catalogue', amount: 0.2 }),
    job({ id: 'c', client: 'Pine Bakery', kind: 'support', amount: null, end: '2026-11-02' }),
    job({ id: 'd', client: 'Pine Bakery', amount: null, notBillable: true, items: [{ id: 'i', title: 'Şablon kapağı', unit: null }] }),
  ]

  it('matches a parent with its clients and folds Turkish letters', () => {
    const ids = (f: Parameters<typeof filterJobs>[1]) => filterJobs(rows, f).map((j) => j.id).join('')
    expect(ids({ client: 'Harbor Books' })).toBe('ab')
    expect(ids({ client: 'Harbor Books Online' })).toBe('b')
    expect(ids({ q: '  SABLON KAPAGI ' })).toBe('d')
    expect(ids({ q: 'harbor', kind: 'design' })).toBe('ab')
    expect(ids({ noAmount: true })).toBe('c')
    expect(rows.map(clientGroup)).toEqual(['Harbor Books', 'Harbor Books', 'Pine Bakery', 'Pine Bakery'])
  })

  it('adds up in minor units, and parents, clients and months all reach the same total', () => {
    const s = summarizeJobs(rows, 'en')
    expect(s).toMatchObject({ jobs: 4, amount: 0.3, missing: 1, notBillable: 1, undated: 0 })
    expect(tallyJobs(rows)).toEqual({ jobs: 4, amount: 0.3, missing: 1, notBillable: 1 })
    expect(s.groups.map((g) => [g.name, g.jobs, g.amount, g.clients.length])).toEqual([['Harbor Books', 2, 0.3, 2], ['Pine Bakery', 2, 0, 1]])
    expect(s.groups[1].months['2026-11']).toEqual({ jobs: 1, amount: 0, missing: 1, notBillable: 0 })
    expect(s.months.map((m) => [m.month, m.jobs])).toEqual([['2026-10', 3], ['2026-11', 1]])
  })

  it('gives each contract month its own key and sorts it by month', () => {
    const months: Job[] = contractOccurrences('2026-10-05', '2026-12-05').map((occurrence) => job({ id: 'x', occurrence }))
    expect(sortJobs(months, 'dateDesc').map(jobKey)).toEqual(['x:2026-12', 'x:2026-11', 'x:2026-10'])
  })

  it('rounds suggested prices to the cent', () => {
    expect(suggestedPrice(1000, 1.5)).toBe(1500)
    expect(suggestedPrice(0.33, 2.5)).toBe(0.83)
    expect(suggestedPrice(19.99, 3)).toBe(59.97)
  })
})
