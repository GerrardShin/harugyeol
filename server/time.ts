// 회사 시간대는 한국 표준시로 고정한다. 한국은 서머타임이 없어 +9시간 고정 값으로 계산할 수 있다.
const KST = 9 * 60 * 60 * 1000
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/** 시각(ms)을 한국 날짜 'YYYY-MM-DD'로 바꾼다. */
export function dateOf(ms: number): string {
  return new Date(ms + KST).toISOString().slice(0, 10)
}

/** 한국 날짜와 'HH:MM'을 시각(ms)으로 바꾼다. */
export function atKst(date: string, time = '00:00'): number {
  return Date.parse(`${date}T${time}:00.000Z`) - KST
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

/** 그 날짜가 속한 주의 월요일 */
export function mondayOf(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7))
}

/** 실제로 있는 날짜인지 확인한다. 2027-02-30 같은 값은 거부한다. */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

/** 달을 더한다. 말일을 넘으면 그 달의 마지막 날로 맞춘다. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, last))
  return first.toISOString().slice(0, 10)
}
