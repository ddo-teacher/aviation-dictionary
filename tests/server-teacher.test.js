// 교사의 용어 관리(추가, 수정, 삭제, 복구, 변경 기록)를 검사한다. 비밀번호와 코드, 용어는 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTeacherDictionary } from '../docs/js/data.js';
import { createGoogle } from './helpers/fake-google.js';

const PASSWORD = 'teacher-test-pw';
const CODE = 'enter-test-1';
const LIFT = { 영문: 'Lift', 한글용어: '양력', 약어: 'L', 해설: '떠받치는 힘\n둘째 줄', 분야: '항공역학', 분야코드: 'AE', 출처: '꺼진 항목의 값' };
const DRAG = { 영문: 'Drag', 한글용어: '항력', 약어: 'D', 해설: '방해하는 힘', 분야: '항공역학', 분야코드: 'AE' };
const NEW = { en: 'Flap', ko: '플랩', abbr: 'FLP', description: '양력을 늘리는 장치', categoryCode: 'AF' };

function ready(terms = [LIFT, DRAG]) {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('분야').add({ 분야코드: 'AE', 분야: '항공역학', 순서: 1 }, { 분야코드: 'AF', 분야: '기체', 순서: 2 });
  google.sheet('용어').add(...terms);
  google.run('onSheetChange', { changeType: 'EDIT' });
  google.answer('changePassword', PASSWORD);
  google.answer('changeStudentCode', CODE);
  return google;
}

function login(google, name = '김교사') {
  const { teacherKey } = google.post({ action: 'login', password: PASSWORD, name });
  const post = (action, data = {}) => google.post({ ...data, action, teacherKey });
  const load = () => {
    const data = post('teacherData');
    return data.terms.rows.map((row) => Object.fromEntries(data.terms.fields.map((id, i) => [id, row[i]])));
  };
  const seen = (term) => ({ id: term.id, revision: term.revision, before: term });
  return {
    teacherKey, post, load,
    get: (id) => load().find((term) => term.id === id),
    save: (term, values, more = {}) => post('saveTerm', { ...(term && seen(term)), values, ...more }),
    remove: (term) => post('deleteTerm', seen(term)),
  };
}

const tables = (google) => JSON.stringify([...google.sheets.values()].map((s) => s.table));
const rowOf = (google, id) => google.sheet('용어').table.find((row) => row[0] === id);
const logs = (google) => google.sheet('변경기록').table.slice(1);

test('로그인하지 않은 요청은 모두 거절하고 시트를 바꾸지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  teacher.remove(teacher.get('T00002'));
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  const loggedOut = login(google).teacherKey;
  google.post({ action: 'logout', teacherKey: loggedOut });
  const before = tables(google);
  const version = google.props.map.get('DATA_VERSION');

  const requests = [
    { action: 'saveTerm', id: term.id, revision: term.revision, before: term, values: { en: 'Hacked' } },
    { action: 'saveTerm', values: NEW },
    { action: 'deleteTerm', id: term.id, revision: term.revision, before: term },
    { action: 'restoreTerm', id: 'T00002' }, { action: 'teacherData' }, { action: 'trash' }, { action: 'history' },
    { action: 'importStart', importId: '0'.repeat(36), categories: [{ code: 'ZZ', name: '침입', color: '#000000' }] },
    { action: 'importTerms', importId: '0'.repeat(36), rows: [{ values: NEW }] },
    { action: 'saveFields', before: [], fields: [] }, { action: 'saveCategories', before: [], categories: [] },
    { action: 'saveSchool', before: {}, values: { name: '침입', title: '침입', year: '' } }, { action: 'saveLogo', logo: null },
    { action: 'saveStudentCode', code: 'hacked-code' }, { action: 'reports', all: true }, { action: 'markReport', row: 2, done: true },
  ];
  const keys = [undefined, null, '', {}, [teacher.teacherKey], studentKey, loggedOut, `T.${'0'.repeat(64)}`, 'server_code', PASSWORD];
  const refuse = (key, label) => {
    for (const request of requests) {
      const reply = google.post({ ...request, teacherKey: key, studentKey });
      assert.deepEqual(Object.keys(reply), ['ok', 'error', 'message'], request.action);
      assert.equal(reply.error, 'invalid_key', `${request.action} ${label ?? JSON.stringify(key)}`);
    }
  };
  for (const key of keys) refuse(key);
  google.clock.now += 2 * 3600 * 1000;
  refuse(teacher.teacherKey, '2시간 지남');
  const next = login(google);
  google.answer('changePassword', 'another-test-pw');
  refuse(next.teacherKey, '비밀번호 바뀜');

  assert.equal(tables(google), before);
  assert.equal(google.props.map.get('DATA_VERSION'), version);
  assert.equal(google.drive.folders.size, 0, '백업이나 로고 폴더도 만들지 않는다');
  assert.equal(google.post({ action: 'enter', code: CODE }).studentKey, studentKey, '입장 코드도 그대로이다');
});

