# 포동포동

월요일마다 몸무게를 재는 모임의 웹 서비스. 빌드 과정 없이 정적 파일만으로 돌아가고, 서버는 Supabase(로그인, DB, 서버 기능)를 쓴다.

## 구성

- `index.html`, `css/app.css`, `js/app.js`: 화면
- `js/api.js`: 서버와 주고받는 함수 모음(화면과 시험 스크립트가 같이 씀)
- `js/config.js`: 서버 주소와 공개용 키
- `js/demo.js`: 화면만 살펴볼 때 쓰는 가짜 자료(localhost 전용)
- `js/vendor/supabase.js`: @supabase/supabase-js 2.120.0 묶음 파일
- `supabase/functions/member-api`: 가입 신청, 가입 거절, 비밀번호 다시 정하기
- `supabase/migrations`: DB 구조와 접근 규칙
- `tools/smoke.mjs`: 서버 연결 시험, `tools/make_icons.py`: 앱 아이콘 만들기

## 내 PC에서 보기

```
python -m http.server 8791 --bind 127.0.0.1
```

- `http://localhost:8791/` 실제 서버에 연결된 화면
- `http://localhost:8791/?demo=admin` 가짜 자료로 화면만 보기(`admin`, `member`, `pending`, `left`, `out`)

## 1단계 범위

아이디·비밀번호 가입, 총무 승인, 회원 추가·빼기, 총무 지정, 비밀번호 다시 정하기.
몸무게 기록·판정·장부(2단계), 채팅(3단계), 분석(4단계), 안드로이드 앱(5단계)은 이어서 만든다.

## 지키는 것

- 몸무게는 민감한 개인 정보다. 승인된 회원만 읽을 수 있게 서버 접근 규칙(RLS)으로 막는다.
- 실제 회원 이름은 코드에 넣지 않는다(DB에만 둔다).
