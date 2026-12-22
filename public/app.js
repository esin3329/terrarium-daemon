import {
  calculateOfflineYield, estimateOfflineYield, idleClockOrigin, computePowerRating, ENGINE_VERSION, GRID_COLS, GRID_ROWS, MAX_OFFLINE_SECONDS,
  FEED_REWARDS, FOOD_COST, PREDATOR_UPKEEP_BIOMASS_PER_LEVEL_MIN, resolveAsyncBattle, validateBoard,
} from './shared/battle.js';
import {
  createStarterBoard, createUnit, getBoardCost, getUnitTotalCost, hydrateBoard, MAX_UNIT_LEVEL, moveUnit, STARTER_BUDGET,
} from './shared/units.js';
import { isMuted, toggleMuted, playSfx } from './sfx.js';
import { battleReport, highlights } from './shared/report.js';
import { pixelCreature } from './pixel-creatures.js';
import { forestClimate } from './climate.js';
import { clearStage, deploy, finishStage, markHit, pauseStage, score, strike } from './battle-stage.js';
import { formName, portrait, renderHabitat, renderSoil, selectedRole, showPanel, tierOf } from './habitat.js';

const $ = id => document.getElementById(id);
const names = { PRODUCER: '생산자', PREDATOR: '육식동물', GUARDIAN: '초식동물' };
const roles = Object.keys(names);
const seconds = () => Math.floor(Date.now() / 1000);
const fmt = n => n.toLocaleString('ko-KR');
const signed = n => (n > 0 ? '+' : '') + fmt(n);
const status = message => { $('status').textContent = message; };

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function creatureSprite(role, level, combat = false) {
  const tier = tierOf(level);
  const wrap = node('span', undefined, 'sprite creature-art');
  wrap.setAttribute('aria-hidden', 'true');
  const img = node('img', undefined, 'creature-illustration');
  img.alt = '';
  img.decoding = 'async';
  img.loading = 'lazy';
  img.src = `assets/creatures/${role.toLowerCase()}_t${tier}.png`;
  // Keep the low-resolution sprite legible in narrow combat grids.
  const pixel = combat ? pixelCreature(role, tier) : portrait(role, level);
  pixel.classList.add('pixel-creature');
  wrap.append(pixel, img);
  return wrap;
}

function sprite(role) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + role);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('sprite', role);
  svg.append(use);
  return svg;
}

function read(key) {
  try { return localStorage.getItem('td.' + key); }
  catch { return null; }
}

function save(key, value) {
  try {
    if (value == null) localStorage.removeItem('td.' + key);
    else localStorage.setItem('td.' + key, value);
  } catch { status('브라우저 저장소를 사용할 수 없어요.'); }
}

function loadBoard(value) {
  try {
    const data = JSON.parse(value);
    if (data?.biomeId === 'moss-cave' && !validateBoard(data).length) return hydrateBoard(data);
  } catch { /* Invalid local data cannot be sent to the server. */ }
  return createStarterBoard();
}

let userId = read('userId');
let token = read('authToken');
let board = loadBoard(read('board'));
let boardRevision = 0;
let syncedRevision = -1;
let snapshot = null;
try {
  const cached = JSON.parse(read('snapshot'));
  if (token && cached?.userId === userId && cached.totals && !validateBoard(cached.board).length) {
    snapshot = cached;
  }
} catch { /* A fresh sync will restore the resource display. */ }
let totals = snapshot?.totals ?? STARTER_BUDGET;
let busy = false;
let reconnectPending = false;
let cooldown = 0;
let editTimer;
let selected = GRID_COLS;
let mode = 0;
let placing;
const MOVE = 4;
let moving = null;
let undoBoard;
let previewCell;
let inbox;
let rewards = true;

const guideSteps = [
  ['첫 배치', '칸을 선택해 역할을 바꿔 보세요. 자원이 부족하면 한 단계 되돌리세요. 기본 배치로 바로 침공해도 됩니다.', '배치 살펴보기', 'tools'],
  ['첫 침공', '침공을 누르면 배치가 저장되고 전투가 시작됩니다. 리플레이가 끝나면 전투 분석을 펼쳐 보세요.', '침공으로 이동', 'raid'],
  ['보상 수령', '승패와 관계없이 우편함의 보상 탭에서 받기를 누르세요. 받은 자원으로 유닛을 강화할 수 있어요.', '보상 보기', 'rewards'],
  ['안내 완료', '다음 침공 전까지 전투 분석에서 먼저 탈락한 유닛과 받은 피해를 확인해 보세요.', '리플레이로 이동', 'arena'],
];
let guideStep = Number(read('guide'));
function showGuide(step) {
  guideStep = step;
  const entry = guideSteps[step];
  $('guide').hidden = !entry;
  $('guide-open').hidden = !!entry;
  if (!entry) return;
  $('guide-title').textContent = (step < 3 ? `${step + 1}/3 · ` : '') + entry[0];
  $('guide-copy').textContent = entry[1];
  $('guide-go').textContent = entry[2];
  $('guide-close').textContent = step === 3 ? '마치기' : '건너뛰기';
}
function setGuide(step) {
  save('guide', String(step));
  showGuide(step);
}
function advanceGuide(step) {
  if (guideStep < step) setGuide(step);
}
$('guide-close').addEventListener('click', () => setGuide(4));
$('guide-open').addEventListener('click', () => setGuide(0));
$('guide-go').addEventListener('click', () => {
  showPanel(['editor', 'observe', 'mailbox', 'arena'][guideStep]);
  if (guideStep === 2) $('rewards').click();
  const target = $(guideSteps[guideStep][3]);
  target.scrollIntoView({ block: 'center' });
  (target.querySelector('button:enabled,select') ?? target).focus({ preventScroll: true });
});
showGuide(guideStep);

const missions = [
  ['raids', 1, '직접 침공하기'], ['claims', 1, '보상 받기'], ['wins', 1, '침공에서 승리하기'],
];
const badges = [
  ['wins', 1, '첫 승리 · 침공 승리'], ['raids', 10, '개척자 · 직접 침공'], ['claims', 5, '수집가 · 보상 수령'],
];
let resetTimer;
function renderGoals({ daily, lifetime, resetInSeconds }) {
  clearTimeout(resetTimer);
  function list(id, goals, counts) {
    const container = $(id);
    container.replaceChildren();
    let completed = 0;
    for (const [key, target, title] of goals) {
      const row = node('li');
      const value = Math.min(counts[key], target);
      const earned = value === target;
      if (earned) completed++;
      row.classList.toggle('earned', earned);
      const bar = node('progress');
      bar.max = target;
      bar.value = value;
      bar.setAttribute('aria-label', title);
      row.append(node('span', title), node('b', earned ? '✓ 달성' : `${value}/${target}`), bar);
      container.append(row);
    }
    return completed;
  }
  const done = list('daily', missions, daily);
  const unlocked = list('badges', badges, lifetime);
  $('goal-summary').textContent = `일일 미션 ${done}/${missions.length} · 업적 배지 ${unlocked}/${badges.length}`;
  $('goals').hidden = false;
  if (resetInSeconds > 0) {
    resetTimer = setTimeout(() => renderGoals({
      daily: { raids: 0, wins: 0, claims: 0 }, lifetime, resetInSeconds: 0,
    }), resetInSeconds * 1000);
  }
}

