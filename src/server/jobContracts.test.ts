import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import type { JobQuery } from '#/data/jobs'
import { filterJobs, summarizeJobs } from '#/lib/jobStats'
import { seriesGuard } from './services/jobSeries'
import { exportJobs } from './services/jobExports'
import { materializeRecurringJobs } from './services/jobRecurrence'
import { archiveJob, jobsSummary, listJobs, saveClientPreference, saveJob, saveJobAmount } from './services/jobs'
import * as reports from './services/reports'
import * as requests from './services/requests'
import { purchaseInput, setup } from './testkit'

const contract = (over: Record<string, unknown> = {}) => ({ client: 'Harbor Books', title: 'Monthly newsletter', kind: 'design', start: '2026-10-12', end: '2027-01-05', repeatMonthly: true, ...over })
const created = (r: Awaited<ReturnType<typeof saveJob>>) => { if (!r.ok) throw new Error(r.error); return r.id }
const flagged = (s: ReturnType<typeof setup>) => ({ ...s.ctx('employeeA'), user: { ...s.users.employeeA, canManageJobs: true } })
const month = (m: string) => ({ from: `${m}-01`, to: m === '2027-02' ? '2027-02-28' : m === '2026-11' ? '2026-11-30' : `${m}-31` })
const count = (s: ReturnType<typeof setup>) => (s.db.raw.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n

describe('monthly contracts', () => {
  it('appears once in every month it covers, with one stored row, and stops after the end month', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: contract(), money: { amount: 250 } }))
    for (const [m, n] of [['2026-09', 0], ['2026-10', 1], ['2026-11', 1], ['2026-12', 1], ['2027-01', 1], ['2027-02', 0]] as const) expect((await listJobs(c, m === '2026-09' ? { from: '2026-09-01', to: '2026-09-30' } : month(m))).jobs.length, m).toBe(n)
    const january = (await listJobs(c, month('2027-01'))).jobs[0]
    expect(january).toMatchObject({ id, contract: { from: '2026-10', to: '2027-01', months: 4 }, occurrence: { month: '2027-01', index: 4, end: '2027-01-05' }, start: '2026-10-12', end: '2027-01-05' })
    for (const m of ['2026-11', '2026-12', '2027-01', '2027-02']) await materializeRecurringJobs(s.db, `${m}-01`, m)
    expect(count(s)).toBe(1)
    expect(await jobsSummary(c, { from: '2026-10-01', to: '2027-02-28' })).toMatchObject({ jobs: 4, amount: 1000, months: [{ month: '2026-10', amount: 250 }, { month: '2026-11' }, { month: '2026-12' }, { month: '2027-01' }] })
    expect((await listJobs(c, { allMonths: true })).jobs).toHaveLength(4)
  })

  it('counts a month only when its last contract day is inside a partial range', async () => {
    const s = setup(), c = s.ctx('manager')
    await saveJob(c, { job: contract() })
    const months = async (q: JobQuery) => (await listJobs(c, { ...q, sort: 'dateAsc' })).jobs.map((j) => j.occurrence?.month)
    expect(await months({ from: '2026-10-15', to: '2026-11-15' })).toEqual(['2026-10'])
    expect(await months({ from: '2027-01-01', to: '2027-01-05' })).toEqual(['2027-01'])
    expect(await months({ from: '2027-01-06', to: '2027-01-31' })).toEqual([])
  })

  it('rejects contracts longer than ten years or without both dates', async () => {
    const s = setup(), c = s.ctx('manager')
    expect(await saveJob(c, { job: contract({ start: '2026-01-01', end: '2036-01-01' }) })).toMatchObject({ ok: false, fieldErrors: { end: expect.any(String) } })
    const id = created(await saveJob(c, { job: contract({ start: '2026-01-01', end: '2035-12-31' }) }))
    expect((await listJobs(c, { allMonths: true })).jobs).toHaveLength(120)
    expect(await saveJob(c, { job: contract({ id, version: 1, end: '' }) })).toMatchObject({ ok: false, fieldErrors: { 'job.end': expect.any(String) } })
    expect(() => s.db.raw.prepare(`UPDATE jobs SET end_date = '2036-01-01'`).run()).toThrow(/CHECK/)
  })

  it('stays a contract when shortened to one month and becomes one job when the repeat is removed', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: contract(), money: { amount: 250 } }))
    expect(await saveJob(c, { job: contract({ id, version: 1, end: '2026-10-31' }), money: { amount: 250 } })).toMatchObject({ ok: true })
    expect((await listJobs(c, { allMonths: true })).jobs).toMatchObject([{ contract: { months: 1 }, amount: 250 }])
    await materializeRecurringJobs(s.db, '2026-11-01', '2026-11')
    expect(count(s)).toBe(1)
    expect(await saveJob(c, { job: contract({ id, version: 2, repeatMonthly: false }), money: { amount: 250 } })).toMatchObject({ ok: true })
    const all = (await listJobs(c, { allMonths: true })).jobs
    expect(all).toHaveLength(1)
    expect(all[0].contract).toBeUndefined()
  })

  it('keeps an existing rolling repeat rolling, even when its dates cover two months', async () => {
    const s = setup(), c = s.ctx('manager'), by = s.users.manager.id, id = 'R'.padEnd(26, '0')
    s.db.raw.prepare(`INSERT INTO jobs (id, client, title, kind, status, start_date, end_date, repeat_monthly, repeat_from, created_by, updated_by) VALUES (?, 'Pine Bakery', 'Site care', 'support', 'done', '2026-09-20', '2026-10-05', 1, '2026-11', ?, ?)`).run(id, by, by)
    expect((await listJobs(c, month('2026-10'))).jobs[0].contract).toBeUndefined()
    expect(await saveJob(c, { job: { id, version: 1, client: 'Pine Bakery', title: 'Site care', kind: 'support', start: '2026-09-20', end: '2026-10-05', note: 'Edited', repeatMonthly: true } })).toMatchObject({ ok: true })
    expect(s.db.raw.prepare('SELECT contract, repeat_from FROM jobs WHERE id = ?').get(id)).toEqual({ contract: 0, repeat_from: '2026-11' })
    await materializeRecurringJobs(s.db, '2026-10-21', '2026-12')
    expect(s.db.raw.prepare(`SELECT start_date, end_date FROM jobs WHERE occurrence_month = '2026-12'`).get()).toEqual({ start_date: '2026-11-20', end_date: '2026-12-05' })
  })

  it('refuses overlapping series of the same job but allows back-to-back and unrelated ones', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: contract() }))
    expect(await saveJob(c, { job: contract({ client: 'HARBOR BOOKS', start: '2027-01-20', end: '2027-04-30' }) })).toMatchObject({ ok: false, fieldErrors: { 'job.start': expect.any(String) } })
    expect(await saveJob(c, { job: contract({ start: '2026-12-01', end: '2026-12-31' }) })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: contract({ start: '2027-02-01', end: '2027-04-30' }) })).toMatchObject({ ok: true })
    expect(await saveJob(c, { job: contract({ unit: 'Online shop' }) })).toMatchObject({ ok: true })
    expect(await saveJob(c, { job: contract({ start: '2026-11-01', end: '2026-11-30', repeatMonthly: false }) })).toMatchObject({ ok: true })
    expect(await saveJob(c, { job: contract({ id, version: 1, end: '2027-02-05' }) })).toMatchObject({ ok: false })
    expect(await archiveJob(c, { id, version: 1 })).toEqual({ ok: true })
    expect((await listJobs(c, { allMonths: true })).jobs.filter((j) => j.id === id)).toEqual([])
    expect(await saveJob(c, { job: contract() })).toMatchObject({ ok: true })
  })

  it('checks the overlap again inside the transaction', async () => {
    const s = setup(), c = s.ctx('manager')
    const same = await Promise.all([saveJob(c, { job: contract() }), saveJob(c, { job: contract() })])
    expect(same.filter((r) => r.ok)).toHaveLength(1)
    const guard = seriesGuard(s.db, { id: 'N'.padEnd(26, '0'), client: 'Harbor Books', title: 'Monthly newsletter', unit: null, contract: { first: '2027-01', last: '2027-03' }, rollingFrom: null })
    await expect(s.db.batch(guard)).rejects.toThrow()
  })

  it('turns a rolling repeat into a contract only where no generated copy exists', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: contract({ start: '2026-10-01', end: '2026-10-31' }) }))
    expect(count(s)).toBe(2)
    expect(await saveJob(c, { job: contract({ id, version: 1, start: '2026-10-01', end: '2026-12-31' }) })).toMatchObject({ ok: false })
    const copy = s.db.raw.prepare('SELECT id, version FROM jobs WHERE recurrence_source_id = ?').get(id) as { id: string; version: number }
    expect(await archiveJob(c, copy)).toEqual({ ok: true })
    expect(await saveJob(c, { job: contract({ id, version: 1, start: '2026-10-01', end: '2026-12-31' }) })).toMatchObject({ ok: true })
    expect((await listJobs(c, { allMonths: true })).jobs).toHaveLength(3)
  })

  it('stops a job editor without money access from changing the months of a priced contract', async () => {
    const s = setup(), c = s.ctx('manager'), e = flagged(s)
    const id = created(await saveJob(c, { job: contract(), money: { amount: 250 } }))
    expect(await saveJob(e, { job: contract({ id, version: 1, end: '2027-03-31' }) })).toMatchObject({ ok: false, fieldErrors: { 'job.end': expect.any(String) } })
    expect(await saveJob(e, { job: contract({ id, version: 1, repeatMonthly: false }) })).toMatchObject({ ok: false })
    expect(await saveJob(e, { job: contract({ id, version: 1, note: 'Send on Mondays' }) })).toMatchObject({ ok: true })
    expect(await saveJobAmount(c, { id, version: 2, amount: 300 })).toEqual({ ok: true })
    expect(await jobsSummary(c, { allMonths: true })).toMatchObject({ jobs: 4, amount: 1200 })
  })
})

