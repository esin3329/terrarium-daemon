import {
  calculateOfflineYield, estimateOfflineYield, idleClockOrigin, computePowerRating, GRID_COLS, GRID_ROWS,
  FEED_REWARDS, FOOD_COST, PREDATOR_UPKEEP_BIOMASS_PER_LEVEL_MIN, validateBoard,
} from './shared/battle.js';
import {
  createStarterBoard, createUnit, getBoardCost, getUnitTotalCost, hydrateBoard, MAX_UNIT_LEVEL, moveUnit, STARTER_BUDGET,
} from './shared/units.js';
import { isMuted, toggleMuted, playSfx } from './sfx.js';
import { pixelCreature } from './pixel-creatures.js';
import { forestClimate } from './climate.js';
import { BIOMES, DEFAULT_BIOME_ID, getBiome, isKnownBiome, isBiomeUnlocked, boardTotalLevels, unlockedBiomes } from './shared/biomes.js';
import { drawingUrl } from './assets.js';
import { cheerCreatures, focusCreature, initForest3d, setForest3d, showForest } from './forest3d.js';
import { formName, portrait, recordForms, renderHabitat, renderSoil, selectedRole, showPanel, tierOf } from './habitat.js';
import { API_ERRORS, apiRequest, fetchLeaderboard, formatBackupCode, parseBackupCode, probeAccount, readPref, savePref } from './api.js';
import { createGoals, createGuide } from './goals.js';
import { createReplay } from './replay.js';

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
  img.src = drawingUrl(role, tier);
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

const save = (key, value) => savePref(key, value, status);

function loadBoard(value) {
  try {
    const data = JSON.parse(value);
    if (isKnownBiome(data?.biomeId) && !validateBoard(data).length) return hydrateBoard(data);
  } catch { /* Invalid local data cannot be sent to the server. */ }
  return createStarterBoard();
}

