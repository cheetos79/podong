import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { createApi } from './api.js';
import { buildStats, winnerOf } from './stats.js';

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const FINE_WON = 10000;

const state = {
  api: null,
  me: null,
  members: [],
  targets: {},
  period: { year: 0, quarter: 0 }, // 다음 측정일이 속한 분기(목표 카드)
  now: { year: 0, quarter: 0 },    // 오늘이 속한 분기(이번 주 기록)
  view: null,                      // 기록 탭에서 보고 있는 분기
  results: {},                     // '2026-4' → 그 분기 기록
  all: null,                       // 모든 분기의 기록(분석 화면을 열 때 받아 온다)
  allBusy: false,
  allError: false,
  stats: null,                     // 분석 화면의 계산 결과
  statsWho: '',                    // 분석 화면에서 고른 사람(비어 있으면 전체)
  summary: [],
  ledger: [],
  restWeeks: [],
  failures: null,
  route: 'home',
  notice: '',
  loadError: false,
};

const MESSAGES = {
  bad_pin: '번호가 맞지 않습니다. 휴대폰 번호 뒷 4자리를 확인해 주세요.',
  locked: '틀린 입력이 여러 번 있어 잠시 막아 두었습니다. 15분쯤 뒤에 다시 해 주세요.',
  pin_format: '번호는 숫자 4자리로 적어 주세요.',
  pin_taken: '다른 회원이 이미 쓰는 번호입니다. 다른 4자리로 정해 주세요.',
  bad_name: '이름을 1~20자로 적어 주세요.',
  not_admin: '총무만 할 수 있는 일입니다.',
  not_allowed: '지금은 할 수 없는 일입니다. 본인은 이번 주 자기 기록만 넣고 고칠 수 있습니다.',
  last_admin: '총무가 한 명뿐이라 바꿀 수 없습니다. 다른 사람을 먼저 총무로 지정하세요.',
  has_records: '기록이 있는 회원은 지울 수 없습니다. 모임에서 빼기를 써 주세요.',
  bad_target: '목표 몸무게를 30~200 사이 숫자로 적어 주세요.',
  target_exists: '이미 목표가 있습니다. 바꾸려면 총무에게 알려 주세요.',
  bad_weight: '몸무게를 30~250 사이 숫자로 적어 주세요.',
  bad_steps: '걸음수는 0 이상의 숫자로 적어 주세요.',
  bad_amount: '금액을 1원 이상 숫자로 적어 주세요.',
  bad_date: '날짜를 골라 주세요.',
  bad_value: '값이 범위를 벗어났습니다. 다시 확인해 주세요.',
  dup_week: '그 주에는 이미 기록이 있습니다. 있는 기록을 눌러 고쳐 주세요.',
  dup_rest: '이미 쉬는 주로 들어 있습니다.',
  duplicate: '이미 들어 있습니다.',
  bad_image: '이 사진은 열 수 없습니다. JPG나 PNG 사진으로 다시 올려 주세요.',
  too_big: '사진이 너무 큽니다. 다른 사진으로 올려 주세요.',
  photo_busy: '사진을 읽는 중입니다. 잠시만 기다려 주세요.',
  need_photo: '체중계 사진을 먼저 올려 주세요.',
  save_failed: '파일을 저장하지 못했습니다. 다시 해 주세요.',
  not_signed_in: '로그인이 풀렸습니다. 다시 들어와 주세요.',
  network: '연결에 문제가 있습니다. 잠시 뒤 다시 해 주세요.',
};
const messageOf = (e) => MESSAGES[e && e.code] || MESSAGES.network;

