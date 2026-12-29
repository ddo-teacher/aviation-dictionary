// 구글 서비스를 흉내 내어 server/Server.gs를 검사한다. 비밀번호와 코드, 학교명은 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { SERVER_CODE, createGoogle } from './helpers/fake-google.js';
import { hasWord } from './helpers/has-word.js';

const PASSWORD = 'teacher-test-pw1';
const CODE = '4826';
const SCHOOL = '비밀학교표시';
const LOGO = Buffer.from('비밀로고그림');
const TERM = { 영문: 'Lift', 한글용어: '비밀용어양력', 약어: '', 해설: '비밀해설\n둘째 줄', 분야코드: 'AE' };
// 입장하지 않은 사람에게 하나라도 나가면 안 되는 글자
const SECRETS = [SCHOOL, LOGO.toString('base64'), 'Lift', '비밀용어양력', '비밀해설', '비밀분야', '한글 발음', 'T00001'];

function ready({ terms = [TERM] } = {}) {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('설정').set('학교명', '값', SCHOOL);
  google.sheet('설정').set('로고 파일 번호', '값', google.drive.addFile('logo', LOGO, 'image/png').getId());
  google.sheet('분야').add({ 분야코드: 'AE', 분야: '비밀분야', '표시 색': '#0B5C8A', 순서: 1 });
  google.sheet('용어').add(...terms);
  google.run('onSheetChange', { changeType: 'EDIT' });
  google.answer('changePassword', PASSWORD);
  google.answer('changeStudentCode', CODE);
  return google;
}
const enter = (google, code = CODE) => google.post({ action: 'enter', code }).studentKey;
const login = (google) => google.post({ action: 'login', password: PASSWORD, name: '김교사' }).teacherKey;
const version = (google, studentKey) => google.post({ action: 'dataVersion', studentKey }).version;

function assertNoLeak(text, label) {
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `${label}: 자료가 새어 나감`);
}

test('전역에는 App 하나만 있고 Loader가 부르는 이름이 모두 있다', () => {
  const context = vm.createContext({});
  const before = Object.keys(context);
  vm.runInContext(SERVER_CODE, context);
  assert.deepEqual(Object.keys(context), before);
  assert.deepEqual(SERVER_CODE.match(/^(const|let|var|function|class)\b.*$/gm), ['const App = {']);
  const app = new Function(`${SERVER_CODE}\nreturn App;`)();
  assert.match(app.VERSION, /^\d+\.\d+\.\d+$/);
  for (const name of ['setup', 'changePassword', 'changeStudentCode', 'onSheetChange', 'weeklyBackup', 'doGet', 'doPost']) {
    assert.equal(typeof app[name], 'function', name);
  }
  // Loader가 캐시 한 칸(100KB)에 넣을 수 있는 크기
  assert.ok(Buffer.byteLength(SERVER_CODE) < 100 * 1024);
});

test('처음 설정은 자료 시트 7개와 활용설명서를 만들고, 다시 눌러도 자료를 건드리지 않는다', () => {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  assert.deepEqual([...google.sheets.keys()], ['활용설명서', '용어', '분야', '항목설정', '설정', '휴지통', '변경기록', '오류신고']);
  assert.deepEqual(google.sheet('용어').table[0], [
    '용어ID', '영문', '한글용어', '약어', '해설', '분야', '분야코드',
    '한글 발음', '예문', '관련 용어', '중요도', '그림 주소', '출처', '수정일시', '수정번호',
  ]);
  const fields = google.sheet('항목설정').table.slice(1);
  assert.deepEqual(fields.map((row) => row[5]), [...Array(6).fill(true), ...Array(6).fill(false)]);
  assert.deepEqual(google.triggers, ['onSheetChange', 'weeklyBackup']);

  google.sheet('용어').add(TERM);
  google.sheet('설정').set('학교명', '값', SCHOOL);
  const before = [...google.sheets.values()].map((s) => [s.table, s.writes]);
  const dataVersion = google.props.map.get('DATA_VERSION');
  google.run('setup');
  assert.deepEqual([...google.sheets.values()].map((s) => [s.table, s.writes]), before);
  assert.equal(google.props.map.get('DATA_VERSION'), dataVersion);
  assert.equal(google.triggers.length, 2);
});