test('잠금을 기다리는 사이 로그인이 풀리면 저장하지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  const { getProperties } = google.props;
  let calls = 0;
  google.props.getProperties = () => {
    calls += 1;
    return calls === 1 ? getProperties() : { ...getProperties(), LOGIN_NUMBER: '99' };
  };
  assert.equal(teacher.save(term, { ko: '바뀜' }).error, 'invalid_key');
  assert.equal(rowOf(google, 'T00001')[2], '양력');
});

test('고치면 바뀐 칸에만 쓰고, 학생 자료의 버전이 오른다', () => {
  const google = ready();
  const sheet = google.sheet('용어');
  sheet.cells[0].push({ value: '교사 메모' }); // 교사가 시트에 직접 더한 열
  sheet.cells[1].push({ value: '남아야 함' });
  sheet.cells[2].push({ value: '' });
  const others = ['분야', '항목설정', '설정', '휴지통', '오류신고'].map((name) => google.sheet(name).writes);
  const drag = JSON.stringify(rowOf(google, 'T00002'));
  const teacher = login(google);
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  const { version } = google.post({ action: 'terms', studentKey });

  const reply = teacher.save(teacher.get('T00001'), { ko: ' 양력(뜨는 힘) ', description: '첫 줄\r\n둘째 줄' });
  assert.equal(reply.ok, true);
  assert.equal(reply.version, version + 1);
  assert.deepEqual(reply.term, teacher.get('T00001'));
  assert.equal(reply.term.revision, 1);
  const headers = sheet.table[0];
  const row = Object.fromEntries(headers.map((title, i) => [title, rowOf(google, 'T00001')[i]]));
  assert.deepEqual(row, { ...Object.fromEntries(headers.map((h) => [h, ''])), ...LIFT, 용어ID: 'T00001',
    한글용어: '양력(뜨는 힘)', 해설: '첫 줄\n둘째 줄', 수정일시: '2026-03-02 10:00:00', 수정번호: 1, '교사 메모': '남아야 함' });
  assert.equal(JSON.stringify(rowOf(google, 'T00002')), drag);
  assert.deepEqual(['분야', '항목설정', '설정', '휴지통', '오류신고'].map((name) => google.sheet(name).writes), others);

  const sent = google.post({ action: 'terms', studentKey });
  assert.equal(sent.version, version + 1);
  assert.equal(sent.rows[0][2], '양력(뜨는 힘)');
  assert.ok(!sent.fields.includes('revision'), '학생에게는 수정번호를 보내지 않는다');
  assert.deepEqual(logs(google), [
    ['2026-03-02 10:00:00', '김교사', '수정', 'T00001', '한글용어', '양력', '양력(뜨는 힘)'],
    ['2026-03-02 10:00:00', '김교사', '수정', 'T00001', '해설', '떠받치는 힘\n둘째 줄', '첫 줄\n둘째 줄'],
  ]);

  // 분야코드를 바꾸면 분야도 따라 바뀐다.
  assert.equal(teacher.save(reply.term, { categoryCode: 'AF' }).term.category, '기체');
  assert.equal(rowOf(google, 'T00001')[5], '기체');
});

test('추가하면 새 용어ID를 붙이고, 지운 용어의 ID는 다시 쓰지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const added = teacher.save(null, NEW);
  assert.equal(added.term.id, 'T00003');
  assert.equal(added.term.category, '기체');
  assert.deepEqual(teacher.get('T00003'), added.term);
  assert.equal(teacher.remove(added.term).ok, true);
  assert.equal(teacher.save(null, NEW).term.id, 'T00004');
  google.sheet('용어').cells.pop();
  assert.equal(teacher.save(null, NEW).term.id, 'T00005');
  assert.deepEqual(logs(google).map((row) => row[2]), ['추가', '삭제', '추가', '추가']);
});

