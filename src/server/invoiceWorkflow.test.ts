import { describe, expect, it } from 'vitest'
import { form, pdf, setup } from './testkit'
import { createInvoice, listInvoices } from './services/manage'
import { canReadInvoice, invoiceWorkspace, invoiceDirectory, invoiceOptions, mapInvoiceFirm, resolveInvoiceFirm, saveInvoiceFirm, saveInvoiceOptions } from './services/invoiceDirectory'
import { approvedInvoiceMail } from './accounting'
import { attachmentForRead } from './db/attachments'

const input = (patch: Record<string, unknown> = {}) => form({ direction: 'in', fileName: 'invoice.pdf', file: pdf('invoice.pdf'), firm: 'Supplier A', no: 'INV-1', date: '2026-10-10', net: 100, vatRate: 20, toInventory: false, costKind: 'direct', items: [], ...patch })
const company = (patch: Record<string, unknown> = {}) => ({ name: 'Supplier A', aliases: ['Supplier alias'], expectedFrom: '2026-01', expectedTo: '', ...patch })

describe('invoice workflow', () => {
  it('defaults to own incoming invoices and expands only for permitted uploaders', async () => {
    const w = setup()
    await createInvoice(w.ctx('manager'), input())
    await createInvoice(w.ctx('manager'), input({ direction: 'out', no: 'OUT-1', due: '2026-10-20' }))
    await createInvoice(w.ctx('employeeB'), input({ no: 'OWN-1' }))
    expect(await invoiceOptions(w.db)).toEqual({ allIncomingForUploaders: false, ccUploader: false })
    expect(await listInvoices(w.ctx('employeeB'))).toHaveLength(1)
    expect((await saveInvoiceOptions(w.ctx('manager'), { allIncomingForUploaders: true, ccUploader: false })).ok).toBe(true)
    const all = await listInvoices(w.ctx('employeeB'))
    expect(all).toHaveLength(2)
    expect(all.every((i) => i.direction === 'in')).toBe(true)
    await expect(listInvoices(w.ctx('employeeA'))).rejects.toMatchObject({ status: 403 })
    expect(await canReadInvoice(w.db, w.users.employeeA, { uploadedBy: w.users.manager.id, direction: 'in' })).toBe(false)
    expect(await canReadInvoice(w.db, w.users.employeeB, { uploadedBy: w.users.employeeB.id, direction: 'out' })).toBe(false)
    expect(await canReadInvoice(w.db, w.users.inactive, { uploadedBy: w.users.manager.id, direction: 'in' })).toBe(false)
  })

  it('applies incoming PDF permissions and revokes expanded access immediately', async () => {
    const w = setup()
    const created = await createInvoice(w.ctx('manager'), input())
    if (!created.ok) throw new Error(created.error)
    const file = await attachmentForRead(w.db, created.invoice.fileId!)
    expect(file?.parent.kind).toBe('invoice')
    if (file?.parent.kind !== 'invoice') throw new Error('invoice attachment')
    expect(await canReadInvoice(w.db, w.users.employeeB, file.parent)).toBe(false)
    await saveInvoiceOptions(w.ctx('manager'), { allIncomingForUploaders: true, ccUploader: false })
    expect(await canReadInvoice(w.db, w.users.employeeB, file.parent)).toBe(true)
    await saveInvoiceOptions(w.ctx('manager'), { allIncomingForUploaders: false, ccUploader: false })
    expect(await canReadInvoice(w.db, w.users.employeeB, file.parent)).toBe(false)
  })

  it('protects directory, matching and options from employees', async () => {
    const w = setup()
    await saveInvoiceFirm(w.ctx('manager'), company())
    await expect(invoiceDirectory(w.ctx('employeeB'))).rejects.toMatchObject({ status: 403 })
    expect((await invoiceWorkspace(w.ctx('employeeB'))).firms).toEqual([])
    await expect(saveInvoiceFirm(w.ctx('employeeB'), company())).rejects.toMatchObject({ status: 403 })
    await expect(mapInvoiceFirm(w.ctx('employeeB'), {})).rejects.toMatchObject({ status: 403 })
    await expect(saveInvoiceOptions(w.ctx('employeeB'), { allIncomingForUploaders: true, ccUploader: true })).rejects.toMatchObject({ status: 403 })
  })

  it('resolves alternative names and rejects duplicates across aliases', async () => {
    const w = setup()
    expect((await saveInvoiceFirm(w.ctx('manager'), company())).ok).toBe(true)
    const firms = await invoiceDirectory(w.ctx('manager'))
    expect(firms).toHaveLength(1)
    expect(await resolveInvoiceFirm(w.db, '  Supplier   alias ')).toBe(firms[0].id)
    const a = await createInvoice(w.ctx('employeeB'), input({ firm: 'Supplier alias', firmId: 'X'.repeat(26) }))
    expect(a.ok).toBe(true)
    if (!a.ok) throw new Error(a.error)
    expect(a.invoice.firmId).toBe(firms[0].id)
    const duplicate = await createInvoice(w.ctx('manager'), input())
    expect(duplicate.ok).toBe(false)
    expect(await listInvoices(w.ctx('manager'))).toHaveLength(1)
    expect((await saveInvoiceFirm(w.ctx('manager'), company({ name: 'Supplier B', aliases: ['Supplier alias'] }))).ok).toBe(false)
    expect(await invoiceDirectory(w.ctx('manager'))).toHaveLength(1)
  })

  it('keeps explicit matching versioned and rejects a duplicate mapping', async () => {
    const w = setup()
    await saveInvoiceFirm(w.ctx('manager'), company())
    const [firm] = await invoiceDirectory(w.ctx('manager'))
    const a = await createInvoice(w.ctx('manager'), input())
    const b = await createInvoice(w.ctx('manager'), input({ firm: 'Supplier B' }))
    if (!a.ok || !b.ok) throw new Error('invoice create')
    expect((await mapInvoiceFirm(w.ctx('manager'), { id: b.invoice.id, version: 1, firmId: firm.id })).ok).toBe(false)
    expect((await mapInvoiceFirm(w.ctx('manager'), { id: b.invoice.id, version: 1, firmId: null })).ok).toBe(true)
    expect((await mapInvoiceFirm(w.ctx('manager'), { id: b.invoice.id, version: 1, firmId: null })).ok).toBe(false)
  })

  it('preserves firm aliases on conflicting or stale edits', async () => {
    const w = setup()
    await saveInvoiceFirm(w.ctx('manager'), company())
    const [firm] = await invoiceDirectory(w.ctx('manager'))
    expect((await saveInvoiceFirm(w.ctx('manager'), { ...company(), id: firm.id, version: firm.version })).ok).toBe(true)
    expect((await saveInvoiceFirm(w.ctx('manager'), { ...company({ aliases: [] }), id: firm.id, version: firm.version })).ok).toBe(false)
    expect(await resolveInvoiceFirm(w.db, 'Supplier alias')).toBe(firm.id)
    expect((await saveInvoiceFirm(w.ctx('manager'), company({ expectedFrom: '', expectedTo: '2026-01' }))).ok).toBe(false)
  })

  it('CCs eligible uploaders only when explicitly enabled', async () => {
    const w = setup()
    const a = await createInvoice(w.ctx('approver'), input())
    if (!a.ok) throw new Error(a.error)
    expect(w.db.raw.prepare('SELECT cc_extra FROM accounting_outbox WHERE entity_id = ?').get(a.invoice.id)).toMatchObject({ cc_extra: null })
    await saveInvoiceOptions(w.ctx('manager'), { allIncomingForUploaders: false, ccUploader: true })
    const b = await createInvoice(w.ctx('approver'), input({ no: 'INV-2' }))
    if (!b.ok) throw new Error(b.error)
    expect(w.db.raw.prepare('SELECT cc_extra FROM accounting_outbox WHERE entity_id = ?').get(b.invoice.id)).toMatchObject({ cc_extra: w.users.approver.email })
    w.db.raw.prepare('UPDATE users SET can_login = 0 WHERE id = ?').run(w.users.approver.id)
    const c = await createInvoice(w.ctx('approver'), input({ no: 'INV-3' }))
    if (!c.ok) throw new Error(c.error)
    expect(w.db.raw.prepare('SELECT cc_extra FROM accounting_outbox WHERE entity_id = ?').get(c.invoice.id)).toMatchObject({ cc_extra: null })
    expect(await approvedInvoiceMail(w.db, c.invoice.id, null, '2026-10-21')).not.toBeNull()
  })
})
