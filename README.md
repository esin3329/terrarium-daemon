# 테라리움 데몬 (Terrarium Daemon) — 서버 MVP

기획서 5장 1~2주차 범위(결정론적 배틀 엔진 + Hono/SQLite API + Docker)를 구현한 단일 서버입니다.
Drive에 있던 `terrarium-daemon-mvp.zip` 골격을 출발점으로 삼았습니다.

## 실행
```bash
npm install
npm test            # Vitest 28개 (엔진 17 + API 11)
npm run typecheck
npm run dev         # http://localhost:3001

docker build -t terrarium-daemon .
docker run -p 3001:3001 -v td-data:/data terrarium-daemon
./scripts/smoke.sh http://localhost:3001   # 동기화 → 침공 → 우편함 → 수령 2회(두 번째 409)
```
환경 변수: `PORT`(기본 3001), `DB_PATH`(Docker 기본 `/data/terrarium_daemon.sqlite`).

## 구조
| 경로 | 내용 |
| --- | --- |
| `src/shared/battle.ts` | 클라이언트와 공유하는 순수 규칙: 6×4 보드 검증, 전투력, 오프라인 정산, 시드 기반 전투 |
| `src/shared/types.ts` | 공유 타입 |
| `src/server/db.ts` | SQLite(WAL) 스키마, 스냅샷 동기화, ±15% 매칭, 단일 트랜잭션 보상 수령 |
| `src/server/app.ts` | Hono 라우트 (`createApp({ db, now })` — 테스트에서 시계 주입) |
| `src/server/index.ts` | 서버 실행, 종료 시 DB 정리 |
| `test/` | Vitest 테스트 |

## API
| Method | Endpoint | Body / 응답 요점 |
| --- | --- | --- |
| GET | `/health` | `{ ok, time }` |
| POST | `/api/v1/terrarium/sync` | `{ userId, board }` → 직전 보드 기준 오프라인 정산(서버 시각, 24h 상한), 새 스냅샷·`powerRating` 저장 |
| POST | `/api/v1/battles/raid` | `{ userId }` → ±15% 범위 상대 매칭(가까운 10명 중 무작위), 전투 후 결과 저장. 범위 내 상대가 없으면 404 `NO_OPPONENT_IN_RANGE` |
| GET | `/api/v1/inbox/:userId` | `unclaimedBattles`(내 침공 보상) + `defenseReports`(24시간 내 내가 방어한 전투). 각 항목에 리플레이용 `rngSeed`와 양쪽 보드 |
| POST | `/api/v1/inbox/claim` | `{ userId, battleId }` → 한 트랜잭션에서 `UPDATE … SET reward_claimed=1 WHERE battle_id=? AND reward_claimed=0` 후 자원 가산. 중복 요청은 409 |

## 게임 규칙 (MVP 수치, 조정 가능)
- **격자**: 6열×4행, 0열이 전열. 칸·id 중복, 범위 밖 배치는 400.
- **PRODUCER**: 분당 바이오매스 `4 + 3×레벨 합`, 포자 `1 + 0.5×레벨 합`.
- **PREDATOR**: 유지비로 분당 바이오매스 `레벨 합`만큼 차감(수입이 0 아래로는 내려가지 않음).
- **GUARDIAN**: 우선 공격 대상(도발), 받는 피해 20% 감소, 받은 피해의 25% 반사. 0~1열 배치 시 전투력 +10%.
- **전투**: mulberry32 시드 RNG, 최대 60틱, 시간 초과는 방어 성공. 유닛은 (x, y, id) 순으로 정렬해 배열 순서와 무관하게 같은 결과.
- **보상**: 승리 180 바이오매스 / 25 포자, 패배 45 / 5. 방어자 원본 자원은 변하지 않음(Zero-Griefing).

## 클라이언트 (3주차, Unity)
`client-unity/TerrariumDaemon/`에 Unity 6용 데스크톱 오버레이 클라이언트가 있습니다. 설치와 조작은 그 폴더의 README를 보세요.
배틀 엔진은 C#으로 옮겼고, `npm run golden`이 만든 골든 데이터로 서버와 결과가 같은지 검사합니다.

## 기획서와 다른 점
- `async_battles`에 `attacker_board_json`, `defender_board_json` 두 열을 추가했습니다. 전투 뒤 상대가 배치를 바꿔도
  클라이언트가 시드만으로 같은 리플레이를 재현하려면 당시 보드가 필요하기 때문입니다(전투당 수백 바이트).
- 서버는 클라이언트가 보낸 유닛 능력치(hp/atk)를 범위 안에서 그대로 믿습니다. 능력치 계산을 서버로 옮기는 것이 다음 치트 방지 작업입니다.
- 6시간 주기 자동 정산 침공, 인증, 침공 쿨다운/레이트 리밋은 아직 없습니다. 현재는 요청 본문의 `userId`를 그대로 믿습니다.
