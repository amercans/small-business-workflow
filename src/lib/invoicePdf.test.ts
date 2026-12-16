import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { extractInvoiceText, pdfTextOperators, suggestInvoiceFields } from './invoicePdf'
import { missingInvoiceMonths, normalizeFirm } from './invoice'
import { setFallbackLocale } from '#/i18n'

const text = 'BT (Supplier: Supplier A) Tj (Invoice no: INV-1) Tj (Invoice date: 2026-10-10) Tj (Net amount: 1,234.50) Tj (VAT rate: 20) Tj (EUR) Tj ET'
describe('local invoice PDF suggestions', () => {
  it('reads literal and compressed PDF text without network access', async () => {
    expect(suggestInvoiceFields(pdfTextOperators(text))).toMatchObject({ firm: 'Supplier A', no: 'INV-1', date: '2026-10-10', net: 1234.5, vatRate: 20, currency: 'EUR' })
    const compressed = deflateSync(text)
    const file = new File(['%PDF-1.4\n<< /Filter /FlateDecode >>\nstream\n', compressed, '\nendstream'], 'invoice.pdf', { type: 'application/pdf' })
    expect(suggestInvoiceFields(await extractInvoiceText(file)).no).toBe('INV-1')
  })
  it('handles Turkish labels and avoids ambiguous or invalid suggestions', () => {
    expect(suggestInvoiceFields('Fatura No: INV-2\nFatura tarihi: 10.10.2026\nMatrah: 1.234,50\nKDV oranı: %20\nTRY')).toMatchObject({ no: 'INV-2', date: '2026-10-10', net: 1234.5, vatRate: 20, currency: 'TRY' })
    expect(suggestInvoiceFields('Invoice no: INV-1\nInvoice no: INV-2').no).toBeUndefined()
    expect(suggestInvoiceFields('EUR USD').currency).toBeUndefined()
    expect(suggestInvoiceFields('Invoice date: 31.02.2026').date).toBeUndefined()
  })
  it('falls back to manual entry for encrypted or image-only PDFs', async () => {
    expect(await extractInvoiceText(new File(['%PDF-1.4 /Encrypt '+text], 'invoice.pdf'))).toBe('')
    expect(suggestInvoiceFields(await extractInvoiceText(new File(['%PDF-1.4 image'], 'invoice.pdf'))).no).toBeUndefined()
  })
  it('does not change company identity with UI language', () => {
    setFallbackLocale('tr'); const tr = normalizeFirm('  FİRMA  A ')
    setFallbackLocale('en'); expect(normalizeFirm('  FİRMA A ')).toBe(tr)
    setFallbackLocale('tr')
  })
  it('computes missing months using expectations and non-rejected incoming invoices', () => {
    const firm = { id: 'firm', expectedFrom: '2026-08', expectedTo: '' }
    expect(missingInvoiceMonths(firm, [{ firmId: 'firm', date: '2026-08-01', direction: 'in', approval: 'pending' }, { firmId: 'firm', date: '2026-09-01', direction: 'in', approval: 'rejected' }, { firmId: 'firm', date: '2026-10-01', direction: 'out', approval: 'approved' }], 2026, '2026-10-21')).toEqual(['2026-09', '2026-10'])
    expect(missingInvoiceMonths({ ...firm, expectedFrom: '' }, [], 2026, '2026-10-21')).toEqual([])
    expect(missingInvoiceMonths({ ...firm, expectedTo: '2026-09' }, [], 2026, '2026-10-21')).toEqual(['2026-08', '2026-09'])
  })
})