function showSettlement(y) {
  if (!y || y.elapsedSeconds < 60 || $('settlement').open) return;
  const minutes = Math.floor(y.elapsedSeconds / 60);
  const duration = minutes >= 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : minutes + '분';
  const cap = y.elapsedSeconds === MAX_OFFLINE_SECONDS ? ' · 최대 정산 시간 적용' : '';
  $('elapsed').textContent = `지난 ${duration} 방치 정산${cap}`;
  $('income').textContent = `바이오매스 +${fmt(y.biomassEarned)} · 포자 +${fmt(y.sporesEarned)}`;
  $('upkeep').textContent = `육식동물 유지비로 바이오매스 ${fmt(y.biomassUpkeep)} 차감 후 잔액에 반영했어요. (최대 24시간)`;
  $('settlement').showModal();
}

function persistSnapshot() {
  if (snapshot) save('snapshot', JSON.stringify({ ...snapshot, totals }));
}

function hud() {
  const saved = snapshot?.board ?? { units: [] };
  const idle = estimateOfflineYield(snapshot, Date.now());
  const nutrients = renderSoil(snapshot, idle?.elapsedSeconds ?? 0);
  const rates = calculateOfflineYield(board, 0, 120, snapshot?.care?.level);
  const upkeep = board.units.reduce((sum, u) => sum + (u.role === 'PREDATOR' ? u.level : 0), 0)
    * PREDATOR_UPKEEP_BIOMASS_PER_LEVEL_MIN;
  $('bio').textContent = fmt(totals.biomass);
  $('spores').textContent = fmt(totals.spores);
  $('power').textContent = fmt(computePowerRating(board));
  $('count').textContent = `유닛 ${board.units.length} / ${GRID_COLS * GRID_ROWS}`;
  $('net').textContent = `+${rates.biomassEarned / 2}/분 · 유지비 ${upkeep}/분`;
  $('rate').textContent = `+${rates.sporesEarned / 2}/분`;
  $('idle').textContent = idle
    ? `방치 예상 · 바이오매스 +${fmt(idle.biomassEarned)} · 포자 +${fmt(idle.sporesEarned)}`
    : '동기화 후 방치 수익을 예상할 수 있어요.';
  const before = getBoardCost(saved);
  function budget(candidate) {
    const after = getBoardCost(candidate);
    const bio = after.biomass - before.biomass;
    const spores = after.spores - before.spores;
    const missing = [];
    const b = bio - totals.biomass - (idle?.biomassEarned ?? 0);
    const s = spores - totals.spores - (idle?.sporesEarned ?? 0);
    if (b > 0) missing.push('바이오매스 ' + fmt(b));
    if (s > 0) missing.push('포자 ' + fmt(s));
    return { cost: `바이오매스 ${signed(bio)} / 포자 ${signed(spores)}`, shortage: missing.join(' · ') };
  }
  const current = budget(board);
  updateCare(budget, current, nutrients);
  $('cost').textContent = '비용 차이 · ' + current.cost;
  $('afford').textContent = current.shortage ? current.shortage + ' 부족' : '배치 가능';
  $('afford').classList.toggle('warning', !!current.shortage);
  $('undo').disabled = busy || !undoBoard;
  const next = previewCell == null ? null : plannedEdit(previewCell, mode);
  const estimate = next && budget(next.board);
  const preview = placing && board.units.length === GRID_COLS * GRID_ROWS ? '배치가 가득 찼어요. 역할 변경을 선택해 기존 칸을 바꾸세요.'
    : placing && !next ? names[placing] + ' 배치 · 빈칸을 누르거나 다른 도구를 골라 취소하세요.'
    : mode === MOVE ? (moving ? '목적지를 선택하세요. 다른 생물을 고르면 자리를 바꿔요. 같은 칸은 취소합니다.' : '이동할 생물을 선택하세요. 이동에는 자원이 들지 않아요.')
    : !next ? '도구를 고른 뒤 편집할 칸을 누르세요.'
    : !next.board.units.length ? '최소 한 유닛을 남겨 주세요.'
    : '편집 후 · ' + estimate.cost + (estimate.shortage ? '\n부족 · ' + estimate.shortage : '');
  if ($('preview').textContent !== preview) $('preview').textContent = preview;
  $('preview').classList.toggle('warning', !!estimate?.shortage);
  const left = Math.max(0, cooldown - seconds());
  $('raidLabel').textContent = left ? `침공 ${left}초` : '침공';
  $('raid').disabled = busy || !!left || !navigator.onLine;
  $('guest').textContent = userId || '게스트';
}

function drawCell(cell, unit, front, active = false, combat = false) {
  cell.replaceChildren();
  cell.className = 'cell';
  cell.classList.toggle('front', front);
  cell.classList.toggle('selected', active);
  if (!unit) {
    delete cell.dataset.tier;
    return;
  }
  cell.dataset.tier = String(tierOf(unit.level));
  cell.classList.add(unit.role);
  const bar = node('progress', undefined, 'hp-bar');
  bar.max = bar.value = unit.hp;
  bar.setAttribute('aria-label', 'HP');
  const label = names[unit.role][0];
  cell.append(creatureSprite(unit.role, unit.level, combat), node('small', `${label} Lv.${unit.level}`), bar);
}

const unitAt = i => board.units.find(u => u.y * GRID_COLS + u.x === i);
function renderBoard() {
  updateForest();
  renderHabitat(board, snapshot?.care?.level);
  chooseResident();
  for (const [i, cell] of Array.from($('board').children).entries()) {
    const u = unitAt(i);
    const label = u ? `${names[u.role]} Lv.${u.level} · HP ${u.hp} · ATK ${u.atk}` : '빈칸';
    cell.title = `${i % GRID_COLS + 1}열 ${Math.floor(i / GRID_COLS) + 1}행 · ${label}`;
    cell.setAttribute('aria-label', cell.title);
    drawCell(cell, u, i % GRID_COLS === 0, i === selected);
    cell.classList.toggle('moving', !!moving && u?.id === moving);
  }
  const u = unitAt(selected);
  $('unit').replaceChildren();
  if (u) {
    $('unit').append(creatureSprite(u.role, u.level), node('b', `${names[u.role]} Lv.${u.level}`),
      node('small', `HP ${u.hp} · ATK ${u.atk}`));
  } else $('unit').textContent = '빈칸';
  hud();
}

