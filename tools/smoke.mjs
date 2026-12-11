// 서버 연결 시험. 화면과 같은 api.js로 번호 로그인, 권한, 기록·판정·장부를 실제 서버에 돌려 본다.
// 준비: 시험용 총무 회원(이름이 zz_ 로 시작)을 DB에 만들고 시험 번호를 정해 둔다.
// 사용: node tools/smoke.mjs <시험 총무 번호> <새 회원에 줄 번호> <지울 회원에 줄 번호>
// 끝나면 zz_ 회원과 그 계정을 DB에서 지운다. 실제 회원의 번호는 쓰지 않는다.
import { readFileSync } from 'node:fs';
import { createApi } from '../js/api.js';
import { exportFile } from '../js/export.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../js/config.js';

// 브라우저용 묶음 파일(var supabase = ...)을 그대로 읽어 같은 코드를 시험한다.
const bundle = readFileSync(new URL('../js/vendor/supabase.js', import.meta.url), 'utf8');
const { createClient } = new Function(`${bundle}; return supabase;`)();

const [adminPin, memberPin, sparePin] = process.argv.slice(2);
if (!adminPin || !memberPin || !sparePin) {
  console.log('사용: node tools/smoke.mjs <시험 총무 번호> <새 회원에 줄 번호> <지울 회원에 줄 번호>');
  process.exit(2);
}

const rows = [];
let failed = 0;

const newApi = () => createApi(createClient(SUPABASE_URL, SUPABASE_KEY));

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

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = new Date();
const lastWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
const verdicts = (list, memberId) => list.filter((r) => r.member_id === memberId).map((r) => r.verdict).join(',');

// 사진 시험에 쓰는 것. sample-scale.jpg 는 70.5kg 이 찍힌 것처럼 그린 가짜 체중계 사진이다.
const mondayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
const thisWeek = iso(mondayOf(today));
const weekBefore = iso(mondayOf(lastWeek));
const tuesday = iso(new Date(mondayOf(today).getFullYear(), mondayOf(today).getMonth(), mondayOf(today).getDate() + 1));
const photo = new Blob([readFileSync(new URL('./sample-scale.jpg', import.meta.url))], { type: 'image/jpeg' });
const notPhoto = new Blob(['사진이 아닌 글'], { type: 'image/jpeg' });
const READ_STATUS = ['ok', 'unsure', 'unreadable', 'wrong_kind', 'no_reader', 'error'];
// 자동 읽기가 켜져 있으면 70.5 로 읽혀야 하고, 꺼져 있으면(no_reader) 값 없이 보관만 된다.
const readOk = (res) => !!res && READ_STATUS.includes(res.status) && (res.status !== 'ok' || res.value === 70.5);
const readText = (res) => (res ? `${res.status}${res.value != null ? ' ' + res.value : ''}${res.detail && res.detail.reason ? ' ' + res.detail.reason : ''}` : '');
async function opens(url) {
  const res = await fetch(url);
  return res.ok && (res.headers.get('content-type') || '').startsWith('image/jpeg');
}

/* ---------- 로그인 전 ---------- */
const anon = newApi();
await fails('로그인 없이 회원 목록', () => anon.listMembers(), ['not_allowed', 'db']);
await fails('로그인 없이 기록 읽기', () => anon.listResults(2026, 4), ['not_allowed', 'db']);
await fails('로그인 없이 전체 기록 읽기', () => anon.listAllResults(), ['not_allowed', 'db']);
await fails('로그인 없이 전체 목표 읽기', () => anon.listAllTargets(), ['not_allowed', 'db']);
await fails('로그인 없이 사진 올리기', () => anon.submitProof({ memberId: '00000000-0000-0000-0000-000000000000', weekStart: thisWeek, kind: 'weight', blob: photo }), 'not_signed_in');
await fails('틀린 번호', () => anon.signInWithPin('0000'), 'bad_pin');
await fails('숫자가 아닌 번호', () => anon.signInWithPin('12a4'), 'bad_pin');

