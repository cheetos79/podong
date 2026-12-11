// 서버와 주고받는 일을 한곳에 모은 층. 화면 코드는 이 함수들만 부른다.
// 브라우저와 시험 스크립트(Node)가 같은 코드를 쓴다.

export class ApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

async function functionError(error) {
  // 서버 기능이 4xx/5xx로 답하면 본문의 code를 꺼낸다.
  try {
    const body = await error.context.json();
    if (body && body.code) return new ApiError(body.code);
  } catch (_) { /* 본문이 없으면 아래 일반 오류로 */ }
  return new ApiError('network', error.message);
}

function dbError(error) {
  if (!error) return null;
  const message = error.message || '';
  for (const code of ['last_admin', 'pin_taken', 'bad_pin', 'not_admin']) {
    if (message.includes(code)) return new ApiError(code);
  }
  if (error.code === '23505') return new ApiError('duplicate');
  if (error.code === '23503') return new ApiError('has_records');
  if (error.code === '23514' || error.code === '22003') return new ApiError('bad_value');
  if (error.code === '42501') return new ApiError('not_allowed');
  return new ApiError('db', message);
}

const num = (v) => (v == null ? null : Number(v));
const resultRow = (r) => ({ ...r, weight_kg: num(r.weight_kg), prev_min: num(r.prev_min), target_kg: num(r.target_kg) });

