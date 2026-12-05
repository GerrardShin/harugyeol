import { useState } from 'react'
import type { ReactNode } from 'react'
import { Plus, Search } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { useAction, useApi } from '../lib.ts'
import type { Department, PeopleData, Person, PersonDetail } from '../types.ts'
import { Avatar, Empty, Field, Modal, PageHead, Panel, Pending } from '../ui.tsx'
import { BalanceView } from './Leave.tsx'

export function People() {
  const { me } = useSession()
  const admin = me.role === 'admin'
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [dept, setDept] = useState<Department | 'new' | null>(null)
  const [issued, setIssued] = useState<{ name: string; password: string } | null>(null)
  const { data, error, refetch } = useApi<PeopleData>(admin && showAll ? '/people?all=1' : '/people', { refetchInterval: 60_000 })
  if (!data) return <Pending error={error} retry={refetch} />

  const query = search.trim().toLowerCase()
  const deptName = (id: number | null) => data.departments.find((item) => item.id === id)?.name ?? ''
  const found = data.people.filter((person) =>
    [person.name, person.title, person.email, deptName(person.dept_id)].some((value) => value.toLowerCase().includes(query)))
  const open = Number(params.get('id')) || null

  const card = (person: Person) => (
    <button key={person.id} className={`person-card ${person.active ? '' : 'inactive'}`} onClick={() => setParams({ id: String(person.id) })}>
      <Avatar name={person.name} id={person.id} />
      <span className="grow">
        <strong>{person.name}</strong>
        <small>{person.title || '직무 없음'}</small>
      </span>
      {!person.active ? <span className="badge canceled">퇴사</span>
        : data.departments.some((item) => item.lead_id === person.id) ? <span className="kind">조직장</span> : null}
      {person.presence && <small className="presence">{person.presence}</small>}
    </button>
  )

  const branch = (parent: number | null): ReactNode => data.departments.filter((item) => item.parent_id === parent).map((item) => {
    const members = found.filter((person) => person.dept_id === item.id)
      .sort((a, b) => Number(b.id === item.lead_id) - Number(a.id === item.lead_id))
    return (
      <section key={item.id} className="dept">
        <div className="dept-head">
          <h2>{item.name} <span className="muted">{members.length}</span></h2>
          {admin && <button className="text-btn" onClick={() => setDept(item)}>부서 수정</button>}
        </div>
        {members.length > 0 && <div className="people">{members.map(card)}</div>}
        <div className="dept-children">{branch(item.id)}</div>
      </section>
    )
  })
  const homeless = found.filter((person) => !data.departments.some((item) => item.id === person.dept_id))

  return (
    <>
      <PageHead title="구성원" note={`함께 일하는 사람은 ${data.people.filter((person) => person.active).length}명입니다.`}>
        {admin && <button className="btn" onClick={() => setDept('new')}>부서 추가</button>}
        {admin && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} aria-hidden="true" />구성원 추가</button>}
      </PageHead>
      <div className="board-bar">
        <label className="search">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">구성원 검색</span>
          <input type="search" placeholder="이름, 부서, 직무로 찾기" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        {admin && (
          <label className="check">
            <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
            퇴사한 구성원도 보기
          </label>
        )}
      </div>
      <Panel>
        {found.length === 0 ? <Empty>찾는 구성원이 없습니다.</Empty> : query ? <div className="people">{found.map(card)}</div> : (
          <>
            {branch(null)}
            {homeless.length > 0 && (
              <section className="dept"><div className="dept-head"><h2>부서 없음</h2></div><div className="people">{homeless.map(card)}</div></section>
            )}
          </>
        )}
      </Panel>

      {open && (
        <PersonModal key={open} id={open} departments={data.departments} onClose={() => setParams({})}
          onIssued={(name, password) => {
            setParams({})
            setIssued({ name, password })
          }} />
      )}
      {adding && (
        <Modal title="구성원 추가" onClose={() => setAdding(false)}>
          <PersonForm departments={data.departments} onDone={(name, password) => {
            setAdding(false)
            if (password) setIssued({ name, password })
          }} />
        </Modal>
      )}
      {dept && <DeptModal dept={dept === 'new' ? undefined : dept} data={data} onClose={() => setDept(null)} />}
      {issued && (
        <Modal title="임시 비밀번호" onClose={() => setIssued(null)}>
          <p>{issued.name}님에게 아래 비밀번호를 전해 주세요. 처음 로그인하면 새 비밀번호를 정하게 됩니다.</p>
          <p className="secret">{issued.password}</p>
          <p className="hint">이 창을 닫으면 다시 볼 수 없습니다. 잊었다면 비밀번호를 다시 초기화해 주세요.</p>
          <div className="actions end"><button className="btn primary" onClick={() => setIssued(null)}>확인</button></div>
        </Modal>
      )}
    </>
  )
}

