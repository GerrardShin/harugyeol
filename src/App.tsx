import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Bell, CalendarDays, ChartNoAxesColumn, Clock, FileCheck, House, ListTodo, LogOut, Megaphone, Menu, Settings, Users, X,
} from 'lucide-react'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ChangePassword, Login, Setup } from './pages/Auth.tsx'
import { Approvals, ApprovalDetail } from './pages/Approvals.tsx'
import { Home } from './pages/Home.tsx'
import { InsightsPage } from './pages/Insights.tsx'
import { Leave } from './pages/Leave.tsx'
import { NewRequest } from './pages/NewRequest.tsx'
import { Notices } from './pages/Notices.tsx'
import { People } from './pages/People.tsx'
import { SettingsPage } from './pages/Settings.tsx'
import { Tasks } from './pages/Tasks.tsx'
import { Work } from './pages/Work.tsx'
import { stamp, useAction, useApi } from './lib.ts'
import type { AppState, Me, RequestRow } from './types.ts'
import { Avatar, Empty, Pending, Toasts } from './ui.tsx'

const SessionContext = createContext<{ me: Me; state: AppState } | null>(null)

export function useSession() {
  const session = useContext(SessionContext)
  if (!session) throw new Error('로그인한 화면에서만 쓸 수 있습니다.')
  return session
}

export function App() {
  const { data: state, error, refetch } = useApi<AppState>('/state')
  return (
    <>
      {!state ? <div className="gate"><Pending error={error} retry={refetch} /></div>
        : state.setupNeeded ? <Setup today={state.today} />
        : !state.user ? <Login company={state.company} demo={state.demo} />
        : state.user.must_change_pw ? <ChangePassword />
        : (
          <SessionContext value={{ me: state.user, state }}>
            <Shell key={state.user.id} />
          </SessionContext>
        )}
      <Toasts />
    </>
  )
}

function Shell() {
  const { me, state } = useSession()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const todo = useApi<RequestRow[]>('/requests?box=todo', { refetchInterval: 60_000 })
  const client = useQueryClient()
  const navigate = useNavigate()
  const logout = useAction(() => {
    // 다음에 로그인한 사람에게 앞사람의 데이터가 보이지 않게 모두 지운다.
    client.clear()
    navigate('/')
    window.location.reload()
  })

  useEffect(() => {
    setOpen(false)
    window.scrollTo(0, 0)
  }, [location.pathname])

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  const links = [
    { to: '/', label: '홈', icon: House },
    { to: '/work', label: '근무', icon: Clock },
    { to: '/leave', label: '휴가', icon: CalendarDays },
    { to: '/approvals', label: '결재', icon: FileCheck, count: todo.data?.length },
    { to: '/tasks', label: '업무', icon: ListTodo },
    { to: '/people', label: '구성원', icon: Users },
    { to: '/notices', label: '공지', icon: Megaphone },
    ...(me.canManage ? [{ to: '/insights', label: '인사이트', icon: ChartNoAxesColumn }] : []),
    { to: '/settings', label: '설정', icon: Settings },
  ]
  const link = ({ to, label, icon: Icon, count }: (typeof links)[number] & { count?: number }) => (
    <NavLink key={to} to={to} end={to === '/'}>
      <Icon size={19} aria-hidden="true" />
      <span>{label}</span>
      {count ? <span className="count">{count}<span className="sr-only">건</span></span> : null}
    </NavLink>
  )

  return (
    <div className="shell">
      <a className="skip" href="#main">본문으로 건너뛰기</a>
      <aside className={open ? 'side open' : 'side'} id="side-menu">
        <div className="side-top">
          <Link to="/" className="brand">
            <img src="/favicon.svg" alt="" width="30" height="30" />
            <span><strong>하루결</strong><small>{state.company}</small></span>
          </Link>
          <button className="icon-btn only-mobile" aria-label="메뉴 닫기" onClick={() => setOpen(false)}><X size={20} /></button>
        </div>
        <nav aria-label="전체 메뉴">{links.map(link)}</nav>
        <div className="side-user">
          <Avatar name={me.name} id={me.id} />
          <div><strong>{me.name}</strong><small>{me.title || '구성원'}</small></div>
          <button className="icon-btn" aria-label="로그아웃" title="로그아웃" onClick={() => logout.mutate({ method: 'POST', path: '/logout' })}>
            <LogOut size={18} />
          </button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}

      <div className="content">
        <div className="topbar">
          <button className="icon-btn only-mobile" aria-label="메뉴 열기" aria-expanded={open} aria-controls="side-menu" onClick={() => setOpen(true)}>
            <Menu size={22} />
          </button>
          <strong className="only-mobile">하루결</strong>
          {state.demo && <span className="demo-tag">체험용 데이터</span>}
          <Notifications />
        </div>
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/work" element={<Work />} />
            <Route path="/leave" element={<Leave />} />
            <Route path="/approvals" element={<Approvals />} />
            <Route path="/approvals/:id" element={<ApprovalDetail />} />
            <Route path="/new/:kind" element={<NewRequest key={location.key} />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/people" element={<People />} />
            <Route path="/notices" element={<Notices />} />
            {me.canManage && <Route path="/insights" element={<InsightsPage />} />}
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>

      <nav className="bottom-nav" aria-label="주요 메뉴">{links.slice(0, 5).map(link)}</nav>
    </div>
  )
}

interface NotificationData {
  unread: number
  items: { id: number; text: string; link: string; is_read: number; created_at: number }[]
}

function Notifications() {
  const { data } = useApi<NotificationData>('/notifications', { refetchInterval: 60_000 })
  const read = useAction()
  const popover = useRef<HTMLDivElement>(null)
  const unread = data?.unread ?? 0
  return (
    <div className="notifications">
      <button className="icon-btn" popoverTarget="notification-list" aria-label={unread > 0 ? `알림, 읽지 않음 ${unread}개` : '알림'}>
        <Bell size={20} />
        {unread > 0 && <span className="dot" />}
      </button>
      <div id="notification-list" className="pop" popover="auto" ref={popover}>
        <div className="panel-head">
          <h2>알림</h2>
          {unread > 0 && (
            <button className="text-btn" disabled={read.isPending} onClick={() => read.mutate({ method: 'POST', path: '/notifications/read' })}>
              모두 읽음
            </button>
          )}
        </div>
        {data?.items.length ? (
          <ul>
            {data.items.map((item) => (
              <li key={item.id} className={item.is_read ? '' : 'unread'}>
                <Link to={item.link} onClick={() => popover.current?.hidePopover()}>
                  <span>{item.text}</span>
                  <small>{stamp(item.created_at)}</small>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty>받은 알림이 없습니다.</Empty>}
      </div>
    </div>
  )
}