/* ---------- 총무 ---------- */
const admin = newApi();
await works('총무 번호로 들어가기', () => admin.signInWithPin(adminPin));
const me = await works('총무 내 정보', () => admin.me());
record('총무이고 이용 중', !!me && me.role === 'admin' && me.status === 'active');
record('로그인 상태가 남아 있음', !!(await admin.currentUserId()));
const before = await works('전체 회원 목록', () => admin.listMembers());
record('전체가 보임(5명 이상)', !!before && before.length >= 5, before && String(before.length));

const memberId = await works('회원 추가(이름+번호)', () => admin.addMember('zz_일반', memberPin));
await fails('같은 번호로 회원 추가', () => admin.addMember('zz_중복', memberPin), 'pin_taken');
await fails('번호가 4자리가 아님', () => admin.addMember('zz_짧음', '12'), 'bad_pin');
let list = await admin.listMembers();
record('실패한 추가는 남지 않음', !list.some((m) => ['zz_중복', 'zz_짧음'].includes(m.name)));
const added = list.find((m) => m.id === memberId);
record('추가한 회원은 바로 이용 중이고 번호가 정해짐', !!added && added.status === 'active' && !!added.pin_set_at);
await fails('남이 쓰는 번호로 바꾸기', () => admin.setPin(memberId, adminPin), 'pin_taken');
await works('번호 바꾸기', () => admin.setPin(memberId, sparePin));
await works('번호 되돌리기', () => admin.setPin(memberId, memberPin));
const failures = await works('틀린 입력 횟수 읽기', () => admin.loginFailures());
record('틀린 입력이 세어짐(2번 이상)', failures >= 2, String(failures));

/* ---------- 기록과 판정(총무 입력, 2099년 1분기에 시험) ---------- */
const base = { member_id: memberId, year: 2099, quarter: 1 };
await works('기록 넣기: 기준', () => admin.saveMeasurement({ ...base, measured_on: '2099-01-05', weight_kg: 75 }));
const fineId = await works('기록 넣기: 더 높음', () => admin.saveMeasurement({ ...base, measured_on: '2099-01-12', weight_kg: 76 }));
await works('기록 넣기: 더 낮음', () => admin.saveMeasurement({ ...base, measured_on: '2099-01-19', weight_kg: 74 }));
await works('기록 넣기: 10만보', () => admin.saveMeasurement({ ...base, measured_on: '2099-01-26', weight_kg: 74.5, steps: 100000 }));
await works('기록 넣기: 미측정', () => admin.saveMeasurement({ ...base, measured_on: '2099-02-02', weight_kg: null }));
await fails('같은 주에 두 번 넣기', () => admin.saveMeasurement({ ...base, measured_on: '2099-01-06', weight_kg: 75 }), 'duplicate');
await fails('말이 안 되는 몸무게', () => admin.saveMeasurement({ ...base, measured_on: '2099-02-09', weight_kg: 5 }), 'bad_value');
let results = await works('분기 기록 읽기', () => admin.listResults(2099, 1));
record('자동 판정이 규칙대로 나옴', !!results && verdicts(results, memberId) === 'baseline,fine,pass,exempt_steps,pending', results && verdicts(results, memberId));
await works('총무 판정: 벌금을 면제로', () => admin.saveMeasurement({ id: fineId, ruling: 'waived', note: '시험' }));
await works('총무 판정: 미측정을 벌금으로(확인 필요)', async () => {
  const row = (await admin.listResults(2099, 1)).find((r) => r.measured_on === '2099-02-02');
  await admin.saveMeasurement({ id: row.id, ruling: 'fine', needs_check: true });
});
results = await admin.listResults(2099, 1);
record('총무 판정이 자동 판정보다 앞섬', verdicts(results, memberId) === 'baseline,waived,pass,exempt_steps,fine', verdicts(results, memberId));
let summary = (await works('분기 요약 읽기', () => admin.listSummary()) || []).find((s) => s.year === 2099 && s.member_id === memberId);
record('요약: 확인 필요 벌금 1건, 시작 75, 마지막 74.5, 최저 74', !!summary && summary.fines === 0 && summary.fines_unconfirmed === 1 && summary.first_kg === 75 && summary.last_kg === 74.5 && summary.min_kg === 74, JSON.stringify(summary));
const confirmed = await works('확인 필요 한꺼번에 풀기', () => admin.confirmQuarter(2099, 1));
summary = (await admin.listSummary()).find((s) => s.year === 2099 && s.member_id === memberId);
record('확정 뒤 벌금 1건으로 잡힘', confirmed === 1 && summary.fines === 1 && summary.fines_unconfirmed === 0, `${confirmed}/${JSON.stringify(summary)}`);

