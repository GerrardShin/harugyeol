import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { addDays, dateRange, DAY_NAMES, LEAVE_LABEL, shortDate, useApi } from '../lib.ts'
import type { Adjustment, Balance, CalendarData, LeaveType, RequestStatus } from '../types.ts'
import { Empty, PageHead, Panel, Pending, StatusBadge } from '../ui.tsx'

interface LeaveData {
  balance: Balance
  items: { request_id: number; type: LeaveType; start_date: string; end_date: string; days: number; status: RequestStatus }[]
  adjustments: Adjustment[]
}

export function Leave() {
  const { data, error, refetch } = useApi<LeaveData>('/leave')
  if (!data) return <Pending error={error} retry={refetch} />
  return (
    <>
      <PageHead title="휴가" note="주말과 공휴일은 휴가 일수에서 빠집니다.">
        <Link className="btn primary" to="/new/leave">휴가 신청</Link>
      </PageHead>
      <div className="grid side-main">
        <Panel title="내 연차"><BalanceView balance={data.balance} adjustments={data.adjustments} /></Panel>
        <Panel title="신청 내역">
          {data.items.length === 0 ? <Empty>신청한 휴가가 없습니다.</Empty> : (
            <ul className="rows scroll">
              {data.items.map((item) => (
                <li key={item.request_id}>
                  <Link className="row" to={`/approvals/${item.request_id}`}>
                    <span className="grow">
                      <strong>{LEAVE_LABEL[item.type]} {item.days}일</strong>
                      <small>{dateRange(item.start_date, item.end_date)}</small>
                    </span>
                    <StatusBadge status={item.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <TeamCalendar />
    </>
  )
}

export function BalanceView({ balance, adjustments }: { balance: Balance; adjustments: Adjustment[] }) {
  const current = adjustments.filter((item) => item.date >= balance.start && item.date <= balance.end)
  return (
    <div className="balance">
      <p className="hero">{balance.remaining}일</p>
      <p className="muted">{balance.start} ~ {balance.end}</p>
      <dl>
        <div><dt>발생</dt><dd>{balance.granted}일</dd></div>
        {balance.adjusted !== 0 && <div><dt>조정</dt><dd>{balance.adjusted > 0 ? '+' : ''}{balance.adjusted}일</dd></div>}
        <div><dt>사용·예정</dt><dd>{balance.used}일</dd></div>
        <div><dt>결재 중</dt><dd>{balance.pending}일</dd></div>
      </dl>
      <p className="hint">{balance.rule}</p>
      {current.map((item, index) => (
        <p className="hint" key={index}>{item.date} 조정 {item.days > 0 ? '+' : ''}{item.days}일: {item.reason}</p>
      ))}
    </div>
  )
}

function TeamCalendar() {
  const { state } = useSession()
  const [month, setMonth] = useState(state.today.slice(0, 7))
  const { data, error, refetch, isPlaceholderData } = useApi<CalendarData>(`/leave/calendar?month=${month}`)
  const move = (step: number) => {
    const [year, number] = month.split('-').map(Number)
    setMonth(new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7))
  }
  if (!data) return <Panel title="휴가 달력"><Pending error={error} retry={refetch} /></Panel>

  const days = Array.from({ length: 42 }, (_, index) => addDays(data.from, index))
  // 마지막 주가 모두 다음 달이면 보여 주지 않는다.
  const visible = days[35].slice(0, 7) === data.month ? days : days.slice(0, 35)
  const isOff = (date: string) => Boolean(data.holidays[date]) || [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())
  const leavesOn = (date: string) => isOff(date) ? [] : data.leaves.filter((leave) => leave.start <= date && leave.end >= date)
  const [year, number] = data.month.split('-').map(Number)
  const agenda = visible.filter((date) => date.startsWith(data.month) && (data.holidays[date] || leavesOn(date).length > 0))

  return (
    <Panel className={isPlaceholderData ? 'stale' : ''}>
      <div className="panel-head wrap">
        <h2>휴가 달력</h2>
        <div className="stepper">
          <button className="icon-btn" aria-label="이전 달" onClick={() => move(-1)}><ChevronLeft size={20} /></button>
          <strong aria-live="polite">{year}년 {number}월</strong>
          <button className="icon-btn" aria-label="다음 달" onClick={() => move(1)}><ChevronRight size={20} /></button>
        </div>
      </div>

      <div className="calendar">
        {[1, 2, 3, 4, 5, 6, 0].map((day) => <div key={day} className="cal-head">{DAY_NAMES[day]}</div>)}
        {visible.map((date) => {
          const leaves = leavesOn(date)
          return (
            <div key={date} className={`cell ${date.startsWith(data.month) ? '' : 'other'} ${isOff(date) ? 'off' : ''} ${date === state.today ? 'is-today' : ''}`}>
              <span className="num">{Number(date.slice(8))}</span>
              {data.holidays[date] && <span className="holiday">{data.holidays[date]}</span>}
              {leaves.slice(0, 3).map((leave) => (
                <span key={`${leave.user_id}-${leave.label}`} className="chip" title={`${leave.name} ${leave.label}`}>{leave.name} {leave.label}</span>
              ))}
              {leaves.length > 3 && (
                <span className="more" title={leaves.slice(3).map((leave) => `${leave.name} ${leave.label}`).join(', ')}>외 {leaves.length - 3}명</span>
              )}
            </div>
          )
        })}
      </div>

      <ul className="agenda">
        {agenda.length === 0 && <li><Empty>이번 달에는 휴가와 공휴일이 없습니다.</Empty></li>}
        {agenda.map((date) => (
          <li key={date}>
            <strong>{shortDate(date)}</strong>
            <span>{[data.holidays[date], ...leavesOn(date).map((leave) => `${leave.name} ${leave.label}`)].filter(Boolean).join(', ')}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
