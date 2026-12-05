import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { atKst, clock, dateOf, KIND_LABEL, LEAVE_LABEL, PLACE_LABEL, STATUS_LABEL } from './lib.ts'
import type { ApiError } from './lib.ts'
import { dismissToast, useToasts } from './toast.ts'
import type { LeaveType, RequestKind, RequestStatus, WorkEntry } from './types.ts'

export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · 하루결`
  }, [title])
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {note && <p className="muted">{note}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}

export function Panel({ title, action, children, className = '' }: {
  title?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <div className="panel-head">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>
}

/** 불러오는 중이거나 실패했을 때 보여 줄 화면. 데이터가 있으면 쓰지 않는다. */
export function Pending({ error, retry }: { error: ApiError | null; retry: () => unknown }) {
  if (!error) return <p className="empty" role="status">불러오는 중입니다.</p>
  return (
    <div className="empty" role="alert">
      <p>{error.message}</p>
      <button className="btn" onClick={() => retry()}>다시 불러오기</button>
    </div>
  )
}

export function Avatar({ name, id }: { name: string; id: number }) {
  return <span className={`avatar tone-${id % 5}`} aria-hidden="true">{name.slice(-2)}</span>
}

export function StatusBadge({ status }: { status: RequestStatus }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>
}

export function KindTag({ kind }: { kind: RequestKind }) {
  return <span className="kind">{KIND_LABEL[kind]}</span>
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}

export function Tabs<T extends string>({ value, items, onChange, label }: {
  value: T
  items: { value: T; label: string; count?: number }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.value} aria-pressed={item.value === value} onClick={() => onChange(item.value)}>
          {item.label}
          {item.count ? <span className="count">{item.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** 브라우저 기본 dialog를 쓴다. 초점 가두기와 Esc 닫기를 브라우저가 처리한다. */
export function Modal({ title, onClose, children, wide }: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      className={wide ? 'modal wide' : 'modal'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-btn" aria-label="닫기" onClick={onClose}><X size={20} /></button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>,
    document.body,
  )
}

export function Toasts() {
  const items = useToasts()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // 열려 있는 대화상자에 가려지지 않도록 맨 위 층에 다시 띄운다.
    const element = ref.current
    if (!element) return
    if (element.matches(':popover-open')) element.hidePopover()
    if (items.length > 0) element.showPopover()
  }, [items])
  return (
    <div className="toasts" popover="manual" ref={ref} role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.tone}`}>
          <span>{item.text}</span>
          <button aria-label="알림 닫기" onClick={() => dismissToast(item.id)}><X size={16} /></button>
        </div>
      ))}
    </div>
  )
}

/** 근무 기록을 글로 나타낸다. 예: 09:02~18:10 */
export function entryText(entry: WorkEntry): string {
  if (entry.state === 'missing') return `${clock(entry.start_at)} 출근, 퇴근 기록 없음`
  if (entry.end_at === null) return `${clock(entry.start_at)} 출근`
  const nextDay = dateOf(entry.end_at) !== entry.date ? '다음 날 ' : ''
  return `${clock(entry.start_at)}~${nextDay}${clock(entry.end_at)}`
}

const DAY_MS = 24 * 60 * 60 * 1000

/** 하루 24시간을 한 줄로 보여 주는 ‘하루 띠’. 이 서비스에서 근무시간은 모두 이 모양으로 보여 준다. */
export function DayRibbon({ date, entries, leaves = [], scale = false }: {
  date: string
  entries: WorkEntry[]
  leaves?: LeaveType[]
  scale?: boolean
}) {
  const origin = atKst(date)
  const now = Date.now()
  const percent = (ms: number) => Math.min(100, Math.max(0, ((ms - origin) / DAY_MS) * 100))
  const span = (from: number, to: number) => ({ left: `${percent(from)}%`, width: `${Math.max(0.4, percent(to) - percent(from))}%` })
  const leaveHours = (type: LeaveType) => (type === 'am_half' ? ['09:00', '13:00'] : type === 'pm_half' ? ['14:00', '18:00'] : ['09:00', '18:00'])
  const summary = [
    ...leaves.map((type) => LEAVE_LABEL[type]),
    ...entries.map((entry) => `${PLACE_LABEL[entry.place]} ${entryText(entry)}`),
  ].join(', ') || '기록 없음'

  return (
    <div className={scale ? 'ribbon-wrap scaled' : 'ribbon-wrap'}>
      <div className="ribbon" role="img" aria-label={summary} title={summary}>
        {leaves.map((type) => {
          const [from, to] = leaveHours(type)
          return <i key={type} className="seg leave" style={span(atKst(date, from), atKst(date, to))} />
        })}
        {entries.map((entry) => entry.state === 'missing'
          ? <i key={entry.id} className="seg missing" style={span(entry.start_at, entry.start_at + 20 * 60_000)} />
          : <i key={entry.id} className={`seg work at-${entry.place} ${entry.end_at === null ? 'live' : ''}`} style={span(entry.start_at, entry.end_at ?? now)} />)}
        {entries.filter((entry) => entry.state !== 'missing').flatMap((entry) => entry.breaks.map((item) => (
          <i key={`${entry.id}-${item.start_at}`} className="seg rest" style={span(item.start_at, item.end_at ?? entry.end_at ?? now)} />
        )))}
        {date === dateOf(now) && <i className="now" style={{ left: `${percent(now)}%` }} />}
      </div>
      {scale && (
        <div className="scale" aria-hidden="true">
          {[0, 6, 12, 18, 24].map((hour) => <span key={hour}>{hour}시</span>)}
        </div>
      )}
    </div>
  )
}

export function RibbonLegend() {
  return (
    <ul className="legend">
      <li><i className="seg work" />사무실</li>
      <li><i className="seg work at-remote" />재택</li>
      <li><i className="seg work at-field" />외근</li>
      <li><i className="seg rest" />휴게</li>
      <li><i className="seg leave" />휴가</li>
      <li><i className="seg missing" />퇴근 누락</li>
    </ul>
  )
}
