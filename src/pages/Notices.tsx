import { useState } from 'react'
import { Pin, Plus } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useSession } from '../App.tsx'
import { stamp, useAction, useApi } from '../lib.ts'
import type { Notice } from '../types.ts'
import { Empty, Field, Modal, PageHead, Panel, Pending } from '../ui.tsx'

export function Notices() {
  const { me } = useSession()
  const admin = me.role === 'admin'
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<Notice | 'new' | null>(null)
  const { data, error, refetch } = useApi<Notice[]>('/notices')
  const open = Number(params.get('id')) || null
  return (
    <>
      <PageHead title="공지">
        {admin && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={18} aria-hidden="true" />공지 쓰기</button>}
      </PageHead>
      <Panel>
        {!data ? <Pending error={error} retry={refetch} /> : data.length === 0 ? <Empty>등록된 공지가 없습니다.</Empty> : (
          <ul className="rows">
            {data.map((notice) => (
              <li key={notice.id} className="notice">
                <button className="row" aria-expanded={open === notice.id} onClick={() => setParams(open === notice.id ? {} : { id: String(notice.id) })}>
                  {notice.pinned === 1 && <Pin size={16} aria-label="고정된 공지" />}
                  <span className="grow"><strong>{notice.title}</strong><small>{notice.author}, {stamp(notice.created_at)}</small></span>
                </button>
                {open === notice.id && (
                  <div className="notice-body">
                    <p className="prose">{notice.body}</p>
                    {admin && <button className="text-btn" onClick={() => setEditing(notice)}>수정</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {editing && <NoticeModal notice={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function NoticeModal({ notice, onClose }: { notice?: Notice; onClose: () => void }) {
  const [form, setForm] = useState({ title: notice?.title ?? '', body: notice?.body ?? '', pinned: Boolean(notice?.pinned) })
  const [confirming, setConfirming] = useState(false)
  const save = useAction(onClose)
  return (
    <Modal title={notice ? '공지 수정' : '공지 쓰기'} onClose={onClose} wide>
      <form onSubmit={(event) => {
        event.preventDefault()
        save.mutate(notice
          ? { method: 'PATCH', path: `/notices/${notice.id}`, body: form, done: '공지를 저장했습니다.' }
          : { method: 'POST', path: '/notices', body: form, done: '공지를 올렸습니다.' })
      }}>
        <Field label="제목">{(id) => <input id={id} required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field>
        <Field label="내용">{(id) => <textarea id={id} rows={10} required maxLength={10000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}</Field>
        <label className="check">
          <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
          맨 위에 고정
        </label>
        {!notice && <p className="hint">공지를 올리면 모든 구성원에게 알림이 갑니다.</p>}
        <div className="actions end">
          {notice && (confirming ? (
            <button type="button" className="btn danger" disabled={save.isPending}
              onClick={() => save.mutate({ method: 'DELETE', path: `/notices/${notice.id}`, done: '공지를 지웠습니다.' })}>
              정말 지우기
            </button>
          ) : <button type="button" className="text-btn bad" onClick={() => setConfirming(true)}>공지 지우기</button>)}
          <button className="btn primary" disabled={save.isPending}>{notice ? '저장' : '올리기'}</button>
        </div>
      </form>
    </Modal>
  )
}
