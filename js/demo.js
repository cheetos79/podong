// 화면을 살펴볼 때 쓰는 가짜 자료. localhost에서 주소 끝에 ?demo=admin 처럼 붙일 때만 쓰이고
// 실제 서버에는 닿지 않는다. 이름과 숫자는 모두 지어낸 것이다.
// 들어오는 번호: 아무 4자리나 총무로 들어간다. 0000 은 틀린 번호, 9999 는 잠긴 상태를 보여 준다.
import { ApiError } from './api.js';

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const quarterOf = (d) => ({ year: d.getFullYear(), quarter: Math.floor(d.getMonth() / 3) + 1 });

export function createDemoApi(mode) {
  let seq = 0;
  const nid = () => `demo-${++seq}`;
  const now = new Date();
  const stamp = now.toISOString();
  const row = (o) => ({
    id: nid(), user_id: null, username: null, role: 'member', status: 'active',
    sort_order: 100, color: null, created_at: stamp, pin_set_at: stamp, ...o,
  });

  let members = [
    row({ user_id: 'u1', name: '김하나', sort_order: 1, color: 'green' }),
    row({ name: '이두리', sort_order: 2, color: 'blue' }),
    row({ user_id: 'u3', name: '박세나', sort_order: 3, color: 'violet' }),
    row({ user_id: 'u4', name: '최네오', sort_order: 4, color: 'coral', role: 'admin' }),
    row({ user_id: 'u7', name: '한여름', status: 'inactive', sort_order: 9 }),
  ];
  const [hana, duri, sena, neo] = members;

  const monday = mondayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const here = quarterOf(monday);
  const prev = here.quarter === 1 ? { year: here.year - 1, quarter: 4 } : { year: here.year, quarter: here.quarter - 1 };
  const key = (p) => `${p.year}-${p.quarter}`;

  const targets = {
    [key(here)]: { [duri.id]: 68.5, [sena.id]: 77, [neo.id]: 71 },
    [key(prev)]: { [hana.id]: 62, [duri.id]: 68.5, [sena.id]: 77, [neo.id]: 71 },
  };

  // 최근 20주의 기록. 이번 주는 두 사람만 넣은 상태로 둔다.
  // 주소 끝에 &weeks=150 처럼 붙이면 그만큼 긴 기록을 만든다(분석 화면을 살펴볼 때).
  const asked = typeof location === 'undefined' ? 0 : Number(new URLSearchParams(location.search).get('weeks'));
  const weeks = Math.min(170, Math.max(19, Math.floor(asked) || 19));
  const drift = (w, mi) => (weeks > 19 ? Math.sin(w / (9 + mi * 4) + mi) * (0.6 + mi * 0.9) : 0);
  const base = { [hana.id]: 62.4, [duri.id]: 69.2, [sena.id]: 78.1, [neo.id]: 71.6 };
  const wave = [0, -0.3, 0.2, -0.5, 0.4, -0.2, 0.1, -0.6, 0.3, -0.1, 0.5, -0.4, 0.2, 0, -0.3, 0.6, -0.2, 0.1, -0.5, 0.3];
  let measurements = [];
  const put = (m, weeksAgo, o = {}) => {
    const d = addDays(monday, -7 * weeksAgo);
    measurements.push({
      id: nid(), member_id: m.id, measured_on: iso(d), week_start: iso(d), ...quarterOf(d),
      weight_kg: null, steps: null, ruling: null, note: null, source: 'app', needs_check: false, ...o,
    });
  };
  [hana, duri, sena, neo].forEach((m, mi) => {
    for (let w = weeks; w >= 1; w -= 1) {
      if (w === 4 && m === duri) continue;                       // 한 칸 비어 있는 주
      const weight = Math.round((base[m.id] + wave[(w + mi * 3) % wave.length] + w * 0.04 + drift(w, mi)) * 100) / 100;
      const o = { weight_kg: weight };
      if (m === sena && w % 5 === 2) o.steps = 104000;            // 걸음수 면제
      if (m === neo && w === 3) Object.assign(o, { weight_kg: null, ruling: 'fine', note: '측정을 잊음', source: 'admin' });
      if (m === hana && w === 2) Object.assign(o, { needs_check: true, ruling: 'fine', note: '본인 말로는 벌금' });
      if (m === duri && w === 6) Object.assign(o, { weight_kg: null });   // 판정 대기
      put(m, w, o);
    }
  });
  put(hana, 0, { weight_kg: 62.1 });
  put(sena, 0, { weight_kg: 78.9 });

  let restWeeks = [{ week_start: iso(addDays(monday, 7)), reason: '합의로 쉼' }];

  let ledger = [
    { id: nid(), entry_date: iso(addDays(monday, -7 * 30)), ...prev, kind: 'opening', member_id: null, delta_won: 200000, memo: '지난해에서 넘어온 돈', needs_check: false },
    { id: nid(), entry_date: iso(addDays(monday, -7 * 12)), ...prev, kind: 'prize', member_id: sena.id, delta_won: -100000, memo: '감량 1위', needs_check: false },
    { id: nid(), entry_date: iso(addDays(monday, -7 * 12)), ...prev, kind: 'expense', member_id: null, delta_won: -38000, memo: '분기 모임 간식', needs_check: true },
  ];

  // 올려 둔 사진. 가짜 화면에서는 숫자만 그린 그림을 사진 대신 쓴다.
  // 주소 끝에 &read=unsure 처럼 붙이면 그 읽기 결과를 볼 수 있다(ok, unsure, unreadable, wrong_kind, no_reader, error).
  // &read=turned 는 처음에는 못 읽고, 돌려서 다시 읽었을 때 읽히는 경우다.
  const picture = (text) => `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#d9dde3"/><rect x="50" y="88" width="140" height="64" rx="12" fill="#17181a"/><text x="120" y="132" text-anchor="middle" font-family="monospace" font-size="34" font-weight="700" fill="#fff">${text}</text></svg>`)}`;
  const proofKey = (memberId, week, kind) => `${memberId}|${week}|${kind}`;
  const proofs = new Map();
  const seedProof = (m, weeksAgo, kind, value, o = {}) => {
    const week = iso(addDays(monday, -7 * weeksAgo));
    proofs.set(proofKey(m.id, week, kind), {
      kind, path: `${m.id}/${week}-${kind}.jpg`, read_status: 'ok', read_value: value, read_detail: { confidence: 'high', note: '' },
      uploaded_at: stamp, url: picture(kind === 'weight' ? value : value.toLocaleString('ko-KR')), ...o,
    });
  };
  seedProof(hana, 0, 'weight', 62.1);
  seedProof(sena, 0, 'weight', 78.4);                              // 기록(78.9)과 다르게 읽힌 사진
  seedProof(sena, 2, 'weight', measurements.find((r) => r.member_id === sena.id && r.week_start === iso(addDays(monday, -14))).weight_kg);
  seedProof(sena, 2, 'steps', 104000);
  const forced = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('read');

  let failures = 3;
  let uid = { out: null, member: 'u1', left: 'u7' }[mode];
  if (uid === undefined) uid = 'u4';

  const meRow = () => members.find((m) => m.user_id === uid) || null;
  const needActive = () => {
    const me = meRow();
    if (!me || me.status !== 'active') throw new ApiError('not_allowed');
    return me;
  };
  const needAdmin = () => {
    const me = meRow();
    if (!me || me.role !== 'admin' || me.status !== 'active') throw new ApiError('not_admin');
    return me;
  };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const pins = new Set();
  const checkPin = (pin) => {
    if (!/^[0-9]{4}$/.test(pin)) throw new ApiError('bad_pin');
    if (pins.has(pin)) throw new ApiError('pin_taken');
  };

  // 서버의 판정 규칙을 그대로 옮긴 것(가짜 자료용).
  function judged(p) {
    const out = [];
    const rows = measurements.filter((r) => r.year === p.year && r.quarter === p.quarter)
      .sort((a, b) => (a.measured_on < b.measured_on ? -1 : 1));
    const min = {};
    for (const r of rows) {
      const prevMin = min[r.member_id] ?? null;
      const target = (targets[key(p)] || {})[r.member_id] ?? null;
      const limit = r.measured_on >= '2026-06-15' ? 100000 : 80000;
      let verdict;
      if (r.ruling) verdict = r.ruling;
      else if (r.weight_kg == null) verdict = 'pending';
      else if (prevMin == null) verdict = 'baseline';
      else if (r.weight_kg <= prevMin) verdict = 'pass';
      else if (target != null && r.weight_kg < target) verdict = 'exempt_target';
      else if (r.steps != null && r.steps >= limit) verdict = 'exempt_steps';
      else verdict = 'fine';
      out.push({ ...r, prev_min: prevMin, target_kg: target, verdict });
      if (r.weight_kg != null) min[r.member_id] = prevMin == null ? r.weight_kg : Math.min(prevMin, r.weight_kg);
    }
    return out;
  }

  return {
    async signInWithPin(pin) {
      if (pin === '9999') throw new ApiError('locked');
      if (pin === '0000' || !/^[0-9]{4}$/.test(String(pin))) { failures += 1; throw new ApiError('bad_pin'); }
      uid = 'u4';
    },
    async signOut() { uid = null; },
    async currentUserId() { return uid; },
    onAuthChange() {},
    async me() { return copy(meRow()); },
    async listMembers() {
      const me = meRow();
      if (!me) throw new ApiError('not_allowed');
      const visible = me.status === 'active' ? members : [me];
      return copy([...visible].sort((a, b) => a.sort_order - b.sort_order));
    },
    async addMember(name, pin) {
      needAdmin();
      checkPin(pin);
      pins.add(pin);
      members.push(row({ name }));
    },
    async setPin(id, pin) {
      needAdmin();
      checkPin(pin);
      pins.add(pin);
      members.find((m) => m.id === id).pin_set_at = new Date().toISOString();
    },
    async updateMember(id, patch) {
      needAdmin();
      const m = members.find((x) => x.id === id);
      const losesAdmin = m.role === 'admin' && m.status === 'active'
        && ((patch.role && patch.role !== 'admin') || (patch.status && patch.status !== 'active'));
      const others = members.some((x) => x.id !== id && x.role === 'admin' && x.status === 'active');
      if (losesAdmin && !others) throw new ApiError('last_admin');
      Object.assign(m, patch);
    },
    async deleteMember(id) {
      needAdmin();
      const m = members.find((x) => x.id === id);
      if (!m || m.user_id) throw new ApiError('not_allowed');
      if (measurements.some((r) => r.member_id === id)) throw new ApiError('has_records');
      members = members.filter((x) => x.id !== id);
    },
    async loginFailures() { needAdmin(); return failures; },

    async listTargets(year, quarter) { needActive(); return { ...(targets[key({ year, quarter })] || {}) }; },
    async listAllTargets() {
      needActive();
      return Object.entries(targets).flatMap(([k, kgs]) => {
        const [year, quarter] = k.split('-').map(Number);
        return Object.entries(kgs).map(([member_id, target_kg]) => ({ member_id, year, quarter, target_kg }));
      });
    },
    async setTarget(memberId, year, quarter, kg, asAdmin) {
      const k = key({ year, quarter });
      targets[k] = targets[k] || {};
      if (asAdmin) needAdmin();
      else if (targets[k][memberId] != null) throw new ApiError('duplicate');
      targets[k][memberId] = kg;
    },

    async listResults(year, quarter) { needActive(); return copy(judged({ year, quarter })); },
    async listAllResults() {
      needActive();
      const periods = new Map(measurements.map((r) => [key(r), { year: r.year, quarter: r.quarter }]));
      return copy([...periods.values()].flatMap((p) => judged(p)));
    },
    async listSummary() {
      needActive();
      const out = [];
      const periods = new Map(measurements.map((r) => [key(r), { year: r.year, quarter: r.quarter }]));
      for (const p of periods.values()) {
        const rows = judged(p);
        for (const id of new Set(rows.map((r) => r.member_id))) {
          const mine = rows.filter((r) => r.member_id === id);
          const weighed = mine.filter((r) => r.weight_kg != null);
          out.push({
            ...p, member_id: id,
            fines: mine.filter((r) => r.verdict === 'fine' && !r.needs_check).length,
            fines_unconfirmed: mine.filter((r) => r.verdict === 'fine' && r.needs_check).length,
            to_check: mine.filter((r) => r.needs_check).length,
            pending: mine.filter((r) => r.verdict === 'pending').length,
            weighed: weighed.length,
            first_kg: weighed.length ? weighed[0].weight_kg : null,
            last_kg: weighed.length ? weighed[weighed.length - 1].weight_kg : null,
            min_kg: weighed.length ? Math.min(...weighed.map((r) => r.weight_kg)) : null,
          });
        }
      }
      return out.sort((a, b) => a.year - b.year || a.quarter - b.quarter);
    },
    async saveMeasurement(input) {
      const me = needActive();
      const admin = me.role === 'admin';
      const { id, ...fields } = input;
      const thisWeek = iso(monday);
      if (id) {
        const r = measurements.find((x) => x.id === id);
        if (!r || (!admin && !(r.member_id === me.id && r.week_start === thisWeek))) throw new ApiError('not_allowed');
        const allowed = admin ? fields : { weight_kg: fields.weight_kg, steps: fields.steps };
        Object.assign(r, allowed);
        if (allowed.measured_on) r.week_start = iso(mondayOf(parse(allowed.measured_on)));
        return id;
      }
      const week = iso(mondayOf(parse(fields.measured_on)));
      if (!admin && (fields.member_id !== me.id || week !== thisWeek)) throw new ApiError('not_allowed');
      if (measurements.some((r) => r.member_id === fields.member_id && r.week_start === week)) throw new ApiError('duplicate');
      const created = {
        id: nid(), weight_kg: null, steps: null, ruling: null, note: null, needs_check: false,
        source: admin ? 'admin' : 'app', ...quarterOf(parse(fields.measured_on)), ...fields, week_start: week,
      };
      if (!admin) Object.assign(created, { ruling: null, needs_check: false });
      measurements.push(created);
      return created.id;
    },
    async deleteMeasurement(id) {
      needAdmin();
      measurements = measurements.filter((r) => r.id !== id);
    },
    async confirmQuarter(year, quarter) {
      needAdmin();
      const rows = measurements.filter((r) => r.year === year && r.quarter === quarter && r.needs_check && r.ruling);
      rows.forEach((r) => { r.needs_check = false; });
      return rows.length;
    },

    async listRestWeeks() { needActive(); return copy([...restWeeks].sort((a, b) => (a.week_start < b.week_start ? -1 : 1))); },
    async addRestWeek(weekStart, reason) {
      needAdmin();
      if (restWeeks.some((w) => w.week_start === weekStart)) throw new ApiError('duplicate');
      restWeeks.push({ week_start: weekStart, reason: reason || null });
    },
    async removeRestWeek(weekStart) {
      needAdmin();
      restWeeks = restWeeks.filter((w) => w.week_start !== weekStart);
    },

    async listLedger() { needActive(); return copy(ledger); },
    async addLedgerEntry(entry) {
      needAdmin();
      ledger.push({ id: nid(), needs_check: false, ...entry });
    },
    async deleteLedgerEntry(id) {
      needAdmin();
      ledger = ledger.filter((e) => e.id !== id);
    },

    async submitProof({ memberId, weekStart, kind, blob }) {
      const me = needActive();
      if (me.role !== 'admin' && (memberId !== me.id || weekStart !== iso(monday))) throw new ApiError('not_allowed');
      await new Promise((resolve) => setTimeout(resolve, 900));
      const status = forced === 'turned' ? 'unreadable' : (forced || 'ok');
      const value = ['ok', 'unsure'].includes(status) ? (kind === 'weight' ? 71.3 : 104230) : null;
      const detail = {
        ok: { confidence: 'high', note: '' },
        unsure: kind === 'steps' ? { confidence: 'high', note: '', reason: 'range', range: '11.02~11.08' } : { confidence: 'medium', note: '마지막 자리가 흐립니다.' },
        wrong_kind: { reason: kind === 'steps' ? 'not_week' : 'not_scale' },
      }[status] || {};
      proofs.set(proofKey(memberId, weekStart, kind), {
        kind, path: `${memberId}/${weekStart}-${kind}.jpg`, read_status: status, read_value: value, read_detail: detail,
        uploaded_at: new Date().toISOString(), url: URL.createObjectURL(blob),
      });
      return { status, value, detail };
    },
    // 돌려서 다시 읽기. 가짜 화면에서는 &read=turned 일 때만 숫자가 읽힌다.
    async rereadProof({ memberId, weekStart, kind }) {
      needActive();
      await new Promise((resolve) => setTimeout(resolve, 900));
      const kept = proofs.get(proofKey(memberId, weekStart, kind));
      if (!kept || forced !== 'turned') return { status: 'unreadable', value: null, detail: {} };
      Object.assign(kept, { read_status: 'ok', read_value: 71.3, read_detail: { confidence: 'high', note: '', turned: true } });
      return { status: kept.read_status, value: kept.read_value, detail: kept.read_detail };
    },
    async removeProof(memberId, weekStart, kind) {
      needActive();
      proofs.delete(proofKey(memberId, weekStart, kind));
    },
    async listProofs(memberId, weekStart) {
      needActive();
      return ['weight', 'steps'].map((kind) => proofs.get(proofKey(memberId, weekStart, kind))).filter(Boolean).map((p) => ({ ...p }));
    },
  };
}