/* ---------- 엑셀 내보내기가 쓰는 전체 읽기 ---------- */
const everything = await works('전체 기록 읽기', () => admin.listAllResults()) || [];
const testQuarter = everything.filter((r) => r.year === 2099 && r.quarter === 1);
record('전체 기록에 시험 분기가 판정과 함께 들어 있음', verdicts(testQuarter, memberId) === 'baseline,waived,pass,exempt_steps,fine', verdicts(testQuarter, memberId));
const allTargets = await works('전체 목표 읽기', () => admin.listAllTargets());
record('전체 목표는 한 줄이 한 사람의 한 분기', Array.isArray(allTargets) && allTargets.every((t) => t.member_id && t.year && t.quarter && typeof t.target_kg === 'number'));
await works('엑셀 파일 만들기', async () => {
  const [members, ledger, restWeeks] = await Promise.all([admin.listMembers(), admin.listLedger(), admin.listRestWeeks()]);
  const file = exportFile({ members, results: everything, targets: allTargets, ledger, restWeeks }, {
    range: { type: 'quarter', year: 2099, quarter: 1 },
    labels: { verdict: { baseline: '기준', pass: '통과', exempt_target: '목표 면제', exempt_steps: '걸음수 면제', fine: '벌금', waived: '면제', pending: '판정 대기' }, kind: { opening: '넘어온 돈', prize: '시상금', expense: '지출', adjust: '조정' } },
    fineWon: 10000, current: { year: 2099, quarter: 1 }, now: new Date(), by: me.name,
  });
  const zipped = file.bytes[0] === 0x50 && file.bytes[1] === 0x4b && file.bytes[2] === 3 && file.bytes[3] === 4;
  if (!zipped || !file.name.endsWith('.xlsx') || file.bytes.length < 5000) throw Object.assign(new Error(`${file.name} ${file.bytes.length}`), { code: 'bad_file' });
});

/* ---------- 쉬는 주, 장부 ---------- */
await works('쉬는 주 넣기', () => admin.addRestWeek('2099-03-02', '시험'));
await fails('같은 쉬는 주 다시 넣기', () => admin.addRestWeek('2099-03-02', '시험'), 'duplicate');
await fails('월요일이 아닌 쉬는 주', () => admin.addRestWeek('2099-03-03', '시험'), 'bad_value');
record('쉬는 주가 목록에 있음', (await admin.listRestWeeks()).some((w) => w.week_start === '2099-03-02'));
await works('쉬는 주 지우기', () => admin.removeRestWeek('2099-03-02'));
await works('장부: 시상금 넣기', () => admin.addLedgerEntry({ entry_date: '2099-03-31', year: 2099, quarter: 1, kind: 'prize', member_id: memberId, delta_won: -100000, memo: '시험' }));
await fails('장부: 시상금을 더하는 값으로', () => admin.addLedgerEntry({ entry_date: '2099-03-31', year: 2099, quarter: 1, kind: 'prize', delta_won: 100000 }), 'bad_value');
const entry = (await admin.listLedger()).find((e) => e.year === 2099 && e.memo === '시험');
record('장부 내역이 읽힘', !!entry && entry.delta_won === -100000);

