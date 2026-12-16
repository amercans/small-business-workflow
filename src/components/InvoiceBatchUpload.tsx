import { useRef, useState } from 'react'
import { InvoiceSheet } from './InvoiceSheet'
import { validateFile } from './FileField'
import type { Invoice, InvoiceFirm } from '#/data/invoices'
import { t } from '#/i18n'

export function InvoiceBatchUpload({ inOnly, firms, onAdded }: { inOnly: boolean; firms: InvoiceFirm[]; onAdded: (invoice: Invoice, assets: number) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [queue, setQueue] = useState<File[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const pick = (files: File[]) => {
    if (queue.length) return
    if (!files.length) return
    if (files.length > 20 || files.reduce((n, f) => n + f.size, 0) > 50 * 1024 * 1024) { setError(t('invoices.workflow.batchLimit')); return }
    const invalid = files.map((f) => validateFile(f, true)).find(Boolean)
    if (invalid) { setError(invalid); return }
    setError('')
    setTotal(files.length)
    setQueue(files)
  }
  const close = () => { setQueue([]); requestAnimationFrame(() => button.current?.focus()) }
  const advance = () => {
    setQueue((q) => q.slice(1))
    if (queue.length === 1) requestAnimationFrame(() => button.current?.focus())
  }
  return <>
    <div className="glass mt-6 border border-dashed border-hairline p-5" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick([...e.dataTransfer.files]) }}>
      <p className="text-label font-medium">{t('invoices.workflow.drop')}</p>
      <p className="mt-1 text-micro text-muted">{t('invoices.workflow.batchHint')}</p>
      <button ref={button} type="button" data-k="invoice-batch" className="btn btn-tint mt-3" disabled={!!queue.length} onClick={() => input.current?.click()}>{t('invoices.workflow.pick')}</button>
      <input ref={input} type="file" multiple accept=".pdf,application/pdf" className="sr-only" aria-label={t('invoices.workflow.pick')} onChange={(e) => { pick([...e.target.files ?? []]); e.target.value = '' }} />
      {error && <p role="alert" className="mt-2 text-link text-status-rejected">{error}</p>}
    </div>
    {queue[0] && <InvoiceSheet key={`${total - queue.length}-${queue[0].name}`} open onSkip={advance} onClose={close} initialFile={queue[0]} batchLabel={t('invoices.workflow.progress', { current: total - queue.length + 1, total, file: queue[0].name })} inOnly={inOnly} canLink={!inOnly} firms={firms} returnKey="invoice-batch" onAdded={(invoice, assets) => { onAdded(invoice, assets); advance() }} />}
  </>
}
