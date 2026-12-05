import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Db } from './db.ts'
import { AppError, USER_COLUMNS } from './domain.ts'
import type { User } from './domain.ts'
import { DAY, MINUTE } from './time.ts'

export const SESSION_COOKIE = 'harugyeol_session'
export const SESSION_DAYS = 14

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, expected] = stored.split(':').map((part) => Buffer.from(part, 'hex'))
  return timingSafeEqual(await derive(password, salt), expected)
}

/** 헷갈리기 쉬운 글자(0, O, 1, l, I)를 뺀 임시 비밀번호 */
export function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let result = ''
  while (result.length < 12) {
    const byte = randomBytes(1)[0]
    if (byte < letters.length * 4) result += letters[byte % letters.length]
  }
  return result
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** DB에는 토큰의 해시만 저장한다. DB 파일이 유출돼도 로그인 상태를 훔칠 수 없다. */
export function createSession(db: Db, userId: number): string {
  const token = randomBytes(32).toString('base64url')
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now())
  db.run('INSERT INTO sessions VALUES (?, ?, ?)', hashToken(token), userId, Date.now() + SESSION_DAYS * DAY)
  return token
}

export function sessionUser(db: Db, token: string | undefined): User | null {
  if (!token) return null
  const columns = USER_COLUMNS.split(', ').map((column) => `u.${column}`).join(', ')
  return db.get<User>(
    `SELECT ${columns} FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    hashToken(token), Date.now(),
  ) ?? null
}

export function endSession(db: Db, token: string | undefined) {
  if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token))
}

/** 비밀번호를 계속 대입하는 것을 막는다. 같은 이메일로 5분 안에 8번 틀리면 잠시 막는다. */
export class LoginLimiter {
  private failures = new Map<string, number[]>()

  private recent(email: string) {
    return (this.failures.get(email) ?? []).filter((at) => Date.now() - at < 5 * MINUTE)
  }

  check(email: string) {
    if (this.recent(email).length >= 8) {
      throw new AppError(429, '로그인에 여러 번 실패했습니다. 5분 뒤에 다시 시도해 주세요.')
    }
  }

  fail(email: string) {
    if (this.failures.size > 5000) this.failures.clear()
    this.failures.set(email, [...this.recent(email), Date.now()])
  }

  reset(email: string) {
    this.failures.delete(email)
  }
}
