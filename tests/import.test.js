// 엑셀 가져오기를 표 읽기부터 서버 저장까지 검사한다. 용어와 비밀번호는 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { makeTeacherDictionary } from '../docs/js/data.js';
import { createImportRun, findHeader, matchColumns, planImport, rowsToSend, targetsOf } from '../docs/js/import-plan.js';
import { decodeText, parseTable } from '../docs/js/table-text.js';
import { createGoogle } from './helpers/fake-google.js';
import { manyTerms } from './helpers/many-terms.js';

const PASSWORD = 'teacher-test-pw1';
const HEAD = ['영문', '한글용어', '약어', '해설', '분야', '분야코드'];
const LIFT = ['Lift', '양력', 'L', '떠받치는 힘', '항공역학', 'AE'];
const DRAG = ['Drag', '항력', 'D', '방해하는 힘', '항공역학', 'AE'];
const FLAP = ['Flap', '플랩', '', '양력을 늘리는 장치', '기체', 'AF'];
const record = (row) => Object.fromEntries(HEAD.map((title, i) => [title, row[i]]));

function ready(terms = []) {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('분야').add({ 분야코드: 'AE', 분야: '항공역학', '표시 색': '#0B5C8A', 순서: 1 }, { 분야코드: 'AF', 분야: '기체', '표시 색': '#1E7B4C', 순서: 2 });
  if (terms.length) google.sheet('용어').add(...terms.map(record));
  google.run('onSheetChange', { changeType: 'EDIT' });
  google.answer('changePassword', PASSWORD);
  const { teacherKey } = google.post({ action: 'login', password: PASSWORD, name: '김교사' });
  const post = (action, data = {}) => google.post({ ...data, action, teacherKey });
  // 화면처럼 실패하면 오류를 던진다.
  const call = async (action, data) => {
    const reply = post(action, data);
    if (!reply.ok) throw Object.assign(new Error(reply.message), { code: reply.error, retryAfter: reply.retryAfter });
    return reply;
  };
  return { google, post, call, load: () => makeTeacherDictionary(post('teacherData')) };
}

function plan(dictionary, table, options = {}) {
  const targets = targetsOf(dictionary);
  const header = findHeader(table, targets);
  return planImport({ rows: table, header, columns: matchColumns(table[header], targets), dictionary, ...options });
}
const statuses = ({ items }) => items.map((item) => item.status);
const runOf = (server, items, { overwrite = false, call = server.call, categories = [], ...more } = {}) => createImportRun({
  call, importId: randomUUID(), categories, list: rowsToSend(items, overwrite, server.load().editFields), wait: async () => {}, ...more,
});
const backups = (google) => [...google.drive.folders.values()].flatMap((f) => f.files).filter((f) => !f.trashed).map((f) => f.name);

// ── 표 읽기 ───────────────────────────────────────────────

test('엑셀에서 복사한 표의 줄바꿈, 탭, 따옴표를 바르게 읽는다', () => {
  const copied = '영문\t해설\t비고\r\nLift\t"첫 줄\n둘째 ""강조"" 줄"\t\r\n5" Pipe\t"그냥 따옴표"\t"a\tb"\r\n"열린 따옴표\t끝\t\r\n\r\nEnd\t,쉼표,\t1\r\n';
  assert.deepEqual(parseTable(copied), [
    ['영문', '해설', '비고'], ['Lift', '첫 줄\n둘째 "강조" 줄', ''], ['5" Pipe', '"그냥 따옴표"', 'a\tb'],
    ['"열린 따옴표', '끝', ''], [''], ['End', ',쉼표,', '1'],
  ]);
});

