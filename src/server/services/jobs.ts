import type { Job, JobQuery, JobsPage, JobsSummary, PricedJob } from '#/data/jobs'
import { intlLocale, t } from '#/i18n'
import { becomesContract, contractOccurrences, monthPeriod, nextMonth, spanMonths, type Period } from '#/lib/jobPeriods'
import { filterJobs, jobDay, sortJobs, summarizeJobs } from '#/lib/jobStats'
import { foldJobText, jobMoneySchema, jobPeriodSchema, jobSchema, suggestedMinor, type JobKind, type JobStatus } from '#/lib/jobs'
import { round2 } from '#/lib/money'
import { optText } from '#/lib/schema'
import { z } from 'zod'
import { authorize, HttpError, must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { assertion, audit, nowIso, toMinor, ulid, type Stmt } from '../db/d1'
import { commit, fail, type Fail } from '../submit'
import { linkedInvoices } from './invoiceLinks'
import { todayISO } from '../time'
import { materializeRecurringJobs } from './jobRecurrence'
import { seriesConflict, seriesGuard, type Series } from './jobSeries'
import { jobSubtypeUsable, listJobSubtypes } from './jobSubtypes'
import { jobTypeUsable, listJobTypes } from './jobTypes'

function parsed<T extends z.ZodType>(schema: T, input: unknown): { ok: true; data: z.output<T> } | { ok: false; res: Fail } {
  const r = schema.safeParse(input)
  if (r.success) return { ok: true, data: r.data }
  const fe: Record<string, string> = {}
  for (const i of r.error.issues) fe[i.path.join('.')] ??= i.message
  return { ok: false, res: { ok: false, error: Object.values(fe)[0] ?? t('server.invalidRecord'), fieldErrors: fe } }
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
  contract: number
  subtype_id: string | null
  effort_pct?: number | null
  items_json: string
  amount_minor?: number | null
  not_billable?: number
}

const EFFECTIVE_AMOUNT = `(CASE WHEN EXISTS (SELECT 1 FROM job_items i WHERE i.job_id = jobs.id AND i.archived_at IS NULL) THEN (SELECT CASE WHEN COUNT(*) = COUNT(amount_minor) THEN SUM(amount_minor) END FROM job_items i WHERE i.job_id = jobs.id AND i.archived_at IS NULL) ELSE amount_minor END)`
const BASE_COLS = 'id, client, title, unit, kind, subtype_id, status, start_date, end_date, note, created_at, updated_at, version, repeat_monthly, recurrence_source_id, contract'

const toJob = (r: JobRow, parent: string | undefined): Job => ({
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
  ...(parent ? { parent } : {}),
  ...(r.subtype_id ? { subtype: r.subtype_id } : {}),
  ...(r.repeat_monthly ? { repeatMonthly: true } : {}),
  ...(r.contract ? { contract: { from: r.start_date!.slice(0, 7), to: r.end_date!.slice(0, 7), months: spanMonths(r.start_date!, r.end_date!) } } : {}),
  ...(r.recurrence_source_id ? { recurrenceSourceId: r.recurrence_source_id } : {}),
})

function expand<T extends Job>(job: T, period: Period | null): T[] {
  if (job.contract) return contractOccurrences(job.start!, job.end!, period ?? undefined).map((occurrence) => ({ ...job, occurrence }))
  return !period || (jobDay(job) >= period.from && jobDay(job) <= period.to) ? [job] : []
}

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
  return { q, period, money }
}

const IN_PERIOD = `archived_at IS NULL AND ((contract = 1 AND start_date <= ? AND end_date >= ?) OR (contract = 0 AND (end_date BETWEEN ? AND ? OR (end_date IS NULL AND date(created_at) BETWEEN date(?, '-1 day') AND date(?, '+1 day')))))`

