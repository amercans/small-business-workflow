import { strToU8, zipSync } from 'fflate'
import type { JobQuery } from '#/data/jobs'
import { t } from '#/i18n'
import { jobTypeLabel } from '#/lib/jobs'
import { must } from '../auth/authorize'
import type { Ctx } from '../ctx'
import { audit } from '../db/d1'
import { buildXlsx } from '../xlsx'
import type { Sheet } from './reports'
import { listJobs } from './jobs'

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
  const page = await listJobs(ctx, query)
  if (!page.money) throw new Error('Forbidden')
  const firms = new Map<string, { count: number; minor: number; missing: number; notBillable: number }>()
  const months = new Map<string, { count: number; minor: number; missing: number; notBillable: number }>()
  for (const j of page.jobs) {
    const month = (j.end ?? new Date(new Date(j.createdAt).getTime() + 3 * 3600000).toISOString()).slice(0, 7)
    for (const [map, key] of [[firms, j.client], [months, month]] as const) {
      const value = map.get(key) ?? { count: 0, minor: 0, missing: 0, notBillable: 0 }
      value.count++; if (j.notBillable) value.notBillable++; else if (j.amount == null) value.missing++; value.minor += j.notBillable ? 0 : Math.round((j.amount ?? 0) * 100)
      map.set(key, value)
    }
  }
  const sheets: Sheet[] = [
    { name: t('jobs.list.title'), header: [t('jobs.sheet.client'), t('jobs.sheet.title'), t('jobs.sheet.unit'), t('jobs.sheet.kind'), t('jobs.sheet.start'), t('jobs.sheet.end'), t('jobs.sheet.amount'), t('jobs.sheet.notBillable')], money: [6], rows: page.jobs.map(j => [j.client, j.title, j.unit, jobTypeLabel(page.types.find(k => k.id === j.kind)), j.start, j.end, j.amount, j.notBillable ? t('jobs.list.notBillable') : '']) },
    { name: t('jobsWorkflow.items'), header: [t('jobs.sheet.client'), t('jobsWorkflow.parent'), t('jobs.sheet.title'), t('jobs.sheet.unit'), t('jobs.sheet.amount')], money: [4], rows: page.jobs.flatMap(j => (j.items ?? []).map(i => [j.client, j.title, i.title, i.unit, j.notBillable ? null : i.amount ?? null])) },
    { name: t('jobs.summary.clients'), header: [t('jobs.sheet.client'), t('jobs.stats.jobs'), t('jobs.stats.total'), t('jobs.stats.missing'), t('jobs.sheet.notBillable')], money: [2], rows: [...firms].map(([key, value]) => [key, value.count, value.minor / 100, value.missing, value.notBillable]) },
    { name: t('jobsWorkflow.months'), header: [t('jobsWorkflow.month'), t('jobs.stats.jobs'), t('jobs.stats.total'), t('jobs.stats.missing'), t('jobs.sheet.notBillable')], money: [2], rows: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, value.count, value.minor / 100, value.missing, value.notBillable]) },
  ]
  const bytes = format === 'xlsx' ? buildXlsx(sheets) : buildJobsDocx(sheets)
  await audit(ctx.db, { actorId: ctx.user.id, action: 'job.export', entityType: 'export', meta: { format, query, jobs: page.jobs.length } }).run()
  return { bytes, filename: `jobs-${query.allMonths ? 'all' : page.period.from}.${format}` }
}