test('주소로 열면 서버 버전만 알려 준다', () => {
  const google = ready();
  const studentKey = enter(google);
  assert.deepEqual(Object.keys(google.get({ action: 'version' })), ['ok', 'version']);
  for (const action of ['config', 'terms', 'dataVersion', 'enter', undefined]) {
    const reply = google.get({ action, studentKey });
    assert.equal(reply.error, 'bad_request');
    assertNoLeak(JSON.stringify(reply), `doGet ${action}`);
  }
});

test('입장하면 설정과 용어를 받는다', () => {
  const google = ready();
  const studentKey = enter(google);
  const config = google.post({ action: 'config', studentKey });
  assert.deepEqual(Object.keys(config), ['ok', 'version', 'school', 'fields', 'categories']);
  assert.deepEqual(config.school, {
    name: SCHOOL, title: '항공용어사전', year: '', logo: `data:image/png;base64,${LOGO.toString('base64')}`,
  });
  assert.deepEqual(config.fields.map((f) => f.id), ['en', 'ko', 'abbr', 'description', 'category', 'categoryCode']);
  assert.deepEqual(config.categories, [{ code: 'AE', name: '비밀분야', color: '#0B5C8A' }]);

  const terms = google.post({ action: 'terms', studentKey });
  assert.deepEqual(terms.fields, ['id', 'en', 'ko', 'abbr', 'description', 'category', 'categoryCode']);
  assert.deepEqual(terms.rows, [['T00001', 'Lift', '비밀용어양력', '', '비밀해설\n둘째 줄', '비밀분야', 'AE']]);
  assert.equal(terms.version, config.version);
});

test('설정과 용어에 로그인 정보, 변경 기록, 오류 신고, 꺼진 항목이 섞이지 않는다', () => {
  const google = ready({ terms: [{ ...TERM, 출처: '꺼진항목값' }] });
  google.sheet('변경기록').add({ 작업자: '기록속이름' });
  google.sheet('오류신고').add({ 의견: '신고속의견' });
  google.sheet('휴지통').add({ 영문: '지운용어' });
  google.sheet('설정').add({ 이름: '새 메모', 값: '설정속메모' });
  login(google);
  const studentKey = enter(google);
  const sent = google.raw(JSON.stringify({ action: 'config', studentKey }))
    + google.raw(JSON.stringify({ action: 'terms', studentKey }));
  const hidden = ['꺼진항목값', '기록속이름', '신고속의견', '지운용어', '설정속메모', '김교사', studentKey,
    google.props.map.get('SIGN_SECRET'), google.props.map.get('SERVER_FILE_ID'),
    JSON.parse(google.props.map.get('TEACHER_PASSWORD')).hash, JSON.parse(google.props.map.get('STUDENT_CODE')).hash];
  for (const word of hidden) assert.ok(!sent.includes(word), word);
});

test('추가 항목은 켜면 함께 나가고, 항목 이름을 바꿔도 자료가 이어진다', () => {
  const google = ready({ terms: [{ ...TERM, '한글 발음': '리프트' }] });
  google.sheet('항목설정').set('pronunciation', '사용', true);
  google.sheet('항목설정').set('pronunciation', '항목 이름', '읽는 법');
  google.run('onSheetChange', { changeType: 'EDIT' });
  const studentKey = enter(google);
  const terms = google.post({ action: 'terms', studentKey });
  assert.equal(terms.rows[0][terms.fields.indexOf('pronunciation')], '리프트');
  assert.equal(google.post({ action: 'config', studentKey }).fields.at(-1).name, '읽는 법');
});

