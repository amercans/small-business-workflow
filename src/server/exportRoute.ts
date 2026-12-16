import { env } from 'cloudflare:workers'
import { t } from '#/i18n'
import { HttpError, authorize, type AuthUser } from './auth/authorize'
import { reportSheets, validMonth } from './services/reports'
import { todayISO } from './time'
import { exportJobs } from './services/jobExports'
import type { JobQuery } from '#/data/jobs'
import { buildXlsx } from './xlsx'

const KINDS = { 'leave.xlsx': 'leave', 'expense.xlsx': 'expense', 'purchase.xlsx': 'purchase' } as const

export async function handleExportRequest(request: Request, url: URL, user: AuthUser): Promise<Response> {
  if (request.method !== 'GET') return new Response(null, { status: 405 })
  if (url.pathname === '/exports/jobs.xlsx' || url.pathname === '/exports/jobs.docx') {
    try {
      const format = url.pathname.endsWith('.xlsx') ? 'xlsx' : 'docx'
      const query: JobQuery = { from: url.searchParams.get('from') ?? undefined, to: url.searchParams.get('to') ?? undefined, q: url.searchParams.get('q') ?? undefined, allMonths: url.searchParams.get('allMonths') === 'true', sort: (url.searchParams.get('sort') ?? 'dateDesc') as JobQuery['sort'], client: url.searchParams.get('client') ?? undefined, kind: url.searchParams.get('kind') ?? undefined, noAmount: url.searchParams.get('noAmount') === 'true' }
      const { bytes, filename } = await exportJobs({ db: env.DB, user, store: { put: async () => {}, discard: async () => {} }, today: todayISO() }, query, format)
      return new Response(bytes as unknown as BodyInit, { headers: { 'Content-Type': format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
    } catch (e) {
      if (e instanceof HttpError) return new Response(e.message, { status: e.status, headers: { 'Cache-Control': 'no-store' } })
      throw e
    }
  }
  const kind = KINDS[url.pathname.slice('/exports/'.length) as keyof typeof KINDS]
  const month = url.searchParams.get('month')
  if (!kind || !validMonth(month) || !authorize(user, { a: 'report.read' }).ok) {
    return new Response(t('server.notFound'), { status: 404, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  const { filename, sheets } = await reportSheets({ db: env.DB, user, store: { put: async () => {}, discard: async () => {} }, today: todayISO() }, kind, month)
  return new Response(buildXlsx(sheets) as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