function chooseResident(id = $('individual').value) {
  const role = selectedRole();
  const select = $('individual');
  select.hidden = role === 'DECOMPOSER';
  select.replaceChildren();
  const group = board.units.filter(u => u.role === role).sort((a, b) => b.level - a.level);
  for (const u of group) {
    select.add(new Option(`${u.x + 1}열 ${u.y + 1}행 · ${formName(role, u.level)} Lv.${u.level}`, u.id));
  }
  if (group.some(u => u.id === id)) select.value = id;
  $('forms').replaceChildren(...[1, 4, 8].map(level => {
    const figure = node('figure');
    figure.append(portrait(role, level), node('figcaption', 'Lv.' + level + ' ' + formName(role, level)));
    return figure;
  }));
  $('care-result').textContent = '';
}

function careTarget() {
  return board.units.find(u => u.role === selectedRole() && u.id === $('individual').value);
}

function updateCare(budget, current, nutrients) {
  const role = selectedRole();
  const unit = careTarget();
  const level = unit?.level ?? snapshot?.care?.level ?? 1;
  const reward = FEED_REWARDS[role];
  const mature = level >= MAX_UNIT_LEVEL;
  const colony = role === 'DECOMPOSER';
  $('care-name').textContent = formName(role, level) + ' Lv.' + level;
  Array.from($('forms').children).forEach((el, i) => el.classList.toggle('current', i + 1 === tierOf(level)));
  $('feed').textContent = '먹이 주기 · 양분 ' + FOOD_COST;
  $('feed').disabled = busy || !navigator.onLine || !snapshot?.care || !!current.shortage ||
    nutrients < FOOD_COST || (colony ? mature : !unit);
  $('grow').hidden = colony;
  $('relocate').hidden = colony;
  $('relocate').disabled = busy || !unit;
  const hints = [colony ? (mature ? '최고 레벨' : '먹이 효과 · 분해자 레벨 +1') :
    `먹이 효과 · 바이오매스 +${reward.biomass} / 포자 +${reward.spores}`];
  let cost = '';
  let missing = '';
  if (unit) {
    const next = !mature && plannedEdit(unit.y * GRID_COLS + unit.x, 1);
    const shortage = next && budget(next.board).shortage;
    $('grow').disabled = busy || !navigator.onLine || !next || !!shortage;
    $('grow').textContent = mature ? '최고 레벨' : tierOf(level + 1) > tierOf(level) ? '진화' : '강화';
    if (next) {
      const from = getUnitTotalCost(role, level);
      const to = getUnitTotalCost(role, level + 1);
      cost = `강화 비용 · 바이오매스 ${to.biomass - from.biomass} / 포자 ${to.spores - from.spores}`;
      missing = shortage;
    }
  }
  $('upgrade-cost').textContent = cost;
  $('shortfall').textContent = missing ? '강화에 부족한 자원 · ' + missing : '';
  if (!navigator.onLine) hints.push('온라인에서 돌볼 수 있어요.');
  else if (current.shortage) hints.push('먼저 배치 비용을 확인해 주세요.');
  else if (nutrients < FOOD_COST) hints.push('양분 ' + (FOOD_COST - nutrients) + ' 부족');
  $('care-hint').textContent = hints.join(' · ');
}

for (const button of document.querySelectorAll('.resident')) {
  button.addEventListener('click', e => {
    const group = board.units.filter(u => u.role === selectedRole()).sort((a, b) => b.level - a.level);
    const index = e.target === button.children[1] ? 1 : 0;
    chooseResident(group[index]?.id ?? '');
    hud();
    $('care').scrollIntoView({ block: 'nearest' });
  });
}
$('individual').addEventListener('change', () => { $('care-result').textContent = ''; hud(); });
$('grow').addEventListener('click', () => {
  const unit = careTarget();
  if (!unit || unit.level >= MAX_UNIT_LEVEL) return;
  const next = plannedEdit(unit.y * GRID_COLS + unit.x, 1);
  change(next.board, next.sound);
  celebrateGrowth(unit.role);
  chooseResident(unitAt(unit.y * GRID_COLS + unit.x).id);
  hud();
  $('care-result').textContent = formName(unit.role, unit.level + 1) + ' Lv.' + (unit.level + 1) + ' · 저장 대기';
});
$('feed').addEventListener('click', () => {
  const role = selectedRole();
  const feed = { role, unitId: careTarget()?.id, revision: snapshot.care.revision };
  run(async () => {
    try {
      await sync(feed);
    } catch (error) {
      if (error.error === 'STALE_MEAL') await sync();
      throw error;
    }
    playSfx('upgrade');
    if (role === 'DECOMPOSER') celebrateGrowth(role);
    if (role === selectedRole()) {
      $('care-result').textContent = '먹이 주기 완료 · 양분 −' + FOOD_COST;
    }
  });
});

function scheduleSync() {
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    if (busy) scheduleSync();
    else run(sync);
  }, 2000);
}

function change(next, sound = 'place') {
  if (busy) return;
  if (validateBoard(next).length) {
    status('최소 한 유닛을 남겨 주세요.');
    renderBoard();
    return;
  }
  undoBoard = board;
  placing = null;
  moving = null;
  advanceGuide(1);
  board = next;
  boardRevision++;
  playSfx(sound);
  save('board', JSON.stringify(board));
  renderBoard();
  status($('afford').classList.contains('warning')
    ? $('afford').textContent + ' · 배치를 조정해 주세요.' : '배치 변경됨 · 2초 후 자동 동기화');
  scheduleSync();
}

function plannedEdit(i, action) {
  if (action === MOVE) return;
  const old = unitAt(i);
  if (placing && action === 0 && old) return;
  let level = old?.level ?? 1;
  let role = old?.role;
  if (action === 0) role = placing ?? roles[roles.indexOf(role) + 1];
  else if (!old) return;
  else if (action === 1) level = level % MAX_UNIT_LEVEL + 1;
  else if (action === 2) level = Math.max(1, level - 1);
  else role = undefined;
  const units = board.units.filter(u => u !== old);
  if (role) {
    const unit = createUnit(role, level, i % GRID_COLS, Math.floor(i / GRID_COLS), old?.id);
    // A moved resident can still own the original coordinate-based ID.
    const base = unit.id;
    for (let n = 1; units.some(u => u.id === unit.id); n++) unit.id = base + '-' + n;
    units.push(unit);
  }
  if (old && old.role === role && old.level === level) return;
  return { board: { ...board, units }, sound: action === 1 && level > old.level ? 'upgrade' : 'place' };
}