test('열쇠가 없거나 틀리거나 이전 코드의 열쇠이면 자료가 하나도 나가지 않는다', () => {
  const google = ready();
  const oldKey = enter(google);
  // 캐시에 자료가 있어도 새지 않는지 보기 위해 먼저 한 번 받아 둔다.
  assert.equal(google.post({ action: 'config', studentKey: oldKey }).ok, true);
  assert.equal(google.post({ action: 'terms', studentKey: oldKey }).ok, true);
  google.answer('changeStudentCode', '7391');
  const newKey = enter(google, '7391');
  assert.notEqual(newKey, oldKey);

  const signature = oldKey.split('.')[2];
  const badKeys = [undefined, null, '', 0, true, [], {}, [newKey], { length: newKey.length }, oldKey, `S.2.${signature}`,
    'S.2.', newKey.slice(0, -1), `${newKey}A`, `T.${'0'.repeat(64)}`, CODE, '7391'];
  for (const action of ['config', 'terms', 'dataVersion', 'report']) {
    for (const key of badKeys) {
      for (const field of ['studentKey', 'teacherKey']) {
        const text = google.raw(JSON.stringify({ action, [field]: key, termId: 'T00001', text: '의견' }));
        const reply = JSON.parse(text);
        assert.equal(reply.error, 'invalid_key', `${action} ${field} ${JSON.stringify(key)}`);
        assert.deepEqual(Object.keys(reply), ['ok', 'error', 'message']);
        assertNoLeak(text, action);
      }
    }
    // 맞는 입장 열쇠도 교사 열쇠 자리에서는 통하지 않는다.
    assert.equal(google.post({ action, teacherKey: newKey }).error, 'invalid_key');
  }
  assert.equal(google.sheet('오류신고').table.length, 1);
  assert.equal(google.post({ action: 'terms', studentKey: newKey }).rows.length, 1);
});

test('같은 코드로 다시 정해도 이전 열쇠는 무효가 된다', () => {
  const google = ready();
  const oldKey = enter(google);
  google.answer('changeStudentCode', CODE);
  assert.equal(google.post({ action: 'terms', studentKey: oldKey }).error, 'invalid_key');
  assert.equal(google.post({ action: 'terms', studentKey: enter(google) }).ok, true);
});

test('입장 코드를 정하지 않았으면 자료를 보내지 않고 알려 준다', () => {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('설정').set('학교명', '값', SCHOOL);
  for (const action of ['enter', 'config', 'terms', 'dataVersion', 'report']) {
    for (const studentKey of [undefined, 'S.undefined.x', 'S.0.x']) {
      const reply = google.post({ action, code: CODE, studentKey });
      assert.deepEqual(reply, { ok: false, error: 'code_not_set', message: '입장 코드 미설정' });
    }
  }
  assert.equal(google.post({ action: 'login', password: PASSWORD, name: '김교사' }).error, 'password_not_set');
});

test('입장 열쇠로는 교사 기능을 쓸 수 없고 시트가 바뀌지 않는다', () => {
  const google = ready();
  const studentKey = enter(google);
  const before = JSON.stringify([...google.sheets.values()].map((s) => s.table));
  const actions = ['addTerm', 'updateTerm', 'saveTerm_', 'importTerms_', 'saveConfig', 'setup', 'changePassword',
    'changeStudentCode', 'weeklyBackup', 'buildTerms_', 'constructor', '__proto__', 'toString', null, ['terms']];
  for (const action of actions) {
    assert.equal(google.post({ action, studentKey, teacherKey: studentKey, code: 'hacked-code' }).error, 'bad_request');
  }
  assert.equal(JSON.stringify([...google.sheets.values()].map((s) => s.table)), before);
  assert.equal(google.ui.prompts, 2);
});

test('형식이 잘못된 요청은 속사정을 드러내지 않고 거절한다', () => {
  const google = ready();
  for (const body of ['', '{', 'null', '1', '"terms"', '[]']) {
    assert.equal(JSON.parse(google.raw(body)).error, 'bad_request', body);
  }
  assert.equal(JSON.parse(google.run('doPost', undefined).text).error, 'bad_request');
  for (const code of [undefined, 5, {}, '', '   ', 'x'.repeat(5000)]) {
    assert.equal(google.post({ action: 'enter', code }).error, 'bad_request');
  }
  // 예상하지 못한 오류의 내용은 화면으로 보내지 않는다.
  const studentKey = enter(google);
  google.sheet('용어').getDataRange = () => { throw new Error(SCHOOL); };
  const text = google.raw(JSON.stringify({ action: 'terms', studentKey }));
  assert.equal(JSON.parse(text).error, 'server_error');
  assertNoLeak(text, '오류 안내');
});

