import type { Db, Row } from './db.ts'
import { addDays, addMonths, atKst, dateOf, DAY, MINUTE, mondayOf, weekday } from './time.ts'

export class AppError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 429
  constructor(status: AppError['status'], message: string) {
    super(message)
    this.status = status
  }
}

export interface User {
  id: number
  email: string
  name: string
  role: 'admin' | 'member'
  dept_id: number | null
  title: string
  phone: string
  hire_date: string
  active: number
  must_change_pw: number
}

export const USER_COLUMNS = 'id, email, name, role, dept_id, title, phone, hire_date, active, must_change_pw'

export function findUser(db: Db, id: number): User {
  const user = db.get<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, id)
  if (!user) throw new AppError(404, '구성원을 찾을 수 없습니다.')
  return user
}

export function audit(db: Db, actorId: number | null, action: string, target: string, detail: unknown = '') {
  db.run(
    'INSERT INTO audit_log (actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    actorId, action, target, typeof detail === 'string' ? detail : JSON.stringify(detail), Date.now(),
  )
}

export function notify(db: Db, userId: number, text: string, link: string) {
  db.run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)', userId, text, link, Date.now())
}

// ───────────── 조직과 권한 ─────────────

/** 부서에서 최상위까지 올라가며 지나는 부서들. 잘못된 순환이 있어도 멈춘다. */
export function deptChain(db: Db, deptId: number | null): Row[] {
  const chain: Row[] = []
  const seen = new Set<number>()
  let current = deptId
  while (current !== null && !seen.has(current)) {
    seen.add(current)
    const dept = db.get('SELECT id, name, parent_id, lead_id FROM departments WHERE id = ?', current)
    if (!dept) break
    chain.push(dept)
    current = dept.parent_id
  }
  return chain
}

/** 관리자이거나, 대상이 속한 부서 또는 그 상위 부서의 조직장이면 참. 조직장 권한은 본인에게 적용하지 않는다. */
export function canManage(db: Db, viewer: User, target: User): boolean {
  if (viewer.role === 'admin') return true
  if (viewer.id === target.id) return false
  return deptChain(db, target.dept_id).some((dept) => dept.lead_id === viewer.id)
}

export function canSeeDetails(db: Db, viewer: User, target: User): boolean {
  return viewer.id === target.id || canManage(db, viewer, target)
}

export function isLead(db: Db, userId: number): boolean {
  return Boolean(db.get('SELECT 1 FROM departments WHERE lead_id = ?', userId))
}

/**
 * 결재선은 서버가 정한다. 신청자가 결재자를 직접 고르면 휴가나 근무 정정을 아무에게나 승인받을 수 있다.
 * 휴가와 근무 정정은 가장 가까운 조직장 1명, 지출과 품의는 2명까지 조직 위로 올라가며 찾는다.
 * 조직장이 없으면 다른 관리자에게 간다. 빈 목록이면 전결로 처리한다(대표이거나 관리자가 본인뿐일 때).
 */
export function approvalLine(db: Db, requester: User, kind: string): User[] {
  const limit = kind === 'expense' || kind === 'proposal' ? 2 : 1
  const line: User[] = []
  for (const dept of deptChain(db, requester.dept_id)) {
    if (line.length >= limit) break
    if (dept.lead_id === null) continue
    // 본인이 조직장인 부서를 만나면 그 아래에서 모은 사람은 결재자가 될 수 없다.
    if (dept.lead_id === requester.id) {
      line.length = 0
      continue
    }
    const lead = findUser(db, dept.lead_id)
    if (lead.active && !line.some((user) => user.id === lead.id)) line.push(lead)
  }
  // 전결은 최상위 조직장이면서 관리자인 사람(보통 대표)에게만 허용한다.
  // 팀이 모두 최상위 부서인 회사에서 팀장이 자기 휴가를 바로 승인받는 일을 막기 위해서다.
  if (line.length === 0 && !(requester.role === 'admin' && leadsTopDepartment(db, requester))) {
    const admin = db.get<User>(
      `SELECT ${USER_COLUMNS} FROM users WHERE role = 'admin' AND active = 1 AND id <> ? ORDER BY id LIMIT 1`,
      requester.id,
    )
    if (admin) line.push(admin)
  }
  return line
}

