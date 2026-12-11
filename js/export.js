// 모임 자료를 엑셀 파일 하나로 엮는다: 분기 요약, 주별 표, 기록, 목표, 장부, 안내.
// 화면(js/app.js)과 Node 쪽 시험(tools/export-sample.mjs)이 같이 쓴다. 파일은 이 기기에서 만들고 서버로 보내지 않는다.
//
// exportFile(data, opts) → { name, bytes }
//   data: { members, results, targets, ledger, restWeeks }
//     results 는 모든 분기의 기록(판정 포함), targets 는 { member_id, year, quarter, target_kg } 줄
//   opts: { range, labels, fineWon, current, now, by }
//     range   { type: 'all' } | { type: 'year', year } | { type: 'quarter', year, quarter }
//     labels  { verdict: { fine: '벌금', … }, kind: { prize: '시상금', … } }  화면과 같은 말을 쓰려고 받아 온다
//     current 오늘이 속한 분기, now 내보내는 때(Date), by 내보내는 사람 이름
import { makeXlsx, colName } from './xlsx.js';

const KG = '0.0#';
const DIFF = '+0.0#;-0.0#;0.0';
const RATE = '+0.0%;-0.0%;0.0%';
const COUNT = '#,##0';
const WON = '#,##0;[Red]-#,##0';
const STAMP = 'yyyy-mm-dd';

// 판정을 알리는 칸 색. 통과는 색이 없다.
const TINT = { fine: 'FFE699', exempt_target: 'D9EAD3', exempt_steps: 'D9EAD3', baseline: 'DCE6F1', pending: 'F4CCCC', waived: 'E7E6E6' };
const CHECK_INK = 'C00000'; // 총무 확인이 필요한 기록의 글자색
const HEAD = { bold: true, color: 'FFFFFF', fill: '0F3D2E', align: 'center', border: 'thin' };