function edit(i, action) {
  if (busy || (placing && action !== 0)) return;
  selected = i;
  previewCell = null;
  if (action === MOVE) {
    if (moving == null) moving = unitAt(i)?.id ?? null;
    else {
      const next = moveUnit(board, moving, i % GRID_COLS, Math.floor(i / GRID_COLS));
      moving = null;
      if (next !== board) return change(next);
    }
    return renderBoard();
  }
  const next = plannedEdit(i, action);
  if (!next) return renderBoard();
  change(next.board, next.sound);
}

for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) {
  const cell = node('button');
  cell.setAttribute('aria-describedby', 'preview');
  for (const event of ['mouseenter', 'focus', 'mouseleave', 'blur']) {
    cell.addEventListener(event, () => {
      previewCell = event === 'mouseenter' || event === 'focus' ? i : null;
      hud();
    });
  }
  cell.addEventListener('click', () => edit(i, mode));
  cell.addEventListener('contextmenu', e => { e.preventDefault(); edit(i, 1); });
  $('board').append(cell);
}
Array.from($('tools').children).forEach((button, index) => {
  button.addEventListener('click', () => {
    $('tools').children[mode].setAttribute('aria-pressed', 'false');
    placing = null;
    mode = index;
    moving = null;
    button.setAttribute('aria-pressed', 'true');
    renderBoard();
  });
});
$('population').addEventListener('click', event => {
  const tile = event.target.closest('button[data-empty=true]');
  if (!tile || !roles.includes(tile.dataset.kind)) return;
  const role = tile.dataset.kind;
  showPanel('editor');
  $('tools').firstElementChild.click();
  placing = role;
  hud();
});
document.addEventListener('panelchange', () => {
  placing = null;
  moving = null;
  previewCell = null;
  if (!$('editor').hidden) renderBoard();
  else hud();
});
$('relocate').addEventListener('click', () => {
  const unit = careTarget();
  if (!unit || busy) return;
  showPanel('editor');
  $('tools').children[MOVE].click();
  selected = unit.y * GRID_COLS + unit.x;
  moving = unit.id;
  renderBoard();
  $('board').children[selected].focus();
});
$('finish-edit').addEventListener('click', () => showPanel('observe'));
$('reset').addEventListener('click', () => change(createStarterBoard()));
$('undo').addEventListener('click', () => {
  if (!undoBoard || busy) return;
  change(undoBoard);
  undoBoard = null;
  hud();
});

async function request(path, data) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1/' + path, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), result, { status: response.status });
  if (result.progress) renderGoals(result.progress);
  return result;
}

async function authenticate() {
  if (token && userId) return;
  let guest;
  try { guest = await request('auth/guest', userId ? { userId } : {}); }
  catch (e) {
    if (e.status !== 409 || e.error !== 'USER_ALREADY_EXISTS') throw e;
    guest = await request('auth/guest', {});
  }
  userId = guest.userId;
  token = guest.token;
  save('userId', userId);
  save('authToken', token);
  hud();
}

const errors = {
  STALE_MEAL: '이미 처리된 먹이 요청입니다. 잔액을 갱신했어요.',
  NO_FOOD: '양분이 부족해요. 잠시 뒤 다시 시도해 주세요.',
  INVALID_TARGET: '생물의 레벨과 배치를 확인해 주세요.',
  NO_OPPONENT_IN_RANGE: '비슷한 전투력의 상대가 없어요.',
  SNAPSHOT_NOT_FOUND: '먼저 동기화해 주세요.',
  RAID_COOLDOWN: '다음 침공까지 기다려 주세요.',
  INSUFFICIENT_RESOURCES: '자원이 부족해요. 유닛 수나 레벨을 낮춰 주세요.',
  RATE_LIMITED: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  INVALID_BOARD: '배치를 확인해 주세요.',
};

function controls() {
  $('connection').textContent = navigator.onLine ? '온라인' : '오프라인';
  $('connection').classList.toggle('warning', !navigator.onLine);
  for (const button of document.querySelectorAll('#sync,#inbox,#all,.claim')) {
    button.disabled = busy || !navigator.onLine;
  }
  for (const button of document.querySelectorAll('#board button,#reset')) {
    button.disabled = busy;
  }
  hud();
}

async function run(action) {
  if (busy) return;
  if (!navigator.onLine) return status('오프라인 · 연결되면 배치를 동기화합니다.');
  busy = true;
  controls();
  try {
    await authenticate();
    await action();
  } catch (e) {
    if (e.status === 401 && e.error === 'UNAUTHORIZED') {
      clearTimeout(editTimer);
      token = inbox = snapshot = null;
      $('receipt').hidden = true;
      clearTimeout(resetTimer);
      $('goals').hidden = true;
      undoBoard = null;
      syncedRevision = -1;
      cooldown = 0;
      totals = STARTER_BUDGET;
      save('authToken', null);
      save('snapshot', null);
      renderInbox();
      clearReplay();
      try {
        await authenticate();
        status('인증 만료 · 새 게스트로 연결했어요. 다시 시도해 주세요.');
      } catch { status('인증 만료 · 다시 연결해 주세요.'); }
    } else {
      if (e.status === 429 && e.error === 'RAID_COOLDOWN') updateCooldown(e.retryAfterSeconds);
      status(errors[e.error] ?? '요청을 완료하지 못했어요. 연결을 확인해 주세요.');
    }
  } finally {
    busy = false;
    controls();
    if (reconnectPending) {
      reconnectPending = false;
      if (navigator.onLine) connect();
    }
  }
}

function updateCooldown(remaining) {
  if (!Number.isInteger(remaining) || remaining < 0) return;
  cooldown = seconds() + remaining;
  hud();
}

async function sync(feed) {
  clearTimeout(editTimer);
  if (validateBoard(board).length) throw new Error('INVALID_BOARD');
  const revision = boardRevision;
  const started = performance.now();
  const result = await request('terrarium/sync', { board, feed });
  const receivedAtMs = Date.now();
  const idleOriginMs = idleClockOrigin(receivedAtMs, performance.now() - started, result.syncedAt, result.syncedAtMs);
  updateCooldown(result.raidCooldownSeconds);
  syncedRevision = revision;
  totals = result.totals;
  snapshot = { userId, board: result.board, soil: result.soil, care: result.care,
    syncedAt: result.syncedAt, receivedAtMs, idleOriginMs };
  persistSnapshot();
  scheduleHud();
  if (revision === boardRevision) {
    board = result.board;
    save('board', JSON.stringify(board));
    const y = result.offlineYield;
    status(y.elapsedSeconds >= 60
      ? `방치 정산 · 바이오매스 +${y.biomassEarned} · 포자 +${y.sporesEarned}` : '동기화 완료');
    renderBoard();
  }
  return result.offlineYield;
}

