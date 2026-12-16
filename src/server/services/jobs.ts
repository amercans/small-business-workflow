import type { Job, JobQuery, JobsPage, JobsSummary, PricedJob } from '#/data/jobs'
import { t } from '#/i18n'
import { foldJobText, jobMoneySchema, jobPeriodSchema, jobSchema, type JobKind, type JobStatus } from '#/lib/jobs'
import { round2 } from '#/lib/money'
import { z } from 'zod'
import { authorize, HttpError, must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { assertion, audit, nowIso, toMinor, ulid, type Stmt } from '../db/d1'
import { commit, fail, type Fail } from '../submit'
import { linkedInvoices } from './invoiceLinks'
import { todayISO } from '../time'
import { materializeRecurringJobs } from './jobRecurrence'
import { jobTypeUsable, listJobTypes } from './jobTypes'

function parsed<T extends z.ZodType>(schema: T, input: unknown): { ok: true; data: z.output<T> } | { ok: false; res: Fail } {
  const r = schema.safeParse(input)
  if (r.success) return { ok: true, data: r.data }
  const fe: Record<string, string> = {}
  for (const i of r.error.issues) fe[i.path.join('.')] ??= i.message
  return { ok: false, res: { ok: false, error: Object.values(fe)[0] ?? t('server.invalidRecord'), fieldErrors: fe } }
}

export function monthPeriod(day: string): { from: string; to: string } {
  const [y, m] = day.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mm = String(m).padStart(2, '0')
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` }
}

interface JobRow {
  id: string
  client: string
  title: string
  unit: string | null
  kind: JobKind
  status: JobStatus
  start_date: string | null
  end_date: string | null
  note: string | null
  created_at: string
  updated_at: string
  version: number
  repeat_monthly: number
  recurrence_source_id: string | null
}

const EFFECTIVE_AMOUNT = `(CASE WHEN EXISTS (SELECT 1 FROM job_items i WHERE i.job_id = jobs.id AND i.archived_at IS NULL) THEN (SELECT CASE WHEN COUNT(*) = COUNT(amount_minor) THEN SUM(amount_minor) END FROM job_items i WHERE i.job_id = jobs.id AND i.archived_at IS NULL) ELSE amount_minor END)`
const PERIOD_DAY = `COALESCE(end_date, date(created_at, '+3 hours'))`
const IN_PERIOD = `archived_at IS NULL AND ${PERIOD_DAY} BETWEEN ? AND ?`
const BASE_COLS = 'id, client, title, unit, kind, status, start_date, end_date, note, created_at, updated_at, version, repeat_monthly, recurrence_source_id'

const toJob = (r: JobRow): Job => ({
  id: r.id,
  client: r.client,
  title: r.title,
  unit: r.unit,
  kind: r.kind,
  status: r.status,
  start: r.start_date,
  end: r.end_date,
  note: r.note,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  version: r.version,
  ...(r.repeat_monthly ? { repeatMonthly: true } : {}),
  ...(r.recurrence_source_id ? { recurrenceSourceId: r.recurrence_source_id } : {}),
})

const querySchema = z.object({
  from: z.string().optional(), to: z.string().optional(), q: z.string().trim().max(200).optional(),
  allMonths: z.boolean().optional(), sort: z.enum(['dateAsc', 'dateDesc', 'amountAsc', 'amountDesc']).default('dateDesc'),
  client: z.string().max(120).optional(), kind: z.string().max(26).optional(), noAmount: z.boolean().optional(),
})

function queryOf(ctx: Ctx, input: unknown) {
  const parsed = querySchema.safeParse(input ?? {})
  if (!parsed.success) throw new HttpError(400, t('server.invalidRecord'))
  const q = parsed.data
  const p = q.from || q.to ? jobPeriodSchema.safeParse(q) : null
  if (p && !p.success) throw new HttpError(400, t('server.invalidPeriod'))
  const period = p?.success ? p.data : monthPeriod(ctx.today ?? todayISO())
  const money = authorize(ctx.user, { a: 'jobs.money' }).ok
  if (!money && (q.sort.startsWith('amount') || q.noAmount)) throw new HttpError(403, t('server.forbidden'))
  const where = [q.allMonths ? 'archived_at IS NULL' : IN_PERIOD]
  const params: unknown[] = q.allMonths ? [] : [period.from, period.to]
  if (q.client) { where.push('client = ?'); params.push(q.client) }
  if (q.kind) { where.push('kind = ?'); params.push(q.kind) }
  if (q.noAmount) where.push(`not_billable = 0 AND ${EFFECTIVE_AMOUNT} IS NULL`)
  return { q, period, money, where: where.join(' AND '), params }
}

export async function listJobs(ctx: Ctx, input: JobQuery | unknown = {}): Promise<JobsPage> {
  const { db, user } = ctx
  must(user, { a: 'jobs.read' })
  const { q, period, money, where, params } = queryOf(ctx, input)
  const itemJson = `COALESCE((SELECT json_group_array(json_object('id', id, 'title', title, 'unit', unit${money ? ", 'amount_minor', amount_minor" : ''})) FROM (SELECT id, title, unit${money ? ', amount_minor' : ''} FROM job_items WHERE job_id = jobs.id AND archived_at IS NULL ORDER BY sort, id)), '[]') AS items_json`
  const [rows, clients, types, units, preferences] = await Promise.all([
    db.prepare(`SELECT ${BASE_COLS}, ${itemJson}${money ? `, ${EFFECTIVE_AMOUNT} AS amount_minor, not_billable` : ''} FROM jobs WHERE ${where} ORDER BY ${PERIOD_DAY} DESC, created_at DESC, id`).bind(...params).all<JobRow & { items_json: string; amount_minor?: number | null; not_billable?: number }>(),
    db.prepare(`SELECT DISTINCT client FROM jobs WHERE archived_at IS NULL`).all<{ client: string }>(),
    listJobTypes(db),
    db.prepare(`SELECT DISTINCT client, unit FROM jobs WHERE archived_at IS NULL AND unit IS NOT NULL UNION SELECT j.client, i.unit FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE j.archived_at IS NULL AND i.archived_at IS NULL AND i.unit IS NOT NULL`).all<{ client: string; unit: string }>(),
    money ? db.prepare(`SELECT client, not_billable, version FROM job_client_preferences`).all<{ client: string; not_billable: number; version: number }>() : null,
  ])
  const items = new Map<string, NonNullable<Job['items']>>()
  for (const row of rows.results) {
    const result = JSON.parse(row.items_json) as { id: string; title: string; unit: string | null; amount_minor?: number | null }[]
    if (result.length) items.set(row.id, result.map(i => ({ id: i.id, title: i.title, unit: i.unit, ...(money ? { amount: i.amount_minor == null ? null : i.amount_minor / 100 } : {}) })))
  }

  const links = await linkedInvoices(ctx, 'job')
  const withLinks = <T extends Job>(j: T): T => ({ ...j, ...(items.has(j.id) ? { items: items.get(j.id) } : {}), ...(links ? { invoices: links.get(j.id) ?? [], hasInvoice: links.has(j.id) } : {}) })
  let found = rows.results
  if (q.q) { const needle = foldJobText(q.q); found = found.filter(r => foldJobText([r.client, r.title, r.unit ?? '', r.note ?? '', ...(items.get(r.id) ?? []).flatMap(i => [i.title, i.unit ?? ''])].join(' ')).includes(needle)) }
  const direction = q.sort.endsWith('Asc') ? 1 : -1
  found.sort((a, b) => {
    if (q.sort.startsWith('amount')) {
      const av = a.not_billable ? null : a.amount_minor, bv = b.not_billable ? null : b.amount_minor
      if (av == null || bv == null) return av == null && bv == null ? a.id.localeCompare(b.id) : av == null ? 1 : -1
      return direction * (av - bv) || a.id.localeCompare(b.id)
    }
    const day = (r: JobRow) => r.end_date ?? new Date(new Date(r.created_at).getTime() + 3 * 3600000).toISOString().slice(0, 10)
    return direction * day(a).localeCompare(day(b)) || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)
  })
  const base = { period, canWrite: authorize(user, { a: 'jobs.write' }).ok, types, clients: clients.results.map(c => c.client).sort((a, b) => a.localeCompare(b, 'tr')), units: units.results,
    ...(preferences ? { clientPreferences: preferences.results.map(r => ({ client: r.client, notBillable: r.not_billable === 1, version: r.version })) } : {}) }
  if (!money) return { ...base, money: false, jobs: found.map(r => withLinks(toJob(r))) }
  return { ...base, money: true, jobs: found.map((r): PricedJob => withLinks({ ...toJob(r), amount: r.not_billable || r.amount_minor == null ? null : r.amount_minor / 100, notBillable: r.not_billable === 1 })) }
}

export function nextMonth(month: string): string {
  const d = new Date(`${month}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + 1)
  return d.toISOString().slice(0, 7)
}

