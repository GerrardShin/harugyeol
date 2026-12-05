import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createApp } from '../server/app.ts'
import { hashPassword } from '../server/auth.ts'
import { Db } from '../server/db.ts'
import { businessDays, todayKst } from '../server/domain.ts'
import { addDays, atKst } from '../server/time.ts'

const PASSWORD = 'correct-horse-1'
const hash = await hashPassword(PASSWORD)
const today = todayKst()

let db: Db
let app: ReturnType<typeof createApp>
let ids: Record<'ceo' | 'head' | 'lead' | 'member' | 'peer' | 'outsider', number>

/** 앞으로의 근무일. 주말이나 공휴일에 테스트를 돌려도 같은 결과가 나온다. */
const workdays = businessDays(new Db(':memory:'), addDays(today, 3), addDays(today, 40))

beforeEach(() => {
  db = new Db(':memory:')
  app = createApp(db, { demo: false, localOnly: true, secureCookie: false })
  const dept = (name: string, parent: number | null) => db.run('INSERT INTO departments (name, parent_id) VALUES (?, ?)', name, parent)
  const root = dept('회사', null)
  const product = dept('본부', root)
  const dev = dept('개발팀', product)
  const sales = dept('영업팀', root)
  const user = (key: string, deptId: number, role = 'member') => db.run(
    `INSERT INTO users (email, name, pw_hash, role, dept_id, hire_date, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)`,
    `${key}@example.com`, key, hash, role, deptId, addDays(today, -800),
  )
  ids = {
    ceo: user('ceo', root, 'admin'), head: user('head', product), lead: user('lead', dev),
    member: user('member', dev), peer: user('peer', dev), outsider: user('outsider', sales),
  }
  db.run('UPDATE departments SET lead_id = ? WHERE id = ?', ids.ceo, root)
  db.run('UPDATE departments SET lead_id = ? WHERE id = ?', ids.head, product)
  db.run('UPDATE departments SET lead_id = ? WHERE id = ?', ids.lead, dev)
  db.run('UPDATE departments SET lead_id = ? WHERE id = ?', ids.outsider, sales)
})

