export type Place = 'office' | 'remote' | 'field'
export type LeaveType = 'annual' | 'am_half' | 'pm_half' | 'sick' | 'family' | 'official'
export type RequestKind = 'leave' | 'worktime' | 'expense' | 'proposal'
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'canceled'
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done'
export type Priority = 'low' | 'normal' | 'high'

export interface Me {
  id: number
  email: string
  name: string
  role: 'admin' | 'member'
  dept_id: number | null
  title: string
  phone: string
  hire_date: string
  must_change_pw: number
  isLead: boolean
  canManage: boolean
}

export interface AppState {
  setupNeeded: boolean
  demo: boolean
  company: string
  today: string
  user: Me | null
}

export interface WorkEntry {
  id: number
  user_id: number
  date: string
  start_at: number
  end_at: number | null
  place: Place
  source: 'clock' | 'corrected'
  breaks: { start_at: number; end_at: number | null }[]
  break_min: number
  state: 'working' | 'break' | 'done' | 'missing'
  worked_min: number
}

export interface WorkDay {
  date: string
  holiday: string | null
  leaves: LeaveType[]
  entries: WorkEntry[]
  worked_min: number
  break_short: boolean
}

export interface Week {
  monday: string
  sunday: string
  days: WorkDay[]
  total_min: number
  limit_min: number
}

export interface Balance {
  start: string
  end: string
  granted: number
  rule: string
  adjusted: number
  used: number
  pending: number
  remaining: number
}

export interface Adjustment {
  date: string
  days: number
  reason: string
}

export interface RequestRow {
  id: number
  kind: RequestKind
  title: string
  status: RequestStatus
  created_at: number
  decided_at: number | null
  requester_id: number
  requester: string
  waiting_for: string | null
}

export interface RequestDetail {
  id: number
  kind: RequestKind
  title: string
  status: RequestStatus
  created_at: number
  payload: Record<string, any>
  requester: { id: number; name: string; title: string }
  steps: {
    step_no: number
    status: 'waiting' | 'approved' | 'rejected'
    comment: string
    acted_at: number | null
    approver_id: number
    name: string
    title: string
  }[]
  cc: { id: number; name: string }[]
  canDecide: boolean
  canCancel: boolean
}

export interface Task {
  id: number
  project_id: number
  project_name: string
  title: string
  body: string
  status: TaskStatus
  priority: Priority
  assignee_id: number | null
  assignee: string | null
  due_date: string | null
  comments: number
}

export interface TaskDetail extends Omit<Task, 'comments'> {
  creator: string
  canDelete: boolean
  comments: { id: number; body: string; created_at: number; user_id: number; name: string }[]
}

export interface Project {
  id: number
  name: string
  description: string
  owner_id: number
  owner: string
  archived: number
  total: number
  done: number
}

export interface Department {
  id: number
  name: string
  parent_id: number | null
  lead_id: number | null
}

export interface Person {
  id: number
  name: string
  email: string
  title: string
  phone: string
  dept_id: number | null
  role: 'admin' | 'member'
  active: number
  presence: string | null
}

export interface PersonDetail extends Omit<Person, 'presence'> {
  path: string[]
  canSeeDetails: boolean
  hire_date?: string
  balance?: Balance
  adjustments?: Adjustment[]
}

export interface PeopleData {
  departments: Department[]
  people: Person[]
}

export interface Notice {
  id: number
  title: string
  body: string
  pinned: number
  author: string
  created_at: number
}

export interface HomeData {
  today: string
  week: Week
  live: WorkEntry | null
  missing: string[]
  balance: Balance
  approvals: RequestRow[]
  tasks: Task[]
  away: { id: number; name: string; dept: string | null; label: string; until: string }[]
  notices: Omit<Notice, 'body'>[]
  holidays: { date: string; name: string }[]
}

export interface TeamData {
  date: string
  holiday: string | null
  limit_min: number
  members: {
    id: number
    name: string
    title: string
    entries: WorkEntry[]
    week_min: number
    leaves: LeaveType[]
  }[]
}

export interface CalendarData {
  month: string
  from: string
  to: string
  holidays: Record<string, string>
  leaves: { user_id: number; name: string; start: string; end: string; label: string }[]
}

export interface Insights {
  weeks: number
  from: string
  to: string
  headcount: number
  average_min: number | null
  over: { id: number; name: string; monday: string; minutes: number }[]
  missing: { id: number; name: string; date: string }[]
  trend: { monday: string; minutes: number | null }[]
  departments: {
    id: number
    name: string
    headcount: number
    average_min: number | null
    leave_granted: number
    leave_used: number
  }[]
}
