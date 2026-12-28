// 암기 카드의 계산: 복습 간격, 카드 고르기, 넘기는 순서, 연속 학습일. 화면과 상관없이 동작한다.
//
// 용어 하나의 암기 기록: { step, rating, due, at }
//   step   : '알아요'가 쌓인 단계(0~5). '몰라요'를 고르면 0으로 돌아간다.
//   rating : 마지막에 고른 것. no(몰라요), unsure(헷갈려요), know(알아요)
//   due    : 다시 볼 날짜(한국 시간). 예: 2026-03-02
//   at     : 고른 시각. 기록을 합칠 때 어느 쪽이 최근인지 비교한다.
import { koreanDate } from './data.js';

export const INTERVALS = [1, 3, 7, 14, 30]; // '알아요'를 고를 때마다 늘어나는 날수
export const RATINGS = ['no', 'unsure', 'know'];

const DAY = 24 * 60 * 60 * 1000;
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / DAY;

export function addDays(date, days) {
  return new Date((dayNumber(date) + days) * DAY).toISOString().slice(0, 10);
}

export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

// 카드를 보고 고른 것에 따라 새 암기 기록을 만든다. card는 이전 기록이고, 처음 보는 용어면 비어 있다.
export function review(card, rating, now = Date.now()) {
  const today = koreanDate(now);
  const step = card?.step ?? 0;
  if (rating === 'know') {
    const next = Math.min(step + 1, INTERVALS.length);
    return { step: next, rating, due: addDays(today, INTERVALS[next - 1]), at: now };
  }
  if (rating === 'unsure') return { step, rating, due: addDays(today, 1), at: now };
  // 몰라요: 같은 학습의 끝에 다시 나온다. 그 전에 그만두어도 오늘 복습할 용어에 남는다.
  return { step: 0, rating: 'no', due: today, at: now };
}

export const isDue = (card, today) => Boolean(card) && card.due <= today;

// 볼 카드를 고른다. 복습할 때가 된 용어, 처음 보는 용어, 아직 때가 안 된 용어 순서로 뽑고 같은 순서끼리는 섞는다.
export function pickCards(terms, { cardOf, count, today, random = Math.random }) {
  const order = (card) => {
    if (!card) return 1;
    return isDue(card, today) ? 0 : 2;
  };
  return terms
    .map((term) => {
      const card = cardOf(term.id);
      return { id: term.id, group: order(card), due: card?.due ?? '', mix: random() };
    })
    .sort((a, b) => a.group - b.group || (a.due < b.due ? -1 : Number(a.due > b.due)) || a.mix - b.mix)
    .slice(0, count)
    .map(({ id }) => id);
}

// 한 번의 학습. '몰라요'를 고른 카드는 맨 끝에 다시 넣는다.
export function createDeck(ids) {
  let entries = ids.map((id) => ({ id, rating: null, before: null }));
  let position = 0;

  const current = () => entries[position] ?? null;
  const repeats = () => entries.slice(position + 1).filter((entry) => entry.id === current().id);
  // 앞 카드로 돌아가 고쳐 고르면, 처음 고르기 전의 기록에서 다시 계산한다.
  const base = (card) => (current().rating ? current().before : card ?? null);

  return {
    current,
    place: () => ({
      number: position + 1,
      total: entries.length,
      again: entries.slice(0, position).some((entry) => entry.id === current()?.id),
    }),
    // 뒤에서 다시 본 카드까지 이미 골랐으면 앞의 것은 고칠 수 없다.
    canRate: () => !repeats().some((entry) => entry.rating),
    preview: (rating, card, now) => review(base(card), rating, now),
    rate(rating, card, now) {
      const entry = current();
      const old = repeats();
      entry.before = base(card);
      entry.rating = rating;
      entries = entries.filter((e) => !old.includes(e));
      if (rating === 'no') entries.push({ id: entry.id, rating: null, before: null });
      return review(entry.before, rating, now);
    },
    move(step) { position = Math.max(0, Math.min(entries.length, position + step)); },
    // 학습 중에 지워진 용어의 카드를 뺀다.
    keep(exists) {
      position = entries.slice(0, position).filter((entry) => exists(entry.id)).length;
      entries = entries.filter((entry) => exists(entry.id));
    },
    isEmpty: () => entries.length === 0,
    // 용어마다 마지막에 고른 것을 센다. skipped는 고르지 않고 넘긴 용어 수이다.
    summary() {
      const last = new Map();
      for (const { id, rating } of entries) last.set(id, rating ?? last.get(id) ?? 'skipped');
      const count = { know: 0, unsure: 0, no: 0, skipped: 0 };
      for (const rating of last.values()) count[rating] += 1;
      return count;
    },
  };
}

// 옆으로 민 것이면 1(다음) 또는 -1(이전), 아니면 0. 비스듬히 위아래로 움직인 것은 넘기기로 보지 않는다.
export function swipeStep(dx, dy) {
  if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

// 연속 학습일. 오늘 아직 공부하지 않았으면 어제까지 이어진 날수를 보여 준다.
export function streak(studied, today) {
  let date = studied(today) ? today : addDays(today, -1);
  let days = 0;
  while (studied(date)) {
    days += 1;
    date = addDays(date, -1);
  }
  return days;
}