export async function jobsSummary(ctx: Ctx, input: unknown = {}): Promise<JobsSummary> {
  must(ctx.user, { a: 'jobs.money' })
  const page = await listJobs(ctx, input)
  if (!page.money) throw new HttpError(403, t('server.forbidden'))
  const firms = new Map<string, { client: string; jobs: number; amount: number; missing: number; notBillable: number }>()
  const months = new Map<string, { month: string; jobs: number; amount: number; missing: number; notBillable: number }>()
  let minor = 0, missing = 0, notBillable = 0
  for (const j of page.jobs) {
    const month = (j.end ?? new Date(new Date(j.createdAt).getTime() + 3 * 3600000).toISOString()).slice(0, 7)
    const f = firms.get(j.client) ?? { client: j.client, jobs: 0, amount: 0, missing: 0, notBillable: 0 }
    const m = months.get(month) ?? { month, jobs: 0, amount: 0, missing: 0, notBillable: 0 }
    for (const bucket of [f, m]) { bucket.jobs++; if (j.notBillable) bucket.notBillable++; else if (j.amount == null) bucket.missing++; else bucket.amount += toMinor(j.amount) }
    if (j.notBillable) notBillable++; else if (j.amount == null) missing++; else minor += toMinor(j.amount)
    firms.set(j.client, f); months.set(month, m)
  }
  return { period: page.period, jobs: page.jobs.length, amount: minor / 100, missing, notBillable, undated: page.jobs.filter(j => !j.end).length,
    firms: [...firms.values()].map(f => ({ ...f, amount: f.amount / 100 })).sort((a, b) => b.amount - a.amount || a.client.localeCompare(b.client, 'tr')),
    months: [...months.values()].map(m => ({ ...m, amount: m.amount / 100 })).sort((a, b) => a.month.localeCompare(b.month)) }
}

