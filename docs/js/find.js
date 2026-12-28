// 찾기 화면: 검색, 분야 필터, 정렬, 바로가기, 오늘의 용어, 별표
import { koreanDate, makeDictionary, termOfDay } from './data.js';
import { make } from './dom.js';
import { SORT_IDS, createSearch, shortcuts, simplify } from './search.js';
import { createTermView } from './term-view.js';
import { createVirtualList } from './virtual-list.js';

const $ = (id) => document.getElementById(id);

// store: 별표를 저장하는 곳, openReport: 오류 신고 창을 여는 함수(예시 용어일 때는 null)
export function createFindScreen({ store, openReport }) {
  const scroller = $('find-scroller');
  const top = $('find-top');
  const input = $('query');
  const categorySelect = $('category');
  const sortSelect = $('sort');
  const rail = $('rail');

  let dictionary = null;
  let search = null;
  let view = null;
  let results = [];
  let letters = [];
  let names = null; // 관련 용어를 찾는 표. 처음 필요할 때 만든다.
  let today = null; // { date, term, element }
  let stars = new Set();
  let savedScroll = 0;

  const list = createVirtualList({
    scroller,
    box: $('term-list'),
    coverHeight: () => top.offsetHeight + parseFloat(getComputedStyle(top).top),
    makeRow: (term) => view.row('li', term, () => list.toggle(term.id)),
    setOpen: (li, term, open) => view.setOpen(li, term, open),
  });

  // ── 별표 ──

  async function toggleStar(term) {
    const on = !stars.has(term.id);
    if (on) stars.add(term.id);
    else stars.delete(term.id);
    drawStars();
    await store.setStar(term.id, on).catch(console.warn);
  }

  function drawStars() {
    for (const button of document.querySelectorAll('[data-star]')) {
      button.setAttribute('aria-pressed', stars.has(button.dataset.star));
    }
    for (const mark of document.querySelectorAll('[data-mark]')) mark.hidden = !stars.has(mark.dataset.mark);
  }

  // ── 관련 용어 ──

  function findTerm(name) {
    if (!names) {
      names = new Map();
      const add = (text, term) => { if (text && !names.has(simplify(text))) names.set(simplify(text), term); };
      for (const id of ['id', 'en', 'ko', 'abbr']) for (const term of dictionary.terms) add(term[id], term);
    }
    return names.get(simplify(name)) ?? null;
  }

  function goTo(term) {
    input.value = '';
    categorySelect.value = '';
    showResults();
    const index = results.indexOf(term);
    list.scrollTo(index);
    list.toggle(term.id, true);
    list.node(term.id)?.querySelector('.term-head').focus({ preventScroll: true });
  }

  // ── 결과 ──

  const compute = () => search({ query: input.value, category: categorySelect.value, sort: sortSelect.value });
  const searching = () => simplify(input.value) !== '';

  function drawAround() {
    $('clear-query').hidden = input.value === '';
    $('today').hidden = searching() || !today;
    const count = results.length.toLocaleString('ko-KR');
    let text = searching() ? `검색 결과 ${count}개` : `용어 ${count}개`;
    if (!dictionary.terms.length) text = '아직 등록된 용어가 없습니다.';
    else if (!results.length) text = '찾는 용어가 없습니다. 다른 말이나 초성으로 찾아보세요.';
    $('count').textContent = text;

    // 검색 결과는 글자 순서가 아니므로 바로가기를 숨긴다.
    letters = searching() ? [] : shortcuts(results, sortSelect.value);
    const useful = letters.filter((l) => l.index >= 0).length > 1;
    $('find').classList.toggle('has-rail', useful);
    drawRail();
  }

  function showResults() {
    results = compute();
    drawAround();
    scroller.scrollTop = 0;
    list.show(results);
  }

  // ── 바로가기 ──

  function drawRail() {
    const size = parseFloat(getComputedStyle(rail).fontSize);
    const room = rail.clientHeight;
    if (!room || !letters.length) return;
    const step = Math.ceil((letters.length * size * 1.05) / room); // 자리가 모자라면 글자를 건너뛰며 적는다.
    rail.replaceChildren(...letters.filter((_, i) => i % step === 0)
      .map(({ letter, index }) => make('span', { class: index < 0 ? 'is-empty' : '', 'data-letter': letter, text: letter })));
    drawRailPlace();
  }

  function currentLetter() {
    const row = list.firstVisible();
    return letters.reduce((now, l, i) => (l.index >= 0 && l.index <= row ? i : now), -1);
  }

  function drawRailPlace() {
    if (!rail.clientHeight || !letters.length) return;
    const now = Math.max(0, currentLetter());
    rail.setAttribute('aria-valuemax', letters.length - 1);
    rail.setAttribute('aria-valuenow', now);
    rail.setAttribute('aria-valuetext', letters[now].letter);
    for (const span of rail.children) span.classList.toggle('is-now', span.dataset.letter === letters[now].letter);
  }

  // 용어가 없는 글자를 고르면 그 뒤에서 가장 가까운 글자로 간다.
  function jump(position, direction = 1) {
    let i = Math.max(0, Math.min(letters.length - 1, position));
    while (letters[i] && letters[i].index < 0) i += direction;
    if (!letters[i]) return;
    list.scrollTo(letters[i].index);
    drawRailPlace();
    $('rail-letter').textContent = letters[i].letter;
  }

  function dragRail(event) {
    const box = rail.getBoundingClientRect();
    const position = Math.max(0, Math.min(letters.length - 1, Math.floor(((event.clientY - box.top) / box.height) * letters.length)));
    const hasLater = letters.slice(position).some((l) => l.index >= 0);
    jump(position, hasLater ? 1 : -1);
  }

  rail.addEventListener('pointerdown', (event) => {
    rail.setPointerCapture(event.pointerId);
    $('rail-letter').hidden = false;
    dragRail(event);
  });
  rail.addEventListener('pointermove', (event) => { if (rail.hasPointerCapture(event.pointerId)) dragRail(event); });
  rail.addEventListener('lostpointercapture', () => { $('rail-letter').hidden = true; });
  rail.addEventListener('keydown', (event) => {
    const now = Math.max(0, currentLetter());
    const moves = {
      ArrowDown: [now + 1, 1], ArrowRight: [now + 1, 1], ArrowUp: [now - 1, -1], ArrowLeft: [now - 1, -1],
      Home: [0, 1], End: [letters.length - 1, -1],
    };
    if (!moves[event.key]) return;
    event.preventDefault();
    const [position, direction] = moves[event.key];
    if (position >= 0 && position < letters.length) jump(position, direction);
  });

  // ── 오늘의 용어 ──

  function drawToday() {
    const date = koreanDate();
    const term = termOfDay(dictionary.terms, date);
    const open = Boolean(today?.element.classList.contains('is-open') && today.term.id === term?.id);
    $('today-term').replaceChildren();
    today = null;
    if (!term) return;
    const element = view.row('div', term, () => view.setOpen(element, term, !element.classList.contains('is-open')));
    if (open) view.setOpen(element, term, true);
    $('today-term').append(element);
    today = { date, term, element };
  }

  // ── 학교 정보와 고르기 칸 ──

  function drawSchool({ name = '', title = '', logo = '' }) {
    $('school-title').textContent = title || '항공용어사전';
    $('school-name').textContent = name;
    $('school-name').hidden = !name;
    const image = $('school-logo');
    const hasLogo = /^data:image\/(png|jpeg);base64,/.test(logo);
    if (hasLogo) image.src = logo;
    else image.removeAttribute('src');
    image.hidden = !hasLogo;
    top.classList.toggle('has-logo', hasLogo);
  }

  function fillSelect(select, options) {
    const chosen = select.value;
    select.replaceChildren(...options.map(([value, text]) => make('option', { value, text })));
    if (options.some(([value]) => value === chosen)) select.value = chosen;
    select.disabled = options.length < 2;
  }

  // ── 입력 ──

  input.addEventListener('input', showResults);
  $('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    input.blur(); // 자판을 내려 결과를 넓게 보여 준다.
  });
  $('clear-query').addEventListener('click', () => {
    input.value = '';
    showResults();
    input.focus();
  });
  categorySelect.addEventListener('change', showResults);
  sortSelect.addEventListener('change', showResults);
  scroller.addEventListener('scroll', () => {
    const folded = -parseFloat(getComputedStyle(top).top);
    top.classList.toggle('is-small', folded > 0 && scroller.scrollTop >= folded);
    drawRailPlace();
  }, { passive: true });
  new ResizeObserver(() => {
    $('find').style.setProperty('--top-height', `${top.offsetHeight}px`);
    if (dictionary) drawRail();
  }).observe(top);
  new ResizeObserver(() => { if (dictionary) drawRail(); }).observe(rail);

  return {
    async start() {
      stars = new Set(await store.stars().catch(() => []));
      if (dictionary) drawStars();
    },

    // 서버에서 받은 모양 그대로(raw) 또는 예시 자료를 보여 준다. 보던 자리와 검색어는 유지한다.
    show(raw) {
      const isFirst = dictionary === null;
      dictionary = raw.terms.rows ? makeDictionary(raw) : raw;
      names = null;
      search = createSearch(dictionary);
      view = createTermView(dictionary, { toggleStar, isStarred: (id) => stars.has(id), report: openReport, goTo, findTerm });
      drawSchool(dictionary.school);
      fillSelect(categorySelect, [['', '모든 분야'], ...dictionary.categories.map((c) => [c.code, `${c.code} ${c.name}`])]);
      const sorts = dictionary.fields.filter((f) => SORT_IDS.includes(f.id));
      fillSelect(sortSelect, sorts.length ? sorts.map((f) => [f.id, `${f.name}순`]) : [['en', '기본 순서']]);
      drawToday();
      results = compute();
      drawAround();
      if (isFirst) list.show(results);
      else list.replace(results);
      // 느린 휴대폰에서 첫 검색만 늦어지지 않도록, 목록을 보여 준 뒤 한 번씩 미리 찾아 둔다.
      const ready = search;
      setTimeout(() => { for (const query of ['a', '가', 'ㄱ']) ready({ query }); }, 300);
    },

    // 입장이 풀렸을 때 화면에 남은 학교 정보와 용어를 모두 치운다.
    clear() {
      dictionary = null;
      search = null;
      view = null;
      names = null;
      today = null;
      results = [];
      letters = [];
      input.value = '';
      $('today-term').replaceChildren();
      $('count').textContent = '';
      drawSchool({});
      categorySelect.replaceChildren();
      sortSelect.replaceChildren();
      rail.replaceChildren();
      list.show([]);
    },

    // 다른 탭에 갔다 와도 보던 자리를 기억한다.
    leave() { savedScroll = scroller.scrollTop; },
    enter() {
      scroller.scrollTop = savedScroll;
      list.render();
      if (dictionary) drawRail();
    },
    toTop() { scroller.scrollTop = 0; },
    newDay() { if (dictionary && today?.date !== koreanDate()) { drawToday(); drawAround(); } },
  };
}