describe('parent clients', () => {
  it('groups clients one level deep and is readable without money access', async () => {
    const s = setup(), c = s.ctx('manager')
    await saveJob(c, { job: contract({ client: 'Harbor Books Online' }), money: { amount: 10 } })
    await saveJob(c, { job: contract(), money: { amount: 5 } })
    expect(await saveClientPreference(c, { client: 'Harbor Books Online', parent: ' harbor  books ', notBillable: false, version: 0 })).toEqual({ ok: true })
    expect((await listJobs(s.ctx('employeeB'), month('2026-10'))).jobs.find((j) => j.client === 'Harbor Books Online')?.parent).toBe('Harbor Books')
    expect((await listJobs(c, { ...month('2026-10'), client: 'Harbor Books' })).jobs).toHaveLength(2)
    expect((await jobsSummary(c, month('2026-10'))).groups).toMatchObject([{ name: 'Harbor Books', jobs: 2, amount: 15 }])
    const set = (client: string, parent: string | null, version = 0) => saveClientPreference(c, { client, parent, notBillable: false, version })
    expect(await set('Harbor Books', 'HARBOR BOOKS')).toMatchObject({ ok: false, fieldErrors: { parent: expect.any(String) } })
    expect(await set('Harbor Books', 'Pine Bakery')).toMatchObject({ ok: false })
    expect(await set('Harbor Books Kids', 'Harbor Books Online')).toMatchObject({ ok: false })
    expect(await saveClientPreference(c, { client: 'Harbor Books Online', notBillable: true, version: 1 })).toEqual({ ok: true })
    expect((await listJobs(c, month('2026-10'))).jobs.some((j) => j.parent)).toBe(true)
    expect(await set('Harbor Books Online', null, 2)).toEqual({ ok: true })
    expect((await listJobs(c, month('2026-10'))).jobs.some((j) => j.parent)).toBe(false)
    await expect(saveClientPreference(flagged(s), { client: 'Harbor Books', parent: null, notBillable: false, version: 0 })).rejects.toMatchObject({ status: 403 })
  })
})

