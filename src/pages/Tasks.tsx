import { useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarDays, Flag, MessageSquare, Plus } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { PRIORITY_LABEL, shortDate, stamp, TASK_LABEL, useAction, useApi } from '../lib.ts'
import type { PeopleData, Person, Priority, Project, Task, TaskDetail, TaskStatus } from '../types.ts'
import { Avatar, Empty, Field, Modal, PageHead, Panel, Pending } from '../ui.tsx'

const STATUSES = Object.keys(TASK_LABEL) as TaskStatus[]

export function DueDate({ date, today, done }: { date: string | null; today: string; done?: boolean }) {
  if (!date) return null
  const late = !done && date < today
  return (
    <span className={late ? 'due late' : 'due'}>
      <CalendarDays size={14} aria-hidden="true" />
      {shortDate(date)}{late ? ' 지남' : !done && date === today ? ' 오늘' : ''}
    </span>
  )
}

export function Tasks() {
  const { me, state } = useSession()
  const [params, setParams] = useSearchParams()
  const projects = useApi<Project[]>('/projects')
  const people = useApi<PeopleData>('/people')
  const [creating, setCreating] = useState<TaskStatus | null>(null)
  const [projectForm, setProjectForm] = useState<'new' | 'edit' | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<TaskStatus | null>(null)
  const move = useAction()

  const fallback = projects.data?.find((project) => !project.archived)?.id
  const selected = params.get('project') ?? (projects.data ? String(fallback ?? 'mine') : null)
  const mine = selected === 'mine'
  const tasks = useApi<Task[]>(selected ? `/tasks?project=${selected}` : null, { refetchInterval: 30_000 })
  const openTask = Number(params.get('task')) || null
  const project = projects.data?.find((item) => String(item.id) === selected)
  const canAdd = project && !project.archived

  if (!projects.data) return <Pending error={projects.error} retry={projects.refetch} />

  const select = (id: string) => setParams({ project: id })
  const setTask = (id: number | null) => setParams({ project: selected!, ...(id && { task: String(id) }) })
  const changeStatus = (id: number, status: TaskStatus) =>
    move.mutate({ method: 'PATCH', path: `/tasks/${id}`, body: { status }, done: `${TASK_LABEL[status]}(으)로 옮겼습니다.` })

  return (
    <>
      <PageHead title="업무" note={mine ? '여러 프로젝트에서 내가 맡은 업무입니다.' : project?.description}>
        <button className="btn" onClick={() => setProjectForm('new')}>새 프로젝트</button>
        {canAdd && <button className="btn primary" onClick={() => setCreating('todo')}><Plus size={18} aria-hidden="true" />업무 추가</button>}
      </PageHead>

      <div className="board-bar">
        <label>
          <span className="sr-only">프로젝트</span>
          <select value={selected ?? ''} onChange={(event) => select(event.target.value)}>
            <option value="mine">내가 맡은 업무</option>
            <optgroup label="진행 중인 프로젝트">
              {projects.data.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </optgroup>
            {projects.data.some((item) => item.archived) && (
              <optgroup label="보관한 프로젝트">
                {projects.data.filter((item) => item.archived).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {project && (
          <>
            <span className="muted">{project.total}개 중 {project.done}개 완료</span>
            {(project.owner_id === me.id || me.role === 'admin') && (
              <button className="text-btn" onClick={() => setProjectForm('edit')}>프로젝트 설정</button>
            )}
          </>
        )}
      </div>

      {!tasks.data ? <Pending error={tasks.error} retry={tasks.refetch} /> : (
        <div className={`board ${tasks.isPlaceholderData ? 'stale' : ''}`}>
          {STATUSES.map((status) => {
            const items = tasks.data.filter((task) => task.status === status)
            return (
              <section
                key={status}
                className={`column ${over === status ? 'drop' : ''}`}
                aria-label={TASK_LABEL[status]}
                onDragOver={(event) => {
                  if (dragging === null) return
                  event.preventDefault()
                  setOver(status)
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  const task = tasks.data.find((item) => item.id === dragging)
                  if (task && task.status !== status) changeStatus(task.id, status)
                  setDragging(null)
                  setOver(null)
                }}
              >
                <div className="column-head">
                  <h2>{TASK_LABEL[status]} <span className="muted">{items.length}</span></h2>
                  {canAdd && (
                    <button className="icon-btn" aria-label={`${TASK_LABEL[status]}에 업무 추가`} onClick={() => setCreating(status)}><Plus size={18} /></button>
                  )}
                </div>
                {items.length === 0 && <p className="column-empty">업무 없음</p>}
                {items.map((task) => (
                  <article
                    key={task.id}
                    className={`card ${dragging === task.id ? 'dragging' : ''}`}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', String(task.id))
                      setDragging(task.id)
                    }}
                    onDragEnd={() => {
                      setDragging(null)
                      setOver(null)
                    }}
                  >
                    <button className="card-title" onClick={() => setTask(task.id)}>{task.title}</button>
                    {mine && <small className="muted">{task.project_name}</small>}
                    <div className="card-meta">
                      {task.priority === 'high' && <span className="due high"><Flag size={14} aria-hidden="true" />높음</span>}
                      <DueDate date={task.due_date} today={state.today} done={task.status === 'done'} />
                      {task.comments > 0 && <span className="due"><MessageSquare size={14} aria-label="댓글" />{task.comments}</span>}
                    </div>
                    <div className="card-foot">
                      {task.assignee && task.assignee_id ? (
                        <span className="who"><Avatar name={task.assignee} id={task.assignee_id} />{task.assignee}</span>
                      ) : <span className="muted">담당자 없음</span>}
                      <label>
                        <span className="sr-only">{task.title} 상태</span>
                        <select className="mini" value={task.status} onChange={(event) => changeStatus(task.id, event.target.value as TaskStatus)}>
                          {STATUSES.map((value) => <option key={value} value={value}>{TASK_LABEL[value]}</option>)}
                        </select>
                      </label>
                    </div>
                  </article>
                ))}
              </section>
            )
          })}
        </div>
      )}

      {projects.data.length === 0 && (
        <Panel><Empty>아직 프로젝트가 없습니다. 새 프로젝트를 만들면 업무를 추가할 수 있습니다.</Empty></Panel>
      )}
      {creating && project && (
        <Modal title="업무 추가" onClose={() => setCreating(null)}>
          <TaskForm people={people.data?.people ?? []} projectId={project.id} status={creating} onDone={() => setCreating(null)} />
        </Modal>
      )}
      {openTask && <TaskModal key={openTask} id={openTask} people={people.data?.people ?? []} onClose={() => setTask(null)} />}
      {projectForm && (
        <ProjectModal project={projectForm === 'edit' ? project : undefined} onClose={() => setProjectForm(null)} onCreated={(id) => select(String(id))} />
      )}
    </>
  )
}

function TaskForm({ task, people, projectId, status, onDone }: {
  task?: TaskDetail
  people: Person[]
  projectId: number
  status: TaskStatus
  onDone: () => void
}) {
  const [form, setForm] = useState({
    title: task?.title ?? '', body: task?.body ?? '', status,
    priority: task?.priority ?? ('normal' as Priority),
    assignee: String(task?.assignee_id ?? ''), due: task?.due_date ?? '',
  })
  const save = useAction(onDone)
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((before) => ({ ...before, [key]: event.target.value }))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const body = {
      title: form.title, body: form.body, status: form.status, priority: form.priority,
      assignee_id: form.assignee ? Number(form.assignee) : null, due_date: form.due || null,
    }
    save.mutate(task
      ? { method: 'PATCH', path: `/tasks/${task.id}`, body, done: '업무를 저장했습니다.' }
      : { method: 'POST', path: '/tasks', body: { ...body, project_id: projectId }, done: '업무를 추가했습니다.' })
  }
  // 퇴사한 담당자도 이름이 비어 보이지 않게 목록에 남긴다.
  const missingAssignee = task?.assignee_id && !people.some((person) => person.id === task.assignee_id)
  return (
    <form onSubmit={submit}>
      <Field label="제목">{(id) => <input id={id} required maxLength={120} value={form.title} onChange={set('title')} />}</Field>
      <Field label="설명 (선택)">{(id) => <textarea id={id} rows={4} maxLength={5000} value={form.body} onChange={set('body')} />}</Field>
      <div className="field-row">
        <Field label="상태">
          {(id) => (
            <select id={id} value={form.status} onChange={set('status')}>
              {STATUSES.map((value) => <option key={value} value={value}>{TASK_LABEL[value]}</option>)}
            </select>
          )}
        </Field>
        <Field label="우선순위">
          {(id) => (
            <select id={id} value={form.priority} onChange={set('priority')}>
              {Object.entries(PRIORITY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}
        </Field>
      </div>
      <div className="field-row">
        <Field label="담당자">
          {(id) => (
            <select id={id} value={form.assignee} onChange={set('assignee')}>
              <option value="">없음</option>
              {missingAssignee && <option value={task.assignee_id!}>퇴사한 구성원</option>}
              {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="마감일">{(id) => <input id={id} type="date" value={form.due} onChange={set('due')} />}</Field>
      </div>
      <div className="actions end">
        <button className="btn primary" disabled={save.isPending}>{task ? '저장' : '추가'}</button>
      </div>
    </form>
  )
}

function TaskModal({ id, people, onClose }: { id: number; people: Person[]; onClose: () => void }) {
  const { data, error, refetch, isPlaceholderData } = useApi<TaskDetail>(`/tasks/${id}`)
  const [comment, setComment] = useState('')
  const [confirming, setConfirming] = useState(false)
  const addComment = useAction(() => setComment(''))
  const remove = useAction(onClose)
  const ready = data && !isPlaceholderData
  return (
    <Modal title="업무" onClose={onClose} wide>
      {!ready ? <Pending error={error} retry={refetch} /> : (
        <>
          <TaskForm task={data} people={people} projectId={data.project_id} status={data.status} onDone={() => {}} />
          <section className="comments">
            <h3>댓글</h3>
            {data.comments.length === 0 && <p className="muted">아직 댓글이 없습니다.</p>}
            {data.comments.map((item) => (
              <div className="comment" key={item.id}>
                <Avatar name={item.name} id={item.user_id} />
                <div><strong>{item.name}</strong> <small className="muted">{stamp(item.created_at)}</small><p className="prose">{item.body}</p></div>
              </div>
            ))}
            <form className="comment-form" onSubmit={(event) => {
              event.preventDefault()
              addComment.mutate({ method: 'POST', path: `/tasks/${id}/comments`, body: { body: comment } })
            }}>
              <textarea aria-label="새 댓글" rows={2} required maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
              <button className="btn" disabled={addComment.isPending || !comment.trim()}>댓글 남기기</button>
            </form>
          </section>
          <div className="modal-foot">
            <span className="muted">{data.creator}님이 만든 업무입니다.</span>
            {data.canDelete && (confirming ? (
              <span className="actions">
                <button className="btn small" onClick={() => setConfirming(false)}>그대로 두기</button>
                <button className="btn small danger" disabled={remove.isPending}
                  onClick={() => remove.mutate({ method: 'DELETE', path: `/tasks/${id}`, done: '업무를 지웠습니다.' })}>
                  댓글까지 모두 지우기
                </button>
              </span>
            ) : <button className="text-btn bad" onClick={() => setConfirming(true)}>업무 지우기</button>)}
          </div>
        </>
      )}
    </Modal>
  )
}

function ProjectModal({ project, onClose, onCreated }: { project?: Project; onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [archived, setArchived] = useState(Boolean(project?.archived))
  const save = useAction((data) => {
    if (!project) onCreated(data.id)
    onClose()
  })
  return (
    <Modal title={project ? '프로젝트 설정' : '새 프로젝트'} onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault()
        save.mutate(project
          ? { method: 'PATCH', path: `/projects/${project.id}`, body: { name, description, archived }, done: '프로젝트를 저장했습니다.' }
          : { method: 'POST', path: '/projects', body: { name, description }, done: '프로젝트를 만들었습니다.' })
      }}>
        <Field label="이름">{(id) => <input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="설명 (선택)">{(id) => <textarea id={id} rows={3} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        {project && (
          <label className="check">
            <input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
            프로젝트 보관하기
          </label>
        )}
        <div className="actions end"><button className="btn primary" disabled={save.isPending}>{project ? '저장' : '만들기'}</button></div>
      </form>
    </Modal>
  )
}
