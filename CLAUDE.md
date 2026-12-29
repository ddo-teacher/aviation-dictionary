# 항공용어사전 작업 규칙

무엇을 만드는지는 `PRD.md`에 있다. 작업 전에 관련된 부분을 먼저 읽는다.

## 꼭 지킬 규칙

1. **한국어로 쉽게 쓴다.** 설명과 커밋 메시지는 한국어로 쓰고, 비전공자가 이해할 수 있게 설명한다.
2. **비공개 정보를 넣지 않는다.** 학교명, 학교 약칭, 로고, 실제 용어 자료, 비밀번호, 학생 입장 코드는 코드·주석·커밋·PR 어디에도 넣지 않는다. 학교를 가리켜야 하면 `우리 학교`라고 쓴다.
3. **빌드 도구 없이 만든다.** 순수 HTML, CSS, JavaScript 모듈만 쓴다. 외부 라이브러리와 글꼴은 CDN이 아니라 저장소에 넣고, 라이선스 파일을 함께 둔다.
4. **자료는 글자로만 넣는다.** 화면에 자료를 넣을 때 `innerHTML`을 쓰지 않고 `textContent`를 쓴다.
5. **검사하고 알려 준다.** 작업을 마치면 `npm test`를 실행하고, 사용자가 직접 확인할 항목을 번호로 알려 준다.

## 폴더

| 위치 | 내용 |
|-|-|
| `docs/` | GitHub Pages로 공개되는 화면. 학생 `index.html`, 교사 `admin.html` |
| `docs/config.js` | 서버 주소 `API_URL`만 둔다. 비어 있으면 예시 용어로 동작한다 |
| `docs/js/` | 학생 화면과 공통: 시작점 `student.js`, 찾기 `find.js`, 검색 `search.js`, 암기 `cards.js`, 복습 간격 계산 `review.js`, 퀴즈 `quiz.js`, 문제 만들기와 채점 `questions.js`, 내 단어장 `mine.js`, 학습 기록 `records.js`, 기록 파일 `backup.js`, 입장·자료 갱신 `session.js`, 새 버전 안내 `update.js`, 분야 상자 크기 `label-size.js`, 홈 화면 안내 `install.js`, 앱 버전 `version.js`, 서버 요청 `api.js`, 기기 저장 `store.js`, 보이는 줄만 그리는 목록 `virtual-list.js` |
| `docs/js/` (교사) | 시작점과 용어 목록 `admin.js`, 수정 칸 `admin-editor.js`, 휴지통·변경 기록·오류 신고 `admin-records.js`, 가져오기 화면 `admin-import.js`, 붙여 넣은 표와 CSV 읽기 `table-text.js`, 열 짝짓기·줄 나누기·나누어 보내기 `import-plan.js`, 항목·분야 `admin-fields.js`, 학교 정보·로고·입장 코드 `admin-school.js`, 로고 줄이기 `logo.js`, 로그인 보관 `teacher.js`, 고칠 때 쓰는 계산 `term-edit.js`, 묻는 창 `ask.js`, 휴대폰·PC 모양 고르기 `mode.js`, 휴대폰 미리보기 `preview.js`(`docs/preview.html`) |
| `docs/js/` (책) | 책 출력 화면 `admin-book.js`, 범위·찾아보기·시험지 계산 `book-plan.js`, 높이를 재서 쪽을 만드는 `book-pages.js`, 학생의 A4 단어장 `mine-print.js`. 모양은 `docs/css/book.css` |
| `docs/sw.js` | 서비스 워커. 학생 화면의 파일만 기기에 저장한다. 앞쪽의 파일 목록은 `npm run offline`이 적는다 |
| `docs/manifest.webmanifest`, `docs/icons/` | 홈 화면에 추가할 때 쓰는 이름과 아이콘. 학교 표시를 넣지 않는다 |
| `docs/vendor/` | 외부 라이브러리와 라이선스. QR 코드를 만드는 `qrcode.js`뿐이다 |
| `docs/js/sample-data.js` | 직접 지은 예시 용어 10개. 실제 자료로 바꾸지 않는다 |
| `server/Server.gs` | 서버 코드. 전역에는 `const App` 하나만 둔다 |
| `loader/Loader.gs` | Apps Script에 붙여 넣는 코드 |
| `tests/` | Node 내장 테스트. 설치할 패키지가 없다 |
| `tools/offline-files.js` | 학생 화면이 부르는 파일을 따라가 `docs/sw.js`에 목록과 지문을 적는다. 교사 화면(`admin.html`, `preview.html`)이 부르는 주소에도 지문을 붙인다 |
| `MANUAL.md` | 교사용 사용 설명서 |

