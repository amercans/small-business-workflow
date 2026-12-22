import { useEffect, useRef, useState } from 'react'
import { Icon } from '#/components/Icon'
import { monthShort, monthYear } from '#/lib/finance'
import { isSingleMonth, isWholeMonths, monthsPeriod, PERIOD_PRESETS, presetPeriod, shiftPeriod, type Period } from '#/lib/jobPeriods'
import { jobPeriodSchema } from '#/lib/jobs'
import { formatDay } from '#/lib/leave'
import { t } from '#/i18n'

const dayYear = (iso: string) => `${formatDay(iso)} ${iso.slice(0, 4)}`
const shortMonth = (iso: string) => monthShort(Number(iso.slice(5, 7)))

export const shortMonthYear = (month: string): string => `${shortMonth(month)} ${month.slice(0, 4)}`

export function periodLabel(p: Period): string {
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4)
  if (isSingleMonth(p)) return monthYear(p.from)
  if (isWholeMonths(p)) return sameYear ? `${shortMonth(p.from)} – ${shortMonthYear(p.to)}` : `${shortMonthYear(p.from)} – ${shortMonthYear(p.to)}`
  return sameYear ? `${formatDay(p.from)} – ${dayYear(p.to)}` : `${dayYear(p.from)} – ${dayYear(p.to)}`
}

const same = (a: Period, b: Period) => a.from === b.from && a.to === b.to

export function JobPeriodPicker({ period, allMonths, today, onChange, onAllMonths }: { period: Period; allMonths: boolean; today: string; onChange: (p: Period) => void; onAllMonths: () => void }) {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    setFrom(period.from)
    setTo(period.to)
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', out)
      document.removeEventListener('keydown', esc)
    }
  }, [open, period.from, period.to])
  const valid = jobPeriodSchema.safeParse({ from, to }).success
  const apply = (p: Period) => {
    onChange(p)
    setOpen(false)
    trigger.current?.focus()
  }
  const preset = (active: boolean) => `min-h-9 rounded-xl px-3 py-2 text-left text-small font-medium transition-colors ${active ? 'bg-ink text-on-dark' : 'bg-wash text-ink hover:bg-kar-line'}`
  return (
    <div ref={ref} className="relative flex items-center gap-2">
      <div role="group" aria-label={t('jobs.period.label')} className="kar-advance flex items-center gap-1 p-1 max-sm:flex-1">
        <button type="button" aria-label={t('jobs.period.prev')} disabled={allMonths} onClick={() => onChange(shiftPeriod(period, -1))} className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-kar-wash disabled:opacity-30">
          <Icon name="chev" size={15} strokeWidth={2} className="rotate-180" />
        </button>
        <span aria-live="polite" className="min-w-28 px-1 text-center text-ui font-semibold whitespace-nowrap text-ink max-sm:flex-1">
          {allMonths ? t('jobs.period.allMonths') : periodLabel(period)}
        </span>
        <button type="button" aria-label={t('jobs.period.next')} disabled={allMonths} onClick={() => onChange(shiftPeriod(period, 1))} className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-kar-wash disabled:opacity-30">
          <Icon name="chev" size={15} strokeWidth={2} />
        </button>
      </div>
      <button ref={trigger} type="button" data-k="pick-period" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="btn btn-sec h-10.5! px-4! text-ui">
        {t('jobs.period.pick')}
      </button>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) apply({ from, to })
          }}
          className="absolute top-[calc(100%+0.5rem)] right-0 z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3.5 rounded-2xl bg-surface/96 p-4 shadow-sheet backdrop-blur-xl"
        >
          <div role="group" aria-label={t('jobs.period.presetsLabel')} className="grid grid-cols-2 gap-1.5">
            {PERIOD_PRESETS.map((key) => {
              const p = presetPeriod(key, today)
              const active = !allMonths && same(p, period)
              return (
                <button key={key} type="button" data-k={`preset-${key}`} aria-pressed={active} onClick={() => apply(p)} className={preset(active)}>
                  {t(`jobs.period.presets.${key}`)}
                </button>
              )
            })}
            <button type="button" data-k="preset-all" aria-pressed={allMonths} onClick={() => { onAllMonths(); setOpen(false); trigger.current?.focus() }} className={`${preset(allMonths)} col-span-2`}>
              {t('jobs.period.allMonths')}
            </button>
          </div>
          <label className="flex flex-col gap-1.5 text-small font-medium text-muted">
            {t('jobs.period.singleMonth')}
            <input
              type="month"
              className="input"
              value={from.slice(0, 7)}
              onChange={(e) => {
                if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) return
                const p = monthsPeriod(e.target.value)
                setFrom(p.from)
                setTo(p.to)
              }}
            />
          </label>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1.5 text-small font-medium text-muted">{t('jobs.period.range')}</legend>
            <input type="date" aria-label={t('jobs.period.from')} className="input min-w-0 px-2.5! text-small" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            <input type="date" aria-label={t('jobs.period.to')} className="input min-w-0 px-2.5! text-small" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </fieldset>
          <p className="text-micro text-faint">{t('jobs.period.help')}</p>
          <button type="submit" disabled={!valid} className="btn btn-pri">
            {t('jobs.period.apply')}
          </button>
        </form>
      )}
    </div>
  )
}
