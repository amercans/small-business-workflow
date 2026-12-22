import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { ConfirmDialog } from './ConfirmDialog'
import { Field, fieldA11y } from './Field'
import { Icon } from './Icon'
import { LinkedInvoices } from './LinkedInvoices'
import { MoneyInput } from './MoneyInput'
import { RequestSheet, SheetAside, SheetLayout } from './RequestSheet'
import { Select } from './Select'
import { archiveJob, saveClientPreference, saveJob, type Job, type JobsPage, type PricedJob } from '#/data/jobs'
import { localDay } from '#/lib/day'
import { monthYear } from '#/lib/finance'
import { becomesContract, spanMonths, spansMonths } from '#/lib/jobPeriods'
import { EFFORTS, jobMoneySchema, jobSchema, jobTypeLabel, suggestedPrice, type JobKind, type JobSubtype, type JobType } from '#/lib/jobs'
import { formatDay } from '#/lib/leave'
import { formatAmount, formatMoney, parseMoney } from '#/lib/money'
import { useSubmit, type FailResult } from '#/lib/useSubmit'
import { intlLocale, t, tn } from '#/i18n'

export interface JobTarget {
  job: Job | null
  focus?: 'amount'
}

const dayYear = (iso: string) => `${formatDay(iso)} ${iso.slice(0, 4)}`
const stamp = (iso: string) => dayYear(localDay(iso))
const times = (n: number) => `${new Intl.NumberFormat(intlLocale()).format(n)}×`
const clean = (name: string) => name.trim().replace(/\s+/g, ' ')

export function JobSheet({ target, page, onClose, onDone, onInvoicesChanged, returnKey }: { target: JobTarget | null; page: JobsPage; onClose: () => void; onDone: (message: string) => void; onInvoicesChanged: () => void; returnKey: string }) {
  const [confirming, setConfirming] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [discarding, setDiscarding] = useState(false)
  const dirty = useRef(false)
  const job = target?.job ?? null
  const archiveVersion = useRef<{ id: string; version: number } | null>(null)
  useEffect(() => {
    archiveVersion.current = job ? { id: job.id, version: job.version } : null
  }, [target === null, job?.id])

  const setDirty = useCallback((d: boolean) => {
    dirty.current = d
  }, [])

  const requestClose = () => {
    if (dirty.current) setDiscarding(true)
    else onClose()
  }

  async function doArchive() {
    if (!job || archiving) return
    setArchiving(true)
    const r: { ok: true } | FailResult = await archiveJob({ id: job.id, version: archiveVersion.current?.version ?? job.version })
    setArchiving(false)
    if (!r.ok) {
      setArchiveError(r.error)
      setConfirming(false)
      return
    }
    setConfirming(false)
    onClose()
    onDone(t('jobs.sheet.archived', { title: job.title }))
  }

  return (
    <>
      <RequestSheet open={target !== null} onClose={requestClose} returnFocusKey={returnKey}>
        {target !== null &&
          (page.canWrite ? (
            <JobForm
              key={job?.id ?? 'new'}
              job={job}
              page={page}
              focus={target.focus}
              archiveError={archiveError}
              onArchive={() => {
                setArchiveError('')
                setConfirming(true)
              }}
              onClose={onClose}
              onCancel={requestClose}
              onDirty={setDirty}
              onDone={onDone}
              onChanged={onInvoicesChanged}
            />
          ) : (
            job && <JobReadOnly job={job} types={page.types} subtypes={page.subtypes} onClose={onClose} onChanged={onInvoicesChanged} />
          ))}
      </RequestSheet>
      <ConfirmDialog
        open={confirming}
        title={t('jobs.sheet.deleteTitle')}
        body={job?.contract ? t('jobs.contract.deleteBody', { count: job.contract.months, title: job.title }) : job ? t('jobs.sheet.deleteBody', { title: job.title }) : ''}
        confirmLabel={t('jobs.sheet.deleteConfirm')}
        busy={archiving}
        onConfirm={doArchive}
        danger
        onCancel={() => setConfirming(false)}
      />
      <ConfirmDialog
        open={discarding}
        title={t('jobs.sheet.discardTitle')}
        body={t('jobs.sheet.discardBody')}
        confirmLabel={t('jobs.sheet.discardConfirm')}
        cancelLabel={t('jobs.sheet.backToEditing')}
        danger
        onConfirm={() => {
          setDiscarding(false)
          dirty.current = false
          onClose()
        }}
        onCancel={() => setDiscarding(false)}
      />
    </>
  )
}