## 알아 둘 점

- **`docs/`의 파일을 고치면 `npm run offline`을 실행하고 `docs/sw.js`, `docs/admin.html`, `docs/preview.html`도 함께 커밋한다.** 빠뜨리면 학생 기기가 새 버전을 알아차리지 못한다. `npm test`가 확인한다. 배포할 때는 `docs/js/version.js`와 `package.json`의 버전을 함께 올린다.
- 교사 화면의 `?v=`와 `importmap`은 `npm run offline`이 적는다. 손으로 고치지 않는다. 브라우저가 10분 동안 예전 파일을 다시 써서 새 화면과 섞이는 일을 막는다.
- `docs/config.js`는 GitHub에서 손으로 고칠 수 있게 목록에 넣지 않았다. 바꾼 주소는 학생이 앱을 두 번째 열 때부터 쓰인다.
- 서비스 워커에는 공개된 화면 파일만 저장한다. 서버 응답, 학교명, 로고, 용어는 IndexedDB(`store.js`)에만 둔다. 교사 화면에는 저장된 파일을 주지 않는다.
- 새 버전이 나와도 화면을 스스로 새로고침하지 않는다. 학생이 버튼을 눌렀을 때만 바꾼다.
- 로컬에서 화면을 확인할 때 이전 파일이 보이면 서비스 워커가 저장한 것이다. 시크릿 창을 쓰거나 `npm run offline`을 다시 실행한다.
- 학습 기록은 용어ID로 기기에만 저장하고 서버로 보내지 않는다. 종류를 늘릴 때는 `records.js`의 `RECORD_KINDS`, `backup.js`의 `READERS`, `store.js`의 `DB_VERSION`을 함께 고친다.
- 교사 기능을 서버에 더할 때는 `requireTeacher_`로 로그인을 확인하고, 용어를 바꾸는 일은 `changeTerms_`와 `writeTerms_` 안에서 한다. 요청 모양은 `Server.gs` 맨 위에 적는다.
- 시트를 직접 고치면 수정번호가 오르지 않는다. 그래서 저장할 때 수정번호와 고치기 전 내용(`before`)을 함께 비교한다.
- 가져오기는 `importStart`로 백업한 뒤에만 `importTerms`를 받는다. 같은 묶음을 다시 보내도 결과가 같아야 한다. 새 용어는 영문·한글용어·분야코드가 모두 같으면 같은 용어로 본다.
- 항목은 항목ID(교사가 더한 것은 `x`로 시작하는 내부 번호)로 잇는다. 항목 이름을 바꿔도 `용어 시트 제목`은 바꾸지 않는다. 항목은 지우지 않고 끄기만 한다.
- 이미 쓰고 있는 시트에 제목을 더할 때는 `sheetPlans_`에 적고 `openTable_`로 연다. 없는 제목만 맨 뒤에 붙는다.
- `Server.gs`는 100KB를 넘으면 캐시에 들어가지 않아 느려진다. 테스트가 크기를 확인한다.
- 용어를 고칠 때는 바뀐 칸에만 쓴다. 꺼진 항목이나 교사가 시트에 더한 열을 지우지 않기 위해서이다.
- 화면은 제목 상자(`--sky`), 이름표 상자(`--label`), 내용 상자(`--card`)로 나눈다. 색은 `common.css`에서만 정하고, 밝은 화면과 어두운 화면의 값을 함께 고친다.
- 목록은 줄 높이가 모두 같아야 한다. 분야코드 길이는 학교마다 다르므로 `label-size.js`가 가장 긴 것에 맞춰 상자 크기를 정한다. `student.css`에서 분야 글자 크기를 바꾸면 이 파일의 값도 함께 고친다.
- 학생 화면의 1rem은 보통일 때 14px이다. 누르는 영역은 px로 48 이상, 입력 칸의 글자는 아이폰이 확대하지 않게 16px 이상으로 둔다.
- 출력물에는 화면 디자인을 넣지 않는다. `book.css`의 색은 화면의 색 이름을 쓰지 않고 직접 적는다. 글꼴(`--font`)만 화면과 함께 쓴다.
- 학생 입장 코드와 교사 비밀번호의 규칙은 `studentCodeProblem_`과 `passwordProblem_`에 있고 새로 정할 때만 검사한다. 테스트의 4자리 코드는 지어낸 것이고, 실제 코드로 바꾸지 않는다.
- 책의 쪽은 브라우저에 맡기지 않고 `book-pages.js`가 높이를 재서 나눈다. 쪽 번호는 표지를 1쪽으로 세어 PDF의 쪽 번호와 같다. `book.css`의 길이는 mm, pt, em으로만 적는다. 화면 설정에 따라 바뀌는 단위를 쓰면 인쇄한 줄바꿈이 달라져 글자가 잘린다.
- `body.is-book`은 다 만든 책이 있을 때만 붙고, 그때만 책이 인쇄된다. 붙이고 떼는 일은 `setPaper`만 한다.
- 인쇄용 로고는 `printLogo`로 로그인한 교사에게만 보낸다. 학생에게 가는 `config`에는 넣지 않는다.
- `mine-print.js`는 출력을 누를 때 `book-pages.js`를 불러온다. 늦게 부르는 파일도 `tools/offline-files.js`가 찾도록, 주소는 `import('./파일.js')`처럼 글자로 적는다.
- `PRD.md`의 코드에는 마크다운 때문에 역슬래시가 더 들어 있다(`CODE\_URL`, `'\\nreturn App;'`). 실제 코드는 `CODE_URL`, `'\nreturn App;'`이다. Loader는 `loader/Loader.gs`를 기준으로 한다.
- 설명서는 네 곳에 있다: `docs/index.html`과 `docs/admin.html`의 `#guide`, `Server.gs`의 `guideRows_`, `MANUAL.md`. 기능이나 버튼 이름을 바꾸면 함께 고친다. 화면에 나오는 이름은 `<b class="ui">`로 적어 `tests/guide.test.js`가 실제로 있는지 확인하게 한다.
- 교사 화면은 HTML 하나에 모양이 둘이다. `mode.js`가 `<html data-mode>`를 `pc`나 `phone`으로 정하고, 휴대폰 모양은 `docs/css/admin-phone.css`에만 적는다. 인쇄에 섞이지 않게 `@media screen` 안에 둔다. 교사 화면을 고치면 두 모양을 모두 확인한다.
- 교사 화면에서 표를 그린 뒤에는 `nameCells`를 부른다. 휴대폰에서 표를 카드로 바꿀 때 칸 이름으로 쓴다.
- `활용설명서` 시트는 비어 있을 때만 채운다. 교사가 더한 글을 덮어쓰지 않기 위해서이다.
- 이미지는 `docs/icons/`에만 두고, `tests/helpers/repo-check.js`의 `ALLOWED_ICONS`에 경로를 적어야 검사를 통과한다. 로고는 허용 목록에 넣지 않는다.
- 학교 이름 검사는 한글 이름 형태만 찾는다. 영문 이름, 약칭, 띄어 쓴 이름, 그림 속 글자는 찾지 못하므로 커밋 전에 직접 확인한다.
- 검사 테스트에 학교 이름 예가 필요하면 지어낸 이름을 조각으로 나누어 쓴다. 붙여 쓰면 테스트 파일이 검사에 걸린다.
