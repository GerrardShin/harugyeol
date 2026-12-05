import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { weekday } from '../server/time.ts'
import { toast } from './toast.ts'
import type { LeaveType, Place, Priority, RequestKind, RequestStatus, TaskStatus } from './types.ts'

export { addDays, atKst, dateOf, mondayOf, weekday } from '../server/time.ts'

export const LEAVE_LABEL: Record<LeaveType, string> = {
  annual: '연차', am_half: '오전 반차', pm_half: '오후 반차', sick: '병가', family: '경조 휴가', official: '공가',
}
export const PLACE_LABEL: Record<Place, string> = { office: '사무실', remote: '재택', field: '외근' }
export const KIND_LABEL: Record<RequestKind, string> = {
  leave: '휴가', worktime: '근무 정정', expense: '지출', proposal: '품의',
}
export const STATUS_LABEL: Record<RequestStatus, string> = {
  pending: '결재 중', approved: '승인', rejected: '반려', canceled: '취소',
}
export const TASK_LABEL: Record<TaskStatus, string> = { todo: '할 일', doing: '진행 중', review: '확인 중', done: '완료' }
export const PRIORITY_LABEL: Record<Priority, string> = { low: '낮음', normal: '보통', high: '높음' }

// ───────────── 표시 형식 ─────────────

const KST = 'Asia/Seoul'
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: KST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const stampFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: KST, month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export const clock = (ms: number) => timeFormat.format(ms)
export const stamp = (ms: number) => stampFormat.format(ms)

export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest}분`
  return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`
}

export const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']

export function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number)
  return `${month}월 ${day}일 (${DAY_NAMES[weekday(date)]})`
}

export function dateRange(start: string, end: string): string {
  return start === end ? shortDate(start) : `${shortDate(start)} ~ ${shortDate(end)}`
}

export const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`

// ───────────── 서버 통신 ─────────────

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'x-requested-with': 'harugyeol', ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인해 주세요.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data?.error ?? '요청을 처리하지 못했습니다.')
  return data as T
}

export function useApi<T>(path: string | null, options: { refetchInterval?: number } = {}) {
  return useQuery<T, ApiError>({
    queryKey: [path],
    queryFn: () => request<T>('GET', path!),
    enabled: path !== null,
    placeholderData: keepPreviousData,
    ...options,
  })
}

export interface Action {
  method: 'POST' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  done?: string
}

/** 저장 요청을 보내고 화면의 데이터를 새로 불러온다. 실패하면 이유를 알려 준다. */
export function useAction<T = { id: number }>(onSuccess?: (data: T, action: Action) => void) {
  const client = useQueryClient()
  return useMutation<T, ApiError, Action>({
    mutationFn: ({ method, path, body }) => request<T>(method, path, body),
    onSuccess: async (data, action) => {
      if (action.done) toast(action.done)
      onSuccess?.(data, action)
      await client.invalidateQueries()
    },
    onError: async (error) => {
      toast(error.message, 'error')
      // 로그인이 끊겼거나 다른 사람이 먼저 처리했을 수 있으므로 최신 상태를 다시 불러온다.
      if ([401, 403, 404, 409].includes(error.status)) await client.invalidateQueries()
    },
  })
}
