import { useState } from 'react'
import { MoneyInput } from './MoneyInput'
import { saveJobSubtype } from '#/data/settings'
import type { JobSubtype, JobSubtypeInput, JobType } from '#/lib/jobs'
import { formatAmount, formatMoney, parseMoney } from '#/lib/money'
import { t } from '#/i18n'

const chip = 'min-h-9 rounded-full bg-wash px-3.5 py-1.5 text-micro font-semibold text-ink'

export function ServiceSubtypes({ type, subtypes, money, onSaved }: { type: JobType; subtypes: JobSubtype[]; money: boolean; onSaved: (all: JobSubtype[]) => void }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(input: JobSubtypeInput) {
    setBusy(true)
    setError('')
    const r = await saveJobSubtype(input)
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      return false
    }
    onSaved(r.subtypes)
    return true
  }

  return (
    <div id={`subtypes-${type.id}`} className="w-full rounded-2xl bg-surface/60 px-4 py-3">
      <p className="text-micro text-faint">{money ? t('settings.subtypes.hint') : t('settings.subtypes.hintNoMoney')}</p>
      {subtypes.length > 0 && (
        <ul className="mt-2 flex flex-col divide-y divide-kar-line-2">
          {subtypes.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
              {editing === s.id ? (
                <SubtypeForm
                  idBase={`subtype-${s.id}`}
                  initial={s}
                  money={money}
                  busy={busy}
                  submitLabel={t('settings.jobTypes.save')}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (v) => {
                    const ok = await run({ id: s.id, version: s.version, typeId: type.id, archived: s.archived, ...v })
                    if (ok) setEditing(null)
                    return ok
                  }}
                />
              ) : (
                <>
                  <span className={`min-w-0 flex-1 text-ui ${s.archived ? 'text-faint line-through' : 'text-ink'}`}>{s.label}</span>
                  {money && <span className={`num text-ui ${s.basePrice == null ? 'text-faint' : 'text-muted'}`}>{s.basePrice == null ? t('settings.subtypes.noPrice') : formatMoney(s.basePrice)}</span>}
                  {s.archived && <span className="kar-pill wait text-tab">{t('settings.jobTypes.archived')}</span>}
                  {!s.archived && (
                    <button type="button" data-k={`edit-subtype-${s.id}`} onClick={() => { setError(''); setEditing(s.id) }} className={chip}>
                      {t('settings.subtypes.edit')}
                    </button>
                  )}
                  <button type="button" data-k={`archive-subtype-${s.id}`} disabled={busy} onClick={() => run({ id: s.id, version: s.version, typeId: type.id, label: s.label, archived: !s.archived })} className={chip}>
                    {s.archived ? t('settings.jobTypes.restore') : t('settings.jobTypes.archive')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!type.archived && (
        <div className="mt-3">
          <SubtypeForm idBase={`new-subtype-${type.id}`} money={money} busy={busy} submitLabel={t('settings.subtypes.add')} onSubmit={(v) => run({ typeId: type.id, ...v })} />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-small text-status-rejected">
          {error}
        </p>
      )}
    </div>
  )
}

function SubtypeForm({ idBase, initial, money, busy, submitLabel, onSubmit, onCancel }: { idBase: string; initial?: JobSubtype; money: boolean; busy: boolean; submitLabel: string; onSubmit: (v: { label: string; basePrice?: number | null }) => Promise<boolean>; onCancel?: () => void }) {
  const [label, setLabel] = useState(initial?.label ?? '')
  const [price, setPrice] = useState(initial?.basePrice == null ? '' : formatAmount(initial.basePrice))
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!(await onSubmit({ label, ...(money ? { basePrice: parseMoney(price) } : {}) })) || initial) return
        setLabel('')
        setPrice('')
      }}
    >
      <label htmlFor={`${idBase}-name`} className="flex min-w-40 flex-1 flex-col gap-1.5 text-micro font-medium text-muted sm:max-w-xs">
        {t('settings.subtypes.name')}
        <input id={`${idBase}-name`} placeholder={initial ? undefined : t('settings.subtypes.newPlaceholder')} className="input h-10 text-small" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      {money && (
        <label htmlFor={`${idBase}-price`} className="flex w-40 flex-col gap-1.5 text-micro font-medium text-muted">
          {t('settings.subtypes.basePrice')}
          <MoneyInput id={`${idBase}-price`} className="[&_input]:h-10 [&_input]:text-small" value={price} onChange={setPrice} />
        </label>
      )}
      <button type="submit" disabled={busy || !label.trim()} className="btn btn-pri h-10 px-4 text-small">
        {submitLabel}
      </button>
      {onCancel && (
        <button type="button" onClick={onCancel} className="btn btn-sec h-10 px-4 text-small">
          {t('settings.jobTypes.cancel')}
        </button>
      )}
    </form>
  )
}
