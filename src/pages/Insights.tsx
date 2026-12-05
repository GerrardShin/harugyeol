import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { duration, shortDate, useApi } from '../lib.ts'
import type { Insights } from '../types.ts'
import { Empty, PageHead, Panel, Pending, Tabs } from '../ui.tsx'

export function InsightsPage() {
  const [weeks, setWeeks] = useState<'4' | '8' | '12'>('8')
  const { data, error, refetch, isPlaceholderData } = useApi<Insights>(`/insights?weeks=${weeks}`)
  if (!data) return <Pending error={error} retry={refetch} />
  const overPeople = new Set(data.over.map((item) => item.id)).size
  return (
    <>
      <PageHead title="인사이트" note={`${shortDate(data.from)} ~ ${shortDate(data.to)}, 구성원 ${data.headcount}명 기준입니다. 아직 끝나지 않은 이번 주는 뺐습니다.`} />
      <Tabs
        label="기간" value={weeks} onChange={setWeeks}
        items={[{ value: '4', label: '최근 4주' }, { value: '8', label: '최근 8주' }, { value: '12', label: '최근 12주' }]}
      />
      <div className={isPlaceholderData ? 'stale' : ''}>
        <div className="stats">
          <div><span>1인당 주 평균 근무</span><strong>{data.average_min === null ? '–' : duration(data.average_min)}</strong><small>근무 기록이 있는 주만 셉니다.</small></div>
          <div><span>주 52시간을 넘은 사람</span><strong>{overPeople}명</strong><small>모두 {data.over.length}번 넘었습니다.</small></div>
          <div><span>퇴근 누락</span><strong>{data.missing.length}건</strong><small>정정할 때까지 근무시간에서 뺍니다.</small></div>
        </div>

        <div className="grid two">
          <Panel title="1인당 주 평균 근무시간"><Trend data={data.trend} /></Panel>
          <Panel title="부서별 주 평균 근무시간">
            <Bars
              unit="주 평균 근무"
              rows={data.departments.filter((dept) => dept.average_min !== null).map((dept) => ({
                id: dept.id, name: dept.name, value: dept.average_min!, text: duration(dept.average_min!),
              }))}
              max={52 * 60}
              note="막대 전체 길이는 주 52시간입니다."
            />
          </Panel>
          <Panel title="부서별 연차 사용률">
            <Bars
              unit="연차 사용률"
              rows={data.departments.filter((dept) => dept.leave_granted > 0).map((dept) => {
                const rate = Math.round((dept.leave_used / dept.leave_granted) * 100)
                return { id: dept.id, name: dept.name, value: rate, text: `${rate}% (${dept.leave_used}/${dept.leave_granted}일)` }
              })}
              max={100}
              note="개인별 현재 연차 기간을 더한 값이며, 위에서 고른 기간과는 관계없습니다. 승인된 예정 휴가도 포함합니다."
            />
          </Panel>
          <Panel title="확인이 필요한 기록">
            {data.over.length + data.missing.length === 0 ? <Empty>확인할 기록이 없습니다.</Empty> : (
              <ul className="rows scroll">
                {data.over.map((item) => (
                  <li key={`over-${item.id}-${item.monday}`}>
                    <Link className="row" to={`/work?user=${item.id}&date=${item.monday}`}>
                      <TriangleAlert size={18} className="bad" aria-hidden="true" />
                      <span className="grow"><strong>{item.name}, 주 52시간 초과</strong><small>{shortDate(item.monday)}에 시작한 주</small></span>
                      <span>{duration(item.minutes)}</span>
                    </Link>
                  </li>
                ))}
                {data.missing.map((item) => (
                  <li key={`missing-${item.id}-${item.date}`}>
                    <Link className="row" to={`/work?user=${item.id}&date=${item.date}`}>
                      <TriangleAlert size={18} className="warn" aria-hidden="true" />
                      <span className="grow"><strong>{item.name}, 퇴근 누락</strong><small>{shortDate(item.date)}</small></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}

const W = 520
const H = 250
const PAD = { left: 64, right: 16, top: 56, bottom: 28 }

function Trend({ data }: { data: Insights['trend'] }) {
  const [active, setActive] = useState<number | null>(null)
  const points = data.flatMap((item, index) => (item.minutes === null ? [] : [{ ...item, minutes: item.minutes, index }]))
  if (points.length === 0) return <Empty>이 기간에는 근무 기록이 없습니다.</Empty>

  const hours = points.map((point) => point.minutes / 60)
  const low = Math.max(0, Math.floor((Math.min(...hours) - 2) / 5) * 5)
  const high = Math.ceil((Math.max(...hours) + 2) / 5) * 5
  const step = high - low > 20 ? 10 : 5
  const ticks = Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, index) => low + index * step)
  const slot = (W - PAD.left - PAD.right) / Math.max(1, data.length - 1)
  const x = (index: number) => PAD.left + (data.length === 1 ? 0 : index * slot)
  const y = (minutes: number) => PAD.top + (1 - (minutes / 60 - low) / (high - low)) * (H - PAD.top - PAD.bottom)
  const every = data.length > 8 ? 3 : data.length > 4 ? 2 : 1
  const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`
  const shown = points.find((point) => point.index === active)
  const last = points.at(-1)!
  // 마지막 값은 왼쪽으로 뻗으므로, 그 아래를 지나는 점들보다 위에 적어 선과 겹치지 않게 한다.
  const labelY = Math.min(...points.filter((point) => x(last.index) - x(point.index) < 130).map((point) => y(point.minutes))) - 12

  return (
    <>
      <div className="chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="1인당 주 평균 근무시간 추이">
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="gridline" x1={PAD.left} x2={W - PAD.right} y1={y(tick * 60)} y2={y(tick * 60)} />
              <text className="tick" x={PAD.left - 8} y={y(tick * 60) + 4} textAnchor="end">{tick}시간</text>
            </g>
          ))}
          {data.map((item, index) => index % every === 0 && (
            <text key={item.monday} className="tick" x={x(index)} y={H - 6} textAnchor="middle">{short(item.monday)}</text>
          ))}
          {shown && <line className="crosshair" x1={x(shown.index)} x2={x(shown.index)} y1={PAD.top} y2={H - PAD.bottom} />}
          {/* 기록이 없는 주는 선을 잇지 않는다. 이으면 기록이 있는 것처럼 보인다. */}
          {points.slice(1).map((point, index) => points[index].index === point.index - 1 && (
            <line key={point.monday} className="trend-line" x1={x(points[index].index)} y1={y(points[index].minutes)} x2={x(point.index)} y2={y(point.minutes)} />
          ))}
          {points.map((point) => (point === last || point === shown || points.length < 3) && (
            <circle key={point.monday} className="trend-dot" cx={x(point.index)} cy={y(point.minutes)} r="5" />
          ))}
          {!shown && (
            <text className="value" x={x(last.index)} y={labelY} textAnchor="end">{duration(last.minutes)}</text>
          )}
          {points.map((point) => (
            <rect
              key={point.monday} className="hit" tabIndex={0} role="img"
              aria-label={`${shortDate(point.monday)}에 시작한 주, ${duration(point.minutes)}`}
              x={x(point.index) - Math.min(slot, 80) / 2} y={0} width={Math.min(slot, 80)} height={H}
              onPointerEnter={() => setActive(point.index)} onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(point.index)} onBlur={() => setActive(null)}
            />
          ))}
        </svg>
        {shown && (
          <div className="tooltip" style={{ left: `${Math.min(80, Math.max(20, (x(shown.index) / W) * 100))}%` }}>
            <strong>{duration(shown.minutes)}</strong>
            <span>{shortDate(shown.monday)}에 시작한 주</span>
          </div>
        )}
      </div>
      <details className="table-view">
        <summary>표로 보기</summary>
        <table>
          <thead><tr><th>시작한 날</th><th>평균 근무시간</th></tr></thead>
          <tbody>
            {data.map((item) => <tr key={item.monday}><td>{shortDate(item.monday)}</td><td>{item.minutes === null ? '기록 없음' : duration(item.minutes)}</td></tr>)}
          </tbody>
        </table>
      </details>
    </>
  )
}

function Bars({ rows, max, note, unit }: {
  rows: { id: number; name: string; value: number; text: string }[]
  max: number
  note: string
  unit: string
}) {
  if (rows.length === 0) return <Empty>보여 줄 기록이 없습니다.</Empty>
  const sorted = [...rows].sort((a, b) => b.value - a.value)
  // 값이 최댓값을 넘어도 막대가 잘리지 않게 기준을 늘린다.
  const scale = Math.max(max, ...rows.map((row) => row.value))
  return (
    <>
      <table className="bars">
        <thead className="sr-only"><tr><th>부서</th><th>막대</th><th>{unit}</th></tr></thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.id} title={`${row.name} ${row.text}`}>
              <th scope="row">{row.name}</th>
              <td className="track" aria-hidden="true"><i style={{ width: `${(row.value / scale) * 100}%` }} /></td>
              <td>{row.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">{note}</p>
    </>
  )
}