async function loadInbox() {
  inbox = await request('inbox/' + encodeURIComponent(userId));
  renderInbox();
}

async function raid() {
  const revision = boardRevision;
  if (syncedRevision !== revision) await sync();
  if (cooldown > seconds()) return status(errors.RAID_COOLDOWN);
  if (boardRevision !== revision) {
    status('배치가 변경되어 침공을 취소했어요. 다시 시도해 주세요.');
    return;
  }
  const result = await request('battles/raid', {});
  advanceGuide(2);
  updateCooldown(result.raidCooldownSeconds);
  status(`침공 ${result.outcome.winnerSide === 'ATTACKER' ? '성공' : '실패'} · 상대 전투력 ${result.defenderPower}`);
  rewards = true;
  await loadInbox();
  const battle = inbox.unclaimedBattles.find(b => b.battleId === result.battleId);
  if (battle) play(battle);
}

async function claim(battles) {
  let received = 0;
  let biomass = 0;
  let spores = 0;
  const receipt = $('receipt');
  receipt.hidden = true;
  let stale = false;
  for (const { battleId } of battles) {
    try {
      const result = await request('inbox/claim', { battleId });
      totals = result.totals;
      persistSnapshot();
      received++;
      advanceGuide(3);
      biomass += result.biomass;
      spores += result.spores;
      receipt.replaceChildren(node('strong', `최근 수령 · ${received}건`),
        node('span', `바이오매스 +${fmt(biomass)} · 포자 +${fmt(spores)}`));
      if ($('collect').dataset.battle === String(battleId)) {
        $('collected').textContent = '바이오매스 +' + fmt(result.biomass) + ' · 포자 +' + fmt(result.spores) + ' 수령 완료';
      }
      receipt.hidden = false;
      hud();
      if (received === 1) playSfx('claim');
    } catch (e) {
      if (e.status !== 409 || e.error !== 'ALREADY_CLAIMED_OR_NOT_FOUND') throw e;
      stale = true;
      if ($('collect').dataset.battle === String(battleId)) $('collected').textContent = '이미 수령한 보상입니다.';
    }
    inbox.unclaimedBattles = inbox.unclaimedBattles.filter(b => b.battleId !== battleId);
    renderInbox();
  }
  await loadInbox();
  // Sync also writes the board. Never submit pending edits just to refresh balances.
  if (stale && syncedRevision === boardRevision) await sync();
  status(received ? `보상 ${received}건 수령 완료` : '이미 받은 보상이에요.');
}

function pendingReward() {
  return inbox?.unclaimedBattles.find(b => b.battleId === $('collect').dataset.battle);
}

function updateReward() {
  const reward = pendingReward()?.reward;
  $('collect').hidden = !reward;
  $('collect').disabled = busy || !navigator.onLine;
  if (reward) $('collect').textContent = '보상 받기 · 바이오매스 +' + reward.biomass + ' / 포자 +' + reward.spores;
}

$('adjust').addEventListener('click', () => {
  showPanel('editor');
  $('tools').children[MOVE].click();
});
$('collect').addEventListener('click', () => {
  const battle = pendingReward();
  if (battle) run(() => claim([battle]));
});

function renderInbox() {
  updateReward();
  $('inbox').classList.toggle('unread', !!inbox?.unclaimedBattles.length);
  $('rewards').textContent = `보상 (${inbox?.unclaimedBattles.length ?? 0})`;
  $('defenses').textContent = `방어 (${inbox?.defenseReports.length ?? 0})`;
  $('rewards').setAttribute('aria-pressed', String(rewards));
  $('defenses').setAttribute('aria-pressed', String(!rewards));
  const list = (rewards ? inbox?.unclaimedBattles : inbox?.defenseReports) ?? [];
  $('all').hidden = !rewards || !list.length;
  $('rows').replaceChildren();
  if (!list.length) {
    const empty = node('div', undefined, 'empty');
    empty.append(sprite('mail'), rewards ? '받을 보상이 없어요.' : '최근 24시간 동안 방어 기록이 없어요.');
    $('rows').append(empty);
  }
  for (const b of list) {
    const row = node('div', undefined, 'line row');
    const win = b.winnerSide === (rewards ? 'ATTACKER' : 'DEFENDER');
    const info = node('div', `${win ? '승리' : '패배'} · ${rewards ? b.defenderId : b.attackerId}`);
    info.append(node('small', rewards ? `바이오매스 +${b.reward.biomass} · 포자 +${b.reward.spores}`
      : new Date(b.createdAt * 1000).toLocaleString('ko-KR')));
    const view = node('button', '보기');
    view.addEventListener('click', () => play(b));
    row.append(info, view);
    if (rewards) {
      const take = node('button', '받기', 'claim');
      take.disabled = busy || !navigator.onLine;
      take.addEventListener('click', () => run(() => claim([b])));
      row.append(take);
    }
    $('rows').append(row);
  }
}
let frame;
function team(element, teamBoard, mirror) {
  const cells = new Map();
  element.replaceChildren();
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const x = mirror ? GRID_COLS - 1 - col : col;
      const unit = teamBoard?.units.find(u => u.x === x && u.y === y);
      const cell = node('div');
      drawCell(cell, unit, x === 0, false, true);
      element.append(cell);
      if (unit) cells.set(unit.id, { cell, bar: cell.querySelector('progress'), name: names[unit.role] });
    }
  }
  return cells;
}

function clearReplay() {
  clearStage();
  $('pause').disabled = true;
  $('pause').textContent = '일시정지';
  $('pause').onclick = null;
  $('verdict').hidden = true;
  $('result-actions').hidden = true;
  delete $('collect').dataset.battle;
  $('collected').textContent = '';
  $('report').hidden = true;
  $('report').open = false;
  $('stats').replaceChildren();
  cancelAnimationFrame(frame);
  team($('attack'), null, true);
  team($('defend'), null, false);
  $('timeline').value = 0;
  $('parity').textContent = '';
  $('log').textContent = '침공하거나 우편함에서 전투를 선택하세요.';
  $('again').disabled = $('skip').disabled = true;
  $('again').onclick = $('skip').onclick = null;
}

function spawnFx(cell, kind, text) {
  for (const old of cell.querySelectorAll('.fx-overlay,.dmg-pop')) old.remove();
  const overlay = node('img', undefined, 'fx-overlay fx-' + kind);
  overlay.src = 'assets/fx/fx_' + kind + '.png';
  overlay.alt = '';
  const popup = node('span', text, kind === 'reflect' ? 'dmg-pop reflect-pop' : 'dmg-pop');
  for (const el of [overlay, popup]) {
    el.setAttribute('aria-hidden', 'true');
    const fallback = setTimeout(() => el.remove(), 700);
    el.addEventListener('animationend', () => {
      clearTimeout(fallback);
      el.remove();
    }, { once: true });
    cell.append(el);
  }
}

