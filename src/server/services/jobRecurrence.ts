import { localDay } from '#/lib/day'
import { nowIso, ulid, type Db, type Stmt } from '../db/d1'

function moveDay(day: string | null, source: string, target: string): string | null {
  if (!day) return null
  const offset = (Number(target.slice(0, 4)) - Number(source.slice(0, 4))) * 12 + Number(target.slice(5, 7)) - Number(source.slice(5, 7))
  const d = new Date(`${day}T00:00:00Z`)
  const wanted = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + offset)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(wanted, last))
  return d.toISOString().slice(0, 10)
}

export async function materializeRecurringJobs(db: Db, today: string, month: string): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < today.slice(0, 7)) return
  const templates = await db.prepare(`SELECT id, version, client, title, unit, kind, start_date, end_date, note, amount_minor, not_billable, created_by, created_at, updated_by
    FROM jobs WHERE archived_at IS NULL AND repeat_monthly = 1 AND contract = 0 AND recurrence_source_id IS NULL AND repeat_from <= ?
    AND NOT EXISTS (SELECT 1 FROM jobs occurrence WHERE occurrence.recurrence_source_id = jobs.id AND occurrence.occurrence_month = ?)`).bind(month, month).all<{
      id: string; version: number; client: string; title: string; unit: string | null; kind: string; start_date: string | null; end_date: string | null; note: string | null; amount_minor: number | null; not_billable: number; created_by: string; created_at: string; updated_by: string
    }>()
  for (const row of templates.results) {
    const id = ulid(), now = nowIso()
    const sourceMonth = (row.end_date ?? row.start_date ?? localDay(row.created_at)).slice(0, 7)
    const start = moveDay(row.start_date, sourceMonth, month)
    const end = moveDay(row.end_date, sourceMonth, month) ?? start ?? `${month}-01`
    const stmts: Stmt[] = [db.prepare(`INSERT INTO jobs (id, client, title, unit, kind, status, start_date, end_date, note, amount_minor, not_billable, subtype_id, effort_pct, recurrence_source_id, occurrence_month, created_at, created_by, updated_at, updated_by)
      SELECT ?, client, title, unit, kind, 'done', ?, ?, note, amount_minor, not_billable, subtype_id, effort_pct, id, ?, ?, updated_by, ?, updated_by FROM jobs
      WHERE id = ? AND version = ? AND repeat_monthly = 1 AND contract = 0 AND archived_at IS NULL AND repeat_from <= ?
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE recurrence_source_id = ? AND occurrence_month = ?)`)
      .bind(id, start, end, month, now, now, row.id, row.version, month, row.id, month)]
    const items = await db.prepare(`SELECT id FROM job_items WHERE job_id = ? AND archived_at IS NULL AND amount_minor > 0`).bind(row.id).all<{ id: string }>()
    for (const item of items.results) stmts.push(db.prepare(`INSERT INTO job_items (id, job_id, title, unit, amount_minor, sort, created_by, updated_by)
      SELECT ?, ?, i.title, i.unit, i.amount_minor, i.sort, j.created_by, j.updated_by FROM job_items i JOIN jobs j ON j.id = ?
      WHERE i.id = ? AND i.job_id = ? AND i.archived_at IS NULL AND i.amount_minor > 0`).bind(ulid(), id, id, item.id, row.id))
    const auditId = ulid()
    stmts.push(db.prepare(`INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, after_json)
      SELECT ?, updated_by, 'job.recur', 'invoice', id, ? FROM jobs WHERE id = ?`).bind(auditId, JSON.stringify({ sourceId: row.id, month }), id))
    await db.batch(stmts)
  }
}
