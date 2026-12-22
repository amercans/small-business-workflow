import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { Icon, type IconName } from '#/components/Icon'
import { InvoicePill, TitleRow } from '#/components/InvoicePill'
import { JobPeriodPicker, periodLabel } from '#/components/JobPeriodPicker'
import { JobSheet, type JobTarget } from '#/components/JobSheet'
import { JobsSummaryView } from '#/components/JobsSummary'
import { MoneyInput } from '#/components/MoneyInput'
import { Segmented } from '#/components/Segmented'
import { Select } from '#/components/Select'
import { loadJobs, saveJobAmount, type Job, type PricedJob } from '#/data/jobs'
import { monthYear } from '#/lib/finance'
import { guard } from '#/lib/guard'
import type { Period } from '#/lib/jobPeriods'
import { jobTypeLabel, type JobKind } from '#/lib/jobs'
import { clientGroup, filterJobs, isMissing, jobKey, jobMonth, summarizeJobs, tallyJobs, type JobSort } from '#/lib/jobStats'
import { formatDay, isValidISO } from '#/lib/leave'
import { formatAmount, parseMoney, formatMoney, formatMoneyRounded } from '#/lib/money'
import { useSession } from '#/lib/useSession'
import { intlLocale, t, tn } from '#/i18n'

type View = 'list' | 'monthly' | 'summary'
type Search = { from?: string; to?: string; view?: 'monthly' | 'summary'; allMonths?: boolean; sort?: JobSort }

const SORTS: readonly string[] = ['dateAsc', 'dateDesc', 'amountAsc', 'amountDesc']

export const Route = createFileRoute('/jobs')({
  validateSearch: (s: Record<string, unknown>): Search => {
    const ok = (v: unknown): v is string => typeof v === 'string' && isValidISO(v)
    const period = ok(s.from) && ok(s.to) && s.from <= s.to ? { from: s.from, to: s.to } : {}
    return { ...period, ...(s.view === 'summary' || s.view === 'monthly' ? { view: s.view } : {}), ...(s.allMonths === true ? { allMonths: true } : {}), ...(SORTS.includes(String(s.sort)) ? { sort: s.sort as JobSort } : {}) }
  },
  beforeLoad: guard('jobs'),
  loaderDeps: ({ search }) => ({ from: search.from, to: search.to, allMonths: search.allMonths, sort: search.sort }),
  loader: ({ deps }) => loadJobs({ data: deps }),
  component: Jobs,
})

const tl = (n: number) => (Number.isInteger(n) ? formatMoneyRounded(n) : formatMoney(n))

