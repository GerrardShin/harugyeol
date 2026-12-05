import { useState } from 'react'
import { ArrowLeft, Check, Clock, X } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { dateRange, LEAVE_LABEL, PLACE_LABEL, shortDate, stamp, STATUS_LABEL, useAction, useApi, won } from '../lib.ts'
import type { LeaveType, Place, RequestDetail, RequestRow } from '../types.ts'
import { Avatar, Empty, Field, KindTag, PageHead, Panel, Pending, StatusBadge, Tabs } from '../ui.tsx'

const BOXES = [
  { value: 'todo', label: '결재할 문서', empty: '결재할 문서가 없습니다.' },
  { value: 'mine', label: '내가 올린 문서', empty: '올린 문서가 없습니다.' },
  { value: 'done', label: '결재한 문서', empty: '결재한 문서가 없습니다.' },
  { value: 'cc', label: '참조 문서', empty: '참조로 지정된 문서가 없습니다.' },
] as const

export function Approvals() {
  const [params, setParams] = useSearchParams()
  const box = BOXES.find((item) => item.value === params.get('box')) ?? BOXES[0]
  const { data, error, refetch, isPlaceholderData } = useApi<RequestRow[]>(`/requests?box=${box.value}`)
  return (
    <>
      <PageHead title="결재" note="결재선은 조직도에 따라 자동으로 정해집니다.">
        <Link className="btn" to="/new/expense">지출 신청</Link>
        <Link className="btn primary" to="/new/proposal">품의 작성</Link>
      </PageHead>
      <Tabs label="문서함" value={box.value} items={[...BOXES]} onChange={(value) => setParams({ box: value })} />
      <Panel className={isPlaceholderData ? 'stale' : ''}>
        {!data ? <Pending error={error} retry={refetch} /> : data.length === 0 ? <Empty>{box.empty}</Empty> : (
          <ul className="rows">
            {data.map((item) => (
              <li key={item.id}>
                <Link className="row" to={`/approvals/${item.id}`}>
                  <Avatar name={item.requester} id={item.requester_id} />
                  <span className="grow">
                    <strong>{item.title}</strong>
                    <small>
                      {item.requester}, {stamp(item.created_at)}
                      {item.status === 'pending' && item.waiting_for && `, ${item.waiting_for}님 결재 차례`}
                    </small>
                  </span>
                  <KindTag kind={item.kind} />
                  <StatusBadge status={item.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  )
}

export function ApprovalDetail() {
  const { id } = useParams()
  const { data, error, refetch, isPlaceholderData } = useApi<RequestDetail>(`/requests/${id}`)
  const [comment, setComment] = useState('')
  const [confirming, setConfirming] = useState(false)
  const action = useAction(() => {
    setComment('')
    setConfirming(false)
  })
  if (!data || isPlaceholderData) return <Pending error={error} retry={refetch} />

  const decide = (approve: boolean) => action.mutate({
    method: 'POST', path: `/requests/${data.id}/decide`, body: { approve, comment },
    done: approve ? '승인했습니다.' : '반려했습니다.',
  })

  return (
    <>
      <Link className="back" to="/approvals"><ArrowLeft size={18} aria-hidden="true" />결재 목록</Link>
      <PageHead title={data.title} note={`${data.requester.name}님이 ${stamp(data.created_at)}에 올렸습니다.`}>
        <KindTag kind={data.kind} />
        <StatusBadge status={data.status} />
      </PageHead>
      <div className="grid main-side">
        <Panel title="내용">
          <Payload data={data} />
          {data.cc.length > 0 && <p className="note-line">참조: {data.cc.map((person) => person.name).join(', ')}</p>}
        </Panel>

        <Panel title="결재 과정">
          {data.steps.length === 0 ? (
            <Empty>{data.status === 'approved' ? '결재할 사람이 없어 전결로 처리됐습니다.' : '결재 단계가 없습니다.'}</Empty>
          ) : (
            <ol className="steps">
              {data.steps.map((step) => {
                const current = data.status === 'pending' && step.status === 'waiting' &&
                  !data.steps.some((other) => other.status === 'waiting' && other.step_no < step.step_no)
                const Icon = step.status === 'approved' ? Check : step.status === 'rejected' ? X : Clock
                return (
                  <li key={step.step_no} className={current ? 'current' : step.status}>
                    <span className="step-icon"><Icon size={16} aria-hidden="true" /></span>
                    <div>
                      <strong>{step.name}</strong> <span className="muted">{step.title}</span>
                      <p>
                        {step.status !== 'waiting' ? STATUS_LABEL[step.status] : current ? '결재 차례' : data.status === 'pending' ? '앞 단계를 기다리는 중' : '결재하지 않음'}
                        {step.acted_at && `, ${stamp(step.acted_at)}`}
                      </p>
                      {step.comment && <blockquote>{step.comment}</blockquote>}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}

          {data.canDecide && (
            <div className="decide">
              <Field label="의견" hint="반려할 때는 이유를 꼭 적어 주세요.">
                {(fieldId) => <textarea id={fieldId} rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />}
              </Field>
              <div className="actions">
                <button className="btn danger" disabled={action.isPending || !comment.trim()} onClick={() => decide(false)}>반려</button>
                <button className="btn primary" disabled={action.isPending} onClick={() => decide(true)}>승인</button>
              </div>
            </div>
          )}

          {data.canCancel && (
            <div className="decide">
              {confirming ? (
                <>
                  <p>{data.status === 'approved' ? '승인된 휴가를 취소할까요? 결재한 사람에게도 알림이 갑니다.' : '이 신청을 취소할까요?'}</p>
                  <div className="actions">
                    <button className="btn" onClick={() => setConfirming(false)}>그대로 두기</button>
                    <button
                      className="btn danger"
                      disabled={action.isPending}
                      onClick={() => action.mutate({ method: 'POST', path: `/requests/${data.id}/cancel`, done: '신청을 취소했습니다.' })}
                    >
                      신청 취소
                    </button>
                  </div>
                </>
              ) : <button className="btn" onClick={() => setConfirming(true)}>신청 취소</button>}
            </div>
          )}
        </Panel>
      </div>
    </>
  )
}

function Payload({ data }: { data: RequestDetail }) {
  const { payload } = data
  const rows: [string, string][] = data.kind === 'leave' ? [
    ['종류', LEAVE_LABEL[payload.type as LeaveType]],
    ['기간', dateRange(payload.start, payload.end)],
    ['일수', `${payload.days}일`],
    ['사유', payload.reason || '적지 않음'],
  ] : data.kind === 'worktime' ? [
    ['날짜', shortDate(payload.date)],
    ['정정할 시간', `${payload.start} ~ ${payload.end < payload.start ? '다음 날 ' : ''}${payload.end}`],
    ['휴게', `${payload.breakMin}분`],
    ['장소', PLACE_LABEL[payload.place as Place]],
    ['사유', payload.reason],
  ] : data.kind === 'expense' ? [
    ['금액', won(payload.amount)],
    ['사용일', shortDate(payload.spentOn)],
    ['항목', payload.category],
    ['설명', payload.body || '적지 않음'],
  ] : []
  if (data.kind === 'proposal') return <p className="prose">{payload.body}</p>
  return (
    <dl className="facts">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="prose">{value}</dd></div>)}
    </dl>
  )
}
