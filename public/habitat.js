import { advanceSoil, compostLimit, forestBalance, STABLE_AT, litterRates, nutrientRate, SOIL_LIMIT, SOIL_SCALE } from './shared/battle.js';
import { readPref, savePref } from './api.js';
import { getBiome } from './shared/biomes.js';
import { portraitUrl, tierOf } from './assets.js';
import { showExhibit, showScene } from './forest3d.js';

const byId = id => document.getElementById(id);
const panels = document.querySelectorAll('.layout > section');
const tabs = document.querySelectorAll('nav [data-panel]');
const residents = document.querySelectorAll('.resident');
const population = byId('population');
const settings = document.querySelector('.settings');

export function showPanel(id) {
  const editing = id === 'editor';
  for (const panel of panels) panel.hidden = panel.id !== id;
  byId('habitat').querySelector('.board-stage').hidden = !editing;
  byId('battlefield').hidden = id !== 'arena';
  byId('habitat').classList.toggle('editing', editing);
  document.body.dataset.panel = id;
  foldPanel(false);
  showScene(id);
  document.dispatchEvent(new Event('panelchange'));
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.panel === id));
  settings.open = false;
}
/** Tuck the panel away to look at the world. */
export function foldPanel(folded) {
  document.body.classList.toggle('compact', folded);
  byId('compact').setAttribute('aria-pressed', String(folded));
  byId('compact').lastChild.textContent = folded ? '패널 펴기' : '패널 접기';
  byId('fold').setAttribute('aria-expanded', String(!folded));
  byId('fold').setAttribute('aria-label', folded ? '패널 펴기' : '패널 접기');
}
for (const id of ['compact', 'fold']) {
  byId(id).addEventListener('click', () => foldPanel(!document.body.classList.contains('compact')));
}
for (const tab of tabs) tab.addEventListener('click', () => showPanel(tab.dataset.panel));
document.addEventListener('click', e => {
  if (!settings.contains(e.target)) settings.open = false;
});
settings.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    settings.open = false;
    settings.querySelector('summary').focus();
  }
});
showPanel('observe');

const descriptions = {
  PRODUCER: ['생산자', '새싹 정령', '빛을 모아 바이오매스와 포자를 만들고 낙엽을 남겨요.'],
  PREDATOR: ['육식동물', '불꽃 도롱뇽', '초식동물이 먹은 열매 2개마다 사냥감 1을 얻어요. 전투에서는 공격을 맡아요. 레벨당 매분 바이오매스 1을 소비해요.'],
  GUARDIAN: ['초식동물', '이끼 거북', '열매를 먹고 배설물로 흙을 비옥하게 해요. 전투에서는 공격을 끌어와 동료를 지켜요.'],
  DECOMPOSER: ['분해자', '버섯 공벌레', '낙엽과 유기물을 분해해 뿌리로 양분을 돌려보내요.'],
};

const evolutions = {
  PRODUCER: ['꽃잎 정령', '고대 나무 정령'],
  PREDATOR: ['화염 도마뱀', '숲의 용'],
  GUARDIAN: ['수정 이끼 거북', '산맥 거북'],
  DECOMPOSER: ['균사 공벌레', '균사 군주'],
};
export { tierOf };
export const formName = (role, level) => evolutions[role][tierOf(level) - 2] ?? descriptions[role][1];
export function portrait(role, level = 1) {
  const img = new Image();
  img.alt = '';
  img.src = portraitUrl(role, tierOf(level));
  return img;
}

let selected = 'DECOMPOSER';
export const selectedRole = () => selected;
function inspect() {
  for (const button of residents) {
    const active = button.dataset.role === selected;
    button.setAttribute('aria-pressed', String(active));
    population.querySelector('[data-kind=' + button.dataset.role + ']').setAttribute('aria-pressed', String(active));
    if (!active) continue;
    const title = document.createElement('strong');
    title.textContent = button.getAttribute('aria-label');
    const detail = document.createElement('span');
    detail.textContent = button.dataset.activity;
    byId('field-note').replaceChildren(portrait(selected, Number(button.dataset.level)), title, detail);
  }
}
for (const button of residents) {
  button.addEventListener('click', () => {
    selected = button.dataset.role;
    if (!byId('habitat').classList.contains('still') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      button.animate([{ scale: '1' }, { scale: '1.12 .87', offset: .25 },
        { scale: '.96 1.12', translate: '0 -12%' }, { scale: '1' }], { duration: 420 });
    }
    inspect();
    byId('care').open = true;
  });
}