function leadsTopDepartment(db: Db, user: User): boolean {
  return Boolean(db.get('SELECT 1 FROM departments WHERE parent_id IS NULL AND lead_id = ? AND id = ?', user.id, user.dept_id))
}

// ───────────── 휴가 ─────────────

export const LEAVE_TYPES = {
  annual: { label: '연차', deducts: true, half: false },
  am_half: { label: '오전 반차', deducts: true, half: true },
  pm_half: { label: '오후 반차', deducts: true, half: true },
  sick: { label: '병가', deducts: false, half: false },
  family: { label: '경조 휴가', deducts: false, half: false },
  official: { label: '공가', deducts: false, half: false },
} as const
export type LeaveType = keyof typeof LEAVE_TYPES

export function holidayMap(db: Db, from: string, to: string): Map<string, string> {
  const rows = db.all('SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?', from, to)
  return new Map(rows.map((row) => [row.date, row.name]))
}

/** 주말과 공휴일을 뺀 근무일 목록 */
export function businessDays(db: Db, from: string, to: string): string[] {
  const holidays = holidayMap(db, from, to)
  const days: string[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const day = weekday(date)
    if (day !== 0 && day !== 6 && !holidays.has(date)) days.push(date)
  }
  return days
}

export interface LeavePeriod {
  start: string
  end: string
  granted: number
  rule: string
}

/**
 * 입사일 기준 연차 (근로기준법 제60조의 일수).
 * 1년 미만은 한 달을 채울 때마다 1일씩 최대 11일, 1년 이상은 15일, 이후 2년마다 1일을 더해 최대 25일.
 * 출근율 80% 요건은 계산하지 않는다. 해당하면 관리자가 조정 일수를 넣어 맞춘다.
 */
export function leavePeriod(hireDate: string, date: string, today: string): LeavePeriod {
  let years = 0
  while (addMonths(hireDate, (years + 1) * 12) <= date) years += 1
  const start = addMonths(hireDate, years * 12)
  const end = addDays(addMonths(hireDate, (years + 1) * 12), -1)
  if (years === 0) {
    let months = 0
    while (months < 11 && addMonths(hireDate, months + 1) <= today) months += 1
    return { start, end, granted: months, rule: '입사 1년 미만: 한 달을 채울 때마다 1일(최대 11일)' }
  }
  const granted = Math.min(25, 15 + Math.floor((years - 1) / 2))
  return { start, end, granted, rule: `근속 ${years}년: ${granted}일` }
}

export function leaveBalance(db: Db, user: User, date: string, today: string) {
  const period = leavePeriod(user.hire_date, date, today)
  const sum = (status: string) =>
    db.get<{ total: number }>(
      `SELECT COALESCE(SUM(days), 0) AS total FROM leaves
       WHERE user_id = ? AND status = ? AND type IN ('annual','am_half','pm_half') AND start_date BETWEEN ? AND ?`,
      user.id, status, period.start, period.end,
    )!.total
  const adjusted = db.get<{ total: number }>(
    'SELECT COALESCE(SUM(days), 0) AS total FROM leave_adjustments WHERE user_id = ? AND date BETWEEN ? AND ?',
    user.id, period.start, period.end,
  )!.total
  const used = sum('approved')
  const pending = sum('pending')
  return { ...period, adjusted, used, pending, remaining: period.granted + adjusted - used - pending }
}

