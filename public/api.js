export const BACKUP_CODE_RE = /^td1:([^:\s]{3,64}):([A-Za-z0-9_-]{43})$/;

export function parseBackupCode(code) {
  const match = typeof code === 'string' && code.trim().match(BACKUP_CODE_RE);
  return match ? { userId: match[1], token: match[2] } : null;
}

export function formatBackupCode(userId, token) {
  return `td1:${userId}:${token}`;
}

export function readPref(key) {
  try { return localStorage.getItem('td.' + key); }
  catch { return null; }
}

export function savePref(key, value, onError) {
  try {
    if (value == null) localStorage.removeItem('td.' + key);
    else localStorage.setItem('td.' + key, value);
  } catch { onError?.('브라우저 저장소를 사용할 수 없어요.'); }
}

export async function apiRequest(path, data, { token, signal = AbortSignal.timeout(15000) } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1/' + path, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), result, { status: response.status });
  return result;
}

export function fetchLeaderboard(sort, token) {
  return apiRequest(`leaderboard?sort=${encodeURIComponent(sort)}&limit=20`, undefined, { token });
}

export async function probeAccount(userId, token) {
  const res = await fetch('/api/v1/terrarium', {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  return res.ok && data?.ok && data.userId === userId ? data : null;
}

export const API_ERRORS = {
  STALE_MEAL: '이미 처리된 먹이 요청입니다. 잔액을 갱신했어요.',
  NO_FOOD: '양분이 부족해요. 잠시 뒤 다시 시도해 주세요.',
  INVALID_TARGET: '생물의 레벨과 배치를 확인해 주세요.',
  NO_OPPONENT_IN_RANGE: '비슷한 전투력의 상대가 없어요.',
  SNAPSHOT_NOT_FOUND: '먼저 동기화해 주세요.',
  RAID_COOLDOWN: '다음 침공까지 기다려 주세요.',
  INSUFFICIENT_RESOURCES: '자원이 부족해요. 유닛 수나 레벨을 낮춰 주세요.',
  RATE_LIMITED: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  INVALID_BOARD: '배치를 확인해 주세요.',
  INVALID_NICKNAME: '닉네임은 한글·영문·숫자 2~12자로 정해 주세요. 운영자를 연상시키는 이름은 쓸 수 없어요.',
  NICKNAME_TAKEN: '이미 사용 중인 닉네임이에요.',
  NICKNAME_BLOCKED: '사용할 수 없는 닉네임이에요. 다른 이름을 골라 주세요.',
  NICKNAME_LOCKED: '운영 규칙에 따라 이 계정은 닉네임을 바꿀 수 없어요.',
};
