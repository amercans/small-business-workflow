import { createServerFn } from '@tanstack/react-start'
import { clientError } from '#/lib/clientError'
import type { JobKind, JobMoneyInput, JobInput, JobStatus, JobSubtype, JobType } from '#/lib/jobs'
import type { Occurrence, Period } from '#/lib/jobPeriods'
import type { JobSort, JobsTotals } from '#/lib/jobStats'
import type { LinkedInvoice } from '#/data/invoices'
import type { FailResult } from '#/lib/useSubmit'
import { authed } from '#/server/fn'
import { archiveJob as archiveSvc, listJobs, saveJob as saveSvc, saveJobAmount as amountSvc, saveClientPreference as preferenceSvc } from '#/server/services/jobs'

export interface Job {
  id: string
  repeatMonthly?: boolean
  recurrenceSourceId?: string | null
  contract?: { from: string; to: string; months: number }
  occurrence?: Occurrence
  parent?: string
  subtype?: string
  items?: { id: string; title: string; unit: string | null; amount?: number | null }[]
  client: string
  title: string
  unit: string | null
  kind: JobKind
  status: JobStatus
  start: string | null
  end: string | null
  note: string | null
  createdAt: string
  updatedAt: string
  version: number
  invoices?: LinkedInvoice[]
  hasInvoice?: boolean
}

export interface PricedJob extends Job {
  amount: number | null
  notBillable: boolean
  effort?: number
}

interface PageBase {
  period: Period
  clients: string[]
  canWrite: boolean
  types: JobType[]
  subtypes: JobSubtype[]
  units: { client: string; unit: string }[]
  clientPreferences?: { client: string; parent: string | null; notBillable: boolean; version: number }[]
}

export type JobsPage = (PageBase & { money: false; jobs: Job[] }) | (PageBase & { money: true; jobs: PricedJob[] })

export interface JobQuery { from?: string; to?: string; q?: string; allMonths?: boolean; sort?: JobSort; client?: string; kind?: string; noAmount?: boolean }

export const loadJobs = createServerFn({ method: 'GET' })
  .middleware([authed])
  .validator((d: JobQuery | undefined) => d ?? {})
  .handler(({ data, context }) => listJobs(context, data))

const saveFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator((d: Record<string, unknown>) => d)
  .handler(({ data, context }) => saveSvc(context, data))

export const saveJob = (input: { job: JobInput; money?: JobMoneyInput }): Promise<{ ok: true; id: string } | FailResult> =>
  saveFn({ data: input }).catch((e) => ({ ok: false as const, error: clientError(e) }))

const archiveFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator((d: Record<string, unknown>) => d)
  .handler(({ data, context }) => archiveSvc(context, data))

export const archiveJob = (input: { id: string; version: number }): Promise<{ ok: true } | FailResult> =>
  archiveFn({ data: input }).catch((e) => ({ ok: false as const, error: clientError(e) }))

export interface JobsSummary extends JobsTotals {
  period: Period
}

const amountFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator((d: Record<string, unknown>) => d)
  .handler(({ data, context }) => amountSvc(context, data))

export const saveJobAmount = (input: { id: string; version: number; amount: number | null }): Promise<{ ok: true } | FailResult> =>
  amountFn({ data: input }).catch((e) => ({ ok: false as const, error: clientError(e) }))

const preferenceFn = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator((d: { client: string; notBillable: boolean; parent?: string | null; version: number }) => d)
  .handler(({ data, context }) => preferenceSvc(context, data))

export const saveClientPreference = (input: { client: string; notBillable: boolean; parent?: string | null; version: number }): Promise<{ ok: true } | FailResult> =>
  preferenceFn({ data: input }).catch((e) => ({ ok: false as const, error: clientError(e) }))
