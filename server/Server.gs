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
// 실패하면 { ok: false, error: '영문 이름', message: '안내 글' }. 기다려야 하면 retryAfter(초)도 보낸다.
//   not_ready, code_not_set, password_not_set, wrong_code, wrong_password,
//   invalid_key(입장 열쇠나 로그인이 유효하지 않음), too_many, busy, bad_request, server_error
//
// 이름이 _로 끝나는 것은 이 파일 안에서만 쓴다.
const App = {
  VERSION: '0.1.0',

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
    if (!App.teacher_(request, props)) App.requireStudent_(request, props);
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
    const basicIds = App.BASIC_FIELDS_.map((f) => f[0]);
    const columns = [{ id: 'id', index: headers.indexOf('용어ID') }];
    for (const field of App.readFields_()) {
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

    const used = columns.filter((c) => c.index >= 0);
    const at = (id) => used.findIndex((c) => c.id === id);
    const [id, en, ko, category, code] = ['id', 'en', 'ko', 'category', 'categoryCode'].map(at);
    const values = rows.map((row) => used.map((c) => row[c.index].trim()))
      .filter((row) => row[id] && (row[en] || row[ko]));
    for (const row of values) row[category] = names.get(row[code]) || row[category];
    return { keep: true, data: { ok: true, version, fields: used.map((c) => c.id), rows: values } };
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
      App.writeRows_(sheet, sheet.getLastRow() + 1, 1, [[time, term['용어ID'], term['영문'] || '', text, '']]);
      SpreadsheetApp.flush();
      props.setProperty('REPORT_COUNT', JSON.stringify({ day, count: count + 1 }));
    });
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

    const props = PropertiesService.getScriptProperties();
    const usedIds = [...rows.map((row) => row[column]), ...App.readTable_('휴지통').map((row) => row['용어ID'])];
    let last = Number(props.getProperty('LAST_TERM_NUMBER') || 0);
    for (const id of usedIds) {
      const match = /^T(\d{1,9})$/.exec(id.trim());
      if (match) last = Math.max(last, Number(match[1]));
    }

    const writes = []; // 이어진 빈 줄은 한 번에 쓴다.
    needsId.forEach((needed, i) => {
      if (!needed) return;
      last += 1;
      if (!needsId[i - 1]) writes.push({ row: i + 2, ids: [] });
      writes[writes.length - 1].ids.push([`T${String(last).padStart(5, '0')}`]);
    });
    props.setProperty('LAST_TERM_NUMBER', String(last));
    const sheet = App.sheet_('용어');
    for (const { row, ids } of writes) App.writeRows_(sheet, row, column + 1, ids);
    SpreadsheetApp.flush();
  },

  // ── 그 밖의 도구 ────────────────────────────────────────

  props_() {
    return PropertiesService.getScriptProperties().getProperties();
  },

  dataVersion_(props) {
    return Number(props.DATA_VERSION || 0);
  },

  // 용어나 설정을 바꾼 뒤에 부른다. withLock_ 안에서만 쓴다.
  bumpVersion_() {
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties()
      .setProperty('DATA_VERSION', String(App.dataVersion_(App.props_()) + 1));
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