test('비밀번호와 코드는 되돌릴 수 없는 값으로만 저장한다', () => {
  const google = ready();
  const saved = [...google.props.map.values()].join('\n');
  assert.ok(!saved.includes(PASSWORD) && !hasWord(saved, CODE));
  for (const [key, secret] of [['TEACHER_PASSWORD', PASSWORD], ['STUDENT_CODE', CODE]]) {
    const { salt, rounds, hash } = JSON.parse(google.props.map.get(key));
    assert.ok(rounds >= 1000);
    // Node에 들어 있는 표준 방식과 결과가 같아야 한다.
    assert.equal(hash, pbkdf2Sync(secret, salt, rounds, 32, 'sha256').toString('base64'));
  }
  const old = google.props.map.get('STUDENT_CODE');
  google.answer('changeStudentCode', CODE);
  assert.notEqual(google.props.map.get('STUDENT_CODE'), old, '소금값이 매번 달라야 한다');
});

test('짧거나 서로 같은 비밀번호와 코드는 거절하고, 취소하면 그대로 둔다', () => {
  const google = ready();
  const before = JSON.stringify([...google.props.map]);
  assert.match(google.answer('changePassword', '123456789'), /10자 이상/);
  assert.match(google.answer('changePassword', '   123456789   '), /10자 이상/);
  assert.match(google.answer('changePassword', `x1${'x'.repeat(99)}`), /100자 이내/);
  for (const password of ['1234567890', 'abcdefghij', '비밀번호를길게적음12']) {
    assert.match(google.answer('changePassword', password), /영문과 숫자를 모두/, password);
  }
  for (const code of ['482', '48261', 'a826', '４８２６', PASSWORD, '']) {
    assert.match(google.answer('changeStudentCode', code), /숫자 4자리/, code);
  }
  for (const code of ['0000', '1212', '0123', '1234', '7890', '9876', '3210', '1999', '2026']) {
    assert.match(google.answer('changeStudentCode', code), /알아맞히기 쉬운/, code);
  }
  assert.equal(google.answer('changePassword', null), '');
  assert.equal(google.answer('changeStudentCode', null), '');
  assert.equal(JSON.stringify([...google.props.map]), before);
});

// 새 규칙으로는 정할 수 없는 값을, 예전 서버가 저장한 것처럼 넣는다.
function saveOld(google, name, secret) {
  const salt = 'old-salt';
  google.props.map.set(name, JSON.stringify({ salt, rounds: 1000, hash: pbkdf2Sync(secret, salt, 1000, 32, 'sha256').toString('base64') }));
}

test('이전 규칙으로 정한 코드와 비밀번호도 바꾸기 전까지 그대로 쓴다', () => {
  const google = ready();
  saveOld(google, 'STUDENT_CODE', '하늘을나는비행기1');
  saveOld(google, 'TEACHER_PASSWORD', '예전비밀번호는한글로만');
  assert.ok(enter(google, '하늘을나는비행기1'.normalize('NFD')), '자모가 풀린 한글도 같은 코드로 본다');
  assert.equal(google.post({ action: 'login', password: '예전비밀번호는한글로만', name: '김교사' }).ok, true);
  saveOld(google, 'STUDENT_CODE', 'old-code-123');
  assert.match(google.answer('changePassword', 'old-code-123'), /학생 입장 코드와 다른/);
});

test('로그인하면 자료를 받고, 로그아웃·2시간·비밀번호 변경으로 풀린다', () => {
  const google = ready();
  const works = (teacherKey) => google.post({ action: 'terms', teacherKey }).ok;
  const first = login(google);
  const second = login(google);
  assert.ok(works(first) && works(second));

  assert.deepEqual(google.post({ action: 'logout', teacherKey: first }), { ok: true });
  assert.equal(works(first), false);
  assert.equal(works(second), true);
  assert.deepEqual(google.post({ action: 'logout', teacherKey: 'server_code' }), { ok: true });

  google.clock.now += 2 * 3600 * 1000 - 1;
  assert.equal(works(second), true);
  google.clock.now += 1;
  assert.equal(works(second), false);

  const third = login(google);
  const studentKey = enter(google);
  google.answer('changePassword', 'another-test-pw2');
  assert.equal(works(third), false);
  assert.equal(google.post({ action: 'login', password: PASSWORD, name: '김교사' }).error, 'wrong_password');
  assert.equal(google.post({ action: 'terms', studentKey }).ok, true, '학생 열쇠는 그대로여야 한다');
  assert.equal(google.post({ action: 'login', password: 'another-test-pw2', name: ' ' }).error, 'bad_request');
});

