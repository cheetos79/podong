// 안드로이드 앱 설치 파일(APK) 만들기. Gradle 없이 JDK 와 안드로이드 빌드 도구만 쓴다.
// 사용: node android/build.mjs
// 필요한 환경 변수
//   JAVA_HOME               JDK 17 폴더
//   ANDROID_SDK_ROOT        build-tools/35.0.0 과 platforms/android-35 가 들어 있는 폴더
//   PODONG_KEYSTORE         서명 키 파일(.jks). 저장소에 넣지 않는다.
//   PODONG_KEYSTORE_PASS    서명 키 비밀번호가 한 줄 적힌 파일의 경로
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const need = (name) => {
  const v = process.env[name];
  if (!v) { console.error(`환경 변수 ${name} 가 없습니다.`); process.exit(1); }
  return v;
};
const javaHome = need('JAVA_HOME');
const sdk = need('ANDROID_SDK_ROOT');
const keystore = need('PODONG_KEYSTORE');
const keystorePass = need('PODONG_KEYSTORE_PASS');

const exe = process.platform === 'win32' ? '.exe' : '';
const tools = join(sdk, 'build-tools', process.env.ANDROID_BUILD_TOOLS || '35.0.0');
const androidJar = join(sdk, 'platforms', process.env.ANDROID_PLATFORM || 'android-35', 'android.jar');
const java = join(javaHome, 'bin', `java${exe}`);
const javac = join(javaHome, 'bin', `javac${exe}`);
for (const f of [java, javac, androidJar, join(tools, `aapt2${exe}`), keystore, keystorePass]) {
  if (!existsSync(f)) { console.error(`찾을 수 없습니다: ${f}`); process.exit(1); }
}

function run(label, cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.error || r.status !== 0) {
    console.error(`[실패] ${label}\n${r.error ? r.error.message : out}`);
    process.exit(1);
  }
  console.log(`[완료] ${label}`);
  return out;
}
const filesUnder = (dir, ext) => readdirSync(dir, { recursive: true })
  .map((f) => join(dir, f)).filter((f) => f.endsWith(ext) && statSync(f).isFile());

const manifest = join(here, 'AndroidManifest.xml');
const version = (/android:versionName="([^"]+)"/.exec(readFileSync(manifest, 'utf8')) || [])[1] || '0';
const build = join(here, 'build');
rmSync(build, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'dex']) mkdirSync(join(build, d), { recursive: true });

// 1. 그림·글·색 같은 자원을 묶는다.
run('자원 묶기', join(tools, `aapt2${exe}`), ['compile', '--dir', join(here, 'res'), '-o', join(build, 'res.zip')]);
run('자원 잇기', join(tools, `aapt2${exe}`), ['link', '-o', join(build, 'unsigned.apk'), '-I', androidJar,
  '--manifest', manifest, '--java', join(build, 'gen'), join(build, 'res.zip')]);

// 2. 자바 코드를 안드로이드용 실행 코드(dex)로 바꾼다.
run('자바 번역', javac, ['-source', '8', '-target', '8', '-bootclasspath', androidJar, '-Xlint:-options',
  '-encoding', 'UTF-8', '-d', join(build, 'classes'),
  ...filesUnder(join(here, 'src'), '.java'), ...filesUnder(join(build, 'gen'), '.java')]);
run('dex 만들기', java, ['-cp', join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release',
  '--min-api', '26', '--lib', androidJar, '--output', join(build, 'dex'), ...filesUnder(join(build, 'classes'), '.class')]);

// 3. 실행 코드를 넣고, 줄을 맞추고, 서명한다.
run('dex 넣기', join(tools, `aapt${exe}`), ['add', join(build, 'unsigned.apk'), 'classes.dex'], { cwd: join(build, 'dex') });
run('줄 맞추기', join(tools, `zipalign${exe}`), ['-f', '-p', '4', join(build, 'unsigned.apk'), join(build, 'aligned.apk')]);
const apk = join(build, `podong-${version}.apk`);
const signer = ['-jar', join(tools, 'lib', 'apksigner.jar')];
run('서명', java, [...signer, 'sign', '--ks', keystore, '--ks-pass', `file:${keystorePass}`, '--out', apk, join(build, 'aligned.apk')]);
console.log(run('서명 확인', java, [...signer, 'verify', '--verbose', '--print-certs', apk]));
console.log(run('앱 정보', join(tools, `aapt2${exe}`), ['dump', 'badging', apk]).split('\n').slice(0, 6).join('\n'));

if (process.argv[2]) {
  copyFileSync(apk, process.argv[2]);
  console.log(`복사: ${process.argv[2]}`);
}
console.log(`만든 파일: ${apk} (${statSync(apk).size.toLocaleString('ko-KR')}바이트)`);
