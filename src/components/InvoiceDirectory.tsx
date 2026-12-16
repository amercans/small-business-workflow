import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { mapInvoiceFirm, saveInvoiceFirm, saveInvoiceOptions, type Invoice, type InvoiceFirm, type InvoiceOptions } from '#/data/invoices'
import { missingInvoiceMonths } from '#/lib/invoice'
import { monthYear } from '#/lib/finance'
import { t } from '#/i18n'

export function InvoiceDirectory({ firms, invoices, options, today }: { firms: InvoiceFirm[]; invoices: Invoice[]; options: InvoiceOptions; today: string }) {
  const router = useRouter()
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [aliases, setAliases] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [invoiceId, setInvoiceId] = useState('')
  const [firmId, setFirmId] = useState('')
  const [year, setYear] = useState(Number(today.slice(0, 4)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const save = async (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    if (busy) return
    setBusy(true); setError(''); setSaved(false)
    try {
      const r = await action()
      if (!r.ok) setError(r.error)
      else { setSaved(true); await router.invalidate() }
    } finally { setBusy(false) }
  }
  const choose = (id: string) => {
    setSelected(id)
    const firm = firms.find((f) => f.id === id)
    setName(firm?.name ?? ''); setAliases(firm?.aliases.join('\n') ?? ''); setFrom(firm?.expectedFrom ?? ''); setTo(firm?.expectedTo ?? '')
  }
  const incoming = invoices.filter((i) => i.direction === 'in')
  const invoice = incoming.find((i) => i.id === invoiceId)
  const missing = firms.map((f) => ({ firm: f, months: missingInvoiceMonths(f, invoices, year, today) })).filter((f) => f.months.length)
  return <details className="glass mt-6 p-5">
    <summary className="cursor-pointer text-label font-semibold">{t('invoices.workspace.directory')}</summary>
    <fieldset disabled={busy} className="mt-4 grid gap-4">
      <label className="text-link">{t('invoices.workspace.company')}<select className="input mt-1" value={selected} onChange={(e) => choose(e.target.value)}><option value="">{t('invoices.workspace.newFirm')}</option>{firms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <label className="text-link">{t('invoices.workspace.name')}<input className="input mt-1" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></label>
      <label className="text-link">{t('invoices.workspace.aliases')}<textarea className="input mt-1" value={aliases} onChange={(e) => setAliases(e.target.value)} /></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-link">{t('invoices.workspace.from')}<input type="month" className="input mt-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="text-link">{t('invoices.workspace.to')}<input type="month" className="input mt-1" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
      <p className="text-micro text-muted">{t('invoices.workspace.expectedHint')}</p>
      <button type="button" className="btn btn-tint justify-self-start" disabled={!name.trim()} onClick={() => void save(() => saveInvoiceFirm({ id: selected || undefined, version: firms.find((f) => f.id === selected)?.version, name, aliases: aliases.split('\n').map((v) => v.trim()).filter(Boolean), expectedFrom: from, expectedTo: to }))}>{t('invoices.sheet.save')}</button>
      <h3 className="text-label font-semibold">{t('invoices.workspace.mapping')}</h3>
      <p className="text-micro text-muted">{t('invoices.workspace.mappingHint')}</p>
      <label className="text-link">{t('invoices.sheet.no')}<select className="input mt-1" value={invoiceId} onChange={(e) => { setInvoiceId(e.target.value); setFirmId(incoming.find((i) => i.id === e.target.value)?.firmId ?? '') }}><option value="">—</option>{incoming.map((i) => <option key={i.id} value={i.id}>{i.firm} · {i.no}{!i.firmId ? ` · ${t('invoices.workspace.unmapped')}` : ''}</option>)}</select></label>
      <label className="text-link">{t('invoices.workspace.company')}<select className="input mt-1" value={firmId} onChange={(e) => setFirmId(e.target.value)}><option value="">{t('invoices.workspace.unmapped')}</option>{firms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <button type="button" className="btn btn-tint justify-self-start" disabled={!invoice} onClick={() => invoice && void save(() => mapInvoiceFirm({ id: invoice.id, version: invoice.version, firmId: firmId || null }))}>{t('invoices.sheet.save')}</button>
      <label className="flex items-center gap-2 text-link"><input type="checkbox" checked={options.allIncomingForUploaders} onChange={(e) => void save(() => saveInvoiceOptions({ ...options, allIncomingForUploaders: e.target.checked }))} />{t('invoices.workspace.allIncoming')}</label>
      <label className="flex items-center gap-2 text-link"><input type="checkbox" checked={options.ccUploader} onChange={(e) => void save(() => saveInvoiceOptions({ ...options, ccUploader: e.target.checked }))} />{t('invoices.workspace.cc')}</label>
    </fieldset>
    {error && <p role="alert" className="mt-3 text-link text-status-rejected">{error}</p>}
    {saved && <p role="status" className="mt-3 text-link text-status-approved">{t('invoices.workspace.saved')}</p>}
    <h3 className="mt-6 text-label font-semibold">{t('invoices.workspace.missing')}</h3>
    <label className="mt-2 block text-link">{t('invoices.workspace.year')}<input type="number" min={1900} max={9999} value={year} className="input mt-1" onChange={(e) => setYear(Number(e.target.value))} /></label>
    <p className="mt-2 text-micro text-muted">{t('invoices.workspace.missingHint')}</p>
    {missing.length ? <ul className="mt-3 space-y-2">{missing.map(({ firm, months }) => <li key={firm.id} className="text-link"><b>{firm.name}</b>: {months.map(monthYear).join(', ')}</li>)}</ul> : <p className="mt-3 text-link text-muted">{t('invoices.workspace.noMissing')}</p>}
  </details>
}