test('교사 화면이 만든 자료로 바로 저장할 수 있다', () => {
  const google = ready();
  const teacher = login(google);
  for (const ko of ['첫 번째', '두 번째']) {
    const base = makeTeacherDictionary(teacher.post('teacherData')).byId.get('T00001');
    const reply = teacher.save(base, { ko });
    assert.equal(reply.ok, true, reply.message);
    assert.deepEqual(makeTeacherDictionary(teacher.post('teacherData')).byId.get('T00001'), reply.term);
  }
});

test('두 사람이 동시에 고치면 나중 사람에게 지금 내용을 알리고, 고른 내용으로 다시 저장한다', () => {
  const google = ready();
  const first = login(google, '김교사');
  const second = login(google, '이교사');
  const seenByFirst = first.get('T00001');
  const seenBySecond = second.get('T00001');
  assert.equal(first.save(seenByFirst, { ko: '먼저 저장' }).ok, true);

  for (const reply of [second.save(seenBySecond, { ko: '나중 저장' }), second.save(seenBySecond, { abbr: 'LF' }), second.remove(seenBySecond)]) {
    assert.equal(reply.error, 'conflict');
    assert.equal(reply.current.ko, '먼저 저장');
    assert.equal(reply.changedBy, '김교사');
  }
  assert.equal(rowOf(google, 'T00001')[2], '먼저 저장');
  assert.equal(logs(google).length, 1);

  const { current } = second.save(seenBySecond, { ko: '나중 저장' });
  assert.equal(second.save(current, { ko: '나중 저장' }).term.revision, 2);
  assert.equal(rowOf(google, 'T00001')[2], '나중 저장');
});

test('시트를 직접 고쳐 수정번호가 그대로여도 덮어쓰지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  google.sheet('용어').set('T00001', '해설', '시트에서 고침');
  const reply = teacher.save(term, { ko: '화면에서 고침' });
  assert.equal(reply.error, 'conflict');
  assert.equal(reply.current.description, '시트에서 고침');
  assert.equal(reply.changedBy, '');
  // 무엇을 보고 고쳤는지 보내지 않은 요청도 받지 않는다.
  assert.equal(teacher.post('saveTerm', { id: 'T00001', revision: 0, values: { ko: 'x' } }).error, 'conflict');
  assert.equal(teacher.post('saveTerm', { id: 'T00001', before: reply.current, values: { ko: 'x' } }).error, 'conflict');
});

test('대답을 못 받아 같은 내용을 다시 보내면 두 번 고치지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  const first = teacher.save(term, { ko: '새 뜻' });
  const again = teacher.save(term, { ko: '새 뜻' });
  assert.deepEqual(again, first);
  assert.equal(logs(google).length, 1);
});

test('다른 사람이 저장하는 중이면 기다리라고 알린다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  google.lock.heldByOther = true;
  assert.equal(teacher.save(term, { ko: 'x' }).error, 'busy');
  google.lock.heldByOther = false;
  assert.equal(teacher.save(term, { ko: 'x' }).ok, true);
});

test('같은 영문이나 약어는 알려 주고, 확인하면 저장한다', () => {
  const google = ready();
  const teacher = login(google);
  const reply = teacher.save(null, { ...NEW, en: 'LIFT', abbr: 'd' });
  assert.equal(reply.error, 'duplicate');
  assert.deepEqual(reply.duplicates.map((d) => [d.id, d.same]), [['T00001', ['en']], ['T00002', ['abbr']]]);
  assert.equal(teacher.load().length, 2);
  assert.equal(teacher.save(null, { ...NEW, en: 'LIFT', abbr: 'd' }, { allowDuplicate: true }).ok, true);
  // 이미 겹치는 용어라도 다른 항목만 고칠 때는 다시 묻지 않는다.
  assert.equal(teacher.save(teacher.get('T00003'), { ko: '다른 뜻' }).ok, true);
  // 빈 약어끼리는 같은 약어가 아니다.
  assert.equal(teacher.save(teacher.get('T00001'), { abbr: '' }).ok, true);
  assert.equal(teacher.save(teacher.get('T00002'), { abbr: '' }).ok, true);
});

