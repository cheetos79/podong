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
  if (/last_admin/.test(error.message || '')) return new ApiError('last_admin');
  if (error.code === '23505') return new ApiError('duplicate');
  if (error.code === '42501') return new ApiError('not_allowed');
  return new ApiError('db', error.message);
}

export function createApi(sb, emailDomain) {
  const toEmail = (username) => `${String(username).trim().toLowerCase()}@${emailDomain}`;

  async function callFunction(body) {
    const { data, error } = await sb.functions.invoke('member-api', { body });
    if (error) throw await functionError(error);
    return data;
  }

  return {
    async signUp({ username, password, name }) {
      await callFunction({ action: 'signup', username, password, name });
    },

    async signIn(username, password) {
      const { error } = await sb.auth.signInWithPassword({ email: toEmail(username), password });
      if (error) {
        if (error.status === 400 || /invalid/i.test(error.message)) throw new ApiError('bad_login');
        throw new ApiError('network', error.message);
      }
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

    // 내 회원 정보. 가입만 하고 승인 전이어도 자기 줄은 읽을 수 있다.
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

    async approve(pendingId, linkId) {
      const { error } = await sb.rpc('approve_member', { p_pending: pendingId, p_link: linkId || null });
      if (error) throw dbError(error);
    },

    async reject(memberId) {
      await callFunction({ action: 'reject', member_id: memberId });
    },

    async addMember(name) {
      const { error } = await sb.from('members').insert({
        name: String(name).trim(), status: 'active', role: 'member', approved_at: new Date().toISOString(),
      });
      if (error) throw dbError(error);
    },

    async updateMember(id, patch) {
      const { error } = await sb.from('members').update(patch).eq('id', id);
      if (error) throw dbError(error);
    },

    // 가입한 적 없는 회원 줄만 지울 수 있다(기록 보존을 위해 서버 규칙이 막는다).
    async deleteMember(id) {
      const { data, error } = await sb.from('members').delete().eq('id', id).select('id');
      if (error) throw dbError(error);
      if (!data || data.length === 0) throw new ApiError('not_allowed');
    },

    // 그 분기의 목표 몸무게. { 회원 id: kg } 모양으로 돌려준다.
    async listTargets(year, quarter) {
      const { data, error } = await sb.from('quarter_targets').select('member_id, target_kg')
        .eq('year', year).eq('quarter', quarter);
      if (error) throw dbError(error);
      return Object.fromEntries(data.map((r) => [r.member_id, Number(r.target_kg)]));
    },

    // 본인은 그 분기에 처음 한 번만 넣을 수 있고, 고치는 것은 총무만 된다(서버 규칙).
    async setTarget(memberId, year, quarter, kg, asAdmin) {
      const row = { member_id: memberId, year, quarter, target_kg: kg };
      const table = sb.from('quarter_targets');
      const { error } = asAdmin ? await table.upsert(row) : await table.insert(row);
      if (error) throw dbError(error);
    },

    async resetPassword(memberId, newPassword) {
      await callFunction({ action: 'reset_password', member_id: memberId, new_password: newPassword });
    },

    async changeMyPassword(username, currentPassword, newPassword) {
      const check = await sb.auth.signInWithPassword({ email: toEmail(username), password: currentPassword });
      if (check.error) throw new ApiError('bad_current_password');
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) {
        if (/different|same/i.test(error.message)) throw new ApiError('same_password');
        throw new ApiError('db', error.message);
      }
    },
  };
}