export function createApi(sb) {
  async function callFunction(body) {
    const { data, error } = await sb.functions.invoke('member-api', { body });
    if (error) throw await functionError(error);
    return data;
  }

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw dbError(error);
    return data;
  }

  // 고치거나 지운 줄이 없으면 서버 규칙이 막은 것이다.
  function mustTouch(result) {
    if (result.error) throw dbError(result.error);
    if (!result.data || result.data.length === 0) throw new ApiError('not_allowed');
    return result.data;
  }

  return {
    /* ---------- 로그인 ---------- */
    // 휴대폰 번호 뒷 4자리로 들어온다. 한 번 들어오면 이 기기에 로그인 상태가 남는다.
    async signInWithPin(pin) {
      const data = await callFunction({ action: 'pin_login', pin: String(pin) });
      const { error } = await sb.auth.verifyOtp({ token_hash: data.token_hash, type: 'email' });
      if (error) throw new ApiError('network', error.message);
    },

    async signOut() {
      await sb.auth.signOut();
    },

    async currentUserId() {
      const { data } = await sb.auth.getSession();
      return data.session ? data.session.user.id : null;
    },

    onAuthChange(callback) {
      sb.auth.onAuthStateChange((event) => callback(event));
    },

    /* ---------- 회원 ---------- */
    async me() {
      const uid = await this.currentUserId();
      if (!uid) return null;
      const { data, error } = await sb.from('members').select('*').eq('user_id', uid).maybeSingle();
      if (error) throw dbError(error);
      return data;
    },

    async listMembers() {
      const { data, error } = await sb.from('members').select('*')
        .order('sort_order').order('created_at');
      if (error) throw dbError(error);
      return data;
    },

    // 이름과 번호만 넣으면 바로 쓸 수 있는 회원이 된다(총무).
    async addMember(name, pin) {
      return rpc('add_member_with_pin', { p_name: String(name).trim(), p_pin: String(pin) });
    },

    async setPin(memberId, pin) {
      await rpc('set_member_pin', { p_member: memberId, p_pin: String(pin) });
    },

    async updateMember(id, patch) {
      const { error } = await sb.from('members').update(patch).eq('id', id);
      if (error) throw dbError(error);
    },

    // 한 번도 들어온 적 없는 회원 줄만 지울 수 있다(기록 보존을 위해 서버 규칙이 막는다).
    async deleteMember(id) {
      mustTouch(await sb.from('members').delete().eq('id', id).select('id'));
    },

    async loginFailures() {
      return rpc('login_failures', { p_days: 7 });
    },

    /* ---------- 목표 몸무게 ---------- */
    // 그 분기의 목표 몸무게. { 회원 id: kg } 모양으로 돌려준다.
    async listTargets(year, quarter) {
      const { data, error } = await sb.from('quarter_targets').select('member_id, target_kg')
        .eq('year', year).eq('quarter', quarter);
      if (error) throw dbError(error);
      return Object.fromEntries(data.map((r) => [r.member_id, Number(r.target_kg)]));
    },

    // 모든 분기의 목표 몸무게(엑셀 내보내기용). 한 줄이 한 사람의 한 분기다.
    async listAllTargets() {
      const { data, error } = await sb.from('quarter_targets').select('member_id, year, quarter, target_kg')
        .order('year').order('quarter');
      if (error) throw dbError(error);
      return data.map((r) => ({ ...r, target_kg: Number(r.target_kg) }));
    },

    // 본인은 그 분기에 처음 한 번만 넣을 수 있고, 고치는 것은 총무만 된다(서버 규칙).
    async setTarget(memberId, year, quarter, kg, asAdmin) {
      const row = { member_id: memberId, year, quarter, target_kg: kg };
      const table = sb.from('quarter_targets');
      const { error } = asAdmin ? await table.upsert(row) : await table.insert(row);
      if (error) throw dbError(error);
    },

    /* ---------- 기록과 판정 ---------- */
    // 한 분기의 기록. 판정(verdict)은 서버가 규칙대로 계산해 준다.
    async listResults(year, quarter) {
      const { data, error } = await sb.from('measurement_results').select('*')
        .eq('year', year).eq('quarter', quarter).order('measured_on');
      if (error) throw dbError(error);
      return data.map(resultRow);
    },

    // 모든 분기의 기록(엑셀 내보내기용). 서버가 한 번에 주는 줄 수에 한도가 있어, 전체 줄 수를 받아 두고 다 올 때까지 나눠 받는다.
    async listAllResults() {
      const out = [];
      for (;;) {
        const { data, error, count } = await sb.from('measurement_results').select('*', { count: 'exact' })
          .order('measured_on').order('id').range(out.length, out.length + 999);
        if (error) throw dbError(error);
        out.push(...data);
        if (!data.length || out.length >= (count || 0)) break;
      }
      return out.map(resultRow);
    },

    // 분기별·사람별 요약(벌금 횟수, 시작·마지막·최저 몸무게).
    async listSummary() {
      const { data, error } = await sb.from('quarter_summary').select('*').order('year').order('quarter');
      if (error) throw dbError(error);
      return data.map((r) => ({ ...r, first_kg: num(r.first_kg), last_kg: num(r.last_kg), min_kg: num(r.min_kg) }));
    },

    // id가 있으면 고치고, 없으면 새로 넣는다. 본인은 이번 주 자기 기록만 된다(서버 규칙).
    async saveMeasurement(row) {
      const { id, ...fields } = row;
      const table = sb.from('measurements');
      const result = id
        ? await table.update(fields).eq('id', id).select('id')
        : await table.insert(fields).select('id');
      return mustTouch(result)[0].id;
    },

    async deleteMeasurement(id) {
      mustTouch(await sb.from('measurements').delete().eq('id', id).select('id'));
    },

    // 한 분기에서 판정이 정해져 있는 "확인 필요" 표시를 한꺼번에 푼다(총무).
    async confirmQuarter(year, quarter) {
      const { data, error } = await sb.from('measurements').update({ needs_check: false })
        .eq('year', year).eq('quarter', quarter).eq('needs_check', true).not('ruling', 'is', null).select('id');
      if (error) throw dbError(error);
      return data.length;
    },

    /* ---------- 쉬는 주 ---------- */
    async listRestWeeks() {
      const { data, error } = await sb.from('rest_weeks').select('week_start, reason').order('week_start');
      if (error) throw dbError(error);
      return data;
    },

    async addRestWeek(weekStart, reason) {
      const { error } = await sb.from('rest_weeks').insert({ week_start: weekStart, reason: reason || null });
      if (error) throw dbError(error);
    },

    async removeRestWeek(weekStart) {
      mustTouch(await sb.from('rest_weeks').delete().eq('week_start', weekStart).select('week_start'));
    },

    /* ---------- 장부 ---------- */
    // 벌금 말고 다른 돈(넘어온 잔액, 시상금, 지출, 조정). 벌금은 기록에서 계산한다.
    async listLedger() {
      const { data, error } = await sb.from('ledger_entries').select('*').order('entry_date').order('created_at');
      if (error) throw dbError(error);
      return data;
    },

    async addLedgerEntry(row) {
      const { error } = await sb.from('ledger_entries').insert(row);
      if (error) throw dbError(error);
    },

    async deleteLedgerEntry(id) {
      mustTouch(await sb.from('ledger_entries').delete().eq('id', id).select('id'));
    },

    /* ---------- 사진(체중계, 걸음수 화면) ---------- */
    // 사진을 올리면 서버가 보관하고 숫자를 읽어 준다. kind 는 'weight' 또는 'steps'.
    // 돌려주는 값: { status, value, detail }. status 가 ok·unsure 이면 value 에 읽은 숫자가 있다.
    // 본인은 이번 주 자기 사진만, 총무는 누구 것이든 올릴 수 있다(서버 규칙).
    async submitProof({ memberId, weekStart, kind, blob }) {
      return proofCall({ action: 'submit', member_id: memberId, week_start: weekStart, kind }, blob);
    },

    // 못 읽은 체중계 사진을 90도 돌린 사본(blob)으로 한 번 더 읽게 한다. 보관된 사진은 바뀌지 않는다.
    async rereadProof({ memberId, weekStart, kind, blob }) {
      return proofCall({ action: 'reread', member_id: memberId, week_start: weekStart, kind }, blob);
    },

    async removeProof(memberId, weekStart, kind) {
      await proofCall({ action: 'remove', member_id: memberId, week_start: weekStart, kind });
    },

    // 한 사람의 한 주 사진. 사진을 볼 수 있는 주소(url)는 한 시간 동안만 쓸 수 있다.
    async listProofs(memberId, weekStart) {
      const { data, error } = await sb.from('proof_photos')
        .select('kind, path, read_status, read_value, read_detail, uploaded_at')
        .eq('member_id', memberId).eq('week_start', weekStart);
      if (error) throw dbError(error);
      if (!data.length) return [];
      const signed = await sb.storage.from('proofs').createSignedUrls(data.map((r) => r.path), 3600);
      if (signed.error) throw new ApiError('network', signed.error.message);
      return data.map((r, i) => ({ ...r, read_value: num(r.read_value), url: (signed.data[i] && signed.data[i].signedUrl) || null }));
    },
  };

  async function proofCall(fields, blob) {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.append(key, value);
    if (blob) body.append('image', blob, 'photo.jpg');
    const { data, error } = await sb.functions.invoke('proof-api', { body });
    if (error) throw await functionError(error);
    return data;
  }
}
