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
//   { action: 'teacherData', teacherKey }      → { ok, version, school, fields, categories, editFields, terms: { fields, rows } }
//   { action: 'saveTerm', teacherKey, id, revision, before, values, allowDuplicate, revert } → { ok, version, term }
//       id가 없으면 새 용어. values는 바꿀 항목만, before는 고치기 전에 보던 내용. revert는 기록에 '되돌리기'로 남긴다.
//   { action: 'deleteTerm', teacherKey, id, revision, before } → { ok, version }
//   { action: 'trash', teacherKey }            → { ok, items: [{ id, en, ko, deletedAt, name }] }
//   { action: 'restoreTerm', teacherKey, id }  → { ok, version, term }
//   { action: 'history', teacherKey, termId, count } → { ok, items: [{ time, name, work, termId, field, title, before, after }], more }
// 실패하면 { ok: false, error: '영문 이름', message: '안내 글' }. 기다려야 하면 retryAfter(초)도 보낸다.
//   not_ready, code_not_set, password_not_set, wrong_code, wrong_password,
//   invalid_key(입장 열쇠나 로그인이 유효하지 않음), too_many, busy, bad_request, server_error,
//   not_found(없는 용어), invalid_term(fields에 항목별 안내), duplicate(duplicates에 같은 용어),
//   conflict(그 사이 바뀜. current에 지금 내용, changedBy에 고친 사람)
//
// 이름이 _로 끝나는 것은 이 파일 안에서만 쓴다.
const App = {
  VERSION: '0.2.0',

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
      [id, name, name, type, i + 1, i < App.BASIC_FIELDS_.length, ...show]);
    return [
      ['용어', [['용어ID', ...names, '수정일시', '수정번호']]],
      ['분야', [['분야코드', '분야', '표시 색', '순서']]],
      // '항목 이름'은 화면에 보이는 이름, '용어 시트 제목'은 자료가 들어 있는 열의 제목이다.
      // 둘을 나누어 두어 항목 이름을 바꿔도 자료가 끊기지 않는다.
      ['항목설정', [
        ['항목ID', '항목 이름', '용어 시트 제목', '종류', '순서', '사용', '목록', '상세', '책', '검색'],
        ...fieldRows,
      ]],
      ['설정', [
        ['이름', '값'], ['학교명', ''], ['사전 이름', '항공용어사전'], ['발행 연도', ''], ['로고 파일 번호', ''],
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
    });
  },

  changePassword() {
    App.askSecret_('교사 비밀번호 정하기', '새 비밀번호를 10자 이상 입력해 주세요.\n기존 로그인은 모두 풀립니다.', 10,
      (password) => {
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
    App.askSecret_('학생 입장 코드 정하기', '새 입장 코드를 8자 이상 입력해 주세요.\n모든 학생이 새 코드를 다시 입력해야 합니다.', 8,
      (code) => {
        const props = App.props_();
        if (App.matches_(code, props.TEACHER_PASSWORD)) return '교사 비밀번호와 다른 입장 코드를 정해 주세요.';
        PropertiesService.getScriptProperties().setProperties({
          STUDENT_CODE: App.makeHash_(code),
          CODE_NUMBER: String(Number(props.CODE_NUMBER || 0) + 1), // 이전 입장 열쇠를 모두 무효로 한다.
          SIGN_SECRET: props.SIGN_SECRET || App.randomText_(),
        });
        return null;
      });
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
    const props = PropertiesService.getScriptProperties();
    const folder = App.backupFolder_(props);
    const time = App.now_().replace(/:/g, '');
    SpreadsheetApp.flush();
    DriveApp.getFileById(SpreadsheetApp.getActive().getId()).makeCopy(`${App.BACKUP_NAME_} ${time}`, folder);

    const backups = [];
    const files = folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (file.getName().startsWith(`${App.BACKUP_NAME_} `)) backups.push(file);
    }
    backups.sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime());
    backups.slice(App.BACKUPS_TO_KEEP_).forEach((file) => file.setTrashed(true));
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

  // ── 비밀번호 변환 ───────────────────────────────────────

  askSecret_(title, message, minLength, save) {
    const ui = SpreadsheetApp.getUi();
    const answer = ui.prompt(title, message, ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    const secret = answer.getResponseText().normalize('NFC').trim();
    const length = [...secret].length;
    let problem = null;
    if (length < minLength) problem = `${minLength}자 이상으로 정해 주세요. 바뀌지 않았습니다.`;
    else if (length > App.MAX_SECRET_LENGTH_) problem = `${App.MAX_SECRET_LENGTH_}자 이내로 정해 주세요. 바뀌지 않았습니다.`;
    else problem = App.withLock_(30000, () => save(secret));
    ui.alert(problem || '저장했습니다. 저장한 값은 다시 볼 수 없으니 따로 적어 두세요.');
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
    const logo = App.readLogo_(settings.get('로고 파일 번호'));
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

  readLogo_(fileId) {
    if (!fileId) return { uri: '', failed: false };
    try {
      const blob = DriveApp.getFileById(fileId).getBlob();
      const type = blob.getContentType();
      const bytes = blob.getBytes();
      if (!['image/png', 'image/jpeg'].includes(type) || bytes.length > App.LOGO_MAX_BYTES_) {
        console.warn('로고는 1MB 이하의 PNG나 JPG만 쓸 수 있습니다.');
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
      editFields: table.editFields.map((f) => ({ id: f.id, name: f.name, type: f.type, required: f.required })),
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
  changeTerms_(request, props, work) {
    App.requireTeacher_(request, props);
    return App.withLock_(20000, () => {
      const teacher = App.requireTeacher_(request, App.props_());
      return work(request, teacher.name, App.openTerms_());
    });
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
      headers, rows, columns, at, revisionAt, updatedAt,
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

  checkTerm_(table, term, changed) {
    const problems = {};
    for (const field of table.editFields) {
      const value = term[field.id];
      if (field.required && !value) problems[field.id] = '꼭 적어야 합니다.';
      else if (field.id === 'categoryCode' && !table.categories.has(value)) {
        problems[field.id] = `분야 시트에 없는 코드입니다: ${value}`;
      } else if (changed.includes(field) && value) {
        if (value.length > App.TERM_TEXT_LENGTH_) problems[field.id] = `${App.TERM_TEXT_LENGTH_}자 이내로 적어 주세요.`;
        else if (field.type === '숫자' && !Number.isFinite(Number(value))) problems[field.id] = '숫자로 적어 주세요.';
        else if (field.type === '그림 주소' && !/^https:\/\//i.test(value)) problems[field.id] = 'https://로 시작하는 주소를 적어 주세요.';
      }
    }
    const names = table.editFields.filter((f) => problems[f.id]).map((f) => f.name);
    if (names.length) throw App.fail_('invalid_term', `저장하지 못했습니다. 확인할 항목: ${names.join(', ')}`, { fields: problems });
  },

  // 새로 적은 영문이나 약어가 다른 용어에도 있는지 본다. 대소문자와 띄어쓰기 개수 차이는 무시한다.
  checkDuplicate_(table, term, changed) {
    const simple = (text) => text.toLowerCase().replace(/\s+/g, ' ');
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
    const missing = row + rows.length - 1 - sheet.getMaxRows();
    if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
    sheet.getRange(row, column, rows.length, rows[0].length).setValues(rows.map((r) => r.map(App.plainText_)));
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

  backupFolder_(props) {
    const id = props.getProperty('BACKUP_FOLDER_ID');
    if (id) {
      try {
        const folder = DriveApp.getFolderById(id);
        if (!folder.isTrashed()) return folder;
      } catch (error) { /* 폴더가 완전히 지워졌으면 새로 만든다. */ }
    }
    const folder = DriveApp.createFolder(App.BACKUP_NAME_);
    props.setProperty('BACKUP_FOLDER_ID', folder.getId());
    return folder;
  },
};
