import { describe, expect, it } from 'vitest'
import type { Ctx } from './ctx'
import { listJobs, saveJob } from './services/jobs'
import { saveJobSubtype } from './services/jobSubtypes'
import { saveJobType } from './services/jobTypes'
import { getSettings } from './services/settings'
import { setup } from './testkit'

const job = (over: Record<string, unknown> = {}) => ({ client: 'Pine Bakery', title: 'Menu design', kind: 'design', start: '2026-10-01', end: '2026-10-20', ...over })
const flagged = (s: ReturnType<typeof setup>): Ctx => ({ ...s.ctx('employeeA'), user: { ...s.users.employeeA, canManageJobs: true } })
const admin = (s: ReturnType<typeof setup>): Ctx => ({ ...s.ctx('employeeB'), user: { ...s.users.employeeB, isAdmin: true } })

async function withRate(basePrice: number | null = 1000) {
  const s = setup(), c = s.ctx('manager')
  const r = await saveJobSubtype(c, { typeId: 'design', label: 'Menu', basePrice })
  if (!r.ok) throw new Error(r.error)
  return { s, c, subtype: r.subtypes[0] }
}
const stored = (s: ReturnType<typeof setup>, title: string) => s.db.raw.prepare('SELECT amount_minor, effort_pct, subtype_id FROM jobs WHERE title = ?').get(title)

describe('service subcategories', () => {
  it('are unique per service, versioned, and archived instead of deleted', async () => {
    const { s, c, subtype } = await withRate()
    expect(await saveJobSubtype(c, { typeId: 'design', label: ' menu ' })).toMatchObject({ ok: false, fieldErrors: { label: expect.any(String) } })
    expect(await saveJobSubtype(c, { typeId: 'support', label: 'Menu' })).toMatchObject({ ok: true })
    expect(await saveJobSubtype(c, { typeId: 'nothing', label: 'Menu' })).toMatchObject({ ok: false })
    const edit = { id: subtype.id, typeId: 'design', label: 'Menus', version: 1 }
    const both = await Promise.all([saveJobSubtype(c, { ...edit, basePrice: 1 }), saveJobSubtype(c, { ...edit, basePrice: 2 })])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
    const id = (await saveJob(c, { job: job({ subtype: subtype.id }) }) as { id: string }).id
    expect(await saveJobSubtype(c, { ...edit, version: 2, archived: true })).toMatchObject({ ok: true })
    expect(await saveJob(c, { job: job({ title: 'Another', subtype: subtype.id }) })).toMatchObject({ ok: false, fieldErrors: { 'job.subtype': expect.any(String) } })
    expect(await saveJob(c, { job: job({ id, version: 1, subtype: subtype.id }) })).toMatchObject({ ok: true })
    expect(await saveJob(c, { job: job({ id, version: 2, kind: 'support', subtype: subtype.id }) })).toMatchObject({ ok: false })
    expect(() => s.db.raw.exec('DELETE FROM job_subtypes')).toThrow(/no delete/)
  })

  it('show base prices only to people who can see amounts', async () => {
    const { s, c, subtype } = await withRate()
    expect((await listJobs(c)).subtypes[0].basePrice).toBe(1000)
    for (const ctx of [flagged(s), s.ctx('employeeB')]) expect(JSON.stringify(await listJobs(ctx))).not.toMatch(/basePrice|effort|100000/)
    const settings = await getSettings(admin(s))
    expect(settings.money).toBe(false)
    expect(JSON.stringify(settings.jobSubtypes)).not.toContain('basePrice')
    await expect(saveJobSubtype(admin(s), { typeId: 'design', label: 'Poster', basePrice: 5 })).rejects.toMatchObject({ status: 403 })
    const renamed = await saveJobSubtype(admin(s), { id: subtype.id, version: 1, typeId: 'design', label: 'Menus' })
    expect(JSON.stringify(renamed)).not.toContain('basePrice')
    expect((await listJobs(c)).subtypes[0]).toMatchObject({ label: 'Menus', basePrice: 1000 })
    await expect(saveJobSubtype(s.ctx('approver'), { typeId: 'design', label: 'Poster' })).rejects.toMatchObject({ status: 403 })
    expect(await saveJobType(c, { label: 'Printing' })).toMatchObject({ ok: true })
  })
})

