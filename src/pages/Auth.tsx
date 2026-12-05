import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useAction } from '../lib.ts'
import { Field } from '../ui.tsx'

function Gate({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <main className="gate">
      <div className="gate-card">
        <img src="/favicon.svg" alt="" width="44" height="44" />
        <h1>{title}</h1>
        <p className="muted">{note}</p>
        {children}
      </div>
    </main>
  )
}

const DEMO_PASSWORD = 'haru-demo-2026'
const DEMO_ACCOUNTS = [
  { id: 'member', name: '윤하늘', role: '구성원' },
  { id: 'lead', name: '문지호', role: '팀장' },
  { id: 'admin', name: '한서윤', role: '대표·관리자' },
]

export function Login({ company, demo }: { company: string; demo: boolean }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const login = useAction()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    login.mutate({ method: 'POST', path: '/login', body: { email, password } })
  }
  return (
    <Gate title="하루결" note={`${company}의 근무, 휴가, 결재, 업무를 한곳에서 관리합니다.`}>
      <form onSubmit={submit}>
        <Field label="이메일">
          {(id) => <input id={id} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="비밀번호">
          {(id) => <input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <button className="btn primary block" disabled={login.isPending}>로그인</button>
      </form>
      {demo ? (
        <div className="demo-box">
          <h2>체험 계정으로 들어가기</h2>
          <div className="demo-accounts">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.id}
                className="btn"
                disabled={login.isPending}
                onClick={() => login.mutate({ method: 'POST', path: '/login', body: { email: `${account.id}@example.com`, password: DEMO_PASSWORD } })}
              >
                <strong>{account.name}</strong><small>{account.role}</small>
              </button>
            ))}
          </div>
        </div>
      ) : <p className="hint">비밀번호를 잊었다면 회사 관리자에게 초기화를 요청해 주세요.</p>}
    </Gate>
  )
}

export function Setup({ today }: { today: string }) {
  const [form, setForm] = useState({ company: '', name: '', email: '', password: '', hire_date: today })
  const setup = useAction()
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value })
  return (
    <Gate title="하루결 시작하기" note="회사 이름과 첫 관리자 계정을 만듭니다. 구성원과 부서는 들어간 뒤에 추가할 수 있습니다.">
      <form onSubmit={(event) => {
        event.preventDefault()
        setup.mutate({ method: 'POST', path: '/setup', body: form })
      }}>
        <Field label="회사 이름">{(id) => <input id={id} required maxLength={40} value={form.company} onChange={set('company')} />}</Field>
        <Field label="이름">{(id) => <input id={id} required maxLength={30} autoComplete="name" value={form.name} onChange={set('name')} />}</Field>
        <Field label="이메일">{(id) => <input id={id} type="email" required autoComplete="username" value={form.email} onChange={set('email')} />}</Field>
        <Field label="비밀번호" hint="10자 이상으로 정해 주세요.">
          {(id) => <input id={id} type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </Field>
        <Field label="입사일" hint="연차 일수를 계산할 때 씁니다.">
          {(id) => <input id={id} type="date" required value={form.hire_date} onChange={set('hire_date')} />}
        </Field>
        <button className="btn primary block" disabled={setup.isPending}>회사 만들기</button>
      </form>
    </Gate>
  )
}

export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', again: '' })
  const mismatch = form.again !== '' && form.next !== form.again
  const change = useAction(() => {
    setForm({ current: '', next: '', again: '' })
    onDone?.()
  })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value })
  return (
    <form onSubmit={(event) => {
      event.preventDefault()
      if (form.next !== form.again) return
      change.mutate({
        method: 'POST', path: '/password', body: { current: form.current, next: form.next },
        done: '비밀번호를 바꿨습니다. 다른 기기에서는 로그아웃됩니다.',
      })
    }}>
      <Field label="지금 비밀번호">
        {(id) => <input id={id} type="password" required autoComplete="current-password" value={form.current} onChange={set('current')} />}
      </Field>
      <Field label="새 비밀번호" hint="10자 이상으로 정해 주세요.">
        {(id) => <input id={id} type="password" required minLength={10} autoComplete="new-password" value={form.next} onChange={set('next')} />}
      </Field>
      <Field label="새 비밀번호 다시 입력" hint={mismatch ? <span className="bad">새 비밀번호와 다릅니다.</span> : undefined}>
        {(id) => <input id={id} type="password" required autoComplete="new-password" aria-invalid={mismatch} value={form.again} onChange={set('again')} />}
      </Field>
      <button className="btn primary" disabled={change.isPending || mismatch}>비밀번호 바꾸기</button>
    </form>
  )
}

export function ChangePassword() {
  const logout = useAction()
  return (
    <Gate title="새 비밀번호 정하기" note="받은 임시 비밀번호를 본인만 아는 비밀번호로 바꿔 주세요.">
      <PasswordForm />
      <button className="text-btn" onClick={() => logout.mutate({ method: 'POST', path: '/logout' })}>다른 계정으로 로그인</button>
    </Gate>
  )
}
