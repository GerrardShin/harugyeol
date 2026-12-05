import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { addDays, LEAVE_LABEL, PLACE_LABEL, useAction, useApi } from '../lib.ts'
import type { Balance, LeaveType, PeopleData, Place, RequestKind } from '../types.ts'
import { Field, PageHead, Panel } from '../ui.tsx'

const TITLES: Record<RequestKind, string> = {
  leave: '휴가 신청', worktime: '근무시간 정정', expense: '지출 신청', proposal: '품의 작성',
}

export function NewRequest() {
  const { kind = '' } = useParams()
  if (!(kind in TITLES)) return <Navigate to="/approvals" replace />
  return <RequestForm key={kind} kind={kind as RequestKind} />
}

function RequestForm({ kind }: { kind: RequestKind }) {
  const { me, state } = useSession()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const line = useApi<{ id: number; name: string; title: string }[]>(`/requests/line?kind=${kind}`)
  const leave = useApi<{ balance: Balance }>(kind === 'leave' ? '/leave' : null)
  const withCc = kind === 'expense' || kind === 'proposal'
  const people = useApi<PeopleData>(withCc ? '/people' : null)
  const submit = useAction((data) => navigate(`/approvals/${data.id}`, { replace: true }))

  const [form, setForm] = useState({
    type: 'annual' as LeaveType, start: state.today, end: state.today,
    date: params.get('date') ?? addDays(state.today, -1), from: '09:00', to: '18:00', breakMin: '60', place: 'office' as Place,
    title: '', amount: '', spentOn: state.today, category: '', body: '', reason: '',
  })
  const [cc, setCc] = useState<number[]>([])
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((before) => ({ ...before, [key]: event.target.value }))
  const half = form.type === 'am_half' || form.type === 'pm_half'

  const body = () => {
    if (kind === 'leave') {
      return { kind, type: form.type, start: form.start, end: half ? form.start : form.end, reason: form.reason }
    }
    if (kind === 'worktime') {
      return { kind, date: form.date, start: form.from, end: form.to, breakMin: Number(form.breakMin), place: form.place, reason: form.reason }
    }
    if (kind === 'expense') {
      return { kind, title: form.title, amount: Number(form.amount), spentOn: form.spentOn, category: form.category, body: form.body, cc }
    }
    return { kind, title: form.title, body: form.body, cc }
  }

  return (
    <>
      <PageHead title={TITLES[kind]} />
      <div className="grid main-side">
        <Panel>
          <form onSubmit={(event) => {
            event.preventDefault()
            submit.mutate({ method: 'POST', path: '/requests', body: body(), done: '신청했습니다.' })
          }}>
            {kind === 'leave' && (
              <>
                <Field label="휴가 종류">
                  {(id) => (
                    <select id={id} value={form.type} onChange={set('type')}>
                      {Object.entries(LEAVE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  )}
                </Field>
                <div className="field-row">
                  <Field label={half ? '날짜' : '시작일'}>
                    {(id) => (
                      <input id={id} type="date" required value={form.start} onChange={(event) => {
                        const start = event.target.value
                        setForm((before) => ({ ...before, start, end: before.end < start ? start : before.end }))
                      }} />
                    )}
                  </Field>
                  {!half && (
                    <Field label="종료일">
                      {(id) => <input id={id} type="date" required min={form.start} value={form.end} onChange={set('end')} />}
                    </Field>
                  )}
                </div>
                <Field label="사유 (선택)" hint="신청자, 결재자, 관리자만 볼 수 있습니다.">
                  {(id) => <textarea id={id} rows={3} maxLength={500} value={form.reason} onChange={set('reason')} />}
                </Field>
              </>
            )}

            {kind === 'worktime' && (
              <>
                <Field label="날짜">{(id) => <input id={id} type="date" required max={state.today} value={form.date} onChange={set('date')} />}</Field>
                <div className="field-row">
                  <Field label="출근">{(id) => <input id={id} type="time" required value={form.from} onChange={set('from')} />}</Field>
                  <Field label="퇴근" hint={form.to < form.from ? '다음 날 퇴근으로 기록됩니다.' : undefined}>
                    {(id) => <input id={id} type="time" required value={form.to} onChange={set('to')} />}
                  </Field>
                  <Field label="휴게 (분)">
                    {(id) => <input id={id} type="number" required min={0} max={720} value={form.breakMin} onChange={set('breakMin')} />}
                  </Field>
                </div>
                <Field label="근무 장소">
                  {(id) => (
                    <select id={id} value={form.place} onChange={set('place')}>
                      {Object.entries(PLACE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  )}
                </Field>
                <Field label="사유" hint="승인되면 그날의 기록 전체가 이 내용으로 바뀝니다. 원래 기록은 이력에 남습니다.">
                  {(id) => <textarea id={id} rows={3} required maxLength={500} value={form.reason} onChange={set('reason')} />}
                </Field>
              </>
            )}

            {withCc && (
              <>
                <Field label="제목">{(id) => <input id={id} required maxLength={100} value={form.title} onChange={set('title')} />}</Field>
                {kind === 'expense' && (
                  <div className="field-row">
                    <Field label="금액 (원)">
                      {(id) => <input id={id} type="number" inputMode="numeric" required min={1} max={10_000_000_000} value={form.amount} onChange={set('amount')} />}
                    </Field>
                    <Field label="사용일">{(id) => <input id={id} type="date" required value={form.spentOn} onChange={set('spentOn')} />}</Field>
                    <Field label="항목">
                      {(id) => <input id={id} required maxLength={30} placeholder="예: 교통비" value={form.category} onChange={set('category')} />}
                    </Field>
                  </div>
                )}
                <Field label={kind === 'expense' ? '설명 (선택)' : '내용'}>
                  {(id) => (
                    <textarea id={id} rows={kind === 'expense' ? 4 : 10} required={kind === 'proposal'}
                      maxLength={kind === 'expense' ? 3000 : 5000} value={form.body} onChange={set('body')} />
                  )}
                </Field>
                <Field label="참조할 사람 (선택)" hint="참조로 지정한 사람은 문서를 볼 수 있지만 결재하지는 않습니다.">
                  {(id) => (
                    <select id={id} value="" onChange={(event) => {
                      const value = Number(event.target.value)
                      if (value) setCc((before) => [...before, value])
                    }}>
                      <option value="">사람 추가</option>
                      {people.data?.people.filter((person) => person.id !== me.id && !cc.includes(person.id)).map((person) => (
                        <option key={person.id} value={person.id}>{person.name} {person.title && `(${person.title})`}</option>
                      ))}
                    </select>
                  )}
                </Field>
                {cc.length > 0 && (
                  <div className="chips">
                    {cc.map((id) => {
                      const name = people.data?.people.find((person) => person.id === id)?.name ?? ''
                      return (
                        <button type="button" key={id} className="btn small" aria-label={`${name} 참조에서 빼기`} onClick={() => setCc((before) => before.filter((item) => item !== id))}>
                          {name} ×
                        </button>
                      )
                    })}
                  </div>
                )}
              </>
            )}

            <div className="actions end">
              <button type="button" className="btn" onClick={() => navigate(-1)}>돌아가기</button>
              <button className="btn primary" disabled={submit.isPending}>신청하기</button>
            </div>
          </form>
        </Panel>

        <div className="stack">
          <Panel title="결재선">
            {!line.data ? <p className="muted">확인하는 중입니다.</p> : line.data.length === 0 ? (
              <p>결재할 사람이 없어 신청하면 바로 승인됩니다.</p>
            ) : (
              <ol className="line">
                <li><strong>{me.name}</strong><small>신청</small></li>
                {line.data.map((person, index) => (
                  <li key={person.id}>
                    <ArrowRight size={16} aria-hidden="true" />
                    <strong>{person.name}</strong><small>{person.title || `${index + 1}단계 결재`}</small>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          {leave.data && (
            <Panel title="남은 연차">
              <p className="hero">{leave.data.balance.remaining}일</p>
              <p className="muted">결재 중인 {leave.data.balance.pending}일을 뺀 값입니다. 병가, 경조 휴가, 공가는 연차에서 빠지지 않습니다.</p>
            </Panel>
          )}
        </div>
      </div>
    </>
  )
}
