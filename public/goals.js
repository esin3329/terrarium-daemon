import { MAX_OFFLINE_SECONDS } from './shared/battle.js';
import { codexCount, showPanel } from './habitat.js';
import { readPref } from './api.js';

const guideSteps = [
  ['첫 배치', '칸을 선택해 역할을 바꿔 보세요. 자원이 부족하면 한 단계 되돌리세요. 기본 배치로 바로 침공해도 됩니다.', '배치 살펴보기', 'tools'],
  ['첫 침공', '침공을 누르면 배치가 저장되고 전투가 시작됩니다. 리플레이가 끝나면 전투 분석을 펼쳐 보세요.', '침공으로 이동', 'raid'],
  ['보상 수령', '승패와 관계없이 우편함의 보상 탭에서 받기를 누르세요. 받은 자원으로 유닛을 강화할 수 있어요.', '보상 보기', 'rewards'],
  ['안내 완료', '다음 침공 전까지 전투 분석에서 먼저 탈락한 유닛과 받은 피해를 확인해 보세요.', '리플레이로 이동', 'arena'],
];
const missions = [
  ['raids', 1, '직접 침공하기'], ['claims', 1, '보상 받기'], ['wins', 1, '침공에서 승리하기'],
];
const badges = [
  ['wins', 1, '첫 승리 · 침공 승리'], ['raids', 10, '개척자 · 직접 침공'], ['claims', 5, '수집가 · 보상 수령'],
];

export function createGuide({ $, save }) {
  let guideStep = Number(readPref('guide'));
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
  return { advanceGuide };
}

export function createGoals({ $, node, fmt }) {
  let resetTimer;
  let summary = '';
  function updateSummary() {
    $('goal-summary').textContent = summary + ` · 도감 ${codexCount()}/12`;
  }
  document.addEventListener('codexchange', updateSummary);
  function cancelReset() {
    clearTimeout(resetTimer);
  }

  function renderGoals({ daily, lifetime, resetInSeconds }) {
    cancelReset();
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
    summary = `일일 미션 ${done}/${missions.length} · 업적 배지 ${unlocked}/${badges.length}`;
    updateSummary();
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

  return { renderGoals, cancelReset, showSettlement };
}
