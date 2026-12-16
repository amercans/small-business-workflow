import { isValidISO } from './leave'
import { CURRENCIES, type Currency } from './money'

export interface InvoiceSuggestions {
  firm?: string
  no?: string
  date?: string
  net?: number
  vatRate?: number
  currency?: Currency
}

const LIMIT = 2_000_000
const decodeLiteral = (s: string) => s.replace(/\\([0-7]{1,3}|\r?\n|.)/gs, (_, c: string) => /^[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8)) : ({ n: '\n', r: '\r', t: '\t' }[c] ?? (c.includes('\n') ? '' : c)))

export function pdfTextOperators(source: string): string {
  const text: string[] = []
  for (const block of source.matchAll(/BT\b([\s\S]*?)\bET/g)) {
    for (const op of block[1].matchAll(/\[((?:[^\]]|\\\])*)\]\s*TJ|\(((?:\\.|[^()\\])*)\)\s*(?:Tj|'|")|<([0-9a-f\s]+)>\s*Tj/gi)) {
      if (op[1] !== undefined) text.push([...op[1].matchAll(/\(((?:\\.|[^()\\])*)\)/g)].map((m) => decodeLiteral(m[1])).join(''))
      else if (op[2] !== undefined) text.push(decodeLiteral(op[2]))
      else if (op[3]) {
        const hex = op[3].replace(/\s/g, '')
        const bytes = Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16))
        text.push(bytes[0] === 254 && bytes[1] === 255 ? new TextDecoder('utf-16be').decode(bytes.subarray(2)) : new TextDecoder('windows-1252').decode(bytes))
      }
    }
  }
  return text.join('\n').slice(0, LIMIT)
}

export async function extractInvoiceText(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) return ''
  const bytes = new Uint8Array(await file.arrayBuffer())
  const raw = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  if (!raw.startsWith('%PDF-') || /\/Encrypt\b/.test(raw)) return ''
  const parts = [pdfTextOperators(raw)]
  let size = parts[0].length
  let streams = 0
  for (const m of raw.matchAll(/<<([^<>]*)>>\s*stream\r?\n/g)) {
    if (++streams > 100 || size >= LIMIT) break
    if (!/\/FlateDecode\b/.test(m[1])) continue
    const start = m.index! + m[0].length
    const end = raw.indexOf('endstream', start)
    if (end < 0) continue
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      const length = /\/Length\s+(\d+)(?!\d)(?!\s+\d+\s+R)/.exec(m[1])
      const streamEnd = length && Number(length[1]) <= end - start ? start + Number(length[1]) : end - (raw.slice(start, end).endsWith('\r\n') ? 2 : raw[end - 1] === '\n' ? 1 : 0)
      reader = new Blob([bytes.slice(start, streamEnd)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
      const chunks: Uint8Array[] = []
      let count = 0
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        count += chunk.value.length
        if (count + size > LIMIT) { await reader.cancel(); break }
        chunks.push(chunk.value)
      }
      if (count + size > LIMIT) continue
      const source = chunks.map((c) => Array.from(c, (b) => String.fromCharCode(b)).join('')).join('')
      size += count
      parts.push(pdfTextOperators(source))
    } catch { await reader?.cancel().catch(() => {}) }
  }
  return parts.join('\n').slice(0, LIMIT)
}

const one = (text: string, pattern: RegExp): string | undefined => {
  const values = [...new Set([...text.matchAll(pattern)].map((m) => m[1].trim()))]
  return values.length === 1 ? values[0] : undefined
}
const amount = (s: string): number | undefined => {
  const compact = s.replace(/\s/g, '')
  const decimal = /[.,]\d{2}$/.exec(compact)?.[0]?.[0]
  const n = Number(decimal ? compact.replace(new RegExp(decimal === ',' ? '\\.' : ',', 'g'), '').replace(decimal, '.') : compact.replace(/[.,]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : undefined
}

export function suggestInvoiceFields(text: string): InvoiceSuggestions {
  const out: InvoiceSuggestions = {}
  out.firm = one(text, /(?:supplier|seller|tedarikçi|satıcı|firma)\s*[:：]\s*([^\n\r]{2,200})/gi)
  out.no = one(text, /(?:invoice\s*(?:no\.?|number)|fatura\s*(?:no\.?|numarası))\s*[:：#]?\s*([\w/-]{1,60})/gi)
  const date = one(text, /(?:invoice\s*date|fatura\s*tarihi)\s*[:：]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[./]\d{2}[./]\d{4})/gi)
  if (date) {
    const iso = date.includes('-') ? date : date.split(/[./]/).reverse().join('-')
    if (isValidISO(iso)) out.date = iso
  }
  const net = one(text, /(?:net\s*(?:amount|total)|subtotal|matrah|kdv\s*hariç\s*tutar|ara\s*toplam)\s*[:：]?\s*([\d][\d., ]*)/gi)
  if (net) out.net = amount(net)
  const vat = one(text, /(?:vat\s*rate|kdv\s*oranı)\s*[:：]?\s*%?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%?/gi)
  if (vat && Number(vat.replace(',', '.')) <= 50) out.vatRate = Number(vat.replace(',', '.'))
  const currencies = CURRENCIES.filter((c) => new RegExp(`\\b${c}\\b`).test(text))
  if (currencies.length === 1) out.currency = currencies[0]
  return out
}
