import { advanceSoil, litterRates, nutrientRate, SOIL_LIMIT, SOIL_SCALE } from './shared/battle.js';

const byId = id => document.getElementById(id);
const panels = document.querySelectorAll('.layout > section');
const tabs = document.querySelectorAll('nav [data-panel]');
const residents = document.querySelectorAll('.resident');
const settings = document.querySelector('.settings');

export function showPanel(id) {
  for (const panel of panels) panel.hidden = panel.id !== id;
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.panel === id));
  settings.open = false;
  window.scrollTo(0, 0);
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
  PREDATOR: ['포식자', '불꽃 도롱뇽', '적을 공격하고 잔해를 남겨요. 레벨당 매분 바이오매스 1을 소비해요.'],
  GUARDIAN: ['수호자', '이끼 거북', '단단한 등껍질로 전열에서 동료를 지켜요.'],
  DECOMPOSER: ['분해자', '버섯 공벌레', '낙엽과 잔해를 분해해 뿌리로 양분을 돌려보내요.'],
};

export function portrait(role) {
  const img = new Image();
  img.alt = '';
  img.src = 'assets/creatures/' + role.toLowerCase() + '.webp';
  return img;
}

let selected = 'DECOMPOSER';
function inspect() {
  for (const button of residents) {
    const active = button.dataset.role === selected;
    button.setAttribute('aria-pressed', String(active));
    if (!active) continue;
    const title = document.createElement('strong');
    title.textContent = button.getAttribute('aria-label');
    const detail = document.createElement('span');
    detail.textContent = button.dataset.activity;
    byId('field-note').replaceChildren(portrait(selected), title, detail);
  }
}
for (const button of residents) {
  button.addEventListener('click', () => {
    selected = button.dataset.role;
    inspect();
  });
}

export function renderSoil(snapshot, elapsed) {
  const empty = { leaves: 0, organic: 0, nutrients: 0 };
  const board = snapshot?.board ?? { units: [] };
  const soil = advanceSoil(board, snapshot?.soil ?? empty, elapsed);
  const inputs = litterRates(board);
  const next = advanceSoil(board, soil, 60);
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
}

export function renderHabitat(board) {
  const nutrients = nutrientRate(board);
  byId('species').replaceChildren();
  for (const button of residents) {
    const { role } = button.dataset;
    const [label, name, description] = descriptions[role];
    const colony = role === 'DECOMPOSER';
    const group = board.units.filter(u => u.role === role);
    const levels = group.reduce((sum, unit) => sum + unit.level, 0);
    const level = colony ? nutrients : Math.max(0, ...group.map(u => u.level));
    const activity = {
      PRODUCER: `광합성 · 포자 +${levels / 2}/분`,
      GUARDIAN: '테라리움 방어 중',
      PREDATOR: `사냥 중 · 유지비 ${levels}/분`,
      DECOMPOSER: nutrients ? `뿌리 공급 · 바이오매스 +${nutrients}/분` : '휴면 · 낙엽과 잔해가 필요해요',
    }[role];
    const summary = colony ? (level ? 'Lv.' + level : '휴면') :
      group.length ? `${group.length}마리 · 최고 Lv.${level}` : '미배치';
    button.hidden = !colony && !group.length;
    if (button.hidden && selected === role) selected = 'DECOMPOSER';
    button.dataset.activity = activity;
    button.setAttribute('aria-label', label + ' ' + summary);
    button.classList.toggle('dormant', !level);
    button.replaceChildren(portrait(role));
    if ((colony && level >= 2) || group.length >= 2) button.append(portrait(role));

    const entry = document.createElement('article');
    const title = document.createElement('h3');
    const state = document.createElement('strong');
    const text = document.createElement('p');
    title.textContent = name + ' · ' + label;
    state.textContent = summary;
    text.textContent = description;
    entry.append(portrait(role), title, state, text);
    byId('species').append(entry);
  }
  inspect();
}