export async function listJobs(ctx: Ctx, input: JobQuery | unknown = {}): Promise<JobsPage> {
  const { db, user } = ctx
  must(user, { a: 'jobs.read' })
  const { q, period, money } = queryOf(ctx, input)
  const { from, to } = period
  const itemJson = `COALESCE((SELECT json_group_array(json_object('id', id, 'title', title, 'unit', unit${money ? ", 'amount_minor', amount_minor" : ''})) FROM (SELECT id, title, unit${money ? ', amount_minor' : ''} FROM job_items WHERE job_id = jobs.id AND archived_at IS NULL ORDER BY sort, id)), '[]') AS items_json`
  const [rows, clients, types, subtypes, units, preferences, parents] = await Promise.all([
    db.prepare(`SELECT ${BASE_COLS}, ${itemJson}${money ? `, ${EFFECTIVE_AMOUNT} AS amount_minor, not_billable, effort_pct` : ''} FROM jobs WHERE ${q.allMonths ? 'archived_at IS NULL' : IN_PERIOD}`).bind(...(q.allMonths ? [] : [to, from, from, to, from, to])).all<JobRow>(),
    db.prepare(`SELECT DISTINCT client FROM jobs WHERE archived_at IS NULL`).all<{ client: string }>(),
    listJobTypes(db),
    listJobSubtypes(db, money),
    db.prepare(`SELECT DISTINCT client, unit FROM jobs WHERE archived_at IS NULL AND unit IS NOT NULL UNION SELECT j.client, i.unit FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE j.archived_at IS NULL AND i.archived_at IS NULL AND i.unit IS NOT NULL`).all<{ client: string; unit: string }>(),
    money ? db.prepare(`SELECT client, parent, not_billable, version FROM job_client_preferences`).all<{ client: string; parent: string | null; not_billable: number; version: number }>() : null,
    db.prepare(`SELECT client, parent FROM job_client_preferences WHERE parent IS NOT NULL`).all<{ client: string; parent: string }>(),
  ])
  const links = await linkedInvoices(ctx, 'job')
  const parentOf = new Map(parents.results.map((r) => [r.client, r.parent]))
  const all = rows.results.flatMap((r): Job[] => {
    const items = (JSON.parse(r.items_json) as { id: string; title: string; unit: string | null; amount_minor?: number | null }[]).map((i) => ({ id: i.id, title: i.title, unit: i.unit, ...(money ? { amount: i.amount_minor == null ? null : i.amount_minor / 100 } : {}) }))
    const job: Job = { ...toJob(r, parentOf.get(r.client)), ...(items.length ? { items } : {}), ...(links ? { invoices: links.get(r.id) ?? [], hasInvoice: links.has(r.id) } : {}) }
    const full: Job | PricedJob = money ? { ...job, amount: r.not_billable || r.amount_minor == null ? null : r.amount_minor / 100, notBillable: r.not_billable === 1, ...(r.effort_pct ? { effort: r.effort_pct / 100 } : {}) } : job
    return expand(full, q.allMonths ? null : period)
  })
  const jobs = sortJobs(filterJobs(all, q), q.sort)
  const base = { period, canWrite: authorize(user, { a: 'jobs.write' }).ok, types, subtypes, clients: clients.results.map(c => c.client).sort((a, b) => a.localeCompare(b, intlLocale())), units: units.results,
    ...(preferences ? { clientPreferences: preferences.results.map(r => ({ client: r.client, parent: r.parent, notBillable: r.not_billable === 1, version: r.version })) } : {}) }
  return money ? { ...base, money: true, jobs: jobs as PricedJob[] } : { ...base, money: false, jobs }
}

export async function jobsReport(ctx: Ctx, input: unknown = {}) {
  must(ctx.user, { a: 'jobs.money' })
  const page = await listJobs(ctx, input)
  if (!page.money) throw new HttpError(403, t('server.forbidden'))
  return { page, summary: { period: page.period, ...summarizeJobs(page.jobs, intlLocale()) } }
}