/** 휴가 신청을 검사하고 차감 일수를 돌려준다. 문제가 있으면 오류를 던진다. */
export function checkLeave(
  db: Db, user: User, input: { type: LeaveType; start: string; end: string }, today: string,
): number {
  const type = LEAVE_TYPES[input.type]
  if (input.end < input.start) throw new AppError(400, '종료일이 시작일보다 빠릅니다.')
  if (input.start < user.hire_date) throw new AppError(400, '입사일 전 날짜에는 휴가를 신청할 수 없습니다.')
  if (Date.parse(input.end) - Date.parse(input.start) > 366 * DAY) throw new AppError(400, '한 번에 1년까지만 신청할 수 있습니다.')
  if (type.half && input.start !== input.end) throw new AppError(400, '반차는 하루만 선택할 수 있습니다.')

  const workdays = businessDays(db, input.start, input.end)
  if (workdays.length === 0) throw new AppError(400, '선택한 기간은 모두 주말이나 공휴일이라 휴가를 쓸 필요가 없습니다.')
  const days = type.half ? 0.5 : workdays.length

  const overlaps = db.all<{ type: LeaveType }>(
    `SELECT type FROM leaves WHERE user_id = ? AND status IN ('pending','approved') AND start_date <= ? AND end_date >= ?`,
    user.id, input.end, input.start,
  )
  // 같은 날 오전 반차와 오후 반차를 하나씩 쓰는 것만 겹침을 허용한다.
  const conflict = overlaps.some((other) => !(type.half && LEAVE_TYPES[other.type].half && other.type !== input.type))
  if (conflict) throw new AppError(409, '이미 신청했거나 승인된 휴가와 날짜가 겹칩니다.')

  if (type.deducts) {
    const balance = leaveBalance(db, user, input.start, today)
    if (input.end > balance.end) {
      throw new AppError(400, `연차 기간이 ${balance.end}에 끝납니다. 그 날짜를 기준으로 나눠서 신청해 주세요.`)
    }
    if (days > balance.remaining) {
      throw new AppError(409, `남은 연차가 부족합니다. 신청 ${days}일, 남은 연차 ${balance.remaining}일입니다.`)
    }
  }
  return days
}

// ───────────── 근무시간 ─────────────

/** 출근한 지 이 시간이 지나도 퇴근이 없으면 퇴근 누락으로 본다. */
export const MISSING_AFTER = 16 * 60 * MINUTE
export const WEEK_LIMIT_MIN = 52 * 60

export interface WorkEntry {
  id: number
  user_id: number
  date: string
  start_at: number
  end_at: number | null
  place: string
  source: string
  breaks: { start_at: number; end_at: number | null }[]
  break_min: number
  state: 'working' | 'break' | 'done' | 'missing'
  worked_min: number
}

export function workEntries(db: Db, userIds: number[], from: string, to: string, now: number): WorkEntry[] {
  if (userIds.length === 0) return []
  const marks = userIds.map(() => '?').join(',')
  const records = db.all(
    `SELECT * FROM work_records WHERE user_id IN (${marks}) AND date BETWEEN ? AND ? ORDER BY start_at`,
    ...userIds, from, to,
  )
  const breaks = db.all(
    `SELECT b.* FROM work_breaks b JOIN work_records r ON r.id = b.record_id
     WHERE r.user_id IN (${marks}) AND r.date BETWEEN ? AND ? ORDER BY b.start_at`,
    ...userIds, from, to,
  )
  return records.map((record) => {
    const own = breaks.filter((item) => item.record_id === record.id)
    const missing = record.end_at === null && now - record.start_at > MISSING_AFTER
    const until = record.end_at ?? now
    const breakMs = own.reduce((total, item) => total + ((item.end_at ?? until) - item.start_at), 0)
    const breakMin = record.break_min + Math.round(breakMs / MINUTE)
    const onBreak = record.end_at === null && own.some((item) => item.end_at === null)
    return {
      id: record.id, user_id: record.user_id, date: record.date,
      start_at: record.start_at, end_at: record.end_at, place: record.place, source: record.source,
      breaks: own.map(({ start_at, end_at }) => ({ start_at, end_at })),
      break_min: missing ? 0 : breakMin,
      state: missing ? 'missing' : record.end_at !== null ? 'done' : onBreak ? 'break' : 'working',
      // 퇴근 누락은 실제 근무시간을 알 수 없으므로 정정될 때까지 합계에 넣지 않는다.
      worked_min: missing ? 0 : Math.max(0, Math.round((until - record.start_at) / MINUTE) - breakMin),
    }
  })
}

/** 하루 근무시간에 필요한 법정 최소 휴게시간(분): 4시간 이상 30분, 8시간 이상 60분 */
export function requiredBreak(workedMin: number): number {
  return workedMin >= 480 ? 60 : workedMin >= 240 ? 30 : 0
}

