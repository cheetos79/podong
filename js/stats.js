// 분석 화면에 쓰는 계산. 화면(DOM)을 건드리지 않아 Node에서도 그대로 돌릴 수 있다.

const keyOf = (p) => `${p.year}-${p.quarter}`;
const round2 = (n) => Math.round(n * 100) / 100;
const dayNo = (date) => {
  const [y, m, d] = String(date).slice(0, 10).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
};

// 분기 시상자: 분기 첫 몸무게와 마지막 몸무게를 견줘 감소율이 가장 큰 사람.
// 두 번 이상 잰 사람이 둘 이상이고, 실제로 줄었을 때만 정한다.
export function winnerOf(summary, p) {
  const rated = summary
    .filter((s) => keyOf(s) === keyOf(p) && s.first_kg != null && s.weighed >= 2)
    .map((s) => ({ id: s.member_id, rate: s.last_kg / s.first_kg - 1, first: s.first_kg, last: s.last_kg }));
  if (rated.length < 2) return null;
  const best = rated.reduce((a, b) => (b.rate < a.rate ? b : a));
  return best.rate < 0 ? best : null;
}

// 벌금 없이 이어진 가장 긴 구간. 판정 대기와 총무 면제는 세지 않고 넘어간다.
function longestClean(rows) {
  let best = { weeks: 0, from: null, to: null };
  let run = 0;
  let from = null;
  for (const r of rows) {
    if (r.verdict === 'fine') { run = 0; continue; }
    if (r.verdict === 'pending' || r.verdict === 'waived') continue;
    if (run === 0) from = r.measured_on;
    run += 1;
    if (run > best.weeks) best = { weeks: run, from, to: r.measured_on };
  }
  return best;
}

// 벌금이 될 수 있었던 판정만 센다(분기 첫 측정, 총무 면제, 판정 대기, 확인이 필요한 벌금은 뺀다).
function countVerdicts(rows) {
  const v = { pass: 0, exempt_target: 0, exempt_steps: 0, fine: 0 };
  for (const r of rows) {
    if (r.verdict in v && !(r.verdict === 'fine' && r.needs_check)) v[r.verdict] += 1;
  }
  return { ...v, judged: v.pass + v.exempt_target + v.exempt_steps + v.fine };
}