const saveSchema = z.object({ job: z.unknown(), money: z.unknown().optional() })

export async function saveJob(ctx: Ctx, input: unknown): Promise<{ ok: true; id: string } | Fail> {
  const { db, user } = ctx
  must(user, { a: 'jobs.write' })
  const outer = saveSchema.safeParse(input)
  if (!outer.success) return fail(t('server.invalidRecord'))
  const sentMoney = outer.data.money !== undefined
  if (sentMoney) must(user, { a: 'jobs.money' })
  const pj = parsed(jobSchema, outer.data.job)
  if (!pj.ok) return pj.res
  const v = pj.data
  const pm = sentMoney ? parsed(jobMoneySchema, outer.data.money) : null
  if (pm && !pm.ok) return pm.res
  const m = pm?.ok ? pm.data : null

  const now = nowIso()
  const id = v.id ?? ulid()
  const before = v.id
    ? await db.prepare(`SELECT client, title, unit, kind, status, start_date, end_date, note, amount_minor, not_billable, repeat_monthly, repeat_from, recurrence_source_id, version FROM jobs WHERE id = ? AND archived_at IS NULL`).bind(v.id).first<Record<string, unknown>>()
    : null
  if (v.id && !before) return fail(t('server.jobs.notFound'))
  if (!(await jobTypeUsable(db, v.kind, before ? (before.kind as string) : null))) return fail(t('schemas.job.kindRequired'), 'job.kind')
  const preference = !v.id && !m ? await db.prepare(`SELECT not_billable FROM job_client_preferences WHERE client = ?`).bind(v.client.replace(/\s+/g, ' ')).first<{ not_billable: number }>() : null
  const notBillable = m ? (m.notBillable ? 1 : 0) : undefined
  const amount = m ? (m.notBillable || m.items?.length || m.amount == null ? null : toMinor(round2(m.amount))) : undefined

  if (before?.recurrence_source_id && v.repeatMonthly) return fail(t('jobsWorkflow.repeatGenerated'))
  const repeat = v.repeatMonthly ?? (before?.repeat_monthly === 1)
  const currentMonth = (ctx.today ?? todayISO()).slice(0, 7)
  const sourceMonth = (v.end || v.start || ctx.today || todayISO()).slice(0, 7)
  const repeatFrom = repeat ? (before?.repeat_monthly === 1 ? before.repeat_from : nextMonth(sourceMonth > currentMonth ? sourceMonth : currentMonth)) : null
  const existingItems = v.id ? (await db.prepare(`SELECT id, title, unit, amount_minor FROM job_items WHERE job_id = ? AND archived_at IS NULL ORDER BY sort, id`).bind(id).all<{ id: string; title: string; unit: string | null; amount_minor: number | null }>()).results : []
  const itemInputs = m?.items ?? v.items
  if (itemInputs) {
    const ids = itemInputs.flatMap(i => i.id ? [i.id] : [])
    if (new Set(ids).size !== ids.length || ids.some(id => !existingItems.some(i => i.id === id))) return fail(t('server.invalidRecord'))
    if (!m && before) {
      const priced = before.amount_minor != null || existingItems.some(i => i.amount_minor != null)
      const sameLines = itemInputs.length === existingItems.length && ids.length === existingItems.length
      if (priced && !sameLines) return fail(t('jobs.sheet.amountManagersOnly'))
    }
  }
  const fields = [v.client.replace(/\s+/g, ' '), v.title.replace(/\s+/g, ' '), v.unit || null, v.kind, v.start || null, v.end || null, v.note || null]
  const stmts: Stmt[] = []
  if (v.id) {
    stmts.push(
      assertion(db, 'job_stale', `NOT EXISTS (SELECT 1 FROM jobs WHERE id = ? AND version = ? AND archived_at IS NULL)`, id, v.version),
      db
        .prepare(
          `UPDATE jobs SET client = ?, title = ?, unit = ?, kind = ?, start_date = ?, end_date = ?, note = ?,
           ${m ? 'amount_minor = ?, not_billable = ?,' : ''} repeat_monthly = ?, repeat_from = ?, updated_at = ?, updated_by = ?, version = version + 1
           WHERE id = ? AND version = ? AND archived_at IS NULL`,
        )
        .bind(...fields, ...(m ? [amount, notBillable] : []), repeat ? 1 : 0, repeatFrom, now, user.id, id, v.version),
    )
  } else {
    stmts.push(
      db
        .prepare(
          `INSERT INTO jobs (id, client, title, unit, kind, status, start_date, end_date, note, amount_minor, not_billable, repeat_monthly, repeat_from, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, ...fields, amount ?? null, notBillable ?? preference?.not_billable ?? 0, repeat ? 1 : 0, repeatFrom, now, user.id, now, user.id),
    )
  }
  if (itemInputs) {
    stmts.push(db.prepare(`UPDATE job_items SET archived_at = ?, updated_by = ? WHERE job_id = ? AND archived_at IS NULL`).bind(now, user.id, id))
    itemInputs.forEach((item, index) => {
      const itemId = item.id ?? ulid()
      const itemAmount = m?.items ? m.items[index].amount : undefined
      const itemMinor = m?.notBillable || before?.not_billable === 1 && !m ? null : itemAmount === undefined ? existingItems.find(i => i.id === item.id)?.amount_minor ?? null : itemAmount == null ? null : toMinor(round2(itemAmount))
      stmts.push(db.prepare(`INSERT INTO job_items (id, job_id, title, unit, amount_minor, sort, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, unit = excluded.unit, amount_minor = excluded.amount_minor, sort = excluded.sort, archived_at = NULL, updated_by = excluded.updated_by`).bind(itemId, id, item.title, item.unit || null, itemMinor, index, user.id, user.id))
    })
  }
  if (m && itemInputs?.length) stmts.push(db.prepare(`UPDATE jobs SET amount_minor = NULL WHERE id = ?`).bind(id))
  if (m?.notBillable) stmts.push(db.prepare(`UPDATE job_items SET amount_minor = NULL, updated_by = ? WHERE job_id = ? AND archived_at IS NULL`).bind(user.id, id))
  stmts.push(
    audit(db, {
      actorId: user.id, action: v.id ? 'job.update' : 'job.create', entityType: 'invoice', entityId: id,
      before: before ? { ...before, items: existingItems } : undefined,
      after: {
        client: fields[0], title: fields[1], unit: fields[2], kind: v.kind, start: fields[4], end: fields[5],
        repeatMonthly: repeat, repeatFrom, ...(v.items ? { items: v.items } : {}), ...(m ? { amountMinor: amount, notBillable: notBillable === 1, items: m.items } : {}),
      },
    }),
  )

  const err = await commit(ctx, stmts, [], {
    job_stale: fail(t('server.jobs.stale')),
  })
  if (err) return err
  if (repeat) {
    try { await materializeRecurringJobs(db, ctx.today ?? todayISO(), nextMonth(currentMonth)) }
    catch (error) { console.error(JSON.stringify({ at: 'job.recurrence', id, error: error instanceof Error ? error.message : String(error) })) }
  }
  return { ok: true, id }
}

const archiveSchema = z.object({ id: z.string().length(26), version: z.number().int().min(1) })

export async function archiveJob(ctx: Ctx, input: unknown): Promise<{ ok: true } | Fail> {
  const { db, user } = ctx
  must(user, { a: 'jobs.write' })
  const p = archiveSchema.safeParse(input)
  if (!p.success) return fail(t('server.invalidRecord'))
  const { id, version } = p.data
  const before = await db.prepare(`SELECT client, title, status, version FROM jobs WHERE id = ? AND archived_at IS NULL`).bind(id).first<Record<string, unknown>>()
  if (!before) return fail(t('server.jobs.notFound'))
  const now = nowIso()
  const err = await commit(
    ctx,
    [
      assertion(db, 'job_stale', `NOT EXISTS (SELECT 1 FROM jobs WHERE id = ? AND version = ? AND archived_at IS NULL)`, id, version),
      db.prepare(`UPDATE jobs SET archived_at = ?, archived_by = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ? AND version = ? AND archived_at IS NULL`).bind(now, user.id, now, user.id, id, version),
      audit(db, { actorId: user.id, action: 'job.archive', entityType: 'invoice', entityId: id, before, after: { archived: true } }),
    ],
    [],
    { job_stale: fail(t('server.jobs.stale')) },
  )
  return err ?? { ok: true }
}

const amountSchema = z.object({ id: z.string().length(26), version: z.number().int().min(1), amount: jobMoneySchema.shape.amount })

export async function saveJobAmount(ctx: Ctx, input: unknown): Promise<{ ok: true } | Fail> {
  must(ctx.user, { a: 'jobs.money' })
  const p = amountSchema.safeParse(input)
  if (!p.success) return fail(t('server.invalidRecord'))
  const { id, version, amount } = p.data
  const before = await ctx.db.prepare(`SELECT amount_minor, not_billable FROM jobs WHERE id = ? AND archived_at IS NULL`).bind(id).first<{ amount_minor: number | null; not_billable: number }>()
  if (!before) return fail(t('server.jobs.notFound'))
  const err = await commit(ctx, [
    assertion(ctx.db, 'job_stale', `NOT EXISTS (SELECT 1 FROM jobs WHERE id = ? AND version = ? AND archived_at IS NULL AND not_billable = 0) OR EXISTS (SELECT 1 FROM job_items WHERE job_id = ? AND archived_at IS NULL)`, id, version, id),
    ctx.db.prepare(`UPDATE jobs SET amount_minor = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?`).bind(amount == null ? null : toMinor(round2(amount)), nowIso(), ctx.user.id, id, version),
    audit(ctx.db, { actorId: ctx.user.id, action: 'job.amount', entityType: 'invoice', entityId: id, before, after: { amount } }),
  ], [], { job_stale: fail(t('server.jobs.stale')) })
  return err ?? { ok: true }
}

export async function saveClientPreference(ctx: Ctx, input: unknown): Promise<{ ok: true } | Fail> {
  must(ctx.user, { a: 'jobs.money' })
  const p = z.object({ client: jobSchema.shape.client, notBillable: z.boolean(), version: z.number().int().min(0) }).safeParse(input)
  if (!p.success) return fail(t('server.invalidRecord'))
  const v = p.data
  const client = v.client.replace(/\s+/g, ' ')
  const before = await ctx.db.prepare(`SELECT not_billable, version FROM job_client_preferences WHERE client = ?`).bind(client).first()
  const err = await commit(ctx, [
    assertion(ctx.db, 'job_stale', `COALESCE((SELECT version FROM job_client_preferences WHERE client = ?), 0) <> ?`, client, v.version),
    ctx.db.prepare(`INSERT INTO job_client_preferences (client, not_billable, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(client) DO UPDATE SET not_billable = excluded.not_billable, version = job_client_preferences.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(client, v.notBillable ? 1 : 0, ctx.user.id, nowIso()),
    audit(ctx.db, { actorId: ctx.user.id, action: 'job.clientPreference', entityType: 'settings', before: before ?? undefined, after: { client, notBillable: v.notBillable } }),
  ], [], { job_stale: fail(t('server.jobs.stale')) })
  return err ?? { ok: true }
}
