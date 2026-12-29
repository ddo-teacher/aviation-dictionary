// 항목, 분야, 학교 정보, 로고, 입장 코드, 오류 신고 처리를 검사한다. 비밀번호와 코드, 학교명은 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fitSize, imageType } from '../docs/js/logo.js';
import { createGoogle } from './helpers/fake-google.js';
import { hasWord } from './helpers/has-word.js';

const PASSWORD = 'teacher-test-pw1';
const CODE = '4826';
const LIFT = { 영문: 'Lift', 한글용어: '양력', 해설: '힘', 분야: '항공역학', 분야코드: 'AE', 출처: '적어 둔 출처' };
const NOTE = 'x0123456789ab';
const NEW_FIELD = { id: NOTE, name: '난이도', type: '선택', required: false, enabled: true, list: true, detail: true, book: false, search: true, options: ['상', '중', '하'] };

function ready(terms = [LIFT]) {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('분야').add({ 분야코드: 'AE', 분야: '항공역학', '표시 색': '#0B5C8A', 순서: 1 }, { 분야코드: 'AF', 분야: '기체', '표시 색': '#1E7B4C', 순서: 2 });
  google.sheet('용어').add(...terms);
  google.run('onSheetChange', { changeType: 'EDIT' });
  google.answer('changePassword', PASSWORD);
  google.answer('changeStudentCode', CODE);
  const { teacherKey } = google.post({ action: 'login', password: PASSWORD, name: '김교사' });
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  const post = (action, data = {}) => google.post({ ...data, action, teacherKey });
  const student = (action) => google.post({ action, studentKey });
  return {
    google, post, student, load: () => post('teacherData'),
    studentTerms() {
      const { fields, rows } = student('terms');
      return rows.map((row) => Object.fromEntries(fields.map((id, i) => [id, row[i]])));
    },
  };
}
const headersOf = (google) => google.sheet('용어').table[0];

test('항목을 더하면 용어 시트에 열이 생기고 학생에게도 나간다', () => {
  const { google, post, load, student, studentTerms } = ready();
  const terms = JSON.stringify(google.sheet('용어').table.map((row) => row.slice(0, 15)));
  const before = load().fieldSettings;
  const fields = [before[0], NEW_FIELD, ...before.slice(1)];
  assert.equal(post('saveFields', { before, fields }).ok, true);
  assert.deepEqual(load().fieldSettings, fields);
  assert.equal(headersOf(google).at(-1), '난이도');
  assert.equal(JSON.stringify(google.sheet('용어').table.map((row) => row.slice(0, 15))), terms);
  const { version } = load();
  assert.equal(post('saveFields', { before, fields }).version, version, '대답을 못 받아 다시 보내도 한 번만 더한다');

  const term = { id: 'T00001', revision: 0, before: Object.fromEntries(['en', 'ko', 'abbr', 'description', 'categoryCode', NOTE].map((id) => {
    const { terms: t } = load();
    return [id, t.rows[0][t.fields.indexOf(id)]];
  })) };
  assert.match(post('saveTerm', { ...term, values: { [NOTE]: '최상' } }).fields[NOTE], /고를 수 없는/);
  assert.equal(post('saveTerm', { ...term, values: { [NOTE]: '상' } }).ok, true);
  assert.equal(studentTerms()[0][NOTE], '상');
  const sent = student('config').fields.find((f) => f.id === NOTE);
  assert.deepEqual([sent.name, sent.list, sent.search], ['난이도', true, true]);
});