let userId = readPref('userId');
let token = readPref('authToken');
let board = loadBoard(readPref('board'));
let boardRevision = 0;
let syncedRevision = -1;
let snapshot = null;
try {
  const cached = JSON.parse(readPref('snapshot'));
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

const { advanceGuide } = createGuide({ $, save });
const { renderGoals, cancelReset, showSettlement } = createGoals({ $, node, fmt });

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
  const spot = previewCell != null && unitAt(previewCell);
  const preview = placing && board.units.length === GRID_COLS * GRID_ROWS ? '배치가 가득 찼어요. 역할 변경을 선택해 기존 칸을 바꾸세요.'
    : placing && spot ? '이미 생물이 있는 칸이에요. 빈칸을 고르세요.'
    : placing && !next ? names[placing] + ' 심기 · 빈칸을 누르세요. 다른 도구를 고르면 멈춰요.'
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
const unlocked = new Set([DEFAULT_BIOME_ID]);
try {
  const ids = JSON.parse(readPref('biomes'));
  if (Array.isArray(ids)) ids.filter(isKnownBiome).forEach(id => unlocked.add(id));
} catch { /* Rebuild unlocks from the current board and cached snapshot. */ }

function rememberBiomes(source) {
  if (isKnownBiome(source.biomeId)) unlocked.add(source.biomeId);
  for (const id of unlockedBiomes(boardTotalLevels(source))) unlocked.add(id);
}

const biomeSelect = $('biome');
for (const info of BIOMES) {
  const option = node('option', info.name);
  option.value = info.id;
  option.title = info.tagline;
  biomeSelect.append(option);
}
if (snapshot) rememberBiomes(snapshot.board);

function renderBiome() {
  rememberBiomes(board);
  const ids = JSON.stringify([...unlocked]);
  if (ids !== readPref('biomes')) save('biomes', ids);
  for (const option of biomeSelect.options) {
    const info = getBiome(option.value);
    option.textContent = unlocked.has(info.id) ? info.name : `${info.name} (Lv합 ${info.unlockLevels})`;
  }
  const info = getBiome(board.biomeId);
  biomeSelect.value = info.id;
  document.body.dataset.biome = info.id;
  $('observe').setAttribute('aria-label', `${info.name} 생태계`);
}

biomeSelect.addEventListener('change', () => {
  const next = biomeSelect.value;
  const info = getBiome(next);
  const total = boardTotalLevels(board);
  if (!isKnownBiome(next) || !isBiomeUnlocked(next, total, unlocked)) {
    status(`${info.name}은(는) 유닛 레벨 합 ${info.unlockLevels}부터 열려요 (현재 ${total}/${info.unlockLevels})`);
    biomeSelect.value = getBiome(board.biomeId).id;
    return;
  }
  change({ ...board, biomeId: next }, 'place');
});

function renderBoard() {
  renderBiome();
  updateForest();
  renderHabitat(board, snapshot?.care?.level);
  showForest(board, snapshot?.care?.level);
  chooseResident();
  for (const [i, cell] of Array.from($('board').children).entries()) {
    const u = unitAt(i);
    const label = u ? `${names[u.role]} Lv.${u.level} · HP ${u.hp} · ATK ${u.atk}` : '빈칸';
    cell.title = `${i % GRID_COLS + 1}열 ${Math.floor(i / GRID_COLS) + 1}행 · ${label}`;
    cell.setAttribute('aria-label', cell.title);
    drawCell(cell, u, i % GRID_COLS === 0, i === selected);
    cell.classList.toggle('moving', !!moving && u?.id === moving);
  }
  $('board').classList.toggle('placing', !!placing);
  for (const button of $('palette').children) button.setAttribute('aria-pressed', String(button.dataset.role === placing));
  Array.from($('tools').children).forEach((button, i) => button.setAttribute('aria-pressed', String(!placing && i === mode)));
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
    focusCreature(selectedRole(), $('individual').value);
    $('care').scrollIntoView({ block: 'nearest' });
  });
}
$('individual').addEventListener('change', () => {
  $('care-result').textContent = '';
  hud();
  focusCreature(selectedRole(), $('individual').value);
});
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
  cell.addEventListener('click', () => { if (!dragged) edit(i, mode); });
  cell.addEventListener('contextmenu', e => { e.preventDefault(); edit(i, 1); });
  $('board').append(cell);
}
Array.from($('tools').children).forEach((button, index) => {
  button.addEventListener('click', () => {
    placing = null;
    mode = index;
    moving = null;
    renderBoard();
  });
});
$('population').addEventListener('click', event => {
  const tile = event.target.closest('button[data-empty=true]');
  if (!tile || !roles.includes(tile.dataset.kind)) return;
  const role = tile.dataset.kind;
  showPanel('editor');
  plant(role);
});
// The palette keeps a species in hand, so several can be planted in a row.
function plant(role) {
  mode = 0;
  moving = null;
  placing = role;
  renderBoard();
}
for (const role of roles) {
  const button = node('button');
  button.type = 'button';
  button.dataset.role = role;
  button.className = role;
  button.append(portrait(role), node('span', names[role]), node('small', '심기'));
  button.addEventListener('click', () => plant(placing === role ? null : role));
  $('palette').append(button);
}
// Carrying a creature to another cell does the same as the move tool.
let dragged = false;
let carry = null;
const cellUnder = e => document.elementsFromPoint(e.clientX, e.clientY).find(el => el.parentElement === $('board'));
function dropCarry() {
  if (carry) carry.over?.classList.remove('drop');
  carry = null;
}
$('board').addEventListener('pointerdown', e => {
  dragged = false;
  const cell = e.target.closest('.cell');
  const unit = cell && unitAt(Array.from($('board').children).indexOf(cell));
  if (unit && !busy && e.button === 0) carry = { unit, cell, x: e.clientX, y: e.clientY };
});
window.addEventListener('pointermove', e => {
  if (!carry) return;
  if (!dragged && Math.hypot(e.clientX - carry.x, e.clientY - carry.y) < 9) return;
  dragged = true;
  carry.cell.classList.add('moving');
  const over = cellUnder(e);
  if (over === carry.over) return;
  carry.over?.classList.remove('drop');
  over?.classList.add('drop');
  carry.over = over;
});
window.addEventListener('pointerup', () => {
  if (!carry) return;
  const { unit, over } = carry;
  const moved = dragged;
  dropCarry();
  if (!moved) return;
  // A click follows on the same cell; let it pass before clicks count again.
  setTimeout(() => { dragged = false; });
  const i = Array.from($('board').children).indexOf(over);
  const next = i < 0 ? board : moveUnit(board, unit.id, i % GRID_COLS, Math.floor(i / GRID_COLS));
  if (next === board || busy) return renderBoard();
  selected = i;
  change(next);
});
window.addEventListener('pointercancel', () => { dropCarry(); dragged = false; renderBoard(); });