function PersonModal({ id, departments, onClose, onIssued }: {
  id: number
  departments: Department[]
  onClose: () => void
  onIssued: (name: string, password: string) => void
}) {
  const { me, state } = useSession()
  const { data, error, refetch, isPlaceholderData } = useApi<PersonDetail>(`/people/${id}`)
  const [mode, setMode] = useState<'view' | 'edit' | 'adjust' | 'reset' | 'leave'>('view')
  const [adjust, setAdjust] = useState({ date: state.today, days: '1', reason: '' })
  const save = useAction(() => setMode('view'))
  const reset = useAction<{ temporaryPassword: string }>((result) => onIssued(data!.name, result.temporaryPassword))
  if (!data || isPlaceholderData) {
    return <Modal title="구성원" onClose={onClose}><Pending error={error} retry={refetch} /></Modal>
  }
  const admin = me.role === 'admin'
  const self = data.id === me.id

  return (
    <Modal title={mode === 'edit' ? '구성원 정보 수정' : data.name} onClose={onClose}>
      {mode === 'edit' ? (
        <PersonForm person={data} departments={departments} onDone={() => setMode('view')} />
      ) : (
        <>
          <dl className="facts">
            <div><dt>부서</dt><dd>{data.path.join(' / ') || '없음'}</dd></div>
            <div><dt>직무</dt><dd>{data.title || '없음'}</dd></div>
            <div><dt>이메일</dt><dd>{data.email}</dd></div>
            <div><dt>업무 연락처</dt><dd>{data.phone || '없음'}</dd></div>
            {data.hire_date && <div><dt>입사일</dt><dd>{data.hire_date}</dd></div>}
            {admin && <div><dt>권한</dt><dd>{data.role === 'admin' ? '관리자' : '일반 구성원'}</dd></div>}
          </dl>
          {data.balance && data.active === 1 && (
            <section className="sub">
              <h3>연차</h3>
              <BalanceView balance={data.balance} adjustments={data.adjustments ?? []} />
            </section>
          )}
          {mode === 'adjust' && (
            <form className="sub" onSubmit={(event) => {
              event.preventDefault()
              save.mutate({
                method: 'POST', path: `/people/${id}/adjust-leave`,
                body: { ...adjust, days: Number(adjust.days) }, done: '연차를 조정했습니다.',
              })
            }}>
              <h3>연차 조정</h3>
              <div className="field-row">
                <Field label="일수" hint="줄일 때는 -를 붙여 주세요.">
                  {(fieldId) => <input id={fieldId} type="number" step="0.5" min={-30} max={30} required value={adjust.days}
                    onChange={(e) => setAdjust({ ...adjust, days: e.target.value })} />}
                </Field>
                <Field label="적용일" hint="이 날짜가 속한 연차 기간에 반영됩니다.">
                  {(fieldId) => <input id={fieldId} type="date" required value={adjust.date} onChange={(e) => setAdjust({ ...adjust, date: e.target.value })} />}
                </Field>
              </div>
              <Field label="사유">
                {(fieldId) => <input id={fieldId} required maxLength={200} value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} />}
              </Field>
              <div className="actions end">
                <button type="button" className="btn" onClick={() => setMode('view')}>그만두기</button>
                <button className="btn primary" disabled={save.isPending}>조정하기</button>
              </div>
            </form>
          )}
          {mode === 'reset' && (
            <div className="sub">
              <p>{data.name}님의 비밀번호를 초기화할까요? 모든 기기에서 로그아웃됩니다.</p>
              <div className="actions end">
                <button className="btn" onClick={() => setMode('view')}>그만두기</button>
                <button className="btn danger" disabled={reset.isPending} onClick={() => reset.mutate({ method: 'POST', path: `/people/${id}/reset-password` })}>
                  비밀번호 초기화
                </button>
              </div>
            </div>
          )}
          {mode === 'leave' && (
            <div className="sub">
              <p>{data.name}님을 퇴사 처리할까요? 바로 로그아웃되고, 결재 중인 신청과 앞으로의 휴가는 취소됩니다. 맡고 있던 결재는 관리자에게 넘어갑니다. 지난 기록은 남습니다.</p>
              <div className="actions end">
                <button className="btn" onClick={() => setMode('view')}>그만두기</button>
                <button className="btn danger" disabled={save.isPending}
                  onClick={() => save.mutate({ method: 'PATCH', path: `/people/${id}`, body: { active: false }, done: '퇴사 처리했습니다.' })}>
                  퇴사 처리
                </button>
              </div>
            </div>
          )}
          {mode === 'view' && (
            <div className="actions modal-foot">
              {data.canSeeDetails && data.active === 1 && <Link className="btn" to={`/work?user=${id}`}>근무 기록</Link>}
              {admin && data.active === 1 && <button className="btn" onClick={() => setMode('edit')}>정보 수정</button>}
              {admin && data.active === 1 && <button className="btn" onClick={() => setMode('adjust')}>연차 조정</button>}
              {admin && !self && data.active === 1 && <button className="btn" onClick={() => setMode('reset')}>비밀번호 초기화</button>}
              {admin && !self && data.active === 1 && <button className="btn danger" onClick={() => setMode('leave')}>퇴사 처리</button>}
              {admin && data.active === 0 && (
                <button className="btn" disabled={save.isPending}
                  onClick={() => save.mutate({ method: 'PATCH', path: `/people/${id}`, body: { active: true }, done: '다시 활성화했습니다.' })}>
                  다시 활성화
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

function PersonForm({ person, departments, onDone }: {
  person?: PersonDetail
  departments: Department[]
  onDone: (name: string, password?: string) => void
}) {
  const { me, state } = useSession()
  const [form, setForm] = useState({
    name: person?.name ?? '', email: person?.email ?? '', title: person?.title ?? '', phone: person?.phone ?? '',
    dept: String(person?.dept_id ?? ''), role: person?.role ?? 'member', hire_date: person?.hire_date ?? state.today,
  })
  const save = useAction<{ temporaryPassword?: string }>((result) => onDone(form.name, result.temporaryPassword))
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((before) => ({ ...before, [key]: event.target.value }))
  return (
    <form onSubmit={(event) => {
      event.preventDefault()
      const { dept, ...rest } = form
      const body = { ...rest, dept_id: dept ? Number(dept) : null }
      save.mutate(person
        ? { method: 'PATCH', path: `/people/${person.id}`, body, done: '구성원 정보를 저장했습니다.' }
        : { method: 'POST', path: '/people', body, done: '구성원을 추가했습니다.' })
    }}>
      <div className="field-row">
        <Field label="이름">{(id) => <input id={id} required maxLength={30} value={form.name} onChange={set('name')} />}</Field>
        <Field label="직무">{(id) => <input id={id} maxLength={40} value={form.title} onChange={set('title')} />}</Field>
      </div>
      <Field label="이메일" hint="로그인할 때 씁니다.">{(id) => <input id={id} type="email" required value={form.email} onChange={set('email')} />}</Field>
      <div className="field-row">
        <Field label="부서">
          {(id) => (
            <select id={id} value={form.dept} onChange={set('dept')}>
              <option value="">없음</option>
              {departments.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="권한">
          {(id) => (
            <select id={id} value={form.role} disabled={person?.id === me.id} onChange={set('role')}>
              <option value="member">일반 구성원</option>
              <option value="admin">관리자</option>
            </select>
          )}
        </Field>
      </div>
      <div className="field-row">
        <Field label="입사일" hint="연차 일수를 계산할 때 씁니다.">
          {(id) => <input id={id} type="date" required value={form.hire_date} onChange={set('hire_date')} />}
        </Field>
        <Field label="업무 연락처">{(id) => <input id={id} type="tel" maxLength={30} value={form.phone} onChange={set('phone')} />}</Field>
      </div>
      <div className="actions end"><button className="btn primary" disabled={save.isPending}>{person ? '저장' : '추가'}</button></div>
    </form>
  )
}

function DeptModal({ dept, data, onClose }: { dept?: Department; data: PeopleData; onClose: () => void }) {
  const [form, setForm] = useState({
    name: dept?.name ?? '', parent: String(dept ? dept.parent_id ?? '' : data.departments[0]?.id ?? ''), lead: String(dept?.lead_id ?? ''),
  })
  const [confirming, setConfirming] = useState(false)
  const save = useAction(onClose)
  return (
    <Modal title={dept ? '부서 수정' : '부서 추가'} onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault()
        const body = { name: form.name, parent_id: form.parent ? Number(form.parent) : null, lead_id: form.lead ? Number(form.lead) : null }
        save.mutate(dept
          ? { method: 'PATCH', path: `/departments/${dept.id}`, body, done: '부서를 저장했습니다.' }
          : { method: 'POST', path: '/departments', body, done: '부서를 추가했습니다.' })
      }}>
        <Field label="부서 이름">{(id) => <input id={id} required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="상위 부서">
          {(id) => (
            <select id={id} value={form.parent} onChange={(e) => setForm({ ...form, parent: e.target.value })}>
              <option value="">없음 (최상위)</option>
              {data.departments.filter((item) => item.id !== dept?.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="조직장" hint="이 부서와 하위 부서의 결재를 맡고, 근무 기록을 볼 수 있습니다.">
          {(id) => (
            <select id={id} value={form.lead} onChange={(e) => setForm({ ...form, lead: e.target.value })}>
              <option value="">없음</option>
              {data.people.filter((person) => person.active).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          )}
        </Field>
        <div className="actions end">
          {dept && (confirming ? (
            <button type="button" className="btn danger" disabled={save.isPending}
              onClick={() => save.mutate({ method: 'DELETE', path: `/departments/${dept.id}`, done: '부서를 지웠습니다.' })}>
              정말 지우기
            </button>
          ) : <button type="button" className="text-btn bad" onClick={() => setConfirming(true)}>부서 지우기</button>)}
          <button className="btn primary" disabled={save.isPending}>{dept ? '저장' : '추가'}</button>
        </div>
      </form>
    </Modal>
  )
}
