import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { setup, expenseInput, advanceInput } from './testkit'
import { authorize } from './auth/authorize'
import { jobsSummary, listJobs, saveJob, saveJobAmount, saveClientPreference, archiveJob } from './services/jobs'
import { materializeRecurringJobs } from './services/jobRecurrence'
import { exportJobs } from './services/jobExports'
import { decide, markPaid, submitExpense, submitAdvance } from './services/requests'

const period = { from: '2026-10-01', to: '2026-10-31' }
const job = (over: Record<string, unknown> = {}) => ({ client: 'Sample Client', title: 'Sample Job', kind: 'project', start: '2026-10-01', end: '2026-10-31', ...over })
const created = (r: Awaited<ReturnType<typeof saveJob>>) => { if (!r.ok) throw new Error(r.error); return r.id }

function flagged(s: ReturnType<typeof setup>) {
  return { ...s.ctx('employeeA'), user: { ...s.users.employeeA, canManageJobs: true } }
}

describe('job workflow', () => {
  it('uses line totals once, keeps incomplete totals missing and hides every monetary field from employees', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job(), money: { amount: 9000, items: [{ title: 'Item A', amount: 10.12 }, { title: 'Item B', amount: 20.23 }] } }))
    const page = await listJobs(c, period)
    expect(page.money && page.jobs[0].amount).toBe(30.35)
    expect(await jobsSummary(c, period)).toMatchObject({ jobs: 1, amount: 30.35, months: [{ month: '2026-10', amount: 30.35, jobs: 1 }] })
    expect(s.db.raw.prepare('SELECT amount_minor FROM jobs WHERE id = ?').get(id)).toEqual({ amount_minor: null })
    const wire = JSON.stringify(await listJobs(flagged(s), period))
    expect(wire).toContain('Item A')
    expect(wire).not.toMatch(/amount|billable|minor|30\.35/)
    expect(await saveJobAmount(c, { id, version: 1, amount: 500 })).toMatchObject({ ok: false })
    const item = page.jobs[0].items![0]
    expect(await saveJob(c, { job: job({ id, version: 1 }), money: { amount: 900, items: [{ id: item.id, title: 'Item A', amount: null }] } })).toMatchObject({ ok: true })
    expect(await jobsSummary(c, period)).toMatchObject({ jobs: 1, amount: 0, missing: 1 })
    expect(await saveJob(c, { job: job({ id, version: 1 }), money: { amount: 50, items: [] } })).toMatchObject({ ok: false })
    expect((await listJobs(c, period)).jobs[0].items).toHaveLength(1)
    await expect(saveJob(flagged(s), { job: job({ id, version: 2 }), money: { amount: 99, items: [] } })).rejects.toMatchObject({ status: 403 })
  })

  it('rejects foreign and duplicate line ids and preserves lines during a nonfinancial edit', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job(), money: { amount: null, items: [{ title: 'Item A', amount: 12 }] } }))
    const other = created(await saveJob(c, { job: job({ title: 'Other Job' }) }))
    const item = (await listJobs(c, period)).jobs.find(j => j.id === id)!.items![0]
    expect(await saveJob(c, { job: job({ id: other, version: 1 }), money: { amount: null, items: [{ id: item.id, title: 'Copied', amount: 2 }] } })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: job({ id, version: 1 }), money: { amount: null, items: [{ id: item.id, title: 'A', amount: 2 }, { id: item.id, title: 'B', amount: 3 }] } })).toMatchObject({ ok: false })
    expect(await saveJob(flagged(s), { job: job({ id, version: 1, title: 'Renamed', items: [{ id: item.id, title: 'Renamed Item', amount: 999 }] }) })).toMatchObject({ ok: true })
    const page = await listJobs(c, period)
    expect(page.money && page.jobs.find(j => j.id === id)?.amount).toBe(12)
  })

  it('searches all months including line titles and sorts nullable prices last', async () => {
    const s = setup(), c = s.ctx('manager')
    await saveJob(c, { job: job({ title: 'Old', end: '2026-09-30', start: '2026-09-01' }), money: { amount: 5 } })
    await saveJob(c, { job: job({ title: 'New' }), money: { amount: 20 } })
    await saveJob(c, { job: job({ title: 'Unpriced' }) })
    await saveJob(c, { job: job({ title: 'With Items' }), money: { amount: null, items: [{ title: 'Unique Search', amount: 10 }] } })
    expect((await listJobs(c, { ...period, allMonths: true, q: 'unique search' })).jobs.map(j => j.title)).toEqual(['With Items'])
    expect((await listJobs(c, { ...period, allMonths: true, sort: 'amountAsc' })).jobs.map(j => j.title)).toEqual(['Old', 'With Items', 'New', 'Unpriced'])
    expect((await listJobs(c, { ...period, sort: 'amountDesc' })).jobs.map(j => j.title)).toEqual(['New', 'With Items', 'Unpriced'])
    expect((await listJobs(c, { ...period, allMonths: true, sort: 'dateAsc' })).jobs[0].title).toBe('Old')
    await expect(listJobs(flagged(s), { ...period, sort: 'amountAsc' })).rejects.toMatchObject({ status: 403 })
    await expect(listJobs(flagged(s), { ...period, noAmount: true })).rejects.toMatchObject({ status: 403 })
  })

  it('updates amounts and client preferences with version checks, and reuses units', async () => {
    const s = setup(), c = s.ctx('manager')
    expect(await saveClientPreference(c, { client: 'Sample Client', version: 0, notBillable: true })).toEqual({ ok: true })
    expect(await saveClientPreference(c, { client: 'Sample Client', version: 0, notBillable: false })).toMatchObject({ ok: false })
    const id = created(await saveJob(flagged(s), { job: job({ unit: 'Sample Unit' }) }))
    const page = await listJobs(c, period)
    expect(page.money && page.jobs[0].notBillable).toBe(true)
    expect(page.units).toContainEqual({ client: 'Sample Client', unit: 'Sample Unit' })
    const other = created(await saveJob(c, { job: job({ client: 'Another Client' }) }))
    expect(await saveJobAmount(c, { id: other, version: 1, amount: 2.34 })).toEqual({ ok: true })
    expect(await saveJobAmount(c, { id: other, version: 1, amount: 7 })).toMatchObject({ ok: false })
    await expect(saveJobAmount(flagged(s), { id, version: 1, amount: 3 })).rejects.toMatchObject({ status: 403 })
    await expect(saveClientPreference(flagged(s), { client: 'Sample Client', version: 1, notBillable: false })).rejects.toMatchObject({ status: 403 })
    expect(s.db.raw.prepare(`SELECT COUNT(*) n FROM audit_log WHERE action = 'job.amount'`).get()).toEqual({ n: 1 })
  })

  it('creates only future occurrences, clamps dates and copies only positive line amounts once', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job({ repeatMonthly: true }), money: { amount: null, items: [{ title: 'Positive', amount: 20 }, { title: 'Zero', amount: 0 }, { title: 'Missing', amount: null }] } }))
    await Promise.all([materializeRecurringJobs(s.db, '2026-10-21', '2026-11'), materializeRecurringJobs(s.db, '2026-10-21', '2026-11')])
    await materializeRecurringJobs(s.db, '2026-12-05', '2026-09')
    expect(s.db.raw.prepare('SELECT COUNT(*) n FROM jobs WHERE recurrence_source_id = ?').get(id)).toEqual({ n: 1 })
    const november = await listJobs(c, { from: '2026-11-01', to: '2026-11-30' })
    expect(november.jobs).toHaveLength(1)
    expect(november.jobs[0].end).toBe('2026-11-30')
    expect(november.jobs[0].items?.map(i => i.title)).toEqual(['Positive'])
    expect(november.money && november.jobs[0].amount).toBe(20)
    await archiveJob(c, { id: november.jobs[0].id, version: 1 })
    await materializeRecurringJobs(s.db, '2026-10-21', '2026-11')
    expect(s.db.raw.prepare('SELECT COUNT(*) n FROM jobs WHERE recurrence_source_id = ?').get(id)).toEqual({ n: 1 })
    await materializeRecurringJobs(s.db, '2027-02-01', '2027-02')
    expect(s.db.raw.prepare("SELECT end_date FROM jobs WHERE occurrence_month = '2027-02'").get()).toEqual({ end_date: '2027-02-28' })
    await saveJob(c, { job: job({ id, version: 1, repeatMonthly: false }) })
    await materializeRecurringJobs(s.db, '2027-03-01', '2027-03')
    expect(s.db.raw.prepare("SELECT COUNT(*) n FROM jobs WHERE occurrence_month = '2027-03'").get()).toEqual({ n: 0 })
  })

  it('preserves priced totals when a job editor attempts to add an unpriced line', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job(), money: { amount: null, items: [{ title: 'First', amount: 100 }] } }))
    const line = (await listJobs(flagged(s), period)).jobs[0].items![0]
    const items = [{ id: line.id, title: line.title }, { title: 'Second' }]
    expect(await saveJob(flagged(s), { job: job({ id, version: 1, items }) })).toMatchObject({ ok: false })
    expect(await jobsSummary(c, period)).toMatchObject({ amount: 100, missing: 0 })
  })

  it('uses a valid day for a recurring job with only a start date', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job({ start: '2026-10-15', end: undefined, repeatMonthly: true }) }))
    expect(s.db.raw.prepare('SELECT start_date, end_date FROM jobs WHERE recurrence_source_id = ?').get(id))
      .toEqual({ start_date: '2026-11-15', end_date: '2026-11-15' })
  })

  it('keeps future searches, summaries and exports read-only', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job({ repeatMonthly: true }), money: { amount: 15 } }))
    const future = { from: '2027-01-01', to: '2027-12-31' }
    expect((await listJobs(s.ctx('employeeA'), future)).jobs).toHaveLength(0)
    expect((await jobsSummary(c, future)).jobs).toBe(0)
    await exportJobs(c, future, 'xlsx')
    expect(s.db.raw.prepare('SELECT occurrence_month FROM jobs WHERE recurrence_source_id = ?').all(id)).toEqual([{ occurrence_month: '2026-11' }])
  })

  it('does not backfill missed months when enabling a series on a past job', async () => {
    const s = setup(), c = s.ctx('manager')
    const id = created(await saveJob(c, { job: job({ start: '2026-01-01', end: '2026-01-31', repeatMonthly: true }), money: { amount: 15 } }))
    await listJobs(c, { from: '2026-01-01', to: '2026-10-31' })
    expect(s.db.raw.prepare('SELECT occurrence_month FROM jobs WHERE recurrence_source_id = ?').all(id)).toEqual([{ occurrence_month: '2026-11' }])
  })

  it('exports real spreadsheets and documents with matching filters, safe text and access control', async () => {
    const s = setup(), c = s.ctx('manager')
    await saveJob(c, { job: job({ title: '=Example <Item>' }), money: { amount: null, items: [{ title: 'Line <A>', amount: 30 }] } })
    await saveJob(c, { job: job({ title: 'Excluded' }), money: { amount: 99 } })
    const xlsx = await exportJobs(c, { ...period, q: '=Example' }, 'xlsx')
    const xl = unzipSync(xlsx.bytes)
    expect(strFromU8(xl['xl/worksheets/sheet1.xml'])).toContain('=Example &lt;Item&gt;')
    expect(strFromU8(xl['xl/worksheets/sheet1.xml'])).not.toContain('Excluded')
    expect(strFromU8(xl['xl/worksheets/sheet1.xml'])).not.toContain('<f>')
    const docx = await exportJobs(c, { ...period, q: '=Example' }, 'docx')
    const doc = strFromU8(unzipSync(docx.bytes)['word/document.xml'])
    expect(doc).toContain('Line &lt;A&gt;')
    expect(doc).not.toContain('Excluded')
    await expect(exportJobs(flagged(s), period, 'xlsx')).rejects.toMatchObject({ status: 403 })
    expect(s.db.raw.prepare(`SELECT COUNT(*) n FROM audit_log WHERE action = 'job.export'`).get()).toEqual({ n: 2 })
  })
})

