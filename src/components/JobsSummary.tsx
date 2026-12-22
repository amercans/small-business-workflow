import { shortMonthYear } from '#/components/JobPeriodPicker'
import type { JobsTotals, Tally } from '#/lib/jobStats'
import { formatMoney, formatMoneyRounded } from '#/lib/money'
import { t, tn } from '#/i18n'

const tl = (n: number) => (Number.isInteger(n) ? formatMoneyRounded(n) : formatMoney(n))

function Amount({ value, strong }: { value: Tally | undefined; strong?: boolean }) {
  if (!value) return <span className="text-faint-2">—</span>
  const { amount, missing, notBillable, jobs } = value
  return (
    <span className="block">
      {missing + notBillable >= jobs ? <span className="text-faint-2">—</span> : <span className={`num ${strong ? 'font-semibold text-ink' : 'text-muted'}`}>{tl(amount)}</span>}
      {(missing > 0 || notBillable > 0) && (
        <small className="mt-0.5 block text-micro font-medium">
          {missing > 0 && <span className="text-blue-ink">{tn('jobs.summary.missing', missing)}</span>}
          {missing > 0 && notBillable > 0 && <span className="text-faint"> · </span>}
          {notBillable > 0 && <span className="text-faint">{tn('jobs.summary.notBillable', notBillable)}</span>}
        </small>
      )}
    </span>
  )
}

export function JobsSummaryView({ data, onPickClient }: { data: JobsTotals; onPickClient: (client: string) => void }) {
  const months = data.months.map((m) => m.month)
  const wide = months.length > 1
  const max = Math.max(0, ...data.groups.map((g) => g.amount))
  const head = 'px-3 py-2.5 text-micro font-medium text-faint'
  const cell = 'px-3 py-3 text-right align-top text-ui whitespace-nowrap'
  const first = 'sticky left-0 z-1 max-w-56 min-w-36 bg-[color-mix(in_srgb,var(--color-snow-hi)_25%,#fff)] py-3 pr-3 pl-4.5 text-left align-top sm:min-w-56'

  const row = (key: string, name: string, value: JobsTotals['groups'][number] | JobsTotals['firms'][number], kind: 'group' | 'child' | 'single') => (
    <tr key={key} className="border-t border-kar-line-2">
      <th scope="row" className={`${first} ${kind === 'child' ? 'pl-8.5!' : ''}`}>
        <button type="button" data-k={`firm-${name}`} onClick={() => onPickClient(name)} className={`block max-w-full cursor-pointer truncate text-left text-ui hover:underline ${kind === 'child' ? 'font-normal text-muted' : 'font-semibold text-ink'}`}>
          {name}
        </button>
      </th>
      <td className={`${cell} num text-muted`}>{value.jobs}</td>
      {wide && months.map((m) => <td key={m} className={cell}><Amount value={value.months[m]} strong={kind === 'group'} /></td>)}
      {!wide && (
        <td className="w-1/3 px-3 py-4.5 align-top max-sm:hidden">
          <span aria-hidden="true" className="block h-1.75 overflow-hidden rounded-full bg-kar-line-2">
            <span className={`block h-full rounded-full ${kind === 'child' ? 'bg-blue-ink/40' : 'bg-blue-ink/85'}`} style={{ width: `${max > 0 && value.amount > 0 ? Math.max(2, (value.amount / max) * 100) : 0}%` }} />
          </span>
        </td>
      )}
      <td className={`${cell} pr-4.5`}><Amount value={value} strong={kind !== 'child'} /></td>
    </tr>
  )

  return (
    <>
      <div tabIndex={0} role="region" aria-label={t('jobs.summary.byMonth')} className="overflow-x-auto">
        <table className="w-full border-collapse">
          <caption className="sr-only">{t('jobs.summary.byMonth')}</caption>
          <thead>
            <tr>
              <th scope="col" className={`${head} sticky left-0 z-1 bg-[color-mix(in_srgb,var(--color-snow-hi)_25%,#fff)] pl-4.5 text-left`}>{t('jobs.summary.client')}</th>
              <th scope="col" className={`${head} text-right`}>{t('jobs.summary.jobs')}</th>
              {wide && months.map((m) => <th key={m} scope="col" className={`${head} text-right whitespace-nowrap`}>{shortMonthYear(m)}</th>)}
              {!wide && <td className="max-sm:hidden" />}
              <th scope="col" className={`${head} pr-4.5 text-right`}>{wide ? t('jobs.summary.total') : t('jobs.summary.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {data.groups.flatMap((g) => {
              const nested = g.clients.length > 1 || g.clients[0].client !== g.name
              return [row(`g-${g.name}`, g.name, g, nested ? 'group' : 'single'), ...(nested ? g.clients.map((c) => row(`c-${c.client}`, c.client, c, 'child')) : [])]
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-kar-line">
              <th scope="row" className={`${first} text-ui font-semibold`}>{t('jobs.summary.total')}</th>
              <td className={`${cell} num font-semibold`}>{data.jobs}</td>
              {wide && data.months.map((m) => <td key={m.month} className={cell}><Amount value={m} strong /></td>)}
              {!wide && <td className="max-sm:hidden" />}
              <td className={`${cell} pr-4.5`}><Amount value={data} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="border-t border-kar-line-2 px-4.5 py-3 text-micro text-faint">{t('jobs.summary.footnote')}</p>
    </>
  )
}