export function weekSummary(db: Db, user: User, anyDate: string, now: number) {
  const monday = mondayOf(anyDate)
  const sunday = addDays(monday, 6)
  const entries = workEntries(db, [user.id], monday, sunday, now)
  const holidays = holidayMap(db, monday, sunday)
  const leaves = db.all(
    `SELECT type, start_date, end_date, status FROM leaves
     WHERE user_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?`,
    user.id, sunday, monday,
  )
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(monday, index)
    const own = entries.filter((entry) => entry.date === date)
    const worked = own.reduce((total, entry) => total + entry.worked_min, 0)
    const rest = own.reduce((total, entry) => total + entry.break_min, 0)
    const finished = own.length > 0 && own.every((entry) => entry.state === 'done')
    return {
      date,
      holiday: holidays.get(date) ?? null,
      leaves: leaves.filter((leave) => leave.start_date <= date && leave.end_date >= date).map((leave) => leave.type),
      entries: own,
      worked_min: worked,
      break_short: finished && rest < requiredBreak(worked),
    }
  })
  return { monday, sunday, days, total_min: days.reduce((total, day) => total + day.worked_min, 0), limit_min: WEEK_LIMIT_MIN }
}

export interface WorktimePayload {
  date: string
  start: string
  end: string
  breakMin: number
  place: 'office' | 'remote' | 'field'
  reason: string
}

/** 정정할 출퇴근 시각을 검사한다. 퇴근이 출근보다 이르면 다음 날 퇴근으로 본다. */
export function checkWorktime(db: Db, user: User, input: WorktimePayload, now: number) {
  if (input.date < user.hire_date) throw new AppError(400, '입사일 전 날짜는 정정할 수 없습니다.')
  if (input.start === input.end) throw new AppError(400, '출근 시각과 퇴근 시각이 같습니다.')
  const start = atKst(input.date, input.start)
  const end = atKst(input.end < input.start ? addDays(input.date, 1) : input.date, input.end)
  if (end > now) throw new AppError(400, '아직 지나지 않은 시각으로는 정정할 수 없습니다.')
  if (input.breakMin * MINUTE >= end - start) throw new AppError(400, '휴게시간은 전체 근무시간보다 짧아야 합니다.')
  const live = workEntries(db, [user.id], input.date, input.date, now).some((e) => e.state === 'working' || e.state === 'break')
  if (live) throw new AppError(409, '그날 근무가 아직 진행 중입니다. 퇴근한 뒤에 정정해 주세요.')
  const overlap = db.get(
    `SELECT 1 FROM work_records WHERE user_id = ? AND date <> ? AND start_at < ?
     AND (end_at > ? OR (end_at IS NULL AND start_at >= ?))`,
    user.id, input.date, end, start, start,
  )
  if (overlap) throw new AppError(409, '앞뒤 날짜의 근무 기록과 시간이 겹칩니다.')
  return { start, end }
}

export function applyWorktime(db: Db, user: User, input: WorktimePayload, actorId: number, now: number) {
  const { start, end } = checkWorktime(db, user, input, now)
  const before = workEntries(db, [user.id], input.date, input.date, now)
  db.run('DELETE FROM work_records WHERE user_id = ? AND date = ?', user.id, input.date)
  db.run(
    `INSERT INTO work_records (user_id, date, start_at, end_at, place, break_min, source) VALUES (?, ?, ?, ?, ?, ?, 'corrected')`,
    user.id, input.date, start, end, input.place, input.breakMin,
  )
  audit(db, actorId, 'worktime.correct', `user:${user.id}:${input.date}`, { before, after: input })
}

// ───────────── 결재 ─────────────

export function applyApproved(db: Db, request: Row, actorId: number, now: number) {
  if (request.kind === 'leave') {
    db.run(`UPDATE leaves SET status = 'approved' WHERE request_id = ?`, request.id)
  } else if (request.kind === 'worktime') {
    applyWorktime(db, findUser(db, request.requester_id), JSON.parse(request.payload), actorId, now)
  }
  db.run(`UPDATE requests SET status = 'approved', decided_at = ? WHERE id = ?`, now, request.id)
}

/** 지금 결재할 차례인 단계. 없으면 undefined */
export function currentStep(db: Db, requestId: number): Row | undefined {
  return db.get(`SELECT * FROM request_steps WHERE request_id = ? AND status = 'waiting' ORDER BY step_no LIMIT 1`, requestId)
}

export function todayKst(now = Date.now()) {
  return dateOf(now)
}