function Jobs() {
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const today = useSession().todayISO
  const [sheet, setSheet] = useState<JobTarget | null>(null)
  const [returnKey, setReturnKey] = useState('add-job')
  const [flash, setFlash] = useState('')
  const openSheet = (job: Job | null, focus?: 'amount') => {
    setReturnKey(job ? `job-${jobKey(job)}` : 'add-job')
    setSheet({ job, focus })
  }
  const money = page.money
  const priced = (j: Job) => (money ? (j as PricedJob) : null)

  const [q, setQ] = useState('')
  const [client, setClient] = useState<string | null>(null)
  const [kind, setKind] = useState<JobKind | null>(null)
  const [noAmount, setNoAmount] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [group, setGroup] = useState<'none' | 'client' | 'service'>('none')

  const jobs: Job[] = page.jobs
  const kindName = (k: JobKind) => jobTypeLabel(page.types.find((x) => x.id === k), k)
  const rows = filterJobs(jobs, { q, client, kind, noAmount })
  const filtering = !!(q.trim() || client || kind || noAmount)
  const clear = () => {
    setQ('')
    setClient(null)
    setKind(null)
    setNoAmount(false)
  }

  const summary = summarizeJobs(rows, intlLocale())
  const pricedCount = summary.jobs - summary.missing - summary.notBillable

  const count = (key: (j: Job) => string) => {
    const m = new Map<string, number>()
    for (const j of jobs) m.set(key(j), (m.get(key(j)) ?? 0) + 1)
    return m
  }
  const groupCounts = count(clientGroup)
  const kindCounts = count((j) => j.kind)
  const compare = (a: string, b: string) => a.localeCompare(b, intlLocale())
  const clientOptions = [...groupCounts.keys()].sort(compare).flatMap((name) => {
    const clients = [...new Set(jobs.filter((j) => j.parent === name).map((j) => j.client))].sort(compare)
    return [
      { value: name, label: name, count: groupCounts.get(name)! },
      ...clients.map((c) => ({ value: c, label: c, count: jobs.filter((j) => j.client === c).length, indent: true })),
    ]
  })

  const period = page.period
  const allMonths = search.allMonths === true
  const scope = allMonths ? t('jobs.period.allMonths') : periodLabel(period)
  const setPeriod = (p: Period) => void navigate({ search: (s) => ({ ...s, ...p, allMonths: undefined }), replace: true })
  const searchAll = () => void navigate({ search: (s) => ({ ...s, allMonths: true }), replace: true })
  const view: View = search.view === 'monthly' || (money && search.view === 'summary') ? search.view : 'list'
  const setView = (v: View) => void navigate({ search: (s) => ({ ...s, view: v === 'list' ? undefined : v }), replace: true })
  const pick = (c: string) => {
    setClient(c)
    setView('list')
  }

  const template = money ? 'minmax(0,1fr) minmax(0,13.75rem) 9.5rem 10rem 1.25rem' : 'minmax(0,1fr) minmax(0,13.75rem) 9.5rem 1.25rem'

  const rowDate = (j: Job) => (j.occurrence ? monthYear(j.occurrence.month) : j.end ? formatDay(j.end) : '')
  const service = (j: Job) => [kindName(j.kind), page.subtypes.find((s) => s.id === j.subtype)?.label].filter(Boolean).join(' · ')

  const row = (j: Job) => {
    const pj = priced(j)
    const hasItems = !!j.items?.length
    const key = jobKey(j)
    return (
      <div key={key} role="listitem" className="data-row">
        <div className="grid items-center gap-x-4.5 gap-y-1.5 px-4.5 py-2.75 max-lg:grid-cols-[minmax(0,1fr)_auto]!" style={{ gridTemplateColumns: template }}>
          <button type="button" data-k={`job-${key}`} onClick={() => openSheet(j)} className="grid min-w-0 w-full cursor-pointer items-center text-left gap-x-4.5 max-lg:block lg:col-span-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,13.75rem)_9.5rem]">
            <span className="min-w-0">
              <b className="block text-row font-semibold tracking-[-0.012em]"><TitleRow pills={j.hasInvoice && <InvoicePill />}>{j.title}</TitleRow></b>
              <span className="mt-0.75 block text-micro text-faint">{service(j)}<span className="lg:hidden"> · {j.client}{rowDate(j) && ` · ${rowDate(j)}`}</span></span>
            </span>
            <span className="min-w-0 text-ui text-ink max-lg:hidden"><span className="block truncate">{j.client}</span>{j.parent && <span className="mt-0.5 block truncate text-micro text-faint">{j.parent}</span>}</span>
            <span className="text-link text-muted max-lg:hidden"><DateCell j={j} /></span>
          </button>
          {money && <button type="button" aria-label={`${t('jobs.sheet.amount')}: ${j.title}`} className="num text-right text-ui font-medium" onClick={() => hasItems || pj!.notBillable ? openSheet(j, 'amount') : setEditing(editing === key ? null : key)}>
            {pj!.notBillable ? t('jobs.list.notBillable') : pj!.amount == null ? t('jobs.list.enterAmount') : tl(pj!.amount)}
          </button>}
          {hasItems ? <button type="button" aria-expanded={expanded.has(key)} aria-controls={`job-items-${key}`} aria-label={`${t(expanded.has(key) ? 'jobsWorkflow.collapse' : 'jobsWorkflow.expand')}: ${j.title}`} className="text-muted" onClick={() => setExpanded(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next })}><Icon name="chev" size={16} className={expanded.has(key) ? '-rotate-90' : 'rotate-90'} /></button> : <span />}
        </div>
        {editing === key && pj && <InlineAmount key={`${key}-${j.version}`} job={pj} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void router.invalidate() }} />}
        {hasItems && expanded.has(key) && <ul id={`job-items-${key}`} className="m-0 list-none border-t border-hairline px-7 py-2">
          {j.items!.map(item => <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-link"><span>{item.title}{item.unit && <small className="ml-2 text-faint">{item.unit}</small>}</span>{money && <span className="num">{pj!.notBillable ? t('jobs.list.notBillable') : item.amount == null ? '—' : tl(item.amount)}</span>}</li>)}
        </ul>}
      </div>
    )
  }

  const grouping = view === 'monthly' ? 'month' : group
  const groupName = (j: Job) => (grouping === 'month' ? jobMonth(j) : grouping === 'client' ? clientGroup(j) : j.kind)
  const groupLabel = (name: string) => (grouping === 'month' ? monthYear(name) : grouping === 'client' ? name : kindName(name))
  const groupOrder = (a: string, b: string) => (grouping === 'month' ? (search.sort === 'dateAsc' ? 1 : -1) * a.localeCompare(b) : compare(groupLabel(a), groupLabel(b)))
  const groups =
    grouping === 'none'
      ? null
      : [...new Set(rows.map(groupName))].sort(groupOrder).map((name) => {
          const list = rows.filter((j) => groupName(j) === name)
          const clients = grouping === 'client' ? [...new Set(list.map((j) => j.client))].sort(compare) : []
          return { name, label: groupLabel(name), jobs: list, total: tallyJobs(list), includes: clients.filter((c) => c !== name) }
        })

  const exportHref = (format: 'xlsx' | 'docx') => {
    const params = new URLSearchParams({ from: period.from, to: period.to, sort: search.sort ?? 'dateDesc', allMonths: String(allMonths), q: q.trim(), noAmount: String(noAmount), ...(client ? { client } : {}), ...(kind ? { kind } : {}) })
    return `/exports/jobs.${format}?${params}`
  }

  return (
    <section className="pb-10">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 sm:gap-y-4">
        <div className="max-sm:order-1 max-sm:mr-auto">
          <h1 className="text-display-sm font-semibold sm:text-display">{t('jobs.list.title')}</h1>
          <p className="mt-1.5 text-label text-muted sm:mt-2.5">
            {scope} · {tn('jobs.list.jobCount', rows.length)} · {tn('jobs.list.clientCount', summary.firms.length)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 max-sm:contents">
          <div className="max-sm:order-3 max-sm:w-full">
            <JobPeriodPicker period={period} allMonths={allMonths} today={today} onChange={setPeriod} onAllMonths={searchAll} />
          </div>
          {page.canWrite && (
            <button type="button" data-k="add-job" onClick={() => openSheet(null)} className="btn btn-pri max-sm:order-2">
              <Icon name="plus" size={16} strokeWidth={2} />
              {t('jobs.list.add')}
            </button>
          )}
        </div>
      </div>

      {flash && (
        <p role="status" className="mt-4 text-link font-medium text-status-approved">
          {flash}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 sm:mt-6">
        <Segmented<View>
          label={t('jobs.list.view')}
          value={view}
          options={[
            { value: 'list', label: t('jobs.list.title') },
            { value: 'monthly', label: t('jobs.list.monthly') },
            ...(money ? [{ value: 'summary' as const, label: t('jobs.list.summary') }] : []),
          ]}
          onChange={setView}
        />
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>span]:basis-full">
          <Select className="h-10! text-small sm:w-auto!" aria-label={t('jobsWorkflow.sort')} value={search.sort ?? 'dateDesc'} onChange={(e) => void navigate({ search: (s) => ({ ...s, sort: e.target.value as JobSort }), replace: true })}>
            {(['dateDesc', 'dateAsc', ...(money ? (['amountDesc', 'amountAsc'] as const) : [])] as const).map((value) => (
              <option key={value} value={value}>{t(`jobsWorkflow.${value}`)}</option>
            ))}
          </Select>
          {money && (['xlsx', 'docx'] as const).map((format) => (
            <a key={format} className="btn btn-sec h-10! px-4! text-small" href={exportHref(format)}>{t(format === 'xlsx' ? 'jobsWorkflow.excel' : 'jobsWorkflow.word')}</a>
          ))}
        </div>
      </div>

      <dl className="m-0 mt-3 grid grid-cols-3 gap-2 sm:mt-6 sm:gap-y-4 sm:px-1">
        {money ? (
          <>
            <Stat label={t('jobs.stats.jobs')} value={summary.jobs} sub={<JobsSub firms={summary.firms.length} notBillable={summary.notBillable} />} />
            <Stat label={t('jobs.stats.total')} value={tl(summary.amount)} sub={pricedCount ? <>{t('jobs.stats.average')} <em>{tl(Math.round(summary.amount / pricedCount))}</em></> : t('jobs.stats.noAmount')} />
            <Stat label={t('jobs.stats.missing')} value={summary.missing} sub={t('jobs.stats.excluded')} hi={summary.missing > 0} />
          </>
        ) : (
          <>
            <Stat label={t('jobs.stats.jobs')} value={summary.jobs} sub={scope} />
            <Stat label={t('jobs.stats.clients')} value={summary.firms.length} sub={t('jobs.stats.thisPeriod')} />
          </>
        )}
      </dl>

      <div className="kar mt-5 rounded-3xl">
        <div className="flex flex-wrap items-center gap-2 border-b border-kar-line-2 px-4 pt-3.5 pb-3">
          <label className="flex h-8.5 w-full items-center gap-2 rounded-full bg-surface/75 px-3 text-faint shadow-[inset_0_1px_0_#fff,0_0_0_1px_var(--color-kar-line)] focus-within:shadow-[inset_0_1px_0_#fff,0_0_0_1.5px_var(--color-blue)] sm:w-64 sm:min-w-52 xl:flex-1 xl:max-w-80">
            <Icon name="search" size={15} strokeWidth={1.8} />
            <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder={t('jobs.list.searchScope', { period: scope })} aria-label={t('jobs.list.searchScope', { period: scope })} className="min-w-0 flex-1 bg-transparent text-link text-ink outline-none placeholder:text-faint-2" />
          </label>
          <ChipMenu
            label={t('jobs.list.client')}
            value={client}
            display={client}
            onChange={setClient}
            options={clientOptions}
          />
          <ChipMenu
            label={t('jobs.list.kind')}
            value={kind}
            display={kind && kindName(kind)}
            onChange={(v) => setKind(v as JobKind | null)}
            options={page.types.filter((k) => kindCounts.has(k.id)).map((k) => ({ value: k.id, label: jobTypeLabel(k), count: kindCounts.get(k.id)!, icon: 'jobs' as IconName }))}
          />
          {money && (
            <button
              type="button"
              aria-pressed={noAmount}
              onClick={() => setNoAmount((x) => !x)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-small font-medium whitespace-nowrap transition-colors ${noAmount ? 'bg-blue text-on-accent' : 'bg-surface/65 text-muted shadow-[inset_0_1px_0_#fff,0_0_0_1px_var(--color-kar-line-2)] hover:bg-surface hover:text-ink'}`}
            >
              {t('jobs.list.missingFilter')}
              <b className={`font-semibold ${noAmount ? 'opacity-70' : 'text-faint'}`}>{jobs.filter(isMissing).length}</b>
            </button>
          )}
          {view === 'list' && (
            <label className="ml-auto flex items-center gap-2 text-small font-medium whitespace-nowrap text-muted max-sm:ml-0">
              {t('jobs.list.groupBy')}
              <Select className="h-8.5! w-auto! rounded-full! py-0! text-small" data-k="group-by" value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                <option value="none">{t('jobs.list.groupNone')}</option>
                <option value="client">{t('jobs.list.groupClient')}</option>
                <option value="service">{t('jobs.list.groupService')}</option>
              </Select>
            </label>
          )}
        </div>

        {view === 'summary' && rows.length > 0 ? (
          <JobsSummaryView data={summary} onPickClient={pick} />
        ) : (
        <>
        <div aria-hidden="true" className="hidden h-9 items-center gap-x-4.5 border-b border-kar-line-2 px-4.5 text-micro font-medium text-faint lg:grid" style={{ gridTemplateColumns: template }}>
          <span>{t('jobs.list.colJob')}</span>
          <span>{t('jobs.list.client')}</span>
          <span>{t('jobs.list.colEnd')}</span>
          {money && <span className="text-right">{t('jobs.list.colAmount')}</span>}
          <span />
        </div>

        <div role="list" aria-label={t('jobs.list.title')} className="px-0">
          {rows.length === 0 ? (
            <div className="px-5 py-16 text-center text-label text-faint">
              <b className="mb-1.5 block text-tile font-semibold text-ink">{jobs.length ? t('jobs.list.emptyFiltered') : t('jobs.list.emptyPeriod')}</b>
              {jobs.length ? t('jobs.list.emptyFilteredHint', { period: scope }) : t('jobs.list.emptyPeriodHint')}
              {!allMonths && <button type="button" data-k="search-all" onClick={searchAll} className="btn-tint mx-auto mt-4 block rounded-full px-4 py-2 text-small">{t('jobs.list.searchAll')}</button>}
            </div>
          ) : groups ? (
            groups.map((g) => (
              <section key={g.name} aria-label={g.label}>
                <div style={{ '--jobs-cols': template } as CSSProperties} className="sticky top-0 z-2 flex items-baseline gap-x-4.5 gap-y-0 border-b border-kar-line-2 bg-snow-hi/90 px-4.5 pt-3.5 pb-2 backdrop-blur-sm lg:grid lg:grid-cols-(--jobs-cols)">
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 lg:col-span-2">
                    <b className="truncate text-ui font-semibold">{g.label}</b>
                    <span className="shrink-0 text-micro text-faint">{tn('jobs.list.jobCount', g.jobs.length)}</span>
                    {g.includes.length > 0 && <span className="min-w-0 truncate text-micro text-faint">{t('jobs.parent.includes', { clients: g.includes.join(', ') })}</span>}
                  </span>
                  {money && (
                    <span className="num ml-auto text-micro whitespace-nowrap text-muted lg:col-span-2 lg:ml-0 lg:text-right">
                      <b className="font-semibold text-ink">{tl(g.total.amount)}</b>
                      {g.total.missing > 0 && (
                        <>
                          {' · '}
                          <em className="font-semibold text-blue-ink not-italic">{g.total.missing}</em> {tn('jobs.list.missingSuffix', g.total.missing)}
                        </>
                      )}
                    </span>
                  )}
                </div>
                {g.jobs.map(row)}
              </section>
            ))
          ) : (
            rows.map(row)
          )}
        </div>
        </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-3xl border-t border-kar-line-2 bg-surface/40 px-4.5 py-2.5 text-micro text-faint">
          <span>
            {tn('jobs.list.showing', rows.length)}
            {filtering && (
              <>
                {' · '}
                <button type="button" onClick={clear} className="font-medium text-blue-ink">
                  {t('jobs.list.clearFilters')}
                </button>
              </>
            )}
          </span>
          <span>{t('jobs.list.byEndDate')} · {scope}</span>
        </div>
      </div>
      {summary.undated > 0 && view === 'summary' && <p className="mt-4 px-1 text-micro text-faint">{tn('jobs.stats.undated', summary.undated)}</p>}

      <JobSheet
        target={sheet && sheet.job ? { ...sheet, job: jobs.find((j) => j.id === sheet.job!.id) ?? sheet.job } : sheet}
        page={page}
        returnKey={returnKey}
        onClose={() => setSheet(null)}
        onInvoicesChanged={() => void router.invalidate()}
        onDone={(m) => {
          setFlash(m)
          void router.invalidate()
        }}
      />
    </section>
  )
}

function JobsSub({ firms, notBillable }: { firms: number; notBillable: number }) {
  return (
    <>
      <em>{firms}</em> {tn('jobs.stats.clientSuffix', firms)}
      {notBillable > 0 && (
        <>
          {' · '}
          <em>{notBillable}</em> {t('jobs.stats.notBillableSuffix')}
        </>
      )}
    </>
  )
}

function Stat({ label, value, sub, hi }: { label: string; value: ReactNode; sub: ReactNode; hi?: boolean }) {
  return (
    <div className="min-w-0 border-kar-line max-sm:rounded-2xl max-sm:bg-surface max-sm:p-2.5 sm:mr-5.5 sm:border-r sm:pr-5.5 sm:last:mr-0 sm:last:border-0">
      <dt className="text-micro font-medium text-faint sm:text-small">{label}</dt>
      <dd className={`num m-0 mt-1.25 text-small whitespace-nowrap leading-[1.15] font-bold tracking-[-0.04em] sm:text-[1.875rem] sm:leading-[1.05] ${hi ? 'text-blue-ink' : 'text-ink'}`}>{value}</dd>
      <dd className="m-0 mt-1.25 text-micro text-faint max-sm:hidden [&_em]:font-semibold [&_em]:text-muted [&_em]:not-italic">{sub}</dd>
    </div>
  )
}

function DateCell({ j }: { j: Job }) {
  if (j.occurrence && j.contract)
    return (
      <span title={t('jobs.contract.preview', { from: monthYear(j.contract.from), to: monthYear(j.contract.to) })}>
        <span className="block text-ink">{monthYear(j.occurrence.month)}</span>
        <small className="mt-0.5 block text-micro text-faint">{t('jobs.contract.position', { index: j.occurrence.index, total: j.contract.months })}</small>
      </span>
    )
  return j.end ? (
    <span className="num">
      {formatDay(j.end)}
      <small className="ml-0.75 text-micro text-faint-2">{j.end.slice(0, 4)}</small>
    </span>
  ) : (
    <span
      title={t('jobs.list.noEndTitle')}
      className="inline-flex h-6 items-center rounded-full px-2.25 text-[0.71875rem] font-semibold whitespace-nowrap text-status-pending bg-[color-mix(in_srgb,var(--color-status-pending)_14%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-status-pending)_22%,transparent)]">
      {t('jobs.list.noEnd')}
    </span>
  )
}

function ChipMenu({
  label,
  value,
  display,
  options,
  onChange,
  emptyText,
}: {
  label: string
  value: string | null
  display?: string | null
  options: { value: string; label: string; count: number; icon?: IconName; indent?: boolean }[]
  onChange: (v: string | null) => void
  emptyText?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', out)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const on = value != null
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => (on ? onChange(null) : setOpen((o) => !o))}
        aria-label={on ? t('jobs.list.filterRemove', { label, value: display ?? '' }) : t('jobs.list.filterLabel', { label })}
        className={`inline-flex h-8 max-w-56 items-center gap-1.5 rounded-full pr-2.5 pl-3 text-small font-medium whitespace-nowrap transition-colors ${on ? 'bg-ink text-on-dark' : 'bg-surface/65 text-muted shadow-[inset_0_1px_0_#fff,0_0_0_1px_var(--color-kar-line-2)] hover:bg-surface hover:text-ink'}`}
      >
        <span className="truncate">{on ? display : label}</span>
        <Icon name={on ? 'x' : 'chev'} size={13} strokeWidth={2} className={on ? 'opacity-60' : 'rotate-90 text-chevron'} />
      </button>
      {open && (
        <div className="absolute top-[calc(100%+0.375rem)] left-0 z-30 max-h-80 min-w-55 overflow-y-auto rounded-2xl bg-surface/96 p-1.5 shadow-sheet backdrop-blur-xl">
          {options.length === 0 && <p className="px-2.5 py-2 text-small text-faint">{emptyText ?? t('jobs.list.noOptions')}</p>}
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
              className={`flex w-full items-center gap-2.5 rounded-[0.625rem] py-2 pr-2.5 text-left text-link hover:bg-wash ${o.indent ? 'pl-6 text-muted' : 'pl-2.5 font-medium text-ink'}`}
            >
              {o.icon && <Icon name={o.icon} size={14} strokeWidth={1.7} className="text-faint" />}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              <b className="num font-medium text-faint">{o.count}</b>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function InlineAmount({ job, onClose, onSaved }: { job: PricedJob; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState(job.amount == null ? '' : formatAmount(job.amount))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="flex flex-wrap items-end gap-2 border-t border-hairline px-4.5 py-3" onSubmit={async e => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    const result = await saveJobAmount({ id: job.id, version: job.version, amount: parseMoney(value) })
    setBusy(false)
    if (!result.ok) setError(result.error); else onSaved()
  }}>
    <label className="max-w-48 text-small">{t('jobs.sheet.amount')}<MoneyInput value={value} onChange={setValue} /></label>
    {job.contract && <p className="order-last w-full text-micro text-faint">{t('jobs.contract.amountHint')}</p>}
    <button className="btn btn-pri" disabled={busy}>{t('jobsWorkflow.saveAmount')}</button>
    <button type="button" className="btn btn-sec" disabled={busy} onClick={onClose}>{t('jobsWorkflow.cancel')}</button>
    {error && <p role="alert" className="w-full text-small text-status-rejected">{error}</p>}
  </form>
}
