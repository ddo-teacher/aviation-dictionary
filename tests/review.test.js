// 복습 간격, 카드 고르기, 넘기는 순서, 연속 학습일을 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, createDeck, daysBetween, isDue, pickCards, review, streak, swipeStep } from '../docs/js/review.js';

const NOON = Date.parse('2026-03-02T12:00:00+09:00');

test('알아요를 고를 때마다 1, 3, 7, 14, 30일로 늘고 30일에서 멈춘다', () => {
  let card;
  let now = NOON;
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
    card = review(card, 'know', now);
    days.push(daysBetween(today, card.due));
    now = Date.parse(`${card.due}T12:00:00+09:00`);
  }
  assert.deepEqual(days, [1, 3, 7, 14, 30, 30, 30]);
});

test('헷갈려요는 다음 날 보고 단계를 유지하며, 몰라요는 오늘 다시 보고 처음부터 시작한다', () => {
  const card = { step: 3, rating: 'know', due: '2026-03-02', at: 1 };
  const unsure = review(card, 'unsure', NOON);
  assert.deepEqual(unsure, { step: 3, rating: 'unsure', due: '2026-03-03', at: NOON });
  assert.equal(review(unsure, 'know', NOON).due, '2026-03-16');
  const no = review(card, 'no', NOON);
  assert.deepEqual(no, { step: 0, rating: 'no', due: '2026-03-02', at: NOON });
  assert.equal(review(no, 'know', NOON).due, '2026-03-03');
  assert.equal(review(null, 'unsure', NOON).due, '2026-03-03');
});

test('날짜는 한국 시간 자정에 바뀐다', () => {
  assert.equal(review(null, 'know', Date.parse('2026-03-02T23:59:59+09:00')).due, '2026-03-03');
  assert.equal(review(null, 'know', Date.parse('2026-03-03T00:00:00+09:00')).due, '2026-03-04');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  const card = { due: '2026-03-03' };
  assert.equal(isDue(card, '2026-03-02'), false);
  assert.equal(isDue(card, '2026-03-03'), true);
  assert.equal(isDue(card, '2026-03-09'), true);
  assert.equal(isDue(null, '2026-03-09'), false);
});

test('복습할 용어, 새 용어, 아직 때가 안 된 용어 순서로 고른다', () => {
  const cards = { a: { due: '2026-04-01' }, b: { due: '2026-03-02' }, c: { due: '2026-02-01' }, e: { due: '2026-03-05' } };
  const terms = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const pick = (count) => pickCards(terms, { cardOf: (id) => cards[id], count, today: '2026-03-02' });
  assert.deepEqual(pick(10), ['c', 'b', 'd', 'e', 'a']);
  assert.deepEqual(pick(2), ['c', 'b']);
});

test('몰라요를 고른 카드는 같은 학습의 끝에 다시 나온다', () => {
  const deck = createDeck(['a', 'b']);
  deck.rate('no', null, NOON);
  deck.move(1);
  assert.equal(deck.current().id, 'b');
  deck.rate('know', null, NOON);
  deck.move(1);
  assert.equal(deck.current().id, 'a');
  assert.deepEqual(deck.place(), { number: 3, total: 3, again: true });
  deck.rate('unsure', null, NOON);
  deck.move(1);
  assert.equal(deck.current(), null);
  assert.deepEqual(deck.summary(), { know: 1, unsure: 1, no: 0, skipped: 0 });
});

test('앞 카드로 돌아가 고쳐 골라도 단계가 두 번 오르지 않는다', () => {
  const before = { step: 1, rating: 'know', due: '2026-03-02', at: 1 };
  const deck = createDeck(['a', 'b']);
  let saved = deck.rate('know', before, NOON);
  assert.equal(saved.step, 2);
  deck.move(1);
  deck.move(-1);
  assert.equal(deck.preview('know', saved, NOON).step, 2);
  saved = deck.rate('no', saved, NOON);
  assert.equal(deck.place().total, 3);
  saved = deck.rate('know', saved, NOON); // 몰라요를 취소하면 끝에 넣은 카드도 빠진다.
  assert.equal(saved.step, 2);
  assert.equal(deck.place().total, 2);

  // 뒤에서 다시 본 카드까지 골랐으면 앞의 것은 고칠 수 없다.
  deck.rate('no', saved, NOON);
  deck.move(2);
  deck.rate('know', null, NOON);
  deck.move(-2);
  assert.equal(deck.canRate(), false);
});

test('고르지 않고 넘긴 카드와 학습 중에 삭제된 용어를 처리한다', () => {
  const deck = createDeck(['a', 'b', 'c']);
  deck.move(-1);
  assert.equal(deck.current().id, 'a');
  deck.move(1);
  deck.keep((id) => id !== 'a');
  assert.equal(deck.current().id, 'b');
  deck.keep((id) => id !== 'b');
  assert.equal(deck.current().id, 'c');
  assert.deepEqual(deck.summary(), { know: 0, unsure: 0, no: 0, skipped: 1 });
  deck.keep(() => false);
  assert.equal(deck.isEmpty(), true);
});

test('옆으로 민 것만 넘기기로 본다', () => {
  assert.equal(swipeStep(-80, 10), 1);
  assert.equal(swipeStep(80, -10), -1);
  assert.equal(swipeStep(-20, 0), 0);
  assert.equal(swipeStep(-60, 60), 0);
  assert.equal(swipeStep(5, 200), 0);
});

test('연속 학습일은 오늘 공부하기 전에도 어제까지의 날수를 보여 준다', () => {
  const count = (...days) => streak((date) => days.includes(date), '2026-03-02');
  assert.equal(count(), 0);
  assert.equal(count('2026-03-02'), 1);
  assert.equal(count('2026-02-28', '2026-03-01'), 2);
  assert.equal(count('2026-02-28', '2026-03-01', '2026-03-02'), 3);
  assert.equal(count('2026-02-27', '2026-02-28'), 0);
});