test('교사는 입장 코드 없이 자료를 보지만, 오류 신고는 학생만 보낸다', () => {
  const google = ready();
  google.props.map.delete('STUDENT_CODE');
  const teacherKey = login(google);
  assert.equal(google.post({ action: 'config', teacherKey }).ok, true);
  google.answer('changeStudentCode', CODE);
  assert.equal(google.post({ action: 'report', teacherKey, termId: 'T00001', text: '의견' }).error, 'invalid_key');
});

test('비밀번호를 연속으로 틀리면 점점 오래, 최대 1분 기다린다', () => {
  const google = ready();
  const attempt = (password) => google.post({ action: 'login', password, name: '김교사' });
  const waits = [];
  for (let i = 0; i < 10; i += 1) {
    assert.equal(attempt('wrong-password').error, 'wrong_password');
    const calls = google.hmacCalls.count;
    const blocked = attempt(i < 2 ? 'wrong-password' : PASSWORD);
    if (i < 2) { i += 1; waits.push(0); }
    else {
      assert.equal(blocked.error, 'too_many');
      assert.equal(google.hmacCalls.count, calls, '기다리는 동안은 확인하지 않는다');
      waits.push(blocked.retryAfter);
      google.clock.now += blocked.retryAfter * 1000;
    }
  }
  assert.deepEqual(waits, [0, 2, 4, 8, 16, 32, 60, 60, 60]);
  assert.equal(attempt(PASSWORD).ok, true);
  assert.equal(attempt('wrong-password').error, 'wrong_password');
  assert.equal(attempt(PASSWORD).ok, true, '성공하면 처음부터 다시 센다');
});

test('틀린 코드는 모두 합쳐 1분에 60번까지만 확인하고, 열쇠가 있는 학생은 영향을 받지 않는다', () => {
  const google = ready();
  const studentKey = enter(google);
  for (let i = 0; i < 100; i += 1) assert.ok(enter(google), '맞는 코드는 횟수에 들어가지 않는다');
  for (let i = 0; i < 30; i += 1) assert.equal(google.post({ action: 'enter', code: `wrong-${i}` }).error, 'wrong_code');
  google.clock.now += 30000;
  for (let i = 0; i < 30; i += 1) assert.equal(google.post({ action: 'enter', code: `wrong-${i}` }).error, 'wrong_code');

  const calls = google.hmacCalls.count;
  const blocked = google.post({ action: 'enter', code: CODE });
  assert.equal(blocked.error, 'too_many');
  assert.equal(blocked.retryAfter, 30);
  assert.equal(google.hmacCalls.count, calls, '한도를 넘으면 코드를 확인하지 않는다');
  for (const action of ['config', 'terms', 'dataVersion']) assert.equal(google.post({ action, studentKey }).ok, true);
  assert.equal(google.post({ action: 'report', studentKey, termId: 'T00001', text: '의견' }).ok, true);

  // 처음 30번만 1분이 지났으므로 30번만 더 확인한다.
  google.clock.now += 30000;
  for (let i = 0; i < 30; i += 1) assert.equal(google.post({ action: 'enter', code: 'wrong-code' }).error, 'wrong_code');
  assert.equal(google.post({ action: 'enter', code: 'wrong-code' }).error, 'too_many');
  google.clock.now += 60000;
  assert.ok(enter(google));
});

test('잠금을 얻지 못하면 횟수를 셀 수 없으므로 코드를 확인하지 않는다', () => {
  const google = ready();
  const studentKey = enter(google);
  google.lock.heldByOther = true;
  assert.equal(google.post({ action: 'enter', code: CODE }).error, 'busy');
  assert.equal(google.post({ action: 'login', password: PASSWORD, name: '김교사' }).error, 'busy');
  assert.equal(google.post({ action: 'terms', studentKey }).rows.length, 1);
});