let rankSort = 'power';
let rankRequest = 0;
const rankMetrics = {
  power: entry => '전투력 ' + fmt(entry.powerRating),
  stability: entry => '안정도 ' + entry.stabilityScore + '%',
  wins: entry => fmt(entry.wins) + '승',
};

async function loadRanking() {
  const requestId = ++rankRequest;
  const account = token;
  const banner = $('rank-me');
  const rows = $('rank-rows');
  rows.replaceChildren();
  banner.textContent = '순위를 불러오는 중…';
  const current = () => requestId === rankRequest && account === token && !$('ranking').hidden;
  try {
    if (!navigator.onLine || !account) throw new Error();
    const { entries, me, totalPlayers } = await fetchLeaderboard(rankSort, account);
    if (!current()) return;
    const metrics = [rankSort, ...Object.keys(rankMetrics).filter(key => key !== rankSort)];
    const stats = entry => metrics.map(key => rankMetrics[key](entry));
    banner.textContent = me
      ? `내 순위 ${me.rank}위 / ${fmt(totalPlayers)}명 · ${getBiome(me.biomeId).name} · ${stats(me).join(' · ')}`
      : '먼저 배치를 동기화하면 내 순위가 표시돼요.';
    for (const entry of entries) {
      const row = node('li');
      row.classList.toggle('self', entry.isSelf);
      const [primary, ...secondary] = stats(entry);
      row.append(node('b', entry.rank), node('span', entry.isSelf ? `${entry.name} (나)` : entry.name),
        node('strong', primary), node('small', [getBiome(entry.biomeId).name, ...secondary].join(' · ')));
      rows.append(row);
    }
  } catch (error) {
    if (!current()) return;
    banner.textContent = navigator.onLine && (!account || error.status === 401)
      ? '계정을 다시 연결한 뒤 순위를 새로고침해 주세요.'
      : '순위를 불러오지 못했어요. 네트워크 연결을 확인해 주세요.';
    status(banner.textContent);
  }
}

