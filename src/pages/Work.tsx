import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { addDays, duration, LEAVE_LABEL, mondayOf, shortDate, useApi } from '../lib.ts'
import type { TeamData, Week } from '../types.ts'
import { Avatar, DayRibbon, Empty, entryText, PageHead, Panel, Pending, RibbonLegend, Tabs } from '../ui.tsx'
import { HoursMeter, WeekMeter } from './Home.tsx'

export function Work() {
  const { me, state } = useSession()
  const [params, setParams] = useSearchParams()
  const userId = params.get('user')
  const team = me.canManage && params.get('view') === 'team' && !userId
  const date = params.get('date') ?? state.today
  const go = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) value === null ? next.delete(key) : next.set(key, value)
    setParams(next)
  }

  return (
    <>
      <PageHead title="근무" note="하루 근무를 0시부터 24시까지 한 줄로 보여 줍니다.">
        <Link className="btn" to="/new/worktime">근무시간 정정</Link>
      </PageHead>
      {me.canManage && (
        <Tabs
          label="근무 보기"
          value={team ? 'team' : 'mine'}
          items={[{ value: 'mine', label: userId ? '구성원 근무' : '내 근무' }, { value: 'team', label: '팀 현황' }]}
          onChange={(view) => go({ view, user: null })}
        />
      )}
      {team ? <TeamDay date={date} go={go} /> : <MyWeek date={date} userId={userId} go={go} />}
    </>
  )
}

type Go = (changes: Record<string, string | null>) => void

function Stepper({ label, date, step, go, today }: { label: string; date: string; step: number; go: Go; today: string }) {
  const unit = step === 7 ? '주' : '날'
  return (
    <div className="stepper">
      <button className="icon-btn" aria-label={`이전 ${unit}`} onClick={() => go({ date: addDays(date, -step) })}><ChevronLeft size={20} /></button>
      <strong aria-live="polite">{label}</strong>
      <button className="icon-btn" aria-label={`다음 ${unit}`} onClick={() => go({ date: addDays(date, step) })}><ChevronRight size={20} /></button>
      <button className="btn small" onClick={() => go({ date: today })}>{step === 7 ? '이번 주' : '오늘'}</button>
    </div>
  )
}

function MyWeek({ date, userId, go }: { date: string; userId: string | null; go: Go }) {
  const { me, state } = useSession()
  const path = `/work?date=${date}${userId ? `&user=${userId}` : ''}`
  const { data, error, refetch, isPlaceholderData } = useApi<{ user: { id: number; name: string }; week: Week }>(path, { refetchInterval: 60_000 })
  if (!data) return <Pending error={error} retry={refetch} />
  const { week, user } = data
  const mine = user.id === me.id
  return (
    <Panel className={isPlaceholderData ? 'stale' : ''}>
      <div className="panel-head wrap">
        <Stepper label={`${shortDate(week.monday)} ~ ${shortDate(week.sunday)}`} date={mondayOf(date)} step={7} go={go} today={state.today} />
        {!mine && <strong>{user.name}님의 근무</strong>}
      </div>
      <div className="week-total">
        <strong>{duration(week.total_min)}</strong>
        <WeekMeter week={week} />
      </div>
      <RibbonLegend />
      <ol className="days">
        {week.days.map((day) => {
          const off = day.holiday !== null || [0, 6].includes(new Date(`${day.date}T00:00:00Z`).getUTCDay())
          const missing = day.entries.some((entry) => entry.state === 'missing')
          return (
            <li key={day.date} className={`day ${day.date === state.today ? 'is-today' : ''} ${off ? 'off' : ''}`}>
              <div className="day-name">
                <strong>{shortDate(day.date)}</strong>
                {day.holiday && <small>{day.holiday}</small>}
              </div>
              <DayRibbon date={day.date} entries={day.entries} leaves={day.leaves} />
              <div className="day-info">
                <strong>{day.entries.length > 0 ? duration(day.worked_min) : day.leaves.length > 0 ? '휴가' : '–'}</strong>
                <small>
                  {[...day.leaves.map((type) => LEAVE_LABEL[type]), ...day.entries.map(entryText)].join(', ')}
                </small>
                {day.break_short && <small className="warn">법정 휴게시간보다 적게 쉬었습니다.</small>}
                {mine && missing && <Link to={`/new/worktime?date=${day.date}`}>정정하기</Link>}
              </div>
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

function TeamDay({ date, go }: { date: string; go: Go }) {
  const { state } = useSession()
  const { data, error, refetch, isPlaceholderData } = useApi<TeamData>(`/work/team?date=${date}`, { refetchInterval: 60_000 })
  if (!data) return <Pending error={error} retry={refetch} />
  return (
    <Panel className={isPlaceholderData ? 'stale' : ''}>
      <div className="panel-head wrap">
        <Stepper label={shortDate(data.date)} date={date} step={1} go={go} today={state.today} />
        {data.holiday && <span className="muted">{data.holiday}</span>}
      </div>
      <RibbonLegend />
      {data.members.length === 0 ? <Empty>볼 수 있는 구성원이 없습니다.</Empty> : (
        <ol className="days team">
          {data.members.map((member) => (
            <li key={member.id} className="day">
              <Link className="day-name person" to={`/work?user=${member.id}&date=${data.date}`}>
                <Avatar name={member.name} id={member.id} />
                <span><strong>{member.name}</strong><small>{member.title}</small></span>
              </Link>
              <DayRibbon date={data.date} entries={member.entries} leaves={member.leaves} />
              <div className="day-info">
                <small>
                  {[...member.leaves.map((type) => LEAVE_LABEL[type]), ...member.entries.map(entryText)].join(', ') || '기록 없음'}
                </small>
                <strong>이번 주 {duration(member.week_min)}</strong>
                <HoursMeter minutes={member.week_min} limit={data.limit_min} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}