// now: 오늘이 속한 분기. 아직 끝나지 않은 분기는 시상 횟수와 분기 비교에서 뺀다.
export function buildStats({ members, results, summary, ledger, now, fineWon = 10000 }) {
  const sorted = [...results].sort((a, b) => (a.measured_on < b.measured_on ? -1 : a.measured_on > b.measured_on ? 1 : 0));
  const isDone = (p) => p.year < now.year || (p.year === now.year && p.quarter < now.quarter);

  /* ----- 분기별 돈 ----- */
  const byKey = new Map();
  const at = (p) => {
    const k = keyOf(p);
    if (!byKey.has(k)) byKey.set(k, { year: p.year, quarter: p.quarter, fines: 0, unconfirmed: 0, prizeWon: 0, expenseWon: 0 });
    return byKey.get(k);
  };
  for (const s of summary) {
    const q = at(s);
    q.fines += s.fines;
    q.unconfirmed += s.fines_unconfirmed;
  }
  for (const e of ledger) {
    const q = at(e);
    if (e.kind === 'prize') q.prizeWon -= e.delta_won;
    else if (e.kind === 'expense') q.expenseWon -= e.delta_won;
  }
  at(now);
  const quarters = [...byKey.values()]
    .sort((a, b) => a.year - b.year || a.quarter - b.quarter)
    .map((q) => ({ ...q, finesWon: q.fines * fineWon, done: isDone(q), winner: winnerOf(summary, q) }));

  const wins = {};
  for (const q of quarters) {
    if (q.done && q.winner) wins[q.winner.id] = (wins[q.winner.id] || 0) + 1;
  }

  /* ----- 사람별 ----- */
  const people = members.map((m) => {
    const rows = sorted.filter((r) => r.member_id === m.id);
    const points = rows.filter((r) => r.weight_kg != null)
      .map((r) => ({ date: r.measured_on, day: dayNo(r.measured_on), kg: r.weight_kg }));
    if (points.length < 2) return null;
    const first = points[0];
    const last = points[points.length - 1];
    const min = points.reduce((a, b) => (b.kg < a.kg ? b : a));
    const max = points.reduce((a, b) => (b.kg > a.kg ? b : a));
    // 최근 12주: 마지막 기록보다 84일 넘게 앞선 기록 가운데 가장 가까운 것과 견준다.
    const before = [...points].reverse().find((p) => p.day <= last.day - 84);
    const fines = summary.filter((s) => s.member_id === m.id).reduce((sum, s) => sum + s.fines, 0);
    const prizes = ledger.filter((e) => e.kind === 'prize' && e.member_id === m.id);
    const prizeWon = -prizes.reduce((sum, e) => sum + e.delta_won, 0);
    // 모임의 모든 분기를 같은 순서로 둔다. 그 분기에 잰 기록이 없으면 몸무게는 null이다.
    const own = quarters.map((q) => {
      const s = summary.find((x) => x.member_id === m.id && keyOf(x) === keyOf(q));
      const has = !!s && s.first_kg != null;
      const twice = has && s.weighed >= 2;
      const count = s ? s.fines : 0;
      return {
        year: q.year, quarter: q.quarter, done: q.done,
        first: has ? s.first_kg : null, last: has ? s.last_kg : null,
        change: twice ? round2(s.last_kg - s.first_kg) : null,
        rate: twice ? s.last_kg / s.first_kg - 1 : null,
        won: !!q.winner && q.winner.id === m.id,
        fines: count, finesWon: count * fineWon,
        prizeWon: -prizes.filter((e) => keyOf(e) === keyOf(q)).reduce((sum, e) => sum + e.delta_won, 0),
      };
    });
    const lost = own.filter((q) => q.done && q.rate != null && q.rate < 0);
    return {
      id: m.id, points, first, last, min, max,
      change: round2(last.kg - first.kg),
      rate: last.kg / first.kg - 1,
      recent: before ? { kg: round2(last.kg - before.kg), since: before.date } : null,
      clean: longestClean(rows),
      fines, finesWon: fines * fineWon,
      prizeCount: prizes.length, prizeWon,
      net: prizeWon - fines * fineWon,
      wins: wins[m.id] || 0,
      unconfirmed: summary.filter((s) => s.member_id === m.id).reduce((sum, s) => sum + s.fines_unconfirmed, 0),
      verdicts: countVerdicts(rows),
      quarters: own,
      bestQuarter: lost.length ? lost.reduce((a, b) => (b.rate < a.rate ? b : a)) : null,
      rows,
    };
  }).filter(Boolean);

  /* ----- 돈 합계 ----- */
  const sumKind = (kind) => ledger.filter((e) => e.kind === kind).reduce((sum, e) => sum + e.delta_won, 0);
  const countKind = (kind) => ledger.filter((e) => e.kind === kind).length;
  const fines = summary.reduce((sum, s) => sum + s.fines, 0);
  const finesWon = fines * fineWon;
  const prizeWon = -sumKind('prize');
  const money = {
    fines, finesWon,
    unconfirmed: summary.reduce((sum, s) => sum + s.fines_unconfirmed, 0),
    prizeCount: countKind('prize'), prizeWon,
    expenseCount: countKind('expense'), expenseWon: -sumKind('expense'),
    openingWon: sumKind('opening'),
    adjustWon: sumKind('adjust'),
    profit: finesWon - prizeWon,
    balance: finesWon + ledger.reduce((sum, e) => sum + e.delta_won, 0),
  };

  const years = [];
  for (const q of quarters) {
    let y = years.find((x) => x.year === q.year);
    if (!y) { y = { year: q.year, fines: 0, finesWon: 0, prizeWon: 0, expenseWon: 0 }; years.push(y); }
    y.fines += q.fines;
    y.finesWon += q.finesWon;
    y.prizeWon += q.prizeWon;
    y.expenseWon += q.expenseWon;
  }

  /* ----- 판정 횟수와 달별 벌금 ----- */
  const verdicts = countVerdicts(sorted);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, fines: 0, judged: 0 }));
  for (const r of sorted) {
    if (!['pass', 'exempt_target', 'exempt_steps', 'fine'].includes(r.verdict) || (r.verdict === 'fine' && r.needs_check)) continue;
    const mo = months[Number(String(r.measured_on).slice(5, 7)) - 1];
    mo.judged += 1;
    if (r.verdict === 'fine') mo.fines += 1;
  }

  /* ----- 눈에 띄는 점 ----- */
  const pickMin = (list, value) => list.reduce((a, b) => (value(b) < value(a) ? b : a));
  const pickMax = (list, value) => list.reduce((a, b) => (value(b) > value(a) ? b : a));
  const facts = {};
  if (people.length) {
    const top = pickMin(people, (p) => p.rate);
    if (top.rate < 0) facts.topLoss = { id: top.id, kg: top.change, rate: top.rate };
    const recents = people.filter((p) => p.recent);
    if (recents.length) {
      const r = pickMin(recents, (p) => p.recent.kg);
      if (r.recent.kg < 0) facts.recentTop = { id: r.id, kg: r.recent.kg };
    }
    const most = Math.max(...people.map((p) => p.wins));
    if (most > 0) facts.mostWins = { ids: people.filter((p) => p.wins === most).map((p) => p.id), count: most };
    const clean = pickMax(people, (p) => p.clean.weeks);
    if (clean.clean.weeks >= 2) facts.clean = { id: clean.id, ...clean.clean };
  }
  const done = quarters.filter((q) => q.done && summary.some((s) => keyOf(s) === keyOf(q)));
  if (done.length >= 2) {
    const worst = pickMax(done, (q) => q.fines);
    const best = pickMin(done, (q) => q.fines);
    if (worst.fines > best.fines) {
      facts.worst = { year: worst.year, quarter: worst.quarter, fines: worst.fines };
      facts.best = { year: best.year, quarter: best.quarter, fines: best.fines };
    }
  }
  const rated = months.filter((mo) => mo.judged >= 8).map((mo) => ({ ...mo, rate: mo.fines / mo.judged }));
  if (rated.length >= 2) {
    const high = pickMax(rated, (mo) => mo.rate);
    const low = pickMin(rated, (mo) => mo.rate);
    if (high.rate > low.rate) {
      facts.monthHigh = high;
      facts.monthLow = low;
    }
  }

  const weighed = sorted.filter((r) => r.weight_kg != null);
  return {
    span: weighed.length ? {
      from: weighed[0].measured_on,
      to: weighed[weighed.length - 1].measured_on,
      weeks: new Set(weighed.map((r) => r.week_start)).size,
    } : null,
    people,
    group: {
      change: round2(people.reduce((sum, p) => sum + p.change, 0)),
      first: round2(people.reduce((sum, p) => sum + p.first.kg, 0)),
      last: round2(people.reduce((sum, p) => sum + p.last.kg, 0)),
    },
    money, quarters, years, verdicts, months, facts,
  };
}