for (const key of Object.keys(rankMetrics)) {
  $('rank-' + key).addEventListener('click', () => {
    rankSort = key;
    for (const sort of Object.keys(rankMetrics)) {
      $('rank-' + sort).setAttribute('aria-pressed', String(sort === key));
    }
    loadRanking();
  });
}
$('rank-refresh').addEventListener('click', loadRanking);
document.addEventListener('panelchange', () => {
  if (!$('ranking').hidden) loadRanking();
  placing = null;
  moving = null;
  previewCell = null;
  dropCarry();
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
  const result = await apiRequest(path, data, { token });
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

function controls() {
  $('connection').textContent = navigator.onLine ? '온라인' : '오프라인';
  $('connection').classList.toggle('warning', !navigator.onLine);
  for (const button of document.querySelectorAll('#sync,#inbox,#all,.claim')) {
    button.disabled = busy || !navigator.onLine;
  }
  for (const button of document.querySelectorAll('#board button,#palette button,#reset,#biome')) {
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
      // Another tab already changed accounts; adopt it instead of overwriting it with a new guest.
      if (readPref('authToken') !== token) return location.reload();
      clearTimeout(editTimer);
      token = inbox = snapshot = null;
      $('receipt').hidden = true;
      cancelReset();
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
      status(API_ERRORS[e.error] ?? '요청을 완료하지 못했어요. 연결을 확인해 주세요.');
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
  recordForms(result.board, result.care?.level);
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
  if (cooldown > seconds()) return status(API_ERRORS.RAID_COOLDOWN);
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
    const info = node('div', `${win ? '승리' : '패배'} · ${rewards ? b.defenderName ?? b.defenderId : b.attackerName ?? b.attackerId}`);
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

const { play, clearReplay } = createReplay({ $, node, names, drawCell, getUserId: () => userId, updateReward });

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

const skyLabels = { clear: '맑음', rain: '비', mist: '안개' };
const lightLabels = { day: '낮', dusk: '노을', night: '밤' };
const growthLabels = { young: '새싹 숲', bloom: '꽃피는 숲', ancient: '고대 숲' };
function celebrateGrowth(role) {
  const habitat = $('habitat');
  if (habitat.classList.contains('still') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  cheerCreatures(role);
  if (habitat.classList.contains('forest3d')) return;
  const target = role ? habitat.querySelector('[data-role=' + role + ']') : habitat.querySelector('.flat');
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
  document.body.dataset.light = climate.light;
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
  const value = readPref(id);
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
  const enabled = !reduced.matches && readPref('motion') !== 'off';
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

function showDepth(enabled) {
  $('depth').setAttribute('aria-pressed', String(enabled));
  setForest3d(enabled);
}
initForest3d({
  pick(role, id) {
    document.querySelector('.resident[data-role=' + role + ']').click();
    if (role === 'DECOMPOSER') return;
    chooseResident(id);
    hud();
    focusCreature(role, id);
  },
  failed() {
    $('depth').setAttribute('aria-pressed', 'false');
    status('3D 화면을 열 수 없어 2D로 보여드려요.');
  },
});
// The 3D scene is a sizeable download, so data saver starts in 2D.
showDepth(readPref('forest3d') ? readPref('forest3d') === 'on' : !navigator.connection?.saveData);
$('depth').addEventListener('click', () => {
  const enabled = $('depth').getAttribute('aria-pressed') !== 'true';
  save('forest3d', enabled ? 'on' : 'off');
  showDepth(enabled);
});

function setPixelArt(enabled) {
  document.body.dataset.creatureArt = enabled ? 'pixel' : 'illustration';
  $('pixel-art').setAttribute('aria-pressed', String(enabled));
}
setPixelArt(readPref('creatureArt') !== 'illustration');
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

$('backup').addEventListener('click', async () => {
  if (!token || !userId) await run(async () => {});
  if (!token || !userId) return status('먼저 온라인에서 계정에 연결해 주세요.');
  $('backup-code').value = formatBackupCode(userId, token);
  $('restore-code').value = '';
  $('account-msg').textContent = '';
  if (!$('account-dialog').open) $('account-dialog').showModal();
  const account = token;
  try {
    const profile = await request('account');
    if (account === token) showProfile(profile);
  } catch { $('account-msg').textContent = '계정 정보를 불러오지 못했어요.'; }
});

function showProfile(profile) {
  $('account-name').textContent = profile.name;
  $('nickname').value = profile.nickname ?? '';
}

$('nickname-save').addEventListener('click', async () => {
  $('nickname-save').disabled = true;
  try {
    showProfile(await request('account/nickname', { nickname: $('nickname').value }));
    $('account-msg').textContent = '닉네임을 저장했어요.';
    if (!$('ranking').hidden) loadRanking();
  } catch (e) {
    $('account-msg').textContent = API_ERRORS[e.error] ?? '닉네임을 저장하지 못했어요. 연결을 확인해 주세요.';
  } finally {
    $('nickname-save').disabled = false;
  }
});

$('delete-account').addEventListener('click', async () => {
  if (busy) {
    $('account-msg').textContent = '다른 작업이 끝난 뒤 다시 시도해 주세요.';
    return;
  }
  if (!confirm('테라리움, 자원, 전투 기록, 닉네임을 모두 삭제할까요? 되돌릴 수 없어요.')) return;
  busy = true;
  controls();
  try {
    await request('account/delete', { confirm: 'DELETE' });
  } catch {
    $('account-msg').textContent = '계정을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.';
    busy = false;
    controls();
    return;
  }
  // Stay busy until the reload so no pending sync can write the old account back.
  clearTimeout(editTimer);
  for (const key of ['userId', 'authToken', 'board', 'snapshot', 'guide']) save(key, null);
  location.reload();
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
  const match = parseBackupCode($('restore-code').value);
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
  const { userId: candidateUserId, token: candidateToken } = match;
  busy = true;
  controls();
  let restored = false;
  try {
    const started = performance.now();
    let data;
    try {
      data = await probeAccount(candidateUserId, candidateToken);
    } catch {
      $('account-msg').textContent = '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
      return;
    }
    if (!data) {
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
    if (!$('ranking').hidden) loadRanking();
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
      status(API_ERRORS[e.error]);
    }
    if (!$('ranking').hidden) loadRanking();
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