async function call(cookie: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await app.request(`http://localhost${path}`, {
    method,
    headers: { cookie, 'x-requested-with': 'harugyeol', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, data: await response.json() as any, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' }
}

async function login(key: string, password = PASSWORD) {
  const result = await call('', 'POST', '/api/login', { email: `${key}@example.com`, password })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.cookie
}

const annual = (start: string, end = start) => ({ kind: 'leave', type: 'annual', start, end, reason: '개인 사정' })

test('로그인하지 않으면 데이터를 볼 수 없다', async () => {
  for (const path of ['/api/home', '/api/people', '/api/requests', '/api/settings', '/api/tasks']) {
    assert.equal((await call('', 'GET', path)).status, 401, path)
  }
})

test('다른 사이트에서 보낸 요청과 모르는 주소를 막는다', async () => {
  const cookie = await login('member')
  const clock = { action: 'in' }
  assert.equal((await call(cookie, 'POST', '/api/work/clock', clock, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await call(cookie, 'POST', '/api/work/clock', clock, { 'x-requested-with': '' })).status, 403)
  assert.equal((await call(cookie, 'GET', '/api/home', undefined, { host: 'evil.example' })).status, 403)
  assert.equal((await call(cookie, 'POST', '/api/work/clock', clock, { origin: 'http://localhost' })).status, 200)
})

test('비밀번호를 여러 번 동시에 틀려도 제한에 걸린다', async () => {
  const attempts = await Promise.all(Array.from({ length: 14 }, () =>
    call('', 'POST', '/api/login', { email: 'member@example.com', password: 'wrong' })))
  assert.equal(attempts.filter((item) => item.status === 401).length, 8)
  assert.equal(attempts.filter((item) => item.status === 429).length, 6)
})

test('첫 설정은 한 번만 할 수 있다', async () => {
  const input = { company: '새 회사', name: '관리자', email: 'new@example.com', password: PASSWORD, hire_date: today }
  assert.equal((await call('', 'POST', '/api/setup', input)).status, 409)
  app = createApp(new Db(':memory:'), { demo: false, localOnly: true, secureCookie: false })
  const created = await call('', 'POST', '/api/setup', input)
  assert.equal(created.status, 200)
  assert.equal((await call(created.cookie, 'GET', '/api/home')).status, 200)
  assert.equal((await call('', 'POST', '/api/setup', { ...input, email: 'other@example.com' })).status, 409)
})

test('휴가는 조직장이 승인해야 확정되고, 본인이나 동료는 승인할 수 없다', async () => {
  const member = await login('member')
  const created = await call(member, 'POST', '/api/requests', annual(workdays[0]))
  assert.equal(created.status, 200)
  const path = `/api/requests/${created.data.id}`
  for (const key of ['member', 'peer', 'head', 'ceo']) {
    assert.equal((await call(await login(key), 'POST', `${path}/decide`, { approve: true })).status, 403, key)
  }
  const lead = await login('lead')
  assert.equal((await call(lead, 'GET', '/api/requests?box=todo')).data.length, 1)
  assert.equal((await call(lead, 'POST', `${path}/decide`, { approve: true })).status, 200)
  assert.equal((await call(lead, 'POST', `${path}/decide`, { approve: true })).status, 403)
  assert.equal((await call(member, 'GET', `${path}`)).data.status, 'approved')
  // 시작 전이면 취소할 수 있다.
  assert.equal((await call(member, 'POST', `${path}/cancel`)).status, 200)
  assert.equal(db.get('SELECT status FROM leaves')!.status, 'canceled')
})

test('문서는 관련된 사람만 볼 수 있고, 휴가 종류는 동료에게 보이지 않는다', async () => {
  const member = await login('member')
  const { data } = await call(member, 'POST', '/api/requests', { ...annual(workdays[0]), type: 'sick' })
  assert.equal((await call(await login('peer'), 'GET', `/api/requests/${data.id}`)).status, 404)
  const lead = await login('lead')
  assert.equal((await call(lead, 'POST', `/api/requests/${data.id}/decide`, { approve: true })).status, 200)
  const label = async (cookie: string) =>
    (await call(cookie, 'GET', `/api/leave/calendar?month=${workdays[0].slice(0, 7)}`)).data.leaves[0].label
  assert.equal(await label(await login('peer')), '휴가')
  assert.equal(await label(lead), '병가')
  assert.equal(await label(member), '병가')
})

test('겹치는 휴가, 남은 연차를 넘는 휴가, 주말만 고른 휴가를 거부한다', async () => {
  const member = await login('member')
  const post = (input: unknown) => call(member, 'POST', '/api/requests', input)
  assert.equal((await post({ ...annual(workdays[0]), type: 'am_half' })).status, 200)
  assert.equal((await post({ ...annual(workdays[0]), type: 'pm_half' })).status, 200)
  assert.equal((await post({ ...annual(workdays[0]), type: 'pm_half' })).status, 409)
  assert.equal((await post(annual(workdays[0]))).status, 409)
  assert.equal((await post({ ...annual(workdays[1], workdays[2]), type: 'am_half' })).status, 400)
  assert.equal((await post(annual(workdays[1], workdays[18]))).status, 409)
  let saturday = workdays[0]
  while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6) saturday = addDays(saturday, 1)
  assert.equal((await post(annual(saturday, addDays(saturday, 1)))).status, 400)
  assert.equal((await post(annual('2027-02-30'))).status, 400)
})

test('지출은 두 단계로 결재하고, 앞 단계를 건너뛸 수 없다', async () => {
  const member = await login('member')
  const expense = { kind: 'expense', title: '교통비', amount: 12000, spentOn: today, category: '교통', body: '', cc: [ids.peer] }
  const { data } = await call(member, 'POST', '/api/requests', expense)
  const decide = `/api/requests/${data.id}/decide`
  const head = await login('head')
  assert.equal((await call(head, 'POST', decide, { approve: true })).status, 403)
  assert.equal((await call(await login('peer'), 'GET', `/api/requests/${data.id}`)).status, 200)
  assert.equal((await call(await login('lead'), 'POST', decide, { approve: true })).status, 200)
  assert.equal((await call(head, 'POST', decide, { approve: false })).status, 400)
  assert.equal((await call(head, 'POST', decide, { approve: false, comment: '영수증이 없습니다.' })).status, 200)
  assert.equal((await call(member, 'GET', `/api/requests/${data.id}`)).data.status, 'rejected')
})

test('전결은 관리자인 최상위 조직장만 된다', async () => {
  const submit = async (key: string) => {
    const cookie = await login(key)
    const { data } = await call(cookie, 'POST', '/api/requests', annual(workdays[0]))
    return (await call(cookie, 'GET', `/api/requests/${data.id}`)).data
  }
  assert.equal((await submit('ceo')).status, 'approved')
  // 영업팀을 최상위 부서로 바꿔도 팀장의 휴가는 관리자가 결재한다.
  db.run("UPDATE departments SET parent_id = NULL WHERE name = '영업팀'")
  const outsider = await submit('outsider')
  assert.equal(outsider.status, 'pending')
  assert.equal(outsider.steps[0].approver_id, ids.ceo)
  // 조직장 본인의 신청은 상위 조직장에게 간다.
  assert.equal((await submit('lead')).steps[0].approver_id, ids.head)
})

test('출퇴근은 순서대로만 기록된다', async () => {
  const member = await login('member')
  const clock = async (action: string) => (await call(member, 'POST', '/api/work/clock', { action })).status
  assert.equal(await clock('out'), 409)
  assert.equal(await clock('in'), 200)
  assert.equal(await clock('in'), 409)
  assert.equal(await clock('break-end'), 409)
  assert.equal(await clock('break-start'), 200)
  assert.equal(await clock('break-start'), 409)
  assert.equal(await clock('out'), 200)
  assert.equal(db.get('SELECT COUNT(*) AS n FROM work_breaks WHERE end_at IS NULL')!.n, 0)
})

test('퇴근 누락은 결재를 거쳐 정정되고, 원래 기록이 이력에 남는다', async () => {
  const day = addDays(today, -3)
  db.run('INSERT INTO work_records (user_id, date, start_at) VALUES (?, ?, ?)', ids.member, day, atKst(day, '09:00'))
  const member = await login('member')
  const input = { kind: 'worktime', date: day, start: '09:00', end: '18:00', breakMin: 60, place: 'office', reason: '퇴근을 누르지 않음' }
  assert.equal((await call(member, 'POST', '/api/requests', { ...input, date: addDays(today, 1) })).status, 400)
  const { data } = await call(member, 'POST', '/api/requests', input)
  assert.equal((await call(member, 'POST', '/api/requests', input)).status, 409)
  const total = async () => (await call(member, 'GET', `/api/work?date=${day}`)).data.week.total_min
  assert.equal(await total(), 0)
  await call(await login('lead'), 'POST', `/api/requests/${data.id}/decide`, { approve: true })
  assert.equal(await total(), 480)
  assert.match(db.get("SELECT detail FROM audit_log WHERE action = 'worktime.correct'")!.detail, /"state":"missing"/)
})

test('근무 기록과 입사일은 본인, 담당 조직장, 관리자만 본다', async () => {
  const expected = { member: 200, lead: 200, head: 200, ceo: 200, peer: 403, outsider: 403 }
  for (const [key, status] of Object.entries(expected)) {
    const cookie = await login(key)
    assert.equal((await call(cookie, 'GET', `/api/work?user=${ids.member}`)).status, status, key)
    const person = (await call(cookie, 'GET', `/api/people/${ids.member}`)).data
    assert.equal('hire_date' in person, status === 200, key)
    assert.equal('balance' in person, status === 200, key)
    assert.equal('pw_hash' in person, false)
  }
  const scope = async (key: string) => (await call(await login(key), 'GET', '/api/work/team')).data.members?.map((m: any) => m.id).sort()
  assert.deepEqual(await scope('lead'), [ids.member, ids.peer])
  assert.deepEqual(await scope('head'), [ids.lead, ids.member, ids.peer])
  assert.equal(await scope('peer'), undefined)
  assert.equal((await call(await login('peer'), 'GET', '/api/insights')).status, 403)
})

test('일반 구성원은 관리자 기능을 쓸 수 없다', async () => {
  const lead = await login('lead')
  const person = { name: '새 사람', email: 'x@example.com', role: 'admin', dept_id: null, title: '', phone: '', hire_date: today }
  const calls: [string, string, unknown?][] = [
    ['POST', '/api/people', person],
    ['PATCH', `/api/people/${ids.lead}`, { role: 'admin' }],
    ['POST', `/api/people/${ids.member}/reset-password`],
    ['POST', `/api/people/${ids.lead}/adjust-leave`, { date: today, days: 5, reason: '추가' }],
    ['POST', '/api/departments', { name: '새 팀', parent_id: null, lead_id: null }],
    ['DELETE', '/api/departments/1'],
    ['POST', '/api/notices', { title: '제목', body: '내용', pinned: false }],
    ['GET', '/api/settings'],
    ['PATCH', '/api/settings', { company: '바꿈' }],
    ['POST', '/api/holidays', { date: today, name: '휴일' }],
  ]
  for (const [method, path, body] of calls) assert.equal((await call(lead, method, path, body)).status, 403, `${method} ${path}`)
})

test('새 구성원은 임시 비밀번호를 바꿔야 다른 기능을 쓸 수 있다', async () => {
  const ceo = await login('ceo')
  const person = { name: '새 사람', email: 'New@Example.com', role: 'member', dept_id: null, title: '', phone: '', hire_date: today }
  const created = await call(ceo, 'POST', '/api/people', person)
  assert.equal(created.status, 200)
  assert.equal((await call(ceo, 'POST', '/api/people', person)).status, 409)
  const cookie = await login('new', created.data.temporaryPassword)
  assert.equal((await call(cookie, 'GET', '/api/home')).status, 403)
  const changed = await call(cookie, 'POST', '/api/password', { current: created.data.temporaryPassword, next: 'my-new-password' })
  assert.equal(changed.status, 200)
  assert.equal((await call(changed.cookie, 'GET', '/api/home')).status, 200)
  assert.equal((await call(cookie, 'GET', '/api/home')).status, 401)
})

test('퇴사 처리하면 로그인이 끊기고 맡은 결재가 관리자에게 넘어간다', async () => {
  const member = await login('member')
  const lead = await login('lead')
  const { data } = await call(member, 'POST', '/api/requests', annual(workdays[0]))
  const own = await call(lead, 'POST', '/api/requests', annual(workdays[1]))
  const ceo = await login('ceo')
  assert.equal((await call(ceo, 'PATCH', `/api/people/${ids.ceo}`, { active: false })).status, 400)
  assert.equal((await call(ceo, 'PATCH', `/api/people/${ids.lead}`, { active: false })).status, 200)
  assert.equal((await call(lead, 'GET', '/api/home')).status, 401)
  assert.equal((await call(ceo, 'GET', `/api/requests/${own.data.id}`)).data.status, 'canceled')
  assert.equal((await call(ceo, 'POST', `/api/requests/${data.id}/decide`, { approve: true })).status, 200)
})

test('구성원 정보를 일부만 고치면 나머지 값은 그대로 남는다', async () => {
  const ceo = await login('ceo')
  db.run("UPDATE users SET phone = '02-000-0000', title = '개발자' WHERE id = ?", ids.member)
  assert.equal((await call(ceo, 'PATCH', `/api/people/${ids.member}`, { name: '새 이름' })).status, 200)
  const saved = db.get('SELECT name, phone, title FROM users WHERE id = ?', ids.member)!
  assert.deepEqual({ ...saved }, { name: '새 이름', phone: '02-000-0000', title: '개발자' })
})

test('부서를 자기 하위 부서 아래로 옮길 수 없다', async () => {
  const ceo = await login('ceo')
  const id = (name: string) => db.get('SELECT id FROM departments WHERE name = ?', name)!.id
  const input = { name: '회사', parent_id: id('개발팀'), lead_id: ids.ceo }
  assert.equal((await call(ceo, 'PATCH', `/api/departments/${id('회사')}`, input)).status, 400)
  assert.equal((await call(ceo, 'DELETE', `/api/departments/${id('개발팀')}`)).status, 409)
})

test('업무를 맡기면 알림이 가고, 관련 없는 사람은 지울 수 없다', async () => {
  const member = await login('member')
  const project = await call(member, 'POST', '/api/projects', { name: '개편' })
  const task = await call(member, 'POST', '/api/tasks', { project_id: project.data.id, title: '화면 만들기', assignee_id: ids.peer })
  const path = `/api/tasks/${task.data.id}`
  const peer = await login('peer')
  assert.equal((await call(peer, 'GET', '/api/notifications')).data.unread, 1)
  assert.equal((await call(peer, 'PATCH', path, { status: 'done' })).status, 200)
  assert.equal((await call(peer, 'PATCH', path, { status: '이상한 값' })).status, 400)
  const saved = (await call(peer, 'GET', path)).data
  assert.equal(saved.assignee_id, ids.peer)
  assert.ok(saved.done_at)
  assert.equal((await call(peer, 'DELETE', path)).status, 403)
  assert.equal((await call(member, 'DELETE', path)).status, 200)
})
