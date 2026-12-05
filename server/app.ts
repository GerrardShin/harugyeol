import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import {
  createSession, endSession, hashPassword, LoginLimiter, SESSION_COOKIE, SESSION_DAYS,
  sessionUser, temporaryPassword, verifyPassword,
} from './auth.ts'
import type { Db, Row } from './db.ts'
import {
  AppError, applyApproved, approvalLine, audit, canManage, canSeeDetails, checkLeave, checkWorktime,
  currentStep, deptChain, findUser, holidayMap, isLead, LEAVE_TYPES, leaveBalance, notify, todayKst,
  USER_COLUMNS, WEEK_LIMIT_MIN, weekSummary, workEntries,
} from './domain.ts'
import type { LeaveType, User } from './domain.ts'
import { addDays, isDate, mondayOf } from './time.ts'

type Env = { Variables: { user: User } }
type Ctx = Context<Env>

export interface AppOptions {
  demo: boolean
  /** 이 PC에서만 접속할 때는 주소도 localhost만 허용한다(DNS 리바인딩 방지). */
  localOnly: boolean
  secureCookie: boolean
}

// ───────────── 입력 형식 ─────────────

const text = (max: number, label: string) =>
  z.string().trim().min(1, `${label}을(를) 입력해 주세요.`).max(max, `${label}은(는) ${max}자까지 쓸 수 있습니다.`)
const optionalText = (max: number) => z.string().trim().max(max, `${max}자까지 쓸 수 있습니다.`).default('')
const date = z.string().refine(isDate, '날짜가 올바르지 않습니다.')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '시각이 올바르지 않습니다.')
const rowId = z.number().int().positive()
const email = z.string().trim().toLowerCase().pipe(z.email('이메일 형식이 올바르지 않습니다.'))
const password = z.string().min(10, '비밀번호는 10자 이상이어야 합니다.').max(200, '비밀번호가 너무 깁니다.')
const place = z.enum(['office', 'remote', 'field'])

const leaveInput = z.object({
  kind: z.literal('leave'),
  type: z.enum(Object.keys(LEAVE_TYPES) as [LeaveType, ...LeaveType[]]),
  start: date, end: date, reason: optionalText(500),
})
const worktimeInput = z.object({
  kind: z.literal('worktime'),
  date, start: time, end: time, place,
  breakMin: z.number().int().min(0).max(720),
  reason: text(500, '사유'),
})
const ccList = z.array(rowId).max(10, '참조는 10명까지 넣을 수 있습니다.').default([])
const expenseInput = z.object({
  kind: z.literal('expense'),
  title: text(100, '제목'), amount: z.number().int().positive('금액은 1원 이상이어야 합니다.').max(10_000_000_000),
  spentOn: date, category: text(30, '항목'), body: optionalText(3000), cc: ccList,
})
const proposalInput = z.object({
  kind: z.literal('proposal'), title: text(100, '제목'), body: text(5000, '내용'), cc: ccList,
})
const requestInput = z.discriminatedUnion('kind', [leaveInput, worktimeInput, expenseInput, proposalInput])

const personFields = {
  name: text(30, '이름'), email, role: z.enum(['admin', 'member']), dept_id: rowId.nullable(),
  // 여기에 기본값을 두면 일부만 고칠 때 빠진 값이 빈 값으로 덮어써진다.
  title: z.string().trim().max(40), phone: z.string().trim().max(30), hire_date: date,
}
const taskFields = {
  title: text(120, '제목'), body: z.string().trim().max(5000),
  status: z.enum(['todo', 'doing', 'review', 'done']), priority: z.enum(['low', 'normal', 'high']),
  assignee_id: rowId.nullable(), due_date: date.nullable(),
}

async function body<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.output<S>> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw new AppError(400, '요청 형식이 올바르지 않습니다.')
  }
  const result = schema.safeParse(raw)
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? ''
    throw new AppError(400, /[가-힣]/.test(message) ? message : '입력한 값을 다시 확인해 주세요.')
  }
  return result.data
}

function paramId(c: Ctx): number {
  const value = Number(c.req.param('id'))
  if (!Number.isSafeInteger(value) || value < 1) throw new AppError(404, '찾을 수 없습니다.')
  return value
}

function queryDate(c: Ctx, fallback: string): string {
  const value = c.req.query('date')
  if (!value) return fallback
  if (!isDate(value)) throw new AppError(400, '날짜가 올바르지 않습니다.')
  return value
}

function adminOnly(c: Ctx): User {
  const user = c.get('user')
  if (user.role !== 'admin') throw new AppError(403, '관리자만 할 수 있습니다.')
  return user
}

/** 다른 구성원에게는 휴가 종류를 숨기고 자리를 비우는 시간대만 보여 준다. */
function maskedLeave(type: LeaveType): string {
  if (type === 'am_half') return '오전 휴가'
  if (type === 'pm_half') return '오후 휴가'
  return '휴가'
}