/* ---------- 사진(총무) ---------- */
const past = await works('총무가 지난주 사진을 대신 올림', () => admin.submitProof({ memberId, weekStart: weekBefore, kind: 'weight', blob: photo }));
record('읽기 결과가 정해진 값 중 하나', readOk(past), readText(past));
await fails('사진이 아닌 파일', () => admin.submitProof({ memberId, weekStart: weekBefore, kind: 'steps', blob: notPhoto }), 'bad_image');
await fails('월요일이 아닌 주', () => admin.submitProof({ memberId, weekStart: tuesday, kind: 'weight', blob: photo }), 'bad_request');
await fails('먼 앞날의 주', () => admin.submitProof({ memberId, weekStart: '2099-01-05', kind: 'weight', blob: photo }), 'not_allowed');
await fails('없는 종류', () => admin.submitProof({ memberId, weekStart: weekBefore, kind: 'face', blob: photo }), 'bad_request');
// 돌려서 다시 읽기는 못 읽은 체중계 사진에만 된다.
await fails('올린 적 없는 자리 다시 읽기', () => admin.rereadProof({ memberId, weekStart: thisWeek, kind: 'weight', blob: photo }), 'no_photo');
await fails('걸음수 화면 다시 읽기', () => admin.rereadProof({ memberId, weekStart: weekBefore, kind: 'steps', blob: photo }), 'bad_request');
if (past && past.status !== 'unreadable') {
  await fails('읽힌 사진 다시 읽기', () => admin.rereadProof({ memberId, weekStart: weekBefore, kind: 'weight', blob: photo }), 'not_needed');
}
let shots = await works('올린 사진 목록', () => admin.listProofs(memberId, weekBefore));
record('사진 한 장이 있고 열림', !!shots && shots.length === 1 && shots[0].kind === 'weight' && !!shots[0].url && await opens(shots[0].url), shots && String(shots.length));
record('사진 주소는 로그인 없이 그냥은 안 열림', !!shots && shots.length === 1 && !(await opens(shots[0].url.split('?')[0])));

/* ---------- 일반 회원 ---------- */
const member = newApi();
await works('새 회원이 번호로 들어가기(승인 없이)', () => member.signInWithPin(memberPin));
const him = await works('새 회원 내 정보', () => member.me());
record('일반 회원이고 이용 중', !!him && him.id === memberId && him.role === 'member' && him.status === 'active');
record('전체 회원이 보임', ((await member.listMembers()) || []).length >= 6);
const ownId = await works('이번 주 내 기록 넣기', () => member.saveMeasurement({ member_id: memberId, measured_on: iso(today), weight_kg: 70.5, ruling: 'pass', year: 2031, quarter: 2 }));
const mine = ((await member.listResults(today.getFullYear(), Math.floor(today.getMonth() / 3) + 1)) || []).find((r) => r.id === ownId);
record('판정·분기는 서버가 정함', !!mine && mine.ruling === null && mine.verdict === 'baseline' && mine.year === today.getFullYear() && mine.source === 'app', JSON.stringify(mine && { r: mine.ruling, v: mine.verdict, y: mine.year, s: mine.source }));
await works('이번 주 내 기록 고치기', () => member.saveMeasurement({ id: ownId, weight_kg: 70.4, steps: 54321 }));
await fails('지난주 내 기록 넣기', () => member.saveMeasurement({ member_id: memberId, measured_on: iso(lastWeek), weight_kg: 70 }), 'not_allowed');
await fails('남의 기록 넣기', () => member.saveMeasurement({ member_id: me.id, measured_on: iso(today), weight_kg: 70 }), 'not_allowed');
await fails('지난 기록 고치기', () => member.saveMeasurement({ id: fineId, weight_kg: 60 }), 'not_allowed');
await fails('내 기록 지우기', () => member.deleteMeasurement(ownId), 'not_allowed');
await fails('회원 추가', () => member.addMember('zz_몰래', '0001'), ['not_admin', 'not_allowed']);
await fails('번호 바꾸기', () => member.setPin(memberId, '0002'), ['not_admin', 'not_allowed']);
await fails('틀린 입력 횟수 읽기', () => member.loginFailures(), ['not_admin', 'not_allowed']);
await fails('쉬는 주 넣기', () => member.addRestWeek('2099-03-09', ''), 'not_allowed');
await fails('장부 넣기', () => member.addLedgerEntry({ entry_date: '2099-03-31', year: 2099, quarter: 1, kind: 'adjust', delta_won: 1 }), 'not_allowed');
await fails('장부 지우기', () => member.deleteLedgerEntry(entry.id), 'not_allowed');
await works('남의 정보 수정 시도(오류 없이 무시됨)', () => member.updateMember(me.id, { name: '바꿈' }));
record('남의 정보는 바뀌지 않음', (await admin.me()).name === me.name);

