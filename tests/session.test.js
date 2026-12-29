// 입장과 자료 갱신을 검사한다. 진짜 서버 코드(server/Server.gs)를 흉내 낸 구글 위에서 돌려 주고받는다.
// 코드와 학교명은 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, createApi } from '../docs/js/api.js';
import { createSession } from '../docs/js/session.js';
import { memoryStore } from '../docs/js/store.js';
import { createGoogle } from './helpers/fake-google.js';
import { hasWord } from './helpers/has-word.js';

const CODE = '4826';
const URL = 'https://example.com/exec';

function setup() {
  const google = createGoogle();
  google.run('updateServer');
  google.run('setup');
  google.sheet('설정').set('학교명', '값', '지어낸학교');
  google.sheet('분야').add({ 분야코드: 'AE', 분야: '항공역학', '표시 색': '#0B5C8A', 순서: 1 });
  google.sheet('용어').add({ 영문: 'Lift', 한글용어: '양력', 해설: '떠받치는 힘', 분야코드: 'AE' });
  google.run('onSheetChange', { changeType: 'EDIT' });
  google.answer('changeStudentCode', CODE);

  const net = { calls: [], options: [], break: () => null };
  const send = async (url, options) => {
    const { action } = JSON.parse(options.body);
    net.calls.push(action);
    net.options.push({ url, ...options });
    const broken = net.break(action);
    if (broken instanceof Error) throw broken;
    return { text: async () => broken ?? google.raw(options.body) };
  };
  return { google, net, store: memoryStore(), api: createApi(URL, send) };
}

function start({ api, store }) {
  const log = [];
  const view = {
    askCode: (rejected) => log.push(['askCode', rejected]),
    showLoading: () => log.push(['loading']),
    showDictionary: (saved) => log.push(['dictionary', saved.terms.rows.map((row) => row[1])]),
    showProblem: (error, has) => log.push(['problem', error?.code ?? null, has]),
  };
  return { session: createSession({ api, store, view }), log };
}

async function entered() {
  const world = setup();
  const { session } = start(world);
  await session.open();
  await session.enter(CODE);
  await world.store.setRecord('stars', 'T00001', 1);
  world.net.calls.length = 0;
  return world;
}

test('처음에는 코드를 묻고, 맞으면 용어를 받는다. 코드는 저장하지 않고 주소에도 넣지 않는다', async () => {
  const world = setup();
  const { session, log } = start(world);
  await session.open();
  assert.deepEqual(log, [['askCode', false]]);
  assert.deepEqual(world.net.calls, []);

  await assert.rejects(session.enter('wrong-code'), { code: 'wrong_code' });
  assert.equal((await world.store.load()).key, null);
  assert.equal(log.length, 1);

  await session.enter(CODE);
  assert.deepEqual(log.slice(1), [['loading'], ['dictionary', ['Lift']], ['problem', null, true]]);
  const saved = await world.store.load();
  assert.ok(saved.key && saved.dictionary);
  assert.ok(!hasWord(JSON.stringify(saved), CODE));
  for (const options of world.net.options) {
    assert.equal(options.url, URL);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.method, 'POST');
  }
});

test('다시 열면 저장된 용어를 먼저 보여 주고 버전만 확인한다', async () => {
  const world = await entered();
  const { session, log } = start(world);
  await session.open();
  assert.deepEqual(log, [['dictionary', ['Lift']], ['problem', null, true]]);
  assert.deepEqual(world.net.calls, ['dataVersion']);
});

test('버전이 바뀌었을 때만 새로 받는다', async () => {
  const world = await entered();
  world.google.sheet('용어').add({ 영문: 'Drag', 한글용어: '항력', 해설: '방해하는 힘', 분야코드: 'AE' });
  world.google.run('onSheetChange', { changeType: 'EDIT' });
  const { session, log } = start(world);
  await session.open();
  assert.deepEqual(log, [['dictionary', ['Lift']], ['dictionary', ['Lift', 'Drag']], ['problem', null, true]]);
  assert.equal((await world.store.load()).dictionary.terms.rows.length, 2);
});

test('인터넷이 끊기거나 받는 중에 실패하면 저장된 자료를 그대로 둔다', async () => {
  const failures = [
    ['offline', () => new TypeError('Failed to fetch')],
    ['bad_reply', () => '<html>구글 안내 화면</html>'],
    ['server_error', () => '{"ok":false,"error":"server_error","message":"문제"}'],
    ['offline', (action) => (action === 'terms' ? new TypeError('끊김') : null)],
    ['bad_reply', (action) => (action === 'terms' ? '{"ok":true,"version":9}' : null)],
  ];
  for (const [code, broken] of failures) {
    const world = await entered();
    world.google.run('onSheetChange', { changeType: 'EDIT' });
    const before = await world.store.load();
    world.net.break = broken;
    const { session, log } = start(world);
    await session.open();
    assert.deepEqual(log, [['dictionary', ['Lift']], ['problem', code, true]]);
    assert.deepEqual(await world.store.load(), before);

    world.net.break = () => null; // 다시 연결되면 이어서 받는다.
    await session.refresh();
    assert.deepEqual(log.at(-1), ['problem', null, true]);
    assert.notEqual((await world.store.load()).dictionary.version, before.dictionary.version);
  }
});