test('필수 항목, 분야코드, 고칠 수 없는 항목을 서버에서 검사한다', () => {
  const google = ready([LIFT, DRAG, { 영문: 'Old', 한글용어: '옛것', 해설: '해설', 분야코드: 'ZZ' }]);
  const teacher = login(google);
  const before = tables(google);
  for (const id of ['en', 'ko', 'description', 'categoryCode']) {
    const reply = teacher.save(null, { ...NEW, [id]: ' \n ' });
    assert.equal(reply.error, 'invalid_term', id);
    assert.deepEqual(Object.keys(reply.fields), [id]);
    assert.equal(teacher.save(teacher.get('T00001'), { [id]: '' }).error, 'invalid_term');
  }
  assert.match(teacher.save(null, { ...NEW, categoryCode: 'XX' }).fields.categoryCode, /XX/);
  assert.match(teacher.save(teacher.get('T00003'), { ko: '새것' }).fields.categoryCode, /ZZ/);
  assert.equal(teacher.save(null, { ...NEW, description: '가'.repeat(5001) }).error, 'invalid_term');

  const term = teacher.get('T00001');
  for (const values of [{ id: 'T1' }, { revision: '5' }, { category: 'x' }, { source: 'x' }, { ko: 5 }, { ko: null }, { constructor: 'x' }, 'x', null]) {
    assert.equal(teacher.save(term, values).error, 'bad_request', JSON.stringify(values));
  }
  for (const id of ['T99999', '', 5, ['T00001'], {}]) {
    assert.equal(teacher.post('saveTerm', { id, revision: 0, before: term, values: { ko: 'x' } }).error, 'not_found');
  }
  assert.equal(tables(google), before);
});

test('추가 항목을 켜면 고칠 수 있고 종류에 맞는지 본다', () => {
  const google = ready();
  for (const id of ['importance', 'image', 'source']) google.sheet('항목설정').set(id, '사용', true);
  google.run('onSheetChange', { changeType: 'EDIT' });
  const teacher = login(google);
  const { editFields } = teacher.post('teacherData');
  assert.deepEqual(editFields.map((f) => f.id), ['en', 'ko', 'abbr', 'description', 'categoryCode', 'importance', 'image', 'source']);
  assert.deepEqual(editFields.filter((f) => f.required).map((f) => f.id), ['en', 'ko', 'description', 'categoryCode']);
  const term = teacher.get('T00001');
  assert.equal(term.source, '꺼진 항목의 값');
  const bad = teacher.save(term, { importance: '높음', image: 'javascript:alert(1)' });
  assert.deepEqual(Object.keys(bad.fields), ['importance', 'image']);
  assert.equal(teacher.save(term, { importance: '3', image: 'https://example.com/a' }).ok, true);
});

test('저장한 글자는 수식으로 실행되지 않는다', () => {
  const google = ready();
  const teacher = login(google);
  const attack = { en: '=IMPORTXML("x")', ko: '+1+1', abbr: '-1', description: '@SUM(A1)\n=2', categoryCode: 'AF' };
  const { term } = teacher.save(null, attack);
  assert.deepEqual(teacher.get(term.id), term);
  assert.equal(term.en, attack.en);
  teacher.save(teacher.get('T00001'), { ko: '=1+1' });
  teacher.remove(term);
  teacher.post('restoreTerm', { id: term.id });
  assert.equal(teacher.get(term.id).description, attack.description);
  for (const sheet of google.sheets.values()) assert.ok(sheet.cells.flat().every((cell) => !cell.formula), sheet.name);
});

test('삭제하면 휴지통으로 옮기고, 되살리면 보이지 않던 항목까지 돌아온다', () => {
  const google = ready();
  const teacher = login(google);
  const { studentKey } = google.post({ action: 'enter', code: CODE });
  const ids = () => google.post({ action: 'terms', studentKey }).rows.map((row) => row[0]);
  const original = rowOf(google, 'T00001').slice(0, -2);
  const term = teacher.get('T00001');

  assert.equal(teacher.remove(term).ok, true);
  assert.deepEqual(ids(), ['T00002']);
  assert.deepEqual(teacher.post('trash').items, [
    { id: 'T00001', en: 'Lift', ko: '양력', deletedAt: '2026-03-02 10:00:00', name: '김교사' }]);
  assert.equal(teacher.remove(term).error, 'not_found');
  assert.equal(teacher.save(term, { ko: 'x' }).error, 'not_found');

  const reply = teacher.post('restoreTerm', { id: 'T00001' });
  assert.equal(reply.ok, true);
  assert.deepEqual(teacher.get('T00001'), reply.term);
  assert.deepEqual(rowOf(google, 'T00001').slice(0, -2), original);
  assert.deepEqual(ids(), ['T00002', 'T00001']);
  assert.deepEqual(teacher.post('trash').items, []);
  assert.equal(teacher.post('restoreTerm', { id: 'T00001' }).error, 'not_found');
  assert.equal(teacher.post('restoreTerm', {}).error, 'not_found');
  assert.equal(teacher.save(term, { ko: 'x' }).error, 'conflict', '삭제 전에 보던 내용으로는 고칠 수 없다');
});