describe('requester payment', () => {
  it('permits only the requester or existing payer for approved expense and advance requests', async () => {
    const s = setup()
    for (const type of ['expense', 'advance'] as const) {
      expect(authorize(s.users.employeeA, { a: 'request.markPaid', r: { requesterId: s.users.employeeA.id, type, status: 'approved' } }).ok).toBe(true)
      expect(authorize(s.users.employeeA, { a: 'request.markPaid', r: { requesterId: s.users.employeeB.id, type, status: 'approved' } }).ok).toBe(false)
      for (const status of ['pending', 'paid', 'rejected', 'cancelled'] as const) expect(authorize(s.users.employeeA, { a: 'request.markPaid', r: { requesterId: s.users.employeeA.id, type, status } }).ok).toBe(false)
    }
    const expense = await submitExpense(s.ctx('employeeA'), expenseInput(100))
    if (!expense.ok) throw new Error(expense.error)
    const exp = expense.requests[0].id
    await decide(s.ctx('approver'), exp, 'approved')
    expect(await markPaid(s.ctx('employeeA'), exp)).toEqual({ ok: true })
    await expect(markPaid(s.ctx('employeeA'), exp)).rejects.toMatchObject({ status: 403 })
    const advance = await submitAdvance(s.ctx('employeeA'), advanceInput(100))
    if (!advance.ok) throw new Error(advance.error)
    const adv = advance.requests[0].id
    await decide(s.ctx('approver'), adv, 'approved')
    expect(await markPaid(s.ctx('employeeA'), adv)).toEqual({ ok: true })
    expect(s.db.raw.prepare(`SELECT COUNT(*) n FROM audit_log WHERE action = 'request.markPaid'`).get()).toEqual({ n: 2 })
    expect(s.db.raw.prepare(`SELECT paid_by FROM requests WHERE id = ?`).get(adv)).toEqual({ paid_by: s.users.employeeA.id })
  })
})
