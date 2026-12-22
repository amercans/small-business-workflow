import { t } from '#/i18n'
import { jobSubtypeSchema, type JobSubtype } from '#/lib/jobs'
import { round2 } from '#/lib/money'
import { authorize, must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { assertion, audit, nowIso, toMinor, ulid, type Db } from '../db/d1'
import { commit, fail, type Fail } from '../submit'
import { jobTypeUsable } from './jobTypes'

interface SubtypeRow {
  id: string
  type_id: string
  label: string
  base_minor: number | null
  version: number
  archived_at: string | null
}

const COLS = 'id, type_id, label, base_minor, version, archived_at'

export async function listJobSubtypes(db: Db, money: boolean): Promise<JobSubtype[]> {
  const rows = await db.prepare(`SELECT ${COLS} FROM job_subtypes ORDER BY archived_at IS NOT NULL, sort, created_at, id`).all<SubtypeRow>()
  return rows.results.map((r) => ({
    id: r.id,
    typeId: r.type_id,
    label: r.label,
    archived: !!r.archived_at,
    version: r.version,
    ...(money ? { basePrice: r.base_minor == null ? null : r.base_minor / 100 } : {}),
  }))
}

export async function jobSubtypeUsable(db: Db, id: string, kind: string, current?: unknown): Promise<boolean> {
  const row = await db.prepare(`SELECT archived_at FROM job_subtypes WHERE id = ? AND type_id = ?`).bind(id, kind).first<{ archived_at: string | null }>()
  return !!row && (!row.archived_at || current === id)
}

export async function saveJobSubtype(ctx: Ctx, input: unknown): Promise<{ ok: true; subtypes: JobSubtype[] } | Fail> {
  const { db, user } = ctx
  must(user, { a: 'user.manage' })
  const p = jobSubtypeSchema.safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? t('server.invalidRecord'), String(p.error.issues[0]?.path[0] ?? 'label'))
  const v = p.data
  if (v.basePrice !== undefined) must(user, { a: 'jobs.money' })
  const money = authorize(user, { a: 'jobs.money' }).ok
  const now = nowIso()
  const label = v.label.replace(/\s+/g, ' ')
  const errors = { job_subtype_stale: fail(t('settings.subtypes.stale')), unique: fail(t('settings.subtypes.duplicate'), 'label') }
  if (!v.id) {
    if (!(await jobTypeUsable(db, v.typeId))) return fail(t('settings.jobTypes.notFound'))
    const id = ulid()
    const base = v.basePrice == null ? null : toMinor(round2(v.basePrice))
    const err = await commit(
      ctx,
      [
        db
          .prepare(`INSERT INTO job_subtypes (id, type_id, label, base_minor, sort, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 10 FROM job_subtypes), ?, ?, ?, ?)`)
          .bind(id, v.typeId, label, base, now, user.id, now, user.id),
        audit(db, { actorId: user.id, action: 'jobSubtype.create', entityType: 'settings', entityId: id, after: { typeId: v.typeId, label, baseMinor: base } }),
      ],
      [],
      errors,
    )
    return err ?? { ok: true, subtypes: await listJobSubtypes(db, money) }
  }
  const row = await db.prepare(`SELECT ${COLS} FROM job_subtypes WHERE id = ? AND type_id = ?`).bind(v.id, v.typeId).first<SubtypeRow>()
  if (!row) return fail(t('settings.subtypes.notFound'))
  const base = v.basePrice === undefined ? row.base_minor : v.basePrice === null ? null : toMinor(round2(v.basePrice))
  const err = await commit(
    ctx,
    [
      assertion(db, 'job_subtype_stale', `NOT EXISTS (SELECT 1 FROM job_subtypes WHERE id = ? AND version = ?)`, v.id, v.version ?? 0),
      db
        .prepare(`UPDATE job_subtypes SET label = ?, base_minor = ?, archived_at = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?`)
        .bind(label, base, v.archived ? (row.archived_at ?? now) : null, now, user.id, v.id, v.version ?? 0),
      audit(db, {
        actorId: user.id, action: 'jobSubtype.update', entityType: 'settings', entityId: v.id,
        before: { label: row.label, baseMinor: row.base_minor, archived: !!row.archived_at }, after: { label, baseMinor: base, archived: v.archived },
      }),
    ],
    [],
    errors,
  )
  return err ?? { ok: true, subtypes: await listJobSubtypes(db, money) }
}