test('CSV의 쉼표, 줄바꿈, 따옴표를 바르게 읽는다', () => {
  assert.deepEqual(parseTable('\uFEFF영문,해설\n"Lift","힘, 그리고\r\n""날개"""\nDrag,\n'), [
    ['영문', '해설'], ['Lift', '힘, 그리고\n"날개"'], ['Drag', ''],
  ]);
  assert.deepEqual(parseTable('a;b\n"1;2";3'), [['a', 'b'], ['1;2', '3']]);
  assert.deepEqual(parseTable('a,b\n1,'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(parseTable(''), []);
});

test('UTF-8과 EUC-KR 파일을 모두 읽고, 엑셀 파일은 까닭을 알려 준다', () => {
  const text = '영문,한글용어\nLift,양력 힘';
  const decoder = new TextDecoder('euc-kr');
  const bytesOf = new Map(); // 글자 → EUC-KR 바이트
  for (let a = 0x81; a <= 0xFE; a += 1) for (let b = 0x41; b <= 0xFE; b += 1) bytesOf.set(decoder.decode(Uint8Array.of(a, b)), [a, b]);
  const euckr = Uint8Array.from([...text].flatMap((c) => (c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : bytesOf.get(c))));
  assert.deepEqual(decodeText(euckr.buffer), { text, broken: false });
  assert.deepEqual(decodeText(new TextEncoder().encode(`\uFEFF${text}`).buffer), { text, broken: false });
  assert.deepEqual(decodeText(new Uint8Array([0xFF, 0xFE, ...Buffer.from(text, 'utf16le')]).buffer), { text, broken: false });
  assert.throws(() => decodeText(Uint8Array.of(0x50, 0x4B, 3, 4).buffer), /CSV/);
});

// ── 짝짓기와 나누기 ───────────────────────────────────────

test('열은 이름이 같으면 자동으로 맞추고, 표 위의 큰 제목은 건너뛴다', () => {
  const targets = targetsOf(ready().load());
  const rows = [['우리 용어집', '', ''], ['번호', '분야 코드', '영어', '한글용어(국문)', '설명', '분류'], ['1', 'AE', 'Lift', '양력', '힘', '항공역학']];
  assert.equal(findHeader(rows, targets), 1);
  assert.deepEqual(matchColumns(rows[1], targets), { en: 2, ko: 3, abbr: -1, description: 4, category: 5, categoryCode: 1 });
});

test('새 용어, 이미 있는 용어, 문제 있는 줄로 나눈다', () => {
  const dictionary = ready([LIFT, DRAG]).load();
  const table = [HEAD,
    ['lift ', '양력', '', '', '', 'ae'], // 대소문자와 띄어쓰기만 다름, 빈 칸은 바꾸지 않음
    ['Drag', '항력(끌림)', 'D', '방해하는 힘', '항공역학', 'AE'],
    FLAP, ['', '', '', '', '', ''],
    ['Rib', '리브', '', '뼈대', '항공역학', 'AF'],
    ['Slat', '', '', '#REF!', '기체', 'AF'],
    ['Flap', '플랩', 'F', '또 적음', '기체', 'AF'],
    ['Lift', '승강기', '', '뜻이 다른 용어', '기체', 'AF'],
    ['Spar', '날개보', '', '세로 뼈대', '기체', ''],
  ];
  const { items } = plan(dictionary, table);
  assert.deepEqual(items.map((i) => [i.line, i.status]), [
    [2, 'differs'], [3, 'differs'], [4, 'new'], [6, 'problem'], [7, 'problem'], [8, 'problem'], [9, 'new'], [10, 'new']]);
  assert.deepEqual(items[0].changes.map((c) => c.id), ['en']);
  assert.deepEqual(items[1].changes, [{ id: 'ko', name: '한글용어', before: '항력', after: '항력(끌림)' }]);
  assert.match(items[3].problems.join(), /맞지 않습니다: AF.*'기체'인데 '항공역학'/);
  assert.match(items[4].problems.join(), /오류.*한글용어이\(가\) 비어/);
  assert.match(items[5].problems.join(), /4번째 줄과 같은 용어/);
  assert.match(items[6].notes.join(), /영문이 같은 다른 용어.*양력/);
  assert.equal(items[7].values.categoryCode, 'AF', '분야 이름으로 코드를 채운다');
  assert.equal(plan(dictionary, table, { codeFirst: true }).items[3].status, 'new');
});

test('새 분야코드는 확인받기 전에는 문제로 두고, 섞여 적힌 분야 이름을 찾는다', () => {
  const dictionary = ready().load();
  const table = [HEAD, ['A', '가', '', '글', '엔진', 'EN'], ['B', '나', '', '글', '엔진', 'EN'], ['C', '다', '', '글', '전자', 'EN']];
  const first = plan(dictionary, table);
  assert.deepEqual(first.newCodes, [{ code: 'EN', name: '엔진', count: 3 }]);
  assert.deepEqual(statuses(first), ['problem', 'problem', 'problem']);
  assert.deepEqual(statuses(plan(dictionary, table, { newCategories: new Map([['EN', { name: '엔진' }]]) })), ['new', 'new', 'problem']);
});

// ── 서버에 저장 ───────────────────────────────────────────

test('백업한 뒤에 새 분야와 용어를 넣고, 있던 용어와 설정은 그대로 둔다', async () => {
  const server = ready([LIFT, DRAG]);
  const { google } = server;
  google.sheet('용어').cells[0].push({ value: '교사 메모' });
  google.sheet('용어').cells[1].push({ value: '남아야 함' });
  google.sheet('용어').cells[2].push({ value: '' });
  const old = JSON.stringify([google.sheet('용어').table.slice(0, 3), google.sheet('설정').table, google.sheet('항목설정').table, google.sheet('분야').table]);
  const table = [HEAD, ['Lift', '양력', '바뀐 약어', '다른 해설', '항공역학', 'AE'], ['Turbine', '=터빈', '', '+돌아가는 장치', '엔진', 'EN']];
  const categories = [{ code: 'EN', name: '엔진', color: '#9A4F16' }];
  const { items } = plan(server.load(), table, { newCategories: new Map([['EN', categories[0]]]) });

  let sizeAtBackup = 0;
  const file = google.drive.getFileById('file-1');
  const { makeCopy } = file;
  file.makeCopy = (...args) => {
    sizeAtBackup = google.sheet('용어').table.length;
    assert.equal(google.sheet('분야').table.length, 3);
    return makeCopy(...args);
  };
  const result = await runOf(server, items, { categories }).run();
  assert.equal(sizeAtBackup, 3, '아무것도 바꾸기 전에 백업한다');
  assert.deepEqual(backups(google), [result.backup]);
  assert.match(result.backup, /^항공용어사전 가져오기 전 백업 /);
  assert.deepEqual([result.added, result.updated, result.failed], [1, 0, []]);
  assert.equal(JSON.stringify([google.sheet('용어').table.slice(0, 3), google.sheet('설정').table, google.sheet('항목설정').table, google.sheet('분야').table.slice(0, 3)]), old);
  const added = server.load().byId.get('T00003');
  assert.deepEqual([added.en, added.ko, added.description, added.category, added.revision], ['Turbine', '=터빈', '+돌아가는 장치', '엔진', 1]);
  assert.ok(google.sheet('용어').cells.flat().every((cell) => !cell?.formula));
  assert.equal(server.post('history').items[0].after, '새 용어 1개 (T00003~T00003)');
});

test('백업하지 못하면 시작하지 않고, 백업 없이 용어를 보낼 수 없다', async () => {
  const server = ready([LIFT]);
  const before = JSON.stringify([...server.google.sheets.values()].map((s) => s.table));
  server.google.drive.getFileById('file-1').makeCopy = () => { throw new Error('공간 부족'); };
  const { items } = plan(server.load(), [HEAD, FLAP]);
  await assert.rejects(runOf(server, items).run(), { code: 'backup_failed' });
  assert.equal(server.post('importTerms', { importId: randomUUID(), rows: [{ values: { en: 'A' } }] }).error, 'bad_request');
  assert.equal(JSON.stringify([...server.google.sheets.values()].map((s) => s.table)), before);
});

test('덮어쓰기는 바뀐 칸만 고치고, 그 사이에 바뀐 용어와 지운 용어는 건드리지 않는다', async () => {
  const server = ready([LIFT, DRAG, FLAP, ['Rib', '리브', '', '뼈대', '기체', 'AF']]);
  const { google, post } = server;
  const table = [HEAD, ['Lift', '양력', '', '새 해설', '', 'AF'], ['Drag', '항력', 'DD', '방해하는 힘', '', 'AE'],
    ['Flap', '플랩', 'FL', '', '', 'AF'], ['Rib', '리브', 'R', '', '', 'AF']];
  const { items } = plan(server.load(), table);
  const run = runOf(server, items, { overwrite: true });
  google.sheet('용어').set('T00002', '해설', '시트에서 직접 고침');
  const flap = server.load().byId.get('T00003');
  post('deleteTerm', { id: flap.id, revision: flap.revision, before: flap });
  const result = await run.run();
  assert.equal(result.updated, 2);
  assert.deepEqual(result.failed.map((f) => f.line), [3, 4]);
  const { byId } = server.load();
  assert.deepEqual([byId.get('T00001').description, byId.get('T00001').abbr, byId.get('T00001').category, byId.get('T00001').revision], ['새 해설', 'L', '기체', 1]);
  assert.deepEqual([byId.get('T00002').abbr, byId.get('T00002').description], ['D', '시트에서 직접 고침']);
  assert.equal(byId.get('T00004').abbr, 'R');
  const [log] = post('history', { termId: 'T00004' }).items;
  assert.deepEqual([log.work, log.field, log.before, log.after], ['덮어쓰기', 'abbr', '', 'R'], '되돌릴 수 있게 이전 값을 남긴다');
});

test('서버도 줄마다 다시 검사하고, 한 줄이 잘못되어도 나머지는 넣는다', () => {
  const { post, load, google } = ready();
  const importId = randomUUID();
  post('importStart', { importId, categories: [] });
  const good = { en: 'Lift', ko: '양력', description: '힘', categoryCode: 'AE' };
  const { results } = post('importTerms', { importId, rows: [
    { values: good }, { values: { ...good, ko: '' } }, { values: { ...good, en: 'X', categoryCode: 'ZZ' } }, { values: { ...good, en: ' LIFT ' } }, { id: 'T09999', before: {}, values: good }] });
  assert.deepEqual(results.map((r) => r.status), ['added', 'invalid', 'invalid', 'same', 'gone']);
  assert.equal(load().terms.length, 1);
  assert.equal(post('importTerms', { importId, rows: [{ values: { ...good, revision: '9' } }] }).error, 'bad_request');
  assert.equal(post('importTerms', { importId, rows: Array(501).fill({ values: good }) }).error, 'bad_request');
  assert.equal(google.sheet('용어').table.length, 2);
});

// ── 5,000개와 중단 ────────────────────────────────────────

const many = manyTerms(5000);
const manyTable = [['번호', ...HEAD], ...many.terms.rows.map(([, en, ko, abbr, category, code, description], i) => [String(i + 1), en, ko, abbr, description, category, code])];
const manyCategories = many.categories.filter((c) => !['AE', 'AF'].includes(c.code));
const newCategories = new Map(manyCategories.map((c) => [c.code, c]));
const assertComplete = (server) => {
  const { terms } = server.load();
  assert.equal(terms.length, 5000);
  assert.equal(new Set(terms.map((t) => t.id)).size, 5000);
  const flat = (list) => list.map((row) => row.join('|')).sort();
  assert.deepEqual(flat(terms.map((t) => [t.en, t.ko, t.abbr, t.description, t.category, t.categoryCode])), flat(manyTable.slice(1).map((row) => row.slice(1))));
};

test('용어 5,000개를 500개씩 보내고, 어디서 끊겨도 이어서 하면 중복이 없다', async (t) => {
  const server = ready();
  const start = performance.now();
  const csv = manyTable.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const { items, newCodes } = plan(server.load(), parseTable(csv), { newCategories });
  assert.equal(newCodes.length, 2);
  assert.ok(items.every((item) => item.status === 'new'));
  t.diagnostic(`표 5,000줄 읽고 나누기 ${Math.round(performance.now() - start)}ms`);

  // 요청이 가지 못한 경우, 저장된 뒤 대답만 끊긴 경우, 서버가 바쁜 경우를 번갈아 만든다.
  let calls = 0;
  const sizes = [];
  const progress = [];
  const call = async (action, data) => {
    calls += 1;
    if (calls % 5 === 2) throw Object.assign(new Error('끊김'), { code: 'offline' });
    if (calls % 5 === 4) throw Object.assign(new Error('바쁨'), { code: 'busy', retryAfter: 1 });
    const reply = await server.call(action, data);
    if (data.rows) sizes.push(data.rows.length);
    if (calls % 5 === 0) throw Object.assign(new Error('대답이 늦음'), { code: 'timeout' });
    return reply;
  };
  const run = runOf(server, items, { call, categories: manyCategories, onProgress: (p) => progress.push(p) });
  let result = null;
  let stops = 0;
  while (!result) {
    try { result = await run.run(); } catch (error) {
      assert.ok(['offline', 'timeout'].includes(error.code), error.message);
      stops += 1;
    }
  }
  assert.ok(stops >= 4, `${stops}번 끊김`);
  assert.ok(sizes.length > 10 && sizes.every((size) => size === 500));
  assert.deepEqual([result.added, result.same, result.failed.length], [5000, 0, 0]);
  assert.deepEqual(progress.at(-1), { step: 'send', done: 5000, total: 5000 });
  assert.equal(backups(server.google).length, 1, '이어서 할 때는 백업을 다시 만들지 않는다');
  assertComplete(server);

  // 같은 표를 다시 넣어도 새 용어로 보지 않는다.
  assert.ok(plan(server.load(), manyTable).items.every((item) => item.status === 'same'));
});

test('가져오다가 창을 닫고 같은 표를 다시 넣어도 남은 것만 들어간다', async () => {
  const server = ready();
  const { items } = plan(server.load(), manyTable, { newCategories });
  let sent = 0;
  const call = async (action, data) => {
    const reply = await server.call(action, data);
    if (action === 'importTerms') sent += 1;
    if (sent === 3) throw Object.assign(new Error('창을 닫음'), { code: 'offline' });
    return reply;
  };
  await assert.rejects(runOf(server, items, { call, categories: manyCategories }).run());
  const again = plan(server.load(), manyTable);
  assert.deepEqual(again.newCodes, []);
  assert.equal(statuses(again).filter((s) => s === 'same').length, 1500);
  assert.equal((await runOf(server, again.items).run()).added, 3500);
  assertComplete(server);
});

test('용어 5,000개를 덮어쓰다가 시트에 쓰는 도중 멈춰도 이어서 마친다', async () => {
  const server = ready();
  await runOf(server, plan(server.load(), manyTable, { newCategories }).items, { categories: manyCategories }).run();
  const changed = manyTable.map((row, i) => (i ? [...row.slice(0, 4), `${row[4]} (고침)`, ...row.slice(5)] : row));
  const { items } = plan(server.load(), changed);
  assert.ok(items.every((item) => item.status === 'differs'));
  const run = runOf(server, items, { overwrite: true });

  const sheet = server.google.sheet('용어');
  const { getRange } = sheet;
  let writes = 0;
  sheet.getRange = (...args) => {
    const range = getRange.apply(sheet, args);
    const { setValues } = range;
    range.setValues = (values) => {
      writes += 1;
      if (writes === 5) throw new Error('시트 오류'); // 해설만 쓰고 수정번호는 쓰지 못한 때
      setValues(values);
    };
    return range;
  };
  await assert.rejects(run.run(), { code: 'server_error' });
  const result = await run.run();
  assert.deepEqual([result.updated, result.failed.length], [5000, 0]);
  const { terms } = server.load();
  assert.equal(terms.length, 5000);
  assert.ok(terms.every((term) => term.description.endsWith(' (고침)')));
  assert.ok(writes < 60, `이어진 줄은 한 번에 쓴다: ${writes}번`);
});
