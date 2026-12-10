import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN } from './config.js';
import { createApi } from './api.js';

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const state = {
  api: null,
  me: null,
  members: [],
  targets: {},
  period: { year: 0, quarter: 0 },
  authMode: 'in',
  route: 'home',
  notice: '',
  loadError: false,
};

const MESSAGES = {
  bad_login: '아이디 또는 비밀번호가 맞지 않습니다.',
  username_taken: '이미 쓰고 있는 아이디입니다.',
  bad_username: '아이디는 영문 소문자, 숫자, 밑줄로 3~20자를 정해 주세요.',
  bad_password: '비밀번호는 8자 이상으로 정해 주세요. 아이디와 같으면 안 됩니다.',
  bad_name: '이름을 1~20자로 적어 주세요.',
  password_mismatch: '새 비밀번호 두 칸이 서로 다릅니다.',
  too_many_pending: '기다리는 가입 신청이 많습니다. 총무에게 알려 주세요.',
  not_admin: '총무만 할 수 있는 일입니다.',
  not_allowed: '총무만 할 수 있는 일입니다.',
  last_admin: '총무가 한 명뿐이라 바꿀 수 없습니다. 다른 사람을 먼저 총무로 지정하세요.',
  bad_current_password: '현재 비밀번호가 맞지 않습니다.',
  same_password: '지금 쓰는 비밀번호와 다르게 정해 주세요.',
  not_pending: '이미 처리된 신청입니다.',
  no_account: '아직 가입하지 않은 회원입니다.',
  bad_target: '목표 몸무게를 30~200 사이 숫자로 적어 주세요.',
  duplicate: '이미 목표가 있습니다. 바꾸려면 총무에게 알려 주세요.',
  network: '연결에 문제가 있습니다. 잠시 뒤 다시 해 주세요.',
};
const messageOf = (e) => MESSAGES[e && e.code] || MESSAGES.network;