describe('suggested prices', () => {
  it('store base price times effort for a new one-off job', async () => {
    const { s, c, subtype } = await withRate()
    expect(await saveJob(c, { job: job({ subtype: subtype.id }), money: { amount: 7, effort: 2.5, suggestion: { basePrice: 1000 } } })).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toEqual({ amount_minor: 250_000, effort_pct: 250, subtype_id: subtype.id })
    const page = await listJobs(c)
    expect(page.money && page.jobs[0]).toMatchObject({ amount: 2500, effort: 2.5, subtype: subtype.id })
    for (const effort of [0.5, 1.25, 3.5]) expect(await saveJob(c, { job: job({ title: 'Bad', subtype: subtype.id }), money: { amount: 1, effort } })).toMatchObject({ ok: false })
  })

  it('keep a typed amount, and never touch saved jobs when a rate or effort changes', async () => {
    const { s, c, subtype } = await withRate()
    const r = await saveJob(c, { job: job({ subtype: subtype.id }), money: { amount: 777, effort: 2 } })
    if (!r.ok) throw new Error(r.error)
    expect(await saveJobSubtype(c, { id: subtype.id, version: 1, typeId: 'design', label: 'Menu', basePrice: 9000 })).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toMatchObject({ amount_minor: 77_700 })
    expect(await saveJob(c, { job: job({ id: r.id, version: 1, subtype: subtype.id }), money: { amount: 777, effort: 3 } })).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toMatchObject({ amount_minor: 77_700, effort_pct: 300 })
    expect(await saveJob(flagged(s), { job: job({ id: r.id, version: 2, note: 'Two sides' }) })).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toEqual({ amount_minor: 77_700, effort_pct: 300, subtype_id: subtype.id })
    expect(await saveJob(c, { job: job({ id: r.id, version: 3, subtype: subtype.id }), money: { amount: 1, suggestion: { basePrice: 9000 } } })).toMatchObject({ ok: false })
  })

  it('fail when the base price changed after the form was opened', async () => {
    const { s, c, subtype } = await withRate()
    await saveJobSubtype(c, { id: subtype.id, version: 1, typeId: 'design', label: 'Menu', basePrice: 1200 })
    const input = (basePrice: number) => ({ job: job({ subtype: subtype.id }), money: { amount: 1000, effort: 1, suggestion: { basePrice } } })
    expect(await saveJob(c, input(1000))).toMatchObject({ ok: false, fieldErrors: { 'money.amount': expect.any(String) } })
    expect(s.db.raw.prepare('SELECT COUNT(*) n FROM jobs').get()).toEqual({ n: 0 })
    expect(await saveJob(c, input(1200))).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toMatchObject({ amount_minor: 120_000 })
  })

  it('are refused for repeats, contracts, non-billable jobs, jobs with lines and editors without money access', async () => {
    const { s, c, subtype } = await withRate()
    const money = { amount: 1000, effort: 1, suggestion: { basePrice: 1000 } }
    const base = { subtype: subtype.id }
    expect(await saveJob(c, { job: job({ ...base, repeatMonthly: true }), money })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: job({ ...base, repeatMonthly: true, end: '2026-12-31' }), money })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: job(base), money: { ...money, notBillable: true } })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: job(base), money: { ...money, items: [{ title: 'Cover', amount: 5 }] } })).toMatchObject({ ok: false })
    expect(await saveJob(c, { job: job(), money })).toMatchObject({ ok: false })
    await expect(saveJob(flagged(s), { job: job(base), money })).rejects.toMatchObject({ status: 403 })
    expect(await saveJob(flagged(s), { job: job(base) })).toMatchObject({ ok: true })
    expect(stored(s, 'Menu design')).toEqual({ amount_minor: null, effort_pct: null, subtype_id: subtype.id })
  })
})
