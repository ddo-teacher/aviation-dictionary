// 교사 화면의 로그인 보관과, 고칠 때 쓰는 계산을 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, createApi } from '../docs/js/api.js';
import { createTeacher } from '../docs/js/teacher.js';
import { conflictRows, findSame, groupHistory, revertChanges } from '../docs/js/term-edit.js';

const FIELDS = ['en', 'ko', 'abbr'].map((id) => ({ id, name: id }));

function fakeStorage() {
  const map = new Map();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
}

function setup(answer = () => ({ ok: true })) {
  const box = fakeStorage();
  const state = { expired: 0, calls: [] };
  const api = {
    login: async (password, name) => ({ teacherKey: 'key-1', name, expiresAt: 5 }),
    logout: async (key) => { state.calls.push(['logout', key]); },
    teacher: async (key, action, data) => { state.calls.push([key, action, data]); return answer(); },
  };
  const open = () => createTeacher({ api, storage: () => box, onExpired: () => { state.expired += 1; } });
  return { box, state, open };
}

test('임시 열쇠만 탭에 보관하고 비밀번호는 어디에도 남기지 않는다', async () => {
  const { box, state, open } = setup();
  const teacher = open();
  await teacher.enter('teacher-test-pw', '김교사');
  assert.ok(![...box.map.values()].join().includes('teacher-test-pw'));
  assert.equal(open().login.name, '김교사', '새로고침해도 로그인이 이어진다');
  await teacher.call('trash');
  assert.deepEqual(state.calls[0], ['key-1', 'trash', undefined]);
  teacher.saveDraft({ base: null, values: { en: 'x' } });
  await teacher.leave();
  assert.deepEqual(state.calls[1], ['logout', 'key-1']);
  assert.equal(box.map.size, 0);
});

test('로그인이 풀리면 열쇠만 지우고 작성 중이던 내용은 남긴다', async () => {
  const { state, open } = setup(() => { throw new ApiError('invalid_key', ''); });
  const teacher = open();
  await teacher.enter('teacher-test-pw', '김교사');
  const draft = { base: { id: 'T00001' }, values: { ko: '쓰던 글' } };
  teacher.saveDraft(draft);
  await assert.rejects(teacher.call('saveTerm', {}), { code: 'invalid_key' });
  assert.equal(state.expired, 1);
  assert.equal(teacher.login, null);
  assert.deepEqual(open().readDraft(), draft);
});

test('연결 오류로는 로그인을 풀지 않는다', async () => {
  const { state, open } = setup(() => { throw new ApiError('offline', ''); });
  const teacher = open();
  await teacher.enter('teacher-test-pw', '김교사');
  await assert.rejects(teacher.call('trash'), { code: 'offline' });
  assert.equal(state.expired, 0);
  assert.equal(teacher.login.teacherKey, 'key-1');
});

test('브라우저가 저장을 막아도 로그인할 수 있다', async () => {
  const api = { login: async () => ({ teacherKey: 'k', name: '김교사', expiresAt: 5 }), teacher: async () => ({ ok: true }) };
  const teacher = createTeacher({ api, onExpired() {}, storage: () => { throw new Error('막힘'); } });
  await teacher.enter('teacher-test-pw', '김교사');
  assert.deepEqual(await teacher.call('trash'), { ok: true });
});

test('열쇠는 주소가 아닌 본문에만 넣고, 거절된 까닭을 화면에 넘긴다', async () => {
  const sent = [];
  const reply = { ok: false, error: 'conflict', message: '바뀜', current: { id: 'T00001' } };
  const api = createApi('https://example.com/exec', async (url, options) => {
    sent.push([url, options]);
    return { text: async () => JSON.stringify(reply) };
  });
  await assert.rejects(api.teacher('T.key', 'saveTerm', { action: 'enter', teacherKey: 'x', id: 'T00001' }),
    (error) => error.code === 'conflict' && error.reply.current.id === 'T00001');
  const [url, options] = sent[0];
  assert.equal(url, 'https://example.com/exec');
  assert.equal(options.credentials, 'omit');
  assert.deepEqual(JSON.parse(options.body), { action: 'saveTerm', teacherKey: 'T.key', id: 'T00001' });
});

test('같은 영문이나 약어를 찾되 자기 자신과 빈 값은 뺀다', () => {
  const terms = [{ id: '1', en: 'Landing  Gear', abbr: '' }, { id: '2', en: 'Lift', abbr: '' }];
  assert.deepEqual(findSame(terms, 'en', ' landing gear ', '2').map((t) => t.id), ['1']);
  assert.deepEqual(findSame(terms, 'en', 'landing gear', '1'), []);
  assert.deepEqual(findSame(terms, 'abbr', ' ', '1'), []);
});

test('함께 고친 용어는 다른 항목만 보여 주고, 내가 바꾼 항목은 내 내용을 먼저 고른다', () => {
  const base = { en: 'Lift', ko: '양력', abbr: 'L' };
  const rows = conflictRows(FIELDS, base, { ko: '내 뜻', abbr: '' }, { en: 'Lift!', ko: '남의 뜻', abbr: '' });
  assert.deepEqual(rows.map((r) => [r.field.id, r.theirs, r.mine, r.choice]),
    [['en', 'Lift!', 'Lift', 'theirs'], ['ko', '남의 뜻', '내 뜻', 'mine']]);
});

test('한 번에 고친 항목을 묶어 함께 되돌린다', () => {
  const log = (time, field, before, after, more = {}) => ({ time, name: '김', work: '수정', termId: 'T1', field, title: field, before, after, ...more });
  const groups = groupHistory([
    log('2', 'abbr', 'A', 'B'), log('2', 'ko', '가', '나'), log('1', 'ko', '다', '가'), log('1', 'ko', '라', '다'),
    log('1', '', '', 'Lift', { work: '추가', title: '' }), log('1', '', '', 'Drag', { work: '추가', title: '' }),
  ]);
  assert.deepEqual(groups.map((g) => g.changes.length), [2, 1, 1, 1, 1]);
  assert.deepEqual(revertChanges(groups[0], { ko: '나', abbr: 'A' }), [{ id: 'ko', title: 'ko', now: '나', next: '가' }]);
});