test('시트를 직접 고치면 버전이 오르고 빈 용어ID가 채워진다', () => {
  const google = ready();
  const studentKey = enter(google);
  const first = version(google, studentKey);
  google.post({ action: 'terms', studentKey });

  google.sheet('용어').add({ 용어ID: 'T00007', 영문: 'Drag' }, { 영문: 'Flap' }, {}, { 한글용어: '승강타' });
  google.sheet('휴지통').add({ 용어ID: 'T00020' });
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.deepEqual(google.sheet('용어').table.slice(1).map((row) => row[0]),
    ['T00001', 'T00007', 'T00021', '', 'T00022']);
  assert.equal(version(google, studentKey), first + 1);
  assert.deepEqual(google.post({ action: 'terms', studentKey }).rows.map((row) => row[0]),
    ['T00001', 'T00007', 'T00021', 'T00022']);

  // 줄을 시트에서 바로 지워도 그 ID를 다시 쓰지 않는다.
  google.sheet('용어').cells.pop();
  google.sheet('용어').add({ 영문: 'Slat' });
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.equal(google.sheet('용어').table.at(-1)[0], 'T00023');

  google.run('onSheetChange', { changeType: 'FORMAT' });
  assert.equal(version(google, studentKey), first + 2);
  google.sheet('설정').set('사전 이름', '값', '새 사전');
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.equal(google.post({ action: 'config', studentKey }).school.title, '새 사전');
});

test('용어 시트의 제목이 지워지면 빈 자료를 보내지 않고 알려 준다', () => {
  const google = ready();
  const studentKey = enter(google);
  google.sheet('용어').cells[0][1] = { value: '바뀐 제목' };
  const first = version(google, studentKey);
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.equal(version(google, studentKey), first + 1);
  const reply = google.post({ action: 'terms', studentKey });
  assert.equal(reply.error, 'not_ready');
  assert.match(reply.message, /영문/);
});

test('로고를 잠깐 읽지 못한 결과는 보관하지 않고, PNG와 JPG만 보낸다', () => {
  const google = ready();
  const studentKey = enter(google);
  const logo = () => google.post({ action: 'config', studentKey }).school.logo;
  const file = google.drive.files.get(google.sheet('설정').table.find((row) => row[0] === '로고 파일 번호')[1]);
  const { getBlob } = file;
  file.getBlob = () => { throw new Error('드라이브 오류'); };
  assert.equal(logo(), '');
  file.getBlob = getBlob;
  assert.match(logo(), /^data:image\/png;base64,/);

  file.type = 'image/svg+xml';
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.equal(logo(), '');
});

test('오류 신고는 글자로만 쌓이고 200자, 하루 200건까지 받는다', () => {
  const google = ready();
  const studentKey = enter(google);
  const report = (text, termId = 'T00001') => google.post({ action: 'report', studentKey, termId, text });
  const first = version(google, studentKey);
  const attacks = ['=IMPORTXML("https://example.com")', '+1+2', '-1', '@SUM(A1)', "'=1+1", '0012', '=1\n=2'];
  for (const text of attacks) assert.deepEqual(report(text), { ok: true });
  const sheet = google.sheet('오류신고');
  assert.deepEqual(sheet.table.slice(1).map((row) => row[3]), attacks);
  assert.ok(sheet.cells.flat().every((cell) => !cell.formula));
  assert.deepEqual(sheet.table[1].slice(0, 3), ['2026-03-02 10:00:00', 'T00001', 'Lift']);
  assert.equal(version(google, studentKey), first, '신고는 용어 버전에 영향을 주지 않는다');

  for (const text of ['', '  ', null, 5, '가'.repeat(201)]) assert.equal(report(text).error, 'bad_request');
  for (const id of ['T99999', '', undefined, ['T00001']]) assert.equal(report('의견', id ?? null).error, 'bad_request');

  assert.equal(report('가'.repeat(200)).ok, true);
  for (let i = attacks.length + 1; i < 200; i += 1) assert.equal(report('의견').ok, true);
  assert.equal(report('의견').error, 'too_many');
  assert.equal(sheet.table.length, 201);
  google.clock.now = Date.parse('2026-03-02T15:00:00Z'); // 한국 시간 자정
  assert.equal(report('의견').ok, true);
});

test('시트에 줄이 모자라면 늘려서 쓴다', () => {
  const google = ready();
  const studentKey = enter(google);
  google.sheet('오류신고').maxRows = 1;
  assert.equal(google.post({ action: 'report', studentKey, termId: 'T00001', text: '의견' }).ok, true);
});

