# Harugyeol (하루결)

**English** · [한국어](#한국어)

Internal work management site for small teams: attendance, leave, approvals and tasks in one place.
근무, 휴가, 결재, 업무를 한곳에서 관리하는 사내 업무 관리 사이트.

---

## English

Harugyeol keeps a company's **attendance, leave, approvals and tasks** in one web app. It runs on a single PC with
no external services, and its rules follow common Korean workplace practice (statutory annual leave, the 52-hour work week).

### Getting started

Requires Node.js 24 or later.

| What you want | How | Address | Data |
|---|---|---|---|
| Try it with a sample company | double-click `start-demo.cmd` | http://localhost:4310 | `data/demo.db` |
| Use it for your company | double-click `start.cmd` | http://localhost:4300 | `data/app.db` |

- In demo mode, the sign-in page lets you pick a member, team lead or admin account.
- Demo data is filled relative to the day it was created. To rebuild it for today, run `npm run demo -- --reset`.
- The first company run shows a page for creating the company name and the admin account.
- To stop the server, press `Ctrl+C` in the console window or close it.

### Features

| Menu | What you can do |
|---|---|
| Home | Clock in and out, record breaks, documents waiting for your approval, your tasks, who is on leave today, notices |
| Work | Weekly working hours, the 52-hour limit, short breaks, missing clock-outs and correction requests. Team leads also see their team |
| Leave | Automatic annual leave calculation, leave requests and cancellation, leave calendar |
| Approvals | Approve, reject or be copied on leave, attendance corrections, expenses and general requests |
| Tasks | Task boards per project with assignee, due date, priority and comments |
| People | Org chart and search. Admins manage members and departments, adjust leave and process resignations |
| Notices | Read notices. Admins write and pin them |
| Insights | For team leads and admins: working-hour trends, department comparison, 52-hour overruns and missing clock-outs |
| Settings | Theme, contact details, password. Admins set the company name, holidays and see the change log |

### Rules

#### Annual leave

- Calculated from the hire date. In the first year, 1 day per full month worked, up to 11 days. From one year on, 15 days, plus 1 day every 2 years, up to 25 days.
- Weekends and public holidays are not counted as leave days. Sick leave, family-event leave and official leave do not use annual leave.
- **The 80% attendance condition, fiscal-year basis, carry-over and leave pay are not calculated.** An admin must adjust leave where needed. Check that this matches your company rules before real use.

#### Working hours

- Work is recorded on the day you clock in, so work past midnight counts toward the clock-in day.
- If there is no clock-out 16 hours after clocking in, the day is treated as a missing clock-out and left out of working hours until it is corrected.
- Only breaks you record are subtracted. You are warned if a break is under 30 minutes for 4+ hours of work or under 60 minutes for 8+ hours.
- Going over 52 hours a week shows a warning but does not block clocking in. Overtime, night and holiday work are not calculated separately.

#### Approvals

- The server sets the approval line from the org chart. Leave and attendance corrections need 1 team lead; expenses and general requests need up to 2 approvers.
- A team lead's request goes to the next team lead up. If there is none, another admin approves it.
- Requests from the top team lead who is also an admin (usually the CEO), and requests with no other admin to approve them, are approved at once.
- Leave that has not started yet can be cancelled by the requester even after approval.

#### Who can see what

- Attendance records, hire dates and leave balances are visible only to the person, their team lead and admins.
- Other members see only "Leave", "Morning leave" or "Afternoon leave", not the leave type.
- Approval documents are visible only to the requester, approvers, people copied and admins.
- Projects and tasks can be seen and edited by every signed-in member.

#### Public holidays

Korean public holidays from October 2026 to December 2027 are included. Add later holidays, substitute holidays and
election days in **Settings > Holidays**.

### Letting others connect

At first, only the PC running Harugyeol can connect. To share it with your company:

1. Run `start.cmd` and create the admin account first. Without an account it cannot be opened to others.
2. Put an HTTPS proxy (Caddy, nginx, etc.) in front. The proxy must pass the original `Host` header. Without HTTPS, passwords travel unencrypted.
3. Set the environment variables and start it.

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Address to accept connections on. Use `0.0.0.0` if the proxy connects from another address or you use a domain |
| `PORT` | `4300` (demo `4310`) | Port |
| `COOKIE_SECURE` | none | `1` when using HTTPS |
| `DATA_DIR` | `data` | Folder where data is stored |

When running with `HOST=0.0.0.0`, use the firewall so that only the proxy can reach this port. Demo mode has public
passwords, so it cannot be opened to others.

### Backup

Stop the server, then copy the whole `data` folder. Copying only `app.db` while it runs can miss recent changes.

### Development

```
npm install
npm run dev:server   # demo API server (4310)
npm run dev:web      # front-end dev server (4320)
npm test             # rule and permission tests
npm run build        # type check and front-end build
```

After changing front-end code, run `npm run build` before checking it with `start.cmd`.

| Path | Contents |
|---|---|
| `server/domain.ts` | Leave, working hours, approval lines and permission rules |
| `server/app.ts` | API and input validation |
| `server/db.ts` | Table layout (Node's built-in SQLite) |
| `server/demo.ts` | Demo data |
| `src/pages/` | One screen per menu |
| `src/ui.tsx` | The day bar and shared UI parts |
| `src/styles.css` | Colors and shapes |

If `npm install` times out on a slow connection, raise the connection timeout in PowerShell and run it again:

```
$env:NODE_OPTIONS = '--network-family-autoselection-attempt-timeout=5000'
npm install
```

Stack: Node.js 24 (TypeScript run directly, Hono, built-in `node:sqlite`) · React 19 + Vite.

### License

[MIT](LICENSE)

---

## 한국어

근무, 휴가, 결재, 업무를 한곳에서 관리하는 사내 업무 관리 사이트입니다. 외부 서비스 없이 PC 한 대에서 돌아가고, 규칙은 한국 회사의 일반적인 기준(법정 연차, 주 52시간)을 따릅니다.

### 실행하기

Node.js 24 이상이 필요합니다.

| 하고 싶은 일 | 실행 방법 | 주소 | 데이터 |
|---|---|---|---|
| 가상 회사로 체험하기 | `start-demo.cmd` 두 번 클릭 | http://localhost:4310 | `data/demo.db` |
| 우리 회사에서 쓰기 | `start.cmd` 두 번 클릭 | http://localhost:4300 | `data/app.db` |

- 체험 모드에서는 로그인 화면에서 구성원, 팀장, 관리자 계정을 골라 들어갈 수 있습니다.
- 체험 데이터는 만든 날을 기준으로 채워집니다. 오늘 날짜에 맞춰 새로 만들려면 `npm run demo -- --reset`을 실행하세요.
- 회사용으로 처음 실행하면 회사 이름과 관리자 계정을 만드는 화면이 나옵니다.
- 서버를 끄려면 검은 창에서 `Ctrl+C`를 누르거나 창을 닫으세요.

### 기능

| 메뉴 | 할 수 있는 일 |
|---|---|
| 홈 | 출퇴근과 휴게 기록, 결재할 문서, 내 업무, 오늘 휴가인 사람, 공지 확인 |
| 근무 | 주간 근무시간, 주 52시간 한도, 휴게 부족, 퇴근 누락 확인과 정정 신청. 조직장은 팀 현황도 확인 |
| 휴가 | 연차 자동 계산, 휴가 신청과 취소, 휴가 달력 |
| 결재 | 휴가, 근무 정정, 지출, 품의의 승인과 반려, 참조 |
| 업무 | 프로젝트별 업무판, 담당자, 마감일, 우선순위, 댓글 |
| 구성원 | 조직도와 검색. 관리자는 구성원과 부서 관리, 연차 조정, 퇴사 처리 |
| 공지 | 공지 확인. 관리자는 작성과 고정 |
| 인사이트 | 조직장과 관리자용 근무시간 추이, 부서별 비교, 52시간 초과와 퇴근 누락 |
| 설정 | 화면 밝기, 연락처, 비밀번호. 관리자는 회사 이름, 휴일, 변경 이력 |

### 정해진 규칙

#### 연차

- 입사일을 기준으로 계산합니다. 1년 미만이면 한 달을 채울 때마다 1일씩 최대 11일, 1년 이상이면 15일이고 이후 2년마다 1일을 더해 최대 25일입니다.
- 주말과 공휴일은 휴가 일수에서 빠집니다. 병가, 경조 휴가, 공가는 연차에서 빠지지 않습니다.
- **출근율 80% 조건, 회계연도 기준, 이월, 수당은 계산하지 않습니다.** 필요하면 관리자가 연차를 조정해야 합니다. 실제로 쓰기 전에 취업규칙과 맞는지 확인하세요.

#### 근무

- 출근한 날짜를 기준으로 기록하므로, 자정을 넘긴 근무도 출근한 날에 들어갑니다.
- 출근한 지 16시간이 지나도 퇴근 기록이 없으면 퇴근 누락으로 보고, 정정될 때까지 근무시간에서 뺍니다.
- 휴게시간은 직접 기록한 만큼만 뺍니다. 4시간 이상 근무에 30분, 8시간 이상 근무에 60분보다 적게 쉬면 알려 줍니다.
- 주 52시간을 넘으면 경고하지만 출근을 막지는 않습니다. 연장, 야간, 휴일 근로를 나눠 계산하지 않습니다.

#### 결재

- 결재선은 조직도에 따라 서버가 정합니다. 휴가와 근무 정정은 조직장 1명, 지출과 품의는 최대 2명이 결재합니다.
- 조직장의 신청은 상위 조직장에게 갑니다. 상위 조직장이 없으면 다른 관리자가 결재합니다.
- 최상위 조직장이면서 관리자인 사람(보통 대표)의 신청과, 결재할 다른 관리자가 없는 신청은 바로 승인됩니다.
- 시작 전인 휴가는 승인된 뒤에도 신청자가 취소할 수 있습니다.

#### 볼 수 있는 범위

- 근무 기록, 입사일, 연차는 본인, 담당 조직장, 관리자만 볼 수 있습니다.
- 다른 구성원에게는 휴가 종류를 숨기고 '휴가', '오전 휴가', '오후 휴가'로만 보여 줍니다.
- 결재 문서는 신청자, 결재자, 참조자, 관리자만 볼 수 있습니다.
- 프로젝트와 업무는 로그인한 모든 구성원이 보고 고칠 수 있습니다.

#### 공휴일

2026년 10월부터 2027년 12월까지 들어 있습니다. 그 뒤의 공휴일과 임시공휴일, 선거일은 **설정 > 휴일**에서 추가하세요.

### 다른 사람도 접속하게 하려면

처음에는 실행한 PC에서만 접속할 수 있습니다. 회사 사람들이 함께 쓰려면 아래 순서로 준비하세요.

1. `start.cmd`로 실행해 관리자 계정을 먼저 만듭니다. 계정이 없으면 외부에 공개할 수 없습니다.
2. HTTPS를 처리하는 프록시(Caddy, nginx 등)를 앞에 둡니다. 프록시가 원래 `Host` 헤더를 그대로 넘겨야 합니다. HTTPS 없이 공개하면 비밀번호가 암호화되지 않습니다.
3. 환경 변수를 설정하고 실행합니다.

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `HOST` | `127.0.0.1` | 접속을 받을 주소. 프록시가 다른 주소에서 접속하거나 도메인을 쓰면 `0.0.0.0` |
| `PORT` | `4300` (체험 모드 `4310`) | 포트 번호 |
| `COOKIE_SECURE` | 없음 | HTTPS를 쓰면 `1` |
| `DATA_DIR` | `data` | 데이터를 저장할 폴더 |

`HOST=0.0.0.0`으로 실행할 때는 방화벽에서 프록시만 이 포트에 접속할 수 있게 막으세요. 체험 모드는 비밀번호가 공개돼 있어 외부에 열 수 없습니다.

### 백업

서버를 끈 뒤 `data` 폴더를 통째로 복사하세요. 켜져 있을 때 `app.db`만 복사하면 최근 내용이 빠질 수 있습니다.

### 개발

```
npm install
npm run dev:server   # 체험용 API 서버 (4310)
npm run dev:web      # 화면 개발 서버 (4320)
npm test             # 규칙과 권한 테스트
npm run build        # 타입 검사와 화면 빌드
```

화면 코드를 고친 뒤 `start.cmd`로 확인하려면 먼저 `npm run build`를 실행해야 합니다.

| 위치 | 내용 |
|---|---|
| `server/domain.ts` | 연차, 근무시간, 결재선, 권한 규칙 |
| `server/app.ts` | API와 입력 검사 |
| `server/db.ts` | 테이블 구조 (Node 내장 SQLite) |
| `server/demo.ts` | 체험용 데이터 |
| `src/pages/` | 메뉴별 화면 |
| `src/ui.tsx` | 하루 띠와 공통 화면 요소 |
| `src/styles.css` | 색과 모양 |

인터넷이 느린 곳에서 `npm install`이 시간 초과로 실패하면, PowerShell에서 아래처럼 연결 대기 시간을 늘린 뒤 다시 실행하세요.

```
$env:NODE_OPTIONS = '--network-family-autoselection-attempt-timeout=5000'
npm install
```

기술 스택: Node.js 24(TypeScript 직접 실행, Hono, 내장 `node:sqlite`) · React 19 + Vite.

### 라이선스

[MIT](LICENSE)
