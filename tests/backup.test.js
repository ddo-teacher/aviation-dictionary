// 학습 기록의 저장, 내보내기, 가져오기를 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeBackup, mergeRecords, readBackup } from '../docs/js/backup.js';
import { emptyRecords, openRecords } from '../docs/js/records.js';
import { memoryStore } from '../docs/js/store.js';

const card = (step, at, rating = 'know') => ({ step, rating, due: '2026-03-05', at });

function records(parts) {
  const all = emptyRecords();
  for (const [kind, values] of Object.entries(parts)) all[kind] = new Map(Object.entries(values));
  return all;
}

const file = (parts, more = {}) => JSON.stringify({
  app: 'aviation-dictionary', type: 'study-records', version: 1, records: parts, ...more,
});

test('내보낸 파일을 다시 읽으면 기록이 그대로이다', () => {
  const mine = records({
    stars: { T00001: 10 }, cards: { T00001: card(2, 20) }, wrong: { T00002: 30 }, recent: { T00003: 40 }, days: { '2026-03-02': 50 },
    quiz: { last: { right: 7, total: 10, at: 60 } },
  });
  assert.deepEqual(readBackup(makeBackup(mine)), { records: mine, dropped: 0 });
  assert.deepEqual(readBackup(`\ufeff${makeBackup(mine)}`).records, mine);
});

test('다른 파일과 새 버전 파일은 이유를 알려 주며 거절한다', () => {
  for (const text of ['', '글', 'null', '[]', '{}', '{"app":"other","records":{}}', file(null), file([])]) {
    assert.throws(() => readBackup(text), /학습 기록 파일이 아닙니다/, text);
  }
  assert.throws(() => readBackup(file({}, { version: 2 })), /버전/);
});

test('모양이 잘못된 기록만 빼고 나머지는 가져온다', () => {
  const { records: read, dropped } = readBackup(file({
    stars: { T00001: 10, T00002: '어제', T00003: -1, '': 5 },
    cards: {
      T00001: card(5, 10), T00002: card(6, 10), T00003: { ...card(1, 10), due: '2026-02-30' },
      T00004: { ...card(1, 10), rating: 'maybe' }, T00005: null, T00006: { ...card(1, 10), extra: '<b>' },
    },
    wrong: '글',
    days: { '2026-03-02': 10, '2026-13-01': 10 },
    unknown: { a: 1 },
  }));
  assert.deepEqual(read, records({
    stars: { T00001: 10 }, cards: { T00001: card(5, 10), T00006: card(1, 10) }, days: { '2026-03-02': 10 },
  }));
  assert.equal(dropped, 8);
});

test('합치면 양쪽 기록이 모두 남고, 같은 용어는 최근 기록을 쓴다', () => {
  const mine = records({ stars: { a: 1 }, cards: { a: card(1, 100), b: card(4, 300) }, days: { '2026-03-01': 1 } });
  const other = records({ stars: { b: 2 }, cards: { a: card(3, 200), b: card(2, 200), c: card(1, 50) }, days: { '2026-03-02': 2 } });
  const merged = mergeRecords(mine, other);
  assert.deepEqual(merged, records({
    stars: { a: 1, b: 2 }, cards: { a: card(3, 200), b: card(4, 300), c: card(1, 50) }, days: { '2026-03-01': 1, '2026-03-02': 2 },
  }));
  assert.deepEqual(mergeRecords(merged, other), merged);
  assert.equal(mine.cards.get('a').step, 1); // 원래 기록은 바꾸지 않는다.
});

test('기록은 저장되고, 모두 지워도 용어 자료와 입장 열쇠는 남는다', async () => {
  const store = memoryStore();
  await store.saveKey('열쇠');
  await store.saveDictionary('열쇠', { version: 1 });
  const first = await openRecords(store);
  first.toggleStar('a');
  first.saveCard('a', card(1, Date.parse('2026-03-02T00:30:00+09:00')));

  const again = await openRecords(store); // 앱을 닫았다가 다시 연 것과 같다.
  assert.equal(again.has('stars', 'a'), true);
  assert.equal(again.get('cards', 'a').step, 1);
  assert.equal(again.has('days', '2026-03-02'), true);

  await again.clear();
  assert.deepEqual(await store.loadRecords(), emptyRecords());
  assert.deepEqual(await store.load(), { key: '열쇠', dictionary: { version: 1 } });
});

test('최근 본 용어는 100개까지만 남긴다', async () => {
  const store = memoryStore();
  await store.changeRecords(() => records({ recent: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`t${i}`, i + 1])) }));
  const opened = await openRecords(store);
  opened.addRecent('new');
  assert.equal(opened.newest('recent').length, 100);
  assert.equal(opened.newest('recent')[0], 'new');
  assert.equal(opened.has('recent', 't0'), false);
  assert.equal((await store.loadRecords()).recent.size, 100);
});

test('저장에 실패하면 기존 기록을 그대로 둔다', async () => {
  const store = memoryStore();
  const opened = await openRecords(store);
  opened.toggleStar('a');
  store.changeRecords = async () => { throw new Error('저장 공간 부족'); };
  await assert.rejects(opened.clear());
  assert.equal(opened.has('stars', 'a'), true);
});

test('퀴즈에서 틀린 용어는 오답 노트에, 푼 날은 학습일에, 점수는 최근 것만 남는다', async () => {
  const store = memoryStore();
  const opened = await openRecords(store);
  opened.addAnswer('a', true, Date.parse('2026-03-02T23:59:59+09:00'));
  opened.addAnswer('b', false, Date.parse('2026-03-03T00:00:00+09:00'));
  opened.saveQuiz(3, 10, 100);
  opened.saveQuiz(8, 10, 200);

  const again = await openRecords(store);
  assert.deepEqual(again.newest('wrong'), ['b']);
  assert.deepEqual(again.entries('days').map(([date]) => date), ['2026-03-02', '2026-03-03']);
  assert.deepEqual(again.entries('quiz'), [['last', { right: 8, total: 10, at: 200 }]]);
});

test('퀴즈 점수도 가져오며, 잘못된 점수는 빼고 합칠 때는 최근 점수를 쓴다', () => {
  const score = (right, total, at) => ({ quiz: { last: { right, total, at } } });
  for (const bad of [score(11, 10, 1), score(-1, 10, 1), score(0, 0, 1), score(1.5, 10, 1), score(1, 10, 0), { quiz: { other: { right: 1, total: 2, at: 1 } } }]) {
    assert.deepEqual(readBackup(file(bad)), { records: emptyRecords(), dropped: 1 });
  }
  assert.deepEqual(readBackup(file({ stars: { a: 1 } })).records, records({ stars: { a: 1 } })); // 퀴즈가 없던 때의 파일
  const merged = mergeRecords(records(score(9, 10, 200)), records(score(2, 10, 100)));
  assert.deepEqual(merged, records(score(9, 10, 200)));
});