test('이름과 순서를 바꾸고 꺼도 적어 둔 자료가 이어진다', () => {
  const { google, post, load, studentTerms } = ready();
  const save = (change) => {
    const before = load().fieldSettings;
    return post('saveFields', { before, fields: change(structuredClone(before)) });
  };
  const headers = headersOf(google);
  const edit = (id, values) => (fields) => fields.map((f) => (f.id === id ? { ...f, ...values } : f));
  assert.equal(save(edit('source', { enabled: true, name: '참고한 책' })).ok, true);
  assert.equal(studentTerms()[0].source, '적어 둔 출처');
  assert.equal(save(edit('source', { enabled: false })).ok, true);
  assert.equal(studentTerms()[0].source, undefined);
  assert.equal(save((fields) => fields.reverse()).ok, true);
  assert.equal(save(edit('source', { enabled: true })).ok, true);
  assert.equal(studentTerms()[0].source, '적어 둔 출처');
  assert.equal(load().fieldSettings.at(-1).id, 'en');
  assert.deepEqual(headersOf(google), headers, '용어 시트의 제목은 바꾸지 않는다');

  // 전에 쓰던 이름으로 새 항목을 만들어도 옛 자료와 섞이지 않는다.
  assert.equal(save((fields) => [...fields, { ...NEW_FIELD, name: '출처', type: '짧은 글', options: [] }]).ok, true);
  assert.equal(headersOf(google).at(-1), '출처 2');
  assert.equal(studentTerms()[0][NOTE], '');
});

test('선택지 제목이 없던 이전 시트에서도 항목을 더할 수 있다', () => {
  const { google, post, load } = ready();
  const sheet = google.sheet('항목설정');
  for (const row of sheet.cells) row.pop();
  assert.ok(!sheet.table[0].includes('선택지'));
  const before = load().fieldSettings;
  assert.equal(post('saveFields', { before, fields: [...before, NEW_FIELD] }).ok, true);
  assert.equal(sheet.table[0].at(-1), '선택지');
  assert.deepEqual(load().fieldSettings, [...before, NEW_FIELD]);
});

test('항목은 지울 수 없고, 꼭 필요한 항목은 끌 수 없으며, 잘못된 값은 거절한다', () => {
  const { google, post, load } = ready();
  const before = load().fieldSettings;
  const tables = JSON.stringify([...google.sheets.values()].map((s) => s.table));
  const save = (fields, old = before) => post('saveFields', { before: old, fields }).error;
  const edit = (id, values) => before.map((f) => (f.id === id ? { ...f, ...values } : f));
  assert.equal(save(before.slice(1)), 'conflict');
  assert.equal(save(edit('en', { enabled: false })), 'invalid_setting');
  assert.equal(save(edit('ko', { name: ' ' })), 'invalid_setting');
  assert.equal(save(edit('ko', { name: '영문' })), 'invalid_setting');
  assert.equal(save([...before, { ...NEW_FIELD, id: 'revision' }]), 'bad_request');
  assert.equal(save([...before, { ...NEW_FIELD, type: '수식' }]), 'invalid_setting');
  assert.equal(save([...before, { ...NEW_FIELD, options: [] }]), 'invalid_setting');
  assert.equal(save(edit('ko', { name: '국문' }), before.slice(1)), 'conflict', '그 사이에 다른 사람이 바꿈');
  assert.equal(JSON.stringify([...google.sheets.values()].map((s) => s.table)), tables);
});

test('분야코드를 바꾸면 용어 5,000개도 몇 번 만에 함께 바뀌고, 서로 맞바꿀 수도 있다', () => {
  const terms = Array.from({ length: 5000 }, (_, i) => ({ 영문: `Term ${i}`, 한글용어: `용어${i}`, 해설: '글', 분야: i % 2 ? '항공역학' : '기체', 분야코드: i % 2 ? 'AE' : 'AF' }));
  const { google, post, load, studentTerms } = ready(terms);
  const before = load().categories;
  const sheet = google.sheet('용어');
  const { writes } = sheet;
  const categories = [{ from: 'AF', code: 'AE', name: '기체 구조', color: '#1e7b4c' }, { from: 'AE', code: 'AF', name: '항공역학', color: '#0B5C8A' }, { from: '', code: 'EN', name: '엔진', color: '#9A4F16' }];
  assert.equal(post('saveCategories', { before, categories }).ok, true);
  assert.ok(sheet.writes - writes < 30);
  assert.deepEqual(load().categories, [
    { code: 'AE', name: '기체 구조', color: '#1E7B4C' }, { code: 'AF', name: '항공역학', color: '#0B5C8A' }, { code: 'EN', name: '엔진', color: '#9A4F16' }]);
  const sent = studentTerms();
  assert.ok(sent.every((t, i) => (i % 2 ? t.categoryCode === 'AF' && t.category === '항공역학' : t.categoryCode === 'AE' && t.category === '기체 구조')));
  assert.equal(sheet.table[1][headersOf(google).indexOf('분야')], '기체 구조', '시트에 적힌 분야 이름도 맞춘다');
  const { version } = load();
  assert.equal(post('saveCategories', { before, categories }).version, version, '다시 보내도 두 번 바꾸지 않는다');
});