export const jobsSummary = async (ctx: Ctx, input: unknown = {}): Promise<JobsSummary> => (await jobsReport(ctx, input)).summary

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
    ? await db.prepare(`SELECT client, title, unit, kind, status, start_date, end_date, note, amount_minor, not_billable, repeat_monthly, repeat_from, contract, subtype_id, effort_pct, recurrence_source_id, version FROM jobs WHERE id = ? AND archived_at IS NULL`).bind(v.id).first<Record<string, unknown>>()
    : null
  if (v.id && !before) return fail(t('server.jobs.notFound'))
  if (!(await jobTypeUsable(db, v.kind, before ? (before.kind as string) : null))) return fail(t('schemas.job.kindRequired'), 'job.kind')
  const preference = !v.id && !m ? await db.prepare(`SELECT not_billable FROM job_client_preferences WHERE client = ?`).bind(v.client.replace(/\s+/g, ' ')).first<{ not_billable: number }>() : null
  const notBillable = m ? (m.notBillable ? 1 : 0) : undefined
  let amount = m ? (m.notBillable || m.items?.length || m.amount == null ? null : toMinor(round2(m.amount))) : undefined

  if (before?.recurrence_source_id && v.repeatMonthly) return fail(t('jobsWorkflow.repeatGenerated'))
  const repeat = v.repeatMonthly ?? (before?.repeat_monthly === 1)
  const currentMonth = (ctx.today ?? todayISO()).slice(0, 7)
  const sourceMonth = (v.end || v.start || ctx.today || todayISO()).slice(0, 7)
  const wasRolling = before?.repeat_monthly === 1 && before.contract === 0
  const wasContract = before?.contract === 1
  const contract = becomesContract(
    before && { repeat: before.repeat_monthly === 1, contract: wasContract, start: before.start_date as string | null, end: before.end_date as string | null },
    { repeat, start: v.start, end: v.end },
  )
  if (contract && (!v.start || !v.end)) return fail(t('jobs.contract.datesRequired'), v.start ? 'job.end' : 'job.start')
  const repeatFrom = contract ? v.start!.slice(0, 7) : repeat ? (wasRolling ? before!.repeat_from as string : nextMonth(sourceMonth > currentMonth ? sourceMonth : currentMonth)) : null
  const existingItems = v.id ? (await db.prepare(`SELECT id, title, unit, amount_minor FROM job_items WHERE job_id = ? AND archived_at IS NULL ORDER BY sort, id`).bind(id).all<{ id: string; title: string; unit: string | null; amount_minor: number | null }>()).results : []
  const itemInputs = m?.items ?? v.items
  const wasPriced = before?.amount_minor != null || existingItems.some(i => i.amount_minor != null)
  const months = contract ? `${v.start!.slice(0, 7)}/${v.end!.slice(0, 7)}` : ''
  const monthsBefore = wasContract ? `${String(before!.start_date).slice(0, 7)}/${String(before!.end_date).slice(0, 7)}` : ''
  if (!m && wasPriced && months !== monthsBefore) return fail(t('jobs.contract.managersOnly'), 'job.end')

  const kept = before?.kind === v.kind ? (before.subtype_id as string | null) : null
  const subtype = v.subtype === undefined ? kept : v.subtype
  if (subtype && !(await jobSubtypeUsable(db, subtype, v.kind, before?.subtype_id))) return fail(t('schemas.job.subtypeInvalid'), 'job.subtype')
  const effort = !subtype ? null : m?.effort === undefined ? ((before?.effort_pct as number | null | undefined) ?? null) : m.effort === null ? null : Math.round(m.effort * 100)
  const suggestion = m?.suggestion
  if (suggestion) {
    if (v.id || repeat || m.notBillable || itemInputs?.length || !subtype) return fail(t('jobs.pricing.notAllowed'), 'money.amount')
    const base = toMinor(round2(suggestion.basePrice))
    amount = suggestedMinor(base, (effort ?? 100) / 100)
    if (amount > 1_000_000_000_000) return fail(t('schemas.common.amountTooLarge'), 'money.amount')
  }

  if (itemInputs) {
    const ids = itemInputs.flatMap(i => i.id ? [i.id] : [])
    if (new Set(ids).size !== ids.length || ids.some(id => !existingItems.some(i => i.id === id))) return fail(t('server.invalidRecord'))
    if (!m && before) {
      const sameLines = itemInputs.length === existingItems.length && ids.length === existingItems.length
      if (wasPriced && !sameLines) return fail(t('jobs.sheet.amountManagersOnly'))
    }
  }
  const fields = [v.client.replace(/\s+/g, ' '), v.title.replace(/\s+/g, ' '), v.unit || null, v.kind, v.start || null, v.end || null, v.note || null]
  const series: Series = { id, client: fields[0]!, title: fields[1]!, unit: fields[2], contract: contract ? { first: v.start!.slice(0, 7), last: v.end!.slice(0, 7) } : null, rollingFrom: repeat && !contract ? repeatFrom : null }
  if (await seriesConflict(db, series)) return fail(t('jobs.contract.overlap'), 'job.start')
  const stmts: Stmt[] = [...seriesGuard(db, series)]
  if (subtype && subtype !== before?.subtype_id) stmts.push(assertion(db, 'job_subtype', `NOT EXISTS (SELECT 1 FROM job_subtypes WHERE id = ? AND type_id = ? AND archived_at IS NULL)`, subtype, v.kind))
  if (suggestion) stmts.push(assertion(db, 'job_rate', `NOT EXISTS (SELECT 1 FROM job_subtypes WHERE id = ? AND base_minor = ?)`, subtype, toMinor(round2(suggestion.basePrice))))
  if (v.id) {
    stmts.push(
      assertion(db, 'job_stale', `NOT EXISTS (SELECT 1 FROM jobs WHERE id = ? AND version = ? AND archived_at IS NULL)`, id, v.version),
      db
        .prepare(
          `UPDATE jobs SET client = ?, title = ?, unit = ?, kind = ?, start_date = ?, end_date = ?, note = ?,
           ${m ? 'amount_minor = ?, not_billable = ?,' : ''} subtype_id = ?, effort_pct = ?, repeat_monthly = ?, repeat_from = ?, contract = ?, updated_at = ?, updated_by = ?, version = version + 1
           WHERE id = ? AND version = ? AND archived_at IS NULL`,
        )
        .bind(...fields, ...(m ? [amount, notBillable] : []), subtype, effort, repeat ? 1 : 0, repeatFrom, contract ? 1 : 0, now, user.id, id, v.version),
    )
  } else {
    stmts.push(
      db
        .prepare(
          `INSERT INTO jobs (id, client, title, unit, kind, status, start_date, end_date, note, amount_minor, not_billable, subtype_id, effort_pct, repeat_monthly, repeat_from, contract, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, ...fields, amount ?? null, notBillable ?? preference?.not_billable ?? 0, subtype, effort, repeat ? 1 : 0, repeatFrom, contract ? 1 : 0, now, user.id, now, user.id),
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
        repeatMonthly: repeat, repeatFrom, contract, subtype, effort, ...(v.items ? { items: v.items } : {}), ...(m ? { amountMinor: amount, notBillable: notBillable === 1, items: m.items, ...(suggestion ? { suggestedFrom: suggestion.basePrice } : {}) } : {}),
      },
    }),
  )

  const err = await commit(ctx, stmts, [], {
    job_stale: fail(t('server.jobs.stale')),
    job_overlap: fail(t('jobs.contract.overlap'), 'job.start'),
    job_subtype: fail(t('schemas.job.subtypeInvalid'), 'job.subtype'),
    job_rate: fail(t('jobs.pricing.stale'), 'money.amount'),
  })
  if (err) return err
  if (repeat && !contract) {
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
  const { db, user } = ctx
  must(user, { a: 'jobs.money' })
  const p = z.object({ client: jobSchema.shape.client, notBillable: z.boolean(), parent: optText(120).nullable(), version: z.number().int().min(0) }).safeParse(input)
  if (!p.success) return fail(t('server.invalidRecord'))
  const v = p.data
  const client = v.client.replace(/\s+/g, ' ')
  const before = await db.prepare(`SELECT not_billable, parent, version FROM job_client_preferences WHERE client = ?`).bind(client).first<{ not_billable: number; parent: string | null; version: number }>()
  let parent = v.parent === undefined ? (before?.parent ?? null) : v.parent?.replace(/\s+/g, ' ') || null
  if (parent) {
    const wanted = foldJobText(parent)
    if (wanted === foldJobText(client)) return fail(t('jobs.parent.same'), 'parent')
    const names = await db.prepare(`SELECT client AS name FROM jobs WHERE archived_at IS NULL UNION SELECT parent FROM job_client_preferences WHERE parent IS NOT NULL`).all<{ name: string }>()
    parent = names.results.find((n) => n.name === parent)?.name ?? names.results.find((n) => foldJobText(n.name) === wanted)?.name ?? parent
  }
  const err = await commit(ctx, [
    assertion(db, 'job_stale', `COALESCE((SELECT version FROM job_client_preferences WHERE client = ?), 0) <> ?`, client, v.version),
    ...(parent ? [assertion(db, 'client_parent', `EXISTS (SELECT 1 FROM job_client_preferences WHERE (client = ? AND parent IS NOT NULL) OR parent = ?)`, parent, client)] : []),
    db.prepare(`INSERT INTO job_client_preferences (client, not_billable, parent, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(client) DO UPDATE SET not_billable = excluded.not_billable, parent = excluded.parent, version = job_client_preferences.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(client, v.notBillable ? 1 : 0, parent, user.id, nowIso()),
    audit(db, { actorId: user.id, action: 'job.clientPreference', entityType: 'settings', before: before ?? undefined, after: { client, notBillable: v.notBillable, parent } }),
  ], [], { job_stale: fail(t('server.jobs.stale')), client_parent: fail(t('jobs.parent.nested'), 'parent') })
  return err ?? { ok: true }
}