export function renderSoil(snapshot, elapsed) {
  const empty = { leaves: 0, organic: 0, nutrients: 0 };
  const board = snapshot?.board ?? { units: [] };
  const level = snapshot?.care?.level ?? 1;
  byId('limit').textContent = compostLimit(level);
  const soil = advanceSoil(board, snapshot?.soil ?? empty, elapsed, level);
  const inputs = litterRates(board);
  const next = advanceSoil(board, soil, 60, level);
  const rate = (next.nutrients - soil.nutrients) / SOIL_SCALE;
  const quantity = value => Math.floor(value / SOIL_SCALE);
  byId('nutrients').textContent = quantity(soil.nutrients);
  byId('soil-rate').textContent = '+' + Number(rate.toFixed(1)) + '/분 예상';
  byId('soil-flow').textContent = `낙엽 ${quantity(soil.leaves)} · 유기물 ${quantity(soil.organic)} → 양분 ${quantity(soil.nutrients)}`;
  for (const [label, meter, value] of [
    ['leaves', 'leaf-meter', soil.leaves], ['organic', 'organic-meter', soil.organic],
    ['stock', 'stock-meter', soil.nutrients],
  ]) {
    byId(label).textContent = quantity(value) + '/' + SOIL_LIMIT;
    byId(meter).value = value / SOIL_SCALE;
  }
  const state = quantity(soil.nutrients) === SOIL_LIMIT ? '양분 가득 참' :
    nutrientRate(board) ? '분해 중' : '휴면';
  byId('soil-detail').textContent = `${state} · 매분 낙엽 +${inputs.leaves}, 유기물 +${inputs.organic} 유입 · 마지막 저장 배치 기준 예상치`;
  return quantity(soil.nutrients);
}

population.addEventListener('click', event => {
  const tile = event.target.closest('button');
  if (!tile) return;
  const resident = byId('habitat').querySelector('[data-role=' + tile.dataset.kind + ']');
  if (!resident.hidden) resident.click();
});

function renderBalance(chain, hint) {
  const { fruit, appetite, grazed, hunters, prey, hunted, load, capacity, score, bonus } = chain;
  const habitat = byId('habitat');
  habitat.classList.toggle('grazing', grazed > 0);
  habitat.classList.toggle('hunting', hunted > 0);
  byId('stability').textContent = '안정도 ' + score + '%';
  byId('stability-bar').value = score;
  byId('ecosystem').classList.toggle('strained', !bonus);
  byId('bonus').textContent = bonus ? '바이오매스 +1/분' : STABLE_AT + '%부터 +1/분';
  byId('advice').textContent = hint;
  const statuses = {
    PRODUCER: fruit > appetite ? '열매 풍부' : fruit < appetite ? '열매 부족' : '공급 적정',
    GUARDIAN: grazed < appetite ? '먹이 부족' : '섭취 ' + grazed + '/분',
    PREDATOR: hunted < hunters ? '사냥감 부족' : '사냥 ' + hunted + '/분',
    DECOMPOSER: !load ? '휴면' : load > capacity ? '분해 과부하' : '분해 ' + load + '/분',
  };
  byId('balance-tip').textContent = hint + ' 매분 열매 ' + fruit + ' / 수요 ' + appetite +
    ' · 사냥감 ' + prey + ' / 수요 ' + hunters + ' · 분해 수요 ' + load + ' / 용량 ' + capacity;
  return statuses;
}

function loadCodex() {
  try {
    const saved = JSON.parse(readPref('codex'));
    if (Array.isArray(saved)) return new Set(saved.filter(key =>
      typeof key === 'string' && /^(PRODUCER|PREDATOR|GUARDIAN|DECOMPOSER):[123]$/.test(key)));
  } catch { /* Ignore damaged local preferences. */ }
  return new Set();
}

const discovered = loadCodex();
export const codexCount = () => discovered.size;

let shown = 'PRODUCER';
function exhibit() {
  for (const entry of byId('species').children) {
    entry.querySelector('.show').setAttribute('aria-pressed', String(entry.dataset.role === shown));
  }
  showExhibit(shown, new Set([1, 2, 3].filter(tier => discovered.has(shown + ':' + tier))));
}
exhibit();
document.addEventListener('codexchange', exhibit);

export function recordForms(board, colonyLevel = 1) {
  const previous = discovered.size;
  for (const { role, level } of board.units) discovered.add(role + ':' + tierOf(level));
  discovered.add('DECOMPOSER:' + tierOf(colonyLevel));
  if (previous !== discovered.size) {
    savePref('codex', JSON.stringify([...discovered]));
    document.dispatchEvent(new Event('codexchange'));
  }
  byId('codex-count').textContent = `발견 ${discovered.size}/12`;
  byId('codex-bar').value = discovered.size;
}

