import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Db } from '../server/db.ts'
import { businessDays, leavePeriod, requiredBreak, workEntries } from '../server/domain.ts'
import { addMonths, atKst, dateOf, isDate, mondayOf } from '../server/time.ts'

test('한국 시간 자정을 기준으로 날짜를 나눈다', () => {
  assert.equal(dateOf(Date.parse('2026-12-01T14:59:59Z')), '2026-12-01')
  assert.equal(dateOf(Date.parse('2026-12-01T15:00:00Z')), '2026-12-02')
  assert.equal(atKst('2026-12-02', '09:00'), Date.parse('2026-12-02T00:00:00Z'))
})

test('날짜 계산', () => {
  assert.equal(isDate('2027-02-30'), false)
  assert.equal(isDate('2028-02-29'), true)
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28')
  assert.equal(mondayOf('2026-12-06'), '2026-11-30')
  assert.equal(mondayOf('2026-11-30'), '2026-11-30')
})

test('입사 1년 미만은 한 달을 채울 때마다 1일, 최대 11일', () => {
  assert.equal(leavePeriod('2026-06-15', '2026-12-02', '2026-07-14').granted, 0)
  assert.equal(leavePeriod('2026-06-15', '2026-12-02', '2026-07-15').granted, 1)
  assert.equal(leavePeriod('2026-06-15', '2026-12-02', '2026-12-02').granted, 5)
  assert.equal(leavePeriod('2026-06-15', '2027-06-14', '2027-06-14').granted, 11)
})

test('1년 이상은 15일, 2년마다 1일 추가, 최대 25일', () => {
  const granted = (date: string) => leavePeriod('2020-03-01', date, date).granted
  assert.equal(granted('2021-03-01'), 15)
  assert.equal(granted('2022-03-01'), 15)
  assert.equal(granted('2023-03-01'), 16)
  assert.equal(granted('2025-03-01'), 17)
  assert.equal(granted('2041-03-01'), 25)
  assert.equal(granted('2050-03-01'), 25)
})

test('2월 29일 입사자의 연차 기간이 비거나 겹치지 않는다', () => {
  const first = leavePeriod('2024-02-29', '2025-02-27', '2025-02-27')
  const second = leavePeriod('2024-02-29', '2025-02-28', '2025-02-28')
  assert.equal(first.end, '2025-02-27')
  assert.equal(second.start, '2025-02-28')
  assert.equal(leavePeriod('2024-02-29', '2028-02-29', '2028-02-29').start, '2028-02-29')
})

test('휴가 일수에서 주말과 공휴일을 뺀다', () => {
  const db = new Db(':memory:')
  // 2027년 설 연휴: 토(6)~화(9)가 모두 쉬는 날
  assert.deepEqual(businessDays(db, '2027-02-05', '2027-02-10'), ['2027-02-05', '2027-02-10'])
  assert.deepEqual(businessDays(db, '2026-12-24', '2026-12-28'), ['2026-12-24', '2026-12-28'])
  db.close()
})

test('2027년 공휴일은 24일이고, 일요일과 합치면 공식 발표와 같은 72일', () => {
  const db = new Db(':memory:')
  const rows = db.all("SELECT date FROM holidays WHERE date LIKE '2027%'").map((row) => row.date as string)
  assert.equal(rows.length, 24)
  const days = new Set(rows)
  for (let ms = Date.UTC(2027, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 86_400_000) {
    if (new Date(ms).getUTCDay() === 0) days.add(new Date(ms).toISOString().slice(0, 10))
  }
  assert.equal(days.size, 72)
  db.close()
})

test('밤샘 근무, 휴게시간, 퇴근 누락 계산', () => {
  const db = new Db(':memory:')
  const user = db.run("INSERT INTO users (email, name, pw_hash, hire_date, created_at) VALUES ('a@example.com', '가', '', '2020-01-01', 0)")
  const start = atKst('2026-12-01', '22:00')
  const id = db.run('INSERT INTO work_records (user_id, date, start_at, end_at) VALUES (?, ?, ?, ?)', user, '2026-12-01', start, atKst('2026-12-02', '07:00'))
  db.run('INSERT INTO work_breaks (record_id, start_at, end_at) VALUES (?, ?, ?)', id, atKst('2026-12-02', '02:00'), atKst('2026-12-02', '03:00'))
  const [night] = workEntries(db, [user], '2026-12-01', '2026-12-01', atKst('2026-12-02', '12:00'))
  assert.equal(night.worked_min, 480)
  assert.equal(night.break_min, 60)

  db.run('INSERT INTO work_records (user_id, date, start_at) VALUES (?, ?, ?)', user, '2026-12-03', atKst('2026-12-03', '09:00'))
  const at = (time: string, date = '2026-12-03') => workEntries(db, [user], '2026-12-03', '2026-12-03', atKst(date, time))[0]
  assert.equal(at('18:00').state, 'working')
  assert.equal(at('18:00').worked_min, 540)
  assert.equal(at('09:00', '2026-12-04').state, 'missing')
  assert.equal(at('09:00', '2026-12-04').worked_min, 0)
  assert.deepEqual([239, 240, 479, 480].map(requiredBreak), [0, 30, 30, 60])
  db.close()
})
