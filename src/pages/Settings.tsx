import { useState } from 'react'
import { X } from 'lucide-react'
import { useSession } from '../App.tsx'
import { shortDate, stamp, useAction, useApi } from '../lib.ts'
import { applyTheme, savedTheme } from '../theme.ts'
import type { Theme } from '../theme.ts'
import { Field, PageHead, Panel, Pending } from '../ui.tsx'
import { PasswordForm } from './Auth.tsx'

const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: '기기 설정에 맞춤' },
  { value: 'light', label: '밝게' },
  { value: 'dark', label: '어둡게' },
]

export function SettingsPage() {
  const { me } = useSession()
  const [theme, setTheme] = useState(savedTheme())
  const [phone, setPhone] = useState(me.phone)
  const save = useAction()
  return (
    <>
      <PageHead title="설정" />
      <div className="grid two">
        <Panel title="화면과 연락처">
          <fieldset className="choice">
            <legend>화면 밝기</legend>
            {THEMES.map((item) => (
              <label key={item.value}>
                <input type="radio" name="theme" checked={theme === item.value} onChange={() => {
                  applyTheme(item.value)
                  setTheme(item.value)
                }} />
                <span>{item.label}</span>
              </label>
            ))}
          </fieldset>
          <form onSubmit={(event) => {
            event.preventDefault()
            save.mutate({ method: 'PATCH', path: '/me', body: { phone }, done: '연락처를 저장했습니다.' })
          }}>
            <Field label="업무 연락처" hint="모든 구성원에게 보입니다.">
              {(id) => <input id={id} type="tel" maxLength={30} value={phone} onChange={(event) => setPhone(event.target.value)} />}
            </Field>
            <button className="btn" disabled={save.isPending}>연락처 저장</button>
          </form>
        </Panel>
        <Panel title="비밀번호 변경"><PasswordForm /></Panel>
      </div>
      {me.role === 'admin' && <AdminSettings />}
    </>
  )
}

interface SettingsData {
  company: string
  holidays: { date: string; name: string }[]
  audit: { id: number; action: string; target: string; actor: string | null; created_at: number }[]
}

const ACTIONS: Record<string, string> = {
  'company.setup': '회사 만들기', 'password.change': '비밀번호 변경', 'password.reset': '비밀번호 초기화',
  'person.create': '구성원 추가', 'person.update': '구성원 정보 수정', 'leave.adjust': '연차 조정',
  'dept.create': '부서 추가', 'dept.update': '부서 수정', 'dept.delete': '부서 삭제',
  'request.approve': '문서 승인', 'request.reject': '문서 반려', 'request.cancel': '신청 취소',
  'request.self_approved': '전결 처리', 'worktime.correct': '근무시간 정정', 'task.delete': '업무 삭제',
  'notice.delete': '공지 삭제', 'settings.update': '회사 정보 수정', 'holiday.add': '휴일 추가', 'holiday.delete': '휴일 삭제',
}

function AdminSettings() {
  const { data, error, refetch } = useApi<SettingsData>('/settings')
  if (!data) return <Pending error={error} retry={refetch} />
  return (
    <div className="grid two">
      <div className="stack">
        <CompanyForm key={data.company} company={data.company} />
        <Panel title="변경 이력">
          {data.audit.length === 0 ? <p className="muted">아직 이력이 없습니다.</p> : (
            <ul className="rows scroll">
              {data.audit.map((item) => (
                <li className="row" key={item.id}>
                  <span className="grow">
                    <strong>{ACTIONS[item.action] ?? item.action}</strong>
                    <small>{item.actor ?? '알 수 없음'}, {stamp(item.created_at)}</small>
                  </span>
                  <small className="muted">{item.target}</small>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <Holidays items={data.holidays} />
    </div>
  )
}

function CompanyForm({ company }: { company: string }) {
  const [name, setName] = useState(company)
  const save = useAction()
  return (
    <Panel title="회사 정보">
      <form onSubmit={(event) => {
        event.preventDefault()
        save.mutate({ method: 'PATCH', path: '/settings', body: { company: name }, done: '회사 이름을 저장했습니다.' })
      }}>
        <Field label="회사 이름">{(id) => <input id={id} required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />}</Field>
        <button className="btn" disabled={save.isPending}>회사 이름 저장</button>
      </form>
    </Panel>
  )
}

function Holidays({ items }: { items: SettingsData['holidays'] }) {
  const [form, setForm] = useState({ date: '', name: '' })
  const add = useAction(() => setForm({ date: '', name: '' }))
  const remove = useAction()
  return (
    <Panel title="휴일">
      <p className="hint">휴일은 휴가 일수에서 빠집니다. 임시공휴일이나 회사 휴일을 추가해 주세요. 이미 신청한 휴가의 일수는 바뀌지 않습니다.</p>
      <form className="field-row" onSubmit={(event) => {
        event.preventDefault()
        add.mutate({ method: 'POST', path: '/holidays', body: form, done: '휴일을 추가했습니다.' })
      }}>
        <Field label="날짜">{(id) => <input id={id} type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}</Field>
        <Field label="이름">{(id) => <input id={id} required maxLength={30} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <button className="btn align-end" disabled={add.isPending}>추가</button>
      </form>
      <ul className="rows scroll">
        {items.map((item) => (
          <li className="row" key={item.date}>
            <span className="grow"><strong>{item.name}</strong><small>{item.date.slice(0, 4)}년 {shortDate(item.date)}</small></span>
            <button className="icon-btn" aria-label={`${item.date} ${item.name} 지우기`} disabled={remove.isPending}
              onClick={() => remove.mutate({ method: 'DELETE', path: `/holidays/${item.date}`, done: `${item.name}을(를) 지웠습니다.` })}>
              <X size={18} />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