export function createApp(db: Db, options: AppOptions) {
  const app = new Hono<Env>()
  const limiter = new LoginLimiter()
  const dummyHash = hashPassword('존재하지-않는-계정용')

  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
    strictTransportSecurity: options.secureCookie ? 'max-age=15552000' : false,
  }))

  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: error.message }, error.status)
    console.error(error)
    return c.json({ error: '서버에서 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.' }, 500)
  })

  app.use('/api/*', bodyLimit({
    maxSize: 200 * 1024,
    onError: (c) => c.json({ error: '보낸 내용이 너무 큽니다.' }, 413),
  }))

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    const host = c.req.header('host') ?? new URL(c.req.url).host
    if (options.localOnly && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
      throw new AppError(403, '허용되지 않은 주소입니다.')
    }
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      // 다른 사이트가 로그인된 브라우저를 이용해 요청을 보내지 못하게 막는다.
      const origin = c.req.header('origin')
      const sameOrigin = !origin || (URL.canParse(origin) && new URL(origin).host === host)
      if (!sameOrigin || c.req.header('x-requested-with') !== 'harugyeol') {
        throw new AppError(403, '허용되지 않은 요청입니다.')
      }
    }
    await next()
  })

  const login = (c: Ctx, userId: number) => {
    setCookie(c, SESSION_COOKIE, createSession(db, userId), {
      httpOnly: true, sameSite: 'Strict', secure: options.secureCookie, path: '/', maxAge: SESSION_DAYS * 86400,
    })
  }
  const hasUsers = () => Boolean(db.get('SELECT 1 FROM users LIMIT 1'))

  // ───────────── 로그인 전에도 쓰는 API ─────────────

  app.get('/api/state', (c) => {
    const user = sessionUser(db, getCookie(c, SESSION_COOKIE))
    return c.json({
      setupNeeded: !hasUsers(),
      demo: options.demo,
      company: db.setting('company', '하루결'),
      today: todayKst(),
      user: user && {
        ...user,
        isLead: isLead(db, user.id),
        canManage: user.role === 'admin' || isLead(db, user.id),
      },
    })
  })

  app.post('/api/setup', async (c) => {
    const input = await body(c, z.object({
      company: text(40, '회사 이름'), name: text(30, '이름'), email, password, hire_date: date,
    }))
    if (hasUsers()) throw new AppError(409, '이미 설정이 끝났습니다.')
    const hash = await hashPassword(input.password)
    const id = db.tx(() => {
      if (hasUsers()) throw new AppError(409, '이미 설정이 끝났습니다.')
      db.setSetting('company', input.company)
      const userId = db.run(
        `INSERT INTO users (email, name, pw_hash, role, title, hire_date, created_at) VALUES (?, ?, ?, 'admin', '관리자', ?, ?)`,
        input.email, input.name, hash, input.hire_date, Date.now(),
      )
      const deptId = db.run('INSERT INTO departments (name, lead_id) VALUES (?, ?)', input.company, userId)
      db.run('UPDATE users SET dept_id = ? WHERE id = ?', deptId, userId)
      audit(db, userId, 'company.setup', `user:${userId}`)
      return userId
    })
    login(c, id)
    return c.json({ ok: true })
  })

  app.post('/api/login', async (c) => {
    const input = await body(c, z.object({ email, password: z.string().max(200) }))
    limiter.check(input.email)
    // 비밀번호를 확인하는 동안 요청을 몰아 보내 제한을 피하지 못하도록 실패를 먼저 기록한다.
    limiter.fail(input.email)
    const row = db.get('SELECT id, pw_hash, active FROM users WHERE email = ?', input.email)
    // 없는 계정도 같은 시간이 걸리게 해서 가입 여부를 알 수 없게 한다.
    const matched = await verifyPassword(input.password, row?.pw_hash ?? (await dummyHash))
    if (!row || !matched || !row.active) throw new AppError(401, '이메일이나 비밀번호가 맞지 않습니다.')
    limiter.reset(input.email)
    login(c, row.id)
    return c.json({ ok: true })
  })

  app.post('/api/logout', (c) => {
    endSession(db, getCookie(c, SESSION_COOKIE))
    deleteCookie(c, SESSION_COOKIE, { path: '/' })
    return c.json({ ok: true })
  })

  // ───────────── 여기부터 로그인 필요 ─────────────

  app.use('/api/*', async (c, next) => {
    const user = sessionUser(db, getCookie(c, SESSION_COOKIE))
    if (!user) throw new AppError(401, '로그인이 필요합니다.')
    if (user.must_change_pw && c.req.path !== '/api/password') {
      throw new AppError(403, '먼저 비밀번호를 바꿔 주세요.')
    }
    c.set('user', user)
    await next()
  })

  app.post('/api/password', async (c) => {
    const user = c.get('user')
    const input = await body(c, z.object({ current: z.string().max(200), next: password }))
    const limitKey = `password:${user.id}`
    limiter.check(limitKey)
    limiter.fail(limitKey)
    const stored = db.get('SELECT pw_hash FROM users WHERE id = ?', user.id)!.pw_hash
    if (!(await verifyPassword(input.current, stored))) throw new AppError(400, '지금 비밀번호가 맞지 않습니다.')
    if (input.current === input.next) throw new AppError(400, '지금과 다른 비밀번호를 입력해 주세요.')
    const hash = await hashPassword(input.next)
    limiter.reset(limitKey)
    db.tx(() => {
      db.run('UPDATE users SET pw_hash = ?, must_change_pw = 0 WHERE id = ?', hash, user.id)
      db.run('DELETE FROM sessions WHERE user_id = ?', user.id)
      audit(db, user.id, 'password.change', `user:${user.id}`)
    })
    login(c, user.id)
    return c.json({ ok: true })
  })

  app.patch('/api/me', async (c) => {
    const input = await body(c, z.object({ phone: optionalText(30) }))
    db.run('UPDATE users SET phone = ? WHERE id = ?', input.phone, c.get('user').id)
    return c.json({ ok: true })
  })

  // ───────────── 홈 ─────────────

  app.get('/api/home', (c) => {
    const user = c.get('user')
    const now = Date.now()
    const today = todayKst(now)
    const away = db.all(
      `SELECT l.type, l.end_date, u.id, u.name, d.name AS dept FROM leaves l
       JOIN users u ON u.id = l.user_id LEFT JOIN departments d ON d.id = u.dept_id
       WHERE l.status = 'approved' AND u.active = 1 AND l.start_date <= ? AND l.end_date >= ? ORDER BY u.name`,
      today, today,
    )
    return c.json({
      today,
      week: weekSummary(db, user, today, now),
      live: liveEntry(user.id, now),
      missing: workEntries(db, [user.id], addDays(today, -30), today, now).filter((e) => e.state === 'missing').map((e) => e.date),
      balance: leaveBalance(db, user, today, today),
      approvals: listRequests(user, 'todo'),
      tasks: db.all(
        `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
         WHERE t.assignee_id = ? AND t.status <> 'done' AND p.archived = 0
         ORDER BY t.due_date IS NULL, t.due_date, t.id LIMIT 6`,
        user.id,
      ),
      away: away.map((row) => ({ id: row.id, name: row.name, dept: row.dept, label: maskedLeave(row.type), until: row.end_date })),
      notices: db.all(
        `SELECT n.id, n.title, n.pinned, n.created_at, u.name AS author FROM notices n JOIN users u ON u.id = n.author_id
         ORDER BY n.pinned DESC, n.created_at DESC LIMIT 4`,
      ),
      holidays: db.all('SELECT date, name FROM holidays WHERE date >= ? ORDER BY date LIMIT 3', today),
    })
  })

  // ───────────── 근무 ─────────────

  function liveEntry(userId: number, now: number) {
    const today = todayKst(now)
    const entries = workEntries(db, [userId], addDays(today, -1), today, now)
    return entries.findLast((entry) => entry.state === 'working' || entry.state === 'break') ?? null
  }

  app.get('/api/work', (c) => {
    const viewer = c.get('user')
    const now = Date.now()
    const target = c.req.query('user') ? findUser(db, Number(c.req.query('user')) || 0) : viewer
    if (!canSeeDetails(db, viewer, target)) throw new AppError(403, '이 구성원의 근무 기록을 볼 권한이 없습니다.')
    return c.json({
      user: { id: target.id, name: target.name },
      week: weekSummary(db, target, queryDate(c, todayKst(now)), now),
      live: liveEntry(target.id, now),
    })
  })

  app.post('/api/work/clock', async (c) => {
    const user = c.get('user')
    const input = await body(c, z.object({
      action: z.enum(['in', 'out', 'break-start', 'break-end']), place: place.default('office'),
    }))
    const now = Date.now()
    db.tx(() => {
      const live = liveEntry(user.id, now)
      if (input.action === 'in') {
        if (live) throw new AppError(409, '이미 출근한 상태입니다.')
        db.run('INSERT INTO work_records (user_id, date, start_at, place) VALUES (?, ?, ?, ?)', user.id, todayKst(now), now, input.place)
        return
      }
      if (!live) throw new AppError(409, '출근 기록이 없습니다. 먼저 출근해 주세요.')
      if (input.action === 'break-start') {
        if (live.state === 'break') throw new AppError(409, '이미 휴게 중입니다.')
        db.run('INSERT INTO work_breaks (record_id, start_at) VALUES (?, ?)', live.id, now)
      } else if (input.action === 'break-end') {
        if (live.state !== 'break') throw new AppError(409, '휴게 중이 아닙니다.')
        db.run('UPDATE work_breaks SET end_at = ? WHERE record_id = ? AND end_at IS NULL', now, live.id)
      } else {
        db.run('UPDATE work_breaks SET end_at = ? WHERE record_id = ? AND end_at IS NULL', now, live.id)
        db.run('UPDATE work_records SET end_at = ? WHERE id = ?', now, live.id)
      }
    })
    return c.json({ ok: true })
  })

  const managedUsers = (viewer: User) => {
    if (viewer.role !== 'admin' && !isLead(db, viewer.id)) throw new AppError(403, '조직장과 관리자만 볼 수 있습니다.')
    return db.all<User>(`SELECT ${USER_COLUMNS} FROM users WHERE active = 1 ORDER BY dept_id, name`)
      .filter((user) => canManage(db, viewer, user))
  }

  app.get('/api/work/team', (c) => {
    const now = Date.now()
    const day = queryDate(c, todayKst(now))
    const users = managedUsers(c.get('user'))
    const ids = users.map((user) => user.id)
    const monday = mondayOf(day)
    const week = workEntries(db, ids, monday, addDays(monday, 6), now)
    const leaves = db.all(
      `SELECT user_id, type FROM leaves WHERE status = 'approved' AND start_date <= ? AND end_date >= ?`, day, day,
    )
    return c.json({
      date: day,
      holiday: holidayMap(db, day, day).get(day) ?? null,
      limit_min: WEEK_LIMIT_MIN,
      members: users.map((user) => ({
        id: user.id, name: user.name, title: user.title, dept_id: user.dept_id,
        entries: week.filter((entry) => entry.user_id === user.id && entry.date === day),
        week_min: week.filter((entry) => entry.user_id === user.id).reduce((sum, entry) => sum + entry.worked_min, 0),
        leaves: leaves.filter((leave) => leave.user_id === user.id).map((leave) => leave.type),
      })),
    })
  })

  // ───────────── 휴가 ─────────────

  app.get('/api/leave', (c) => {
    const user = c.get('user')
    const today = todayKst()
    return c.json({
      balance: leaveBalance(db, user, today, today),
      items: db.all(
        `SELECT request_id, type, start_date, end_date, days, status FROM leaves WHERE user_id = ? ORDER BY start_date DESC LIMIT 100`,
        user.id,
      ),
      adjustments: db.all('SELECT date, days, reason FROM leave_adjustments WHERE user_id = ? ORDER BY date DESC', user.id),
    })
  })

  app.get('/api/leave/calendar', (c) => {
    const viewer = c.get('user')
    const month = c.req.query('month') ?? todayKst().slice(0, 7)
    if (!isDate(`${month}-01`)) throw new AppError(400, '달이 올바르지 않습니다.')
    // 달력은 앞뒤 달의 날짜도 보여 주므로 6주 범위를 함께 보낸다.
    const first = `${month}-01`
    const from = mondayOf(first)
    const to = addDays(from, 41)
    const rows = db.all(
      `SELECT l.type, l.start_date, l.end_date, u.id AS user_id, u.name FROM leaves l JOIN users u ON u.id = l.user_id
       WHERE l.status = 'approved' AND u.active = 1 AND l.start_date <= ? AND l.end_date >= ? ORDER BY l.start_date, u.name`,
      to, from,
    )
    const visible = new Map<number, boolean>()
    const canSee = (id: number) => {
      if (!visible.has(id)) visible.set(id, canSeeDetails(db, viewer, findUser(db, id)))
      return visible.get(id)
    }
    return c.json({
      month, from, to,
      holidays: Object.fromEntries(holidayMap(db, from, to)),
      leaves: rows.map((row) => ({
        user_id: row.user_id, name: row.name, start: row.start_date, end: row.end_date,
        label: canSee(row.user_id) ? LEAVE_TYPES[row.type as LeaveType].label : maskedLeave(row.type),
      })),
    })
  })

  // ───────────── 전자결재 ─────────────

  function listRequests(user: User, box: string) {
    const base = `SELECT r.id, r.kind, r.title, r.status, r.created_at, r.decided_at, u.id AS requester_id, u.name AS requester,
      (SELECT a.name FROM request_steps s JOIN users a ON a.id = s.approver_id
       WHERE s.request_id = r.id AND s.status = 'waiting' ORDER BY s.step_no LIMIT 1) AS waiting_for
      FROM requests r JOIN users u ON u.id = r.requester_id`
    const order = 'ORDER BY r.created_at DESC, r.id DESC LIMIT 200'
    if (box === 'todo') {
      return db.all(
        `${base} WHERE r.status = 'pending' AND ? = (SELECT s.approver_id FROM request_steps s
         WHERE s.request_id = r.id AND s.status = 'waiting' ORDER BY s.step_no LIMIT 1) ORDER BY r.created_at, r.id`,
        user.id,
      )
    }
    if (box === 'mine') return db.all(`${base} WHERE r.requester_id = ? ${order}`, user.id)
    if (box === 'done') {
      return db.all(
        `${base} WHERE EXISTS (SELECT 1 FROM request_steps s WHERE s.request_id = r.id AND s.approver_id = ? AND s.status <> 'waiting') ${order}`,
        user.id,
      )
    }
    if (box === 'cc') {
      return db.all(`${base} WHERE EXISTS (SELECT 1 FROM request_cc x WHERE x.request_id = r.id AND x.user_id = ?) ${order}`, user.id)
    }
    throw new AppError(400, '알 수 없는 문서함입니다.')
  }

  function findRequest(id: number): Row {
    const request = db.get('SELECT * FROM requests WHERE id = ?', id)
    if (!request) throw new AppError(404, '문서를 찾을 수 없습니다.')
    return request
  }

  app.get('/api/requests', (c) => c.json(listRequests(c.get('user'), c.req.query('box') ?? 'todo')))

  app.get('/api/requests/line', (c) => {
    const line = approvalLine(db, c.get('user'), c.req.query('kind') ?? 'leave')
    return c.json(line.map((user) => ({ id: user.id, name: user.name, title: user.title })))
  })

  app.get('/api/requests/:id', (c) => {
    const user = c.get('user')
    const request = findRequest(paramId(c))
    const steps = db.all(
      `SELECT s.step_no, s.status, s.comment, s.acted_at, u.id AS approver_id, u.name, u.title FROM request_steps s
       JOIN users u ON u.id = s.approver_id WHERE s.request_id = ? ORDER BY s.step_no`,
      request.id,
    )
    const cc = db.all('SELECT u.id, u.name FROM request_cc x JOIN users u ON u.id = x.user_id WHERE x.request_id = ?', request.id)
    const allowed = user.role === 'admin' || request.requester_id === user.id ||
      steps.some((step) => step.approver_id === user.id) || cc.some((person) => person.id === user.id)
    // 권한이 없으면 문서가 있다는 사실도 알리지 않는다.
    if (!allowed) throw new AppError(404, '문서를 찾을 수 없습니다.')
    const requester = findUser(db, request.requester_id)
    return c.json({
      ...request,
      payload: JSON.parse(request.payload),
      requester: { id: requester.id, name: requester.name, title: requester.title },
      steps, cc,
      canDecide: request.status === 'pending' && currentStep(db, request.id)?.approver_id === user.id,
      canCancel: canCancel(user, request),
    })
  })

  function canCancel(user: User, request: Row): boolean {
    if (request.requester_id !== user.id) return false
    if (request.status === 'pending') return true
    // 승인된 문서 중에서는 아직 시작하지 않은 휴가만 취소할 수 있다.
    return request.kind === 'leave' && request.status === 'approved' && JSON.parse(request.payload).start > todayKst()
  }

  app.post('/api/requests', async (c) => {
    const user = c.get('user')
    const input = await body(c, requestInput)
    const now = Date.now()
    const id = db.tx(() => {
      const { kind, ...payload } = input
      let title: string
      let days = 0
      if (input.kind === 'leave') {
        days = checkLeave(db, user, input, todayKst(now))
        const range = input.start === input.end ? input.start : `${input.start} ~ ${input.end}`
        title = `${LEAVE_TYPES[input.type].label} ${range} (${days}일)`
        Object.assign(payload, { days })
      } else if (input.kind === 'worktime') {
        checkWorktime(db, user, input, now)
        const duplicate = db.get(
          `SELECT 1 FROM requests WHERE requester_id = ? AND kind = 'worktime' AND status = 'pending' AND json_extract(payload, '$.date') = ?`,
          user.id, input.date,
        )
        if (duplicate) throw new AppError(409, '같은 날짜의 정정 신청이 이미 결재 중입니다.')
        title = `근무시간 정정 ${input.date} ${input.start}~${input.end}`
      } else {
        title = input.title
      }

      const requestId = db.run(
        'INSERT INTO requests (kind, title, payload, requester_id, created_at) VALUES (?, ?, ?, ?, ?)',
        kind, title, JSON.stringify(payload), user.id, now,
      )
      if (input.kind === 'leave') {
        db.run(
          `INSERT INTO leaves (request_id, user_id, type, start_date, end_date, days, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
          requestId, user.id, input.type, input.start, input.end, days,
        )
      }
      const line = approvalLine(db, user, kind)
      line.forEach((approver, index) => {
        db.run('INSERT INTO request_steps (request_id, step_no, approver_id) VALUES (?, ?, ?)', requestId, index + 1, approver.id)
      })
      if (input.kind === 'expense' || input.kind === 'proposal') {
        for (const ccId of new Set(input.cc)) {
          const person = findUser(db, ccId)
          if (!person.active || person.id === user.id) continue
          db.run('INSERT INTO request_cc VALUES (?, ?)', requestId, person.id)
          notify(db, person.id, `${user.name}님의 문서에 참조로 지정됐습니다.`, `/approvals/${requestId}`)
        }
      }
      if (line.length > 0) {
        notify(db, line[0].id, `${user.name}님이 결재를 요청했습니다.`, `/approvals/${requestId}`)
      } else {
        applyApproved(db, findRequest(requestId), user.id, now)
        audit(db, user.id, 'request.self_approved', `request:${requestId}`)
      }
      return requestId
    })
    return c.json({ id })
  })

  app.post('/api/requests/:id/decide', async (c) => {
    const user = c.get('user')
    const id = paramId(c)
    const input = await body(c, z.object({ approve: z.boolean(), comment: optionalText(500) }))
    if (!input.approve && !input.comment) throw new AppError(400, '반려할 때는 이유를 적어 주세요.')
    const now = Date.now()
    db.tx(() => {
      const request = db.get('SELECT * FROM requests WHERE id = ?', id)
      const step = currentStep(db, id)
      if (!request || !step || request.status !== 'pending' || step.approver_id !== user.id) {
        throw new AppError(403, '지금 결재할 수 있는 문서가 아닙니다.')
      }
      const link = `/approvals/${id}`
      db.run(
        'UPDATE request_steps SET status = ?, comment = ?, acted_at = ? WHERE id = ?',
        input.approve ? 'approved' : 'rejected', input.comment, now, step.id,
      )
      if (!input.approve) {
        db.run(`UPDATE requests SET status = 'rejected', decided_at = ? WHERE id = ?`, now, id)
        db.run(`UPDATE leaves SET status = 'rejected' WHERE request_id = ?`, id)
        notify(db, request.requester_id, `신청한 문서를 ${user.name}님이 반려했습니다.`, link)
      } else {
        const next = currentStep(db, id)
        if (next) {
          notify(db, next.approver_id, `${findUser(db, request.requester_id).name}님이 결재를 요청했습니다.`, link)
        } else {
          applyApproved(db, request, user.id, now)
          notify(db, request.requester_id, '신청한 문서가 최종 승인됐습니다.', link)
        }
      }
      audit(db, user.id, input.approve ? 'request.approve' : 'request.reject', `request:${id}`)
    })
    return c.json({ ok: true })
  })

  app.post('/api/requests/:id/cancel', (c) => {
    const user = c.get('user')
    const id = paramId(c)
    db.tx(() => {
      const request = findRequest(id)
      if (!canCancel(user, request)) throw new AppError(403, '취소할 수 없는 문서입니다.')
      db.run(`UPDATE requests SET status = 'canceled', decided_at = ? WHERE id = ?`, Date.now(), id)
      db.run(`UPDATE leaves SET status = 'canceled' WHERE request_id = ?`, id)
      const approvers = request.status === 'approved'
        ? db.all('SELECT approver_id FROM request_steps WHERE request_id = ?', id).map((row) => row.approver_id)
        : [currentStep(db, id)?.approver_id].filter(Boolean)
      for (const approverId of approvers) notify(db, approverId, `${user.name}님이 신청을 취소했습니다.`, `/approvals/${id}`)
      audit(db, user.id, 'request.cancel', `request:${id}`, { from: request.status })
    })
    return c.json({ ok: true })
  })

  // ───────────── 구성원과 부서 ─────────────

  app.get('/api/people', (c) => {
    const viewer = c.get('user')
    const now = Date.now()
    const today = todayKst(now)
    const all = viewer.role === 'admin' && c.req.query('all') === '1'
    const users = db.all<User>(`SELECT ${USER_COLUMNS} FROM users ${all ? '' : 'WHERE active = 1'} ORDER BY name`)
    const entries = workEntries(db, users.map((user) => user.id), addDays(today, -1), today, now)
    const leaves = db.all(
      `SELECT user_id, type FROM leaves WHERE status = 'approved' AND start_date <= ? AND end_date >= ?`, today, today,
    )
    return c.json({
      departments: db.all('SELECT id, name, parent_id, lead_id FROM departments ORDER BY id'),
      people: users.map((user) => {
        const live = entries.find((entry) => entry.user_id === user.id && (entry.state === 'working' || entry.state === 'break'))
        const leave = leaves.find((item) => item.user_id === user.id)
        const presence = live ? (live.state === 'break' ? '휴게 중' : { office: '근무 중', remote: '재택 중', field: '외근 중' }[live.place])
          : leave ? maskedLeave(leave.type) : null
        return {
          id: user.id, name: user.name, email: user.email, title: user.title, phone: user.phone,
          dept_id: user.dept_id, role: user.role, active: user.active, presence,
        }
      }),
    })
  })

  app.get('/api/people/:id', (c) => {
    const viewer = c.get('user')
    const target = findUser(db, paramId(c))
    if (!target.active && viewer.role !== 'admin') throw new AppError(404, '구성원을 찾을 수 없습니다.')
    const detailed = canSeeDetails(db, viewer, target)
    const today = todayKst()
    const { hire_date, must_change_pw, ...basic } = target
    return c.json({
      ...basic,
      path: deptChain(db, target.dept_id).map((dept) => dept.name).reverse(),
      canSeeDetails: detailed,
      ...(detailed && {
        hire_date, must_change_pw,
        balance: leaveBalance(db, target, today, today),
        adjustments: db.all('SELECT date, days, reason FROM leave_adjustments WHERE user_id = ? ORDER BY date DESC', target.id),
      }),
    })
  })

  const requireDept = (id: number | null | undefined) => {
    if (id != null && !db.get('SELECT 1 FROM departments WHERE id = ?', id)) throw new AppError(400, '부서를 찾을 수 없습니다.')
  }
  const requireFreeEmail = (value: string, exceptId = 0) => {
    if (db.get('SELECT 1 FROM users WHERE email = ? AND id <> ?', value, exceptId)) {
      throw new AppError(409, '이미 등록된 이메일입니다.')
    }
  }

  app.post('/api/people', async (c) => {
    const admin = adminOnly(c)
    const input = await body(c, z.object(personFields))
    const temporary = temporaryPassword()
    const hash = await hashPassword(temporary)
    const id = db.tx(() => {
      requireDept(input.dept_id)
      requireFreeEmail(input.email)
      const userId = db.run(
        `INSERT INTO users (email, name, pw_hash, role, dept_id, title, phone, hire_date, must_change_pw, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        input.email, input.name, hash, input.role, input.dept_id, input.title, input.phone, input.hire_date, Date.now(),
      )
      audit(db, admin.id, 'person.create', `user:${userId}`, { name: input.name, role: input.role })
      return userId
    })
    return c.json({ id, temporaryPassword: temporary })
  })

  app.patch('/api/people/:id', async (c) => {
    const admin = adminOnly(c)
    const id = paramId(c)
    const input = await body(c, z.object({ ...personFields, active: z.boolean() }).partial())
    db.tx(() => {
      const target = findUser(db, id)
      const next = { ...target, ...input, active: input.active === undefined ? target.active : Number(input.active) }
      requireDept(input.dept_id)
      requireFreeEmail(next.email, id)
      if (id === admin.id && (!next.active || next.role !== 'admin')) {
        throw new AppError(400, '본인 계정은 비활성화하거나 관리자에서 해제할 수 없습니다. 다른 관리자에게 부탁해 주세요.')
      }
      db.run(
        `UPDATE users SET email = ?, name = ?, role = ?, dept_id = ?, title = ?, phone = ?, hire_date = ?, active = ? WHERE id = ?`,
        next.email, next.name, next.role, next.dept_id, next.title, next.phone, next.hire_date, next.active, id,
      )
      if (target.active && !next.active) deactivate(id, admin)
      audit(db, admin.id, 'person.update', `user:${id}`, { before: target, after: next })
    })
    return c.json({ ok: true })
  })

  /** 퇴사 처리: 로그인을 끊고, 진행 중인 신청은 취소하고, 맡은 결재는 관리자에게 넘긴다. */
  function deactivate(id: number, admin: User) {
    const now = Date.now()
    db.run('DELETE FROM sessions WHERE user_id = ?', id)
    db.run('UPDATE departments SET lead_id = NULL WHERE lead_id = ?', id)
    db.run(`UPDATE leaves SET status = 'canceled' WHERE user_id = ? AND (status = 'pending' OR (status = 'approved' AND start_date > ?))`, id, todayKst(now))
    db.run(
      `UPDATE requests SET status = 'canceled', decided_at = ? WHERE requester_id = ? AND (status = 'pending'
       OR id IN (SELECT request_id FROM leaves WHERE user_id = ? AND status = 'canceled'))`,
      now, id, id,
    )
    const steps = db.all(
      `SELECT s.id, s.request_id, r.requester_id FROM request_steps s JOIN requests r ON r.id = s.request_id
       WHERE s.approver_id = ? AND s.status = 'waiting' AND r.status = 'pending'`,
      id,
    )
    for (const step of steps) {
      // 관리자가 자기 문서를 직접 결재하지 않도록 다른 관리자를 먼저 찾는다.
      const other = step.requester_id !== admin.id ? admin : db.get<User>(
        `SELECT ${USER_COLUMNS} FROM users WHERE role = 'admin' AND active = 1 AND id <> ? ORDER BY id LIMIT 1`, admin.id,
      ) ?? admin
      db.run('UPDATE request_steps SET approver_id = ? WHERE id = ?', other.id, step.id)
      notify(db, other.id, '퇴사한 구성원이 맡던 결재가 넘어왔습니다.', `/approvals/${step.request_id}`)
    }
  }

  app.post('/api/people/:id/reset-password', async (c) => {
    const admin = adminOnly(c)
    const target = findUser(db, paramId(c))
    if (target.id === admin.id) throw new AppError(400, '본인 비밀번호는 설정 화면에서 바꿔 주세요.')
    const temporary = temporaryPassword()
    const hash = await hashPassword(temporary)
    db.tx(() => {
      db.run('UPDATE users SET pw_hash = ?, must_change_pw = 1 WHERE id = ?', hash, target.id)
      db.run('DELETE FROM sessions WHERE user_id = ?', target.id)
      audit(db, admin.id, 'password.reset', `user:${target.id}`)
    })
    return c.json({ temporaryPassword: temporary })
  })

  app.post('/api/people/:id/adjust-leave', async (c) => {
    const admin = adminOnly(c)
    const target = findUser(db, paramId(c))
    const input = await body(c, z.object({
      date, reason: text(200, '사유'),
      days: z.number().min(-30).max(30).refine((n) => n !== 0 && Number.isInteger(n * 2), '조정 일수는 0.5일 단위로 입력해 주세요.'),
    }))
    db.tx(() => {
      db.run(
        'INSERT INTO leave_adjustments (user_id, date, days, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        target.id, input.date, input.days, input.reason, admin.id, Date.now(),
      )
      audit(db, admin.id, 'leave.adjust', `user:${target.id}`, input)
      notify(db, target.id, `연차가 ${input.days > 0 ? '+' : ''}${input.days}일 조정됐습니다.`, '/leave')
    })
    return c.json({ ok: true })
  })

  const deptInput = z.object({ name: text(40, '부서 이름'), parent_id: rowId.nullable(), lead_id: rowId.nullable() })
  const checkDept = (input: z.output<typeof deptInput>, id = 0) => {
    requireDept(input.parent_id)
    if (id && deptChain(db, input.parent_id).some((dept) => dept.id === id)) {
      throw new AppError(400, '자기 자신이나 하위 부서를 상위 부서로 정할 수 없습니다.')
    }
    if (input.lead_id !== null && !findUser(db, input.lead_id).active) {
      throw new AppError(400, '퇴사한 구성원은 조직장이 될 수 없습니다.')
    }
  }

  app.post('/api/departments', async (c) => {
    const admin = adminOnly(c)
    const input = await body(c, deptInput)
    return c.json({ id: db.tx(() => {
      checkDept(input)
      const id = db.run('INSERT INTO departments (name, parent_id, lead_id) VALUES (?, ?, ?)', input.name, input.parent_id, input.lead_id)
      audit(db, admin.id, 'dept.create', `dept:${id}`, input)
      return id
    }) })
  })

  app.patch('/api/departments/:id', async (c) => {
    const admin = adminOnly(c)
    const id = paramId(c)
    const input = await body(c, deptInput)
    db.tx(() => {
      requireDept(id)
      checkDept(input, id)
      db.run('UPDATE departments SET name = ?, parent_id = ?, lead_id = ? WHERE id = ?', input.name, input.parent_id, input.lead_id, id)
      audit(db, admin.id, 'dept.update', `dept:${id}`, input)
    })
    return c.json({ ok: true })
  })

  app.delete('/api/departments/:id', (c) => {
    const admin = adminOnly(c)
    const id = paramId(c)
    db.tx(() => {
      requireDept(id)
      if (db.get('SELECT 1 FROM departments WHERE parent_id = ?', id)) throw new AppError(409, '하위 부서를 먼저 옮기거나 지워 주세요.')
      if (db.get('SELECT 1 FROM users WHERE dept_id = ? AND active = 1', id)) throw new AppError(409, '부서에 구성원이 있습니다. 먼저 다른 부서로 옮겨 주세요.')
      db.run('UPDATE users SET dept_id = NULL WHERE dept_id = ?', id)
      db.run('DELETE FROM departments WHERE id = ?', id)
      audit(db, admin.id, 'dept.delete', `dept:${id}`)
    })
    return c.json({ ok: true })
  })

  // ───────────── 업무 ─────────────

  app.get('/api/projects', (c) => c.json(db.all(
    `SELECT p.*, u.name AS owner,
       (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS total,
       (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done
     FROM projects p JOIN users u ON u.id = p.owner_id ORDER BY p.archived, p.id`,
  )))

  const projectInput = z.object({ name: text(60, '프로젝트 이름'), description: optionalText(300) })

  app.post('/api/projects', async (c) => {
    const input = await body(c, projectInput)
    const id = db.run(
      'INSERT INTO projects (name, description, owner_id, created_at) VALUES (?, ?, ?, ?)',
      input.name, input.description, c.get('user').id, Date.now(),
    )
    return c.json({ id })
  })

  app.patch('/api/projects/:id', async (c) => {
    const user = c.get('user')
    const id = paramId(c)
    const input = await body(c, projectInput.extend({ archived: z.boolean() }))
    const project = findProject(id)
    if (project.owner_id !== user.id && user.role !== 'admin') throw new AppError(403, '프로젝트를 만든 사람이나 관리자만 고칠 수 있습니다.')
    db.run('UPDATE projects SET name = ?, description = ?, archived = ? WHERE id = ?', input.name, input.description, Number(input.archived), id)
    return c.json({ ok: true })
  })

  function findProject(id: number): Row {
    const project = db.get('SELECT * FROM projects WHERE id = ?', id)
    if (!project) throw new AppError(404, '프로젝트를 찾을 수 없습니다.')
    return project
  }
  function findTask(id: number): Row {
    const task = db.get('SELECT * FROM tasks WHERE id = ?', id)
    if (!task) throw new AppError(404, '업무를 찾을 수 없습니다.')
    return task
  }
  const requireAssignee = (id: number | null | undefined) => {
    if (id != null && !findUser(db, id).active) throw new AppError(400, '퇴사한 구성원에게는 업무를 맡길 수 없습니다.')
  }
  const notifyAssignee = (user: User, assigneeId: number | null | undefined, title: string, projectId: number, taskId: number) => {
    if (assigneeId && assigneeId !== user.id) {
      notify(db, assigneeId, `${user.name}님이 업무를 맡겼습니다: ${title}`, `/tasks?project=${projectId}&task=${taskId}`)
    }
  }

  app.get('/api/tasks', (c) => {
    const select = `SELECT t.*, u.name AS assignee, p.name AS project_name,
      (SELECT COUNT(*) FROM task_comments m WHERE m.task_id = t.id) AS comments
      FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id`
    const order = `ORDER BY t.due_date IS NULL, t.due_date, t.id`
    if (c.req.query('project') === 'mine') {
      return c.json(db.all(`${select} WHERE t.assignee_id = ? AND p.archived = 0 ${order}`, c.get('user').id))
    }
    return c.json(db.all(`${select} WHERE t.project_id = ? ${order}`, Number(c.req.query('project')) || 0))
  })

  app.get('/api/tasks/:id', (c) => {
    const task = findTask(paramId(c))
    const user = c.get('user')
    return c.json({
      ...task,
      creator: findUser(db, task.creator_id).name,
      canDelete: canDeleteTask(user, task),
      comments: db.all(
        `SELECT m.id, m.body, m.created_at, u.id AS user_id, u.name FROM task_comments m JOIN users u ON u.id = m.user_id
         WHERE m.task_id = ? ORDER BY m.id`, task.id,
      ),
    })
  })

  app.post('/api/tasks', async (c) => {
    const user = c.get('user')
    const input = await body(c, z.object({
      ...taskFields, project_id: rowId,
      body: taskFields.body.default(''), status: taskFields.status.default('todo'), priority: taskFields.priority.default('normal'),
      assignee_id: taskFields.assignee_id.default(null), due_date: taskFields.due_date.default(null),
    }))
    const id = db.tx(() => {
      if (findProject(input.project_id).archived) throw new AppError(409, '보관한 프로젝트에는 업무를 추가할 수 없습니다.')
      requireAssignee(input.assignee_id)
      const now = Date.now()
      const taskId = db.run(
        `INSERT INTO tasks (project_id, title, body, status, priority, assignee_id, creator_id, due_date, created_at, updated_at, done_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.project_id, input.title, input.body, input.status, input.priority, input.assignee_id, user.id,
        input.due_date, now, now, input.status === 'done' ? now : null,
      )
      notifyAssignee(user, input.assignee_id, input.title, input.project_id, taskId)
      return taskId
    })
    return c.json({ id })
  })

  app.patch('/api/tasks/:id', async (c) => {
    const user = c.get('user')
    const id = paramId(c)
    const input = await body(c, z.object(taskFields).partial())
    db.tx(() => {
      const task = findTask(id)
      if (input.assignee_id !== task.assignee_id) requireAssignee(input.assignee_id)
      const next = { ...task, ...input } as Row
      const now = Date.now()
      db.run(
        `UPDATE tasks SET title = ?, body = ?, status = ?, priority = ?, assignee_id = ?, due_date = ?, updated_at = ?, done_at = ? WHERE id = ?`,
        next.title, next.body, next.status, next.priority, next.assignee_id, next.due_date, now,
        next.status === 'done' ? (task.done_at ?? now) : null, id,
      )
      if (next.assignee_id !== task.assignee_id) notifyAssignee(user, next.assignee_id, next.title, task.project_id, id)
    })
    return c.json({ ok: true })
  })

  function canDeleteTask(user: User, task: Row): boolean {
    return user.role === 'admin' || task.creator_id === user.id || findProject(task.project_id).owner_id === user.id
  }

  app.delete('/api/tasks/:id', (c) => {
    const user = c.get('user')
    const task = findTask(paramId(c))
    if (!canDeleteTask(user, task)) throw new AppError(403, '업무를 만든 사람, 프로젝트를 만든 사람, 관리자만 지울 수 있습니다.')
    db.tx(() => {
      db.run('DELETE FROM tasks WHERE id = ?', task.id)
      audit(db, user.id, 'task.delete', `task:${task.id}`, { title: task.title })
    })
    return c.json({ ok: true })
  })

  app.post('/api/tasks/:id/comments', async (c) => {
    const user = c.get('user')
    const task = findTask(paramId(c))
    const input = await body(c, z.object({ body: text(2000, '댓글') }))
    db.tx(() => {
      db.run('INSERT INTO task_comments (task_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', task.id, user.id, input.body, Date.now())
      if (task.assignee_id && task.assignee_id !== user.id) {
        notify(db, task.assignee_id, `${user.name}님이 댓글을 남겼습니다: ${task.title}`, `/tasks?project=${task.project_id}&task=${task.id}`)
      }
    })
    return c.json({ ok: true })
  })

  // ───────────── 공지와 알림 ─────────────

  app.get('/api/notices', (c) => c.json(db.all(
    `SELECT n.*, u.name AS author FROM notices n JOIN users u ON u.id = n.author_id
     ORDER BY n.pinned DESC, n.created_at DESC LIMIT 100`,
  )))

  const noticeInput = z.object({ title: text(120, '제목'), body: text(10000, '내용'), pinned: z.boolean() })

  app.post('/api/notices', async (c) => {
    const admin = adminOnly(c)
    const input = await body(c, noticeInput)
    const id = db.tx(() => {
      const noticeId = db.run(
        'INSERT INTO notices (title, body, pinned, author_id, created_at) VALUES (?, ?, ?, ?, ?)',
        input.title, input.body, Number(input.pinned), admin.id, Date.now(),
      )
      for (const person of db.all('SELECT id FROM users WHERE active = 1 AND id <> ?', admin.id)) {
        notify(db, person.id, `새 공지: ${input.title}`, `/notices?id=${noticeId}`)
      }
      return noticeId
    })
    return c.json({ id })
  })

  app.patch('/api/notices/:id', async (c) => {
    adminOnly(c)
    const id = paramId(c)
    const input = await body(c, noticeInput)
    if (!db.get('SELECT 1 FROM notices WHERE id = ?', id)) throw new AppError(404, '공지를 찾을 수 없습니다.')
    db.run('UPDATE notices SET title = ?, body = ?, pinned = ? WHERE id = ?', input.title, input.body, Number(input.pinned), id)
    return c.json({ ok: true })
  })

  app.delete('/api/notices/:id', (c) => {
    const admin = adminOnly(c)
    const id = paramId(c)
    db.run('DELETE FROM notices WHERE id = ?', id)
    audit(db, admin.id, 'notice.delete', `notice:${id}`)
    return c.json({ ok: true })
  })

  app.get('/api/notifications', (c) => {
    const id = c.get('user').id
    return c.json({
      unread: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', id)!.n,
      items: db.all('SELECT id, text, link, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30', id),
    })
  })

  app.post('/api/notifications/read', (c) => {
    db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', c.get('user').id)
    return c.json({ ok: true })
  })

  // ───────────── 인사이트 ─────────────

  app.get('/api/insights', (c) => {
    const users = managedUsers(c.get('user'))
    const weeks = ({ '4': 4, '8': 8, '12': 12 } as Record<string, number>)[c.req.query('weeks') ?? '4'] ?? 4
    const now = Date.now()
    const today = todayKst(now)
    // 이번 주는 아직 끝나지 않아 평균을 낮추므로 빼고, 끝난 주만 센다.
    const thisMonday = mondayOf(today)
    const from = addDays(thisMonday, -7 * weeks)
    const entries = workEntries(db, users.map((user) => user.id), from, addDays(thisMonday, -1), now)

    const personWeeks = new Map<string, { user: User; monday: string; minutes: number }>()
    const byId = new Map(users.map((user) => [user.id, user]))
    for (const entry of entries) {
      if (entry.state === 'missing') continue
      const monday = mondayOf(entry.date)
      const key = `${entry.user_id}:${monday}`
      const item = personWeeks.get(key) ?? { user: byId.get(entry.user_id)!, monday, minutes: 0 }
      item.minutes += entry.worked_min
      personWeeks.set(key, item)
    }
    const all = [...personWeeks.values()]
    const average = (items: { minutes: number }[]) =>
      items.length === 0 ? null : Math.round(items.reduce((sum, item) => sum + item.minutes, 0) / items.length)

    const departments = db.all('SELECT id, name FROM departments ORDER BY id')
    return c.json({
      weeks, from, to: addDays(thisMonday, -1), headcount: users.length,
      average_min: average(all),
      over: all.filter((item) => item.minutes > WEEK_LIMIT_MIN)
        .sort((a, b) => b.minutes - a.minutes)
        .map((item) => ({ id: item.user.id, name: item.user.name, monday: item.monday, minutes: item.minutes })),
      missing: entries.filter((entry) => entry.state === 'missing')
        .map((entry) => ({ id: entry.user_id, name: byId.get(entry.user_id)!.name, date: entry.date })),
      trend: Array.from({ length: weeks }, (_, index) => {
        const monday = addDays(from, index * 7)
        return { monday, minutes: average(all.filter((item) => item.monday === monday)) }
      }),
      departments: departments.flatMap((dept) => {
        const members = users.filter((user) => user.dept_id === dept.id)
        if (members.length === 0) return []
        const balances = members.map((user) => leaveBalance(db, user, today, today))
        const granted = balances.reduce((sum, item) => sum + item.granted + item.adjusted, 0)
        const used = balances.reduce((sum, item) => sum + item.used, 0)
        return [{
          id: dept.id, name: dept.name, headcount: members.length,
          average_min: average(all.filter((item) => item.user.dept_id === dept.id)),
          leave_granted: granted, leave_used: used,
        }]
      }),
    })
  })

  // ───────────── 설정 (관리자) ─────────────

  app.get('/api/settings', (c) => {
    adminOnly(c)
    return c.json({
      company: db.setting('company'),
      holidays: db.all('SELECT date, name FROM holidays WHERE date >= ? ORDER BY date', `${todayKst().slice(0, 4)}-01-01`),
      audit: db.all(
        `SELECT a.id, a.action, a.target, a.created_at, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.id DESC LIMIT 50`,
      ),
    })
  })

  app.patch('/api/settings', async (c) => {
    const admin = adminOnly(c)
    const input = await body(c, z.object({ company: text(40, '회사 이름') }))
    db.setSetting('company', input.company)
    audit(db, admin.id, 'settings.update', 'company', input)
    return c.json({ ok: true })
  })

  app.post('/api/holidays', async (c) => {
    const admin = adminOnly(c)
    const input = await body(c, z.object({ date, name: text(30, '휴일 이름') }))
    db.run('INSERT INTO holidays VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET name = excluded.name', input.date, input.name)
    audit(db, admin.id, 'holiday.add', input.date, input)
    return c.json({ ok: true })
  })

  app.delete('/api/holidays/:date', (c) => {
    const admin = adminOnly(c)
    db.run('DELETE FROM holidays WHERE date = ?', c.req.param('date'))
    audit(db, admin.id, 'holiday.delete', c.req.param('date'))
    return c.json({ ok: true })
  })

  app.all('/api/*', (c) => c.json({ error: '찾을 수 없습니다.' }, 404))

  return app
}