test('용어가 있는 분야는 지울 수 없고, 비어 있는 분야만 지운다', () => {
  const { post, load } = ready();
  const before = load().categories;
  const keep = (code) => before.filter((c) => c.code === code).map((c) => ({ ...c, from: c.code }));
  assert.match(post('saveCategories', { before, categories: keep('AF') }).message, /1개/);
  assert.equal(post('saveCategories', { before, categories: [...keep('AE'), ...keep('AE')] }).error, 'invalid_setting');
  assert.equal(post('saveCategories', { before: [], categories: keep('AE') }).error, 'conflict');
  assert.equal(post('saveCategories', { before, categories: keep('AE') }).ok, true);
  assert.deepEqual(load().categories.map((c) => c.code), ['AE']);
});

test('학교 정보는 입장한 학생에게만 가고, 다른 설정은 그대로 둔다', () => {
  const { google, post, student } = ready();
  google.sheet('설정').add({ 이름: '교사 메모', 값: '그대로' });
  const before = { name: '', title: '항공용어사전', year: '' };
  const values = { name: '=가나다 표시', title: '새 사전', year: '2027' };
  assert.equal(post('saveSchool', { before, values }).ok, true);
  assert.deepEqual(student('config').school, { ...values, logo: '' });
  assert.equal(google.post({ action: 'config' }).error, 'invalid_key');
  assert.ok(google.sheet('설정').table.some((row) => row[0] === '교사 메모' && row[1] === '그대로'));
  assert.equal(post('saveSchool', { before, values: { ...values, year: '2028' } }).error, 'conflict');
  assert.equal(post('saveSchool', { before: values, values: { ...values, title: '' } }).error, 'invalid_setting');
  assert.ok(!JSON.stringify(google.sheet('변경기록').table).includes('가나다 표시'), '기록에는 학교명을 남기지 않는다');
});

