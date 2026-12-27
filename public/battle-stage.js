import { formName, portrait } from './habitat.js';
import { battle3d } from './forest3d.js';

const byId = id => document.getElementById(id);
const field = byId('battlefield');

export function clearStage() {
  battle3d.clear();
  for (const side of ['left', 'right']) {
    byId(side + '-squad').replaceChildren();
    byId(side + '-squad').classList.remove('winner');
    byId(side + '-count').textContent = '';
    byId(side + '-life').value = 0;
  }
  byId('left-side').textContent = '공격';
  byId('right-side').textContent = '방어';
  byId('turn').textContent = '대기';
  byId('battle-call').textContent = '';
  byId('battle-idle').hidden = false;
  field.classList.remove('paused');
  for (const shot of field.querySelectorAll('.shot')) shot.remove();
}

export function deploy(side, board, team, mine) {
  const squad = byId(side + '-squad');
  byId('battle-idle').hidden = true;
  byId(side + '-side').textContent = (mine ? '나 · ' : '상대 · ') + (side === 'left' ? '공격' : '방어');
  const units = [...board.units].sort((a, b) => a.x - b.x || a.y - b.y);
  squad.dataset.size = units.length <= 2 ? 'pair' : units.length <= 6 ? 'party' :
    units.length <= 12 ? 'group' : 'army';
  for (const unit of units) {
    const entry = team.get(unit.id);
    const fighter = document.createElement('div');
    fighter.className = 'fighter ' + unit.role;
    const art = portrait(unit.role, unit.level);
    const hp = document.createElement('progress');
    const name = formName(unit.role, unit.level);
    hp.setAttribute('aria-label', name + ' 체력');
    hp.max = hp.value = unit.hp;
    fighter.title = name + ' Lv.' + unit.level + ' · ' + (unit.x + 1) + '열 ' + (unit.y + 1) + '행';
    fighter.append(art, hp);
    squad.append(fighter);
    // Only enter once per deployment. CSS entry animations restart at
    // frame zero when a paused, previously hidden panel becomes visible.
    if (!byId('habitat').classList.contains('still')) {
      fighter.animate([
        { opacity: .4, transform: 'translateX(' + (side === 'left' ? '-35%' : '35%') + ')' },
        { opacity: 1, transform: 'none' },
      ], { duration: 360, easing: 'ease-out' });
    }
    Object.assign(entry, { fighter, hp, name, role: unit.role, side, id: unit.id });
  }
  score(side, team);
  battle3d.deploy(side, board);
  if (mine) battle3d.viewer(side);
}

export function score(side, team) {
  let alive = 0, total = 0, current = 0;
  for (const { bar } of team.values()) {
    total += bar.max;
    current += bar.value;
    if (bar.value > 0) alive++;
  }
  byId(side + '-count').textContent = alive + '/' + team.size;
  const gauge = byId(side + '-life');
  gauge.max = total;
  gauge.value = current;
}

/** One logged hit: the 3D arena plays both halves itself, the flat field draws a dot for each. */
export function strike(from, to, step, speed) {
  battle3d.strike(from, to, step.damage, step.reflected, speed);
  if (document.body.classList.contains('in3d')) return;
  shoot(from, to, false, speed);
  if (step.reflected > 0) shoot(to, from, true, speed);
}

function shoot(from, to, reflected, speed) {
  const shot = document.createElement('i');
  shot.className = 'shot ' + (reflected ? 'counter' : from.role);
  const origin = field.getBoundingClientRect();
  const point = fighter => {
    const box = fighter.getBoundingClientRect();
    return [box.left + box.width / 2 - origin.left, box.top + box.height / 2 - origin.top];
  };
  const [x, y] = point(from.fighter);
  const [tx, ty] = point(to.fighter);
  const arc = reflected ? 20 : -Math.min(55, origin.height / 8);
  field.append(shot);
  const flight = shot.animate([0, .25, .5, .75, 1].map(t => ({
    transform: `translate(${x + (tx - x) * t}px,${y + (ty - y) * t + arc * 4 * t * (1 - t)}px)`,
  })), { duration: 180 / speed, delay: reflected ? 160 / speed : 0, fill: 'both' });
  flight.onfinish = () => shot.remove();
}

export function markHit(entry) {
  entry.hp.value = entry.bar.value;
  entry.fighter.classList.toggle('fallen', !entry.bar.value);
  battle3d.health(entry.side, entry.id, entry.bar.value / entry.bar.max);
}

export function pauseStage(paused) {
  field.classList.toggle('paused', paused);
  battle3d.pause(paused);
  for (const el of field.querySelectorAll('.shot')) {
    for (const motion of el.getAnimations()) paused ? motion.pause() : motion.play();
  }
}

export function finishStage(title, winner) {
  byId(winner === 'ATTACKER' ? 'left-squad' : 'right-squad').classList.add('winner');
  pauseStage(false);
  battle3d.finish(winner === 'ATTACKER' ? 'left' : 'right');
  byId('battle-call').textContent = title;
  for (const el of field.querySelectorAll('.shot,.dmg-pop,.fx-overlay')) el.remove();
}
