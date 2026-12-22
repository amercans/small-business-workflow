import { strToU8, zipSync } from 'fflate'
import type { JobQuery, PricedJob } from '#/data/jobs'
import { t } from '#/i18n'
import { isSingleMonth, isWholeMonths } from '#/lib/jobPeriods'
import { jobTypeLabel } from '#/lib/jobs'
import { jobMonth, tallyJobs, type Tally } from '#/lib/jobStats'
import { must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { audit } from '../db/d1'
import { buildXlsx } from '../xlsx'
import type { Sheet } from './reports'
import { jobsReport } from './jobs'

const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

export function buildJobsDocx(sheets: Sheet[]): Uint8Array {
  const paragraph = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${xml(s)}</w:t></w:r></w:p>`
  const body = sheets.map(sheet => `${paragraph(sheet.name)}<w:tbl><w:tblPr><w:tblBorders><w:bottom w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>${[sheet.header, ...sheet.rows].map(row => `<w:tr>${row.map(cell => `<w:tc>${paragraph(String(cell ?? ''))}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`).join('')
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="16838" w:h="11906"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>`),
  }, { level: 6 })
}

export async function exportJobs(ctx: Ctx, query: JobQuery, format: 'xlsx' | 'docx') {
  must(ctx.user, { a: 'jobs.money' })
  const { page, summary } = await jobsReport(ctx, query)
  const kindName = (id: string) => jobTypeLabel(page.types.find((k) => k.id === id), id)
  const subtypeName = (id?: string) => page.subtypes.find((s) => s.id === id)?.label ?? ''
  const status = (j: PricedJob) => (j.notBillable ? t('jobs.list.notBillable') : '')
  const totals = [t('jobs.stats.jobs'), t('jobs.stats.total'), t('jobs.stats.missing'), t('jobs.sheet.notBillable')]
  const services = new Map<string, PricedJob[]>()
  for (const j of page.jobs) services.set(j.kind, [...(services.get(j.kind) ?? []), j])
  const months = summary.months.map((m) => m.month)
  const cell = (v: Tally | undefined) => (!v || v.missing + v.notBillable >= v.jobs ? null : v.amount)
  const sheets: Sheet[] = [
    {
      name: t('jobs.list.title'),
      header: [t('jobsWorkflow.month'), t('jobs.sheet.client'), t('jobs.parent.label'), t('jobs.sheet.title'), t('jobs.sheet.unit'), t('jobs.sheet.kind'), t('jobs.sheet.subtype'), t('jobs.sheet.start'), t('jobs.sheet.end'), t('jobs.sheet.amount'), t('jobs.sheet.notBillable')],
      money: [9],
      rows: page.jobs.map((j) => [jobMonth(j), j.client, j.parent ?? '', j.title, j.unit, kindName(j.kind), subtypeName(j.subtype), j.occurrence?.start ?? j.start, j.occurrence?.end ?? j.end, j.amount, status(j)]),
    },
    {
      name: t('jobsWorkflow.items'),
      header: [t('jobsWorkflow.month'), t('jobs.sheet.client'), t('jobsWorkflow.parent'), t('jobs.sheet.title'), t('jobs.sheet.unit'), t('jobs.sheet.amount')],
      money: [5],
      rows: page.jobs.flatMap((j) => (j.items ?? []).map((i) => [jobMonth(j), j.client, j.title, i.title, i.unit, j.notBillable ? null : (i.amount ?? null)])),
    },
    {
      name: t('jobs.summary.byMonth'),
      header: [t('jobs.parent.label'), t('jobs.sheet.client'), ...months, ...totals],
      money: [...months.map((_, i) => i + 2), months.length + 3],
      rows: summary.groups.flatMap((g) => g.clients.map((c) => [c.parent ?? '', c.client, ...months.map((m) => cell(c.months[m])), c.jobs, c.amount, c.missing, c.notBillable])),
    },
    {
      name: t('jobs.sheet.kind'),
      header: [t('jobs.sheet.kind'), ...totals],
      money: [2],
      rows: [...services].map(([kind, list]) => ({ kind, ...tallyJobs(list) })).sort((a, b) => b.amount - a.amount).map((s) => [kindName(s.kind), s.jobs, s.amount, s.missing, s.notBillable]),
    },
    {
      name: t('jobsWorkflow.months'),
      header: [t('jobsWorkflow.month'), ...totals],
      money: [2],
      rows: summary.months.map((m) => [m.month, m.jobs, m.amount, m.missing, m.notBillable]),
    },
  ]
  const bytes = format === 'xlsx' ? buildXlsx(sheets) : buildJobsDocx(sheets)
  await audit(ctx.db, { actorId: ctx.user.id, action: 'job.export', entityType: 'export', meta: { format, query, jobs: page.jobs.length } }).run()
  const { from, to } = page.period
  const scope = query.allMonths ? 'all' : isSingleMonth(page.period) ? from.slice(0, 7) : isWholeMonths(page.period) ? `${from.slice(0, 7)}_${to.slice(0, 7)}` : `${from}_${to}`
  return { bytes, filename: `jobs-${scope}.${format}` }
}
