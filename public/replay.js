import { ENGINE_VERSION, GRID_COLS, GRID_ROWS, resolveAsyncBattle } from './shared/battle.js';
import { formName, showPanel } from './habitat.js';
import { playSfx } from './sfx.js';
import { battleReport, highlights } from './shared/report.js';
import { clearStage, deploy, finishStage, markHit, pauseStage, score, strike } from './battle-stage.js';

export function createReplay({ $, node, names, drawCell, getUserId, updateReward }) {
  let controls;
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
    controls?.abort();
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
    const mine = battle.attackerId === getUserId() ? 'ATTACKER' : 'DEFENDER';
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
    deploy('left', attackerBoard, attack, battle.attackerId === getUserId());
    deploy('right', defenderBoard, defense, battle.defenderId === getUserId());
    $('turn').textContent = '준비';
    $('pause').disabled = false;
    const log = $('log');
    log.replaceChildren(node('div', `${battle.attackerName ?? battle.attackerId} → ${battle.defenderName ?? battle.defenderId}`));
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
        const attacking = battle.attackerId === getUserId();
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
    controls = new AbortController();
    const { signal } = controls;
    $('pause').addEventListener('click', () => {
      paused = !paused;
      $('pause').textContent = paused ? '계속' : '일시정지';
      pauseStage(paused);
      if (paused) cancelAnimationFrame(frame);
      else {
        previous = performance.now();
        frame = requestAnimationFrame(animate);
      }
    }, { signal });
    $('skip').addEventListener('click', () => {
      cancelAnimationFrame(frame);
      advance(steps.length, true);
    }, { signal });
    $('again').addEventListener('click', () => play(battle), { signal });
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

  return { clearReplay, play };
}