test('매주 백업하고 최근 8개만 남기며, 다른 파일은 지우지 않는다', () => {
  const google = ready();
  google.run('weeklyBackup');
  const [folder] = google.drive.folders.values();
  folder.files.push(google.drive.addFile('교사가 넣은 파일', ''));
  for (let i = 0; i < 9; i += 1) {
    google.clock.now += 7 * 86400000;
    google.run('weeklyBackup');
  }
  const alive = folder.files.filter((f) => !f.trashed).map((f) => f.name);
  assert.equal(alive.filter((name) => name.startsWith('항공용어사전 백업 ')).length, 8);
  assert.ok(alive.includes('교사가 넣은 파일'));
  assert.ok(folder.files[0].trashed && !folder.files.at(-1).trashed, '오래된 것부터 지운다');
  assert.equal(google.drive.folders.size, 1);

  folder.trashed = true;
  google.run('weeklyBackup');
  assert.equal(google.drive.folders.size, 2);
});

// ── 용어 5,000개 ──────────────────────────────────────────

// 한글·영문·이모지·줄바꿈·따옴표가 섞인 지어낸 용어
const manyTerms = Array.from({ length: 5000 }, (_, i) => ({
  영문: `Sample "Term" ${i}`, 한글용어: `예시용어${i}`, 약어: i % 3 ? '' : `ST${i}`,
  해설: `${'가'.repeat(i % 7)}😀${i}번째 용어를 설명하는 긴 글입니다.\n`.repeat(4).trim(), 분야코드: 'AE',
}));

test('용어 5,000개를 빠짐없이 보내고, 두 번째부터는 시트를 읽지 않는다', () => {
  const google = ready({ terms: manyTerms });
  const studentKey = enter(google);
  const request = JSON.stringify({ action: 'terms', studentKey });
  const start = performance.now();
  const text = google.raw(request);
  assert.ok(performance.now() - start < 3000);

  const { rows } = JSON.parse(text);
  assert.equal(new Set(rows.map((row) => row[0])).size, 5000);
  assert.deepEqual(rows, manyTerms.map((t, i) => [
    `T${String(i + 1).padStart(5, '0')}`, t.영문, t.한글용어, t.약어, t.해설, '비밀분야', 'AE']));

  const parts = [...google.cache.map].filter(([key]) => /^terms_.*_\d+$/.test(key));
  assert.ok(parts.length > 10);
  for (const [, { value }] of parts) assert.ok(Buffer.byteLength(value) <= 100 * 1000);

  const sheet = google.sheet('용어');
  const { reads } = sheet;
  assert.equal(google.raw(request), text);
  assert.equal(sheet.reads, reads, '캐시가 온전하면 시트를 읽지 않는다');

  // 조각이 하나라도 없으면 다시 만든다. 어느 조각이 없어도 마찬가지이다.
  for (const index of [0, 1, -1]) {
    const key = [...google.cache.map.keys()].filter((k) => /^terms_.*_\d+$/.test(k)).at(index);
    const before = sheet.reads;
    google.cache.map.delete(key);
    assert.equal(google.raw(request), text);
    assert.equal(sheet.reads, before + 1);
  }

  // 버전이 여러 번 올라도 옛 조각이 쌓이지 않는다.
  for (let i = 0; i < 5; i += 1) {
    google.run('onSheetChange', { changeType: 'EDIT' });
    google.raw(request);
  }
  assert.equal([...google.cache.map.keys()].filter((k) => /^terms_.*_\d+$/.test(k)).length, parts.length);

  // 캐시가 고장 나도 자료는 보낸다.
  google.cache.putAll = () => { throw new Error('캐시 오류'); };
  google.run('onSheetChange', { changeType: 'EDIT' });
  assert.equal(JSON.parse(google.raw(request)).rows.length, 5000);
});

test('용어 5,000개가 캐시에 있어도 열쇠 없이는 나가지 않는다', () => {
  const google = ready({ terms: [TERM, ...manyTerms.slice(1)] });
  const oldKey = enter(google);
  google.post({ action: 'terms', studentKey: oldKey });
  google.post({ action: 'config', studentKey: oldKey });
  google.answer('changeStudentCode', '7391');
  for (const action of ['config', 'terms', 'dataVersion']) {
    for (const studentKey of [undefined, oldKey]) {
      const text = google.raw(JSON.stringify({ action, studentKey }));
      assert.ok(text.length < 200);
      assertNoLeak(text, action);
      assert.ok(!text.includes('예시용어'));
    }
  }
});