/* ---------- 사진(일반 회원) ---------- */
const own = await works('이번 주 내 체중계 사진 올리기', () => member.submitProof({ memberId, weekStart: thisWeek, kind: 'weight', blob: photo }));
record('읽기 결과가 정해진 값 중 하나(회원)', readOk(own), readText(own));
await works('같은 자리에 다시 올리기', () => member.submitProof({ memberId, weekStart: thisWeek, kind: 'weight', blob: photo }));
await fails('지난주 내 사진 올리기', () => member.submitProof({ memberId, weekStart: weekBefore, kind: 'weight', blob: photo }), 'not_allowed');
await fails('남의 사진 올리기', () => member.submitProof({ memberId: me.id, weekStart: thisWeek, kind: 'weight', blob: photo }), 'not_allowed');
await fails('남의 사진 다시 읽기', () => member.rereadProof({ memberId: me.id, weekStart: thisWeek, kind: 'weight', blob: photo }), 'not_allowed');
await fails('지난주 사진 지우기', () => member.removeProof(memberId, weekBefore, 'weight'), 'not_allowed');
shots = await works('내 사진 목록', () => member.listProofs(memberId, thisWeek));
record('다시 올려도 한 장이고 열림', !!shots && shots.length === 1 && !!shots[0].url && await opens(shots[0].url), shots && String(shots.length));
record('총무가 올린 지난주 사진도 보임', ((await member.listProofs(memberId, weekBefore)) || []).length === 1);
await works('이번 주 내 사진 지우기', () => member.removeProof(memberId, thisWeek, 'weight'));
record('지운 사진은 목록에 없음', ((await member.listProofs(memberId, thisWeek)) || []).length === 0);

/* ---------- 빼기와 지우기 ---------- */
await works('장부 내역 지우기', () => admin.deleteLedgerEntry(entry.id));
await works('기록 지우기(총무)', () => admin.deleteMeasurement(ownId));
await works('회원을 모임에서 빼기', () => admin.updateMember(memberId, { status: 'inactive', left_at: new Date().toISOString() }));
record('빠진 뒤에는 자기 줄만 보임', ((await member.listMembers()) || []).length === 1);
await fails('빠진 회원은 기록을 읽지 못함', async () => {
  const got = await member.listResults(2099, 1);
  if (got.length === 0) throw Object.assign(new Error('empty'), { code: 'empty' });
}, ['empty', 'not_allowed']);
record('빠진 회원은 전체 기록도 읽지 못함', ((await member.listAllResults()) || []).length === 0);
await fails('빠진 회원은 사진을 올리지 못함', () => member.submitProof({ memberId, weekStart: thisWeek, kind: 'weight', blob: photo }), 'not_allowed');
record('빠진 회원은 사진 목록을 보지 못함', ((await member.listProofs(memberId, weekBefore)) || []).length === 0);
await works('지난주 사진 지우기(총무)', () => admin.removeProof(memberId, weekBefore, 'weight'));
record('사진이 남지 않음', ((await admin.listProofs(memberId, weekBefore)) || []).length === 0);
await fails('빠진 회원의 번호로는 못 들어감', () => newApi().signInWithPin(memberPin), 'bad_pin');
await fails('들어온 적 있는 회원 줄 삭제는 막힘', () => admin.deleteMember(memberId), 'not_allowed');
const spareId = await works('회원 추가(삭제용)', () => admin.addMember('zz_지울', sparePin));
await works('들어온 적 없는 회원 삭제', () => admin.deleteMember(spareId));
await works('로그아웃', () => admin.signOut());
record('로그아웃 뒤에는 로그인 상태가 없음', !(await admin.currentUserId()));

console.log(rows.join('\n'));
console.log(failed === 0 ? `\n모두 통과 (${rows.length}건)` : `\n실패 ${failed}건 / ${rows.length}건`);
process.exit(failed === 0 ? 0 : 1);
