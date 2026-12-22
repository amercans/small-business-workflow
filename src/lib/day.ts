import { runtimeConfig } from '#/config/runtime'

export function localDay(value: string | Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: runtimeConfig().timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(typeof value === 'string' ? new Date(value) : value)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}