test('용어 시트에 마지막 한 줄만 남아도 삭제할 수 있다', () => {
  const google = ready([LIFT]);
  google.sheet('용어').maxRows = 2;
  const teacher = login(google);
  assert.equal(teacher.remove(teacher.get('T00001')).ok, true);
  assert.deepEqual(teacher.load(), []);
  assert.equal(teacher.post('restoreTerm', { id: 'T00001' }).ok, true);
});

test('같은 용어ID가 두 줄이면 엉뚱한 줄을 고치지 않는다', () => {
  const google = ready();
  google.sheet('용어').add({ ...DRAG, 용어ID: 'T00001' });
  const teacher = login(google);
  const before = tables(google);
  assert.equal(teacher.save(teacher.get('T00001'), { ko: 'x' }).error, 'not_ready');
  assert.equal(tables(google), before);
});

test('변경 기록을 보고 이전 내용으로 되돌린다', () => {
  const google = ready();
  const teacher = login(google);
  teacher.save(teacher.get('T00001'), { ko: '틀린 뜻', categoryCode: 'AF' });
  google.clock.now += 60000;
  teacher.save(teacher.get('T00002'), { ko: '다른 용어' });

  const { items, more } = teacher.post('history', { termId: 'T00001' });
  assert.equal(more, false);
  assert.deepEqual(items.map((i) => [i.field, i.title, i.before, i.after]), [
    ['categoryCode', '분야코드', 'AE', 'AF'], ['ko', '한글용어', '양력', '틀린 뜻']]);
  const values = Object.fromEntries(items.map((i) => [i.field, i.before]));
  const reply = teacher.save(teacher.get('T00001'), values, { revert: true });
  assert.deepEqual([reply.term.ko, reply.term.category], ['양력', '항공역학']);
  assert.equal(teacher.post('history').items[0].work, '되돌리기');
  assert.equal(teacher.post('history', { count: 2 }).items.length, 2);
  assert.equal(teacher.post('history', { count: 2 }).more, true);
});

test('변경 기록은 최근 5,000건만 남긴다', () => {
  const google = ready();
  google.sheet('변경기록').add(...Array.from({ length: 5000 }, (_, i) => ({ 일시: '2026-01-01 00:00:00', 작업: '수정', '새 값': String(i) })));
  const teacher = login(google);
  teacher.save(teacher.get('T00001'), { ko: '새 뜻', abbr: 'X' });
  assert.equal(logs(google).length, 5000);
  assert.equal(logs(google)[0][6], '2');
  assert.equal(logs(google).at(-1)[6], 'X');
});

test('시트에 쓰다가 실패해도 버전을 올려 학생 화면이 시트와 어긋나지 않게 한다', () => {
  const google = ready();
  const teacher = login(google);
  const term = teacher.get('T00001');
  const version = Number(google.props.map.get('DATA_VERSION'));
  google.sheet('용어').getRange = () => { throw new Error('구글 오류'); };
  assert.equal(teacher.save(term, { ko: 'x' }).error, 'server_error');
  delete google.sheet('용어').getRange;
  assert.equal(teacher.get('T00001').ko, '양력');
  google.sheet('변경기록').getRange = () => { throw new Error('구글 오류'); };
  assert.equal(teacher.save(term, { ko: 'x' }).error, 'server_error');
  assert.equal(teacher.get('T00001').ko, '양력', '기록을 남기지 못하면 용어도 바꾸지 않는다');
  assert.equal(Number(google.props.map.get('DATA_VERSION')), version + 1);
});

test('용어 5,000개에서도 저장한다', () => {
  const google = ready(Array.from({ length: 5000 }, (_, i) => ({ ...DRAG, 영문: `Sample ${i}`, 약어: '' })));
  const teacher = login(google);
  assert.equal(teacher.load().length, 5000);
  const sheet = google.sheet('용어');
  const term = teacher.get('T02500');
  const { reads, writes } = sheet;
  assert.equal(teacher.save(term, { ko: '새 뜻' }).ok, true);
  assert.deepEqual([sheet.reads - reads, sheet.writes - writes], [1, 3]);
  assert.equal(rowOf(google, 'T02500')[2], '새 뜻');
});
