import { z } from 'zod'
import { t } from '#/i18n'
import { normalizeFirm } from '#/lib/invoice'
import type { AuthUser } from '../auth/authorize'
import { authorize, must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { audit, failedAssertion, isUniqueViolation, ulid, type Db } from '../db/d1'
import { readSetting, writeSetting } from '../settings'
import { fail } from '../submit'

export interface InvoiceOptions {
  allIncomingForUploaders: boolean
  ccUploader: boolean
}
export interface InvoiceFirm {
  id: string
  name: string
  aliases: string[]
  expectedFrom: string
  expectedTo: string
  version: number
}
export const INVOICE_OPTIONS = 'invoice_workflow'
export async function invoiceOptions(db: Db): Promise<InvoiceOptions> {
  const v = await readSetting<Partial<InvoiceOptions> | null>(db, INVOICE_OPTIONS, null)
  return { allIncomingForUploaders: v?.allIncomingForUploaders === true, ccUploader: v?.ccUploader === true }
}

export async function canReadInvoice(db: Db, user: AuthUser, invoice: { uploadedBy: string; direction?: 'in' | 'out' }): Promise<boolean> {
  if (user.role === 'employee' && invoice.direction !== 'in') return false
  if (authorize(user, { a: 'invoice.read', uploadedBy: invoice.uploadedBy }).ok) return true
  return user.status === 'active' && user.role === 'employee' && user.canUploadInvoices && invoice.direction === 'in' && (await invoiceOptions(db)).allIncomingForUploaders
}

export async function resolveInvoiceFirm(db: Db, name: string): Promise<string | null> {
  return (await db.prepare('SELECT firm_id FROM invoice_firm_aliases WHERE normalized = ? AND archived_at IS NULL').bind(normalizeFirm(name)).first<{ firm_id: string }>())?.firm_id ?? null
}

export async function invoiceDirectory(ctx: Ctx): Promise<InvoiceFirm[]> {
  must(ctx.user, { a: 'invoice.update' })
  const firms = (await ctx.db.prepare('SELECT id, name, expected_from, expected_to, version FROM invoice_firms ORDER BY name').all<{ id: string; name: string; expected_from: string | null; expected_to: string | null; version: number }>()).results
  const aliases = (await ctx.db.prepare('SELECT firm_id, name FROM invoice_firm_aliases WHERE archived_at IS NULL ORDER BY name').all<{ firm_id: string; name: string }>()).results
  return firms.map((f) => ({ id: f.id, name: f.name, version: f.version, expectedFrom: f.expected_from ?? '', expectedTo: f.expected_to ?? '', aliases: aliases.filter((a) => a.firm_id === f.id && a.name !== f.name).map((a) => a.name) }))
}

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const firmSchema = z.object({ id: z.string().length(26).optional(), version: z.number().int().positive().optional(), name: z.string().trim().min(1).max(200), aliases: z.array(z.string().trim().min(1).max(200)).max(50), expectedFrom: month.or(z.literal('')), expectedTo: month.or(z.literal('')) }).refine((v) => !v.expectedTo || (!!v.expectedFrom && v.expectedTo >= v.expectedFrom))

export async function saveInvoiceFirm(ctx: Ctx, input: unknown) {
  must(ctx.user, { a: 'invoice.update' })
  const p = firmSchema.safeParse(input)
  if (!p.success) return fail(t('invoices.workflow.invalidFirm'))
  const v = p.data
  const id = v.id ?? ulid()
  const names = [...new Map([v.name, ...v.aliases].map((name) => [normalizeFirm(name), name])).entries()]
  const stmts = v.id ? [ctx.db.prepare('UPDATE invoice_firms SET name = ?, expected_from = ?, expected_to = ?, version = version + 1 WHERE id = ? AND version = ?').bind(v.name, v.expectedFrom || null, v.expectedTo || null, id, v.version ?? 0), ctx.db.prepare("INSERT INTO assertions(code) SELECT 'invoice_stale' WHERE changes() = 0")] : [ctx.db.prepare('INSERT INTO invoice_firms(id, name, expected_from, expected_to) VALUES (?, ?, ?, ?)').bind(id, v.name, v.expectedFrom || null, v.expectedTo || null)]
  stmts.push(ctx.db.prepare('UPDATE invoice_firm_aliases SET archived_at = ? WHERE firm_id = ? AND archived_at IS NULL').bind(new Date().toISOString(), id))
  for (const [normalized, name] of names) stmts.push(ctx.db.prepare('INSERT INTO invoice_firm_aliases(id, normalized, name, firm_id) VALUES (?, ?, ?, ?)').bind(ulid(), normalized, name, id))
  stmts.push(audit(ctx.db, { actorId: ctx.user.id, action: 'invoice.firm.save', entityType: 'invoice', entityId: id, after: v }))
  try { await ctx.db.batch(stmts) } catch (e) {
    if (isUniqueViolation(e)) return fail(t('invoices.workflow.aliasExists'))
    if (failedAssertion(e, ['invoice_stale'])) return fail(t('server.invoices.stale'))
    throw e
  }
  return { ok: true as const }
}

export async function mapInvoiceFirm(ctx: Ctx, input: unknown) {
  must(ctx.user, { a: 'invoice.update' })
  const p = z.object({ id: z.string().length(26), firmId: z.string().length(26).nullable(), version: z.number().int().positive() }).safeParse(input)
  if (!p.success) return fail(t('invoices.workflow.invalidFirm'))
  const v = p.data
  try {
    await ctx.db.batch([
      ctx.db.prepare('UPDATE invoices SET firm_id = ?, version = version + 1, updated_by = ?, updated_at = ? WHERE id = ? AND version = ? AND archived_at IS NULL').bind(v.firmId, ctx.user.id, new Date().toISOString(), v.id, v.version),
      ctx.db.prepare("INSERT INTO assertions(code) SELECT 'invoice_stale' WHERE changes() = 0"),
      audit(ctx.db, { actorId: ctx.user.id, action: 'invoice.firm.map', entityType: 'invoice', entityId: v.id, after: { firmId: v.firmId } }),
    ])
  } catch (e) {
    if (failedAssertion(e, ['invoice_duplicate'])) return fail(t('server.invoices.duplicate'))
    if (failedAssertion(e, ['invoice_stale'])) return fail(t('server.invoices.stale'))
    if (/FOREIGN KEY/.test(String(e))) return fail(t('invoices.workflow.invalidFirm'))
    throw e
  }
  return { ok: true as const }
}

export async function saveInvoiceOptions(ctx: Ctx, input: unknown) {
  must(ctx.user, { a: 'invoice.update' })
  const p = z.object({ allIncomingForUploaders: z.boolean(), ccUploader: z.boolean() }).safeParse(input)
  if (!p.success) return fail(t('invoices.workflow.invalidFirm'))
  await ctx.db.batch([writeSetting(ctx.db, INVOICE_OPTIONS, p.data, ctx.user.id), audit(ctx.db, { actorId: ctx.user.id, action: 'invoice.options', entityType: 'invoice', after: p.data })])
  return { ok: true as const }
}

export async function invoiceWorkspace(ctx: Ctx) {
  must(ctx.user, { a: 'invoice.list' })
  const options = await invoiceOptions(ctx.db)
  if (!authorize(ctx.user, { a: 'invoice.update' }).ok) return { firms: [], options: { ...options, ccUploader: false } }
  return { firms: await invoiceDirectory(ctx), options }
}

export async function hasInvoiceDuplicate(db: Db, v: { id?: string; direction: 'in' | 'out'; no: string; firm: string; firmId: string | null }): Promise<boolean> {
  const rows = (await db.prepare('SELECT id, counterparty, firm_id FROM invoices WHERE direction = ? AND lower(trim(invoice_no)) = lower(?) AND archived_at IS NULL').bind(v.direction, v.no.trim()).all<{ id: string; counterparty: string; firm_id: string | null }>()).results
  for (const row of rows) {
    if (row.id === v.id) continue
    if (normalizeFirm(row.counterparty) === normalizeFirm(v.firm)) return true
    if (v.firmId && (row.firm_id === v.firmId || (!row.firm_id && await resolveInvoiceFirm(db, row.counterparty) === v.firmId))) return true
  }
  return false
}