function fail(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const ICON = {
  home: '<path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.2v-5.2H9.2V20H5a1 1 0 0 1-1-1z"/>',
  admin: '<circle cx="9" cy="8" r="3.4"/><path d="M2.6 19.6c0-3.2 2.9-5.6 6.4-5.6s6.4 2.4 6.4 5.6M16 4.9a3.4 3.4 0 0 1 0 6.2M18.2 14.4c1.9.8 3.2 2.7 3.2 5.2"/>',
  me: '<circle cx="12" cy="8" r="3.8"/><path d="M4.4 20c0-3.5 3.4-6.2 7.6-6.2s7.6 2.7 7.6 6.2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const MARK = (cls = '') => `<img class="mark ${cls}" src="icons/mark.svg" alt="포동포동" width="88" height="88">`;

/* ---------- 날짜 ---------- */
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

function nextMeasure(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = (8 - today.getDay()) % 7;
  const target = new Date(today);
  target.setDate(today.getDate() + diff);
  const quarter = Math.floor(target.getMonth() / 3) + 1;
  const first = new Date(target.getFullYear(), (quarter - 1) * 3, 1);
  first.setDate(1 + ((8 - first.getDay()) % 7));
  const nth = Math.round((target - first) / (7 * 864e5)) + 1;
  return { diff, target, quarter, nth, todayIndex: (today.getDay() + 6) % 7 };
}

const dateText = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`;
const shortDate = (iso) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
};

/* ---------- 회원 표시 ---------- */
const COLORS = ['green', 'blue', 'violet', 'coral'];
const isAdmin = () => !!state.me && state.me.role === 'admin';
const byId = (id) => state.members.find((m) => m.id === id);

function avatar(m, large = false) {
  const name = String(m.name || '');
  const glyph = name.length >= 3 ? name[1] : name[0] || '';
  const color = COLORS.includes(m.color) ? ` c-${m.color}` : '';
  return `<span class="avatar${large ? ' avatar-lg' : ''}${color}" aria-hidden="true">${esc(glyph)}</span>`;
}

const accountText = (m) => (m.user_id ? `아이디 ${esc(m.username)}` : '아직 가입하지 않음');

/* ---------- 화면: 로그인 전 ---------- */
function viewAuth() {
  const signUp = state.authMode === 'up';
  const fields = signUp
    ? `<label class="field"><span class="field-label">이름</span>
         <input class="input" name="name" maxlength="20" autocomplete="name" required></label>
       <label class="field"><span class="field-label">아이디</span>
         <input class="input" name="username" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false" required>
         <p class="hint">영문 소문자, 숫자, 밑줄로 3~20자</p></label>
       <label class="field"><span class="field-label">비밀번호</span>
         <input class="input" type="password" name="password" maxlength="72" autocomplete="new-password" required>
         <p class="hint">8자 이상</p></label>
       <label class="field"><span class="field-label">비밀번호 확인</span>
         <input class="input" type="password" name="password2" maxlength="72" autocomplete="new-password" required></label>`
    : `<label class="field"><span class="field-label">아이디</span>
         <input class="input" name="username" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
       <label class="field"><span class="field-label">비밀번호</span>
         <input class="input" type="password" name="password" maxlength="72" autocomplete="current-password" required></label>`;

  return `<main class="auth"><div class="auth-box">
    <div class="brand">
      ${MARK('mark-stamp')}
      <p class="brand-name">포동포동</p>
      <p class="brand-tag">4명이 동의한 4사람의 동행</p>
    </div>
    <div class="card">
      ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ''}
      <div class="seg" role="tablist">
        <button type="button" role="tab" aria-selected="${!signUp}" data-act="auth-mode" data-mode="in">로그인</button>
        <button type="button" role="tab" aria-selected="${signUp}" data-act="auth-mode" data-mode="up">가입</button>
      </div>
      <form data-form="${signUp ? 'signup' : 'login'}" novalidate>
        ${fields}
        <p class="form-error" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">${signUp ? '가입 신청' : '로그인'}</button>
        ${signUp ? '<p class="hint" style="text-align:center;margin-top:12px">총무가 승인하면 이용할 수 있습니다.</p>' : ''}
      </form>
    </div>
  </div></main>`;
}

function viewGate(kind) {
  const pending = kind === 'pending';
  return `<main class="auth"><div class="auth-box">
    ${MARK()}
    <h1 class="gate-title">${pending ? '가입 신청을 보냈습니다' : '이용이 중지되었습니다'}</h1>
    <p class="gate-text">${pending
      ? `${esc(state.me.name)}님, 총무가 승인하면 바로 이용할 수 있습니다.`
      : '모임에서 빠진 상태입니다. 다시 들어오려면 총무에게 알려 주세요.'}</p>
    <div class="btn-row">
      ${pending ? '<button class="btn btn-primary btn-block" data-act="recheck">승인됐는지 확인</button>' : ''}
      <button class="btn btn-block" data-act="logout">로그아웃</button>
    </div>
  </div></main>`;
}

function viewError() {
  return `<main class="auth"><div class="auth-box">
    ${MARK()}
    <h1 class="gate-title">연결하지 못했습니다</h1>
    <p class="gate-text">인터넷 연결을 확인한 뒤 다시 불러와 주세요.</p>
    <button class="btn btn-primary btn-block" data-act="recheck">다시 불러오기</button>
  </div></main>`;
}

/* ---------- 화면: 홈 ---------- */
function cardNext() {
  const n = nextMeasure();
  const days = ['월', '화', '수', '목', '금', '토', '일'].map((label, i) => {
    const cls = ['day', i === 0 ? 'measure' : '', i === n.todayIndex ? 'today' : ''].filter(Boolean).join(' ');
    return `<span class="${cls}"><i></i>${label}</span>`;
  }).join('');
  const main = n.diff === 0
    ? '<span class="next-num">오늘</span><span class="next-unit">측정하는 날</span>'
    : `<span class="next-num">${n.diff}</span><span class="next-unit">일 남음</span>`;
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">다음 측정</h2><span class="chip">${n.quarter}분기 ${n.nth}번째 월요일</span></div>
    <div class="next-main">${main}</div>
    <p class="next-date">${dateText(n.target)}</p>
    <div class="week" role="img" aria-label="이번 주. 초록 점이 측정하는 월요일, 테두리가 오늘">${days}</div>
  </section>`;
}