function showReport(battle, outcome) {
  const teams = battleReport(battle.attackerBoard, battle.defenderBoard, outcome.log);
  const mine = battle.attackerId === userId ? 'ATTACKER' : 'DEFENDER';
  const reason = !outcome.attackerSurvivors && !outcome.defenderSurvivors ? '동시 전멸 · 방어 승리'
    : outcome.attackerSurvivors && outcome.defenderSurvivors ? '턴 제한 도달 · 방어 승리'
    : outcome.attackerSurvivors ? '방어 진영 전멸' : '공격 진영 전멸';
  const { mvp, blocker, firstLoss } = highlights(teams[mine]);
  const label = ({ unit }) => formName(unit.role, unit.level) + ' (' + (unit.x + 1) + '열 ' + (unit.y + 1) + '행)';
  const summary = node('div', undefined, 'highlights');
  summary.append(node('b', reason));
  if (mvp.dealt) summary.append(node('div', 'MVP · ' + label(mvp) + ' · 준 피해 ' + mvp.dealt));
  if (blocker.blocked) summary.append(node('div', '최다 방어 · ' + label(blocker) + ' · 피해 ' + blocker.blocked + ' 차단'));
  if (firstLoss) summary.append(node('div', firstLoss.fellAt + '턴 첫 탈락 · ' + label(firstLoss)));
  const timeout = outcome.attackerSurvivors && outcome.defenderSurvivors;
  const hasGuardian = [...teams[mine].values()].some(row => row.unit.role === 'GUARDIAN');
  const tip = timeout && mine === 'ATTACKER' ? '시간 안에 처치하려면 후열에 육식동물을 추가하거나 강화해 보세요.'
    : !hasGuardian ? '공격을 먼저 받아 줄 초식동물을 배치해 보세요.'
    : firstLoss?.unit.role === 'GUARDIAN' ? '먼저 쓰러진 초식동물을 강화해 후열을 더 오래 지켜 보세요.'
    : '초식동물이 쓰러진 뒤에는 앞열부터 공격받아요. 생산자를 뒤쪽으로 옮겨 보세요.';
  summary.append(node('small', '배치 팁 · ' + tip));
  $('verdict').append(summary);
  $('report').querySelector('summary').textContent = '전투 분석 · ' + reason;
  for (const side of [mine, mine === 'ATTACKER' ? 'DEFENDER' : 'ATTACKER']) {
    const rows = [...teams[side].values()];
    const table = node('table');
    const label = side === mine ? '내 진영' : '상대 진영';
    table.createCaption().textContent = `${label} · 생존 ${rows.filter(r => r.hp).length}/${rows.length} · 총 피해 ${rows.reduce((n, r) => n + r.dealt, 0)}`;
    const header = table.createTHead().insertRow();
    for (const title of ['유닛 (열,행)', '준 피해', '받은 피해', '전투 종료']) header.append(node('th', title));
    const body = table.createTBody();
    for (const { unit, dealt, taken, fellAt } of rows) {
      const row = body.insertRow();
      row.append(node('th', `${names[unit.role]} (${unit.x + 1},${unit.y + 1})`),
        node('td', dealt), node('td', taken), node('td', fellAt ? fellAt + '턴 탈락' : '생존'));
    }
    $('stats').append(table);
  }
  $('stats').append(node('small', '실제로 감소한 HP 기준입니다. 반사 피해는 초식동물이 준 피해에 포함됩니다.'));
  $('report').hidden = false;
}

function play(battle) {
  clearReplay();
  const { attackerBoard, defenderBoard, rngSeed } = battle;
  const outcome = resolveAsyncBattle(attackerBoard, defenderBoard, rngSeed, true);
  const match = outcome.winnerSide === battle.winnerSide;
  $('parity').textContent = `엔진 v${ENGINE_VERSION} ${match ? '일치 ✓' : '불일치'}`;
  $('parity').classList.toggle('warning', !match);
  const attack = team($('attack'), attackerBoard, true);
  const defense = team($('defend'), defenderBoard, false);
  deploy('left', attackerBoard, attack, battle.attackerId === userId);
  deploy('right', defenderBoard, defense, battle.defenderId === userId);
  $('turn').textContent = '준비';
  $('pause').disabled = false;
  const log = $('log');
  log.replaceChildren(node('div', `${battle.attackerId} → ${battle.defenderId}`));
  const steps = outcome.log;
  $('timeline').max = steps.length;
  $('skip').disabled = $('again').disabled = false;
  let elapsed = 0;
  let paused = false;
  let previous = performance.now();
  let index = 0;

  function advance(end, skipping = false) {
    const startIndex = index;
    const animated = !skipping && end - startIndex <= 2 && !$('arena').hidden;
    const moving = animated && !$('habitat').classList.contains('still');
    while (index < end) {
      const step = steps[index++];
      const attacking = step.actorSide === 'ATTACKER';
      const actor = (attacking ? attack : defense).get(step.actorId);
      const target = (attacking ? defense : attack).get(step.targetId);
      if (animated) {
        playSfx('attack');
        if (step.reflected > 0) playSfx('reflect');
      }
      if (moving) {
        strike(actor, target, false, Number($('speed').value));
        spawnFx(target.fighter, 'slash', '-' + step.damage);
        if (step.reflected > 0) {
          strike(target, actor, true, Number($('speed').value));
          spawnFx(actor.fighter, 'reflect', '반사 -' + step.reflected);
        }
      }
      actor.bar.value = step.actorRemainingHp;
      target.bar.value = step.targetRemainingHp;
      markHit(actor);
      markHit(target);
      if (index === end) {
        for (const el of $('arena').querySelectorAll('.actor,.target')) el.classList.remove('actor', 'target');
        if (!skipping) {
          for (const el of [actor.cell, actor.fighter]) el.classList.add('actor');
          for (const el of [target.cell, target.fighter]) el.classList.add('target');
        }
        $('turn').textContent = step.tick + '턴';
        $('battle-call').textContent = `${actor.name} → ${target.name}  −${step.damage}` +
          (step.reflected ? ' · 반사 −' + step.reflected : '');
        score('left', attack);
        score('right', defense);
      }
      if (!actor.bar.value) actor.cell.classList.add('dead');
      if (!target.bar.value) target.cell.classList.add('dead');
      const entry = node('div', `${step.tick}턴 · ${attacking ? '공격' : '방어'} ${actor.name} → ${target.name} -${step.damage}`);
      if (step.reflected) entry.append(node('b', ` 반사 -${step.reflected}`, 'reflect'));
      if (!step.targetRemainingHp || !step.actorRemainingHp) {
        const fallen = [];
        if (!step.targetRemainingHp) fallen.push((attacking ? '방어 ' : '공격 ') + target.name);
        if (!step.actorRemainingHp) fallen.push((attacking ? '공격 ' : '방어 ') + actor.name);
        entry.append(node('b', ' · ' + fallen.join(', ') + ' 탈락', 'knockout'));
      }
      log.append(entry);
    }
    $('timeline').value = index;
    if (index === steps.length) {
      const attacking = battle.attackerId === userId;
      const viewerWon = battle.winnerSide === (attacking ? 'ATTACKER' : 'DEFENDER');
      const verdict = $('verdict');
      verdict.classList.toggle('loss', !viewerWon);
      const title = (attacking ? '침공 ' : '방어 ') + (viewerWon ? '승리' : '패배');
      verdict.replaceChildren(node('strong', title),
        node('span', match ? `${outcome.totalTicks}턴 · 내 진영 ${attacking ? outcome.attackerSurvivors : outcome.defenderSurvivors}명 생존` : '서버 판정'));
      if (match) showReport(battle, outcome);
      verdict.hidden = false;
      $('result-actions').hidden = false;
      if (attacking) $('collect').dataset.battle = battle.battleId;
      updateReward();
      if (!$('arena').hidden) $('result-actions').scrollIntoView({ block: 'nearest' });
      playSfx(viewerWon ? 'win' : 'loss');
      log.append(node('b', match ? `${outcome.winnerSide === 'ATTACKER' ? '공격' : '방어'} 진영 승리 · ${outcome.totalTicks}턴` : '리플레이와 서버 판정이 다릅니다.'));
      finishStage(title, battle.winnerSide);
      $('pause').textContent = '일시정지';
      $('pause').disabled = $('skip').disabled = true;
    }
    log.scrollTop = log.scrollHeight;
  }

  function animate(now) {
    elapsed += (now - previous) * Number($('speed').value);
    previous = now;
    const end = Math.min(steps.length, Math.floor(elapsed * steps.length / 30000));
    if (end > index) advance(end);
    if (index < steps.length) frame = requestAnimationFrame(animate);
  }
  $('pause').onclick = () => {
    paused = !paused;
    $('pause').textContent = paused ? '계속' : '일시정지';
    pauseStage(paused);
    if (paused) cancelAnimationFrame(frame);
    else {
      previous = performance.now();
      frame = requestAnimationFrame(animate);
    }
  };
  $('skip').onclick = () => { cancelAnimationFrame(frame); advance(steps.length, true); };
  $('again').onclick = () => play(battle);
  frame = requestAnimationFrame(animate);
  showPanel('arena');
}