const pad = (n) => String(n).padStart(2, '0');
const day = (text) => {
  const [y, m, d] = String(text).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const keyOf = (p) => `${p.year}-${p.quarter}`;
const byPeriod = (a, b) => a.year - b.year || a.quarter - b.quarter;
const quarterText = (p) => `${p.year}년 ${p.quarter}분기`;
const round2 = (n) => Math.round(n * 100) / 100;
const wonText = (n) => `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('ko-KR')}원`;
const sum = (list, pick) => list.reduce((total, x) => total + pick(x), 0);

export function rangeText(range) {
  if (range.type === 'year') return `${range.year}년`;
  if (range.type === 'quarter') return quarterText(range);
  return '전체 기간';
}

const head = (titles) => titles.map((v) => ({ v, s: HEAD }));
// 표 안의 칸. border 가 'edge' 이면 윗선을 굵게 그어 분기가 바뀌는 줄임을 알린다.
const box = (border) => (v, s = {}) => ({ v, s: { border, ...s } });

export function exportSheets(data, opts) {
  const { range, labels, fineWon, current } = opts;
  const members = data.members;
  const rank = new Map(members.map((m, i) => [m.id, i]));
  const nameOf = (id) => (members.find((m) => m.id === id) || { name: '' }).name;
  const byMember = (a, b) => (rank.has(a) ? rank.get(a) : 1e9) - (rank.has(b) ? rank.get(b) : 1e9);
  const inRange = (p) => range.type === 'all' || (p.year === range.year && (range.type === 'year' || p.quarter === range.quarter));

  const all = [...data.results].sort((a, b) => {
    if (a.measured_on !== b.measured_on) return a.measured_on < b.measured_on ? -1 : 1;
    return byMember(a.member_id, b.member_id);
  });
  const rows = all.filter(inRange);
  const targets = data.targets.filter((t) => rank.has(t.member_id))
    .sort((a, b) => byPeriod(a, b) || byMember(a.member_id, b.member_id));
  const targetOf = new Map(targets.map((t) => [`${keyOf(t)}|${t.member_id}`, Number(t.target_kg)]));

  // 분기별·사람별 셈. 화면의 분기 요약, 장부와 같은 기준이다(확인이 필요한 벌금은 따로 센다).
  const tally = new Map();
  for (const r of all) {
    const k = `${keyOf(r)}|${r.member_id}`;
    if (!tally.has(k)) {
      tally.set(k, { year: r.year, quarter: r.quarter, member_id: r.member_id, weighed: 0, first: null, last: null, min: null, fines: 0, unconfirmed: 0, pending: 0 });
    }
    const s = tally.get(k);
    if (r.weight_kg != null) {
      s.weighed += 1;
      if (s.first == null) s.first = r.weight_kg;
      s.last = r.weight_kg;
      s.min = s.min == null ? r.weight_kg : Math.min(s.min, r.weight_kg);
    }
    if (r.verdict === 'fine') s[r.needs_check ? 'unconfirmed' : 'fines'] += 1;
    if (r.verdict === 'pending') s.pending += 1;
  }
  const stats = [...tally.values()].sort((a, b) => byPeriod(a, b) || byMember(a.member_id, b.member_id));
  const statsOf = (p) => stats.filter((s) => keyOf(s) === keyOf(p));

  /* ---------- 분기 요약 ---------- */
  const summary = [head(['연도', '분기', '이름', '목표(kg)', '시작(kg)', '최저(kg)', '최근(kg)', '변화(kg)', '변화율', '측정 횟수', '벌금 횟수', '벌금(원)', '확인 필요 벌금', '판정 대기', '감량 1위'])];
  const shown = [...new Map(stats.filter(inRange).map((s) => [keyOf(s), { year: s.year, quarter: s.quarter }])).values()];
  for (const p of shown) {
    const group = statsOf(p);
    const rated = group.filter((s) => s.first != null && s.weighed >= 2).map((s) => ({ s, rate: s.last / s.first - 1 }));
    const best = rated.length >= 2 ? rated.reduce((a, b) => (b.rate < a.rate ? b : a)) : null;
    group.forEach((s, i) => {
      const c = box(i === 0 ? 'edge' : 'thin');
      const two = s.first != null && s.weighed >= 2;
      const lead = best && best.s === s && best.rate < 0;
      summary.push([
        c(s.year, { align: 'center' }), c(s.quarter, { align: 'center' }), c(nameOf(s.member_id)),
        c(targetOf.get(`${keyOf(s)}|${s.member_id}`), { fmt: KG }),
        c(s.first, { fmt: KG }), c(s.min, { fmt: KG }), c(s.last, { fmt: KG }),
        c(two ? round2(s.last - s.first) : null, { fmt: DIFF }),
        c(two ? s.last / s.first - 1 : null, { fmt: RATE }),
        c(s.weighed, { fmt: COUNT }), c(s.fines, { fmt: COUNT }), c(s.fines * fineWon, { fmt: WON }),
        c(s.unconfirmed || null, { fmt: COUNT, color: CHECK_INK }), c(s.pending || null, { fmt: COUNT }),
        c(lead ? (current && keyOf(current) === keyOf(p) ? '지금 1위' : '1위') : null, { align: 'center', bold: true }),
      ]);
    });
  }

  /* ---------- 주별 표: 한 줄이 한 주, 한 열이 한 사람 ---------- */
  const people = members.filter((m) => rows.some((r) => r.member_id === m.id));
  const weeks = new Map();
  for (const r of rows) {
    const k = `${keyOf(r)}|${r.week_start}`;
    if (!weeks.has(k)) weeks.set(k, { year: r.year, quarter: r.quarter, week: r.week_start, label: r.measured_on, cells: {} });
    const w = weeks.get(k);
    if (r.measured_on < w.label) w.label = r.measured_on;
    w.cells[r.member_id] = r;
  }
  const measured = new Set(rows.map((r) => r.week_start));
  for (const w of data.restWeeks) {
    const d = day(w.week_start);
    const p = { year: d.getUTCFullYear(), quarter: Math.floor(d.getUTCMonth() / 3) + 1 };
    if (inRange(p) && !measured.has(w.week_start)) weeks.set(`${keyOf(p)}|${w.week_start}`, { ...p, week: w.week_start, label: w.week_start, rest: w });
  }
  const grid = [head(['연도', '분기', '측정일', ...people.map((m) => m.name)])];
  const merges = [];
  let before = '';
  for (const w of [...weeks.values()].sort((a, b) => byPeriod(a, b) || (a.week < b.week ? -1 : 1))) {
    const c = box(keyOf(w) === before ? 'thin' : 'edge');
    before = keyOf(w);
    const lead = [c(w.year, { align: 'center' }), c(w.quarter, { align: 'center' }), c(day(w.label), { align: 'center', fmt: STAMP })];
    if (w.rest) {
      const text = `쉬는 주${w.rest.reason ? ` (${w.rest.reason})` : ''}`;
      grid.push([...lead, ...people.map((_, i) => c(i === 0 ? text : null, { align: 'center', color: '6B7280', fill: 'F3F4F6' }))]);
      if (people.length > 1) merges.push(`${colName(3)}${grid.length}:${colName(2 + people.length)}${grid.length}`);
      continue;
    }
    grid.push([...lead, ...people.map((m) => {
      const r = w.cells[m.id];
      if (!r) return c(null);
      const look = { fill: TINT[r.verdict], color: r.needs_check ? CHECK_INK : undefined, bold: r.needs_check };
      return r.weight_kg != null
        ? c(r.weight_kg, { ...look, fmt: KG })
        : c(labels.verdict[r.verdict] || '', { ...look, align: 'center' });
    })]);
  }

  /* ---------- 기록: 한 줄이 한 사람의 한 주 ---------- */
  const c = box('thin');
  const basis = (r) => {
    if (r.ruling) return r.source === 'import' ? '옮겨 온 기록' : '총무 판정';
    return r.verdict === 'pending' ? null : '규칙대로 자동';
  };
  const list = [head(['측정일', '연도', '분기', '이름', '몸무게(kg)', '걸음수', '판정', '벌금(원)', '그 전까지 분기 최저(kg)', '목표(kg)', '판정 근거', '확인 필요', '메모'])];
  for (const r of rows) {
    list.push([
      c(day(r.measured_on), { align: 'center', fmt: STAMP }), c(r.year, { align: 'center' }), c(r.quarter, { align: 'center' }), c(nameOf(r.member_id)),
      c(r.weight_kg, { fmt: KG }), c(r.steps, { fmt: COUNT }),
      c(labels.verdict[r.verdict] || '', { align: 'center', fill: TINT[r.verdict] }),
      c(r.verdict === 'fine' && !r.needs_check ? fineWon : null, { fmt: WON }),
      c(r.prev_min, { fmt: KG }), c(r.target_kg, { fmt: KG }),
      c(basis(r)), c(r.needs_check ? '확인 필요' : null, { align: 'center', color: CHECK_INK, bold: true }), c(r.note || null, { wrap: true }),
    ]);
  }

  /* ---------- 목표 ---------- */
  const goals = [head(['연도', '분기', '이름', '목표 몸무게(kg)'])];
  for (const t of targets.filter(inRange)) {
    goals.push([c(t.year, { align: 'center' }), c(t.quarter, { align: 'center' }), c(nameOf(t.member_id)), c(Number(t.target_kg), { fmt: KG })]);
  }

  /* ---------- 장부: 벌금은 기록에서 세고, 나머지 돈은 장부 내역에서 더한다 ---------- */
  const periods = new Map();
  for (const x of [...stats, ...data.ledger]) periods.set(keyOf(x), { year: x.year, quarter: x.quarter });
  const book = [head(['연도', '분기', '날짜', '구분', '받는 사람', '내용', '금액(원)', '잔액(원)', '확인 필요'])];
  let balance = 0;
  let started = false;
  let earlier = false;
  let fineCount = 0;
  let fineWaiting = 0;
  for (const p of [...periods.values()].sort(byPeriod)) {
    const group = statsOf(p);
    const fines = sum(group, (s) => s.fines);
    const unconfirmed = sum(group, (s) => s.unconfirmed);
    const entries = data.ledger.filter((e) => keyOf(e) === keyOf(p))
      .sort((a, b) => (a.entry_date === b.entry_date ? 0 : a.entry_date < b.entry_date ? -1 : 1));
    // 넘어온 돈은 그 분기의 맨 앞에, 벌금은 그 다음에, 나머지는 날짜 차례로 적는다.
    const carried = entries.filter((e) => e.kind === 'opening');
    const others = entries.filter((e) => e.kind !== 'opening');
    if (!inRange(p)) {
      if (!started) {
        balance += fines * fineWon + sum(entries, (e) => e.delta_won);
        earlier = true;
      }
      continue;
    }
    let cell = box('edge');
    const push = (cells) => {
      book.push(cells);
      cell = box('thin');
    };
    if (!started && earlier) {
      push([cell(p.year, { align: 'center' }), cell(p.quarter, { align: 'center' }), cell(null), cell('앞 기간 잔액', { align: 'center' }), cell(null),
        cell(`${quarterText(p)} 전까지 쌓인 잔액`), cell(balance, { fmt: WON }), cell(balance, { fmt: WON }), cell(null)]);
    }
    started = true;
    fineCount += fines;
    fineWaiting += unconfirmed;
    const entryRow = (e) => {
      balance += e.delta_won;
      push([cell(e.year, { align: 'center' }), cell(e.quarter, { align: 'center' }), cell(day(e.entry_date), { align: 'center', fmt: STAMP }),
        cell(labels.kind[e.kind] || e.kind, { align: 'center' }), cell(e.member_id ? nameOf(e.member_id) : null), cell(e.memo || null, { wrap: true }),
        cell(e.delta_won, { fmt: WON }), cell(balance, { fmt: WON }),
        cell(e.needs_check ? '확인 필요' : null, { align: 'center', color: CHECK_INK, bold: true })]);
    };
    carried.forEach(entryRow);
    if (fines || unconfirmed) {
      balance += fines * fineWon;
      const who = group.filter((s) => s.fines).map((s) => `${nameOf(s.member_id)} ${s.fines}회`).join(', ');
      const memo = `벌금 ${fines}회${who ? ` (${who})` : ''}${unconfirmed ? `, 확인 필요 ${unconfirmed}회는 넣지 않음` : ''}`;
      push([cell(p.year, { align: 'center' }), cell(p.quarter, { align: 'center' }), cell(null), cell('벌금', { align: 'center' }), cell(null),
        cell(memo, { wrap: true }), cell(fines * fineWon, { fmt: WON }), cell(balance, { fmt: WON }), cell(null)]);
    }
    others.forEach(entryRow);
  }

  /* ---------- 안내 ---------- */
  const now = opts.now;
  const when = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const span = shown.length ? ` (${quarterText(shown[0])}${shown.length > 1 ? ` ~ ${quarterText(shown[shown.length - 1])}` : ''})` : '';
  const label = (v) => ({ v, s: { bold: true } });
  const swatch = (key) => ({ v: labels.verdict[key], s: { fill: TINT[key], align: 'center', border: 'thin' } });
  const guide = [
    [label('모임'), '포동포동'],
    [label('내보낸 때'), when],
    [label('내보낸 사람'), opts.by || ''],
    [label('범위'), `${rangeText(range)}${range.type === 'quarter' ? '' : span}`],
    [label('기록'), `${rows.length.toLocaleString('ko-KR')}건, 회원 ${people.length}명`],
    [label('벌금'), `${fineCount}회 ${wonText(fineCount * fineWon)}${fineWaiting ? ` (확인 필요 ${fineWaiting}회는 넣지 않음)` : ''}`],
    [label('잔액'), `${wonText(balance)} (${range.type === 'all' ? '지금' : `${rangeText(range)} 끝`} 기준)`],
    [],
    [label('시트')],
    ['분기 요약', '분기마다 사람별 시작·최저·최근 몸무게와 벌금 횟수'],
    ['주별 표', '한 줄이 한 주, 한 열이 한 사람. 숫자는 몸무게이고 칸 색으로 판정을 알림'],
    ['기록', '한 줄이 한 사람의 한 주. 필터로 사람이나 분기를 골라 볼 때 씀'],
    ['목표', '분기별 목표 몸무게'],
    ['장부', '벌금과 시상금·지출을 차례로 적고 줄마다 잔액을 냄'],
    [],
    [label('칸 색')],
    [swatch('fine'), `분기 최저보다 높아 벌금 ${wonText(fineWon)}`],
    [swatch('exempt_target'), '분기 최저보다 높지만 목표 몸무게 미만이라 면제'],
    [swatch('exempt_steps'), '분기 최저보다 높지만 한 주 걸음수를 채워 면제'],
    [swatch('baseline'), '분기 첫 측정. 이 몸무게가 기준'],
    [swatch('pending'), '몸무게가 없어 총무 판정을 기다림'],
    [swatch('waived'), '총무가 면제로 정함'],
    [{ v: '빨간 글자', s: { color: CHECK_INK, bold: true, align: 'center', border: 'thin' } }, '총무 확인이 필요한 기록. 벌금이면 확인이 끝날 때까지 금액과 잔액에 넣지 않음'],
  ];

  return [
    { name: '분기 요약', rows: summary, cols: [7, 6, 10, 9, 9, 9, 9, 9, 9, 9, 9, 11, 13, 10, 10], freeze: { rows: 1, cols: 3 }, filter: true, titles: true },
    { name: '주별 표', rows: grid, cols: [7, 6, 12, ...people.map(() => 11)], freeze: { rows: 1, cols: 3 }, merges, titles: true },
    { name: '기록', rows: list, cols: [12, 7, 6, 10, 11, 10, 11, 10, 21, 9, 14, 10, 40], freeze: { rows: 1, cols: 4 }, filter: true, titles: true },
    { name: '목표', rows: goals, cols: [7, 6, 10, 16], freeze: { rows: 1 }, filter: true, titles: true },
    { name: '장부', rows: book, cols: [7, 6, 12, 13, 10, 56, 13, 13, 10], freeze: { rows: 1 }, filter: true, titles: true },
    { name: '안내', rows: guide, cols: [14, 70], portrait: true },
  ];
}

export function exportFile(data, opts) {
  const now = opts.now;
  const part = opts.range.type === 'all' ? '전체' : rangeText(opts.range).replace(/ /g, '');
  return {
    name: `포동포동_${part}_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.xlsx`,
    bytes: makeXlsx(exportSheets(data, opts)),
  };
}
