import { hashPassword } from './auth.ts'
import type { Db } from './db.ts'
import { approvalLine, businessDays, findUser, LEAVE_TYPES, todayKst } from './domain.ts'
import type { LeaveType } from './domain.ts'
import { addDays, atKst, DAY, MINUTE, mondayOf, weekday } from './time.ts'

export const DEMO_PASSWORD = 'haru-demo-2026'

/** 체험용 가상 회사. 사람, 회사, 문서는 모두 지어낸 것이다. */
export async function seedDemo(db: Db) {
  if (db.get('SELECT 1 FROM users LIMIT 1')) return
  const hash = await hashPassword(DEMO_PASSWORD)
  const now = Date.now()
  const today = todayKst(now)
  // 매번 같은 데이터가 나오도록 씨앗이 고정된 난수를 쓴다.
  let state = 20261202
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const between = (min: number, max: number) => Math.round(min + random() * (max - min))

  db.tx(() => {
    db.setSetting('company', '솔바람 스튜디오')
    const dept = (name: string, parent: number | null) => db.run('INSERT INTO departments (name, parent_id) VALUES (?, ?)', name, parent)
    const root = dept('솔바람 스튜디오', null)
    const product = dept('제품본부', root)
    const dev = dept('개발팀', product)
    const design = dept('디자인팀', product)
    const ops = dept('운영팀', root)

    const person = (name: string, id: string, deptId: number, title: string, hired: string, role = 'member') => db.run(
      `INSERT INTO users (email, name, pw_hash, role, dept_id, title, phone, hire_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      `${id}@example.com`, name, hash, role, deptId, title, '', hired, now,
    )
    const ceo = person('한서윤', 'admin', root, '대표', '2019-03-04', 'admin')
    const head = person('오태경', 'head', product, '제품본부장', '2020-01-13')
    const lead = person('문지호', 'lead', dev, '개발팀장', '2021-05-10')
    const member = person('윤하늘', 'member', dev, '프론트엔드 개발자', '2023-02-01')
    const dev2 = person('강이든', 'dev2', dev, '백엔드 개발자', '2022-08-16')
    const dev3 = person('서로아', 'dev3', dev, '백엔드 개발자', addDays(today, -160))
    const designLead = person('배수민', 'design', design, '디자인팀장', '2021-09-01')
    const designer = person('임다온', 'design2', design, '프로덕트 디자이너', '2024-04-15')
    const opsLead = person('조은결', 'ops', ops, '운영팀장', '2020-07-20', 'admin')
    const ops2 = person('신가람', 'ops2', ops, '인사 담당', '2023-11-06')
    const ops3 = person('류새봄', 'ops3', ops, '고객 지원', '2025-03-03')
    for (const [deptId, leadId] of [[root, ceo], [product, head], [dev, lead], [design, designLead], [ops, opsLead]]) {
      db.run('UPDATE departments SET lead_id = ? WHERE id = ?', leadId, deptId)
    }
    const everyone = [ceo, head, lead, member, dev2, dev3, designLead, designer, opsLead, ops2, ops3]

    const request = (kind: string, title: string, payload: object, userId: number, created: number, approved: boolean) => {
      const id = db.run(
        'INSERT INTO requests (kind, title, payload, requester_id, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        kind, title, JSON.stringify(payload), userId, approved ? 'approved' : 'pending', created, approved ? created + 2 * 60 * MINUTE : null,
      )
      const line = approvalLine(db, findUser(db, userId), kind)
      line.forEach((approver, index) => db.run(
        'INSERT INTO request_steps (request_id, step_no, approver_id, status, acted_at) VALUES (?, ?, ?, ?, ?)',
        id, index + 1, approver.id, approved ? 'approved' : 'waiting', approved ? created + (index + 1) * 60 * MINUTE : null,
      ))
      if (!approved && line[0]) {
        db.run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)',
          line[0].id, `${findUser(db, userId).name}님이 결재를 요청했습니다.`, `/approvals/${id}`, created)
      }
      return id
    }

    // 휴가
    const nextWorkday = (from: string) => {
      let date = from
      while (businessDays(db, date, date).length === 0) date = addDays(date, 1)
      return date
    }
    const day = (offset: number) => nextWorkday(addDays(today, offset))
    // 강이든이 주 52시간을 넘기는 주. 휴가가 겹치지 않도록 휴가는 그 전주에 둔다.
    const heavyMonday = addDays(mondayOf(today), -14)
    const leave = (userId: number, type: LeaveType, start: string, end: string, approved: boolean, reason = '') => {
      const days = LEAVE_TYPES[type].half ? 0.5 : businessDays(db, start, end).length
      const range = start === end ? start : `${start} ~ ${end}`
      const created = Math.min(now - 3 * 60 * MINUTE, atKst(start, '10:00') - 6 * DAY)
      const id = request('leave', `${LEAVE_TYPES[type].label} ${range} (${days}일)`, { type, start, end, reason, days }, userId, created, approved)
      db.run(
        'INSERT INTO leaves (request_id, user_id, type, start_date, end_date, days, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, userId, type, start, end, days, approved ? 'approved' : 'pending',
      )
    }
    leave(designer, 'annual', day(0), day(0), true)
    leave(ops3, 'pm_half', day(0), day(0), true)
    leave(member, 'annual', day(-24), day(-24), true)
    leave(member, 'am_half', day(-45), day(-45), true)
    leave(dev2, 'annual', addDays(heavyMonday, -6), addDays(heavyMonday, -5), true)
    leave(lead, 'annual', day(-31), day(-30), true)
    leave(ops2, 'sick', day(-10), day(-10), true)
    leave(designLead, 'annual', day(6), day(7), true)
    leave(head, 'annual', day(13), day(14), true)
    leave(member, 'annual', day(9), day(9), false, '가족 행사')
    leave(dev3, 'am_half', day(5), day(5), false, '개인 사정')

    // 지난 12주 근무 기록
    const forgottenDay = businessDays(db, addDays(today, -14), addDays(today, -2)).at(-1)
    for (const userId of everyone) {
      const hired = findUser(db, userId).hire_date
      for (const date of businessDays(db, addDays(mondayOf(today), -84), addDays(today, -1))) {
        if (date < hired) continue
        const off = db.get<{ type: LeaveType }>(
          `SELECT type FROM leaves WHERE user_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?`, userId, date, date,
        )
        if (off && !LEAVE_TYPES[off.type].half) continue
        const heavy = userId === dev2 && mondayOf(date) === heavyMonday
        const start = atKst(date, off?.type === 'am_half' ? '14:00' : '09:00') + between(-35, 40) * MINUTE
        const length = off ? between(225, 235) : heavy ? between(700, 730) : between(525, 590)
        const place = weekday(date) === 3 && random() < 0.6 ? 'remote' : random() < 0.05 ? 'field' : 'office'
        // 퇴근 누락을 하루 남겨 근무시간 정정을 써 볼 수 있게 한다.
        const forgotten = userId === member && date === forgottenDay
        const id = db.run(
          'INSERT INTO work_records (user_id, date, start_at, end_at, place) VALUES (?, ?, ?, ?, ?)',
          userId, date, start, forgotten ? null : start + length * MINUTE, place,
        )
        if (!off && !forgotten) {
          const lunch = atKst(date, '12:10') + between(-10, 25) * MINUTE
          db.run('INSERT INTO work_breaks (record_id, start_at, end_at) VALUES (?, ?, ?)', id, lunch, lunch + between(60, 66) * MINUTE)
        }
      }
    }

    // 오늘 출근한 사람. 윤하늘은 출근 버튼을 눌러 볼 수 있게 비워 둔다.
    if (businessDays(db, today, today).length > 0) {
      for (const [index, userId] of [ceo, head, lead, dev2, dev3, designLead, opsLead, ops2].entries()) {
        const start = atKst(today, '08:40') + index * 6 * MINUTE
        if (start < now && now - start < 10 * 60 * MINUTE) {
          db.run('INSERT INTO work_records (user_id, date, start_at, place) VALUES (?, ?, ?, ?)',
            userId, today, start, index % 4 === 3 ? 'remote' : 'office')
        }
      }
    }

    // 지출과 품의
    request('expense', '사용자 인터뷰 사례비', {
      title: '사용자 인터뷰 사례비', amount: 250000, spentOn: day(-5), category: '리서치', body: '인터뷰 참여자 5명, 1인당 5만 원입니다.', cc: [],
    }, member, now - 5 * 60 * MINUTE, false)
    request('proposal', '테스트용 기기 구매', {
      title: '테스트용 기기 구매', body: '구형 기기에서만 나타나는 화면 오류를 확인하려고 합니다.\n중고 기기 2대, 예산은 60만 원입니다.', cc: [],
    }, designLead, now - DAY, false)
    request('expense', '고객 지원 도구 구독료', {
      title: '고객 지원 도구 구독료', amount: 88000, spentOn: day(-20), category: '소프트웨어', body: '한 달 구독료입니다.', cc: [],
    }, ops3, now - 15 * DAY, true)

    // 업무
    const project = (name: string, description: string, owner: number) => db.run(
      'INSERT INTO projects (name, description, owner_id, created_at) VALUES (?, ?, ?, ?)', name, description, owner, now - 40 * DAY,
    )
    const renewal = project('예약 화면 개편', '예약을 세 단계 안에 끝낼 수 있게 바꿉니다.', head)
    const onboarding = project('신규 입사자 안내', '입사 첫 주에 필요한 준비와 안내를 모았습니다.', opsLead)
    const task = (
      projectId: number, title: string, status: string, priority: string, assignee: number | null, due: number | null, text = '',
    ) => db.run(
      `INSERT INTO tasks (project_id, title, body, status, priority, assignee_id, creator_id, due_date, created_at, updated_at, done_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      projectId, title, text, status, priority, assignee, projectId === renewal ? head : opsLead,
      due === null ? null : addDays(today, due), now - 12 * DAY, now - DAY, status === 'done' ? now - 2 * DAY : null,
    )
    task(renewal, '예약 취소 규정 문구 정리', 'todo', 'normal', ops3, 8)
    task(renewal, '시간 선택 화면 키보드로 조작하기', 'todo', 'high', member, 3, '화살표 키로 시간을 옮기고 Enter 키로 선택할 수 있어야 합니다.')
    task(renewal, '알림 메시지 발송 실패 원인 찾기', 'todo', 'high', dev2, -1)
    const calendar = task(renewal, '날짜 선택 달력 만들기', 'doing', 'high', member, 1, '휴무일은 고를 수 없게 하고, 이유를 함께 보여 줍니다.')
    task(renewal, '예약 가능 시간 조회 속도 개선', 'doing', 'normal', dev3, 5)
    task(renewal, '예약 완료 화면 시안', 'review', 'normal', designer, 2)
    task(renewal, '기존 예약 흐름 분석', 'done', 'normal', designLead, -9)
    task(renewal, '예약 API 초안', 'done', 'normal', dev2, -5)
    task(onboarding, '장비 신청 양식 정리', 'doing', 'normal', ops2, 4)
    task(onboarding, '첫 주 일정표 만들기', 'todo', 'normal', ops2, 10)
    task(onboarding, '팀별 소개 자료 모으기', 'todo', 'low', null, null)
    task(onboarding, '계정 발급 순서 문서로 남기기', 'done', 'normal', opsLead, -3)
    db.run('INSERT INTO task_comments (task_id, user_id, body, created_at) VALUES (?, ?, ?, ?)',
      calendar, designLead, '휴무일은 색만 바꾸지 말고 “휴무”라고도 적어 주세요.', now - 20 * 60 * MINUTE)
    db.run('INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)',
      member, '배수민님이 댓글을 남겼습니다: 날짜 선택 달력 만들기', `/tasks?project=${renewal}&task=${calendar}`, now - 20 * 60 * MINUTE)

    // 공지
    const notice = (title: string, text: string, pinned: number, author: number, ago: number) => db.run(
      'INSERT INTO notices (title, body, pinned, author_id, created_at) VALUES (?, ?, ?, ?, ?)', title, text, pinned, author, now - ago * DAY,
    )
    notice('휴가 계획을 미리 알려 주세요', '고객 지원 일정을 짜려고 합니다.\n이틀 넘게 쉴 때는 2주 전까지 휴가를 신청해 주세요.', 1, opsLead, 1)
    notice('회의실 예약 방법이 바뀝니다', '다음 주부터 회의실은 최대 2시간까지 예약할 수 있습니다.\n더 길게 쓰려면 운영팀에 알려 주세요.', 0, opsLead, 4)
    notice('지난달 전사 회의 정리', '예약 화면 개편은 이번 달 안에 시범 운영을 시작합니다.\n자세한 일정은 프로젝트 화면에서 확인할 수 있습니다.', 0, ceo, 8)
  })
}
