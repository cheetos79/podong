// 화면을 살펴볼 때 쓰는 가짜 자료. localhost에서 주소 끝에 ?demo=admin 처럼 붙일 때만 쓰이고
// 실제 서버에는 닿지 않는다. 이름은 모두 지어낸 것이다.
import { ApiError } from './api.js';

export function createDemoApi(mode) {
  let seq = 0;
  const nid = () => `demo-${++seq}`;
  const now = new Date().toISOString();
  const row = (o) => ({
    id: nid(), user_id: null, username: null, role: 'member', status: 'active',
    sort_order: 100, color: null, created_at: now, ...o,
  });

  let members = [
    row({ user_id: 'u1', username: 'hana', name: '김하나', sort_order: 1, color: 'green' }),
    row({ name: '이두리', sort_order: 2, color: 'blue' }),
    row({ user_id: 'u3', username: 'sena', name: '박세나', sort_order: 3, color: 'violet' }),
    row({ user_id: 'u4', username: 'neo', name: '최네오', sort_order: 4, color: 'coral', role: 'admin' }),
    row({ user_id: 'u5', username: 'duri', name: '이두리', status: 'pending' }),
    row({ user_id: 'u6', username: 'daon', name: '정다온', status: 'pending' }),
    row({ user_id: 'u7', username: 'summer', name: '한여름', status: 'inactive' }),
  ];

  const targets = { [members[1].id]: 68.5, [members[2].id]: 77, [members[3].id]: 71 };

  let uid = { out: null, pending: 'u5', member: 'u1', left: 'u7' }[mode];
  if (uid === undefined) uid = 'u4';

  const meRow = () => members.find((m) => m.user_id === uid) || null;
  const needAdmin = () => {
    const me = meRow();
    if (!me || me.role !== 'admin' || me.status !== 'active') throw new ApiError('not_admin');
  };
  const copy = (x) => JSON.parse(JSON.stringify(x));

  return {
    async signUp({ username, name }) {
      if (members.some((m) => m.username === username)) throw new ApiError('username_taken');
      members.push(row({ user_id: `u-${username}`, username, name, status: 'pending' }));
    },
    async signIn(username) {
      const m = members.find((x) => x.username === username);
      if (!m) throw new ApiError('bad_login');
      uid = m.user_id;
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
    async approve(pendingId, linkId) {
      needAdmin();
      const p = members.find((m) => m.id === pendingId && m.status === 'pending');
      if (!p) throw new ApiError('not_pending');
      if (!linkId) { p.status = 'active'; return; }
      const slot = members.find((m) => m.id === linkId && !m.user_id);
      members = members.filter((m) => m.id !== pendingId);
      Object.assign(slot, { user_id: p.user_id, username: p.username, status: 'active' });
    },
    async reject(id) {
      needAdmin();
      members = members.filter((m) => !(m.id === id && m.status === 'pending'));
    },
    async addMember(name) {
      needAdmin();
      members.push(row({ name }));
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
      members = members.filter((x) => x.id !== id);
    },
    async listTargets() { return { ...targets }; },
    async setTarget(memberId, _year, _quarter, kg, asAdmin) {
      if (asAdmin) needAdmin();
      else if (targets[memberId] != null) throw new ApiError('duplicate');
      targets[memberId] = kg;
    },
    async resetPassword() { needAdmin(); },
    async changeMyPassword(_username, current) {
      if (current === 'wrong') throw new ApiError('bad_current_password');
    },
  };
}
