// 암기 화면: 고르기 → 카드 → 결과
import { categoryOf, koreanDate } from './data.js';
import { icon, make } from './dom.js';
import { createDeck, daysBetween, isDue, pickCards, swipeStep } from './review.js';

const $ = (id) => document.getElementById(id);

const DIRECTIONS = [
  { id: 'en-ko', front: ['en'], back: ['ko'] },
  { id: 'ko-en', front: ['ko'], back: ['en'] },
  { id: 'abbr', front: ['abbr'], back: ['en', 'ko'] },
];
const CHOICE_KEY = 'aviation-dictionary.cards';
const FIRST_CHOICE = { direction: 'en-ko', range: 'all', count: '10' };

function readChoice() {
  try {
    return { ...FIRST_CHOICE, ...JSON.parse(localStorage.getItem(CHOICE_KEY)) };
  } catch {
    return { ...FIRST_CHOICE };
  }
}

export function createCardsScreen({ records }) {
  const form = $('cards-setup');
  const stage = $('card-stage');

  let dictionary = null;
  let choice = readChoice();
  let deck = null;
  let flipped = false; // 지금 카드가 뒷면인지
  let answered = false; // 뒷면을 한 번이라도 보았는지

  const fieldOf = (id) => dictionary.fields.find((field) => field.id === id);
  const directions = () => DIRECTIONS.filter((d) => [...d.front, ...d.back].every(fieldOf));
  const direction = () => directions().find((d) => d.id === choice.direction) ?? directions()[0];

  // ── 고르기 ──

  // 카드 방향에 필요한 글자가 비어 있는 용어(예: 약어가 없는 용어)는 뺀다.
  function usableTerms() {
    const now = direction();
    if (!now) return [];
    return dictionary.terms.filter((term) => now.front.every((id) => term[id]) && now.back.some((id) => term[id]));
  }

  function ranges() {
    const today = koreanDate();
    const recorded = (kind) => (term) => records.has(kind, term.id);
    return [
      { id: 'due', name: '오늘 복습할 용어', has: (term) => isDue(records.get('cards', term.id), today) },
      { id: 'all', name: '모든 분야', has: () => true },
      { id: 'stars', name: '별표한 용어', group: '내 단어장', has: recorded('stars') },
      { id: 'wrong', name: '오답 노트', group: '내 단어장', has: recorded('wrong') },
      { id: 'recent', name: '최근 본 용어', group: '내 단어장', has: recorded('recent') },
      ...dictionary.categories.map((c) => ({
        id: `category:${c.code}`, name: `${c.code} ${c.name}`, group: '분야', has: (term) => term.categoryCode === c.code,
      })),
    ];
  }

  function chosenTerms() {
    const all = ranges();
    const range = all.find((r) => r.id === choice.range) ?? all.find((r) => r.id === FIRST_CHOICE.range);
    return usableTerms().filter(range.has);
  }

  function drawSetup() {
    const options = $('cards-direction');
    options.replaceChildren(...directions().map((d) => {
      const names = (ids) => ids.map((id) => fieldOf(id).name).join('·');
      const input = make('input', { type: 'radio', name: 'direction', value: d.id });
      input.checked = d === direction();
      return make('label', {}, input, make('span', { text: `${names(d.front)} → ${names(d.back)}` }));
    }));
    for (const input of form.querySelectorAll('input[name="count"]')) input.checked = input.value === choice.count;

    const terms = usableTerms();
    const select = $('cards-range');
    const groups = new Map();
    select.replaceChildren();
    for (const range of ranges()) {
      const count = terms.filter(range.has).length;
      const option = make('option', { value: range.id, text: `${range.name} (${count.toLocaleString('ko-KR')})` });
      if (!range.group) {
        select.append(option);
        continue;
      }
      if (!groups.has(range.group)) {
        groups.set(range.group, make('optgroup', { label: range.group }));
        select.append(groups.get(range.group));
      }
      groups.get(range.group).append(option);
    }
    select.value = choice.range;
    if (select.selectedIndex < 0) select.value = FIRST_CHOICE.range; // 고른 분야가 없어졌다.
    drawCount();
  }

  function drawCount() {
    const count = chosenTerms().length;
    let text = `카드 ${Math.min(count, Number(choice.count))}장을 봅니다.`;
    if (!count && choice.range === 'due') text = '오늘 복습할 용어가 없습니다. 분야를 골라 새 용어를 외워 보세요.';
    else if (!count) text = '이 범위에는 볼 수 있는 용어가 없습니다. 다른 범위를 골라 주세요.';
    $('cards-count').textContent = text;
    $('cards-start').disabled = count === 0;
  }

  form.addEventListener('change', () => {
    const data = new FormData(form);
    const changedDirection = data.get('direction') !== choice.direction;
    choice = { direction: data.get('direction') ?? choice.direction, range: data.get('range'), count: data.get('count') };
    try {
      localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
    } catch { /* 저장하지 못해도 지금은 고른 대로 동작한다. */ }
    if (!changedDirection) {
      drawCount();
      return;
    }
    drawSetup(); // 방향에 따라 볼 수 있는 용어 수가 달라진다.
    form.querySelector('input[name="direction"]:checked').focus({ preventScroll: true });
  });

  function start() {
    const ids = pickCards(chosenTerms(), {
      cardOf: (id) => records.get('cards', id), count: Number(choice.count), today: koreanDate(),
    });
    if (!ids.length) {
      showSetup();
      return;
    }
    deck = createDeck(ids);
    openCard();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    start();
  });

  // ── 화면 바꾸기 ──

  function showPart(name) {
    for (const id of ['cards-setup', 'cards-play', 'cards-done']) $(id).hidden = id !== name;
    $('cards-stop').hidden = name !== 'cards-play';
  }

  function showSetup() {
    deck = null;
    stage.replaceChildren();
    showPart('cards-setup');
    if (dictionary) drawSetup();
  }

  // ── 카드 ──

  function face(term, ids, extra) {
    const category = categoryOf(dictionary, term);
    const words = ids.filter((id) => term[id]).map((id) => make('p', { class: `card-${id}`, ...(id === 'en' && { lang: 'en' }), text: term[id] }));
    return make('div', { class: 'card-face' },
      make('p', { class: 'card-category' }, make('span', { class: 'term-code', text: category.code }), ` ${category.name}`),
      make('div', { class: 'card-words' }, ...words, ...extra));
  }

  function drawCard() {
    const term = dictionary.byId.get(deck.current().id);
    const { front, back } = direction();
    const long = dictionary.fields.filter((f) => f.type === '긴 글' && f.detail && term[f.id]);
    const card = make('div', { class: 'card', role: 'button', tabindex: '0' },
      make('div', { class: 'card-inner' },
        face(term, front, []),
        face(term, back, long.map((f) => make('p', { class: 'card-long', text: term[f.id] })))));
    card.style.setProperty('--category', categoryOf(dictionary, term).color);
    stage.replaceChildren(card); // 카드를 새로 만들어, 다음 카드의 뒷면이 뒤집히는 동안 비치지 않게 한다.
    showPart('cards-play');
    drawState();
  }

  function drawState() {
    const { number, total, again } = deck.place();
    $('card-place').textContent = `${number} / ${total}${again ? ' · 다시 보기' : ''}`;
    $('card-before').disabled = number === 1;

    const card = stage.firstElementChild;
    card.classList.toggle('is-flipped', flipped);
    card.querySelectorAll('.card-face').forEach((side, i) => side.setAttribute('aria-hidden', (i === 1) !== flipped));

    const { rating, id } = deck.current();
    const canRate = answered && deck.canRate();
    $('card-ratings').hidden = !canRate;
    $('card-hint').hidden = canRate;
    $('card-hint').textContent = answered ? '뒤에서 이미 다시 고른 카드입니다.' : '카드를 누르면 뒤집힙니다.';
    const now = Date.now();
    for (const button of $('card-ratings').children) {
      const { due } = deck.preview(button.value, records.get('cards', id), now);
      const days = daysBetween(koreanDate(now), due);
      button.lastElementChild.textContent = ['잠시 뒤', '내일'][days] ?? `${days}일 뒤`;
      button.setAttribute('aria-pressed', button.value === rating);
    }
  }

  const focusCard = () => stage.firstElementChild?.focus({ preventScroll: true });

  function openCard() {
    if (!deck.current()) {
      finish();
      return;
    }
    answered = deck.current().rating !== null; // 이미 고른 카드로 돌아왔으면 바로 고칠 수 있다.
    flipped = false;
    drawCard();
    focusCard();
  }

  function flip() {
    flipped = !flipped;
    answered = true;
    drawState();
  }

  function move(step) {
    if (step < 0 && deck.place().number === 1) return;
    deck.move(step);
    openCard();
  }

  function rate(rating) {
    const { id } = deck.current();
    records.saveCard(id, deck.rate(rating, records.get('cards', id)));
    move(1);
  }

  function finish() {
    const count = deck.summary();
    const line = (name, value) => make('div', {}, make('dt', { text: name }), make('dd', { text: `${value}개` }));
    $('cards-result').replaceChildren(
      line('알아요', count.know),
      line('헷갈려요', count.unsure),
      line('아직 몰라요', count.no),
      line('고르지 않고 넘김', count.skipped),
    );
    deck = null;
    stage.replaceChildren();
    showPart('cards-done');
    $('cards-more').disabled = chosenTerms().length === 0;
    $('cards-done-title').focus();
  }

  for (const button of $('card-ratings').children) button.addEventListener('click', () => rate(button.value));
  $('card-before').prepend(icon('before'));
  $('card-next').append(icon('next'));
  $('card-before').addEventListener('click', () => move(-1));
  $('card-next').addEventListener('click', () => move(1));
  $('cards-stop').addEventListener('click', showSetup);
  $('cards-back').addEventListener('click', showSetup);
  $('cards-more').addEventListener('click', start);

  // ── 누르기와 옆으로 밀기 ──
  // 위아래로 움직이면 브라우저가 화면을 내리고 pointercancel을 보낸다(CSS의 touch-action: pan-y).

  let press = null; // 누르기 시작한 자리
  let dragged = false; // 끌다가 뗀 것은 누르기로 보지 않는다.

  stage.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary) { // 두 손가락으로 확대하는 중
      press = null;
      dragged = true;
      return;
    }
    dragged = false;
    press = event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });
  window.addEventListener('pointercancel', () => { press = null; });
  window.addEventListener('pointerup', (event) => {
    if (press?.id !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    press = null;
    dragged = Math.hypot(dx, dy) > 10;
    const step = swipeStep(dx, dy);
    if (step && deck) move(step);
  });
  stage.addEventListener('click', () => {
    if (deck && !dragged) flip();
    dragged = false;
  });

  document.addEventListener('keydown', (event) => {
    if (!deck || $('cards').hidden || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (!event.repeat) move(event.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { // 긴 해설을 키보드로 내려 본다.
      event.preventDefault();
      stage.querySelector('[aria-hidden="false"]').scrollBy({ top: event.key === 'ArrowDown' ? 80 : -80 });
      return;
    }
    const onCard = !event.target.closest?.('button'); // 다른 버튼 위에서는 그 버튼을 누른다.
    if (onCard && (event.key === ' ' || (event.key === 'Enter' && event.target.closest?.('.card')))) {
      event.preventDefault();
      if (!event.repeat) flip();
    }
  });

  return {
    show(newDictionary) {
      dictionary = newDictionary;
      if (!deck) {
        if (!$('cards-setup').hidden) drawSetup();
        return;
      }
      // 카드를 보는 중에 새 자료가 왔다. 삭제된 용어의 카드만 뺀다.
      const id = deck.current().id;
      deck.keep((termId) => dictionary.byId.has(termId));
      if (deck.isEmpty() || !direction()) showSetup();
      else if (deck.current()?.id === id) drawCard();
      else openCard();
    },
    clear() {
      dictionary = null;
      showSetup();
      $('cards-direction').replaceChildren();
      $('cards-range').replaceChildren();
    },
    enter() {
      if (deck) focusCard();
      else if (!$('cards-setup').hidden) drawSetup();
    },
    newDay() { if (dictionary && !deck && !$('cards-setup').hidden) drawSetup(); },
    // 기록을 통째로 바꾸거나 지웠을 때. 보던 카드는 이전 기록을 기억하고 있으므로 끝낸다.
    reset: showSetup,
    forgetChoice() {
      choice = { ...FIRST_CHOICE };
      try {
        localStorage.removeItem(CHOICE_KEY);
      } catch { /* 저장을 막아 둔 브라우저 */ }
    },
  };
}