// Leave the replay at the current turn when the user moves away.
function pauseAway() {
  if (($('arena').hidden || document.hidden) && !$('pause').disabled &&
      !$('battlefield').classList.contains('paused')) $('pause').click();
}
document.addEventListener('panelchange', pauseAway);
document.addEventListener('visibilitychange', pauseAway);

$('sync').addEventListener('click', () => run(sync));
$('raid').addEventListener('click', () => run(raid));
$('inbox').addEventListener('click', () => run(async () => {
  await loadInbox();
  status('우편함 업데이트 완료');
}));
$('all').addEventListener('click', () => run(() => claim(inbox.unclaimedBattles)));
$('rewards').addEventListener('click', () => { rewards = true; renderInbox(); });
$('defenses').addEventListener('click', () => { rewards = false; renderInbox(); });
function syncMuteButton() {
  const button = $('mute');
  const muted = isMuted();
  button.setAttribute('aria-pressed', String(muted));
  button.querySelector('use').setAttribute('href', muted ? '#muted' : '#volume');
  button.lastChild.textContent = muted ? '음소거' : '효과음';
}

syncMuteButton();
$('mute').addEventListener('click', () => {
  toggleMuted();
  syncMuteButton();
});

$('compact').addEventListener('click', () => {
  const compact = document.body.classList.toggle('compact');
  $('compact').setAttribute('aria-pressed', String(compact));
  $('compact').lastChild.textContent = compact ? '전체 화면' : '컴팩트 바';
});

const skyLabels = { clear: '맑음', rain: '비', mist: '안개' };
const lightLabels = { day: '낮', dusk: '노을', night: '밤' };
const growthLabels = { young: '새싹 숲', bloom: '꽃피는 숲', ancient: '고대 숲' };
function celebrateGrowth(role) {
  const habitat = $('habitat');
  if (habitat.classList.contains('still') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const target = role ? habitat.querySelector('[data-role=' + role + ']') : habitat;
  target.animate([
    { filter: 'brightness(1)' },
    { filter: 'brightness(1.45) drop-shadow(0 0 12px #ffe483)', scale: role ? 1.16 : 1, offset: .35 },
    { filter: 'brightness(1)' },
  ], { duration: role ? 700 : 1400 });
}

function updateForest() {
  const levels = board.units.reduce((sum, u) => sum + u.level, snapshot?.care?.level ?? 1);
  const climate = forestClimate(new Date(), levels, $('light').value, $('sky').value);
  const previous = $('habitat').dataset.growth;
  Object.assign($('habitat').dataset, climate);
  if (previous && previous !== climate.growth &&
      (previous === 'young' || climate.growth === 'ancient')) celebrateGrowth();
  const stage = growthLabels[climate.growth];
  const target = levels < 12 ? 12 : 20;
  $('forest-meter').max = target;
  $('forest-meter').value = Math.min(levels, target);
  $('next-forest').textContent = levels >= 20 ? '고대 숲 · 최종 단계' :
    (target === 12 ? '꽃피는 숲' : '고대 숲') + '까지 · 레벨 합 ' + levels + '/' + target;
  $('climate').textContent = [stage, lightLabels[climate.light], skyLabels[climate.sky]].join(' · ');
  $('forest-growth').textContent = `${stage} · 분해자 포함 레벨 합 ${levels} · 12부터 꽃이 피고 20부터 고대 숲의 빛가루가 흩날려요.`;
}
for (const id of ['light', 'sky']) {
  const select = $(id);
  const value = read(id);
  if (Array.from(select.options).some(option => option.value === value)) select.value = value;
  select.addEventListener('change', () => {
    save(id, select.value);
    updateForest();
  });
}
setInterval(updateForest, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) updateForest(); });