test('로고는 화면용과 인쇄용을 비공개 폴더에 두고, PNG와 JPG가 아니면 거절한다', () => {
  const { google, post, student } = ready();
  const sheet = google.sheet('설정');
  sheet.cells.pop(); // '인쇄용 로고 파일 번호'가 없던 이전 시트
  const png = (size) => ({ type: 'image/png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(size, 7)]).toString('base64') });
  assert.equal(post('saveLogo', { logo: { screen: png(100), print: png(2 * 1024 * 1024) } }).ok, true);
  assert.equal(student('config').school.logo, `data:image/png;base64,${png(100).data}`);
  const [folder] = google.drive.folders.values();
  assert.equal(folder.files.length, 2);
  assert.deepEqual(['로고 파일 번호', '인쇄용 로고 파일 번호'].map((name) => sheet.table.find((row) => row[0] === name)[1]), folder.files.map((f) => f.getId()));

  const bad = [{ type: 'image/png', data: Buffer.from('<svg/>').toString('base64') }, { ...png(10), type: 'image/jpeg' }, png(2 * 1024 * 1024), { type: 'image/png', data: '!!' }, null];
  for (const screen of bad) assert.equal(post('saveLogo', { logo: { screen, print: png(10) } }).ok, false);
  assert.equal(post('saveLogo', {}).ok, false);
  assert.equal(folder.files.length, 2);
  assert.equal(post('saveLogo', { logo: null }).ok, true);
  assert.equal(student('config').school.logo, '');
  assert.ok(folder.files.every((f) => !f.trashed));
});

test('인쇄용 로고는 로그인한 교사에게만 보내고, 시트는 건드리지 않는다', () => {
  const { google, post, student } = ready();
  const image = (size) => ({ type: 'image/png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(size, 7)]).toString('base64') });
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  assert.deepEqual(post('printLogo'), { ok: true, logo: '' }, '로고가 없으면 빈 글자');
  const [screen, print] = [image(100), image(2 * 1024 * 1024)];
  post('saveLogo', { logo: { screen, print } });

  const sheets = () => JSON.stringify([...google.sheets.values()].map((s) => s.table));
  const [before, version] = [sheets(), google.props.map.get('DATA_VERSION')];
  assert.equal(post('printLogo').logo, `data:image/png;base64,${print.data}`);
  assert.equal(student('printLogo').error, 'invalid_key');
  for (const key of [{}, { teacherKey: '' }, { teacherKey: 'wrong' }, { teacherKey: studentKey }, { studentKey }]) {
    const reply = google.post({ action: 'printLogo', ...key });
    assert.deepEqual([reply.error, reply.logo], ['invalid_key', undefined]);
  }
  assert.ok(!JSON.stringify([student('config'), student('terms')]).includes(print.data));
  assert.equal(sheets(), before);
  assert.equal(google.props.map.get('DATA_VERSION'), version);

  google.sheet('설정').cells.find((row) => row[0]?.value === '인쇄용 로고 파일 번호')[1] = { value: 'no-such-file' };
  assert.equal(post('printLogo').error, 'server_error');
});

test('로고 크기는 긴 변에 맞추고 작은 그림은 늘리지 않는다', () => {
  assert.deepEqual(fitSize(2400, 1200, 256), [256, 128]);
  assert.deepEqual(fitSize(1000, 3000, 1200), [400, 1200]);
  assert.deepEqual(fitSize(200, 100, 256), [200, 100]);
  assert.equal(imageType(Uint8Array.of(0xFF, 0xD8, 0xFF, 0xE0).buffer), 'image/jpeg');
  assert.equal(imageType(new TextEncoder().encode('GIF89a..').buffer), '');
});

test('교사 화면에서 입장 코드를 바꾸면 이전 열쇠가 풀리고, 코드는 어디에도 남지 않는다', () => {
  const { google, post, student } = ready();
  const next = '7391';
  assert.equal(post('saveStudentCode', { code: '1234' }).error, 'invalid_setting');
  assert.equal(post('saveStudentCode', { code: PASSWORD }).error, 'invalid_setting');
  assert.equal(student('terms').ok, true);
  assert.deepEqual(post('saveStudentCode', { code: next }), { ok: true });
  assert.equal(student('terms').error, 'invalid_key');
  assert.equal(google.post({ action: 'enter', code: CODE }).error, 'wrong_code');
  assert.equal(google.post({ action: 'enter', code: next }).ok, true);
  assert.equal(post('teacherData').ok, true, '교사 로그인은 풀리지 않는다');
  const saved = JSON.stringify([[...google.props.map], [...google.cache.map], [...google.sheets.values()].map((s) => s.table), google.logs]);
  assert.ok(!hasWord(saved, next));
});

test('오류 신고를 보고 처리 완료로 표시한다', () => {
  const { google, post, student, load } = ready();
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  for (const text of ['첫 의견', '둘째 의견']) google.post({ action: 'report', studentKey, termId: 'T00001', text });
  const { version } = load();
  const { items } = post('reports');
  assert.deepEqual(items.map((i) => [i.text, i.done]), [['둘째 의견', false], ['첫 의견', false]]);
  assert.equal(post('markReport', { ...items[1], done: true }).ok, true);
  assert.deepEqual(post('reports').items.map((i) => i.text), ['둘째 의견']);
  assert.deepEqual(post('reports', { all: true }).items.map((i) => i.status), ['', '처리 완료']);
  google.sheet('오류신고').deleteRows(2, 1);
  assert.equal(post('markReport', { ...items[0], done: true }).error, 'not_found', '줄이 밀리면 엉뚱한 신고를 처리하지 않는다');
  assert.equal(load().version, version, '학생이 용어를 다시 받지 않는다');
  assert.ok(!JSON.stringify([student('config'), student('terms')]).includes('의견'));
});