test('입장 코드가 바뀌면 용어와 학교 정보를 지우고 새 코드를 묻되 별표는 남긴다', async () => {
  const world = await entered();
  world.google.answer('changeStudentCode', '7391');
  const { session, log } = start(world);
  await session.open();
  assert.deepEqual(log, [['dictionary', ['Lift']], ['askCode', true]]);
  assert.deepEqual(await world.store.load(), { key: null, dictionary: null });
  assert.deepEqual([...(await world.store.loadRecords()).stars.keys()], ['T00001']);

  await assert.rejects(session.enter(CODE), { code: 'wrong_code' });
  await session.enter('7391');
  assert.deepEqual(log.at(-2), ['dictionary', ['Lift']]);
});

test('다른 창에서 이미 새 코드로 입장했으면 그 열쇠를 이어 쓴다', async () => {
  const world = await entered();
  const { session, log } = start(world);
  await session.open();
  world.google.answer('changeStudentCode', '7391');
  await world.store.saveKey((await world.api.enter('7391')).studentKey);
  await session.refresh();
  assert.ok(!log.some(([name]) => name === 'askCode'));
  assert.deepEqual(log.at(-1), ['problem', null, true]);
});

test('입장은 했지만 용어를 못 받았으면 코드를 다시 묻지 않고 이어서 받는다', async () => {
  const world = setup();
  world.net.break = (action) => (action === 'terms' ? new TypeError('끊김') : null);
  const { session, log } = start(world);
  await session.open();
  await session.enter(CODE);
  assert.deepEqual(log.at(-1), ['problem', 'offline', false]);
  world.net.break = () => null;
  await session.refresh();
  assert.deepEqual(log.at(-2), ['dictionary', ['Lift']]);
});

test('오류 신고를 보내고, 열쇠가 거절되면 입장 화면으로 간다', async () => {
  const world = await entered();
  const { session, log } = start(world);
  await session.open();
  await session.report('T00001', '=뜻이 이상해요');
  assert.equal(world.google.sheet('오류신고').table.length, 2);
  world.google.answer('changeStudentCode', '7391');
  await assert.rejects(session.report('T00001', '의견'), ApiError);
  assert.deepEqual(log.at(-1), ['askCode', true]);
});

test('로그아웃하면 열쇠와 용어만 지우고 학습 기록은 남긴다. 인터넷이 없어도 된다', async () => {
  const world = await entered();
  const { session, log } = start(world);
  await session.open();
  world.net.break = () => new TypeError('끊김');
  world.net.calls.length = 0;
  await session.leave();
  assert.deepEqual(log.at(-1), ['askCode', false]);
  assert.deepEqual(world.net.calls, []);
  assert.deepEqual(await world.store.load(), { key: null, dictionary: null });
  assert.deepEqual([...(await world.store.loadRecords()).stars.keys()], ['T00001']);

  world.net.break = () => null;
  const again = start(world);
  await again.session.open();
  assert.deepEqual(again.log, [['askCode', false]], '다시 열어도 코드를 묻는다');
  await session.enter(CODE);
  assert.deepEqual(log.at(-2), ['dictionary', ['Lift']]);
});

test('자료를 확인하거나 받는 중에 로그아웃해도 용어가 다시 나타나지 않는다', async () => {
  for (const moment of ['dataVersion', 'terms']) {
    const world = await entered();
    world.google.run('onSheetChange', { changeType: 'EDIT' });
    const { session, log } = start(world);
    let left = null;
    world.net.break = (action) => {
      if (action === moment) left ??= session.leave();
      return null;
    };
    await session.open();
    await left;
    assert.deepEqual(log, [['dictionary', ['Lift']], ['askCode', false]], moment);
    assert.deepEqual(await world.store.load(), { key: null, dictionary: null });
  }
});

test('다른 창에서 새 열쇠를 받았어도 로그아웃하면 모두 지우고, 지우지 못하면 알린다', async () => {
  const world = await entered();
  const { session, log } = start(world);
  await session.open();
  world.google.answer('changeStudentCode', '7391');
  await world.store.saveKey((await world.api.enter('7391')).studentKey);
  const { forget } = world.store;
  world.store.forget = async () => { throw new Error('저장 공간 오류'); };
  await assert.rejects(session.leave());
  assert.ok(!log.some(([name]) => name === 'askCode'));
  world.store.forget = forget;
  await session.leave();
  assert.deepEqual(await world.store.load(), { key: null, dictionary: null });
});