function memberRows(list, { clickable = false } = {}) {
  return `<ul class="rows">${list.map((m) => {
    const inner = `${avatar(m)}
      <span class="row-main">
        <span class="row-name">${esc(m.name)}${m.role === 'admin' ? '<span class="badge badge-admin">총무</span>' : ''}</span>
        <span class="row-meta">${accountText(m)}</span>
      </span>`;
    return clickable
      ? `<li><button class="row" data-act="open-member" data-id="${esc(m.id)}">${inner}<span class="row-end">${icon('chevron')}</span></button></li>`
      : `<li><div class="row">${inner}${m.id === state.me.id ? '<span class="row-end">나</span>' : ''}</div></li>`;
  }).join('')}</ul>`;
}

const kgText = (kg) => String(Number(kg));

// 분기 목표 몸무게. 총무는 누구 것이든, 본인은 아직 없을 때 한 번 정할 수 있다.
function cardTargets(active) {
  const rows = active.map((m) => {
    const kg = state.targets[m.id];
    const mine = m.id === state.me.id;
    const canSet = isAdmin() || (mine && kg == null);
    const end = kg != null
      ? `<span class="target"><b>${esc(kgText(kg))}</b>kg 미만</span>`
      : canSet ? '<span class="badge badge-wait">정하기</span>' : '<span class="row-end">아직 없음</span>';
    const inner = `${avatar(m)}
      <span class="row-main">
        <span class="row-name">${esc(m.name)}${m.role === 'admin' ? '<span class="badge badge-admin">총무</span>' : ''}${mine ? '<span class="badge">나</span>' : ''}</span>
        ${m.user_id ? '' : '<span class="row-meta">아직 가입하지 않음</span>'}
      </span>${end}`;
    return canSet
      ? `<li><button class="row" data-act="open-target" data-id="${esc(m.id)}">${inner}</button></li>`
      : `<li><div class="row">${inner}</div></li>`;
  }).join('');
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">${state.period.quarter}분기 목표 몸무게</h2></div>
    <ul class="rows">${rows}</ul>
    <p class="card-foot">목표보다 낮으면 그 주는 벌금이 면제됩니다. 목표는 분기마다 새로 정합니다.</p>
  </section>`;
}

function viewHome() {
  const active = state.members.filter((m) => m.status === 'active');
  const waiting = state.members.filter((m) => m.status === 'pending').length;
  return `<header class="page-head">
      <h1 class="page-title">${esc(state.me.name)}님, 안녕하세요</h1>
      <p class="page-sub">포동포동 ${active.length}명이 함께하고 있습니다.</p>
    </header>
    <div class="stack">
      ${isAdmin() && waiting ? `<div class="alert"><span>가입 신청 ${waiting}건이 기다리고 있습니다</span><a class="btn btn-sm btn-primary" href="#admin">확인하기</a></div>` : ''}
      ${cardNext()}
      ${cardTargets(active)}
      <section class="card">
        <div class="card-head"><h2 class="card-title">모임 규칙</h2></div>
        <dl class="defs">
          <dt>측정</dt><dd>매주 월요일. 월요일이 휴일이거나 쉬기로 한 주는 건너뜀</dd>
          <dt>기준</dt><dd>분기마다 첫 측정값</dd>
          <dt>벌금</dt><dd>그 분기 최저 몸무게보다 높으면 1만원</dd>
          <dt>면제</dt><dd>목표 몸무게보다 낮거나 한 주 10만보 이상</dd>
          <dt>포상</dt><dd>분기 감량률 1위 10만원, 목표 4주 연속 달성 10만원</dd>
        </dl>
      </section>
    </div>`;
}

/* ---------- 화면: 관리 ---------- */
function viewAdmin() {
  const pending = state.members.filter((m) => m.status === 'pending');
  const active = state.members.filter((m) => m.status === 'active');
  const left = state.members.filter((m) => m.status === 'inactive');

  const pendingCard = pending.length
    ? `<ul class="rows">${pending.map((m) => `<li><div class="row">
          ${avatar(m)}
          <span class="row-main">
            <span class="row-name">${esc(m.name)}<span class="badge badge-wait">승인 대기</span></span>
            <span class="row-meta">아이디 ${esc(m.username)}, ${shortDate(m.created_at)} 신청</span>
          </span>
          <button class="btn btn-sm btn-primary" data-act="open-approve" data-id="${esc(m.id)}">살펴보기</button>
        </div></li>`).join('')}</ul>`
    : '<p class="card-note">기다리는 가입 신청이 없습니다.</p>';

  return `<header class="page-head">
      <h1 class="page-title">관리</h1>
      <p class="page-sub">가입을 승인하고 회원을 더하거나 뺍니다.</p>
    </header>
    <div class="stack">
      <section class="card">
        <div class="card-head"><h2 class="card-title">가입 신청</h2></div>
        ${pendingCard}
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">회원 ${active.length}명</h2>
          <button class="btn btn-sm" data-act="open-add">회원 추가</button></div>
        ${memberRows(active, { clickable: true })}
      </section>
      ${left.length ? `<section class="card">
        <div class="card-head"><h2 class="card-title">모임에서 빠진 사람</h2></div>
        ${memberRows(left, { clickable: true })}
      </section>` : ''}
    </div>`;
}

/* ---------- 화면: 내 정보 ---------- */
function viewMe() {
  const m = state.me;
  return `<header class="page-head"><h1 class="page-title">내 정보</h1></header>
    <div class="stack">
      <section class="card profile">
        ${avatar(m, true)}
        <div>
          <p class="profile-name">${esc(m.name)}${m.role === 'admin' ? '<span class="badge badge-admin">총무</span>' : ''}</p>
          <p class="row-meta">아이디 ${esc(m.username)}</p>
        </div>
      </section>
      <section class="card">
        <ul class="rows">
          <li><button class="row" data-act="open-password"><span class="row-main"><span class="row-name">비밀번호 바꾸기</span></span><span class="row-end">${icon('chevron')}</span></button></li>
          <li><button class="row" data-act="logout"><span class="row-main"><span class="row-name">로그아웃</span></span></button></li>
        </ul>
      </section>
    </div>`;
}

function viewShell() {
  const tabs = [
    { id: 'home', label: '홈', icon: 'home' },
    ...(isAdmin() ? [{ id: 'admin', label: '관리', icon: 'admin' }] : []),
    { id: 'me', label: '내 정보', icon: 'me' },
  ];
  const route = tabs.some((t) => t.id === state.route) ? state.route : 'home';
  const body = route === 'admin' ? viewAdmin() : route === 'me' ? viewMe() : viewHome();
  return `<div class="shell">
    <main class="page">${body}</main>
    <nav class="tabbar" aria-label="메뉴">
      <div class="rail-brand">${MARK()}<span>포동포동</span></div>
      <div class="tabbar-inner">${tabs.map((t) => `<a class="tab" href="#${t.id}" ${t.id === route ? 'aria-current="page"' : ''}>${icon(t.icon)}<span>${t.label}</span></a>`).join('')}</div>
    </nav>
  </div>`;
}

function render() {
  let html;
  if (state.loadError) html = viewError();
  else if (!state.me) html = viewAuth();
  else if (state.me.status !== 'active') html = viewGate(state.me.status);
  else html = viewShell();
  $app.innerHTML = html;
}

/* ---------- 아래 창 ---------- */
function openSheet(html) {
  $sheet.innerHTML = `<div class="sheet-body"><div class="sheet-grip"></div>${html}</div>`;
  if (!$sheet.open) $sheet.showModal();
}
function closeSheet() {
  if ($sheet.open) $sheet.close();
}

let toastTimer;
function toast(text) {
  $toast.textContent = text;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
}

function sheetApprove(m) {
  const slots = state.members.filter((x) => x.status === 'active' && !x.user_id);
  const guess = slots.find((x) => x.name === m.name);
  openSheet(`<h2 class="sheet-title">${esc(m.name)}님의 가입 신청</h2>
    <p class="sheet-sub">아이디 ${esc(m.username)}. 이 사람이 누구인지 골라 주세요.</p>
    <form data-form="approve" data-id="${esc(m.id)}">
      ${slots.map((x) => `<label class="opt"><input type="radio" name="link" value="${esc(x.id)}" ${guess && guess.id === x.id ? 'checked' : ''}>
        <span>${esc(x.name)}<small>이미 있는 회원과 연결합니다</small></span></label>`).join('')}
      <label class="opt"><input type="radio" name="link" value="" ${guess ? '' : 'checked'}>
        <span>새 회원<small>${esc(m.name)} 이름으로 새로 더합니다</small></span></label>
      <p class="form-error" role="alert"></p>
      <div class="btn-row">
        <button class="btn btn-primary btn-block" type="submit">승인</button>
        <button class="btn btn-danger btn-block" type="button" data-act="confirm-reject" data-id="${esc(m.id)}">거절</button>
      </div>
    </form>`);
}

function sheetMember(m) {
  const self = m.id === state.me.id;
  openSheet(`<h2 class="sheet-title">${esc(m.name)}</h2>
    <p class="sheet-sub">${accountText(m)}${m.status === 'inactive' ? ', 모임에서 빠짐' : ''}</p>
    <form data-form="rename" data-id="${esc(m.id)}">
      <label class="field"><span class="field-label">이름</span>
        <input class="input" name="name" maxlength="20" value="${esc(m.name)}" required></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-block" type="submit">이름 저장</button>
    </form>
    <ul class="rows sheet-group">
      ${m.status === 'active' ? `<li><button class="row" data-act="toggle-admin" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">${m.role === 'admin' ? '총무 해제' : '총무로 지정'}</span></span></button></li>` : ''}
      ${m.user_id ? `<li><button class="row" data-act="open-reset" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">비밀번호 다시 정하기</span></span><span class="row-end">${icon('chevron')}</span></button></li>` : ''}
      ${m.status === 'inactive' ? `<li><button class="row" data-act="reactivate" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">다시 들이기</span></span></button></li>` : ''}
      ${m.status === 'active' && !self ? `<li><button class="row" data-act="confirm-remove" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name" style="color:var(--coral-ink)">모임에서 빼기</span></span></button></li>` : ''}
    </ul>
    <p class="form-error" role="alert" id="sheet-error"></p>`);
}

function sheetConfirm({ title, text, action, id, label }) {
  openSheet(`<h2 class="sheet-title">${title}</h2>
    <p class="sheet-sub">${text}</p>
    <p class="form-error" role="alert" id="sheet-error"></p>
    <div class="btn-row">
      <button class="btn btn-danger btn-block" data-act="${action}" data-id="${esc(id)}">${label}</button>
      <button class="btn btn-block" data-act="close-sheet">취소</button>
    </div>`);
}

function sheetReset(m) {
  openSheet(`<h2 class="sheet-title">비밀번호 다시 정하기</h2>
    <p class="sheet-sub">${esc(m.name)}님이 쓸 새 비밀번호를 정해 알려 주세요. 본인이 내 정보에서 다시 바꿀 수 있습니다.</p>
    <form data-form="reset" data-id="${esc(m.id)}">
      <label class="field"><span class="field-label">새 비밀번호</span>
        <input class="input" name="password" maxlength="72" autocomplete="off" autocapitalize="none" spellcheck="false" required>
        <p class="hint">8자 이상</p></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">비밀번호 저장</button>
    </form>`);
}

function sheetTarget(m) {
  const kg = state.targets[m.id];
  openSheet(`<h2 class="sheet-title">${esc(m.name)}님의 ${state.period.quarter}분기 목표</h2>
    <p class="sheet-sub">이 몸무게보다 낮으면 그 주는 벌금이 면제됩니다.${isAdmin() ? '' : ' 정한 뒤에는 총무만 바꿀 수 있습니다.'}</p>
    <form data-form="target" data-id="${esc(m.id)}">
      <label class="field"><span class="field-label">목표 몸무게(kg)</span>
        <input class="input" name="kg" type="number" inputmode="decimal" step="0.1" min="30" max="200" value="${kg != null ? esc(kgText(kg)) : ''}" required></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">목표 저장</button>
    </form>`);
}

function sheetAdd() {
  openSheet(`<h2 class="sheet-title">회원 추가</h2>
    <p class="sheet-sub">이름만 먼저 더해 둡니다. 본인이 가입하면 이 이름과 연결해 승인하세요.</p>
    <form data-form="add">
      <label class="field"><span class="field-label">이름</span>
        <input class="input" name="name" maxlength="20" required></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">회원 추가</button>
    </form>`);
}

function sheetPassword() {
  openSheet(`<h2 class="sheet-title">비밀번호 바꾸기</h2>
    <p class="sheet-sub">새 비밀번호는 8자 이상으로 정해 주세요.</p>
    <form data-form="password">
      <label class="field"><span class="field-label">현재 비밀번호</span>
        <input class="input" type="password" name="current" maxlength="72" autocomplete="current-password" required></label>
      <label class="field"><span class="field-label">새 비밀번호</span>
        <input class="input" type="password" name="password" maxlength="72" autocomplete="new-password" required></label>
      <label class="field"><span class="field-label">새 비밀번호 확인</span>
        <input class="input" type="password" name="password2" maxlength="72" autocomplete="new-password" required></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">비밀번호 바꾸기</button>
    </form>`);
}

/* ---------- 자료 불러오기 ---------- */
async function refresh() {
  try {
    const signedIn = !!(await state.api.currentUserId());
    state.me = signedIn ? await state.api.me() : null;
    if (signedIn && !state.me) {
      // 계정은 남았는데 회원 줄이 없으면 가입이 거절된 것이다.
      await state.api.signOut();
      state.notice = '가입 신청이 받아들여지지 않았습니다. 총무에게 알려 주세요.';
    }
    const active = !!state.me && state.me.status === 'active';
    state.members = active ? await state.api.listMembers() : [];
    // 목표는 다음 측정일이 속한 분기 기준으로 보여 준다(분기가 바뀌기 직전에 새 목표를 받기 위해).
    const next = nextMeasure();
    state.period = { year: next.target.getFullYear(), quarter: next.quarter };
    state.targets = active ? await state.api.listTargets(state.period.year, state.period.quarter) : {};
    state.loadError = false;
  } catch (e) {
    state.loadError = true;
  }
  render();
}

async function done(text) {
  closeSheet();
  await refresh();
  toast(text);
}

/* ---------- 입력 처리 ---------- */
const FORMS = {
  async login(f) {
    await state.api.signIn(f.username, f.password);
    state.notice = '';
    location.hash = '#home';
    await refresh();
  },

  async signup(f) {
    const username = f.username.trim().toLowerCase();
    if (f.name.trim().length < 1) throw fail('bad_name');
    if (!/^[a-z0-9_]{3,20}$/.test(username)) throw fail('bad_username');
    if (f.password.length < 8 || f.password.toLowerCase() === username) throw fail('bad_password');
    if (f.password !== f.password2) throw fail('password_mismatch');
    await state.api.signUp({ username, password: f.password, name: f.name.trim() });
    await state.api.signIn(username, f.password);
    state.notice = '';
    state.authMode = 'in';
    await refresh();
  },

  async approve(f, form) {
    await state.api.approve(form.dataset.id, f.link || null);
    await done('가입을 승인했습니다');
  },

  async rename(f, form) {
    const name = f.name.trim();
    if (name.length < 1) throw fail('bad_name');
    await state.api.updateMember(form.dataset.id, { name });
    await done('이름을 저장했습니다');
  },

  async reset(f, form) {
    if (f.password.length < 8) throw fail('bad_password');
    const m = byId(form.dataset.id);
    await state.api.resetPassword(form.dataset.id, f.password);
    await done(`비밀번호를 저장했습니다. ${m ? m.name + '님에게 ' : ''}알려 주세요`);
  },

  async add(f) {
    const name = f.name.trim();
    if (name.length < 1) throw fail('bad_name');
    await state.api.addMember(name);
    await done('회원을 추가했습니다');
  },

  async target(f, form) {
    const kg = Number(f.kg);
    if (!Number.isFinite(kg) || kg < 30 || kg > 200) throw fail('bad_target');
    const { year, quarter } = state.period;
    await state.api.setTarget(form.dataset.id, year, quarter, Math.round(kg * 100) / 100, isAdmin());
    await done('목표를 저장했습니다');
  },

  async password(f) {
    if (f.password.length < 8) throw fail('bad_password');
    if (f.password !== f.password2) throw fail('password_mismatch');
    await state.api.changeMyPassword(state.me.username, f.current, f.password);
    await done('비밀번호를 바꿨습니다');
  },
};

const ACTIONS = {
  'auth-mode': (el) => { state.authMode = el.dataset.mode; state.notice = ''; render(); },
  'recheck': () => refresh(),
  'logout': async () => { closeSheet(); await state.api.signOut(); state.me = null; state.members = []; render(); },
  'close-sheet': () => closeSheet(),
  'open-approve': (el) => sheetApprove(byId(el.dataset.id)),
  'open-member': (el) => sheetMember(byId(el.dataset.id)),
  'open-reset': (el) => sheetReset(byId(el.dataset.id)),
  'open-add': () => sheetAdd(),
  'open-target': (el) => sheetTarget(byId(el.dataset.id)),
  'open-password': () => sheetPassword(),

  'confirm-reject': (el) => {
    const m = byId(el.dataset.id);
    sheetConfirm({
      title: `${esc(m.name)}님의 가입을 거절할까요?`,
      text: '신청과 계정이 지워집니다. 같은 아이디로 다시 신청할 수 있습니다.',
      action: 'reject', id: m.id, label: '거절',
    });
  },
  'reject': async (el) => { await state.api.reject(el.dataset.id); await done('가입을 거절했습니다'); },

  'confirm-remove': (el) => {
    const m = byId(el.dataset.id);
    sheetConfirm(m.user_id
      ? { title: `${esc(m.name)}님을 모임에서 뺄까요?`, text: '기록은 그대로 남고, 이 사람은 더 이상 들어올 수 없습니다. 나중에 다시 들일 수 있습니다.', action: 'remove', id: m.id, label: '모임에서 빼기' }
      : { title: `${esc(m.name)}님을 지울까요?`, text: '아직 가입하지 않은 회원이라 목록에서 바로 지워집니다.', action: 'delete', id: m.id, label: '지우기' });
  },
  'remove': async (el) => {
    await state.api.updateMember(el.dataset.id, { status: 'inactive', left_at: new Date().toISOString() });
    await done('모임에서 뺐습니다');
  },
  'delete': async (el) => { await state.api.deleteMember(el.dataset.id); await done('회원을 지웠습니다'); },
  'reactivate': async (el) => {
    await state.api.updateMember(el.dataset.id, { status: 'active', left_at: null });
    await done('다시 들였습니다');
  },
  'toggle-admin': async (el) => {
    const m = byId(el.dataset.id);
    const toAdmin = m.role !== 'admin';
    await state.api.updateMember(m.id, { role: toAdmin ? 'admin' : 'member' });
    await done(toAdmin ? '총무로 지정했습니다' : '총무를 해제했습니다');
  },
};

document.addEventListener('click', async (ev) => {
  if (ev.target === $sheet) return closeSheet();
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const action = ACTIONS[el.dataset.act];
  if (!action) return;
  el.disabled = true;
  try {
    await action(el);
  } catch (e) {
    const box = document.getElementById('sheet-error');
    if ($sheet.open && box) box.textContent = messageOf(e);
    else toast(messageOf(e));
  } finally {
    el.disabled = false;
  }
});

document.addEventListener('submit', async (ev) => {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  ev.preventDefault();
  const handler = FORMS[form.dataset.form];
  const button = form.querySelector('button[type="submit"]');
  const errorBox = form.querySelector('.form-error');
  const values = Object.fromEntries(new FormData(form));
  if (button.disabled) return;
  button.disabled = true;
  errorBox.textContent = '';
  try {
    await handler(values, form);
  } catch (e) {
    errorBox.textContent = messageOf(e);
  } finally {
    button.disabled = false;
  }
});

function syncRoute() {
  state.route = (location.hash || '#home').slice(1);
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (local && params.has('demo')) {
    // 내 PC에서 화면만 살펴볼 때 쓰는 가짜 자료. 실제 서버에는 닿지 않는다.
    const { createDemoApi } = await import('./demo.js');
    state.api = createDemoApi(params.get('demo'));
  } else {
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    state.api = createApi(sb, EMAIL_DOMAIN);
  }
  state.api.onAuthChange((event) => {
    if (event === 'SIGNED_OUT' && state.me) { state.me = null; state.members = []; render(); }
  });
  window.addEventListener('hashchange', () => { syncRoute(); closeSheet(); render(); window.scrollTo(0, 0); });
  syncRoute();
  await refresh();
}

boot();