function fail(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// 서버가 준 오류 이름을 이 자리에 맞는 이름으로 바꿔 다시 던진다.
async function renamed(promise, map) {
  try {
    return await promise;
  } catch (e) {
    throw map[e.code] ? fail(map[e.code]) : e;
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const ICON = {
  home: '<path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.2v-5.2H9.2V20H5a1 1 0 0 1-1-1z"/>',
  log: '<path d="M5 20v-8M12 20V5M19 20v-5"/>',
  ledger: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10.5h18M15.5 15h2"/>',
  stats: '<path d="M3.5 17.5 9 11l4 3.5L20.5 6M15.5 6h5v5"/>',
  admin: '<circle cx="9" cy="8" r="3.4"/><path d="M2.6 19.6c0-3.2 2.9-5.6 6.4-5.6s6.4 2.4 6.4 5.6M16 4.9a3.4 3.4 0 0 1 0 6.2M18.2 14.4c1.9.8 3.2 2.7 3.2 5.2"/>',
  me: '<circle cx="12" cy="8" r="3.8"/><path d="M4.4 20c0-3.5 3.4-6.2 7.6-6.2s7.6 2.7 7.6 6.2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  camera: '<path d="M4 9a2 2 0 0 1 2-2h1.7l1.3-2h6l1.3 2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.3"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const MARK = (cls = '') => `<img class="mark ${cls}" src="icons/mark.svg" alt="포동포동" width="88" height="88">`;

/* ---------- 날짜 ---------- */
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const today = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const quarterOf = (d) => ({ year: d.getFullYear(), quarter: Math.floor(d.getMonth() / 3) + 1 });
const keyOf = (p) => `${p.year}-${p.quarter}`;
const quarterText = (p) => `${p.year}년 ${p.quarter}분기`;

const dateText = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`;
const dayText = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일`;
const dotDate = (d) => `${d.getMonth() + 1}.${d.getDate()}`;

const isRest = (mondayIso) => state.restWeeks.some((w) => w.week_start === mondayIso);

// 다음 측정일. 쉬는 주로 정한 월요일은 건너뛴다.
function nextMeasure() {
  const base = today();
  let target = addDays(base, (8 - base.getDay()) % 7);
  const skipped = [];
  while (isRest(iso(target)) && skipped.length < 26) {
    skipped.push(target);
    target = addDays(target, 7);
  }
  const { quarter } = quarterOf(target);
  const first = new Date(target.getFullYear(), (quarter - 1) * 3, 1);
  first.setDate(1 + ((8 - first.getDay()) % 7));
  const nth = Math.round((target - first) / (7 * 864e5)) + 1;
  return { diff: Math.round((target - base) / 864e5), target, quarter, nth, skipped, todayIndex: (base.getDay() + 6) % 7 };
}

/* ---------- 숫자 ---------- */
const kgText = (kg) => String(Number(kg));
const won = (n) => `${Math.abs(n).toLocaleString('ko-KR')}원`;
const signedWon = (n) => `${n < 0 ? '-' : '+'}${won(n)}`;

/* ---------- 판정 ---------- */
const VERDICT = {
  baseline: { label: '기준', short: '기준', cls: '' },
  pass: { label: '통과', short: '통과', cls: 'v-ok' },
  exempt_target: { label: '목표 면제', short: '목표 면제', cls: 'v-ok' },
  exempt_steps: { label: '걸음수 면제', short: '걸음 면제', cls: 'v-ok' },
  fine: { label: '벌금', short: '벌금', cls: 'v-fine' },
  waived: { label: '면제', short: '면제', cls: '' },
  pending: { label: '판정 대기', short: '대기', cls: 'v-wait' },
};
const RULINGS = ['baseline', 'pass', 'exempt_target', 'exempt_steps', 'fine', 'waived'];
const verdictChip = (verdict, short = false) => {
  const v = VERDICT[verdict] || VERDICT.pending;
  return `<span class="v ${v.cls}">${short ? v.short : v.label}</span>`;
};

function verdictReason(r) {
  if (r.ruling) return r.source === 'import' ? '옮겨 온 기록(엑셀, 카톡 기준)' : '총무가 정한 판정';
  switch (r.verdict) {
    case 'baseline': return '분기 첫 측정이라 이 몸무게가 기준이 됩니다.';
    case 'pass': return `분기 최저 ${kgText(r.prev_min)}kg보다 높지 않아 통과입니다.`;
    case 'exempt_target': return `분기 최저보다 높지만 목표 ${kgText(r.target_kg)}kg보다 낮아 면제입니다.`;
    case 'exempt_steps': return `분기 최저보다 높지만 ${Number(r.steps).toLocaleString('ko-KR')}보를 걸어 면제입니다.`;
    case 'fine': return `분기 최저 ${kgText(r.prev_min)}kg보다 높아 벌금 1만원입니다.`;
    default: return r.weight_kg == null
      ? '몸무게가 없어 총무 판정을 기다립니다.'
      : '앞선 주의 몸무게가 비어 있어 자동으로 판정하지 못했습니다. 총무가 판정합니다.';
  }
}

/* ---------- 회원 표시 ---------- */
const COLORS = ['green', 'blue', 'violet', 'coral'];
const isAdmin = () => !!state.me && state.me.role === 'admin';
const byId = (id) => state.members.find((m) => m.id === id);
const nameOf = (id) => (byId(id) ? byId(id).name : '');

function avatar(m, size = '') {
  const name = String(m.name || '');
  const glyph = name.length >= 3 ? name[1] : name[0] || '';
  const color = COLORS.includes(m.color) ? ` c-${m.color}` : '';
  return `<span class="avatar${size ? ` avatar-${size}` : ''}${color}" aria-hidden="true">${esc(glyph)}</span>`;
}

const accessText = (m) => {
  if (!m.pin_set_at) return '들어오는 번호가 없음';
  return m.user_id ? '들어온 적 있음' : '아직 들어온 적 없음';
};

/* ---------- 자료 고르기 ---------- */
const resultsOf = (p) => state.results[keyOf(p)] || [];
const findResult = (id) => Object.values(state.results).flat().find((r) => r.id === id);
const thisMonday = () => iso(mondayOf(today()));
const weekRows = () => resultsOf(state.now).filter((r) => r.week_start === thisMonday());

function quarterList() {
  const map = new Map();
  const add = (p) => map.set(keyOf(p), { year: p.year, quarter: p.quarter });
  state.summary.forEach(add);
  state.ledger.forEach(add);
  add(state.now);
  return [...map.values()].sort((a, b) => a.year - b.year || a.quarter - b.quarter);
}

// 장부: 벌금은 확인이 끝난 기록에서 세고, 나머지 돈은 장부 내역에서 더한다.
function ledgerModel() {
  const quarters = quarterList().map((p) => ({ ...p, fines: 0, unconfirmed: 0, pending: 0, entries: [], other: 0, balance: 0 }));
  const at = (p) => quarters.find((x) => x.year === p.year && x.quarter === p.quarter);
  for (const s of state.summary) {
    const x = at(s);
    x.fines += s.fines;
    x.unconfirmed += s.fines_unconfirmed;
    x.pending += s.pending;
  }
  for (const e of state.ledger) {
    const x = at(e);
    x.entries.push(e);
    x.other += e.delta_won;
  }
  let balance = 0;
  for (const x of quarters) {
    balance += x.fines * FINE_WON + x.other;
    x.balance = balance;
  }
  const total = (field) => quarters.reduce((sum, x) => sum + x[field], 0);
  return { quarters, balance, fines: total('fines'), unconfirmed: total('unconfirmed'), pending: total('pending') };
}

// 분기 시상자: 분기 첫 몸무게와 마지막 몸무게를 견줘 감소율이 가장 큰 사람(계산은 stats.js).
// 이번 분기는 지금까지의 1위다.
const quarterWinner = (p) => winnerOf(state.summary, p);

/* ---------- 사진(체중계, 걸음수 화면) ---------- */
// 이 날부터는 본인이 넣는 기록에 체중계 사진이 있어야 한다. 그 전에는 사진 없이도 저장된다.
const PHOTO_REQUIRED_FROM = '2027-01-01';
const SHOTS = {
  weight: { title: '체중계 사진', guide: '숫자가 크게 보이게 찍어 주세요', field: 'kg' },
  steps: { title: '걸음수 화면', guide: '삼성 헬스 걸음 수의 7일 화면', field: 'steps' },
};
const NO_SHOT = '올린 사진이 없습니다';
const readText = (kind, v) => (kind === 'weight' ? `${kgText(v)}kg` : `${Number(v).toLocaleString('ko-KR')}보`);

// 방금 올린 사진에 대해 알려 줄 말.
function freshNote(kind, p) {
  const d = p.read_detail || {};
  const read = p.read_value != null ? `읽은 값 ${readText(kind, p.read_value)}.` : '';
  switch (p.read_status) {
    case 'ok':
      return { tone: 'ok', text: `${read} 맞는지 확인해 주세요.` };
    case 'unsure':
      if (d.reason === 'range') return { tone: 'warn', text: `${read} 화면의 기간(${d.range})이 이번 측정과 맞지 않아 보입니다.` };
      if (d.reason === 'average') return { tone: 'warn', text: `${read} 하루 평균과 맞지 않으니 꼭 확인해 주세요.` };
      return { tone: 'warn', text: `${read} 숫자가 또렷하지 않으니 꼭 확인해 주세요.` };
    case 'unreadable':
      return { tone: 'warn', text: '숫자를 읽지 못했습니다. 직접 적어 주세요.' };
    case 'wrong_kind':
      if (kind === 'weight') return { tone: 'warn', text: '체중계 사진이 아닌 것 같습니다. 다시 올리거나 직접 적어 주세요.' };
      return { tone: 'warn', text: d.reason === 'not_week'
        ? '7일 화면이 아닙니다. 걸음 수에서 7일을 골라 다시 올려 주세요.'
        : '걸음 수 화면이 아닌 것 같습니다. 다시 올리거나 직접 적어 주세요.' };
    case 'no_reader':
      return { tone: '', text: '사진을 올렸습니다. 숫자는 직접 적어 주세요.' };
    default:
      return { tone: 'warn', text: d.reason === 'limit'
        ? '오늘은 자동 읽기를 많이 써서 쉬는 중입니다. 숫자는 직접 적어 주세요.'
        : '사진은 올렸지만 숫자를 읽지 못했습니다. 직접 적어 주세요.' };
  }
}

// 전에 올려 둔 사진에 대해 알려 줄 말. saved 는 기록에 들어 있는 값(고치는 창에서는 칸에 적힌 값).
function storedNote(kind, p, saved, savedLabel) {
  if (p.read_value == null) return { tone: '', text: '올린 사진이 있습니다. 숫자는 자동으로 읽지 못했습니다.' };
  const read = `사진에서 읽은 값 ${readText(kind, p.read_value)}${p.read_status === 'unsure' ? '(확실하지 않음)' : ''}`;
  return saved != null && Number(saved) !== Number(p.read_value)
    ? { tone: 'warn', text: `${read}, ${savedLabel} ${readText(kind, saved)}. 서로 다릅니다.` }
    : { tone: '', text: read };
}

const shotsOpen = ({ member, week, kg = null, steps = null, editable }) => `<div class="shots" data-member="${esc(member)}" data-week="${esc(week)}" data-kg="${kg ?? ''}" data-steps="${steps ?? ''}"${editable ? ' data-editable' : ''}>`;

function shotRow(kind, editable) {
  const s = SHOTS[kind];
  return `<div class="shot" data-shot="${kind}">
    <a class="shot-thumb" target="_blank" rel="noopener">${icon('camera')}</a>
    <div class="shot-main"><b class="shot-title">${s.title}</b><p class="shot-note">${editable ? s.guide : NO_SHOT}</p></div>
    ${editable ? `<label class="shot-pick"><span>올리기</span><input type="file" accept="image/*" data-shot-file aria-label="${s.title} 올리기"></label>` : ''}
  </div>`;
}

function noteShot(el, text, tone = '') {
  el.querySelector('.shot-note').textContent = text;
  el.dataset.tone = tone;
}

function paintShot(el, { url = null, text, tone = '', busy = false, has = false }) {
  const thumb = el.querySelector('.shot-thumb');
  const old = thumb.dataset.blob;
  if (old && old !== url) {
    URL.revokeObjectURL(old);
    delete thumb.dataset.blob;
  }
  if (url) {
    thumb.innerHTML = `<img src="${esc(url)}" alt="${SHOTS[el.dataset.shot].title} 크게 보기">`;
    thumb.setAttribute('href', url);
    if (url.startsWith('blob:')) thumb.dataset.blob = url;
  } else {
    thumb.innerHTML = icon('camera');
    thumb.removeAttribute('href');
  }
  noteShot(el, text, tone);
  el.dataset.has = has ? '1' : '';
  el.classList.toggle('busy', busy);
  const pick = el.querySelector('.shot-pick');
  if (pick) {
    pick.querySelector('span').textContent = has || busy ? '다시 올리기' : '올리기';
    pick.querySelector('input').disabled = busy;
  }
}

// 열려 있는 창의 사진 칸에 서버에 있는 사진을 채운다.
let shotsReady = Promise.resolve();
function hydrateShots() {
  const box = $sheet.querySelector('.shots');
  if (!box) return;
  const { member, week } = box.dataset;
  const idle = 'editable' in box.dataset ? null : NO_SHOT;
  const stamp = `${member}|${week}`;
  box.dataset.stamp = stamp;
  for (const el of box.querySelectorAll('.shot:not(.busy)')) paintShot(el, { text: idle || SHOTS[el.dataset.shot].guide });
  if (!member || !week) return;
  shotsReady = state.api.listProofs(member, week).then((proofs) => {
    if (!box.isConnected || box.dataset.stamp !== stamp) return;
    for (const p of proofs) {
      const el = box.querySelector(`.shot[data-shot="${p.kind}"]:not(.busy)`);
      if (!el) continue;
      const form = box.closest('form');
      const saved = form ? form.elements[SHOTS[p.kind].field].value : box.dataset[SHOTS[p.kind].field];
      paintShot(el, { url: p.url, has: true, ...storedNote(p.kind, p, saved === '' ? null : Number(saved), form ? '적힌 값' : '기록된 값') });
    }
  }).catch(() => {});
}

// 총무가 기록의 날짜나 회원을 바꾸면 그 주, 그 사람의 사진으로 다시 맞춘다.
function syncShots(form) {
  const box = form.querySelector('.shots');
  if (!box) return;
  const date = form.elements.date.value;
  const week = date ? iso(mondayOf(parseISO(date))) : '';
  const member = form.elements.member ? form.elements.member.value : box.dataset.member;
  Object.assign(box.dataset, { week, member });
  hydrateShots();
}

// 올리기 전에 사진을 줄인다. 다시 그리면서 찍은 곳 같은 사진 속 부가 정보도 빠진다.
// turn 이 참이면 시계 방향으로 90도 돌려 그린다.
async function shrinkImage(file, turn = false) {
  const MAX_SIDE = 2400;
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (_) {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(fail('bad_image')); };
      img.src = url;
    });
  }
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = turn ? h : w;
  canvas.height = turn ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (turn) {
    ctx.translate(h, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.drawImage(source, 0, 0, w, h);
  if (source.close) source.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw fail('bad_image');
  return blob;
}

// 사진을 고르면 서버에 올리고, 읽은 숫자를 그 창의 칸에 채운다. 저장은 사람이 확인한 뒤에 한다.
async function pickShot(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const el = input.closest('.shot');
  const box = el.closest('.shots');
  const form = el.closest('form');
  const kind = el.dataset.shot;
  const { member, week } = box.dataset;
  if (!member || !week) return noteShot(el, '측정한 날을 먼저 골라 주세요.', 'warn');
  let blob;
  try {
    blob = await shrinkImage(file);
  } catch (e) {
    return noteShot(el, MESSAGES.bad_image, 'warn');
  }
  const url = URL.createObjectURL(blob);
  paintShot(el, { url, text: '사진을 읽는 중입니다', busy: true });
  try {
    let res = await state.api.submitProof({ memberId: member, weekStart: week, kind, blob });
    // 숫자가 옆으로 누운 체중계 사진은 못 읽는 일이 있어, 90도 돌린 사본으로 한 번 더 읽어 본다.
    if (kind === 'weight' && res.status === 'unreadable') {
      try {
        const turned = await shrinkImage(file, true);
        const again = await state.api.rereadProof({ memberId: member, weekStart: week, kind, blob: turned });
        if (again.value != null) res = again;
      } catch (_) { /* 다시 읽기가 안 되면 처음 결과를 그대로 알린다 */ }
    }
    if (!el.isConnected) return;
    paintShot(el, { url, has: true, ...freshNote(kind, { read_status: res.status, read_value: res.value, read_detail: res.detail }) });
    const field = form && form.elements[SHOTS[kind].field];
    if (field && res.value != null) field.value = kind === 'weight' ? kgText(res.value) : String(res.value);
  } catch (e) {
    if (!el.isConnected) return;
    el.classList.remove('busy');
    hydrateShots(); // 서버에 남아 있는 상태로 되돌린 뒤 왜 안 됐는지 알린다
    await shotsReady;
    noteShot(el, messageOf(e), 'warn');
  }
}

/* ---------- 화면: 들어오기 전 ---------- */
function viewAuth() {
  return `<main class="auth"><div class="auth-box">
    <div class="brand">
      ${MARK('mark-stamp')}
      <p class="brand-name">포동포동</p>
    </div>
    <div class="card">
      ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ''}
      <form data-form="login" novalidate>
        <label class="pin-label" for="pin">휴대폰 번호 뒷 4자리</label>
        <div class="pin">
          <input class="pin-input" id="pin" name="pin" type="tel" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" data-digits autofocus>
          <div class="pin-cells" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        </div>
        <p class="form-error" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">들어가기</button>
        <p class="hint pin-hint">한 번 들어오면 이 기기에서는 다시 묻지 않습니다.</p>
      </form>
    </div>
  </div></main>`;
}

function viewGate() {
  return `<main class="auth"><div class="auth-box">
    ${MARK()}
    <h1 class="gate-title">이용이 중지되었습니다</h1>
    <p class="gate-text">모임에서 빠진 상태입니다. 다시 들어오려면 총무에게 알려 주세요.</p>
    <div class="btn-row">
      <button class="btn btn-block" data-act="logout">나가기</button>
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
  const restNow = isRest(thisMonday());
  const days = ['월', '화', '수', '목', '금', '토', '일'].map((label, i) => {
    const cls = ['day', i === 0 && !restNow ? 'measure' : '', i === n.todayIndex ? 'today' : ''].filter(Boolean).join(' ');
    return `<span class="${cls}"><i></i>${label}</span>`;
  }).join('');
  const main = n.diff === 0
    ? '<span class="next-num">오늘</span><span class="next-unit">측정하는 날</span>'
    : `<span class="next-num">${n.diff}</span><span class="next-unit">일 남음</span>`;
  const skipped = n.skipped.length
    ? `<p class="next-skip">${n.skipped.map(dayText).join(', ')}은 쉬는 주라 건너뜁니다.</p>` : '';
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">다음 측정</h2><span class="chip">${n.quarter}분기 ${n.nth}번째 월요일</span></div>
    <div class="next-main">${main}</div>
    <p class="next-date">${dateText(n.target)}</p>
    ${skipped}
    <div class="week" role="img" aria-label="이번 주. 초록 점이 측정하는 월요일, 테두리가 오늘">${days}</div>
  </section>`;
}

// 이번 주 기록. 본인은 여기서 자기 몸무게를 넣고 고친다.
function cardWeek(active) {
  const monday = mondayOf(today());
  const rest = state.restWeeks.find((w) => w.week_start === iso(monday));
  const badge = `<span class="badge">${dayText(monday)} 주</span>`;
  const headOf = (end) => `<div class="card-head"><h2 class="card-title">이번 주 기록</h2>${end}</div>`;
  // 총무는 기록 화면과 같은 '기록 넣기'를 여기서도 쓴다.
  const head = headOf(isAdmin()
    ? `<span class="card-head-end">${badge}<button class="btn btn-sm" data-act="open-record-new">기록 넣기</button></span>`
    : badge);
  if (rest) {
    return `<section class="card">${headOf(badge)}
      <p class="week-rest">이번 주는 쉬는 주입니다.</p>
      <p class="card-note">${rest.reason ? esc(rest.reason) : '측정과 판정이 없습니다.'}</p>
    </section>`;
  }
  const rows = weekRows();
  const mine = rows.find((r) => r.member_id === state.me.id);
  const myWeights = resultsOf(state.now).filter((r) => r.member_id === state.me.id && r.weight_kg != null).map((r) => r.weight_kg);
  const facts = [
    myWeights.length ? `이번 분기 최저 ${kgText(Math.min(...myWeights))}kg` : '',
    mine && mine.target_kg != null ? `목표 ${kgText(mine.target_kg)}kg 미만` : '',
  ].filter(Boolean).join(', ');

  let top;
  if (mine && mine.weight_kg != null) {
    top = `<div class="next-main"><span class="next-num">${esc(kgText(mine.weight_kg))}</span><span class="next-unit">kg</span>${verdictChip(mine.verdict)}</div>
      ${facts ? `<p class="next-date">${facts}</p>` : ''}
      <button class="btn btn-sm week-edit" data-act="open-entry">고치기</button>`;
  } else {
    top = `${mine ? `<p class="week-rest">몸무게가 아직 없습니다 ${verdictChip(mine.verdict)}</p>` : ''}
      <button class="btn btn-primary btn-block" data-act="open-entry">이번 주 몸무게 기록하기</button>
      ${facts ? `<p class="hint week-facts">${facts}</p>` : ''}`;
  }

  const others = active.filter((m) => m.id !== state.me.id).map((m) => {
    const r = rows.find((x) => x.member_id === m.id);
    const end = r
      ? `<span class="week-kg">${r.weight_kg != null ? `<b>${esc(kgText(r.weight_kg))}</b>kg` : '<i>몸무게 없음</i>'}</span>${verdictChip(r.verdict)}`
      : '<span class="row-end">아직 없음</span>';
    const inner = `${avatar(m)}<span class="row-main"><span class="row-name">${esc(m.name)}${r && r.needs_check ? '<span class="dot-check" title="확인 필요"></span>' : ''}</span></span>${end}`;
    return r
      ? `<li><button class="row" data-act="open-cell" data-id="${esc(r.id)}">${inner}</button></li>`
      : `<li><div class="row">${inner}</div></li>`;
  }).join('');

  return `<section class="card">${head}
    <div class="week-me">${top}</div>
    ${others ? `<ul class="rows week-others">${others}</ul>` : ''}
  </section>`;
}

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
  return `<header class="page-head">
      <h1 class="page-title">${esc(state.me.name)}님, 안녕하세요</h1>
      <p class="page-sub">포동포동 ${active.length}명이 함께하고 있습니다.</p>
    </header>
    <div class="stack">
      ${cardNext()}
      ${cardWeek(active)}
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

/* ---------- 화면: 기록 ---------- */
function quarterNav() {
  const list = quarterList();
  const i = list.findIndex((p) => keyOf(p) === keyOf(state.view));
  return `<div class="qnav">
    <button class="icon-btn" data-act="quarter-move" data-step="-1" aria-label="앞 분기" ${i <= 0 ? 'disabled' : ''}>${icon('back')}</button>
    <span class="qnav-label">${quarterText(state.view)}</span>
    <button class="icon-btn" data-act="quarter-move" data-step="1" aria-label="다음 분기" ${i < 0 || i >= list.length - 1 ? 'disabled' : ''}>${icon('chevron')}</button>
  </div>`;
}

// 주별 기록에서 연도와 분기를 바로 골라 예전 기록으로 간다. 기록이 있는 분기만 나온다.
function quarterPick() {
  const list = quarterList();
  const years = [...new Set(list.map((p) => p.year))].sort((a, b) => b - a);
  const quarters = list.filter((p) => p.year === state.view.year);
  return `<div class="qpick">
      <select class="qpick-select" data-pick="year" aria-label="연도">${years.map((y) => `<option value="${y}" ${y === state.view.year ? 'selected' : ''}>${y}년</option>`).join('')}</select>
      <select class="qpick-select" data-pick="quarter" aria-label="분기">${quarters.map((p) => `<option value="${p.quarter}" ${p.quarter === state.view.quarter ? 'selected' : ''}>${p.quarter}분기</option>`).join('')}</select>
    </div>`;
}

async function pickQuarter(el) {
  const box = el.closest('.qpick');
  const year = Number(box.querySelector('[data-pick="year"]').value);
  const quarter = Number(box.querySelector('[data-pick="quarter"]').value);
  // 연도를 바꿨는데 그 해에 같은 분기가 없으면 그 해의 마지막 분기로 간다.
  const inYear = quarterList().filter((p) => p.year === year);
  const p = inYear.find((x) => x.quarter === quarter) || inYear[inYear.length - 1];
  if (!p) return;
  try {
    await loadResults(p);
    state.view = p;
  } catch (e) {
    toast(messageOf(e));
  }
  render();
  const again = document.querySelector(`.qpick [data-pick="${el.dataset.pick}"]`);
  if (again) again.focus();
}

function viewLog() {
  const rows = resultsOf(state.view);
  const stats = state.summary.filter((s) => keyOf(s) === keyOf(state.view));
  const cols = state.members.filter((m) => m.status === 'active' || rows.some((r) => r.member_id === m.id));

  // 분기 요약: 시작 → 최근, 시작 대비 변화, 벌금 횟수
  const changes = stats.filter((s) => s.first_kg != null && s.weighed >= 2).map((s) => ({ id: s.member_id, rate: s.last_kg / s.first_kg - 1 }));
  const best = quarterWinner(state.view);
  const isNow = keyOf(state.view) === keyOf(state.now);
  const summaryRows = cols.map((m) => {
    const s = stats.find((x) => x.member_id === m.id);
    const change = changes.find((c) => c.id === m.id);
    const meta = s && s.first_kg != null
      ? `시작 ${kgText(s.first_kg)}kg, 최근 ${kgText(s.last_kg)}kg`
      : '몸무게 기록 없음';
    const fines = s ? s.fines : 0;
    const extra = s && s.fines_unconfirmed ? `, 확인 필요 ${s.fines_unconfirmed}회` : '';
    return `<li><div class="row">${avatar(m)}
      <span class="row-main">
        <span class="row-name">${esc(m.name)}${best && best.id === m.id ? `<span class="badge badge-lead">${isNow ? '지금 1위' : '시상자'}</span>` : ''}</span>
        <span class="row-meta">${meta}</span>
      </span>
      <span class="delta"><b>${change ? `${change.rate > 0 ? '+' : ''}${(change.rate * 100).toFixed(1)}%` : '-'}</b><small>벌금 ${fines}회${extra}</small></span>
    </div></li>`;
  }).join('');
  const fineCount = stats.reduce((sum, s) => sum + s.fines, 0);
  const toCheck = stats.reduce((sum, s) => sum + s.to_check, 0);

  // 주별 표: 최근 주가 위
  const start = new Date(state.view.year, (state.view.quarter - 1) * 3, 1);
  const end = new Date(state.view.year, state.view.quarter * 3, 0);
  const weeks = new Map();
  for (const r of rows) {
    if (!weeks.has(r.week_start)) weeks.set(r.week_start, { label: r.measured_on, cells: {} });
    const w = weeks.get(r.week_start);
    if (r.measured_on < w.label) w.label = r.measured_on;
    w.cells[r.member_id] = r;
  }
  for (const w of state.restWeeks) {
    const d = parseISO(w.week_start);
    if (d >= start && d <= end && !weeks.has(w.week_start)) weeks.set(w.week_start, { label: w.week_start, rest: w });
  }
  const body = [...weeks.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([weekStart, w]) => {
    const head = `<th scope="row">${dotDate(parseISO(w.label))}</th>`;
    if (w.rest) return `<tr class="rest">${head}<td colspan="${cols.length}">쉬는 주${w.rest.reason ? ` (${esc(w.rest.reason)})` : ''}</td></tr>`;
    const cells = cols.map((m) => {
      const r = w.cells[m.id];
      if (r) {
        return `<td><button class="cell${r.needs_check ? ' chk' : ''}" data-act="open-cell" data-id="${esc(r.id)}" aria-label="${esc(m.name)} ${dotDate(parseISO(r.measured_on))}">
          <b>${r.weight_kg != null ? esc(kgText(r.weight_kg)) : '-'}</b>${verdictChip(r.verdict, true)}</button></td>`;
      }
      return isAdmin()
        ? `<td><button class="cell cell-add" data-act="open-record-new" data-member="${esc(m.id)}" data-date="${esc(weekStart)}" aria-label="${esc(m.name)} 기록 넣기">${icon('plus')}</button></td>`
        : '<td><span class="cell cell-none">-</span></td>';
    }).join('');
    return `<tr>${head}${cells}</tr>`;
  }).join('');

  const table = weeks.size
    ? `<div class="log-wrap"><table class="log" style="--cols:${cols.length}">
        <thead><tr><th></th>${cols.map((m) => `<th scope="col">${avatar(m, 'sm')}<span>${esc(m.name)}</span></th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
      </table></div>
      <p class="legend">${verdictChip('pass')}${verdictChip('exempt_target')}${verdictChip('fine')}${verdictChip('pending')}<span><i class="dot-check"></i>확인 필요</span></p>`
    : '<p class="card-note">이 분기에는 아직 기록이 없습니다.</p>';

  const check = toCheck
    ? (isAdmin()
      ? `<div class="alert"><span>확인이 필요한 기록 ${toCheck}건. 칸을 눌러 살펴보세요.</span><button class="btn btn-sm btn-primary" data-act="ask-confirm-quarter">모두 확인</button></div>`
      : `<div class="alert"><span>총무 확인을 기다리는 기록이 ${toCheck}건 있습니다.</span></div>`)
    : '';

  return `<header class="page-head">
      <h1 class="page-title">기록</h1>
      <p class="page-sub">분기마다 첫 몸무게가 기준이고, 그 분기 최저보다 높으면 벌금입니다.</p>
    </header>
    <div class="stack">
      ${quarterNav()}
      ${check}
      <section class="card">
        <div class="card-head"><h2 class="card-title">분기 요약</h2><span class="chip chip-plain">벌금 ${fineCount}회 ${won(fineCount * FINE_WON)}</span></div>
        <ul class="rows">${summaryRows}</ul>
        <p class="card-foot">퍼센트는 분기 첫 몸무게와 가장 최근 몸무게를 견준 값입니다.</p>
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">주별 기록<span class="card-title-sub">${quarterText(state.view)}</span></h2>
          ${isAdmin() ? '<button class="btn btn-sm" data-act="open-record-new">기록 넣기</button>' : ''}</div>
        ${quarterPick()}
        ${table}
      </section>
    </div>`;
}

/* ---------- 화면: 장부 ---------- */
const KIND = { opening: '넘어온 돈', prize: '시상금', expense: '지출', adjust: '조정' };

function viewLedger() {
  const model = ledgerModel();
  const notes = [
    model.unconfirmed ? `확인이 필요한 벌금 ${model.unconfirmed}회(${won(model.unconfirmed * FINE_WON)})는 아직 넣지 않았습니다.` : '',
    model.pending ? `판정을 기다리는 기록이 ${model.pending}건 있습니다.` : '',
  ].filter(Boolean);

  const quarterRows = [...model.quarters].reverse().map((x) => {
    const parts = [`벌금 ${x.fines}회 ${signedWon(x.fines * FINE_WON)}`];
    if (x.other) parts.push(`그 밖 ${signedWon(x.other)}`);
    if (x.unconfirmed) parts.push(`확인 필요 ${x.unconfirmed}회`);
    return `<li><button class="row" data-act="open-quarter" data-year="${x.year}" data-quarter="${x.quarter}">
      <span class="row-main"><span class="row-name">${quarterText(x)}</span><span class="row-meta">${parts.join(', ')}</span></span>
      <span class="amt">${x.balance < 0 ? '-' : ''}${won(x.balance)}</span><span class="row-end">${icon('chevron')}</span>
    </button></li>`;
  }).join('');

  // 분기마다 감소율이 가장 큰 사람. 최근 분기가 위.
  const awardRows = quarterList().reverse().map((p) => {
    const w = quarterWinner(p);
    const m = w ? byId(w.id) : null;
    const now = keyOf(p) === keyOf(state.now);
    const end = m
      ? `<span class="award-who">${avatar(m, 'sm')}<span>${esc(m.name)}</span></span>
        <span class="delta"><b>${(w.rate * 100).toFixed(2)}%</b>${now ? '<small>지금 1위</small>' : ''}</span>`
      : `<span class="row-end">${now ? '아직 없음' : '없음'}</span>`;
    return `<li><div class="row">
      <span class="row-main"><span class="row-name">${quarterText(p)}</span>
        ${m ? `<span class="row-meta">${kgText(w.first)} → ${kgText(w.last)}kg</span>` : ''}</span>
      ${end}
    </div></li>`;
  }).join('');

  const people = state.members.map((m) => {
    const mine = state.summary.filter((s) => s.member_id === m.id);
    return { m, fines: mine.reduce((sum, s) => sum + s.fines, 0), unconfirmed: mine.reduce((sum, s) => sum + s.fines_unconfirmed, 0) };
  }).filter((p) => p.m.status === 'active' || p.fines || p.unconfirmed);
  const peopleRows = people.map((p) => `<li><div class="row">${avatar(p.m)}
      <span class="row-main"><span class="row-name">${esc(p.m.name)}</span>
        <span class="row-meta">${p.fines}회${p.unconfirmed ? `, 확인 필요 ${p.unconfirmed}회` : ''}</span></span>
      <span class="amt">${won(p.fines * FINE_WON)}</span>
    </div></li>`).join('');

  return `<header class="page-head">
      <h1 class="page-title">장부</h1>
      <p class="page-sub">벌금은 기록에서 자동으로 세고, 시상금과 지출은 총무가 적습니다.</p>
    </header>
    <div class="stack">
      <section class="card">
        <div class="card-head"><h2 class="card-title">지금 잔액</h2><span class="chip chip-plain">벌금 ${model.fines}회</span></div>
        <div class="next-main money"><span class="next-num">${model.balance < 0 ? '-' : ''}${Math.abs(model.balance).toLocaleString('ko-KR')}</span><span class="next-unit">원</span></div>
        <p class="next-date">확인이 끝난 기록만 더한 금액입니다.</p>
        ${notes.map((t) => `<p class="ledger-note">${t}</p>`).join('')}
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">분기별</h2>
          ${isAdmin() ? '<button class="btn btn-sm" data-act="open-ledger-add">내역 넣기</button>' : ''}</div>
        <ul class="rows">${quarterRows}</ul>
        <p class="card-foot">오른쪽 금액은 그 분기가 끝났을 때의 잔액입니다.</p>
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">분기 시상자</h2></div>
        <ul class="rows">${awardRows}</ul>
        <p class="card-foot">분기 첫 몸무게와 마지막 몸무게를 견줘 감소율이 가장 큰 사람입니다. 이번 분기는 지금까지의 1위입니다.</p>
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">사람별 벌금</h2></div>
        <ul class="rows">${peopleRows}</ul>
      </section>
    </div>`;
}

/* ---------- 화면: 관리 ---------- */
function memberRows(list) {
  return `<ul class="rows">${list.map((m) => `<li><button class="row" data-act="open-member" data-id="${esc(m.id)}">${avatar(m)}
      <span class="row-main">
        <span class="row-name">${esc(m.name)}${m.role === 'admin' ? '<span class="badge badge-admin">총무</span>' : ''}</span>
        <span class="row-meta">${accessText(m)}</span>
      </span><span class="row-end">${icon('chevron')}</span></button></li>`).join('')}</ul>`;
}

function viewAdmin() {
  const active = state.members.filter((m) => m.status === 'active');
  const left = state.members.filter((m) => m.status === 'inactive');
  const toCheck = state.summary.reduce((sum, s) => sum + s.to_check, 0);
  const from = iso(addDays(mondayOf(today()), -28));
  const rests = state.restWeeks.filter((w) => w.week_start >= from);
  const restRows = rests.length
    ? `<ul class="rows">${rests.map((w) => `<li><div class="row">
        <span class="row-main"><span class="row-name">${dayText(parseISO(w.week_start))} 주</span>
          <span class="row-meta">${w.reason ? esc(w.reason) : '사유 없음'}</span></span>
        <button class="btn btn-sm" data-act="ask-remove-rest" data-week="${esc(w.week_start)}">빼기</button>
      </div></li>`).join('')}</ul>`
    : '<p class="card-note">정해 둔 쉬는 주가 없습니다.</p>';

  return `<header class="page-head">
      <h1 class="page-title">관리</h1>
      <p class="page-sub">회원과 들어오는 번호, 쉬는 주를 정합니다.</p>
    </header>
    <div class="stack">
      ${toCheck ? `<div class="alert"><span>확인이 필요한 기록 ${toCheck}건이 있습니다</span><a class="btn btn-sm btn-primary" href="#log">기록 보기</a></div>` : ''}
      <section class="card">
        <div class="card-head"><h2 class="card-title">회원 ${active.length}명</h2>
          <button class="btn btn-sm" data-act="open-add">회원 추가</button></div>
        ${memberRows(active)}
        <p class="card-foot">이름과 휴대폰 번호 뒷 4자리만 넣으면 그 사람이 바로 들어올 수 있습니다.</p>
      </section>
      ${left.length ? `<section class="card">
        <div class="card-head"><h2 class="card-title">모임에서 빠진 사람</h2></div>
        ${memberRows(left)}
      </section>` : ''}
      <section class="card">
        <div class="card-head"><h2 class="card-title">쉬는 주</h2>
          <button class="btn btn-sm" data-act="open-rest">쉬는 주 넣기</button></div>
        ${restRows}
        <p class="card-foot">쉬는 주에는 측정과 판정이 없고, 다음 측정일 계산에서도 빠집니다.</p>
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">엑셀 내보내기</h2>
          <button class="btn btn-sm" data-act="open-export">엑셀로 받기</button></div>
        <p class="card-note">분기 요약, 주별 표, 기록, 목표, 장부를 엑셀 파일 하나로 내려받습니다.</p>
      </section>
      <section class="card">
        <div class="card-head"><h2 class="card-title">들어오기 보안</h2></div>
        <dl class="defs">
          <dt>틀린 번호</dt><dd>${state.failures == null ? '불러오지 못함' : `지난 7일 동안 ${state.failures}번`}</dd>
          <dt>잠금</dt><dd>같은 곳에서 15분 안에 5번 틀리면 잠시 막습니다</dd>
        </dl>
        <p class="card-foot">모르는 틀린 입력이 많으면 누군가 번호를 맞혀 보는 것일 수 있습니다.</p>
      </section>
    </div>`;
}

/* ---------- 화면: 내 정보 ---------- */
function viewMe() {
  const m = state.me;
  return `<header class="page-head"><h1 class="page-title">내 정보</h1></header>
    <div class="stack">
      <section class="card profile">
        ${avatar(m, 'lg')}
        <div>
          <p class="profile-name">${esc(m.name)}${m.role === 'admin' ? '<span class="badge badge-admin">총무</span>' : ''}</p>
          <p class="row-meta">휴대폰 번호 뒷 4자리로 들어옵니다</p>
        </div>
      </section>
      <section class="card">
        <ul class="rows">
          <li><button class="row" data-act="logout"><span class="row-main"><span class="row-name">이 기기에서 나가기</span>
            <span class="row-meta">다시 들어올 때 번호 4자리를 묻습니다</span></span></button></li>
        </ul>
        <p class="card-foot">번호를 바꾸려면 총무에게 알려 주세요.</p>
      </section>
    </div>`;
}

/* ---------- 화면: 분석 ---------- */
const ymd = (s) => { const d = parseISO(s); return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`; };
const fix1 = (n) => { const t = n.toFixed(1); return t === '-0.0' ? '0.0' : t; };
const signed1 = (n) => `${n > 0 ? '+' : ''}${fix1(n)}`;
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const signedPct = (x) => `${x > 0 ? '+' : ''}${pct(x)}`;
const manwon = (n) => (n !== 0 && n % 10000 === 0 ? `${(Math.abs(n) / 10000).toLocaleString('ko-KR')}만원` : won(n));
const flowWon = (n) => (n === 0 ? won(0) : signedWon(n));
const flowMan = (n) => `${n === 0 ? '' : n < 0 ? '-' : '+'}${manwon(n)}`;

// 분석 화면은 모든 분기의 기록이 있어야 해서, 처음 열 때 한 번 받아 온다.
let allTurn = 0;
function loadAll() {
  if (state.all || state.allBusy || state.allError) return;
  state.allBusy = true;
  const turn = ++allTurn;
  state.api.listAllResults()
    .then((rows) => { if (turn === allTurn) { state.all = rows; state.stats = null; } })
    .catch(() => { if (turn === allTurn) state.allError = true; })
    .finally(() => {
      if (turn !== allTurn) return;
      state.allBusy = false;
      if (state.route === 'stats') render();
    });
}

function statsModel() {
  if (!state.stats) {
    state.stats = buildStats({
      members: state.members, results: state.all, summary: state.summary, ledger: state.ledger,
      now: state.now, fineWon: FINE_WON,
    });
  }
  return state.stats;
}

function cardGroup(model) {
  const k = model.money;
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">모임 전체 몸무게</h2><span class="chip chip-plain">첫 기록과 견줌</span></div>
    <div class="next-main"><span class="next-num">${signed1(model.group.change)}</span><span class="next-unit">kg</span></div>
    <p class="next-date">${model.people.length}명의 첫 기록과 최근 기록을 견줘 더한 값입니다.</p>
    <div class="kpis">
      <div class="kpi"><span>총 벌금</span><b>${manwon(k.finesWon)}</b></div>
      <div class="kpi"><span>총 시상금</span><b>${manwon(k.prizeWon)}</b></div>
      <div class="kpi"><span>수익</span><b>${flowMan(k.profit)}</b></div>
    </div>
    ${k.unconfirmed ? `<p class="ledger-note">확인이 필요한 벌금 ${k.unconfirmed}회는 넣지 않았습니다.</p>` : ''}
  </section>`;
}

function cardFacts(model) {
  const f = model.facts;
  const v = model.verdicts;
  const who = (id) => `${esc(nameOf(id))}님`;
  const lines = [];
  if (f.topLoss) lines.push(`${who(f.topLoss.id)}이 첫 기록보다 <b>${fix1(Math.abs(f.topLoss.kg))}kg</b>(${pct(Math.abs(f.topLoss.rate))}) 줄여 가장 많이 줄였습니다.`);
  if (f.recentTop) lines.push(`최근 12주로 보면 ${who(f.recentTop.id)}이 <b>${fix1(Math.abs(f.recentTop.kg))}kg</b> 줄여 가장 많이 줄였습니다.`);
  if (f.mostWins) lines.push(`${f.mostWins.ids.map(who).join(', ')}이 분기 시상자에 <b>${f.mostWins.count}번</b> 올라 가장 많았습니다.`);
  if (f.clean) lines.push(`${who(f.clean.id)}은 <b>${f.clean.weeks}번 연속</b>으로 벌금 없이 지나간 적이 있습니다(${ymd(f.clean.from)} ~ ${ymd(f.clean.to)}).`);
  if (f.worst) lines.push(`벌금은 ${quarterText(f.worst)}에 <b>${f.worst.fines}회</b>로 가장 많았고, ${quarterText(f.best)}에 ${f.best.fines}회로 가장 적었습니다.`);
  const spared = v.exempt_target + v.exempt_steps;
  if (spared) lines.push(`목표 면제 ${v.exempt_target}번, 걸음수 면제 ${v.exempt_steps}번으로 벌금 <b>${won(spared * FINE_WON)}</b>을 피했습니다.`);
  if (!lines.length) return '';
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">눈에 띄는 점</h2></div>
    <ul class="facts">${lines.map((t) => `<li>${t}</li>`).join('')}</ul>
  </section>`;
}

// 사람마다 그래프를 따로 그리되, 가로(기간)와 세로(1kg의 높이)는 모두 같게 맞춘다.
let trendPoints = {};
function trendFrame(people, lines = 3.2) {
  const day0 = Math.min(...people.map((p) => p.first.day));
  const day1 = Math.max(...people.map((p) => p.last.day));
  const days = Math.max(1, day1 - day0);
  const span = Math.max(4, ...people.map((p) => (p.max.kg - p.min.kg) * 1.15));
  const step = [1, 2, 5, 10, 20, 50].find((s) => span / s <= lines) || 50;
  const years = [];
  for (let y = new Date(day0 * 864e5).getUTCFullYear(); y <= new Date(day1 * 864e5).getUTCFullYear(); y += 1) {
    const d = Math.max(day0, Math.round(Date.UTC(y, 0, 1) / 864e5));
    years.push({ year: y, x: (d - day0) / days });
  }
  return { day0, days, span, step, years };
}

function trendPanel(p, frame, index, solo = false) {
  const m = byId(p.id);
  const hi = (p.min.kg + p.max.kg) / 2 + frame.span / 2;
  const Y = (kg) => (hi - kg) / frame.span;
  const pts = p.points.map((q) => ({ x: (q.day - frame.day0) / frame.days, y: Y(q.kg), kg: q.kg, date: q.date }));
  trendPoints[p.id] = pts;
  const n = (v) => (v * 100).toFixed(2);
  const line = pts.map((q) => `${n(q.x)},${n(q.y)}`).join(' ');
  const base = Y(p.first.kg);
  const last = pts[pts.length - 1];
  const low = pts.find((q) => q.date === p.min.date);
  const area = `${line} ${n(last.x)},${n(base)} ${n(pts[0].x)},${n(base)}`;
  const ticks = [];
  for (let kg = Math.ceil((hi - frame.span) / frame.step) * frame.step; kg < hi; kg += frame.step) {
    if (Y(kg) > 0.06 && Y(kg) < 0.94) ticks.push({ kg, y: Y(kg) });
  }
  // '시작' 글자는 선을 가리지 않는 쪽에 둔다. 처음 몇 주가 시작보다 무거웠으면 점선 아래에.
  const early = pts.slice(1, 9);
  const heavier = early.length > 0 && early.reduce((sum, q) => sum + q.y, 0) / early.length < base;
  const below = base < 0.16 || (heavier && base < 0.84);
  const now = m.status === 'active' ? '지금' : '마지막';
  const label = `${m.name}님 몸무게 흐름. 시작 ${kgText(p.first.kg)}kg, ${now} ${kgText(p.last.kg)}kg, 가장 낮았던 때 ${kgText(p.min.kg)}kg.`;
  const notes = [
    low === last ? '<span>지금이 가장 낮은 몸무게입니다</span>'
      : `<span><i class="key-low"></i>가장 낮았던 때 ${kgText(p.min.kg)}kg (${ymd(p.min.date)})</span>`,
    p.recent ? `<span>최근 12주 ${signed1(p.recent.kg)}kg</span>` : '',
  ].join('');
  return `<div class="trend-item${solo ? ' solo' : ''}">
    ${solo ? '' : `<div class="row">${avatar(m)}
      <span class="row-main"><span class="row-name">${esc(m.name)}</span>
        <span class="row-meta">시작 ${kgText(p.first.kg)}kg, ${now} ${kgText(p.last.kg)}kg</span></span>
      <span class="delta"><b>${signed1(p.change)}kg</b><small>${signedPct(p.rate)}</small></span>
    </div>`}
    <div class="trend">
      <div class="trend-plot" data-member="${esc(p.id)}" tabindex="0" role="img" aria-label="${esc(label)}">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <clipPath id="trend-up-${index}"><rect x="0" y="0" width="100" height="${n(base)}"/></clipPath>
            <clipPath id="trend-down-${index}"><rect x="0" y="${n(base)}" width="100" height="${n(1 - base)}"/></clipPath>
          </defs>
          ${frame.years.slice(1).map((y) => `<line class="trend-grid" x1="${n(y.x)}" x2="${n(y.x)}" y1="0" y2="100"/>`).join('')}
          ${ticks.map((t) => `<line class="trend-grid" x1="0" x2="100" y1="${n(t.y)}" y2="${n(t.y)}"/>`).join('')}
          <polygon class="trend-up" points="${area}" clip-path="url(#trend-up-${index})"/>
          <polygon class="trend-down" points="${area}" clip-path="url(#trend-down-${index})"/>
          <line class="trend-base" x1="0" x2="100" y1="${n(base)}" y2="${n(base)}"/>
          <polyline class="trend-line" points="${line}"/>
        </svg>
        ${ticks.map((t) => `<span class="trend-tick" style="top:${n(t.y)}%">${t.kg}</span>`).join('')}
        <span class="trend-start${below ? ' below' : ''}" style="top:${n(base)}%">시작</span>
        ${low === last ? '' : `<i class="trend-dot low" style="left:${n(low.x)}%;top:${n(low.y)}%"></i>`}
        <i class="trend-dot" style="left:${n(last.x)}%;top:${n(last.y)}%"></i>
        <i class="trend-cross" hidden></i><i class="trend-dot trend-pick" hidden></i>
      </div>
      <div class="trend-x" aria-hidden="true">${frame.years.filter((y) => y.x < 0.93).map((y) => `<span style="left:${n(y.x)}%">${y.year}</span>`).join('')}</div>
    </div>
    <p class="trend-note">${notes}</p>
  </div>`;
}

const TREND_KEYS = '<p class="keys"><span><i class="key-up"></i>첫 기록보다 무거움</span><span><i class="key-down"></i>가벼움</span><span><i class="key-base"></i>첫 기록</span></p>';

function cardTrends(model) {
  const frame = trendFrame(model.people);
  trendPoints = {};
  const cols = model.people.map((p) => byId(p.id));
  const rows = [...model.quarters].reverse().map((q) => {
    const found = model.people.map((p) => state.summary.find((s) => keyOf(s) === keyOf(q) && s.member_id === p.id && s.last_kg != null));
    if (!found.some(Boolean)) return '';
    const cells = found.map((s) => {
      if (!s) return '<td>-</td>';
      const rate = s.weighed >= 2 ? s.last_kg / s.first_kg - 1 : null;
      return `<td>${kgText(s.last_kg)}${rate == null ? '' : `<small>${signedPct(rate)}</small>`}</td>`;
    }).join('');
    return `<tr><th scope="row">${String(q.year).slice(2)}년 ${q.quarter}분기</th>${cells}</tr>`;
  }).join('');
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">사람별 몸무게 흐름</h2><span class="badge">${ymd(model.span.from)} ~ ${ymd(model.span.to)}</span></div>
    ${TREND_KEYS}
    ${model.people.map((p, i) => trendPanel(p, frame, i)).join('')}
    <p class="card-foot">그래프를 짚으면 그날 몸무게가 나옵니다. 세로 눈금 한 칸의 크기는 모든 그래프가 같습니다.</p>
    <details class="more">
      <summary>${icon('chevron')}분기별 숫자로 보기</summary>
      <p class="card-note">분기 마지막 몸무게(kg)와, 그 분기 첫 몸무게와 견준 변화입니다.</p>
      <div class="log-wrap"><table class="tbl">
        <thead><tr><th scope="col">분기</th>${cols.map((m) => `<th scope="col">${esc(m.name)}</th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </details>
  </section>`;
}

function cardMoney(model) {
  const k = model.money;
  const line = (name, meta, amount, cls = '') => `<li><div class="row${cls}">
      <span class="row-main"><span class="row-name">${name}</span>${meta ? `<span class="row-meta">${meta}</span>` : ''}</span>
      <span class="amt">${amount}</span></div></li>`;
  const rows = [
    line('벌금', `${k.fines}회`, flowWon(k.finesWon)),
    line('시상금', `${k.prizeCount}건`, flowWon(-k.prizeWon)),
    line('수익', '벌금에서 시상금을 뺀 금액', flowWon(k.profit), ' row-sum'),
    k.expenseCount ? line('그 밖 지출', `${k.expenseCount}건`, flowWon(-k.expenseWon)) : '',
    k.openingWon ? line('넘어온 돈', '이 기록보다 앞서 모아 둔 돈', flowWon(k.openingWon)) : '',
    k.adjustWon ? line('조정', '', flowWon(k.adjustWon)) : '',
    line('지금 잔액', '', `${k.balance < 0 ? '-' : ''}${won(k.balance)}`, ' row-sum'),
  ].join('');
  const years = model.years.map((y) => `<tr><th scope="row">${y.year}년</th>
      <td>${manwon(y.finesWon)}</td><td>${manwon(y.prizeWon)}</td><td>${manwon(y.expenseWon)}</td>
      <td>${flowMan(y.finesWon - y.prizeWon)}</td></tr>`).join('');
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">돈의 흐름</h2></div>
    <ul class="rows">${rows}</ul>
    <details class="more">
      <summary>${icon('chevron')}해마다 보기</summary>
      <div class="log-wrap"><table class="tbl">
        <thead><tr><th scope="col">해</th><th scope="col">벌금</th><th scope="col">시상금</th><th scope="col">그 밖 지출</th><th scope="col">수익</th></tr></thead>
        <tbody>${years}</tbody>
      </table></div>
    </details>
  </section>`;
}

function cardNet(model) {
  const scale = Math.max(1, ...model.people.map((p) => Math.abs(p.net)));
  const rows = model.people.map((p) => {
    const m = byId(p.id);
    const bar = p.net === 0 ? '' : `<i class="${p.net > 0 ? 'plus' : 'minus'}" style="width:${(Math.abs(p.net) / scale * 50).toFixed(2)}%"></i>`;
    return `<li><div class="net">
      <div class="row">${avatar(m, 'sm')}
        <span class="row-main"><span class="row-name">${esc(m.name)}</span>
          <span class="row-meta">시상금 ${manwon(p.prizeWon)}, 벌금 ${manwon(p.finesWon)}</span></span>
        <span class="amt">${flowWon(p.net)}</span></div>
      <div class="net-bar" aria-hidden="true">${bar}</div>
    </div></li>`;
  }).join('');
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">사람별 손익</h2></div>
    <p class="net-axis" aria-hidden="true"><span>낸 돈이 더 많음</span><span>받은 돈이 더 많음</span></p>
    <ul class="rows">${rows}</ul>
    <p class="card-foot">받은 시상금에서 낸 벌금을 뺀 금액입니다. 함께 쓴 지출은 넣지 않았습니다.</p>
  </section>`;
}

// max를 주면 세로 눈금을 거기에 맞춘다(사람을 바꿔 가며 봐도 막대 높이를 견줄 수 있게).
function cardFines(list, notes, max = Math.max(1, ...list.map((q) => q.fines))) {
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => max / s <= 3.2) || 100;
  const top = Math.ceil(max / step) * step;
  const peak = list.reduce((a, b) => (b.fines > a.fines ? b : a));
  const years = [...new Set(list.map((q) => q.year))].map((year) => list.filter((q) => q.year === year));
  const col = (q) => {
    const h = (q.fines / top * 100).toFixed(2);
    return `<button type="button" class="fcol${q.done ? '' : ' now'}" data-tip="${q.fines}회"
      data-sub="${quarterText(q)} 벌금 ${won(q.finesWon)}${q.done ? '' : ', 진행 중'}"
      aria-label="${quarterText(q)} 벌금 ${q.fines}회, ${won(q.finesWon)}${q.done ? '' : ', 진행 중'}">
      <i style="height:${h}%"></i>${q === peak && q.fines ? `<em style="bottom:calc(${h}% + 4px)">${q.fines}</em>` : ''}</button>`;
  };
  const grid = [];
  for (let n = 0; n <= top; n += step) grid.push(`<div class="fines-grid" style="bottom:${(n / top * 100).toFixed(2)}%"><span>${n}${n === top ? '회' : ''}</span></div>`);
  const foot = [...notes, list.some((q) => !q.done) ? '흐리게 그린 막대는 아직 끝나지 않은 이번 분기입니다.' : ''].filter(Boolean);
  const total = (field) => list.reduce((sum, q) => sum + q[field], 0);
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">분기별 벌금</h2><span class="badge">횟수</span></div>
    <div class="fines">
      <div class="fines-plot">${grid.join('')}
        <div class="fines-bars">${years.map((qs) => `<div class="fy" style="--n:${qs.length}">${qs.map(col).join('')}</div>`).join('')}</div>
      </div>
      <div class="fines-x" aria-hidden="true">${years.map((qs) => `<div class="fx" style="--n:${qs.length}">
        <div class="fx-q">${qs.map((q) => `<span>${q.quarter}</span>`).join('')}</div><b>${qs[0].year}</b></div>`).join('')}</div>
    </div>
    ${foot.map((t) => `<p class="card-foot">${t}</p>`).join('')}
    <details class="more">
      <summary>${icon('chevron')}표로 보기</summary>
      <div class="log-wrap"><table class="tbl">
        <thead><tr><th scope="col">분기</th><th scope="col">벌금</th><th scope="col">금액</th><th scope="col">시상금</th></tr></thead>
        <tbody>${[...list].reverse().map((q) => `<tr><th scope="row">${String(q.year).slice(2)}년 ${q.quarter}분기</th>
          <td>${q.fines}회</td><td>${manwon(q.finesWon)}</td><td>${manwon(q.prizeWon)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">합계</th><td>${total('fines')}회</td><td>${manwon(total('finesWon'))}</td><td>${manwon(total('prizeWon'))}</td></tr></tfoot>
      </table></div>
    </details>
  </section>`;
}

function groupFineNotes(model) {
  const v = model.verdicts;
  const f = model.facts;
  return [
    v.judged ? `벌금 여부를 가린 ${v.judged}번 가운데 ${v.fine}번(${pct(v.fine / v.judged)})이 벌금이었습니다.` : '',
    f.monthHigh ? `달로 보면 ${f.monthHigh.month}월에 벌금이 가장 잦았고(${pct(f.monthHigh.rate)}), ${f.monthLow.month}월에 가장 드물었습니다(${pct(f.monthLow.rate)}).` : '',
  ];
}

/* ----- 분석: 한 사람만 보기 ----- */
function whoPicker(model) {
  const item = (id, label) => `<button type="button" class="who-btn" data-act="stats-who" data-id="${esc(id)}" aria-pressed="${state.statsWho === id}">${esc(label)}</button>`;
  return `<div class="who" role="group" aria-label="볼 사람 고르기">${item('', '전체')}${model.people.map((p) => item(p.id, nameOf(p.id))).join('')}</div>`;
}

function cardPerson(p) {
  const m = byId(p.id);
  const now = m.status === 'active' ? '지금' : '마지막';
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">${esc(m.name)}님 몸무게</h2><span class="chip chip-plain">첫 기록과 견줌</span></div>
    <div class="next-main"><span class="next-num">${signed1(p.change)}</span><span class="next-unit">kg (${signedPct(p.rate)})</span></div>
    <p class="next-date">시작 ${kgText(p.first.kg)}kg, ${now} ${kgText(p.last.kg)}kg</p>
    <div class="kpis">
      <div class="kpi"><span>낸 벌금 ${p.fines}회</span><b>${manwon(p.finesWon)}</b></div>
      <div class="kpi"><span>받은 시상금</span><b>${manwon(p.prizeWon)}</b></div>
      <div class="kpi"><span>손익</span><b>${flowMan(p.net)}</b></div>
    </div>
    ${p.unconfirmed ? `<p class="ledger-note">확인이 필요한 벌금 ${p.unconfirmed}회는 넣지 않았습니다.</p>` : ''}
  </section>`;
}

function cardPersonFacts(p) {
  const v = p.verdicts;
  const lines = [];
  const above = p.last.kg - p.min.kg;
  const now = byId(p.id).status === 'active' ? '지금' : '마지막';
  lines.push(above < 0.005
    ? `${now}이 가장 낮은 몸무게(<b>${kgText(p.min.kg)}kg</b>)입니다.`
    : `가장 낮았던 때는 <b>${kgText(p.min.kg)}kg</b>(${ymd(p.min.date)})이고, ${now}은 그때보다 ${fix1(above)}kg 무겁습니다.`);
  if (p.recent) {
    const kg = p.recent.kg;
    lines.push(Math.abs(kg) < 0.05 ? '최근 12주 동안 몸무게가 거의 그대로입니다.' : `최근 12주 동안 <b>${fix1(Math.abs(kg))}kg</b> ${kg < 0 ? '줄었습니다' : '늘었습니다'}.`);
  }
  if (p.bestQuarter) lines.push(`가장 많이 줄인 분기는 ${quarterText(p.bestQuarter)}로, <b>${fix1(Math.abs(p.bestQuarter.change))}kg</b>(${pct(Math.abs(p.bestQuarter.rate))}) 줄였습니다.`);
  if (p.wins) lines.push(`분기 시상자에 <b>${p.wins}번</b> 올랐습니다(${p.quarters.filter((q) => q.done && q.won).map(quarterText).join(', ')}).`);
  if (p.clean.weeks >= 2) lines.push(`벌금 없이 가장 길게 이어진 것은 <b>${p.clean.weeks}번 연속</b>입니다(${ymd(p.clean.from)} ~ ${ymd(p.clean.to)}).`);
  const spared = v.exempt_target + v.exempt_steps;
  if (spared) lines.push(`목표 면제 ${v.exempt_target}번, 걸음수 면제 ${v.exempt_steps}번으로 벌금 <b>${won(spared * FINE_WON)}</b>을 피했습니다.`);
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">눈에 띄는 점</h2></div>
    <ul class="facts">${lines.map((t) => `<li>${t}</li>`).join('')}</ul>
  </section>`;
}

function cardPersonTrend(p) {
  trendPoints = {};
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">몸무게 흐름</h2><span class="badge">${ymd(p.first.date)} ~ ${ymd(p.last.date)}</span></div>
    ${TREND_KEYS}
    ${trendPanel(p, trendFrame([p], 5.5), 0, true)}
    <p class="card-foot">그래프를 짚으면 그날 몸무게가 나옵니다. 세로 눈금은 이 사람 몸무게에 맞춰 크게 그린 것이라 사람마다 다릅니다.</p>
  </section>`;
}

function cardPersonQuarters(p) {
  const rows = p.quarters.filter((q) => q.last != null).reverse().map((q) => `<tr>
      <th scope="row">${String(q.year).slice(2)}년 ${q.quarter}분기${q.won ? `<span class="badge badge-lead">${q.done ? '시상자' : '지금 1위'}</span>` : ''}</th>
      <td>${kgText(q.first)}</td><td>${kgText(q.last)}</td>
      <td>${q.change == null ? '-' : `${signed1(q.change)}<small>${signedPct(q.rate)}</small>`}</td></tr>`).join('');
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">분기별 몸무게</h2><span class="badge">kg</span></div>
    <div class="log-wrap"><table class="tbl">
      <thead><tr><th scope="col">분기</th><th scope="col">첫 기록</th><th scope="col">마지막</th><th scope="col">변화</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </section>`;
}

const RECENT_ROWS = 12;
function cardPersonRecords(p) {
  let before = null;
  const rows = p.rows.map((r) => {
    const diff = r.weight_kg != null && before != null ? r.weight_kg - before : null;
    if (r.weight_kg != null) before = r.weight_kg;
    return `<tr><th scope="row">${ymd(r.measured_on).slice(2)}${r.needs_check ? '<span class="dot-check" title="확인 필요"></span>' : ''}</th>
      <td>${r.weight_kg == null ? '-' : kgText(r.weight_kg)}</td><td>${diff == null ? '-' : signed1(diff)}</td>
      <td>${r.steps == null ? '-' : Number(r.steps).toLocaleString('ko-KR')}</td><td>${verdictChip(r.verdict, true)}</td></tr>`;
  }).reverse();
  const table = (list) => `<div class="log-wrap"><table class="tbl tbl-log">
      <thead><tr><th scope="col">날짜</th><th scope="col">몸무게</th><th scope="col">변화</th><th scope="col">걸음수</th><th scope="col">판정</th></tr></thead>
      <tbody>${list.join('')}</tbody></table></div>`;
  const older = rows.slice(RECENT_ROWS);
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">최근 기록</h2><span class="badge">최근 ${Math.min(RECENT_ROWS, rows.length)}번</span></div>
    ${table(rows.slice(0, RECENT_ROWS))}
    <p class="card-foot">변화는 바로 앞에 잰 몸무게와 견준 값입니다. 벌금은 앞 기록이 아니라 그 분기에서 가장 낮았던 몸무게와 견줘 정합니다.</p>
    ${older.length ? `<details class="more">
      <summary>${icon('chevron')}앞선 기록 ${older.length}번 더 보기</summary>
      ${table(older)}
    </details>` : ''}
  </section>`;
}

function personCards(model, p) {
  const v = p.verdicts;
  const g = model.verdicts;
  const notes = [v.judged ? `벌금 여부를 가린 ${v.judged}번 가운데 ${v.fine}번(${pct(v.fine / v.judged)})이 벌금이었습니다. 모임 전체는 ${pct(g.fine / g.judged)}입니다.` : ''];
  const max = Math.max(1, ...model.people.flatMap((x) => x.quarters.map((q) => q.fines)));
  return [cardPerson(p), cardPersonFacts(p), cardPersonTrend(p), cardPersonQuarters(p), cardFines(p.quarters, notes, max), cardPersonRecords(p)].join('');
}

function viewStats() {
  const head = (sub) => `<header class="page-head">
      <h1 class="page-title">분석</h1>
      <p class="page-sub">${sub}</p>
    </header>`;
  if (state.allError) {
    return `${head('기록을 불러오지 못했습니다.')}
      <div class="stack"><section class="card">
        <p class="card-note">연결에 문제가 있습니다. 잠시 뒤 다시 해 주세요.</p>
        <div class="btn-row"><button class="btn" data-act="stats-retry">다시 불러오기</button></div>
      </section></div>`;
  }
  if (!state.all) {
    loadAll();
    return `${head('처음부터 지금까지의 기록을 모으고 있습니다.')}
      <div class="stack"><section class="card"><p class="card-note">기록을 불러오는 중입니다.</p></section></div>`;
  }
  const model = statsModel();
  if (!model.people.length) {
    return `${head('아직 살펴볼 기록이 없습니다.')}
      <div class="stack"><section class="card"><p class="card-note">몸무게를 두 번 이상 재면 여기에 흐름이 나옵니다.</p></section></div>`;
  }
  const person = model.people.find((p) => p.id === state.statsWho);
  if (!person) state.statsWho = '';
  if (person) {
    return `${head(`${ymd(person.first.date)}부터 ${ymd(person.last.date)}까지, ${esc(nameOf(person.id))}님이 몸무게를 잰 ${person.points.length}번의 기록입니다.`)}
      ${whoPicker(model)}
      <div class="stack">${personCards(model, person)}</div>`;
  }
  return `${head(`${ymd(model.span.from)}부터 ${ymd(model.span.to)}까지, 몸무게를 잰 ${model.span.weeks}주의 기록입니다.`)}
    ${whoPicker(model)}
    <div class="stack">
      ${cardGroup(model)}
      ${cardFacts(model)}
      ${cardTrends(model)}
      ${cardMoney(model)}
      ${cardNet(model)}
      ${cardFines(model.quarters, groupFineNotes(model))}
    </div>`;
}

function viewShell() {
  const tabs = [
    { id: 'home', label: '홈', icon: 'home' },
    { id: 'log', label: '기록', icon: 'log' },
    { id: 'ledger', label: '장부', icon: 'ledger' },
    { id: 'stats', label: '분석', icon: 'stats' },
    ...(isAdmin() ? [{ id: 'admin', label: '관리', icon: 'admin' }] : []),
    { id: 'me', label: '내 정보', icon: 'me' },
  ];
  const route = tabs.some((t) => t.id === state.route) ? state.route : 'home';
  const body = { home: viewHome, log: viewLog, ledger: viewLedger, stats: viewStats, admin: viewAdmin, me: viewMe }[route]();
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
  else if (state.me.status !== 'active') html = viewGate();
  else html = viewShell();
  clearTrend();
  hideTip();
  $app.innerHTML = html;
  const first = $app.querySelector('[autofocus]');
  if (first) first.focus();
}

/* ---------- 아래 창 ---------- */
function openSheet(html) {
  $sheet.innerHTML = `<div class="sheet-body"><div class="sheet-grip"></div>${html}</div>`;
  if (!$sheet.open) $sheet.showModal();
  $sheet.scrollTop = 0;
  hydrateShots();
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

function sheetConfirm({ title, text, action, data = {}, label, danger = true }) {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  openSheet(`<h2 class="sheet-title">${title}</h2>
    <p class="sheet-sub">${text}</p>
    <p class="form-error" role="alert" id="sheet-error"></p>
    <div class="btn-row">
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-block" data-act="${action}" ${attrs}>${label}</button>
      <button class="btn btn-block" data-act="close-sheet">취소</button>
    </div>`);
}

const pinField = (hint) => `<label class="field"><span class="field-label">휴대폰 번호 뒷 4자리</span>
  <input class="input input-pin" name="pin" type="tel" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" data-digits required>
  <p class="hint">${hint}</p></label>`;

function sheetMember(m) {
  const self = m.id === state.me.id;
  openSheet(`<h2 class="sheet-title">${esc(m.name)}</h2>
    <p class="sheet-sub">${accessText(m)}${m.status === 'inactive' ? ', 모임에서 빠짐' : ''}</p>
    <form data-form="rename" data-id="${esc(m.id)}">
      <label class="field"><span class="field-label">이름</span>
        <input class="input" name="name" maxlength="20" value="${esc(m.name)}" required></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-block" type="submit">이름 저장</button>
    </form>
    <ul class="rows sheet-group">
      <li><button class="row" data-act="open-pin" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">들어오는 번호 ${m.pin_set_at ? '바꾸기' : '정하기'}</span></span><span class="row-end">${icon('chevron')}</span></button></li>
      ${m.status === 'active' ? `<li><button class="row" data-act="toggle-admin" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">${m.role === 'admin' ? '총무 해제' : '총무로 지정'}</span></span></button></li>` : ''}
      ${m.status === 'inactive' ? `<li><button class="row" data-act="reactivate" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name">다시 들이기</span></span></button></li>` : ''}
      ${m.status === 'active' && !self ? `<li><button class="row" data-act="confirm-remove" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name" style="color:var(--coral-ink)">모임에서 빼기</span></span></button></li>` : ''}
      ${!m.user_id && !self ? `<li><button class="row" data-act="confirm-delete" data-id="${esc(m.id)}"><span class="row-main"><span class="row-name" style="color:var(--coral-ink)">잘못 넣은 회원 지우기</span></span></button></li>` : ''}
    </ul>
    <p class="form-error" role="alert" id="sheet-error"></p>`);
}

function sheetAdd() {
  openSheet(`<h2 class="sheet-title">회원 추가</h2>
    <p class="sheet-sub">저장하면 승인 절차 없이 그 번호로 바로 들어올 수 있습니다.</p>
    <form data-form="add">
      <label class="field"><span class="field-label">이름</span>
        <input class="input" name="name" maxlength="20" required></label>
      ${pinField('이 번호가 그 사람이 들어올 때 쓰는 번호입니다.')}
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">회원 추가</button>
    </form>`);
}

function sheetPin(m) {
  openSheet(`<h2 class="sheet-title">${esc(m.name)}님의 들어오는 번호</h2>
    <p class="sheet-sub">저장하면 예전 번호로는 들어올 수 없습니다. 이미 들어와 있는 기기는 그대로 쓸 수 있습니다.</p>
    <form data-form="pin" data-id="${esc(m.id)}">
      ${pinField('다른 회원과 같은 번호는 쓸 수 없습니다.')}
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">번호 저장</button>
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

// 본인이 이번 주 몸무게를 넣거나 고친다.
function sheetEntry() {
  const mine = weekRows().find((r) => r.member_id === state.me.id);
  const limit = '10만보';
  openSheet(`<h2 class="sheet-title">이번 주 몸무게</h2>
    <p class="sheet-sub">${dateText(mine ? parseISO(mine.measured_on) : today())}. 사진을 올리면 숫자를 읽어 칸에 채웁니다. 저장하면 규칙대로 바로 판정됩니다.</p>
    <form data-form="entry" data-id="${mine ? esc(mine.id) : ''}">
      ${shotsOpen({ member: state.me.id, week: thisMonday(), kg: mine ? mine.weight_kg : null, steps: mine ? mine.steps : null, editable: true })}
        ${shotRow('weight', true)}
        <label class="field"><span class="field-label">몸무게(kg)</span>
          <input class="input input-big" name="kg" type="number" inputmode="decimal" step="0.01" min="30" max="250" value="${mine && mine.weight_kg != null ? esc(kgText(mine.weight_kg)) : ''}" required></label>
        ${shotRow('steps', true)}
        <label class="field"><span class="field-label">지난 한 주 걸음수(넣지 않아도 됨)</span>
          <input class="input" name="steps" type="number" inputmode="numeric" step="1" min="0" max="1000000" value="${mine && mine.steps != null ? esc(mine.steps) : ''}">
          <p class="hint">몸무게가 올랐어도 한 주 ${limit} 이상 걸었으면 면제됩니다.</p></label>
      </div>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">기록 저장</button>
    </form>`);
}

function recordForm(r, preset = {}) {
  const memberId = r ? r.member_id : preset.member || '';
  const memberField = r || preset.member
    ? ''
    : `<label class="field"><span class="field-label">회원</span>
        <select class="input" name="member" required>${state.members.filter((m) => m.status === 'active').map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>`;
  const options = [`<option value="">규칙대로 자동 판정</option>`]
    .concat(RULINGS.map((k) => `<option value="${k}" ${r && r.ruling === k ? 'selected' : ''}>${VERDICT[k].label}</option>`)).join('');
  const date = r ? r.measured_on : preset.date || iso(today());
  const firstActive = state.members.find((m) => m.status === 'active');
  return `<form data-form="record" data-id="${r ? esc(r.id) : ''}" data-member="${esc(memberId)}">
      ${memberField}
      <label class="field"><span class="field-label">측정한 날</span>
        <input class="input" name="date" type="date" value="${esc(date)}" required></label>
      ${shotsOpen({ member: memberId || (firstActive ? firstActive.id : ''), week: iso(mondayOf(parseISO(date))), kg: r ? r.weight_kg : null, steps: r ? r.steps : null, editable: true })}
        ${shotRow('weight', true)}
        ${shotRow('steps', true)}
        <div class="field-2">
          <label class="field"><span class="field-label">몸무게(kg)</span>
            <input class="input" name="kg" type="number" inputmode="decimal" step="0.01" min="30" max="250" value="${r && r.weight_kg != null ? esc(kgText(r.weight_kg)) : ''}"></label>
          <label class="field"><span class="field-label">한 주 걸음수</span>
            <input class="input" name="steps" type="number" inputmode="numeric" step="1" min="0" max="1000000" value="${r && r.steps != null ? esc(r.steps) : ''}"></label>
        </div>
      </div>
      <label class="field"><span class="field-label">판정</span>
        <select class="input" name="ruling">${options}</select>
        <p class="hint">측정을 못 한 주는 몸무게를 비우고 벌금이나 면제를 골라 주세요.</p></label>
      <label class="field"><span class="field-label">메모</span>
        <input class="input" name="note" maxlength="200" value="${r && r.note ? esc(r.note) : ''}"></label>
      <label class="check"><input type="checkbox" name="check" ${r && r.needs_check ? 'checked' : ''}><span>확인 필요로 표시(장부에는 아직 넣지 않음)</span></label>
      <p class="form-error" role="alert"></p>
      <div class="btn-row">
        <button class="btn btn-primary btn-block" type="submit">기록 저장</button>
        ${r ? `<button class="btn btn-danger btn-block" type="button" data-act="ask-delete-record" data-id="${esc(r.id)}">이 기록 지우기</button>` : ''}
      </div>
    </form>`;
}

// 기록 한 칸: 누구나 내용을 보고, 총무는 고친다.
function sheetCell(r) {
  const m = byId(r.member_id) || { name: '' };
  const mineNow = r.member_id === state.me.id && r.week_start === thisMonday();
  const facts = [
    ['판정', verdictReason(r)],
    r.steps != null ? ['걸음수', `${Number(r.steps).toLocaleString('ko-KR')}보`] : null,
    r.target_kg != null ? ['목표', `${kgText(r.target_kg)}kg 미만`] : null,
    r.note ? ['메모', r.note] : null,
    r.needs_check ? ['확인', '총무 확인을 기다리는 기록입니다. 장부에는 아직 넣지 않았습니다.'] : null,
  ].filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  openSheet(`<h2 class="sheet-title" tabindex="-1" autofocus>${esc(m.name)}</h2>
    <p class="sheet-sub">${dateText(parseISO(r.measured_on))}, ${quarterText(r)}</p>
    <div class="next-main cell-main">${r.weight_kg != null
      ? `<span class="next-num">${esc(kgText(r.weight_kg))}</span><span class="next-unit">kg</span>`
      : '<span class="next-unit">몸무게 없음</span>'}${verdictChip(r.verdict)}</div>
    <dl class="defs cell-facts">${facts}</dl>
    ${isAdmin() ? '' : `${shotsOpen({ member: r.member_id, week: r.week_start, kg: r.weight_kg, steps: r.steps, editable: false })}
      ${shotRow('weight', false)}${shotRow('steps', false)}</div>`}
    ${isAdmin()
      ? `<div class="sheet-group sheet-edit"><h3 class="sheet-h3">고치기</h3>${recordForm(r)}</div>`
      : mineNow ? '<button class="btn btn-block" data-act="open-entry">고치기</button>' : ''}`);
}

function sheetRecordNew(preset) {
  const m = preset.member ? byId(preset.member) : null;
  openSheet(`<h2 class="sheet-title">${m ? `${esc(m.name)}님 기록 넣기` : '기록 넣기'}</h2>
    <p class="sheet-sub">분기는 측정한 날에 맞춰 정해집니다.</p>
    ${recordForm(null, preset)}`);
}

function sheetQuarter(p) {
  const x = ledgerModel().quarters.find((q) => keyOf(q) === keyOf(p));
  const stats = state.summary.filter((s) => keyOf(s) === keyOf(p) && s.fines > 0);
  const who = stats.map((s) => `${nameOf(s.member_id)} ${s.fines}회`).join(', ');
  const entries = x.entries.map((e) => `<li><div class="row">
      <span class="row-main">
        <span class="row-name">${KIND[e.kind]}${e.member_id ? ` ${esc(nameOf(e.member_id))}` : ''}${e.needs_check ? '<span class="badge badge-wait">확인 필요</span>' : ''}</span>
        <span class="row-meta">${e.memo ? esc(e.memo) : dayText(parseISO(e.entry_date))}</span>
      </span>
      <span class="amt ${e.delta_won < 0 ? 'minus' : ''}">${signedWon(e.delta_won)}</span>
      ${isAdmin() ? `<button class="btn btn-sm" data-act="ask-delete-entry" data-id="${esc(e.id)}">지우기</button>` : ''}
    </div></li>`).join('');
  openSheet(`<h2 class="sheet-title" tabindex="-1" autofocus>${quarterText(p)} 장부</h2>
    <p class="sheet-sub">분기 말 잔액 ${x.balance < 0 ? '-' : ''}${won(x.balance)}</p>
    <ul class="rows">
      <li><div class="row"><span class="row-main"><span class="row-name">벌금 ${x.fines}회</span>
        <span class="row-meta">${who || '벌금 없음'}${x.unconfirmed ? `. 확인 필요 ${x.unconfirmed}회는 뺌` : ''}</span></span>
        <span class="amt">${signedWon(x.fines * FINE_WON)}</span></div></li>
      ${entries}
    </ul>
    <p class="form-error" role="alert" id="sheet-error"></p>
    <div class="btn-row"><button class="btn btn-block" data-act="goto-log" data-year="${p.year}" data-quarter="${p.quarter}">이 분기 기록 보기</button></div>`);
}

function sheetLedgerAdd() {
  const quarters = quarterList().reverse();
  openSheet(`<h2 class="sheet-title">장부 내역 넣기</h2>
    <p class="sheet-sub">벌금은 기록에서 자동으로 세므로 여기에 넣지 않습니다.</p>
    <form data-form="ledger">
      <label class="field"><span class="field-label">종류</span>
        <select class="input" name="kind">
          <option value="prize">시상금(잔액에서 빠짐)</option>
          <option value="expense">지출(잔액에서 빠짐)</option>
          <option value="plus">조정: 잔액에 더하기</option>
          <option value="minus">조정: 잔액에서 빼기</option>
        </select></label>
      <label class="field"><span class="field-label">받는 사람(시상금일 때)</span>
        <select class="input" name="member"><option value="">없음</option>${state.members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>
      <div class="field-2">
        <label class="field"><span class="field-label">금액(원)</span>
          <input class="input" name="amount" type="number" inputmode="numeric" step="1" min="1" required></label>
        <label class="field"><span class="field-label">어느 분기</span>
          <select class="input" name="period">${quarters.map((q) => `<option value="${keyOf(q)}" ${keyOf(q) === keyOf(state.now) ? 'selected' : ''}>${quarterText(q)}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span class="field-label">날짜</span>
        <input class="input" name="date" type="date" value="${iso(today())}" required></label>
      <label class="field"><span class="field-label">메모</span>
        <input class="input" name="memo" maxlength="200" placeholder="예: 3분기 감량 1위"></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">장부에 넣기</button>
    </form>`);
}

function sheetRest() {
  const next = addDays(mondayOf(today()), 7);
  openSheet(`<h2 class="sheet-title">쉬는 주 넣기</h2>
    <p class="sheet-sub">그 주의 아무 날이나 고르면 그 주 월요일로 들어갑니다.</p>
    <form data-form="rest">
      <label class="field"><span class="field-label">쉬는 주의 날짜</span>
        <input class="input" name="date" type="date" value="${iso(next)}" required></label>
      <label class="field"><span class="field-label">사유</span>
        <input class="input" name="reason" maxlength="100" placeholder="예: 휴일, 합의로 쉼"></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">쉬는 주로 넣기</button>
    </form>`);
}

function sheetExport() {
  const quarters = quarterList().reverse();
  const years = [...new Set(quarters.map((p) => p.year))];
  openSheet(`<h2 class="sheet-title">엑셀로 내보내기</h2>
    <p class="sheet-sub">분기 요약, 주별 표, 기록, 목표, 장부를 엑셀 파일 하나에 담아 이 기기에 내려받습니다.</p>
    <form data-form="excel">
      <label class="field"><span class="field-label">내보낼 범위</span>
        <select class="input" name="range">
          <option value="all">전체 기간</option>
          <optgroup label="한 해">${years.map((y) => `<option value="${y}">${y}년</option>`).join('')}</optgroup>
          <optgroup label="한 분기">${quarters.map((p) => `<option value="${keyOf(p)}">${quarterText(p)}</option>`).join('')}</optgroup>
        </select>
        <p class="hint">파일에는 회원 이름과 몸무게가 들어 있습니다. 모임 밖으로 나가지 않게 다뤄 주세요.</p></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">엑셀 파일 받기</button>
    </form>`);
}

// 만든 파일을 이 기기에 내려받게 한다.
function saveFile(name, bytes, type) {
  // 안드로이드 앱 안에서는 내려받기가 되지 않아, 앱에 파일을 넘겨 내려받기 폴더에 저장하게 한다.
  const app = window.PodongApp;
  if (app && typeof app.saveFile === 'function') {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    if (!app.saveFile(name, type, btoa(text))) throw fail('save_failed');
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ---------- 자료 불러오기 ---------- */
async function loadResults(p) {
  if (!state.results[keyOf(p)]) state.results[keyOf(p)] = await state.api.listResults(p.year, p.quarter);
}

async function refresh() {
  try {
    const api = state.api;
    const signedIn = !!(await api.currentUserId());
    state.me = signedIn ? await api.me() : null;
    if (signedIn && !state.me) {
      await api.signOut();
      state.notice = '회원 정보를 찾지 못했습니다. 총무에게 알려 주세요.';
    }
    const active = !!state.me && state.me.status === 'active';
    state.results = {};
    allTurn += 1;
    Object.assign(state, { all: null, allBusy: false, allError: false, stats: null });
    if (active) {
      state.now = quarterOf(today());
      if (!state.view) state.view = { ...state.now };
      [state.members, state.restWeeks, state.summary, state.ledger] = await Promise.all([
        api.listMembers(), api.listRestWeeks(), api.listSummary(), api.listLedger(),
      ]);
      // 목표는 다음 측정일이 속한 분기 기준으로 보여 준다(분기가 바뀌기 직전에 새 목표를 받기 위해).
      const next = nextMeasure();
      state.period = { year: next.target.getFullYear(), quarter: next.quarter };
      [state.targets] = await Promise.all([
        api.listTargets(state.period.year, state.period.quarter),
        loadResults(state.now),
        loadResults(state.view),
      ]);
      state.failures = isAdmin() ? await api.loginFailures().catch(() => null) : null;
    } else {
      Object.assign(state, { members: [], restWeeks: [], summary: [], ledger: [], targets: {}, failures: null, view: null });
    }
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
const pinOf = (f) => {
  if (!/^[0-9]{4}$/.test(f.pin || '')) throw fail('pin_format');
  return f.pin;
};

function numberOrNull(text, { min, max, integer = false }, code) {
  if (text == null || String(text).trim() === '') return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw fail(code);
  return integer ? n : Math.round(n * 100) / 100;
}

const FORMS = {
  async login(f, form) {
    try {
      await state.api.signInWithPin(pinOf(f));
    } catch (e) {
      form.reset();
      form.querySelectorAll('.pin-cells i').forEach((c) => c.classList.remove('on'));
      form.querySelector('.pin-input').focus();
      throw e;
    }
    state.notice = '';
    state.view = null;
    location.hash = '#home';
    await refresh();
  },

  async rename(f, form) {
    const name = f.name.trim();
    if (name.length < 1) throw fail('bad_name');
    await state.api.updateMember(form.dataset.id, { name });
    await done('이름을 저장했습니다');
  },

  async add(f) {
    const name = f.name.trim();
    if (name.length < 1) throw fail('bad_name');
    await state.api.addMember(name, pinOf(f));
    await done(`${name}님을 추가했습니다. 바로 들어올 수 있습니다`);
  },

  async pin(f, form) {
    await renamed(state.api.setPin(form.dataset.id, pinOf(f)), { bad_pin: 'pin_format' });
    await done('번호를 저장했습니다');
  },

  async target(f, form) {
    const kg = Number(f.kg);
    if (!Number.isFinite(kg) || kg < 30 || kg > 200) throw fail('bad_target');
    const { year, quarter } = state.period;
    await renamed(state.api.setTarget(form.dataset.id, year, quarter, Math.round(kg * 100) / 100, isAdmin()), { duplicate: 'target_exists' });
    await done('목표를 저장했습니다');
  },

  async entry(f, form) {
    if (form.querySelector('.shot.busy')) throw fail('photo_busy');
    const kg = numberOrNull(f.kg, { min: 30, max: 250 }, 'bad_weight');
    if (kg == null) throw fail('bad_weight');
    const steps = numberOrNull(f.steps, { min: 0, max: 1000000, integer: true }, 'bad_steps');
    await shotsReady;
    if (iso(today()) >= PHOTO_REQUIRED_FROM && !form.querySelector('.shot[data-shot="weight"]').dataset.has) throw fail('need_photo');
    const row = form.dataset.id
      ? { id: form.dataset.id, weight_kg: kg, steps }
      : { member_id: state.me.id, measured_on: iso(today()), weight_kg: kg, steps };
    await renamed(state.api.saveMeasurement(row), { duplicate: 'dup_week' });
    closeSheet();
    await refresh();
    const mine = weekRows().find((r) => r.member_id === state.me.id);
    toast(mine ? `기록했습니다. 이번 주 판정: ${VERDICT[mine.verdict].label}` : '기록했습니다');
  },

  async record(f, form) {
    if (form.querySelector('.shot.busy')) throw fail('photo_busy');
    if (!f.date) throw fail('bad_date');
    const row = {
      measured_on: f.date,
      weight_kg: numberOrNull(f.kg, { min: 30, max: 250 }, 'bad_weight'),
      steps: numberOrNull(f.steps, { min: 0, max: 1000000, integer: true }, 'bad_steps'),
      ruling: f.ruling || null,
      note: f.note.trim() || null,
      needs_check: f.check === 'on',
    };
    if (form.dataset.id) row.id = form.dataset.id;
    else row.member_id = form.dataset.member || f.member;
    await renamed(state.api.saveMeasurement(row), { duplicate: 'dup_week' });
    await done('기록을 저장했습니다');
  },

  async ledger(f) {
    const amount = numberOrNull(f.amount, { min: 1, max: 100000000, integer: true }, 'bad_amount');
    if (amount == null) throw fail('bad_amount');
    if (!f.date) throw fail('bad_date');
    const [year, quarter] = f.period.split('-').map(Number);
    const adjust = f.kind === 'plus' || f.kind === 'minus';
    await state.api.addLedgerEntry({
      entry_date: f.date, year, quarter,
      kind: adjust ? 'adjust' : f.kind,
      member_id: f.member || null,
      delta_won: f.kind === 'plus' ? amount : -amount,
      memo: f.memo.trim() || null,
    });
    await done('장부에 넣었습니다');
  },

  // 엑셀 내보내기. 화면에 있던 자료가 아니라 서버에서 새로 받아 파일을 만든다.
  async excel(f) {
    if (!isAdmin()) throw fail('not_admin');
    const [year, quarter] = String(f.range).split('-').map(Number);
    const range = f.range === 'all' ? { type: 'all' } : quarter ? { type: 'quarter', year, quarter } : { type: 'year', year };
    const api = state.api;
    const [{ exportFile }, members, results, targets, ledger, restWeeks] = await Promise.all([
      import('./export.js'), api.listMembers(), api.listAllResults(), api.listAllTargets(), api.listLedger(), api.listRestWeeks(),
    ]);
    const file = exportFile({ members, results, targets, ledger, restWeeks }, {
      range,
      labels: { verdict: Object.fromEntries(Object.entries(VERDICT).map(([k, v]) => [k, v.label])), kind: KIND },
      fineWon: FINE_WON,
      current: quarterOf(today()),
      now: new Date(),
      by: state.me.name,
    });
    saveFile(file.name, file.bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    closeSheet();
    toast('엑셀 파일을 내려받았습니다');
  },

  async rest(f) {
    if (!f.date) throw fail('bad_date');
    const monday = mondayOf(parseISO(f.date));
    await renamed(state.api.addRestWeek(iso(monday), f.reason.trim()), { duplicate: 'dup_rest' });
    await done(`${dayText(monday)} 주를 쉬는 주로 넣었습니다`);
  },
};

const ACTIONS = {
  'recheck': () => refresh(),
  'logout': async () => { closeSheet(); await state.api.signOut(); state.me = null; state.members = []; state.view = null; render(); },
  'close-sheet': () => closeSheet(),
  'open-member': (el) => sheetMember(byId(el.dataset.id)),
  'open-add': () => sheetAdd(),
  'open-pin': (el) => sheetPin(byId(el.dataset.id)),
  'open-target': (el) => sheetTarget(byId(el.dataset.id)),
  'open-entry': () => sheetEntry(),
  'open-cell': (el) => { const r = findResult(el.dataset.id); if (r) sheetCell(r); },
  'open-record-new': (el) => sheetRecordNew({ member: el.dataset.member || '', date: el.dataset.date || '' }),
  'open-ledger-add': () => sheetLedgerAdd(),
  'open-rest': () => sheetRest(),
  'open-export': () => sheetExport(),
  'open-quarter': (el) => sheetQuarter({ year: Number(el.dataset.year), quarter: Number(el.dataset.quarter) }),
  'stats-retry': () => { state.allError = false; render(); },
  'stats-who': (el) => pickWho(el.dataset.id),

  'quarter-move': async (el) => {
    const list = quarterList();
    const i = list.findIndex((p) => keyOf(p) === keyOf(state.view)) + Number(el.dataset.step);
    if (i < 0 || i >= list.length) return;
    await loadResults(list[i]);
    state.view = list[i];
    render();
  },
  'goto-log': async (el) => {
    const p = { year: Number(el.dataset.year), quarter: Number(el.dataset.quarter) };
    await loadResults(p);
    state.view = p;
    closeSheet();
    if (location.hash === '#log') render();
    else location.hash = '#log';
  },

  'ask-confirm-quarter': () => sheetConfirm({
    title: `${quarterText(state.view)} 기록을 확인 처리할까요?`,
    text: '판정이 정해진 기록의 확인 필요 표시를 한꺼번에 풉니다. 풀린 벌금은 장부 잔액에 더해집니다. 판정 대기인 기록은 그대로 남습니다.',
    action: 'confirm-quarter', label: '모두 확인 처리', danger: false,
  }),
  'confirm-quarter': async () => {
    const count = await state.api.confirmQuarter(state.view.year, state.view.quarter);
    await done(`${count}건을 확인 처리했습니다`);
  },

  'ask-delete-record': (el) => sheetConfirm({
    title: '이 기록을 지울까요?', text: '지우면 되돌릴 수 없습니다.',
    action: 'delete-record', data: { id: el.dataset.id }, label: '지우기',
  }),
  'delete-record': async (el) => { await state.api.deleteMeasurement(el.dataset.id); await done('기록을 지웠습니다'); },

  'ask-delete-entry': (el) => sheetConfirm({
    title: '이 장부 내역을 지울까요?', text: '지우면 잔액이 다시 계산됩니다. 되돌릴 수 없습니다.',
    action: 'delete-entry', data: { id: el.dataset.id }, label: '지우기',
  }),
  'delete-entry': async (el) => { await state.api.deleteLedgerEntry(el.dataset.id); await done('장부 내역을 지웠습니다'); },

  'ask-remove-rest': (el) => sheetConfirm({
    title: `${dayText(parseISO(el.dataset.week))} 주를 쉬는 주에서 뺄까요?`, text: '빼면 그 주는 다시 측정하는 주가 됩니다.',
    action: 'remove-rest', data: { week: el.dataset.week }, label: '쉬는 주에서 빼기',
  }),
  'remove-rest': async (el) => { await state.api.removeRestWeek(el.dataset.week); await done('쉬는 주에서 뺐습니다'); },

  'confirm-remove': (el) => {
    const m = byId(el.dataset.id);
    sheetConfirm({
      title: `${esc(m.name)}님을 모임에서 뺄까요?`,
      text: '기록은 그대로 남고, 이 사람은 더 이상 들어올 수 없습니다. 나중에 다시 들일 수 있습니다.',
      action: 'remove', data: { id: m.id }, label: '모임에서 빼기',
    });
  },
  'remove': async (el) => {
    await state.api.updateMember(el.dataset.id, { status: 'inactive', left_at: new Date().toISOString() });
    await done('모임에서 뺐습니다');
  },
  'confirm-delete': (el) => {
    const m = byId(el.dataset.id);
    sheetConfirm({
      title: `${esc(m.name)}님을 지울까요?`,
      text: '한 번도 들어온 적이 없고 기록도 없는 회원만 지울 수 있습니다.',
      action: 'delete', data: { id: m.id }, label: '지우기',
    });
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

// 번호 칸: 숫자만 받고, 들어오는 화면에서는 4자리가 차면 바로 보낸다.
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (!el.matches || !el.matches('[data-digits]')) return;
  const digits = el.value.replace(/\D/g, '').slice(0, 4);
  if (el.value !== digits) el.value = digits;
  const pin = el.closest('.pin');
  if (!pin) return;
  pin.querySelectorAll('.pin-cells i').forEach((c, i) => c.classList.toggle('on', i < digits.length));
  if (digits.length === 4) el.form.requestSubmit();
});

// 사진을 골랐을 때, 그리고 총무가 기록의 날짜나 회원을 바꿨을 때.
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!el.matches) return;
  if (el.matches('[data-shot-file]')) pickShot(el);
  else if (el.matches('.qpick [data-pick]')) pickQuarter(el);
  else if (el.matches('form[data-form="record"] [name="date"], form[data-form="record"] [name="member"]')) syncShots(el.form);
});

/* ---------- 분석: 볼 사람을 바꿨을 때 ---------- */
// 사람끼리 바꿀 때는 보던 카드 자리를 지켜 같은 항목을 이어서 견주게 하고, 전체와 오갈 때는 맨 위로 올린다.
function pickWho(id) {
  if (id === state.statsWho) return;
  const both = !!id && !!state.statsWho;
  const cards = () => [...$app.querySelectorAll('.stack > .card')];
  const at = both && window.scrollY > 0 ? cards().findIndex((c) => c.getBoundingClientRect().bottom > 80) : -1;
  const top = at >= 0 ? cards()[at].getBoundingClientRect().top : 0;
  const side = $app.querySelector('.who')?.scrollLeft || 0;
  state.statsWho = id;
  render();
  if (at >= 0 && cards()[at]) window.scrollBy(0, cards()[at].getBoundingClientRect().top - top);
  else window.scrollTo(0, 0);
  const bar = $app.querySelector('.who');
  const on = bar?.querySelector('[aria-pressed="true"]');
  if (!on) return;
  bar.scrollLeft = side;
  on.focus({ preventScroll: true });
  const gap = 16;
  if (on.offsetLeft - gap < bar.scrollLeft) bar.scrollLeft = on.offsetLeft - gap;
  else if (on.offsetLeft + on.offsetWidth + gap > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = on.offsetLeft + on.offsetWidth + gap - bar.clientWidth;
}

/* ---------- 분석: 그래프를 짚었을 때 ---------- */
// 값은 표와 글에도 있으므로, 짚어서 보는 말풍선은 화면 읽기 도구에는 읽히지 않게 둔다.
const $tip = document.createElement('div');
$tip.className = 'tip';
$tip.setAttribute('aria-hidden', 'true');
document.body.append($tip);

function showTip(x, y, value, label) {
  const strong = document.createElement('b');
  strong.textContent = value;
  $tip.replaceChildren(strong, document.createTextNode(label));
  $tip.classList.add('show');
  const left = Math.min(Math.max(8, x - $tip.offsetWidth / 2), window.innerWidth - $tip.offsetWidth - 8);
  const top = y - $tip.offsetHeight - 10 < 8 ? y + 14 : y - $tip.offsetHeight - 10;
  $tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}
function hideTip() {
  $tip.classList.remove('show');
}

// 몸무게 그래프: 짚은 자리에서 가장 가까운 날을 골라 세로선과 값을 보여 준다.
let pickedPlot = null;
function pickTrend(plot, index) {
  const pts = trendPoints[plot.dataset.member];
  if (!pts || !pts.length) return;
  if (pickedPlot && pickedPlot !== plot) clearTrend();
  const i = Math.max(0, Math.min(pts.length - 1, index));
  const p = pts[i];
  const cross = plot.querySelector('.trend-cross');
  const dot = plot.querySelector('.trend-pick');
  cross.style.left = `${p.x * 100}%`;
  dot.style.left = `${p.x * 100}%`;
  dot.style.top = `${p.y * 100}%`;
  cross.hidden = false;
  dot.hidden = false;
  plot.dataset.index = i;
  pickedPlot = plot;
  const box = plot.getBoundingClientRect();
  showTip(box.left + p.x * box.width, box.top, `${kgText(p.kg)}kg`, ymd(p.date));
}
function clearTrend() {
  if (!pickedPlot) return;
  pickedPlot.querySelector('.trend-cross').hidden = true;
  pickedPlot.querySelector('.trend-pick').hidden = true;
  pickedPlot = null;
  hideTip();
}
function pickTrendAt(plot, clientX) {
  const pts = trendPoints[plot.dataset.member];
  if (!pts || !pts.length) return;
  const box = plot.getBoundingClientRect();
  const x = (clientX - box.left) / box.width;
  let near = 0;
  for (let i = 1; i < pts.length; i += 1) {
    if (Math.abs(pts[i].x - x) < Math.abs(pts[near].x - x)) near = i;
  }
  pickTrend(plot, near);
}

const chartPart = (ev, selector) => (ev.target instanceof Element ? ev.target.closest(selector) : null);
const tipForColumn = (col) => {
  const box = col.querySelector('i').getBoundingClientRect();
  showTip(box.left + box.width / 2, box.top, col.dataset.tip, col.dataset.sub);
};

document.addEventListener('pointermove', (ev) => {
  const plot = chartPart(ev, '.trend-plot');
  if (plot) pickTrendAt(plot, ev.clientX);
  else if (pickedPlot && ev.pointerType === 'mouse') clearTrend();
});
document.addEventListener('pointerdown', (ev) => {
  const plot = chartPart(ev, '.trend-plot');
  if (plot) pickTrendAt(plot, ev.clientX);
  else clearTrend();
  if (!plot && !chartPart(ev, '.fcol')) hideTip();
});
document.addEventListener('pointerover', (ev) => {
  const col = chartPart(ev, '.fcol');
  if (col) tipForColumn(col);
});
document.addEventListener('pointerout', (ev) => {
  const col = chartPart(ev, '.fcol');
  if (col && ev.pointerType === 'mouse' && !(ev.relatedTarget instanceof Node && col.contains(ev.relatedTarget))) hideTip();
});
document.addEventListener('focusin', (ev) => {
  const col = chartPart(ev, '.fcol');
  if (col) return tipForColumn(col);
  const plot = chartPart(ev, '.trend-plot');
  if (plot && pickedPlot !== plot) pickTrend(plot, Number(plot.dataset.index ?? Infinity));
  return undefined;
});
document.addEventListener('focusout', (ev) => {
  if (chartPart(ev, '.fcol')) hideTip();
  else if (chartPart(ev, '.trend-plot')) clearTrend();
});
// 글쇠로도 그래프를 따라갈 수 있게 한다.
document.addEventListener('keydown', (ev) => {
  const plot = chartPart(ev, '.trend-plot');
  if (!plot) return;
  const pts = trendPoints[plot.dataset.member] || [];
  const at = Number(plot.dataset.index ?? pts.length - 1);
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: pts.length - 1 }[ev.key];
  if (to === undefined) return;
  ev.preventDefault();
  pickTrend(plot, to);
});
// 화면이 움직이면 말풍선이 짚은 자리를 따라가게 한다.
window.addEventListener('scroll', () => {
  if (pickedPlot) pickTrend(pickedPlot, Number(pickedPlot.dataset.index));
  else hideTip();
}, { passive: true });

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
    state.api = createApi(window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY));
  }
  state.api.onAuthChange((event) => {
    if (event === 'SIGNED_OUT' && state.me) { state.me = null; state.members = []; state.view = null; render(); }
  });
  window.addEventListener('hashchange', () => { syncRoute(); closeSheet(); render(); window.scrollTo(0, 0); });
  syncRoute();
  await refresh();
}

boot();
