// Operator page. The secret stays in this module's memory and is never stored.
const $ = id => document.getElementById(id);
let token = '';
let busy = false;

const errors = {
  UNAUTHORIZED: '비밀값이 맞지 않아요.',
  NOT_FOUND: '서버에 ADMIN_TOKEN이 설정되지 않았어요.',
  RATE_LIMITED: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  NICKNAME_CHANGED: '그사이 닉네임이 바뀌었어요. 목록을 새로 불러왔으니 다시 확인해 주세요.',
};

async function request(path, data) {
  const headers = { Authorization: 'Bearer ' + token };
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/admin/' + path, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data), signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { code: result.error });
  return result;
}

function button(label, action, className) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  if (className) el.className = className;
  el.addEventListener('click', action);
  return el;
}

function fill(id, items, empty, render) {
  $(id).replaceChildren(...(items.length ? items : [null]).map(item => {
    const li = document.createElement('li');
    if (item === null) li.textContent = empty;
    else li.append(...render(item));
    return li;
  }));
}

function label(main, detail) {
  const span = document.createElement('span');
  const strong = document.createElement('b');
  strong.textContent = main;
  span.append(strong);
  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    span.append(small);
  }
  return span;
}

async function load() {
  const { profiles, hasMore, blocked, locked } = await request('nicknames?q=' + encodeURIComponent($('query').value));
  fill('profiles', profiles, '해당하는 닉네임이 없어요.', ({ userId, nickname }) => [
    label(nickname, userId),
    button('삭제', () => remove(userId, nickname, false)),
    button('삭제하고 변경 막기', () => remove(userId, nickname, true), 'warning'),
  ]);
  if (hasMore) {
    const li = document.createElement('li');
    li.textContent = '100개까지만 표시했어요. 검색으로 좁혀 보세요.';
    $('profiles').append(li);
  }
  fill('blocked', blocked, '없음', nickname => [label(nickname),
    button('금지 해제', () => run(() => request('nicknames/unblock', { nickname }), `‘${nickname}’ 금지를 풀었어요.`))]);
  fill('locked', locked, '없음', userId => [label(userId),
    button('변경 허용', () => run(() => request('nicknames/unlock', { userId }), `${userId} 계정의 변경을 허용했어요.`))]);
}

// Always reload after an action, including a failed one, so the lists show the server's state.
async function run(action, done = '') {
  if (busy) return;
  busy = true;
  let message = done;
  try {
    try { await action?.(); }
    finally { await load(); }
    $('login').hidden = true;
    $('panel').hidden = false;
  } catch (e) {
    message = errors[e.code] ?? '요청을 완료하지 못했어요. 연결을 확인해 주세요.';
    if (e.code === 'UNAUTHORIZED') {
      token = '';
      $('login').hidden = false;
      $('panel').hidden = true;
    }
  } finally {
    busy = false;
    $('message').textContent = message;
  }
}

function remove(userId, nickname, lock) {
  if (!confirm(`‘${nickname}’ 닉네임을 삭제할까요?\n앞으로 누구도 이 이름을 쓸 수 없어요.` +
      (lock ? '\n이 계정은 닉네임을 새로 정할 수도 없어요.' : ''))) return;
  run(() => request('nicknames/remove', { userId, nickname, lock }), `‘${nickname}’ 닉네임을 삭제했어요.`);
}

$('login').addEventListener('submit', event => {
  event.preventDefault();
  token = $('token').value.trim();
  $('token').value = '';
  // Header values must be ASCII; anything else cannot be a valid secret.
  if (!/^[\x21-\x7e]+$/.test(token)) return void ($('message').textContent = errors.UNAUTHORIZED);
  run();
});
$('search').addEventListener('submit', event => {
  event.preventDefault();
  run();
});
