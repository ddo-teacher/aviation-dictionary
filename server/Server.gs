// Server.gs - 항공용어사전 서버. Loader가 이 글을 읽어 실행하므로 전역에는 App 하나만 둔다.
//
// 화면에서 보내는 방법: 주소로 POST, 본문은 text/plain으로 적은 JSON
//   { action: 'enter', code }                  → { ok, studentKey }
//   { action: 'login', password, name }        → { ok, teacherKey, name, expiresAt }
//   { action: 'logout', teacherKey }           → { ok }
//   { action: 'dataVersion', studentKey 또는 teacherKey } → { ok, version }
//   { action: 'config',      studentKey 또는 teacherKey } → { ok, version, school, fields, categories }
//   { action: 'terms',       studentKey 또는 teacherKey } → { ok, version, fields: [제목], rows: [[값]] }
//   { action: 'report', studentKey, termId, text } → { ok }
// 아래는 로그인한 교사만 쓴다. 용어 하나는 { id, en, ko, …, revision(수정번호), updatedAt(수정일시) } 모양이다.
//   { action: 'teacherData', teacherKey }      → { ok, version, school, fields, categories, editFields, fieldSettings, terms: { fields, rows } }
//   { action: 'saveTerm', teacherKey, id, revision, before, values, allowDuplicate, revert } → { ok, version, term }
//       id가 없으면 새 용어. values는 바꿀 항목만, before는 고치기 전에 보던 내용. revert는 기록에 '되돌리기'로 남긴다.
//   { action: 'deleteTerm', teacherKey, id, revision, before } → { ok, version }
//   { action: 'trash', teacherKey }            → { ok, items: [{ id, en, ko, deletedAt, name }] }
//   { action: 'restoreTerm', teacherKey, id }  → { ok, version, term }
//   { action: 'history', teacherKey, termId, count } → { ok, items: [{ time, name, work, termId, field, title, before, after }], more }
//   { action: 'importStart', teacherKey, importId, categories: [{ code, name, color }] } → { ok, version, backup }
//       시트를 백업하고 새 분야를 더한다. importId는 화면이 정한 번호이며, 이어서 할 때는 같은 번호를 보낸다.
//   { action: 'importTerms', teacherKey, importId, rows: [{ id, before, values }] } → { ok, version, results: [{ status, id, message }] }
//       한 번에 500줄까지. id가 없으면 새 용어, 있으면 덮어쓰기. 빈 값은 지금 내용을 지우지 않는다. status는
//       added(추가), updated(고침), same(이미 같은 용어), conflict(그 사이 바뀜), gone(없어진 용어), invalid(message에 까닭)
//   { action: 'saveFields', teacherKey, before, fields: [항목] }         → { ok, version }  before는 받은 fieldSettings
//   { action: 'saveCategories', teacherKey, before, categories: [{ from, code, name, color }] } → { ok, version }  from은 고치기 전 코드
//   { action: 'saveSchool', teacherKey, before, values: { name, title, year } } → { ok, version }
//   { action: 'saveLogo', teacherKey, logo: { screen, print } 또는 null } → { ok, version }  그림은 { type, data(base64) }
//   { action: 'printLogo', teacherKey }        → { ok, logo }  책 표지에 넣을 인쇄용 로고(data URI). 없으면 빈 글자
//   { action: 'saveStudentCode', teacherKey, code } → { ok }
//   { action: 'reports', teacherKey, all }     → { ok, items: [{ row, time, termId, en, text, status, done }], total }
//   { action: 'markReport', teacherKey, row, time, termId, text, done } → { ok }
// 실패하면 { ok: false, error: '영문 이름', message: '안내 글' }. 기다려야 하면 retryAfter(초)도 보낸다.
//   not_ready, code_not_set, password_not_set, wrong_code, wrong_password,
//   invalid_key(입장 열쇠나 로그인이 유효하지 않음), too_many, busy, bad_request, server_error,
//   not_found(없는 용어), invalid_term(fields에 항목별 안내), duplicate(duplicates에 같은 용어),
//   conflict(그 사이 바뀜. 용어이면 current에 지금 내용, changedBy에 고친 사람),
//   invalid_setting(설정에 넣을 수 없는 값), backup_failed(백업을 못 해 시작하지 않음)
//
// 이름이 _로 끝나는 것은 이 파일 안에서만 쓴다.
const App = {
  VERSION: '0.6.0',

  // ── 정해 둔 값 ──────────────────────────────────────────

  HASH_ROUNDS_: 1000, // 비밀번호를 섞어 변환하는 횟수. 저장된 값에도 함께 적어 나중에 늘릴 수 있다.
  MAX_SECRET_LENGTH_: 100,
  SESSION_SECONDS_: 2 * 60 * 60,
  ENTER_FAILS_PER_MINUTE_: 60,
  REPORTS_PER_DAY_: 200,
  REPORT_LENGTH_: 200,
  CACHE_SECONDS_: 21600, // CacheService가 허용하는 가장 긴 시간(6시간)
  CACHE_PART_BYTES_: 90000, // 한 칸 한도 100KB보다 조금 작게 잡는다.
  LOGO_MAX_BYTES_: 1024 * 1024,
  BACKUPS_TO_KEEP_: 8,
  LOGS_TO_KEEP_: 5000,
  TERM_TEXT_LENGTH_: 5000, // 항목 하나에 적을 수 있는 글자 수
  CELL_LENGTH_: 49000, // 시트 한 칸의 한도 50,000자보다 조금 작게 잡는다.
  BACKUP_NAME_: '항공용어사전 백업',
  IMPORT_BACKUP_NAME_: '항공용어사전 가져오기 전 백업', // 매주 하는 백업과 따로 센다.
  GUIDE_NAME_: '활용설명서',
  LOGO_NAME_: '항공용어사전 로고',
  PRINT_LOGO_MAX_BYTES_: 8 * 1024 * 1024,
  IMPORT_ROWS_: 500,
  REPORTS_TO_SHOW_: 300,
  REPORT_DONE_: '처리 완료',
  FIELD_TYPES_: ['짧은 글', '긴 글', '선택', '숫자', '그림 주소', '관련 용어'],
  MAX_FIELDS_: 40,

  // [항목ID, 이름, 종류, 목록, 상세, 책, 검색]. 항목ID는 바꾸지 않는다.
  BASIC_FIELDS_: [
    ['en', '영문', '짧은 글', true, true, true, true],
    ['ko', '한글용어', '짧은 글', true, true, true, true],
    ['abbr', '약어', '짧은 글', true, true, true, true],
    ['description', '해설', '긴 글', false, true, true, true],
    ['category', '분야', '선택', true, true, true, false],
    ['categoryCode', '분야코드', '선택', false, true, false, false],
  ],
  EXTRA_FIELDS_: [
    ['pronunciation', '한글 발음', '짧은 글', false, true, false, false],
    ['example', '예문', '긴 글', false, true, false, false],
    ['related', '관련 용어', '관련 용어', false, true, false, false],
    ['importance', '중요도', '숫자', false, true, false, false],
    ['image', '그림 주소', '그림 주소', false, true, false, false],
    ['source', '출처', '짧은 글', false, true, false, false],
  ],

  // 처음 설정에서 만들 시트. 첫 줄은 제목이다.
  sheetPlans_() {
    const all = App.BASIC_FIELDS_.concat(App.EXTRA_FIELDS_);
    const names = all.map((f) => f[1]);
    const fieldRows = all.map(([id, name, type, ...show], i) =>
      [id, name, name, type, i + 1, i < App.BASIC_FIELDS_.length, ...show, '']);
    return [
      ['용어', [['용어ID', ...names, '수정일시', '수정번호']]],
      ['분야', [['분야코드', '분야', '표시 색', '순서']]],
      // '항목 이름'은 화면에 보이는 이름, '용어 시트 제목'은 자료가 들어 있는 열의 제목이다.
      // 둘을 나누어 두어 항목 이름을 바꿔도 자료가 끊기지 않는다.
      ['항목설정', [
        ['항목ID', '항목 이름', '용어 시트 제목', '종류', '순서', '사용', '목록', '상세', '책', '검색', '선택지'],
        ...fieldRows,
      ]],
      ['설정', [
        ['이름', '값'], ['학교명', ''], ['사전 이름', '항공용어사전'], ['발행 연도', ''], ['로고 파일 번호', ''],
        ['인쇄용 로고 파일 번호', ''],
      ]],
      ['휴지통', [['용어ID', '영문', '한글용어', '용어 내용', '삭제일시', '작업자']]],
      ['변경기록', [['일시', '작업자', '작업', '용어ID', '항목', '이전 값', '새 값']]],
      ['오류신고', [['신고일시', '용어ID', '영문', '의견', '처리 상태']]],
    ];
  },

  // ── 시트 메뉴와 자동 실행 ────────────────────────────────

  // 없는 시트만 만든다. 글자가 하나라도 있는 시트는 건드리지 않는다.
  setup() {
    App.withLock_(30000, () => {
      const book = SpreadsheetApp.getActive();
      let changed = false;
      for (const [name, rows] of App.sheetPlans_()) {
        const sheet = book.getSheetByName(name) || book.insertSheet(name);
        if (sheet.getLastRow() > 0) continue;
        App.writeRows_(sheet, 1, 1, rows);
        sheet.setFrozenRows(1);
        if (name === '항목설정') sheet.getRange(2, 6, rows.length - 1, 5).insertCheckboxes();
        changed = true;
      }
      if (changed) App.bumpVersion_();
      App.writeGuide_(book);
    });
  },

  // 맨 앞의 빈 '시트1'에 설명서를 적는다. 시트1에 글자가 있으면 그대로 두고 새 시트를 만든다.
  // 이미 있는 설명서도 고치지 않는다. 새로 받으려면 설명서 시트를 지우고 처음 설정을 다시 누른다.
  writeGuide_(book) {
    let sheet = book.getSheetByName(App.GUIDE_NAME_);
    if (!sheet) {
      const empty = ['시트1', 'Sheet1'].map((name) => book.getSheetByName(name)).find((s) => s && s.getLastRow() === 0);
      sheet = empty ? empty.setName(App.GUIDE_NAME_) : book.insertSheet(App.GUIDE_NAME_, 0);
    }
    if (sheet.getLastRow() > 0) return;
    const rows = App.guideRows_();
    App.writeRows_(sheet, 1, 1, rows.map(([, ...cells]) => [cells[0], cells[1] || '', cells[2] || '']));
    sheet.getRange(1, 1, rows.length, 3).setWrap(true).setVerticalAlignment('middle').setFontSize(11);
    [230, 460, 380].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
    const heights = { title: 52, text: 46, part: 36 }; // 합친 칸은 줄 높이가 저절로 늘지 않는다.
    rows.forEach(([kind], i) => {
      if (heights[kind]) sheet.setRowHeight(i + 1, heights[kind]);
      const line = sheet.getRange(i + 1, 1, 1, 3);
      if (kind === 'title') line.merge().setFontSize(20).setFontWeight('bold').setBackground('#EFF6FF');
      if (kind === 'text') line.merge();
      if (kind === 'part') line.merge().setFontSize(14).setFontWeight('bold').setBackground('#2C66B0').setFontColor('#FFFFFF');
      if (kind === 'head') line.setFontWeight('bold').setBackground('#FFFFEE');
      if (kind === 'head' || kind === 'row') line.setBorder(true, true, true, true, true, true, '#C2C2C2', null);
      if (kind === 'row') sheet.getRange(i + 1, 1).setFontWeight('bold');
    });
  },

  // [종류, 첫째 칸, 둘째 칸, 셋째 칸]. title(제목), text(설명), part(묶음 제목), head(표의 제목 줄), row(표의 줄), gap(빈 줄)
  guideRows_() {
    return [
      ['title', '구글 시트 활용 설명서'],
      ['text', '이 시트는 사전의 원본 창고입니다. 용어를 고치는 일은 되도록 교사 화면에서 하고, 이 시트는 비밀번호를 바꾸거나 자료를 확인할 때 엽니다.'],
      ['text', '⚠ 이 시트를 학생에게 공유하지 마세요. 비밀번호와 입장 코드를 이 시트에 적어 두지도 마세요.'],
      ['gap', ''],
      ['part', '1. 하고 싶은 일로 찾기'],
      ['head', '하고 싶은 일', '하는 방법', '알아 둘 점'],
      ['row', '용어를 고치거나 더하기', '교사 화면 → 용어 관리', '누가 고쳤는지 남고, 되돌리기도 쉽습니다.'],
      ['row', '엑셀 자료를 한꺼번에 넣기', '교사 화면 → 가져오기', '시작하기 전에 자동으로 백업합니다.'],
      ['row', '교사 비밀번호 바꾸기', '이 시트 위쪽 메뉴의 사전 관리 → 3. 교사 비밀번호 정하기', '영문과 숫자를 섞어 10자 이상. 로그인한 교사는 모두 로그아웃됩니다.'],
      ['row', '학생 입장 코드 바꾸기', '사전 관리 → 4. 학생 입장 코드 정하기, 또는 교사 화면 → 학교 정보', '숫자 4자리. 학생의 학습 기록은 지워지지 않습니다.'],
      ['row', '학생이 보낸 의견 보기', '교사 화면 → 오류 신고', '해당 용어로 바로 갈 수 있습니다.'],
      ['gap', ''],
      ['part', '2. 아래쪽 시트 이름의 뜻'],
      ['head', '시트', '들어 있는 것', '직접 고쳐도 되나요?'],
      ['row', '용어', '용어의 원본. 한 줄에 용어 하나', '됩니다. 아래 3번을 먼저 읽어 주세요.'],
      ['row', '분야', '분야코드, 분야 이름, 색, 순서', '교사 화면 → 항목·분야에서 고치세요.'],
      ['row', '항목설정', '항목 이름과 보일 곳', '교사 화면 → 항목·분야에서 고치세요.'],
      ['row', '설정', '학교명, 사전 이름, 로고 파일 번호', '교사 화면 → 학교 정보에서 고치세요.'],
      ['row', '휴지통', '삭제한 용어', '고치지 마세요. 교사 화면의 휴지통에서 되살립니다.'],
      ['row', '변경기록', '언제, 누가, 무엇을 고쳤는지', '고치지 마세요. 최근 5,000건이 남습니다.'],
      ['row', '오류신고', '학생이 보낸 의견', '교사 화면 → 오류 신고에서 처리하세요.'],
      ['gap', ''],
      ['part', '3. 용어 시트를 직접 고칠 때'],
      ['head', '할 일', '방법', '까닭'],
      ['row', '새 용어 넣기', '맨 아래 빈 줄에 영문, 한글용어, 해설, 분야코드를 적습니다. 용어ID는 비워 둡니다.', '용어ID는 저절로 붙습니다.'],
      ['row', '분야코드 적기', '분야 시트에 있는 코드를 똑같이 적습니다.', '없는 코드를 적으면 분야 이름과 색이 나오지 않습니다.'],
      ['row', '내용 고치기', '그 칸만 고칩니다. 용어ID, 수정일시, 수정번호는 건드리지 않습니다.', '용어ID가 바뀌면 학생의 별표와 암기 기록이 끊깁니다.'],
      ['row', '학생에게 보내기', '따로 할 일이 없습니다.', '학생이 인터넷에 연결하고 앱을 다시 열면 보입니다.'],
      ['gap', ''],
      ['part', '4. 이것만은 하지 마세요'],
      ['head', '하지 말 일', '생기는 문제', '대신 이렇게'],
      ['row', '시트 이름 바꾸거나 지우기', '사전이 자료를 찾지 못합니다.', '이 설명서 시트만 지워도 괜찮습니다.'],
      ['row', '첫 줄의 제목 바꾸기', '그 항목이 비어 보이거나 사전이 열리지 않습니다.', '항목 이름은 교사 화면 → 항목·분야에서 바꿉니다.'],
      ['row', '한 열만 골라 정렬하기', '영문과 뜻이 서로 어긋납니다.', '교사 화면에서 정렬해 보면 원본은 그대로입니다.'],
      ['row', '용어 줄 지우기', '휴지통에 남지 않습니다.', '교사 화면에서 삭제하면 되살릴 수 있습니다.'],
      ['gap', ''],
      ['part', '5. 사전 관리 메뉴'],
      ['head', '메뉴', '하는 일', '언제 누르나요'],
      ['row', '1. 서버 업데이트', '새 서버 코드를 받습니다.', '새 버전 안내에 누르라고 적혀 있을 때'],
      ['row', '2. 처음 설정', '없는 시트만 만들고 자동 백업을 켭니다. 이미 있는 자료는 그대로 둡니다.', '처음 만들 때, 또는 이 설명서 시트를 지우고 새로 받을 때'],
      ['row', '3. 교사 비밀번호 정하기', '교사 비밀번호를 새로 정합니다.', '비밀번호를 잊었거나 담당 교사가 바뀌었을 때'],
      ['row', '4. 학생 입장 코드 정하기', '학생 입장 코드를 새로 정합니다.', '새 학년이 되었거나 코드가 알려졌을 때'],
      ['gap', ''],
      ['part', '6. 실수했을 때'],
      ['head', '상황', '되돌리는 방법', '알아 둘 점'],
      ['row', '방금 잘못 고쳤다', 'Ctrl+Z를 누릅니다.', '맥에서는 Command+Z입니다.'],
      ['row', '나중에 알아차렸다', '파일 → 버전 기록 → 버전 기록 보기에서 실수하기 전 시각을 골라 복원합니다.', '그 뒤에 고친 내용도 함께 되돌아갑니다.'],
      ['row', '자료가 많이 망가졌다', `구글 드라이브의 ${App.BACKUP_NAME_} 폴더에서 이전 사본을 찾습니다.`, '매주 일요일 새벽에 만들고 최근 8개를 남깁니다.'],
      ['row', '사전 관리 메뉴가 안 보인다', '시트를 새로고침하고 10초쯤 기다립니다.', ''],
    ];
  },

  changePassword() {
    App.askSecret_('교사 비밀번호 정하기', '새 비밀번호를 영문과 숫자를 섞어 10자 이상 입력해 주세요.\n기존 로그인은 모두 풀립니다.',
      (password) => {
        const problem = App.passwordProblem_(password);
        if (problem) return problem;
        const props = App.props_();
        if (App.matches_(password, props.STUDENT_CODE)) return '학생 입장 코드와 다른 비밀번호를 정해 주세요.';
        PropertiesService.getScriptProperties().setProperties({
          TEACHER_PASSWORD: App.makeHash_(password),
          LOGIN_NUMBER: String(Number(props.LOGIN_NUMBER || 0) + 1), // 이전 로그인을 모두 무효로 한다.
        });
        CacheService.getScriptCache().remove('login_fails');
        return null;
      });
  },

  changeStudentCode() {
    App.askSecret_('학생 입장 코드 정하기', '새 입장 코드를 숫자 4자리로 입력해 주세요.\n모든 학생이 새 코드를 다시 입력해야 합니다.',
      App.setStudentCode_);
  },

  // 시트 메뉴와 교사 화면이 함께 쓴다. withLock_ 안에서 부른다. 정할 수 없으면 까닭을 돌려준다.
  setStudentCode_(code) {
    const problem = App.studentCodeProblem_(code);
    if (problem) return problem;
    const props = App.props_();
    PropertiesService.getScriptProperties().setProperties({
      STUDENT_CODE: App.makeHash_(code),
      CODE_NUMBER: String(Number(props.CODE_NUMBER || 0) + 1), // 이전 입장 열쇠를 모두 무효로 한다.
      SIGN_SECRET: props.SIGN_SECRET || App.randomText_(),
    });
    return null;
  },

  // 시트를 직접 고쳤을 때. 서버가 시트에 쓴 것은 구글이 알리지 않으므로 되풀이되지 않는다.
  onSheetChange(e) {
    if (e && e.changeType === 'FORMAT') return; // 색이나 너비만 바꾼 경우
    App.withLock_(30000, () => {
      try {
        App.fillTermIds_();
      } finally {
        App.bumpVersion_();
      }
    });
  },

  weeklyBackup() {
    App.backup_(App.BACKUP_NAME_);
  },

  // 시트를 통째로 복사해 두고, 같은 종류의 백업은 최근 8개만 남긴다. 만든 파일의 이름을 돌려준다.
  backup_(kind) {
    const folder = App.driveFolder_('BACKUP_FOLDER_ID', App.BACKUP_NAME_);
    const name = `${kind} ${App.now_().replace(/:/g, '')}`;
    SpreadsheetApp.flush();
    DriveApp.getFileById(SpreadsheetApp.getActive().getId()).makeCopy(name, folder);

    const backups = [];
    const files = folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (file.getName().startsWith(`${kind} `)) backups.push(file);
    }
    backups.sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime());
    backups.slice(App.BACKUPS_TO_KEEP_).forEach((file) => file.setTrashed(true));
    return name;
  },

  // ── 웹 요청 ─────────────────────────────────────────────

  doGet(e) {
    if (e && e.parameter && e.parameter.action === 'version') return App.reply_({ ok: true, version: App.VERSION });
    return App.reply_({ ok: false, error: 'bad_request', message: '알 수 없는 요청입니다.' });
  },

  doPost(e) {
    try {
      return App.reply_(App.handle_(App.parseRequest_(e)));
    } catch (error) {
      if (error.reply) return App.reply_(error.reply);
      console.error(error); // 자세한 내용은 Apps Script 실행 기록에만 남긴다.
      return App.reply_({ ok: false, error: 'server_error', message: '서버에 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.' });
    }
  },

  parseRequest_(e) {
    let request = null;
    try {
      request = JSON.parse(e.postData.contents);
    } catch (error) { /* 아래에서 함께 거절한다. */ }
    if (!request || typeof request !== 'object') throw App.fail_('bad_request', '요청 형식이 올바르지 않습니다.');
    return request;
  },

  handle_(request) {
    const props = App.props_();
    switch (request.action) {
      case 'enter': return App.enter_(request, props);
      case 'login': return App.login_(request, props);
      case 'logout': return App.logout_(request);
      case 'report':
        App.requireStudent_(request, props);
        return App.report_(request);
      case 'dataVersion':
        App.requireReader_(request, props);
        return { ok: true, version: App.dataVersion_(props) };
      case 'config':
        App.requireReader_(request, props);
        return App.cached_('config', App.dataVersion_(props), App.buildConfig_);
      case 'terms':
        App.requireReader_(request, props);
        return App.cached_('terms', App.dataVersion_(props), App.buildTerms_);
      case 'teacherData':
        App.requireTeacher_(request, props);
        return App.teacherData_(App.dataVersion_(props));
      case 'trash':
        App.requireTeacher_(request, props);
        return App.trash_();
      case 'history':
        App.requireTeacher_(request, props);
        return App.history_(request);
      case 'saveTerm': return App.changeTerms_(request, props, App.saveTerm_);
      case 'deleteTerm': return App.changeTerms_(request, props, App.deleteTerm_);
      case 'restoreTerm': return App.changeTerms_(request, props, App.restoreTerm_);
      case 'importStart': return App.importStart_(request, props);
      case 'importTerms': return App.changeTerms_(request, props, App.importTerms_);
      case 'saveFields': return App.changeTerms_(request, props, App.saveFields_);
      case 'saveCategories': return App.changeTerms_(request, props, App.saveCategories_);
      case 'saveSchool': return App.change_(request, props, App.saveSchool_);
      case 'saveLogo':
        App.requireTeacher_(request, props);
        return App.saveLogo_(request, props);
      case 'printLogo':
        App.requireTeacher_(request, props);
        return App.printLogo_();
      case 'saveStudentCode': return App.change_(request, props, App.saveStudentCode_);
      case 'reports':
        App.requireTeacher_(request, props);
        return App.reports_(request);
      case 'markReport': return App.change_(request, props, App.markReport_);
      default: throw App.fail_('bad_request', '알 수 없는 요청입니다.');
    }
  },

  // 캐시에서 꺼낸 글은 이미 JSON이므로 그대로 보낸다.
  reply_(body) {
    return ContentService.createTextOutput(typeof body === 'string' ? body : JSON.stringify(body))
      .setMimeType(ContentService.MimeType.JSON);
  },

  fail_(error, message, extra) {
    return Object.assign(new Error(message), { reply: { ok: false, error, message, ...extra } });
  },

  // ── 입장과 로그인 ───────────────────────────────────────

  enter_(request, props) {
    App.requireCodeSet_(props);
    const code = App.cleanSecret_(request.code);
    if (!code) throw App.fail_('bad_request', '입장 코드를 입력해 주세요.');

    // 동시에 많이 보내도 한도를 넘지 못하게 먼저 틀린 것으로 세고, 맞으면 되돌린다.
    const attempt = App.countEnterAttempt_();
    if (!App.matches_(code, props.STUDENT_CODE)) throw App.fail_('wrong_code', '입장 코드가 맞지 않습니다.');
    App.forgetEnterAttempt_(attempt);
    return { ok: true, studentKey: App.studentKey_(props) };
  },

  recentEnterFails_(cache, now) {
    return JSON.parse(cache.get('enter_fails') || '[]').filter((time) => time > now - 60000);
  },

  countEnterAttempt_() {
    return App.withLock_(10000, () => {
      const cache = CacheService.getScriptCache();
      const now = Date.now();
      const fails = App.recentEnterFails_(cache, now);
      if (fails.length >= App.ENTER_FAILS_PER_MINUTE_) {
        throw App.fail_('too_many', '틀린 입장 코드가 너무 많이 들어왔습니다. 잠시 뒤 다시 해 주세요.',
          { retryAfter: Math.ceil((fails[0] + 60000 - now) / 1000) });
      }
      cache.put('enter_fails', JSON.stringify([...fails, now]), 60);
      return now;
    });
  },

  forgetEnterAttempt_(attempt) {
    App.withLock_(10000, () => {
      const cache = CacheService.getScriptCache();
      const fails = App.recentEnterFails_(cache, Date.now());
      const index = fails.indexOf(attempt);
      if (index >= 0) fails.splice(index, 1);
      cache.put('enter_fails', JSON.stringify(fails), 60);
    });
  },

  login_(request, props) {
    if (!props.TEACHER_PASSWORD) throw App.fail_('password_not_set', '교사 비밀번호 미설정');
    const password = App.cleanSecret_(request.password);
    const name = typeof request.name === 'string' ? request.name.trim() : '';
    if (!password) throw App.fail_('bad_request', '비밀번호를 입력해 주세요.');
    if (!name || name.length > 30) throw App.fail_('bad_request', '이름을 30자 이내로 입력해 주세요.');

    App.countLoginAttempt_();
    if (!App.matches_(password, props.TEACHER_PASSWORD)) throw App.fail_('wrong_password', '비밀번호가 맞지 않습니다.');

    const cache = CacheService.getScriptCache();
    cache.remove('login_fails');
    const teacherKey = `T.${App.randomText_()}`;
    const expiresAt = Date.now() + App.SESSION_SECONDS_ * 1000;
    cache.put(`session_${teacherKey}`, JSON.stringify({ name, expiresAt, loginNumber: props.LOGIN_NUMBER }),
      App.SESSION_SECONDS_);
    return { ok: true, teacherKey, name, expiresAt };
  },

  // 연속으로 3번 틀리면 2초, 그다음 4초, 8초…로 늘리되 최대 1분만 기다리게 한다.
  countLoginAttempt_() {
    App.withLock_(10000, () => {
      const cache = CacheService.getScriptCache();
      const now = Date.now();
      const state = JSON.parse(cache.get('login_fails') || '{"count":0,"until":0}');
      if (state.until > now) {
        const retryAfter = Math.ceil((state.until - now) / 1000);
        throw App.fail_('too_many', `비밀번호가 여러 번 틀렸습니다. ${retryAfter}초 뒤 다시 해 주세요.`, { retryAfter });
      }
      const count = state.count + 1;
      const wait = count < 3 ? 0 : Math.min(60, 2 ** (count - 2));
      cache.put('login_fails', JSON.stringify({ count, until: now + wait * 1000 }), 3600);
    });
  },

  logout_(request) {
    if (App.isTeacherKey_(request.teacherKey)) {
      CacheService.getScriptCache().remove(`session_${request.teacherKey}`);
    }
    return { ok: true };
  },

  isTeacherKey_(key) {
    return typeof key === 'string' && /^T\.[0-9a-f]{64}$/.test(key);
  },

  // 로그인한 교사이면 { name }을, 아니면 null을 돌려준다. 교사 기능은 반드시 이것으로 확인한다.
  teacher_(request, props) {
    if (!App.isTeacherKey_(request.teacherKey)) return null;
    const session = JSON.parse(CacheService.getScriptCache().get(`session_${request.teacherKey}`) || 'null');
    if (!session || session.expiresAt <= Date.now() || session.loginNumber !== props.LOGIN_NUMBER) return null;
    return { name: session.name };
  },

  requireTeacher_(request, props) {
    const teacher = App.teacher_(request, props);
    if (!teacher) throw App.fail_('invalid_key', '로그인이 풀렸습니다. 다시 로그인해 주세요.');
    return teacher;
  },

  requireCodeSet_(props) {
    if (!props.STUDENT_CODE || !props.SIGN_SECRET) throw App.fail_('code_not_set', '입장 코드 미설정');
  },

  requireStudent_(request, props) {
    App.requireCodeSet_(props);
    if (typeof request.studentKey !== 'string' || !App.sameText_(request.studentKey, App.studentKey_(props))) {
      throw App.fail_('invalid_key', '입장 코드를 다시 입력해 주세요.');
    }
  },

  requireReader_(request, props) {
    if (request.teacherKey && !request.studentKey) App.requireTeacher_(request, props);
    else if (!App.teacher_(request, props)) App.requireStudent_(request, props);
  },

  // 입장 열쇠 = 코드 변경 번호 + 그 번호를 비밀값으로 서명한 글.
  // 번호가 바뀌면 서명도 달라지므로 이전 열쇠는 맞지 않는다.
  studentKey_(props) {
    const content = `S.${props.CODE_NUMBER}`;
    const sign = Utilities.computeHmacSha256Signature(`student-read-only.${content}`, props.SIGN_SECRET);
    return `${content}.${Utilities.base64EncodeWebSafe(sign)}`;
  },

  // ── 비밀번호와 코드의 규칙 ──────────────────────────────

  // 새로 정할 때만 검사한다. 이전 규칙으로 정한 비밀번호와 코드는 바꾸기 전까지 그대로 쓸 수 있다.
  // 쓸 수 있으면 null, 없으면 까닭을 돌려준다.
  passwordProblem_(password) {
    const length = [...password].length;
    if (length < 10) return '비밀번호는 10자 이상으로 정해 주세요.';
    if (length > App.MAX_SECRET_LENGTH_) return `비밀번호는 ${App.MAX_SECRET_LENGTH_}자 이내로 정해 주세요.`;
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return '비밀번호에 영문과 숫자를 모두 넣어 주세요.';
    return null;
  },

  // 숫자 4자리는 1만 가지뿐이므로 누구나 먼저 넣어 볼 값은 막는다.
  studentCodeProblem_(code) {
    if (!/^[0-9]{4}$/.test(code)) return '입장 코드는 숫자 4자리로 정해 주세요.';
    const easy = /^(..)\1$/.test(code) // 0000, 1212
      || '01234567890'.includes(code) || '09876543210'.includes(code) // 1234, 4321
      || /^(19|20)/.test(code); // 연도
    return easy ? '알아맞히기 쉬운 코드입니다. 0000, 1212, 1234, 연도 같은 숫자는 피해 주세요.' : null;
  },

  // ── 비밀번호 변환 ───────────────────────────────────────

  askSecret_(title, message, save) {
    const ui = SpreadsheetApp.getUi();
    const answer = ui.prompt(title, message, ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    const secret = answer.getResponseText().normalize('NFC').trim();
    const problem = App.withLock_(30000, () => save(secret));
    ui.alert(problem ? `${problem}\n바뀌지 않았습니다.` : '저장했습니다. 저장한 값은 다시 볼 수 없으니 따로 적어 두세요.');
  },

  // 화면에서 받은 비밀번호나 코드. 쓸 수 없는 값이면 빈 글자를 돌려준다.
  cleanSecret_(value) {
    if (typeof value !== 'string' || value.length > App.MAX_SECRET_LENGTH_ * 4) return '';
    return value.normalize('NFC').trim();
  },

  makeHash_(secret) {
    const salt = App.randomText_();
    const rounds = App.HASH_ROUNDS_;
    return JSON.stringify({ salt, rounds, hash: App.hash_(secret, salt, rounds) });
  },

  matches_(secret, saved) {
    if (!saved) return false;
    const { salt, rounds, hash } = JSON.parse(saved);
    return App.sameText_(App.hash_(secret, salt, rounds), hash);
  },

  // 널리 쓰는 PBKDF2-HMAC-SHA256 방식. 소금값을 섞고 rounds번 되풀이한다.
  hash_(secret, salt, rounds) {
    const key = Utilities.newBlob(secret).getBytes();
    let block = Utilities.computeHmacSha256Signature([...Utilities.newBlob(salt).getBytes(), 0, 0, 0, 1], key);
    const result = [...block];
    for (let i = 1; i < rounds; i += 1) {
      block = Utilities.computeHmacSha256Signature(block, key);
      for (let j = 0; j < result.length; j += 1) result[j] ^= block[j];
    }
    return Utilities.base64Encode(result);
  },

  // 앞에서부터 몇 글자가 맞았는지 걸린 시간으로 알아낼 수 없게 끝까지 비교한다.
  sameText_(a, b) {
    let different = a.length ^ b.length;
    for (let i = 0; i < b.length; i += 1) different |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return different === 0;
  },

  randomText_() {
    return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  },

  // ── 보낼 자료 만들기 ────────────────────────────────────

  buildConfig_(version) {
    const settings = new Map(App.readTable_('설정').map((row) => [row['이름'], row['값']]));
    const logo = App.readLogo_(settings.get('로고 파일 번호'), App.LOGO_MAX_BYTES_);
    return {
      keep: !logo.failed, // 로고를 잠깐 못 읽은 결과를 오래 보관하지 않는다.
      data: {
        ok: true,
        version,
        school: {
          name: settings.get('학교명') || '',
          title: settings.get('사전 이름') || '항공용어사전',
          year: settings.get('발행 연도') || '',
          logo: logo.uri,
        },
        // 켜져 있는 항목만 보낸다.
        fields: App.readFields_().filter((f) => f.enabled).map((f) => ({
          id: f.id, name: f.name, type: f.type, required: f.required,
          list: f.list, detail: f.detail, book: f.book, search: f.search,
        })),
        categories: App.readCategories_(),
      },
    };
  },

  readLogo_(fileId, maxBytes) {
    if (!fileId) return { uri: '', failed: false };
    try {
      const blob = DriveApp.getFileById(fileId).getBlob();
      const type = blob.getContentType();
      const bytes = blob.getBytes();
      if (!['image/png', 'image/jpeg'].includes(type) || bytes.length > maxBytes) {
        console.warn(`로고는 ${maxBytes / 1024 / 1024}MB 이하의 PNG나 JPG만 쓸 수 있습니다.`);
        return { uri: '', failed: false };
      }
      return { uri: `data:${type};base64,${Utilities.base64Encode(bytes)}`, failed: false };
    } catch (error) {
      console.error(error);
      return { uri: '', failed: true };
    }
  },

  buildTerms_(version) {
    const names = new Map(App.readCategories_().map((c) => [c.code, c.name]));
    const { headers, rows } = App.readSheet_('용어');
    const used = App.termColumns_(headers, App.readFields_());
    const at = (id) => used.findIndex((c) => c.id === id);
    const [id, en, ko, category, code] = ['id', 'en', 'ko', 'category', 'categoryCode'].map(at);
    const values = rows.map((row) => used.map((c) => row[c.index].trim()))
      .filter((row) => row[id] && (row[en] || row[ko]));
    for (const row of values) row[category] = names.get(row[code]) || row[category];
    return { keep: true, data: { ok: true, version, fields: used.map((c) => c.id), rows: values } };
  },

  // 보낼 항목과 그 자료가 들어 있는 열: [{ id, index }]
  termColumns_(headers, fields) {
    const basicIds = App.BASIC_FIELDS_.map((f) => f[0]);
    const columns = [{ id: 'id', index: headers.indexOf('용어ID') }];
    for (const field of fields) {
      if (field.enabled || field.required || basicIds.includes(field.id)) {
        columns.push({ id: field.id, index: field.column ? headers.indexOf(field.column) : -1 });
      }
    }
    // 기본 열의 제목이 지워졌으면 빈 자료를 보내지 않고 멈춘다. 학생 기기는 가지고 있던 자료를 계속 쓴다.
    const lost = ['id', ...basicIds].filter((id) => !columns.some((c) => c.id === id && c.index >= 0));
    if (lost.length) {
      const titles = lost.map((id) => (id === 'id' ? '용어ID' : App.BASIC_FIELDS_.find((f) => f[0] === id)[1]));
      throw App.fail_('not_ready', `용어 시트와 항목설정 시트의 제목을 확인해 주세요: ${titles.join(', ')}`);
    }
    return columns.filter((c) => c.index >= 0);
  },

  readFields_() {
    const basicIds = App.BASIC_FIELDS_.map((f) => f[0]);
    const on = (value) => value.toUpperCase() === 'TRUE';
    return App.byOrder_(App.readTable_('항목설정').filter((row) => row['항목ID'])).map((row) => ({
      id: row['항목ID'],
      name: row['항목 이름'],
      column: row['용어 시트 제목'],
      type: row['종류'],
      required: basicIds.includes(row['항목ID']) && !['abbr', 'category'].includes(row['항목ID']),
      enabled: on(row['사용']),
      list: on(row['목록']),
      detail: on(row['상세']),
      book: on(row['책']),
      search: on(row['검색']),
      options: App.splitOptions_(row['선택지']),
    }));
  },

  // '선택' 항목에서 고를 수 있는 말. 시트에는 쉼표로 나누어 적는다.
  splitOptions_(text) {
    return [...new Set(text.split(/[,\n]/).map((word) => word.trim()).filter(Boolean))];
  },

  // 교사 화면의 항목 관리에 보낼 모양. 꺼진 항목도 모두 들어 있다.
  fieldSettings_(fields) {
    return fields.map((f) => ({
      id: f.id, name: f.name, type: f.type, required: f.required, enabled: f.enabled,
      list: f.list, detail: f.detail, book: f.book, search: f.search, options: f.options,
    }));
  },

  readCategories_() {
    return App.byOrder_(App.readTable_('분야').filter((row) => row['분야코드'])).map((row) => ({
      code: row['분야코드'],
      name: row['분야'],
      color: /^#[0-9a-f]{6}$/i.test(row['표시 색']) ? row['표시 색'] : '#52616F',
    }));
  },

  // '순서' 칸의 숫자대로 놓는다. 비어 있으면 맨 뒤로 보낸다.
  byOrder_(rows) {
    const order = (row) => (row['순서'] !== '' && Number.isFinite(Number(row['순서'])) ? Number(row['순서']) : 1e9);
    return rows.sort((a, b) => order(a) - order(b));
  },

  // ── 캐시 ────────────────────────────────────────────────

  // 자료를 JSON 글로 돌려준다. 캐시에 온전히 있으면 그것을 쓰고, 아니면 시트에서 다시 만든다.
  cached_(name, version, build) {
    const saved = App.readCache_(name, version);
    if (saved) return saved;
    // 여러 학생이 동시에 요청하면 한 명 몫만 만들고 나머지는 그 결과를 쓴다.
    const lock = LockService.getScriptLock();
    const locked = lock.tryLock(10000);
    try {
      const justMade = locked && App.readCache_(name, version);
      if (justMade) return justMade;
      const { data, keep } = build(version);
      const text = JSON.stringify(data);
      if (locked && keep) App.writeCache_(name, version, text);
      return text;
    } finally {
      if (locked) lock.releaseLock();
    }
  },

  readCache_(name, version) {
    const cache = CacheService.getScriptCache();
    const info = JSON.parse(cache.get(`${name}_info`) || 'null');
    if (!info || info.version !== version || info.server !== App.VERSION) return null;
    const parts = cache.getAll(info.keys);
    if (!info.keys.every((key) => typeof parts[key] === 'string')) return null;
    return info.keys.map((key) => parts[key]).join('');
  },

  writeCache_(name, version, text) {
    try {
      const cache = CacheService.getScriptCache();
      const old = JSON.parse(cache.get(`${name}_info`) || 'null');
      const build = Utilities.getUuid(); // 따로 만든 조각끼리 섞이지 않게 한다.
      const parts = {};
      App.splitByBytes_(text, App.CACHE_PART_BYTES_).forEach((part, i) => { parts[`${name}_${build}_${i}`] = part; });
      cache.putAll(parts, App.CACHE_SECONDS_);
      cache.put(`${name}_info`, JSON.stringify({ version, server: App.VERSION, keys: Object.keys(parts) }),
        App.CACHE_SECONDS_);
      if (old) cache.removeAll(old.keys); // 캐시에는 1,000칸까지만 들어가므로 옛 조각을 치운다.
    } catch (error) {
      console.warn(error); // 캐시에 못 넣어도 자료는 보낼 수 있다.
    }
  },

  // 한글은 3바이트, 영문은 1바이트로 세어 나눈다. 두 칸을 쓰는 글자(이모지 등)는 가르지 않는다.
  splitByBytes_(text, limit) {
    const parts = [];
    let start = 0;
    let bytes = 0;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.codePointAt(i);
      const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes + size > limit) {
        parts.push(text.slice(start, i));
        start = i;
        bytes = 0;
      }
      bytes += size;
      if (size === 4) i += 1;
    }
    parts.push(text.slice(start));
    return parts;
  },

  // ── 오류 신고 ───────────────────────────────────────────

  report_(request) {
    const text = typeof request.text === 'string' ? request.text.trim() : '';
    if (!text) throw App.fail_('bad_request', '알려 줄 내용을 입력해 주세요.');
    if (text.length > App.REPORT_LENGTH_) throw App.fail_('bad_request', `${App.REPORT_LENGTH_}자 이내로 적어 주세요.`);

    App.withLock_(10000, () => {
      const props = PropertiesService.getScriptProperties();
      const time = App.now_();
      const day = time.slice(0, 10);
      const saved = JSON.parse(props.getProperty('REPORT_COUNT') || '{}');
      const count = saved.day === day ? saved.count : 0;
      if (count >= App.REPORTS_PER_DAY_) throw App.fail_('too_many', '오늘 받을 수 있는 신고가 모두 찼습니다. 내일 다시 보내 주세요.');

      const term = App.readTable_('용어').find((row) => row['용어ID'] && row['용어ID'] === request.termId);
      if (!term) throw App.fail_('bad_request', '용어를 찾을 수 없습니다.');
      const sheet = App.sheet_('오류신고');
      App.appendRows_(sheet, [[time, term['용어ID'], term['영문'] || '', text, '']]);
      SpreadsheetApp.flush();
      props.setProperty('REPORT_COUNT', JSON.stringify({ day, count: count + 1 }));
    });
    return { ok: true };
  },

  // ── 교사: 용어 보기 ─────────────────────────────────────

  teacherData_(version) {
    const config = JSON.parse(App.cached_('config', version, App.buildConfig_));
    const table = App.openTerms_();
    const ids = [...table.columns.map((c) => c.id), 'revision', 'updatedAt'];
    const terms = table.rows.map((row) => App.termOf_(table, row)).filter((t) => t.id && (t.en || t.ko));
    return {
      ...config,
      editFields: table.editFields.map((f) => ({ id: f.id, name: f.name, type: f.type, required: f.required, options: f.options })),
      fieldSettings: App.fieldSettings_(table.fields),
      terms: { fields: ids, rows: terms.map((term) => ids.map((id) => term[id])) },
    };
  },

  trash_() {
    const items = App.readTable_('휴지통').filter((row) => row['용어ID']).reverse().map((row) => ({
      id: row['용어ID'], en: row['영문'], ko: row['한글용어'], deletedAt: row['삭제일시'], name: row['작업자'],
    }));
    return { ok: true, items };
  },

  // 최근 것부터 count줄. 한 번에 여러 항목을 고쳤으면 항목마다 한 줄이다.
  history_(request) {
    const count = Math.min(App.LOGS_TO_KEEP_, Math.max(1, Math.floor(Number(request.count)) || 300));
    const editFields = App.editFields_(App.readFields_());
    let rows = App.readTable_('변경기록').filter((row) => row['일시']).reverse();
    if (request.termId) rows = rows.filter((row) => row['용어ID'] === request.termId);
    const items = rows.slice(0, count).map((row) => {
      const field = editFields.find((f) => f.column === row['항목']);
      return {
        time: row['일시'], name: row['작업자'], work: row['작업'], termId: row['용어ID'],
        field: field ? field.id : '', // 지금 고칠 수 없는 항목이면 비어 있다.
        title: field ? field.name : row['항목'],
        before: row['이전 값'], after: row['새 값'],
      };
    });
    return { ok: true, items, more: rows.length > count };
  },

  // ── 교사: 용어 고치기 ───────────────────────────────────

  // 한 번에 한 사람만 고친다. 기다리는 사이에 로그인이 풀렸을 수 있어 안에서 다시 확인한다.
  change_(request, props, work) {
    App.requireTeacher_(request, props);
    return App.withLock_(20000, () => work(request, App.requireTeacher_(request, App.props_()).name));
  },

  changeTerms_(request, props, work) {
    return App.change_(request, props, (_, name) => work(request, name, App.openTerms_()));
  },

  // 시트에 쓰는 일은 이 안에서 한다. 도중에 실패해도 학생 화면이 시트와 어긋나지 않게 버전을 올린다.
  writeTerms_(work) {
    let version;
    try {
      work();
    } finally {
      version = App.bumpVersion_();
    }
    return version;
  },

  // 분야는 분야코드에 맞춰 자동으로 채우므로 직접 고치지 않는다.
  editFields_(fields) {
    return fields.filter((f) => (f.enabled || f.required) && f.id !== 'category');
  },

  openTerms_() {
    const { headers, rows } = App.readSheet_('용어');
    const fields = App.readFields_();
    const columns = App.termColumns_(headers, fields);
    const at = (id) => columns.find((c) => c.id === id).index;
    const revisionAt = headers.indexOf('수정번호');
    const updatedAt = headers.indexOf('수정일시');
    if (revisionAt < 0 || updatedAt < 0) {
      throw App.fail_('not_ready', '용어 시트의 제목을 확인해 주세요: 수정일시, 수정번호');
    }
    return {
      headers, rows, fields, columns, at, revisionAt, updatedAt,
      sheet: App.sheet_('용어'),
      editFields: App.editFields_(fields).filter((f) => columns.some((c) => c.id === f.id)),
      categories: new Map(App.readCategories_().map((c) => [c.code, c.name])),
    };
  },

  cell_(text) {
    return String(text).replace(/\r\n?/g, '\n').trim();
  },

  revision_(text) {
    return Number(text.replace(/,/g, '')) || 0;
  },

  termOf_(table, row) {
    const term = Object.fromEntries(table.columns.map((c) => [c.id, App.cell_(row[c.index])]));
    term.category = table.categories.get(term.categoryCode) || term.category;
    term.revision = App.revision_(row[table.revisionAt]);
    term.updatedAt = App.cell_(row[table.updatedAt]);
    return term;
  },

  // 용어의 줄 번호(rows에서의 자리)
  findTerm_(table, id) {
    const column = table.at('id');
    const places = [];
    if (typeof id === 'string' && id) table.rows.forEach((row, i) => { if (row[column].trim() === id) places.push(i); });
    if (!places.length) throw App.fail_('not_found', '용어를 찾을 수 없습니다. 그 사이에 삭제되었는지 휴지통을 확인해 주세요.');
    if (places.length > 1) {
      throw App.fail_('not_ready', `용어 시트에 용어ID ${id}인 줄이 여러 개 있습니다. 시트에서 겹친 줄의 용어ID를 지우면 새 번호가 붙습니다.`);
    }
    return places[0];
  },

  // 보던 내용과 지금 내용이 다르면 멈춘다. 시트를 직접 고치면 수정번호가 오르지 않으므로 내용도 비교한다.
  checkSame_(request, table, current) {
    const before = request.before && typeof request.before === 'object' ? request.before : {};
    const same = request.revision === current.revision
      && table.editFields.every((f) => typeof before[f.id] === 'string' && App.cell_(before[f.id]) === current[f.id]);
    if (same) return;
    const log = App.readTable_('변경기록').reverse()
      .find((row) => row['용어ID'] === current.id && row['일시'] === current.updatedAt);
    throw App.fail_('conflict', '그 사이에 다른 사람이 이 용어를 고쳤습니다.',
      { current, changedBy: log && request.revision !== current.revision ? log['작업자'] : '' });
  },

  // 화면에서 받은 값을 다듬는다. 고칠 수 없는 항목이 섞여 있으면 거절한다.
  cleanValues_(values, editFields) {
    if (!values || typeof values !== 'object') throw App.fail_('bad_request', '저장할 내용이 없습니다.');
    const clean = {};
    for (const [id, value] of Object.entries(values)) {
      const field = editFields.find((f) => f.id === id);
      if (!field || typeof value !== 'string') throw App.fail_('bad_request', '저장할 수 없는 항목이 있습니다. 화면을 새로고침해 주세요.');
      const text = App.cell_(value.normalize('NFC')).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
      clean[id] = field.type === '긴 글' ? text : text.replace(/\s*\n\s*/g, ' ');
    }
    return clean;
  },

  termProblems_(table, term, changed) {
    const problems = {};
    for (const field of table.editFields) {
      const value = term[field.id];
      if (field.required && !value) problems[field.id] = '꼭 적어야 합니다.';
      else if (field.id === 'categoryCode' && !table.categories.has(value)) {
        problems[field.id] = `분야 시트에 없는 코드입니다: ${value}`;
      } else if (changed.includes(field) && value) {
        if (value.length > App.TERM_TEXT_LENGTH_) problems[field.id] = `${App.TERM_TEXT_LENGTH_}자 이내로 적어 주세요.`;
        else if (field.type === '숫자' && !Number.isFinite(Number(value))) problems[field.id] = '숫자로 적어 주세요.';
        else if (field.type === '선택' && field.options.length && !field.options.includes(value)) {
          problems[field.id] = `고를 수 없는 말입니다: ${value}`;
        } else if (field.type === '그림 주소' && !/^https:\/\//i.test(value)) problems[field.id] = 'https://로 시작하는 주소를 적어 주세요.';
      }
    }
    return problems;
  },

  checkTerm_(table, term, changed) {
    const problems = App.termProblems_(table, term, changed);
    const names = table.editFields.filter((f) => problems[f.id]).map((f) => f.name);
    if (names.length) throw App.fail_('invalid_term', `저장하지 못했습니다. 확인할 항목: ${names.join(', ')}`, { fields: problems });
  },

  // 새로 적은 영문이나 약어가 다른 용어에도 있는지 본다. 대소문자와 띄어쓰기 개수 차이는 무시한다.
  checkDuplicate_(table, term, changed) {
    const simple = App.simple_;
    const ids = ['en', 'abbr'].filter((id) => term[id] && changed.some((f) => f.id === id));
    if (!ids.length) return;
    const duplicates = table.rows.map((row) => App.termOf_(table, row))
      .filter((other) => other.id !== term.id)
      .map((other) => ({ other, same: ids.filter((id) => simple(other[id]) === simple(term[id])) }))
      .filter(({ same }) => same.length)
      .map(({ other, same }) => ({ id: other.id, en: other.en, ko: other.ko, abbr: other.abbr, same }));
    if (duplicates.length) {
      throw App.fail_('duplicate', '같은 영문이나 약어가 이미 있습니다.',
        { duplicates: duplicates.slice(0, 10), count: duplicates.length });
    }
  },

  simple_(text) {
    return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  },

  saveTerm_(request, name, table) {
    const values = App.cleanValues_(request.values, table.editFields);
    const isNew = request.id === undefined || request.id === null;
    const place = isNew ? -1 : App.findTerm_(table, request.id);
    const blank = Object.fromEntries(table.columns.map((c) => [c.id, '']));
    const current = isNew ? { ...blank, revision: 0 } : App.termOf_(table, table.rows[place]);
    const changed = table.editFields.filter((f) => f.id in values && values[f.id] !== current[f.id]);

    // 저장된 뒤에 대답만 못 받아 다시 보낸 경우도 여기서 끝난다.
    if (!isNew && !changed.length) return { ok: true, version: App.dataVersion_(App.props_()), term: current };
    if (!isNew) App.checkSame_(request, table, current);

    const term = { ...current, ...values, revision: current.revision + 1, updatedAt: App.now_() };
    App.checkTerm_(table, term, changed);
    if (request.allowDuplicate !== true) App.checkDuplicate_(table, term, changed);
    term.category = table.categories.get(term.categoryCode);

    const version = App.writeTerms_(() => {
      if (isNew) {
        const number = App.lastTermNumber_(table.rows.map((row) => row[table.at('id')])) + 1;
        term.id = App.termId_(number);
        PropertiesService.getScriptProperties().setProperty('LAST_TERM_NUMBER', String(number));
        const row = table.headers.map(() => '');
        for (const c of table.columns) row[c.index] = term[c.id];
        row[table.updatedAt] = term.updatedAt;
        row[table.revisionAt] = term.revision;
        App.writeLog_([[term.updatedAt, name, '추가', term.id, '', '', App.label_(term)]]);
        App.appendRows_(table.sheet, [row]);
        return;
      }
      App.writeLog_(changed.map((f) => [term.updatedAt, name, request.revert === true ? '되돌리기' : '수정',
        term.id, f.column, current[f.id], term[f.id]]));
      // 바뀐 칸에만 쓴다. 화면에 보이지 않는 항목과 교사가 더 만든 열은 그대로 남는다.
      const write = (index, value) => App.writeRows_(table.sheet, place + 2, index + 1, [[value]]);
      for (const f of changed) write(table.at(f.id), term[f.id]);
      if (changed.some((f) => f.id === 'categoryCode')) write(table.at('category'), term.category);
      write(table.updatedAt, term.updatedAt);
      write(table.revisionAt, term.revision);
    });
    return { ok: true, version, term };
  },

  // 줄 전체를 휴지통에 옮겨 적은 뒤에 지운다.
  deleteTerm_(request, name, table) {
    const place = App.findTerm_(table, request.id);
    const current = App.termOf_(table, table.rows[place]);
    App.checkSame_(request, table, current);
    const content = {};
    table.headers.forEach((title, i) => { if (title && table.rows[place][i]) content[title] = table.rows[place][i]; });
    const text = JSON.stringify(content);
    if (text.length > App.CELL_LENGTH_) throw App.fail_('bad_request', '내용이 너무 길어 휴지통에 담을 수 없습니다. 내용을 줄인 뒤 다시 해 주세요.');

    const time = App.now_();
    const version = App.writeTerms_(() => {
      App.appendRows_(App.sheet_('휴지통'), [[current.id, current.en, current.ko, text, time, name]]);
      App.writeLog_([[time, name, '삭제', current.id, '', App.label_(current), '']]);
      App.deleteRows_(table.sheet, place + 2, 1);
    });
    return { ok: true, version };
  },

  // 휴지통에 담을 때의 내용을 그대로 되살린다. 용어ID도 같으므로 학생의 학습 기록이 다시 이어진다.
  restoreTerm_(request, name, table) {
    const trash = App.readTable_('휴지통');
    const place = request.id ? trash.map((row) => row['용어ID']).lastIndexOf(request.id) : -1;
    if (place < 0) throw App.fail_('not_found', '휴지통에 없는 용어입니다. 이미 되살렸는지 확인해 주세요.');
    const id = trash[place]['용어ID'];
    if (table.rows.some((row) => row[table.at('id')].trim() === id)) {
      throw App.fail_('bad_request', '같은 용어ID의 용어가 이미 있어 되살릴 수 없습니다.');
    }
    let content = null;
    try {
      content = JSON.parse(trash[place]['용어 내용']);
    } catch (error) { /* 아래에서 함께 거절한다. */ }
    if (!content || typeof content !== 'object') throw App.fail_('bad_request', '휴지통에 적힌 내용을 읽을 수 없습니다. 시트를 확인해 주세요.');
    const lost = Object.keys(content).filter((title) => !table.headers.includes(title));
    if (lost.length) throw App.fail_('not_ready', `용어 시트에 없는 제목이 있어 되살릴 수 없습니다: ${lost.join(', ')}`);

    const time = App.now_();
    const row = table.headers.map((title) => (title && content[title] ? String(content[title]) : ''));
    const revision = App.revision_(row[table.revisionAt]) + 1;
    row[table.at('id')] = id;
    row[table.updatedAt] = time;
    row[table.revisionAt] = String(revision);
    const term = App.termOf_(table, row);
    row[table.revisionAt] = revision; // 다른 줄처럼 숫자로 적는다.
    const version = App.writeTerms_(() => {
      App.writeLog_([[time, name, '복구', id, '', '', App.label_(term)]]);
      App.appendRows_(table.sheet, [row]);
      App.deleteRows_(App.sheet_('휴지통'), place + 2, 1);
    });
    return { ok: true, version, term };
  },

  label_(term) {
    return [term.en, term.ko].filter(Boolean).join(' / ');
  },

  // 최근 5,000건만 남긴다.
  writeLog_(rows) {
    const sheet = App.sheet_('변경기록');
    App.appendRows_(sheet, rows);
    const extra = sheet.getLastRow() - 1 - App.LOGS_TO_KEEP_;
    if (extra > 0) App.deleteRows_(sheet, 2, extra);
  },

  // ── 교사: 엑셀 가져오기 ─────────────────────────────────

  importId_(request) {
    if (typeof request.importId !== 'string' || !/^[0-9a-f-]{36}$/.test(request.importId)) {
      throw App.fail_('bad_request', '가져오기 번호가 올바르지 않습니다. 화면을 새로고침해 주세요.');
    }
    return request.importId;
  },

  // 최근에 시작한 가져오기와 그때 만든 백업: [{ id, backup }]
  imports_(props) {
    return JSON.parse(props.IMPORTS || '[]');
  },

  // 백업은 시간이 걸리므로 잠그지 않고 한다. 백업이 끝나야 다음으로 넘어간다.
  importStart_(request, props) {
    App.requireTeacher_(request, props);
    const importId = App.importId_(request);
    const categories = App.cleanCategories_(request.categories || []);
    const old = App.imports_(props).find((item) => item.id === importId);
    let backup = old ? old.backup : '';
    if (!backup) {
      try {
        backup = App.backup_(App.IMPORT_BACKUP_NAME_);
      } catch (error) {
        console.error(error);
        throw App.fail_('backup_failed', '시트를 백업하지 못해 가져오기를 시작하지 않았습니다. 구글 드라이브의 남은 공간을 확인한 뒤 다시 해 주세요.');
      }
    }
    return App.change_(request, props, (_, name) => {
      if (!old) {
        const imports = App.imports_(App.props_()).concat({ id: importId, backup }).slice(-5);
        PropertiesService.getScriptProperties().setProperty('IMPORTS', JSON.stringify(imports));
      }
      const known = App.readCategories_().map((c) => c.code);
      const added = categories.filter((c) => !known.includes(c.code));
      if (!added.length) return { ok: true, version: App.dataVersion_(App.props_()), backup };
      const version = App.writeTerms_(() => {
        const table = App.openTable_('분야');
        App.writeSettingLog_(name, `분야 추가: ${added.map((c) => `${c.code} ${c.name}`).join(', ')}`);
        App.appendCategories_(table, added, known.length);
      });
      return { ok: true, version, backup };
    });
  },

  // 같은 요청을 두 번 보내도 결과가 같다. 새 용어는 영문·한글용어·분야코드가 모두 같은 용어가 있으면 넣지 않는다.
  importTerms_(request, name, table) {
    const importId = App.importId_(request);
    if (!App.imports_(App.props_()).some((item) => item.id === importId)) {
      throw App.fail_('bad_request', '가져오기 전에 만든 백업을 찾지 못했습니다. 가져오기를 처음부터 다시 해 주세요.');
    }
    const items = request.rows;
    if (!Array.isArray(items) || !items.length || items.length > App.IMPORT_ROWS_ || items.some((i) => !i || typeof i !== 'object')) {
      throw App.fail_('bad_request', `한 번에 1줄부터 ${App.IMPORT_ROWS_}줄까지 보낼 수 있습니다.`);
    }

    const terms = table.rows.map((row) => App.termOf_(table, row));
    const keyOf = (term) => ['en', 'ko', 'categoryCode'].map((id) => App.simple_(term[id])).join('\n');
    const byKey = new Map(terms.filter((t) => t.id).map((t) => [keyOf(t), t.id]));
    const places = new Map();
    terms.forEach((t, i) => { if (t.id) places.set(t.id, places.has(t.id) ? -1 : i); });
    const blank = Object.fromEntries(table.columns.map((c) => [c.id, '']));
    const firstNumber = App.lastTermNumber_(terms.map((t) => t.id)) + 1;
    const time = App.now_();
    const added = [];
    const cells = [];
    const logs = [];

    const problemOf = (term, changed) => {
      const problems = App.termProblems_(table, term, changed);
      return table.editFields.filter((f) => problems[f.id]).map((f) => `${f.name}: ${problems[f.id]}`).join(' ');
    };

    const addOne = (values) => {
      const term = { ...blank, ...values, revision: 1, updatedAt: time };
      const same = byKey.get(keyOf(term));
      if (same) return { status: 'same', id: same };
      const message = problemOf(term, table.editFields);
      if (message) return { status: 'invalid', message };
      term.id = App.termId_(firstNumber + added.length);
      term.category = table.categories.get(term.categoryCode);
      byKey.set(keyOf(term), term.id);
      added.push(term);
      return { status: 'added', id: term.id };
    };

    // 시트에 쓰다가 끊긴 줄은 일부만 새 내용일 수 있다. 그래서 고치기 전 내용이거나 새 내용이면 이어서 쓴다.
    const overwriteOne = (id, before, values) => {
      const place = places.get(id);
      if (place === undefined) return { status: 'gone', id };
      if (place < 0) return { status: 'invalid', id, message: `용어 시트에 용어ID ${id}인 줄이 여러 개 있습니다.` };
      const current = terms[place];
      const changed = table.editFields.filter((f) => values[f.id] && values[f.id] !== current[f.id]);
      if (!changed.length) return { status: 'same', id };
      const seen = before && typeof before === 'object' ? before : {};
      const untouched = table.editFields.every((f) => typeof seen[f.id] === 'string'
        && (App.cell_(seen[f.id]) === current[f.id] || (values[f.id] && values[f.id] === current[f.id])));
      if (!untouched) return { status: 'conflict', id };
      const term = { ...current, revision: current.revision + 1, updatedAt: time };
      for (const f of changed) term[f.id] = values[f.id];
      const message = problemOf(term, changed);
      if (message) return { status: 'invalid', id, message };
      const write = (index, value) => cells.push({ row: place + 2, column: index + 1, value });
      for (const f of changed) {
        write(table.at(f.id), term[f.id]);
        logs.push([time, name, '덮어쓰기', id, f.column, current[f.id], term[f.id]]);
      }
      if (changed.some((f) => f.id === 'categoryCode')) {
        term.category = table.categories.get(term.categoryCode);
        write(table.at('category'), term.category);
      }
      write(table.updatedAt, time);
      write(table.revisionAt, term.revision);
      places.delete(id); // 한 묶음에서 같은 용어를 두 번 고치지 않는다.
      return { status: 'updated', id };
    };

    const results = items.map((item) => {
      const values = App.cleanValues_(item.values, table.editFields);
      return item.id === undefined || item.id === null ? addOne(values) : overwriteOne(item.id, item.before, values);
    });
    if (!added.length && !cells.length) return { ok: true, version: App.dataVersion_(App.props_()), results };

    const version = App.writeTerms_(() => {
      if (added.length) {
        const lastId = added[added.length - 1].id;
        PropertiesService.getScriptProperties().setProperty('LAST_TERM_NUMBER', String(firstNumber + added.length - 1));
        // 용어마다 적으면 이전 기록이 모두 밀려나므로 새 용어는 묶어서 한 줄로 적는다.
        logs.push([time, name, '가져오기', '', '', '', `새 용어 ${added.length}개 (${added[0].id}~${lastId})`]);
      }
      App.writeLog_(logs);
      App.writeCells_(table.sheet, cells);
      if (added.length) {
        App.appendRows_(table.sheet, added.map((term) => {
          const row = table.headers.map(() => '');
          for (const c of table.columns) row[c.index] = term[c.id];
          row[table.updatedAt] = time;
          row[table.revisionAt] = 1;
          return row;
        }));
      }
    });
    return { ok: true, version, results };
  },

  // ── 교사: 항목, 분야, 학교 정보 ─────────────────────────

  invalidSetting_(message) {
    return App.fail_('invalid_setting', message);
  },

  // 설정에 적을 짧은 글
  settingText_(value, title, max, required) {
    if (typeof value !== 'string') throw App.fail_('bad_request', '저장할 내용이 올바르지 않습니다. 화면을 새로고침해 주세요.');
    const text = value.normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    if (required && !text) throw App.invalidSetting_(`${title}을(를) 적어 주세요.`);
    if ([...text].length > max) throw App.invalidSetting_(`${title}은(는) ${max}자 이내로 적어 주세요.`);
    return text;
  },

  writeSettingLog_(name, text) {
    App.writeLog_([[App.now_(), name, '설정', '', '', '', text.slice(0, 1000)]]);
  },

  checkSettingSame_(before, current) {
    if (JSON.stringify(before) !== JSON.stringify(current)) {
      throw App.fail_('conflict', '그 사이에 다른 사람이 이 설정을 바꿨습니다. 새 내용을 불러온 뒤 다시 고쳐 주세요.');
    }
  },

  // 항목은 지우지 않고 끄기만 한다. 그래서 받은 목록에는 지금 있는 항목이 모두 들어 있어야 한다.
  saveFields_(request, name, table) {
    const current = App.fieldSettings_(table.fields);
    const fields = App.cleanFields_(request.fields, current);
    if (JSON.stringify(fields) === JSON.stringify(current)) return { ok: true, version: App.dataVersion_(App.props_()) };
    App.checkSettingSame_(request.before, current);

    const version = App.writeTerms_(() => {
      const plan = App.openTable_('항목설정');
      const columns = { name: '항목 이름', type: '종류', enabled: '사용', list: '목록', detail: '상세', book: '책', search: '검색' };
      const switches = ['사용', '목록', '상세', '책', '검색'];
      const titles = table.fields.map((f) => f.column).filter(Boolean).concat(table.headers.filter(Boolean));
      const newTitle = (text) => { // 같은 제목의 열이 이미 있으면 뒤에 숫자를 붙인다.
        let title = text;
        for (let n = 2; titles.includes(title); n += 1) title = `${text} ${n}`;
        titles.push(title);
        return title;
      };
      App.writeSettingLog_(name, App.describeFields_(current, fields));

      const cells = [];
      const newRows = [];
      const newColumns = [];
      fields.forEach((field, i) => {
        const place = plan.rows.findIndex((row) => row[plan.at('항목ID') - 1].trim() === field.id);
        const old = current.find((f) => f.id === field.id);
        let title = old ? table.fields.find((f) => f.id === field.id).column : '';
        const values = { 순서: i + 1, 선택지: field.options.join(', ') };
        for (const [id, column] of Object.entries(columns)) values[column] = field[id];
        if (!title) {
          title = newTitle(field.name);
          values['용어 시트 제목'] = title;
        }
        if ((field.enabled || !old) && !table.headers.includes(title)) newColumns.push(title);
        if (!old) {
          newRows.push(plan.headers.map((h) => (h === '항목ID' ? field.id : h in values ? values[h] : '')));
          return;
        }
        for (const [column, value] of Object.entries(values)) {
          const text = plan.rows[place][plan.at(column) - 1] || '';
          const same = typeof value === 'boolean' ? value === (text.trim().toUpperCase() === 'TRUE') : String(value) === text.trim();
          if (!same) cells.push({ row: place + 2, column: plan.at(column), value });
        }
      });
      App.addTitles_(table.sheet, table.headers, newColumns);
      App.writeCells_(plan.sheet, cells);
      if (newRows.length) {
        const start = plan.sheet.getLastRow() + 1;
        App.makeRoom_(plan.sheet, start + newRows.length - 1);
        // 체크 칸을 만들면 값이 꺼짐으로 바뀌므로 먼저 만들고 값을 쓴다.
        for (const title of switches) plan.sheet.getRange(start, plan.at(title), newRows.length, 1).insertCheckboxes();
        App.writeRows_(plan.sheet, start, 1, newRows);
      }
    });
    return { ok: true, version };
  },

  // 받은 항목을 fieldSettings_와 같은 모양으로 다듬는다.
  cleanFields_(list, current) {
    if (!Array.isArray(list) || list.some((f) => !f || typeof f !== 'object')) throw App.fail_('bad_request', '저장할 항목이 없습니다.');
    const ids = list.map((f) => f.id);
    if (new Set(ids).size !== ids.length || current.some((f) => !ids.includes(f.id))) {
      throw App.fail_('conflict', '항목 목록이 지금 시트와 다릅니다. 새 내용을 불러온 뒤 다시 고쳐 주세요.');
    }
    if (list.length > App.MAX_FIELDS_) throw App.invalidSetting_(`항목은 ${App.MAX_FIELDS_}개까지 만들 수 있습니다.`);
    const fields = list.map((f) => {
      const old = current.find((c) => c.id === f.id);
      const isAdded = typeof f.id === 'string' && /^x[0-9a-f]{12}$/.test(f.id); // 교사가 더한 항목의 내부 번호
      if (!old && !isAdded) throw App.fail_('bad_request', '항목의 내부 번호가 올바르지 않습니다. 화면을 새로고침해 주세요.');
      const name = App.settingText_(f.name, '항목 이름', 20, true);
      if (['enabled', 'list', 'detail', 'book', 'search'].some((id) => typeof f[id] !== 'boolean')) {
        throw App.fail_('bad_request', '저장할 항목이 올바르지 않습니다.');
      }
      const type = isAdded ? f.type : old.type;
      if (isAdded && !App.FIELD_TYPES_.includes(type)) throw App.invalidSetting_(`'${name}' 항목의 종류를 골라 주세요.`);
      if (old && old.required && old.enabled && !f.enabled) throw App.invalidSetting_(`'${name}' 항목은 꼭 필요해서 끌 수 없습니다.`);
      let options = old ? old.options : [];
      if (isAdded) {
        options = type === '선택' && Array.isArray(f.options) ? App.splitOptions_(f.options.map(String).join(',').normalize('NFC')) : [];
        if (type === '선택' && !options.length) throw App.invalidSetting_(`'${name}' 항목에서 고를 말을 쉼표로 나누어 적어 주세요.`);
        if (options.length > 50 || options.some((o) => o.length > 30)) throw App.invalidSetting_('고를 말은 50개까지, 하나에 30자 이내로 적어 주세요.');
      }
      return {
        id: f.id, name, type, required: old ? old.required : false, enabled: f.enabled,
        list: f.list, detail: f.detail, book: f.book, search: f.search, options,
      };
    });
    const names = fields.map((f) => App.simple_(f.name));
    const same = fields.find((f, i) => names.indexOf(names[i]) !== i);
    if (same) throw App.invalidSetting_(`'${same.name}' 이름을 쓰는 항목이 두 개입니다. 다른 이름으로 적어 주세요.`);
    return fields;
  },

  describeFields_(before, after) {
    const words = [];
    for (const field of after) {
      const old = before.find((f) => f.id === field.id);
      if (!old) words.push(`항목 추가: ${field.name}`);
      else if (old.name !== field.name) words.push(`항목 이름: ${old.name} → ${field.name}`);
      else if (old.enabled !== field.enabled) words.push(`${field.name} ${field.enabled ? '켬' : '끔'}`);
    }
    return words.join(', ') || '항목의 순서나 표시할 곳을 바꿈';
  },

  cleanCategories_(list) {
    if (!Array.isArray(list) || list.some((c) => !c || typeof c !== 'object')) throw App.fail_('bad_request', '저장할 분야가 올바르지 않습니다.');
    const categories = list.map((c) => {
      const code = App.settingText_(c.code, '분야코드', 20, true);
      const name = App.settingText_(c.name, `${code}의 분야 이름`, 30, true);
      if (!/^#[0-9a-f]{6}$/i.test(c.color)) throw App.invalidSetting_(`${code}의 색을 다시 골라 주세요.`);
      return { from: typeof c.from === 'string' ? c.from : '', code, name, color: c.color.toUpperCase() };
    });
    const codes = categories.map((c) => c.code);
    const same = codes.find((code, i) => codes.indexOf(code) !== i);
    if (same) throw App.invalidSetting_(`분야코드 ${same}이(가) 두 번 있습니다.`);
    return categories;
  },

  appendCategories_(table, categories, count) {
    const rows = categories.map((c, i) => {
      const values = { 분야코드: c.code, 분야: c.name, '표시 색': c.color, 순서: count + i + 1 };
      return table.headers.map((title) => (title in values ? values[title] : ''));
    });
    if (rows.length) App.appendRows_(table.sheet, rows);
  },

  // 분야코드를 바꾸면 그 코드를 쓰는 용어도 함께 바꾼다. 쓰는 용어가 있는 분야는 지울 수 없다.
  saveCategories_(request, name, table) {
    const current = App.readCategories_();
    const wanted = App.cleanCategories_(request.categories);
    const shape = (list) => JSON.stringify(list.map((c) => [c.code, c.name, c.color.toUpperCase()]));
    if (shape(wanted) === shape(current)) return { ok: true, version: App.dataVersion_(App.props_()) };
    App.checkSettingSame_(request.before, current);
    const kept = wanted.filter((c) => c.from);
    if (new Set(kept.map((c) => c.from)).size !== kept.length || kept.some((c) => !current.some((old) => old.code === c.from))) {
      throw App.fail_('bad_request', '고칠 분야를 찾지 못했습니다. 화면을 새로고침해 주세요.');
    }

    const codeAt = table.at('categoryCode');
    const nameAt = table.at('category');
    const rowsOf = (code) => {
      const rows = [];
      table.rows.forEach((row, i) => { if (row[codeAt].trim() === code) rows.push(i + 2); });
      return rows;
    };
    const removed = current.filter((old) => !kept.some((c) => c.from === old.code));
    for (const { code } of removed) {
      const count = rowsOf(code).length;
      if (count) throw App.invalidSetting_(`분야 ${code}을(를) 쓰는 용어가 ${count}개 있어 지울 수 없습니다. 용어의 분야코드를 먼저 바꿔 주세요.`);
    }

    const version = App.writeTerms_(() => {
      const sheetTable = App.openTable_('분야');
      const words = removed.map((c) => `분야 삭제: ${c.code} ${c.name}`);
      const cells = [];
      const fills = [];
      const placeOf = (code) => sheetTable.rows.findIndex((row) => row[sheetTable.at('분야코드') - 1].trim() === code);
      wanted.forEach((c, i) => {
        if (!c.from) {
          words.push(`분야 추가: ${c.code} ${c.name}`);
          return;
        }
        const old = current.find((o) => o.code === c.from);
        const row = placeOf(c.from) + 2;
        const write = (title, value) => cells.push({ row, column: sheetTable.at(title), value });
        if (c.code !== old.code) write('분야코드', c.code);
        if (c.name !== old.name) write('분야', c.name);
        if (c.color !== old.color.toUpperCase()) write('표시 색', c.color);
        if (String(sheetTable.rows[row - 2][sheetTable.at('순서') - 1] || '') !== String(i + 1)) write('순서', i + 1);
        if (c.code === old.code && c.name === old.name) return;
        words.push(`분야: ${old.code} ${old.name} → ${c.code} ${c.name}`);
        const rows = rowsOf(old.code);
        if (c.code !== old.code) fills.push([codeAt + 1, rows, c.code]);
        fills.push([nameAt + 1, rows.filter((n) => table.rows[n - 2][nameAt].trim() !== c.name), c.name]);
      });
      App.writeSettingLog_(name, words.join(', ') || '분야의 순서나 색을 바꿈');
      for (const [column, rows, text] of fills) App.fillSame_(table.sheet, column, rows, text);
      App.writeCells_(sheetTable.sheet, cells);
      wanted.forEach((c, i) => { if (!c.from) App.appendCategories_(sheetTable, [c], i); });
      removed.map((c) => placeOf(c.code) + 2).sort((a, b) => b - a).forEach((row) => App.deleteRows_(sheetTable.sheet, row, 1));
    });
    return { ok: true, version };
  },

  // '설정' 시트의 값을 바꾼다. 없는 이름이면 아래에 더한다.
  writeSettings_(values) {
    const table = App.openTable_('설정');
    for (const [title, value] of Object.entries(values)) {
      const place = table.rows.findIndex((row) => row[table.at('이름') - 1].trim() === title);
      if (place >= 0) App.writeRows_(table.sheet, place + 2, table.at('값'), [[value]]);
      else App.appendRows_(table.sheet, [table.headers.map((h) => (h === '이름' ? title : h === '값' ? value : ''))]);
    }
  },

  saveSchool_(request, name) {
    const values = request.values && typeof request.values === 'object' ? request.values : {};
    const wanted = {
      name: App.settingText_(values.name, '학교명', 40, false),
      title: App.settingText_(values.title, '사전 이름', 30, true),
      year: App.settingText_(values.year, '발행 연도', 20, false),
    };
    const settings = new Map(App.readTable_('설정').map((row) => [row['이름'], row['값']]));
    const current = { name: settings.get('학교명') || '', title: settings.get('사전 이름') || '항공용어사전', year: settings.get('발행 연도') || '' };
    if (JSON.stringify(wanted) === JSON.stringify(current)) return { ok: true, version: App.dataVersion_(App.props_()) };
    App.checkSettingSame_(request.before, current);
    const version = App.writeTerms_(() => {
      App.writeSettings_({ 학교명: wanted.name, '사전 이름': wanted.title, '발행 연도': wanted.year });
      App.writeSettingLog_(name, '학교 정보를 바꿈');
    });
    return { ok: true, version };
  },

  // 그림 파일은 비공개 드라이브 폴더에 두고, 시트에는 파일 번호만 적는다. 이전 로고 파일은 지우지 않는다.
  saveLogo_(request, props) {
    const logo = request.logo;
    let screen = '';
    let print = '';
    if (logo !== null) {
      if (!logo || typeof logo !== 'object') throw App.fail_('bad_request', '로고 파일이 없습니다.');
      const images = [App.logoBlob_(logo.screen, '화면용', App.LOGO_MAX_BYTES_), App.logoBlob_(logo.print, '인쇄용', App.PRINT_LOGO_MAX_BYTES_)];
      const folder = App.driveFolder_('LOGO_FOLDER_ID', App.LOGO_NAME_);
      [screen, print] = images.map((blob) => folder.createFile(blob).getId());
    }
    return App.change_(request, props, (_, name) => {
      const version = App.writeTerms_(() => {
        App.writeSettings_({ '로고 파일 번호': screen, '인쇄용 로고 파일 번호': print });
        App.writeSettingLog_(name, logo ? '로고를 바꿈' : '로고를 뺌');
      });
      return { ok: true, version };
    });
  },

  // 인쇄용 로고는 크므로 교사가 책을 만들 때만 따로 보낸다. 시트는 읽기만 한다.
  printLogo_() {
    const row = App.readTable_('설정').find((r) => r['이름'] === '인쇄용 로고 파일 번호');
    const logo = App.readLogo_(row && row['값'], App.PRINT_LOGO_MAX_BYTES_);
    if (logo.failed) throw App.fail_('server_error', '드라이브에서 인쇄용 로고를 읽지 못했습니다.');
    return { ok: true, logo: logo.uri };
  },

  // 이름이 아니라 파일의 첫 부분을 보고 PNG나 JPG인지 확인한다.
  logoBlob_(image, kind, maxBytes) {
    const data = image && typeof image.data === 'string' ? image.data : '';
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw App.fail_('bad_request', '로고 파일을 읽지 못했습니다.');
    if (data.length > Math.ceil(maxBytes / 3) * 4) throw App.invalidSetting_('로고 파일이 너무 큽니다.');
    const bytes = Utilities.base64Decode(data);
    const starts = (...head) => head.every((byte, i) => (bytes[i] & 255) === byte);
    const type = starts(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) ? 'image/png' : starts(0xFF, 0xD8, 0xFF) ? 'image/jpeg' : '';
    if (!type || type !== image.type) throw App.invalidSetting_('로고는 PNG나 JPG 파일만 쓸 수 있습니다.');
    return Utilities.newBlob(bytes, type, `${App.LOGO_NAME_} ${kind} ${App.now_().replace(/:/g, '')}.${type === 'image/png' ? 'png' : 'jpg'}`);
  },

  // 정한 코드는 변환한 값만 저장하고, 대답과 기록에도 넣지 않는다.
  saveStudentCode_(request, name) {
    const code = App.cleanSecret_(request.code);
    const problem = App.setStudentCode_(code);
    if (problem) throw App.invalidSetting_(problem);
    App.writeSettingLog_(name, '학생 입장 코드를 바꿈');
    return { ok: true };
  },

  // ── 교사: 오류 신고 확인 ────────────────────────────────

  // 최근 것부터 300건. all이 아니면 처리하지 않은 것만 보낸다. row는 시트의 줄 번호이다.
  reports_(request) {
    const items = App.readTable_('오류신고').map((row, i) => ({
      row: i + 2, time: row['신고일시'], termId: row['용어ID'], en: row['영문'], text: row['의견'],
      status: row['처리 상태'], done: row['처리 상태'] === App.REPORT_DONE_,
    })).filter((item) => item.text && (request.all === true || !item.done)).reverse();
    return { ok: true, items: items.slice(0, App.REPORTS_TO_SHOW_), total: items.length };
  },

  // 시트를 정렬했거나 줄을 지웠을 수 있으므로, 그 줄의 내용이 보던 것과 같은지 확인한다.
  markReport_(request) {
    const item = App.readTable_('오류신고')[Number(request.row) - 2];
    if (!item || item['신고일시'] !== request.time || item['용어ID'] !== request.termId || item['의견'] !== request.text) {
      throw App.fail_('not_found', '신고 목록이 그 사이에 바뀌었습니다. 새 목록에서 다시 눌러 주세요.');
    }
    const table = App.openTable_('오류신고');
    App.writeRows_(table.sheet, Number(request.row), table.at('처리 상태'), [[request.done === true ? App.REPORT_DONE_ : '']]);
    return { ok: true };
  },

  // ── 시트 읽고 쓰기 ──────────────────────────────────────

  sheet_(name) {
    const sheet = SpreadsheetApp.getActive().getSheetByName(name);
    if (!sheet) throw App.fail_('not_ready', '시트에서 [사전 관리 > 2. 처음 설정]을 먼저 실행해 주세요.');
    return sheet;
  },

  // 시트에 보이는 글자 그대로 읽는다.
  readSheet_(name) {
    const [headers, ...rows] = App.sheet_(name).getDataRange().getDisplayValues();
    return { headers: headers.map((h) => h.trim()), rows };
  },

  // 제목으로 값을 찾을 수 있게 읽는다. 제목이 없는 칸은 undefined가 되지 않게 빈 글자로 둔다.
  readTable_(name) {
    const { headers, rows } = App.readSheet_(name);
    const titles = App.sheetPlans_().find(([sheetName]) => sheetName === name)[1][0];
    return rows.map((row) => Object.fromEntries(titles.map((title) => {
      const index = headers.indexOf(title);
      return [title, index < 0 ? '' : row[index].trim()];
    })));
  },

  // 시트에 쓸 때는 반드시 이 함수를 쓴다.
  writeRows_(sheet, row, column, rows) {
    App.makeRoom_(sheet, row + rows.length - 1);
    sheet.getRange(row, column, rows.length, rows[0].length).setValues(rows.map((r) => r.map(App.plainText_)));
  },

  makeRoom_(sheet, lastRow) {
    const missing = lastRow - sheet.getMaxRows();
    if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
  },

  // 앞에 작은따옴표를 붙이면 시트는 =, +, -, @로 시작해도 글자로만 다룬다. 따옴표는 시트에 보이지 않는다.
  plainText_(value) {
    return typeof value === 'string' && value !== '' ? `'${value}` : value;
  },

  // 용어ID가 빈 줄에 새 ID를 붙인다. 지운 용어의 ID는 다시 쓰지 않는다.
  fillTermIds_() {
    const { headers, rows } = App.readSheet_('용어');
    const column = headers.indexOf('용어ID');
    if (column < 0) {
      console.warn('용어 시트에 용어ID 제목이 없어 ID를 붙이지 못했습니다.');
      return;
    }
    const needsId = rows.map((row) => !row[column].trim() && row.some((cell) => cell.trim()));
    if (!needsId.includes(true)) return;

    let last = App.lastTermNumber_(rows.map((row) => row[column]));
    const writes = []; // 이어진 빈 줄은 한 번에 쓴다.
    needsId.forEach((needed, i) => {
      if (!needed) return;
      last += 1;
      if (!needsId[i - 1]) writes.push({ row: i + 2, ids: [] });
      writes[writes.length - 1].ids.push([App.termId_(last)]);
    });
    PropertiesService.getScriptProperties().setProperty('LAST_TERM_NUMBER', String(last));
    const sheet = App.sheet_('용어');
    for (const { row, ids } of writes) App.writeRows_(sheet, row, column + 1, ids);
    SpreadsheetApp.flush();
  },

  termId_(number) {
    return `T${String(number).padStart(5, '0')}`;
  },

  // 지금까지 쓴 가장 큰 번호. ids는 용어 시트에 있는 용어ID이다.
  lastTermNumber_(ids) {
    let last = Number(App.props_().LAST_TERM_NUMBER || 0);
    for (const id of [...ids, ...App.readTable_('휴지통').map((row) => row['용어ID'])]) {
      const match = /^T(\d{1,9})$/.exec(id.trim());
      if (match) last = Math.max(last, Number(match[1]));
    }
    return last;
  },

  // 흩어진 칸에 쓴다. 위아래로 이어진 칸은 한 번에 쓴다. cells: [{ row, column, value }]
  writeCells_(sheet, cells) {
    const runs = [];
    for (const cell of [...cells].sort((a, b) => a.column - b.column || a.row - b.row)) {
      const last = runs[runs.length - 1];
      if (last && last.column === cell.column && last.row + last.values.length === cell.row) last.values.push([cell.value]);
      else runs.push({ row: cell.row, column: cell.column, values: [[cell.value]] });
    }
    for (const { row, column, values } of runs) App.writeRows_(sheet, row, column, values);
  },

  // 한 열의 여러 줄에 같은 글을 쓴다. 용어 수천 개의 분야코드를 바꿀 때도 요청이 몇 번뿐이다.
  fillSame_(sheet, column, rows, text) {
    const runs = [];
    for (const row of rows) {
      const last = runs[runs.length - 1];
      if (last && last[1] + 1 === row) last[1] = row;
      else runs.push([row, row]);
    }
    const letter = App.columnLetter_(column);
    for (let i = 0; i < runs.length; i += 500) {
      sheet.getRangeList(runs.slice(i, i + 500).map(([from, to]) => `${letter}${from}:${letter}${to}`))
        .setValue(App.plainText_(text));
    }
  },

  columnLetter_(column) {
    let letters = '';
    for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
    return letters;
  },

  // 설정용 시트를 고치려고 연다. 새 버전에서 생긴 제목이 없으면 맨 뒤에 더한다. at(제목)은 열 번호이다.
  openTable_(name) {
    const sheet = App.sheet_(name);
    const { headers, rows } = App.readSheet_(name);
    const titles = App.sheetPlans_().find(([sheetName]) => sheetName === name)[1][0];
    App.addTitles_(sheet, headers, titles.filter((title) => !headers.includes(title)));
    return { sheet, headers, rows, at: (title) => headers.indexOf(title) + 1 };
  },

  addTitles_(sheet, headers, titles) {
    if (!titles.length) return;
    const missing = headers.length + titles.length - sheet.getMaxColumns();
    if (missing > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missing);
    App.writeRows_(sheet, 1, headers.length + 1, [titles]);
    headers.push(...titles);
  },

  appendRows_(sheet, rows) {
    App.writeRows_(sheet, sheet.getLastRow() + 1, 1, rows);
  },

  // 제목 아래의 줄을 모두 지우면 구글이 오류를 내므로, 그럴 때는 빈 줄을 먼저 더한다.
  deleteRows_(sheet, row, count) {
    if (sheet.getMaxRows() - count < 2) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
    sheet.deleteRows(row, count);
  },

  // ── 그 밖의 도구 ────────────────────────────────────────

  props_() {
    return PropertiesService.getScriptProperties().getProperties();
  },

  dataVersion_(props) {
    return Number(props.DATA_VERSION || 0);
  },

  // 용어나 설정을 바꾼 뒤에 부른다. withLock_ 안에서만 쓴다. 새 번호를 돌려준다.
  bumpVersion_() {
    SpreadsheetApp.flush();
    const version = App.dataVersion_(App.props_()) + 1;
    PropertiesService.getScriptProperties().setProperty('DATA_VERSION', String(version));
    return version;
  },

  // 동시에 고치지 못하게 한 번에 하나씩 처리한다. 안에서 다시 부르지 않는다.
  withLock_(waitMs, work) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(waitMs)) throw App.fail_('busy', '요청이 몰리고 있습니다. 잠시 뒤 다시 해 주세요.', { retryAfter: 5 });
    try {
      return work();
    } finally {
      lock.releaseLock();
    }
  },

  now_() {
    return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  },

  // 내 드라이브의 폴더. 만든 폴더의 번호는 스크립트 속성에 적어 둔다. 따로 공유하지 않으므로 본인만 볼 수 있다.
  driveFolder_(property, name) {
    const props = PropertiesService.getScriptProperties();
    const id = props.getProperty(property);
    if (id) {
      try {
        const folder = DriveApp.getFolderById(id);
        if (!folder.isTrashed()) return folder;
      } catch (error) { /* 폴더가 완전히 지워졌으면 새로 만든다. */ }
    }
    const folder = DriveApp.createFolder(name);
    props.setProperty(property, folder.getId());
    return folder;
  },
};