const motion = $('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function updateMotion() {
  const enabled = !reduced.matches && read('motion') !== 'off';
  motion.disabled = reduced.matches;
  motion.setAttribute('aria-pressed', String(enabled));
  $('habitat').classList.toggle('still', !enabled);
}
motion.addEventListener('click', () => {
  save('motion', motion.getAttribute('aria-pressed') === 'true' ? 'off' : 'on');
  updateMotion();
});
reduced.addEventListener('change', updateMotion);
updateMotion();

function setPixelArt(enabled) {
  document.body.dataset.creatureArt = enabled ? 'pixel' : 'illustration';
  $('pixel-art').setAttribute('aria-pressed', String(enabled));
}
setPixelArt(read('creatureArt') !== 'illustration');
$('pixel-art').addEventListener('click', () => {
  const enabled = $('pixel-art').getAttribute('aria-pressed') !== 'true';
  setPixelArt(enabled);
  save('creatureArt', enabled ? 'pixel' : 'illustration');
});

let installPrompt;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});
$('install').addEventListener('click', async () => {
  if (!installPrompt) return $('hint').showModal();
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
});

const BACKUP_CODE_RE = /^td1:([^:\s]{3,64}):([A-Za-z0-9_-]{43})$/;

$('backup').addEventListener('click', async () => {
  if (!token || !userId) await run(async () => {});
  if (!token || !userId) return status('먼저 온라인에서 계정에 연결해 주세요.');
  $('backup-code').value = `td1:${userId}:${token}`;
  $('restore-code').value = '';
  $('account-msg').textContent = '';
  if (!$('account-dialog').open) $('account-dialog').showModal();
});

$('copy-backup').addEventListener('click', async () => {
  const input = $('backup-code');
  const code = input.value;
  if (!code) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
    } else {
      input.select();
      if (!document.execCommand?.('copy')) throw new Error('copy failed');
    }
    $('account-msg').textContent = '백업 코드를 복사했어요.';
  } catch {
    try {
      input.focus();
      input.select();
      if (document.execCommand?.('copy')) {
        $('account-msg').textContent = '백업 코드를 복사했어요.';
        return;
      }
    } catch { /* Fall through to manual hint. */ }
    $('account-msg').textContent = '자동 복사에 실패했어요. 코드를 직접 선택해 복사해 주세요.';
  }
});

$('restore-account').addEventListener('click', async () => {
  const match = $('restore-code').value.trim().match(BACKUP_CODE_RE);
  if (!match) {
    $('account-msg').textContent = '올바른 백업 코드 형식(td1:ID:토큰)이 아니에요.';
    return;
  }
  if (busy) {
    $('account-msg').textContent = '다른 작업이 끝난 뒤 다시 시도해 주세요.';
    return;
  }
  if (!navigator.onLine) {
    $('account-msg').textContent = '오프라인 상태에서는 계정을 불러올 수 없어요.';
    return;
  }
  const [, candidateUserId, candidateToken] = match;
  busy = true;
  controls();
  let restored = false;
  try {
    const started = performance.now();
    let res;
    try {
      res = await fetch('/api/v1/terrarium', {
        headers: { Authorization: 'Bearer ' + candidateToken },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      $('account-msg').textContent = '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
      return;
    }
    let data = null;
    try { data = await res.json(); } catch { /* Invalid JSON treated as invalid account code. */ }
    if (!res.ok || !data?.ok || data.userId !== candidateUserId) {
      $('account-msg').textContent = '유효하지 않거나 만료된 계정 코드예요.';
      return;
    }

    clearTimeout(editTimer);
    undoBoard = null;
    placing = null;
    moving = null;
    $('receipt').hidden = true;
    clearReplay();
    userId = data.userId;
    token = candidateToken;
    save('userId', userId);
    save('authToken', token);
    inbox = null;
    renderInbox();
    restored = true;
    reconnectPending = false;

    const receivedAtMs = Date.now();
    if (data.hasSnapshot) {
      const ageMs = Number.isSafeInteger(data.syncedAtMs) && Number.isSafeInteger(data.syncedAt)
        ? Math.max(0, data.syncedAtMs - data.syncedAt * 1000) : 0;
      const roundTripMs = performance.now() - started;
      const latencyMs = roundTripMs >= 0 && roundTripMs < 2000 ? Math.round(roundTripMs) : 0;
      const idleOriginMs = Math.round(receivedAtMs - ageMs - latencyMs);
      board = hydrateBoard(data.board);
      boardRevision++;
      syncedRevision = boardRevision;
      totals = data.totals;
      snapshot = {
        userId, board, soil: data.soil, care: data.care,
        syncedAt: data.syncedAt, receivedAtMs, idleOriginMs,
      };
      save('board', JSON.stringify(board));
      persistSnapshot();
      updateCooldown(data.raidCooldownSeconds);
      if (data.progress) renderGoals(data.progress);
      scheduleHud();
      renderBoard();
    } else {
      board = createStarterBoard();
      boardRevision++;
      syncedRevision = -1;
      snapshot = null;
      totals = STARTER_BUDGET;
      cooldown = 0;
      save('board', JSON.stringify(board));
      save('snapshot', null);
      if (data.progress) renderGoals(data.progress);
      scheduleHud();
      renderBoard();
      try { await sync(); } catch { /* Account restored; sync can retry later. */ }
    }
    try { await loadInbox(); } catch { /* Inbox can refresh on demand. */ }
    $('backup-code').value = `td1:${userId}:${token}`;
    $('restore-code').value = '';
    $('account-msg').textContent = '';
    $('account-dialog').close();
    status('계정을 복구했어요 · ' + userId);
  } finally {
    busy = false;
    controls();
    if (!restored && reconnectPending) {
      reconnectPending = false;
      if (navigator.onLine) connect();
    }
  }
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => status('오프라인 저장에 실패했어요.'));
}

function connect() {
  controls();
  if (busy) {
    reconnectPending = true;
    return;
  }
  run(async () => {
    try { showSettlement(await sync()); }
    catch (e) {
      if (e.error !== 'INSUFFICIENT_RESOURCES') throw e;
      status(errors[e.error]);
    }
    await loadInbox();
  });
}
window.addEventListener('online', connect);
window.addEventListener('offline', () => { controls(); status('오프라인 · 배치를 기기에 저장합니다.'); });
renderBoard();
renderInbox();
clearReplay();
connect();
// Refresh at the predicted server-second boundary, not one second after page load.
let hudTimer;
function scheduleHud() {
  clearTimeout(hudTimer);
  const origin = snapshot?.idleOriginMs ?? snapshot?.receivedAtMs ?? 0;
  const phase = (Date.now() - (Number.isSafeInteger(origin) ? origin : 0)) % 1000;
  hudTimer = setTimeout(() => {
    hud();
    scheduleHud();
  }, 1000 - Math.max(0, phase));
}
scheduleHud();
setInterval(() => run(sync), 10 * 60 * 1000);
