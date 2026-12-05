import { useState } from 'react'
import { Pin, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { clock, duration, PLACE_LABEL, shortDate, TASK_LABEL, useAction, useApi } from '../lib.ts'
import type { HomeData, Place, Week } from '../types.ts'
import { Avatar, DayRibbon, Empty, KindTag, PageHead, Panel, Pending, RibbonLegend } from '../ui.tsx'
import { DueDate } from './Tasks.tsx'

export function Home() {
  const { me } = useSession()
  const { data, error, refetch } = useApi<HomeData>('/home', { refetchInterval: 60_000 })
  if (!data) return <Pending error={error} retry={refetch} />
  return (
    <>
      <PageHead title="홈" note={`${shortDate(data.today)}, ${me.name}님의 하루입니다.`}>
        <Link className="btn" to="/new/leave">휴가 신청</Link>
        <Link className="btn" to="/new/expense">지출 신청</Link>
      </PageHead>

      {data.missing.length > 0 && (
        <div className="alert" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>{data.missing.map(shortDate).join(', ')}에 퇴근 기록이 없습니다.</span>
          <Link to={`/new/worktime?date=${data.missing[0]}`}>근무시간 정정하기</Link>
        </div>
      )}

      <Today data={data} />

      <div className="grid two">
        <Panel title="결재할 문서" action={<Link to="/approvals">전체 보기</Link>}>
          {data.approvals.length === 0 ? <Empty>결재할 문서가 없습니다.</Empty> : (
            <ul className="rows">
              {data.approvals.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <Link className="row" to={`/approvals/${item.id}`}>
                    <Avatar name={item.requester} id={item.requester_id} />
                    <span className="grow"><strong>{item.title}</strong><small>{item.requester}</small></span>
                    <KindTag kind={item.kind} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="내 업무" action={<Link to="/tasks?project=mine">전체 보기</Link>}>
          {data.tasks.length === 0 ? <Empty>맡은 업무가 없습니다.</Empty> : (
            <ul className="rows">
              {data.tasks.map((task) => (
                <li key={task.id}>
                  <Link className="row" to={`/tasks?project=${task.project_id}&task=${task.id}`}>
                    <span className="grow"><strong>{task.title}</strong><small>{task.project_name} · {TASK_LABEL[task.status]}</small></span>
                    <DueDate date={task.due_date} today={data.today} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="오늘 자리를 비운 사람" action={<Link to="/leave">휴가 달력</Link>}>
          {data.away.length === 0 ? <Empty>오늘은 휴가인 사람이 없습니다.</Empty> : (
            <ul className="rows">
              {data.away.map((person) => (
                <li key={person.id} className="row">
                  <Avatar name={person.name} id={person.id} />
                  <span className="grow"><strong>{person.name}</strong><small>{person.dept}</small></span>
                  <span className="muted">{person.label}{person.until > data.today && `, ${shortDate(person.until)}까지`}</span>
                </li>
              ))}
            </ul>
          )}
          {data.holidays[0] && (
            <p className="note-line">다음 공휴일은 {shortDate(data.holidays[0].date)} {data.holidays[0].name}입니다.</p>
          )}
        </Panel>

        <Panel title="공지" action={<Link to="/notices">전체 보기</Link>}>
          {data.notices.length === 0 ? <Empty>등록된 공지가 없습니다.</Empty> : (
            <ul className="rows">
              {data.notices.map((notice) => (
                <li key={notice.id}>
                  <Link className="row" to={`/notices?id=${notice.id}`}>
                    {notice.pinned === 1 && <Pin size={16} aria-label="고정된 공지" />}
                    <span className="grow"><strong>{notice.title}</strong><small>{notice.author}</small></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  )
}

function Today({ data }: { data: HomeData }) {
  const [place, setPlace] = useState<Place>('office')
  const action = useAction()
  const { live, week, balance } = data
  const today = week.days.find((day) => day.date === data.today)!
  // 밤샘 근무 중이면 어제 시작한 기록을 보여 준다.
  const shown = live && live.date !== data.today ? { date: live.date, entries: [live], leaves: [] } : today
  const worked = shown === today ? today.worked_min : live!.worked_min
  const send = (name: string, done: string) =>
    action.mutate({ method: 'POST', path: '/work/clock', body: { action: name, place }, done })

  const status = !live
    ? today.entries.length > 0 ? '근무를 마쳤습니다' : '아직 출근 전입니다'
    : live.state === 'break' ? '휴게 중입니다' : `${PLACE_LABEL[live.place]}에서 근무 중입니다`.replace('재택에서', '재택으로')

  return (
    <section className="panel today" aria-label="오늘 근무">
      <div className="today-head">
        <div>
          <p className="status-line">{status}</p>
          <p className="hero">{duration(worked)}</p>
          <p className="muted">
            {live ? `${clock(live.start_at)} 출근, 휴게 ${duration(live.break_min)}` : '휴게를 뺀 오늘 근무시간입니다.'}
          </p>
        </div>
        <div className="clock">
          {!live && (
            <>
              <fieldset className="choice">
                <legend className="sr-only">근무 장소</legend>
                {(Object.keys(PLACE_LABEL) as Place[]).map((value) => (
                  <label key={value}>
                    <input type="radio" name="place" checked={place === value} onChange={() => setPlace(value)} />
                    <span>{PLACE_LABEL[value]}</span>
                  </label>
                ))}
              </fieldset>
              <button className="btn primary big" disabled={action.isPending} onClick={() => send('in', '출근을 기록했습니다.')}>
                {today.entries.length > 0 ? '다시 출근' : '출근'}
              </button>
            </>
          )}
          {live?.state === 'working' && (
            <button className="btn big" disabled={action.isPending} onClick={() => send('break-start', '휴게를 시작했습니다.')}>휴게 시작</button>
          )}
          {live?.state === 'break' && (
            <button className="btn big" disabled={action.isPending} onClick={() => send('break-end', '휴게를 마쳤습니다.')}>휴게 끝</button>
          )}
          {live && (
            <button className="btn primary big" disabled={action.isPending} onClick={() => send('out', '퇴근을 기록했습니다.')}>퇴근</button>
          )}
        </div>
      </div>

      <DayRibbon date={shown.date} entries={shown.entries} leaves={shown.leaves} scale />
      <RibbonLegend />

      <div className="today-stats">
        <Link to="/work">
          <span>이번 주 근무</span>
          <strong>{duration(week.total_min)}</strong>
          <WeekMeter week={week} />
        </Link>
        <Link to="/leave">
          <span>남은 연차</span>
          <strong>{balance.remaining}일</strong>
          <small>{shortYear(balance.end)}까지 쓸 수 있습니다.</small>
        </Link>
      </div>
    </section>
  )
}

const shortYear = (date: string) => `${date.slice(0, 4)}년 ${shortDate(date).replace(/ \(.+\)/, '')}`

export function WeekMeter({ week }: { week: Pick<Week, 'total_min' | 'limit_min'> }) {
  return <HoursMeter minutes={week.total_min} limit={week.limit_min} />
}

/** 주 52시간 한도와 비교한 근무시간. 상태는 색과 글로 함께 알린다. */
export function HoursMeter({ minutes, limit }: { minutes: number; limit: number }) {
  const over = minutes > limit
  const near = !over && minutes >= limit - 4 * 60
  return (
    <span className={`meter-box ${over ? 'over' : near ? 'near' : ''}`}>
      <span className="meter" aria-hidden="true"><i style={{ width: `${Math.min(100, (minutes / limit) * 100)}%` }} /></span>
      <small>
        {over ? `주 52시간을 ${duration(minutes - limit)} 넘었습니다.` : `주 52시간까지 ${duration(limit - minutes)} 남았습니다.`}
      </small>
    </span>
  )
}