const formSchema = z.object({ job: jobSchema, money: jobMoneySchema.optional() })

const pick = (errors: Record<string, string>, key: string) => errors[`job.${key}`] ?? errors[`money.${key}`] ?? errors[key]

function History({ job }: { job: Job }) {
  const changed = job.updatedAt.slice(0, 16) !== job.createdAt.slice(0, 16)
  return (
    <section aria-label={t('jobs.sheet.history')} className="mt-7.5 border-t border-hairline pt-4">
      <h4 className="text-micro font-semibold text-muted">{t('jobs.sheet.history')}</h4>
      <ul className="m-0 mt-2.5 flex list-none flex-col gap-2 p-0 text-link">
        <li className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-muted">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-status-cancelled" />
            {t('jobs.sheet.added')}
          </span>
          <span className="num text-muted">{stamp(job.createdAt)}</span>
        </li>
        {changed && (
          <li className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-muted">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-status-paid" />
              {t('jobs.sheet.lastChange')}
            </span>
            <span className="num text-muted">{stamp(job.updatedAt)}</span>
          </li>
        )}
      </ul>
    </section>
  )
}

const kindLabel = (types: JobType[], kind: JobKind) => jobTypeLabel(types.find((x) => x.id === kind), kind)

const KindChip = ({ label }: { label: string }) => (
  <p className="flex flex-wrap items-center gap-1.5">
    <span className="inline-flex h-6 items-center gap-1.25 rounded-full bg-wash px-2.5 text-micro font-semibold text-muted">
      <Icon name="jobs" size={12} strokeWidth={1.8} />
      {label}
    </span>
  </p>
)

const dates = (start: string | null | undefined, end: string | null | undefined) => (start && end ? `${dayYear(start)} – ${dayYear(end)}` : start ? dayYear(start) : end ? dayYear(end) : null)

const ContractLine = ({ from, to, months }: { from: string; to: string; months: number }) => (
  <p className="mt-3 text-link text-ink">
    {t('jobs.contract.preview', { from: monthYear(from), to: monthYear(to) })}
    <span className="mt-0.5 block text-small text-muted">{tn('jobs.contract.months', months)}</span>
  </p>
)

function JobReadOnly({ job, types, subtypes, onClose, onChanged }: { job: Job; types: JobType[]; subtypes: JobSubtype[]; onClose: () => void; onChanged: () => void }) {
  const row = (label: string, value: string | null) => (
    <div>
      <dt className="mb-1.5 text-micro font-semibold text-muted">{label}</dt>
      <dd className="m-0 text-label text-ink">{value || <span className="text-faint">—</span>}</dd>
    </div>
  )
  return (
    <SheetLayout
      title={job.title}
      subtitle={`${job.client}${job.unit ? ` · ${job.unit}` : ''}`}
      onSubmit={onClose}
      onCancel={onClose}
      hideSubmit
      cancelLabel={t('jobs.sheet.close')}
      summary={
        <div className="rounded-glass bg-surface p-4 max-lg:p-0">
          <KindChip label={kindLabel(types, job.kind)} />
          {job.contract && <ContractLine from={job.contract.from} to={job.contract.to} months={job.contract.months} />}
          {dates(job.start, job.end) && <p className="num mt-3 text-link text-muted">{dates(job.start, job.end)}</p>}
        </div>
      }
      aside={<SheetAside onay={t('jobs.sheet.readOnlyAside')} />}
    >
      <dl className="m-0 mt-5 flex flex-col gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          {row(t('jobs.sheet.client'), job.client)}
          {row(t('jobs.sheet.unit'), job.unit)}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {row(t('jobs.sheet.kind'), kindLabel(types, job.kind))}
          {row(t('jobs.sheet.subtype'), subtypes.find((x) => x.id === job.subtype)?.label ?? null)}
          {row(t('jobs.sheet.start'), job.start ? dayYear(job.start) : null)}
          {row(t('jobs.sheet.end'), job.end ? dayYear(job.end) : null)}
        </div>
        {row(t('jobs.sheet.note'), job.note)}
      </dl>
      {!!job.items?.length && <section className="mt-5"><h3 className="text-label font-semibold">{t('jobsWorkflow.items')}</h3><ul className="mt-2">{job.items.map(i => <li key={i.id} className="py-1 text-link">{i.title}{i.unit ? ` · ${i.unit}` : ''}</li>)}</ul></section>}
      {job.invoices && <LinkedInvoices className="mt-7.5 border-t border-hairline pt-5" kind="job" targetId={job.id} targetLabel={job.title} invoices={job.invoices} onChanged={onChanged} />}
      <History job={job} />
    </SheetLayout>
  )
}