describe('exports', () => {
  it('contain exactly the rows the list shows for the same filters', async () => {
    const s = setup(), c = s.ctx('manager')
    await saveJob(c, { job: contract(), money: { amount: 250 } })
    await saveJob(c, { job: contract({ client: 'Pine Bakery', title: 'Menu board', kind: 'project', start: '2026-11-03', end: '2026-11-20', repeatMonthly: false }), money: { amount: 90 } })
    await saveJob(c, { job: contract({ client: 'Pine Bakery', title: 'Shop sign', start: '2026-11-03', end: '2026-11-20', repeatMonthly: false }) })
    const range = { from: '2026-10-01', to: '2026-12-31' }
    const everything = await listJobs(c, range)
    for (const filter of [{}, { client: 'Pine Bakery' }, { q: 'newsletter' }, { kind: 'design', noAmount: true }]) {
      const shown = filterJobs(everything.jobs, filter)
      expect(await jobsSummary(c, { ...range, ...filter })).toMatchObject(summarizeJobs(shown, 'tr'))
      const { bytes, filename } = await exportJobs(c, { ...range, ...filter }, 'xlsx')
      expect(filename).toBe('jobs-2026-10_2026-12.xlsx')
      const sheet = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml'])
      expect(sheet.match(/<row /g), JSON.stringify(filter)).toHaveLength(shown.length + 1)
    }
    const word = strFromU8(unzipSync((await exportJobs(c, { ...range, client: 'Pine Bakery' }, 'docx')).bytes)['word/document.xml'])
    expect(word).toContain('Menu board')
    expect(word).not.toContain('Monthly newsletter')
    expect((await exportJobs(c, month('2026-10'), 'docx')).filename).toBe('jobs-2026-10.docx')
    expect((await exportJobs(c, { allMonths: true }, 'xlsx')).filename).toBe('jobs-all.xlsx')
    await expect(exportJobs(flagged(s), range, 'xlsx')).rejects.toMatchObject({ status: 403 })
  })
})