export function renderHabitat(board, colonyLevel = 1) {
  byId('place').textContent = getBiome(board.biomeId).name;
  byId('codex-title').textContent = getBiome(board.biomeId).name + ' 도감';
  recordForms(board, colonyLevel);
  const nutrients = nutrientRate(board);
  const chain = forestBalance(board, colonyLevel);
  const hints = {
    plants: '생산자를 늘려 열매를 더 공급하세요.',
    grazers: '초식동물을 늘려 남는 열매를 활용하세요.',
    prey: '생산자와 초식동물 레벨을 둘 다 높이거나 육식동물을 줄여 보세요.',
    hunters: '육식동물을 늘려 사냥감 수급을 맞춰 보세요.',
    soil: colonyLevel < 8 ? '분해자를 진화시켜 분해량을 높이세요.' : '생산량을 줄여 분해 부담을 낮춰 보세요.',
    none: '먹이 공급과 소비가 균형을 이루고 있어요.',
  };
  byId('balance').textContent = '생태계 안정도 ' + chain.score + '% · ' +
    (chain.bonus ? '바이오매스 +1/분' : STABLE_AT + '%부터 보너스');
  const statuses = renderBalance(chain, hints[chain.limit]);
  byId('species').replaceChildren();
  for (const button of residents) {
    const { role } = button.dataset;
    const [label, , description] = descriptions[role];
    const colony = role === 'DECOMPOSER';
    const group = board.units.filter(u => u.role === role).sort((a, b) => b.level - a.level);
    const levels = group.reduce((sum, unit) => sum + unit.level, 0);
    const level = colony ? colonyLevel : group[0]?.level ?? 0;
    button.dataset.level = level;
    const activity = {
      PRODUCER: `광합성 · 포자 +${levels / 2}/분`,
      GUARDIAN: `열매 ${chain.grazed}/분 섭취 · 유기물 +${chain.grazed}/분`,
      PREDATOR: `사냥 ${chain.hunted}/${chain.hunters} · 유지비 ${levels}/분`,
      DECOMPOSER: nutrients ? `뿌리 공급 · 바이오매스 +${nutrients}/분` : '휴면 · 낙엽과 유기물이 필요해요',
    }[role];
    const summary = colony ? 'Lv.' + level + (nutrients ? '' : ' · 휴면') :
      group.length ? `${group.length}마리 · 최고 Lv.${level}` : '미배치';
    button.hidden = !colony && !group.length;
    if (button.hidden && selected === role) selected = 'DECOMPOSER';
    const tile = population.querySelector('[data-kind=' + role + ']');
    const count = document.createElement('b');
    count.textContent = label + ' ' + (colony ? 'Lv.' + level : group.length);
    const stateLine = document.createElement('small');
    tile.dataset.empty = String(button.hidden);
    stateLine.textContent = button.hidden ? '배치하기' : statuses[role];
    tile.classList.toggle('needs-care', button.hidden ||
      (role === 'PRODUCER' && chain.fruit < chain.appetite) ||
      (role === 'GUARDIAN' && chain.grazed < chain.appetite) ||
      (role === 'PREDATOR' && chain.hunted < chain.hunters) ||
      (colony && (!chain.load || chain.load > chain.capacity)));
    tile.replaceChildren(portrait(role, level), count, stateLine);
    button.dataset.activity = activity;
    button.setAttribute('aria-label', label + ' ' + summary);
    button.classList.toggle('dormant', colony && !nutrients);
    button.replaceChildren(portrait(role, level));
    if ((colony && nutrients >= 2) || group.length >= 2) button.append(portrait(role, colony ? colonyLevel : group[1]?.level));

    const entry = document.createElement('article');
    const title = document.createElement('h3');
    const state = document.createElement('strong');
    const text = document.createElement('p');
    title.textContent = formName(role, level) + ' · ' + label;
    state.textContent = summary;
    text.textContent = description;
    const show = document.createElement('button');
    show.type = 'button';
    show.className = 'show';
    show.textContent = '모습 보기';
    show.setAttribute('aria-label', label + ' 모습 보기');
    show.setAttribute('aria-pressed', String(role === shown));
    show.addEventListener('click', () => { shown = role; exhibit(); });
    const tiers = document.createElement('div');
    tiers.className = 'tiers';
    for (const tier of [1, 2, 3]) {
      const chip = document.createElement('span');
      const found = discovered.has(role + ':' + tier);
      chip.classList.toggle('found', found);
      chip.textContent = (found ? '✓ ' : '? ') + tier + '티어';
      chip.setAttribute('aria-label', tier + (found ? '티어 발견' : '티어 미발견'));
      tiers.append(chip);
    }
    entry.append(portrait(role, level), title, state, show, text, tiers);
    entry.dataset.role = role;
    byId('species').append(entry);
  }
  inspect();
}