function JobForm({
  job,
  page,
  focus,
  archiveError,
  onArchive,
  onClose,
  onCancel,
  onDirty,
  onDone,
  onChanged,
}: {
  job: Job | null
  page: JobsPage
  focus?: 'amount'
  archiveError: string
  onArchive: () => void
  onClose: () => void
  onCancel: () => void
  onDirty: (dirty: boolean) => void
  onDone: (message: string) => void
  onChanged: () => void
}) {
  const money = page.money
  const priced = money && job ? (job as PricedJob) : null
  const [editVersion] = useState(job?.version)
  const [client, setClient] = useState(job?.client ?? '')
  const [unit, setUnit] = useState(job?.unit ?? '')
  const [title, setTitle] = useState(job?.title ?? '')
  const [kind, setKind] = useState<JobKind | ''>(job?.kind ?? '')
  const [subtype, setSubtype] = useState(job?.subtype ?? '')
  const [effort, setEffort] = useState<number | null>(job ? (priced?.effort ?? null) : 1)
  const [manual, setManual] = useState(false)
  const [start, setStart] = useState(job?.start ?? '')
  const [end, setEnd] = useState(job?.end ?? '')
  const [note, setNote] = useState(job?.note ?? '')
  const [amount, setAmount] = useState(priced?.amount == null ? '' : formatAmount(priced.amount))
  const [notBillable, setNotBillable] = useState(priced?.notBillable ?? false)
  const [repeatMonthly, setRepeatMonthly] = useState(job?.repeatMonthly ?? false)
  const [items, setItems] = useState(() => (job?.items ?? []).map(i => ({ id: i.id as string | undefined, title: i.title, unit: i.unit ?? '', amount: i.amount == null ? '' : formatAmount(i.amount) })))
  const [defaultNotBillable, setDefaultNotBillable] = useState(page.clientPreferences?.find(p => p.client === job?.client)?.notBillable ?? false)
  const [parent, setParent] = useState(page.clientPreferences?.find(p => p.client === job?.client)?.parent ?? '')
  const [preferenceBusy, setPreferenceBusy] = useState(false)
  const [preferenceMessage, setPreferenceMessage] = useState('')
  const [preferenceVersion, setPreferenceVersion] = useState<number | null>(null)
  const amountRef = useRef<HTMLDivElement>(null)

  const subtypes = page.subtypes.filter((x) => x.typeId === kind && (!x.archived || x.id === job?.subtype))
  const basePrice = page.subtypes.find((x) => x.id === subtype)?.basePrice ?? null
  const oneOff = !job && !repeatMonthly && !notBillable && items.length === 0
  const rate = money && oneOff && basePrice != null ? { base: basePrice, effort: effort ?? 1, price: suggestedPrice(basePrice, effort ?? 1) } : null
  const suggested = rate && !manual ? rate : null
  const shownAmount = suggested ? formatAmount(suggested.price) : amount

  const contract = becomesContract(job && { repeat: job.repeatMonthly === true, contract: !!job.contract, start: job.start, end: job.end }, { repeat: repeatMonthly, start, end })
  const span = contract && start && end && start <= end ? { from: start.slice(0, 7), to: end.slice(0, 7), months: spanMonths(start, end) } : null
  const legacy = !!job?.repeatMonthly && !job.contract && repeatMonthly && spansMonths(job.start, job.end)
  const itemTotal = items.length && !items.some(i => parseMoney(i.amount) == null) ? items.reduce((sum, i) => sum + (parseMoney(i.amount) ?? 0), 0) : null

  const snap = JSON.stringify([client, unit, title, kind, subtype, effort, start, end, note, shownAmount, notBillable, items, repeatMonthly])
  const [initialSnap] = useState(snap)
  const isDirty = snap !== initialSnap
  useEffect(() => {
    onDirty(isDirty)
  }, [isDirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  useEffect(() => {
    if (focus !== 'amount') return
    const id = requestAnimationFrame(() => amountRef.current?.querySelector('input')?.focus())
    return () => cancelAnimationFrame(id)
  }, [focus])

  const amountN = parseMoney(shownAmount)
  const monthly = items.length ? itemTotal : amountN

  const { errors, warning, busy, run, clear } = useSubmit({
    schema: formSchema,
    submit: async (input) => {
      const sent = input as Parameters<typeof saveJob>[0]
      const result = await saveJob(sent)
      if (!result.ok && sent.money?.suggestion) onChanged()
      return result
    },
    onClose,
    onSubmitted: () => onDone(job ? t('jobs.sheet.saved', { title: title.trim() }) : t('jobs.sheet.created', { title: title.trim() })),
    build: () => ({
      job: { id: job?.id, version: editVersion, client, title, unit: unit || undefined, kind: kind || undefined, subtype: subtype || null, start: start || undefined, end: end || undefined, note: note || undefined, repeatMonthly, items: items.map(i => ({ id: i.id, title: i.title, unit: i.unit || undefined })) },
      ...(money ? { money: { amount: notBillable || items.length ? null : amountN, notBillable, effort: subtype ? effort : null, ...(suggested ? { suggestion: { basePrice: suggested.base } } : {}), items: items.map(i => ({ id: i.id, title: i.title, unit: i.unit || undefined, amount: notBillable ? null : parseMoney(i.amount) })) } } : {}),
    }),
  })
  const err = (k: string) => pick(errors, k)

  return (
    <SheetLayout
      title={job ? t('jobs.sheet.editTitle') : t('jobs.sheet.addTitle')}
      subtitle={job ? `${job.client} · ${kindLabel(page.types, job.kind)}` : t('jobs.sheet.newSubtitle')}
      submitLabel={t('jobs.sheet.save')}
      onSubmit={run}
      onCancel={onCancel}
      busy={busy}
      summary={
        money ? (
          <MoneyPanel
            amount={items.length ? (itemTotal == null ? '' : formatAmount(itemTotal)) : shownAmount}
            derived={items.length > 0}
            onAmount={(v) => {
              if (v === shownAmount) return
              setAmount(v)
              setManual(true)
              clear('job.amount')
              clear('amount')
            }}
            amountError={err('amount')}
            amountRef={amountRef}
            notBillable={notBillable}
            onNotBillable={(v) => {
              setNotBillable(v)
              clear('job.amount')
              clear('amount')
            }}
            extra={
              rate ? (
                <div className="mt-2 text-small text-muted">
                  <p className="num">{t('jobs.pricing.suggested', { base: formatMoney(rate.base), effort: times(rate.effort), amount: formatMoney(rate.price) })}</p>
                  {manual && (
                    <button type="button" data-k="use-suggested" onClick={() => { setManual(false); clear('money.amount') }} className="mt-1.5 font-medium text-blue-ink">
                      {t('jobs.pricing.use')}
                    </button>
                  )}
                </div>
              ) : notBillable ? null : (
                <>
                  {!job && basePrice != null && <p className="mt-2 text-small text-faint">{t('jobs.pricing.oneOff')}</p>}
                  {span && monthly != null && <p className="num mt-2 text-small text-muted">{t('jobs.contract.total', { amount: formatMoney(monthly), total: formatMoney(Math.round(monthly * 100) * span.months / 100) })}</p>}
                </>
              )
            }
          />
        ) : (
          <div className="rounded-glass bg-surface p-4 max-lg:p-0">
            {kind && <KindChip label={kindLabel(page.types, kind)} />}
            <p className="num mt-3 text-link text-muted">{dates(start, end) ?? t('jobs.sheet.noDate')}</p>
          </div>
        )
      }
      aside={
        <SheetAside
          onay={job ? t('jobs.sheet.asideEdit') : t('jobs.sheet.asideNew')}
          warning={warning || archiveError}
          extra={!money && <p className="mt-2 text-small text-muted">{t('jobs.sheet.amountManagersOnly')}</p>}
        />
      }
      footer={
        job && (
          <button type="button" onClick={onArchive} className="text-link font-medium text-status-rejected">
            {t('jobs.sheet.delete')}
          </button>
        )
      }
    >
      <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
        <Field id="job-client" label={t('jobs.sheet.client')} error={err('client')}>
          <input {...fieldA11y('job-client', err('client'))} type="text" list="job-clients" autoComplete="off" maxLength={120} value={client} onChange={(e) => { setClient(e.target.value); setPreferenceVersion(null); setPreferenceMessage(''); const pref = page.clientPreferences?.find(p => p.client === clean(e.target.value)); setParent(pref?.parent ?? ''); setDefaultNotBillable(pref?.notBillable ?? false); if (!job && money) setNotBillable(pref?.notBillable ?? false); clear('job.client'); clear('client') }} className="input" />
          <datalist id="job-clients">
            {page.clients.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field id="job-unit" label={t('jobs.sheet.unit')} optional error={err('unit')}>
          <input {...fieldA11y('job-unit', err('unit'))} type="text" list="job-units" maxLength={120} value={unit} onChange={(e) => { setUnit(e.target.value); clear('job.unit'); clear('unit') }} className="input" />
          <datalist id="job-units">{[...new Set(page.units.filter(i => !client.trim() || i.client === clean(client)).map(i => i.unit))].map(unit => <option key={unit} value={unit} />)}</datalist>
        </Field>
      </div>

      <Field id="job-title" label={t('jobs.sheet.title')} error={err('title')} className="mt-5.5">
        <input {...fieldA11y('job-title', err('title'))} type="text" maxLength={200} value={title} onChange={(e) => { setTitle(e.target.value); clear('job.title'); clear('title') }} className="input" />
      </Field>

      <div className={`mt-5.5 grid gap-3.5 ${money && subtype ? 'sm:grid-cols-[1fr_1.2fr_0.7fr]' : 'sm:grid-cols-2'}`}>
        <Field id="job-kind" label={t('jobs.sheet.kind')} error={err('kind')}>
          <Select {...fieldA11y('job-kind', err('kind'))} value={kind} onChange={(e) => { setKind(e.target.value as JobKind); setSubtype(''); clear('job.subtype'); clear('job.kind'); clear('kind') }}>
            <option value="" disabled>
              {t('jobs.sheet.choose')}
            </option>
            {page.types
              .filter((k) => !k.archived || k.id === job?.kind)
              .map((k) => (
                <option key={k.id} value={k.id}>
                  {jobTypeLabel(k)}
                </option>
              ))}
          </Select>
        </Field>
        {(subtypes.length > 0 || subtype) && (
          <Field id="job-subtype" label={t('jobs.sheet.subtype')} optional error={err('subtype')}>
            <Select {...fieldA11y('job-subtype', err('subtype'))} value={subtype} onChange={(e) => { setSubtype(e.target.value); if (effort == null) setEffort(1); clear('job.subtype') }}>
              <option value="">{t('jobs.sheet.noSubtype')}</option>
              {subtypes.map((x) => (
                <option key={x.id} value={x.id}>{x.label}</option>
              ))}
            </Select>
          </Field>
        )}
        {money && subtype && (
          <Field id="job-effort" label={t('jobs.pricing.effort')} error={err('effort')} hint={job ? t('jobs.pricing.effortHint') : undefined}>
            <Select {...fieldA11y('job-effort', err('effort'), job ? 'x' : undefined)} value={effort ?? ''} onChange={(e) => setEffort(e.target.value ? Number(e.target.value) : null)}>
              {effort == null && <option value="">—</option>}
              {EFFORTS.map((n) => (
                <option key={n} value={n}>{times(n)}</option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <div className="mt-5.5 grid gap-3.5 sm:grid-cols-2">
        <Field id="job-start" label={t('jobs.sheet.start')} optional error={err('start')}>
          <input {...fieldA11y('job-start', err('start'))} type="date" value={start} onChange={(e) => { setStart(e.target.value); clear('job.start'); clear('start'); clear('job.end'); clear('end') }} className="input" />
        </Field>
        <Field id="job-end" label={t('jobs.sheet.end')} optional error={err('end')}>
          <input {...fieldA11y('job-end', err('end'))} type="date" min={start || undefined} value={end} onChange={(e) => { setEnd(e.target.value); clear('job.end'); clear('end') }} className="input" />
        </Field>
      </div>

      {!job?.recurrenceSourceId && <label className="mt-5.5 flex items-start gap-2 text-link"><input type="checkbox" checked={repeatMonthly} onChange={e => setRepeatMonthly(e.target.checked)} /><span>{t('jobsWorkflow.repeat')}<small className="mt-1 block text-faint">{t('jobsWorkflow.repeatHint')}</small></span></label>}
      {span && (
        <div data-k="contract-preview" className="mt-3 rounded-xl bg-blue/10 px-4 py-3">
          <p className="text-link font-semibold text-ink">{t('jobs.contract.preview', { from: monthYear(span.from), to: monthYear(span.to) })} · {tn('jobs.contract.months', span.months)}</p>
          <p className="mt-1 text-small text-muted">{t('jobs.contract.previewHint')}</p>
        </div>
      )}
      {contract && !(start && end) && <p className="mt-2 text-small text-status-rejected">{t('jobs.contract.datesRequired')}</p>}
      {legacy && <p className="mt-2 text-small text-muted">{t('jobs.contract.legacyHint')}</p>}
      {job?.contract && !repeatMonthly && <p className="mt-2 text-small text-status-pending">{t('jobs.contract.offHint')}</p>}
      <section className="mt-5.5 border-t border-hairline pt-4">
        <h3 className="text-label font-semibold">{t('jobsWorkflow.items')}</h3>
        {money && <p className="mt-1 text-small text-faint">{t('jobsWorkflow.itemTotal')}</p>}
        {items.map((item, index) => <div key={item.id ?? `new-${index}`} className="mt-3 grid gap-2 rounded-xl border border-hairline p-3">
          <Field id={`job-item-${index}-title`} label={t('jobs.sheet.title')} error={errors[`money.items.${index}.title`] ?? errors[`job.items.${index}.title`]}><input id={`job-item-${index}-title`} className="input" maxLength={200} value={item.title} onChange={e => setItems(previous => previous.map((i, n) => n === index ? { ...i, title: e.target.value } : i))} /></Field>
          <Field id={`job-item-${index}-unit`} label={t('jobs.sheet.unit')} optional><input id={`job-item-${index}-unit`} className="input" list="job-units" maxLength={120} value={item.unit} onChange={e => setItems(previous => previous.map((i, n) => n === index ? { ...i, unit: e.target.value } : i))} /></Field>
          {money && !notBillable && <Field id={`job-item-${index}-amount`} label={t('jobs.sheet.amount')} error={errors[`money.items.${index}.amount`]} optional><MoneyInput id={`job-item-${index}-amount`} value={item.amount} onChange={amount => setItems(previous => previous.map((i, n) => n === index ? { ...i, amount } : i))} /></Field>}
          <button type="button" className="text-link text-status-rejected" onClick={() => setItems(previous => previous.filter((_, n) => n !== index))}>{t('jobsWorkflow.removeItem')}</button>
        </div>)}
        <button type="button" className="btn btn-sec mt-3" disabled={items.length >= 50} onClick={() => setItems(previous => [...previous, { id: undefined, title: '', unit: '', amount: '' }])}>{t('jobsWorkflow.addItem')}</button>
      </section>
      {money && <section className="mt-5.5 border-t border-hairline pt-4">
        <Field id="job-parent" label={t('jobs.parent.label')} optional hint={t('jobs.parent.hint')} className="mb-4">
          <input {...fieldA11y('job-parent', undefined, 'x')} type="text" list="job-parents" autoComplete="off" maxLength={120} value={parent} onChange={e => { setParent(e.target.value); setPreferenceMessage('') }} className="input" />
          <datalist id="job-parents">{[...new Set([...(page.clientPreferences ?? []).flatMap(p => p.parent ? [p.parent] : []), ...page.clients])].filter(c => c !== clean(client)).map(c => <option key={c} value={c} />)}</datalist>
        </Field>
        <label className="flex items-center gap-2 text-link"><input type="checkbox" checked={defaultNotBillable} onChange={e => setDefaultNotBillable(e.target.checked)} />{t('jobsWorkflow.clientDefault')}</label>
        <p className="mt-1 text-small text-faint">{t('jobsWorkflow.clientDefaultHint')}</p>
        <button type="button" className="btn btn-sec mt-3" disabled={preferenceBusy || !client.trim()} onClick={async () => {
          if (preferenceBusy) return
          setPreferenceBusy(true); setPreferenceMessage('')
          const version = preferenceVersion ?? page.clientPreferences?.find(p => p.client === clean(client))?.version ?? 0
          const result = await saveClientPreference({ client, notBillable: defaultNotBillable, parent: parent.trim() || null, version })
          setPreferenceBusy(false)
          if (!result.ok) setPreferenceMessage(result.error)
          else { setPreferenceVersion(version + 1); setPreferenceMessage(t('jobsWorkflow.preferenceSaved')); onChanged() }
        }}>{t('jobsWorkflow.savePreference')}</button>
        {preferenceMessage && <p role="status" className="mt-2 text-small">{preferenceMessage}</p>}
      </section>}

      <Field id="job-note" label={t('jobs.sheet.note')} optional error={err('note')} className="mt-5.5">
        <textarea {...fieldA11y('job-note', err('note'))} rows={3} maxLength={2000} value={note} onChange={(e) => { setNote(e.target.value); clear('job.note'); clear('note') }} className="input min-h-20 resize-none" />
      </Field>

      {job?.invoices && <LinkedInvoices className="mt-7.5 border-t border-hairline pt-5" kind="job" targetId={job.id} targetLabel={job.title} invoices={job.invoices} onChanged={onChanged} />}
      {job && <History job={job} />}
    </SheetLayout>
  )
}

function MoneyPanel({
  derived,
  extra,
  amount,
  onAmount,
  amountError,
  amountRef,
  notBillable,
  onNotBillable,
}: {
  derived?: boolean
  extra?: ReactNode
  amount: string
  onAmount: (v: string) => void
  amountError?: string
  amountRef: React.RefObject<HTMLDivElement | null>
  notBillable: boolean
  onNotBillable: (v: boolean) => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="inline-flex h-7 w-fit items-center rounded-full bg-blue/18 px-3 text-micro font-semibold text-blue-ink">{t('jobs.sheet.managersOnly')}</p>
      <div ref={amountRef} className="rounded-glass bg-surface p-4 max-lg:p-0">
        {notBillable ? (
          <div>
            <span className="mb-1.5 block text-micro font-semibold text-muted">{t('jobs.sheet.amount')}</span>
            <p className="text-link text-faint">{t('jobs.sheet.noAmountWhenNotBillable')}</p>
          </div>
        ) : derived ? (
          <div><span className="text-micro font-semibold text-muted">{t('jobs.sheet.amount')}</span><p className="num mt-2 text-label">{amount || '—'}</p><small className="text-faint">{t('jobsWorkflow.itemTotal')}</small></div>
        ) : (
          <Field id="job-amount" label={t('jobs.sheet.amount')} optional error={amountError} hint={t('jobs.sheet.amountHint')}>
            <MoneyInput {...fieldA11y('job-amount', amountError, 'x')} value={amount} onChange={onAmount} />
          </Field>
        )}
        {extra}
        <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 text-link font-medium text-ink">
          <input type="checkbox" checked={notBillable} onChange={(e) => onNotBillable(e.target.checked)} className="mt-0.5 size-4.5 shrink-0 accent-(--color-blue-ink)" />
          <span>
            {t('jobs.sheet.notBillable')}
            <small className="mt-0.5 block text-micro font-normal text-faint">{t('jobs.sheet.notBillableHint')}</small>
          </span>
        </label>
      </div>
    </div>
  )
}