describe('report dates', () => {
  it('put a purchase sent just after local midnight in the new month', async () => {
    const s = setup()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-31T22:30:00.000Z') })
    const r = await requests.submitPurchase(s.ctx('employeeA'), purchaseInput()).finally(() => vi.useRealTimers())
    expect(r.ok).toBe(true)
    expect((await reports.purchaseTravelReport(s.ctx('approver'), '2026-10')).purchases).toEqual([])
    expect((await reports.purchaseTravelReport(s.ctx('approver'), '2026-11')).purchases).toMatchObject([{ date: '2026-11-01' }])
  })
})

describe('upgrade from 0.2', () => {
  it('adds the new columns without changing any existing job', () => {
    const dir = join(import.meta.dirname, '../../migrations')
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys = ON')
    const run = (f: string) => db.exec(readFileSync(join(dir, f), 'utf8'))
    files.filter((f) => f < '0004').forEach(run)
    const by = 'U'.padEnd(26, '0')
    db.prepare(`INSERT INTO users (id, email, full_name, display_name, role) VALUES (?, 'demo@example.com', 'Demo', 'Demo', 'manager')`).run(by)
    const add = db.prepare(`INSERT INTO jobs (id, client, title, kind, status, start_date, end_date, amount_minor, repeat_monthly, repeat_from, created_by, updated_by) VALUES (?, 'Harbor Books', ?, 'design', 'done', '2026-09-20', '2026-10-05', 12345, ?, ?, ?, ?)`)
    add.run('1'.padEnd(26, '0'), 'Rolling', 1, '2026-11', by, by)
    add.run('2'.padEnd(26, '0'), 'Single', 0, null, by, by)
    db.prepare(`INSERT INTO job_client_preferences (client, not_billable, updated_by, updated_at) VALUES ('Harbor Books', 1, ?, '2026-10-01T00:00:00.000Z')`).run(by)
    const before = db.prepare('SELECT * FROM jobs ORDER BY id').all()
    files.filter((f) => f >= '0004').forEach(run)
    expect(db.prepare('SELECT * FROM jobs ORDER BY id').all()).toEqual(before.map((r) => ({ ...r, subtype_id: null, effort_pct: null, contract: 0 })))
    expect(db.prepare('SELECT not_billable, parent FROM job_client_preferences').get()).toEqual({ not_billable: 1, parent: null })
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })
})
