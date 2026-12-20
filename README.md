# 테라리움 데몬 (Terrarium Daemon)

[웹에서 플레이](https://terrarium-daemon.qlqlf2226.workers.dev/) · [Unity 데스크톱 오버레이 설치와 조작](client-unity/TerrariumDaemon/README.md)

6×4 보드에 생물을 배치하고 다른 테라리움과 비동기 전투를 벌입니다. 웹 클라이언트와 서버는 `src/shared/battle.ts`의 전투 규칙과 `src/shared/units.ts`의 유닛 능력치·비용 계산을 공유합니다.

## 웹에서 플레이하고 설치하기

1. 처음에는 인터넷에 연결한 상태로 게임을 열고 게스트로 시작합니다.
2. 보드의 칸과 유닛을 탭하거나 클릭해 배치를 편집합니다. 생산자는 자원을 모으고, 수호자는 전열을 보호하며, 포식자는 공격을 담당합니다.
3. **동기화**로 배치를 서버에 저장한 뒤 **침공**을 선택합니다. 상대가 없으면 배치를 조정해 다시 동기화하세요.
4. **우편함**에서 침공 결과와 방어 기록을 확인하고 전투를 다시 보거나 보상을 수령합니다.

**역할 순환**은 빈칸 → 생산자 → 포식자 → 수호자 → 빈칸 순으로 바뀝니다. 우클릭으로 레벨을 1~10 사이에서 순환하거나 도구 모음에서 레벨 조정과 지우기를 선택하세요. 마지막 편집 2초 후와 접속 중 10분마다 자동으로 동기화합니다. **컴팩트 바**는 화면 아래에 작은 조작 패널을 표시합니다.

**앱 설치**를 누르거나 브라우저 메뉴에서 **홈 화면에 추가**를 선택하세요. iPhone과 iPad에서는 Safari의 공유 메뉴에서 **홈 화면에 추가**를 선택합니다. 설치한 PWA는 독립 창에서 열립니다.

게스트 ID와 토큰, 배치, 마지막 동기화 정보는 해당 사이트의 브라우저 저장소에 보관합니다. 사이트 데이터를 지우면 기존 게스트에 다시 접근할 수 없습니다. 인증이 만료되면 새 게스트로 연결하고 침공과 보상 수령은 자동으로 재시도하지 않습니다.

첫 온라인 방문에서 서비스 워커가 앱 화면, 스타일, 아이콘과 공유 모듈을 저장하면 오프라인에서도 기본 화면을 다시 열 수 있습니다. 온라인에서는 네트워크를 먼저 사용합니다. 게스트 인증, 동기화, 침공, 우편함과 보상 수령에는 연결이 필요합니다. `/api/*`와 `/health`는 캐시하지 않습니다. 접속하지 않은 동안의 자원은 다음 동기화 때 서버가 최대 24시간까지 정산합니다.

## 로컬 실행

Node.js 22 이상이 필요합니다. 웹에서 사용하는 `dist/shared` 모듈을 만들기 위해 처음 실행할 때와 공유 코드를 변경한 뒤에 빌드하세요.

```bash
npm ci
npm run build
npm run dev          # http://localhost:3001
# 빌드한 서버를 실행하려면 dev 대신 npm start
```

```bash
docker build -t terrarium-daemon .
docker run -p 3001:3001 -v td-data:/data terrarium-daemon
```

로컬 서버는 Hono와 SQLite(WAL)를 사용합니다. `PORT` 기본값은 3001이고 Docker의 `DB_PATH` 기본값은 `/data/terrarium_daemon.sqlite`입니다. 로컬에서 초기 봇 생성을 끄려면 `SEED_BOTS=false`를 설정합니다.

## Cloudflare Workers

Workers는 정적 파일을 `ASSETS`에서 제공하고 API와 상태 확인 요청을 전역 Durable Object인 `TerrariumDO`로 전달합니다. `DoTerrariumStore`는 이 객체의 SQLite 저장소에 게스트, 보드, 전투와 보상을 기록합니다. 바인딩과 마이그레이션은 `wrangler.jsonc`에 정의합니다.

```bash
npm run typecheck:cf
npm run cf:stage     # public과 빌드한 공유 모듈을 .wrangler-assets에 준비
npx wrangler dev     # 로컬 Workers 실행
```

배포 계정으로 Wrangler에 로그인한 뒤 아래 명령을 사용합니다. 두 명령 모두 정적 파일을 다시 준비합니다.

```bash
npm run cf:dry-run   # 업로드 없이 배포 번들 생성
npm run cf:deploy    # 실제 배포
```

### 일일 미션과 업적

일일 미션은 직접 침공, 보상 수령, 침공 승리를 각각 한 번씩 달성하면 완료됩니다. 매일 한국 시간 0시에 초기화합니다. 누적 업적은 첫 승리, 직접 침공 10회, 보상 수령 5회에 배지를 지급합니다. 배지는 추가 자원을 지급하지 않습니다.

진행도는 기능 적용 시점부터 게스트별로 서버에 저장하며 과거 기록은 소급하지 않습니다. 자동 침공과 방어는 침공·승리 실적에 포함하지 않습니다. 보상은 실제로 수령한 날에 집계합니다.

### 자동 침공

`src/server/scheduler.ts`는 마지막 자동 침공에서 6시간이 지난 플레이어를 찾습니다. 첫 자동 침공은 마지막 동기화 시각을 기준으로 합니다. 로컬 서버는 기본 1분마다(`AUTO_RAID_POLL_MS`), Workers는 매시 정각에 Cron Trigger로 대상을 확인합니다. 매칭 가능한 상대가 없으면 해당 차례를 건너뜁니다.

## 게스트 인증과 API

`POST /api/v1/auth/guest`에 빈 JSON 객체를 보내면 `userId`와 `token`이 발급됩니다. 이후 게임 요청에 `Authorization: Bearer <token>`을 포함하세요. 서버는 토큰 해시로 사용자를 확인하고 보드의 HP와 공격력을 역할과 레벨에 따라 다시 계산합니다.

| 메서드 | 경로 | 요청과 결과 |
| --- | --- | --- |
| GET | `/health` | 인증 없이 서버 상태와 시각 확인 |
| POST | `/api/v1/terrarium/sync` | `{ board }`로 배치 저장, 전투력과 자원 정산 결과 반환 |
| POST | `/api/v1/battles/raid` | `{}`로 전투력 ±15% 이내 상대를 찾고 없으면 ±30%까지 확대. 성공 시 동기화 응답과 동일하게 다음 침공까지 남은 초를 `raidCooldownSeconds`로 반환. 상대가 없으면 404, 대기 시간 중이면 429와 `Retry-After` 반환 |
| GET | `/api/v1/inbox/:userId` | 본인의 미수령 침공 보상과 최근 24시간 방어 기록 조회 |
| POST | `/api/v1/inbox/claim` | `{ battleId }`로 보상 수령. 중복 또는 대상이 없는 경우 409 반환 |

전투 기록에 양쪽 보드와 난수 시드를 함께 저장하므로 전투 후 배치가 달라져도 당시 전투를 재현할 수 있습니다.

## 게임 규칙 (MVP 수치, 조정 가능)
- **격자**: 6열×4행, 0열이 전열. 칸·id 중복, 범위 밖 배치는 400.
- **PRODUCER**: 분당 바이오매스 `4 + 3×레벨 합`, 포자 `1 + 0.5×레벨 합`.
- **PREDATOR**: 유지비로 분당 바이오매스 `레벨 합`만큼 차감(수입이 0 아래로는 내려가지 않음).
- **GUARDIAN**: 우선 공격 대상(도발), 받는 피해 20% 감소, 받은 피해의 25% 반사. 0~1열 배치 시 전투력 +10%.
- **전투**: mulberry32 시드 RNG, 최대 60틱, 시간 초과는 방어 성공. 유닛은 (x, y, id) 순으로 정렬해 배열 순서와 무관하게 같은 결과.
- **보상**: 승리 180 바이오매스 / 25 포자, 패배 45 / 5. 방어자 원본 자원은 변하지 않음(Zero-Griefing).

## Unity 클라이언트와 검증

[Unity 6 데스크톱 오버레이](client-unity/TerrariumDaemon/README.md)는 C#으로 옮긴 전투 엔진을 사용합니다. `npm run golden`으로 서버와 Unity의 전투 결과를 비교할 기준 데이터를 생성합니다.

```bash
npm run typecheck
npm test
./scripts/smoke.sh http://localhost:3001  # 새 로컬 DB에서 게스트 생성부터 중복 수령 거부까지 확인
```
