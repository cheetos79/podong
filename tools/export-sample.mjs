// 가짜 자료로 엑셀 파일을 만들어 본다. 실제 서버에는 닿지 않고, 이름과 숫자는 모두 지어낸 것이다.
// 엑셀 내보내기를 고친 뒤 파일이 제대로 열리는지 볼 때 쓴다.
// 사용: node tools/export-sample.mjs [저장할 폴더]   → 전체 기간, 이번 해, 이번 분기 파일 세 개를 만든다
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDemoApi } from '../js/demo.js';
import { exportFile } from '../js/export.js';

const dir = process.argv[2] || '.';
const api = createDemoApi('admin');
const [members, results, targets, ledger, restWeeks] = await Promise.all([
  api.listMembers(), api.listAllResults(), api.listAllTargets(), api.listLedger(), api.listRestWeeks(),
]);

const now = new Date();
const current = { year: now.getFullYear(), quarter: Math.floor(now.getMonth() / 3) + 1 };
// 화면(js/app.js)이 넘기는 것과 같은 말
const labels = {
  verdict: { baseline: '기준', pass: '통과', exempt_target: '목표 면제', exempt_steps: '걸음수 면제', fine: '벌금', waived: '면제', pending: '판정 대기' },
  kind: { opening: '넘어온 돈', prize: '시상금', expense: '지출', adjust: '조정' },
};

for (const range of [{ type: 'all' }, { type: 'year', year: current.year }, { type: 'quarter', ...current }]) {
  const file = exportFile({ members, results, targets, ledger, restWeeks }, { range, labels, fineWon: 10000, current, now, by: '최네오' });
  const path = join(dir, file.name);
  writeFileSync(path, file.bytes);
  console.log(`${path}  (${file.bytes.length.toLocaleString('ko-KR')}바이트, 기록 ${results.length}건)`);
}
