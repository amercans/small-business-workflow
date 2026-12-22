import { foldJobText } from '#/lib/jobs'
import { assertion, type Db, type Stmt } from '../db/d1'

export interface Series {
  id: string
  client: string
  title: string
  unit: string | null
  contract: { first: string; last: string } | null
  rollingFrom: string | null
}

interface Candidate {
  client: string
  title: string
  unit: string | null
  recurrence_source_id: string | null
}

function overlap(s: Series): { sql: string; params: string[] } | null {
  if (s.contract) {
    const { first, last } = s.contract
    return {
      sql: `((contract = 1 AND substr(start_date, 1, 7) <= ? AND substr(end_date, 1, 7) >= ?) OR (contract = 0 AND repeat_monthly = 1 AND repeat_from <= ?) OR (recurrence_source_id IS NOT NULL AND occurrence_month BETWEEN ? AND ?))`,
      params: [last, first, last, first, last],
    }
  }
  return s.rollingFrom ? { sql: `(contract = 1 AND substr(end_date, 1, 7) >= ?)`, params: [s.rollingFrom] } : null
}

const identity = (j: { client: string; title: string; unit: string | null }) => foldJobText([j.client, j.title, j.unit ?? ''].join('\n'))

export async function seriesConflict(db: Db, s: Series): Promise<boolean> {
  const o = overlap(s)
  if (!o) return false
  const rows = await db.prepare(`SELECT client, title, unit, recurrence_source_id FROM jobs WHERE archived_at IS NULL AND id <> ? AND ${o.sql}`).bind(s.id, ...o.params).all<Candidate>()
  return rows.results.some((r) => r.recurrence_source_id === s.id || identity(r) === identity(s))
}

export function seriesGuard(db: Db, s: Series): Stmt[] {
  const o = overlap(s)
  if (!o) return []
  return [
    assertion(
      db,
      'job_overlap',
      `EXISTS (SELECT 1 FROM jobs WHERE archived_at IS NULL AND id <> ? AND ${o.sql} AND (recurrence_source_id = ? OR (client = ? AND title = ? AND COALESCE(unit, '') = ?)))`,
      s.id, ...o.params, s.id, s.client, s.title, s.unit ?? '',
    ),
  ]
}
