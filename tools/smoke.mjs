// 서버 연결 시험. 화면과 같은 api.js를 써서 가입·승인 흐름을 실제 서버에 돌려 본다.
// 사용: node tools/smoke.mjs phase1 <상태파일>  →  (시험 계정 A를 총무로 지정)  →  node tools/smoke.mjs phase2 <상태파일>
// 시험 계정은 zz_ 로 시작하고, 끝나면 지운다.
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createApi } from '../js/api.js';
import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN } from '../js/config.js';

// 브라우저용 묶음 파일(var supabase = ...)을 그대로 읽어 같은 코드를 시험한다.
const bundle = readFileSync(new URL('../js/vendor/supabase.js', import.meta.url), 'utf8');
const { createClient } = new Function(`${bundle}; return supabase;`)();

const [phase, statePath] = process.argv.slice(2);
const rows = [];
let failed = 0;

function newApi() {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return createApi(sb, EMAIL_DOMAIN);
}

function record(label, ok, detail = '') {
  if (!ok) failed += 1;
  rows.push(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? '  [' + detail + ']' : ''}`);
}

async function works(label, fn) {
  try {
    const out = await fn();
    record(label, true);
    return out;
  } catch (e) {
    record(label, false, `${e.code}: ${e.message}`);
    return undefined;
  }
}

async function fails(label, fn, codes) {
  const want = [].concat(codes);
  try {
    await fn();
    record(label, false, 'no error');
  } catch (e) {
    record(label, want.includes(e.code), `got ${e.code}`);
  }
}

const rand = (n) => randomBytes(n).toString('hex');

if (phase === 'phase1') {
  const a = { username: 'zz_a' + rand(3), password: rand(12) };
  const b = { username: 'zz_b' + rand(3), password: rand(12) };
  const anon = newApi();

  await works('가입 신청 A', () => anon.signUp({ ...a, name: '시험가' }));
  await fails('같은 아이디로 다시 가입', () => anon.signUp({ ...a, name: '시험가' }), 'username_taken');
  await fails('아이디 형식 오류', () => anon.signUp({ username: 'a!', password: rand(8), name: 'x' }), 'bad_username');
  await fails('짧은 비밀번호', () => anon.signUp({ username: 'zz_c' + rand(3), password: '1234', name: 'x' }), 'bad_password');
  await fails('로그인 없이 회원 목록', () => anon.listMembers(), ['not_allowed', 'db']);

  const apiA = newApi();
  await fails('틀린 비밀번호 로그인', () => apiA.signIn(a.username, 'wrong-' + rand(4)), 'bad_login');
  await works('A 로그인', () => apiA.signIn(a.username, a.password));
  const me = await works('A 내 정보 읽기', () => apiA.me());
  record('A는 승인 대기 상태', me && me.status === 'pending', me && me.status);
  const list = await works('승인 전 회원 목록 읽기', () => apiA.listMembers());
  record('승인 전에는 자기 줄만 보임', list && list.length === 1, list && String(list.length));
  await fails('승인 전 회원 추가', () => apiA.addMember('몰래추가'), ['not_allowed', 'db']);
  await fails('승인 전 가입 거절 호출', () => apiA.reject(me ? me.id : 'x'), 'not_admin');
  await fails('승인 전 승인 호출', () => apiA.approve(me ? me.id : 'x', null), ['not_allowed', 'db']);

  await works('가입 신청 B', () => anon.signUp({ ...b, name: '시험나' }));
  writeFileSync(statePath, JSON.stringify({ a, b }));
} else if (phase === 'phase2') {
  const { a, b } = JSON.parse(readFileSync(statePath, 'utf8'));
  const apiA = newApi();
  await works('A 로그인(총무)', () => apiA.signIn(a.username, a.password));
  const me = await works('A 내 정보', () => apiA.me());
  record('A는 총무', me && me.role === 'admin' && me.status === 'active');

  let list = await works('전체 회원 목록', () => apiA.listMembers());
  record('전체가 보임(6명 이상)', list && list.length >= 6, list && String(list.length));
  const pendingB = list && list.find((m) => m.username === b.username);
  record('B가 가입 신청 목록에 있음', !!pendingB && pendingB.status === 'pending');

  await works('가입 전 회원 추가', () => apiA.addMember('시험회원'));
  list = await apiA.listMembers();
  const slot = list.find((m) => m.name === '시험회원');
  await works('B를 기존 회원과 연결해 승인', () => apiA.approve(pendingB.id, slot.id));
  list = await apiA.listMembers();
  const linked = list.find((m) => m.username === b.username);
  record('연결 뒤 B는 이용 중, 이름은 기존 회원 이름', linked && linked.status === 'active' && linked.name === '시험회원' && linked.id === slot.id);
  record('신청 줄은 사라짐', !list.find((m) => m.id === pendingB.id));

  const newPw = rand(12);
  await works('B 비밀번호 다시 정하기', () => apiA.resetPassword(linked.id, newPw));
  const apiB = newApi();
  await fails('B 예전 비밀번호 로그인', () => apiB.signIn(b.username, b.password), 'bad_login');
  await works('B 새 비밀번호 로그인', () => apiB.signIn(b.username, newPw));
  const listB = await works('B 회원 목록', () => apiB.listMembers());
  record('승인된 B는 전체가 보임', listB && listB.length >= 6, listB && String(listB.length));
  await fails('B가 승인 호출', () => apiB.approve(linked.id, null), ['not_allowed', 'db']);
  await fails('B가 비밀번호 다시 정하기 호출', () => apiB.resetPassword(me.id, rand(12)), 'not_admin');
  await works('B가 남의 정보 수정 시도(오류 없이 무시됨)', () => apiB.updateMember(me.id, { name: '바꿈' }));
  const meAgain = await apiA.me();
  record('남의 정보는 바뀌지 않음', meAgain && meAgain.name === me.name);
  const finalPw = rand(12);
  await fails('B 비밀번호 변경: 현재 비밀번호 틀림', () => apiB.changeMyPassword(b.username, 'wrong-' + rand(4), finalPw), 'bad_current_password');
  await works('B 비밀번호 변경', () => apiB.changeMyPassword(b.username, newPw, finalPw));

  await works('B를 모임에서 빼기', () => apiA.updateMember(linked.id, { status: 'inactive', left_at: new Date().toISOString() }));
  const listB2 = await works('빠진 B의 회원 목록', () => apiB.listMembers());
  record('빠진 뒤에는 자기 줄만 보임', listB2 && listB2.length === 1, listB2 && String(listB2.length));
  await fails('가입한 회원 줄 삭제는 막힘', () => apiA.deleteMember(linked.id), 'not_allowed');

  await works('가입 전 회원 추가(삭제용)', () => apiA.addMember('지울회원'));
  list = await apiA.listMembers();
  const gone = list.find((m) => m.name === '지울회원');
  await works('가입 전 회원 삭제', () => apiA.deleteMember(gone.id));
  await fails('없는 신청 거절', () => apiA.reject('00000000-0000-0000-0000-000000000000'), 'not_pending');
} else {
  console.log('사용: node tools/smoke.mjs phase1|phase2 <상태파일>');
  process.exit(2);
}

console.log(rows.join('\n'));
console.log(failed === 0 ? `\n모두 통과 (${rows.length}건)` : `\n실패 ${failed}건 / ${rows.length}건`);
process.exit(failed === 0 ? 0 : 1);
