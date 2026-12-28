// 교사 화면의 책 출력: 고르기 → 앞부분 미리보기 → 만들기 → 인쇄
import { describeProblem } from './admin-editor.js';
import { ask } from './ask.js';
import { PRINT_GUIDE, Stopped, makeBook, printBook, setPaper } from './book-pages.js';
import { SHAPES, bookFields, importanceValues, letterName, newExamNumber, pickTerms, rangeName, readExamNumber } from './book-plan.js';
import { make } from './dom.js';
import { LETTERS, createSearch } from './search.js';

const $ = (id) => document.getElementById(id);
const number = (n) => n.toLocaleString('ko-KR');
const PREVIEW_DELAY = 300;
const RESULTS = 50; // 직접 고를 때 한 번에 보여 줄 용어 수
const SHAPE_NAMES = Object.fromEntries(SHAPES);

export function createBookPanel({ teacher }) {
  let dictionary = null;
  let search = null;
  let isShown = false;
  let isStale = true; // 미리보기를 다시 만들어야 하는지
  let job = null; // 지금 만드는 일. { stopper, isPreview }
  let timer = 0;
  let book = null; // 다 만든 책. { paper, name, shape, dictionary: 만들 때의 자료 }
  let printLogo = { of: '', logo: '' }; // 받아 둔 인쇄용 로고. of는 그때의 화면용 로고이다.
  const values = { category: null, importance: null, chosen: new Set() }; // 범위마다 고른 값
  const picked = {}; // 모양마다 항목을 넣을지 고른 것: { 모양: Map(항목ID → 넣을지) }

  $('book-shape').append(...SHAPES.map(([value, text]) => {
    const input = make('input', { type: 'radio', name: 'shape', value });
    input.checked = value === 'dictionary';
    return make('label', {}, input, make('span', { text }));
  }));
  for (const [id, chosen] of [['book-from', 'A'], ['book-to', 'Z']]) {
    $(id).append(...LETTERS.en.map((letter) => make('option', { value: letter, text: letterName(letter) })));
    $(id).value = chosen;
  }
  $('book-exam-number').value = newExamNumber();

  const shape = () => $('book-form').elements.shape.value;
  const say = (text, isWrong = false) => {
    $('book-message').textContent = text;
    $('book-message').classList.toggle('is-wrong', isWrong);
  };

  // ── 고르는 칸 ──

  // 넣고 뺄 수 있는 항목. 시험지에는 해설만, 단어장과 카드에는 그림을 뺀 항목을 넣을 수 있다.
  function choosable() {
    const fields = bookFields(dictionary.fields);
    if (shape() === 'exam') return fields.filter((f) => f.id === 'description');
    return shape() === 'dictionary' ? fields : fields.filter((f) => f.type !== '그림 주소');
  }
  const isFixed = (field) => field.id === 'en' || field.id === 'ko';
  const byDefault = (field) => ({ dictionary: true, exam: false }[shape()] ?? ['abbr', 'description'].includes(field.id));
  const isPicked = (field) => isFixed(field) || (picked[shape()]?.get(field.id) ?? byDefault(field));

  function check(text, checked, onChange) {
    const input = make('input', { type: 'checkbox' });
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    return make('label', { class: 'check' }, input, make('span', { text }));
  }

  function currentRange() {
    const kind = $('book-range').value;
    return { kind, values: values[kind] ?? new Set(), from: $('book-from').value, to: $('book-to').value };
  }

  function drawValues(kind) {
    const list = kind === 'category'
      ? [...dictionary.categories.map((c) => [c.code, `${c.code} ${c.name}`]),
        ...[...new Set(dictionary.terms.map((t) => t.categoryCode))].filter((code) => !dictionary.categories.some((c) => c.code === code)).map((code) => [code, `${code} (분야 시트에 없음)`])]
      : importanceValues(dictionary).map((value) => [value, value]);
    values[kind] ??= new Set(list.slice(0, 1).map(([value]) => value));
    for (const value of values[kind]) if (!list.some(([one]) => one === value)) values[kind].delete(value);
    const counts = new Map();
    for (const term of dictionary.terms) {
      const value = kind === 'category' ? term.categoryCode : (term.importance ?? '').trim();
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    $('book-values').replaceChildren(...list.map(([value, text]) => check(`${text} (${number(counts.get(value) ?? 0)}개)`, values[kind].has(value), (on) => {
      if (on) values[kind].add(value);
      else values[kind].delete(value);
      changed();
    })), ...(list.length ? [] : [make('p', { class: 'note', text: '중요도가 적힌 용어가 없습니다. [항목·분야]에서 중요도를 켜고 용어에 값을 적으면 고를 수 있습니다.' })]));
  }

  // 검색어가 없으면 이미 고른 용어를 보여 준다.
  function found() {
    const query = $('book-query').value;
    search ??= createSearch(dictionary);
    return query.trim() ? search({ query }) : dictionary.terms.filter((term) => values.chosen.has(term.id));
  }
  function drawResults() {
    const list = found();
    const hasQuery = $('book-query').value.trim() !== '';
    $('book-found').textContent = hasQuery
      ? `찾은 용어 ${number(list.length)}개${list.length > RESULTS ? ` 중 앞의 ${RESULTS}개` : ''}`
      : `고른 용어${list.length > RESULTS ? ` 중 앞의 ${RESULTS}개` : ''}`;
    $('book-results').replaceChildren(...list.slice(0, RESULTS).map((term) => check([term.en, term.ko].filter(Boolean).join(' · '), values.chosen.has(term.id), (on) => {
      if (on) values.chosen.add(term.id);
      else values.chosen.delete(term.id);
      changed();
    })));
    $('book-pick-all').disabled = !hasQuery || !list.length;
    $('book-pick-none').disabled = values.chosen.size === 0;
  }

  function drawForm() {
    const kind = $('book-range').value;
    $('book-values').hidden = !['category', 'importance'].includes(kind);
    $('book-letters').hidden = kind !== 'letter';
    $('book-chooser').hidden = kind !== 'chosen';
    if (!$('book-values').hidden) drawValues(kind);
    if (kind === 'chosen') drawResults();
    $('book-exam').hidden = shape() !== 'exam';
    $('book-sort-box').hidden = shape() === 'exam';
    const fields = choosable();
    $('book-fields').replaceChildren(...fields.map((field) => {
      const label = check(field.name, isPicked(field), (on) => {
        picked[shape()] ??= new Map();
        picked[shape()].set(field.id, on);
        changed();
      });
      label.querySelector('input').disabled = isFixed(field);
      return label;
    }), ...(fields.length ? [] : [make('p', { class: 'note', text: '고를 항목이 없습니다.' })]));
    drawCount();
  }

  function drawCount() {
    $('book-count').textContent = `이 범위의 용어 ${number(pickTerms(dictionary.terms, currentRange()).length)}개`;
  }

  function options() {
    const exam = readExamNumber($('book-exam-number').value);
    return {
      shape: shape(),
      paper: $('book-paper-size').value,
      size: $('book-size').value,
      sort: $('book-sort').value,
      range: currentRange(),
      fieldIds: new Set(choosable().filter(isPicked).map((f) => f.id)),
      blank: $('book-blank').value,
      count: Number($('book-questions').value),
      number: exam?.number ?? '',
      check: exam?.check ?? '',
    };
  }

  // ── 만들기 ──

  function drawButtons() {
    const isMaking = Boolean(job) && !job.isPreview;
    const isOld = book !== null && book.dictionary !== dictionary; // 만든 뒤에 용어나 설정이 바뀌었다.
    $('book-make').hidden = isMaking || (book !== null && !isOld);
    $('book-make').textContent = isOld ? '다시 만들기' : '만들기';
    if (isOld) $('book-state').textContent = '이 책을 만든 뒤에 용어나 설정이 바뀌었습니다. [다시 만들기]를 누르면 바뀐 내용이 들어갑니다.';
    $('book-stop').hidden = $('book-progress').hidden = !isMaking;
    $('book-print').hidden = isMaking || book === null;
  }

  function forgetBook() {
    book = null;
    setPaper(null);
  }

  // 고른 것이 바뀌면 만들던 책을 버리고 앞부분만 다시 보여 준다.
  function changed() {
    job?.stopper.abort();
    job = null;
    forgetBook();
    isStale = true;
    say('');
    drawCount();
    drawButtons();
    clearTimeout(timer);
    if (isShown) timer = setTimeout(work, PREVIEW_DELAY, true);
  }

  // 인쇄용 로고를 받는다. 받지 못하면 화면용 로고를 대신 쓰고 까닭을 돌려준다.
  async function fetchLogo() {
    const { logo } = dictionary.school;
    if (!logo || printLogo.of === logo) return logo ? { logo: printLogo.logo } : { logo: '' };
    try {
      const reply = await teacher.call('printLogo');
      if (!reply.logo) return { logo, note: '인쇄용 로고가 없어 화면용 로고를 넣었습니다. [학교 정보]에서 로고를 다시 저장하면 선명해집니다.' };
      printLogo = { of: logo, logo: reply.logo };
      return { logo: reply.logo };
    } catch (error) {
      if (error.code === 'invalid_key') throw error;
      const reason = error.code === 'bad_request' ? '서버가 이전 버전이라 인쇄용 로고를 받지 못했습니다. 구글 시트에서 [사전 관리 > 1. 서버 업데이트]를 눌러 주세요.' : describeProblem(error);
      return { logo, note: `${reason} 이번에는 화면용 로고를 넣었습니다.` };
    }
  }

  async function work(isPreview) {
    clearTimeout(timer);
    job?.stopper.abort();
    const mine = { stopper: new AbortController(), isPreview };
    const chosen = options();
    const source = dictionary;
    const state = (text) => { $('book-state').textContent = text; };
    let problem = '';
    if (chosen.shape === 'exam' && !chosen.number) problem = '시험지 번호는 숫자 6자리로 적어 주세요.';
    else if (!pickTerms(dictionary.terms, chosen.range).length) problem = '이 범위에는 용어가 없습니다. 범위를 다시 골라 주세요.';
    if (problem) {
      job = null;
      $('book-view').replaceChildren();
      state(problem);
      if (!isPreview) say(problem, true);
      drawButtons();
      return;
    }
    job = mine;
    forgetBook();
    isStale = false;
    drawButtons();
    $('book-progress').value = 0;
    if (!isPreview) {
      say('준비하고 있습니다.');
      $('book-stop').focus();
    }
    try {
      const { logo, note } = isPreview || chosen.shape !== 'dictionary' ? { logo: dictionary.school.logo } : await fetchLogo();
      const made = await makeBook(source, chosen, {
        signal: mine.stopper.signal,
        isPreview,
        logo,
        address: new URL('./', window.location.href.split(/[?#]/)[0]).href, // 학생 화면의 주소
        report(done, text) {
          if (isPreview || job !== mine) return;
          $('book-progress').value = done;
          say(`${text} · ${Math.floor(done * 100)}%`);
        },
      });
      if (job !== mine) return;
      if (!made.terms) {
        $('book-view').replaceChildren();
        state('영문과 한글용어가 모두 적힌 용어가 없어 시험지를 만들 수 없습니다.');
        say('');
        return;
      }
      $('book-view').replaceChildren(made.element);
      $('book-view').scrollTop = 0;
      if (isPreview) {
        state(made.isWhole ? '미리보기입니다. [만들기]를 누르면 인쇄할 수 있습니다.'
          : '앞부분만 미리 보여 줍니다. [만들기]를 누르면 전체를 만들고 차례의 쪽 번호도 채웁니다.');
        return;
      }
      const name = [dictionary.school.title || '항공용어사전', SHAPE_NAMES[chosen.shape], rangeName(chosen.range, dictionary.categories), made.exam?.number].filter(Boolean).join(' ');
      book = { paper: chosen.paper, name, shape: chosen.shape, dictionary: source };
      if (isShown) setPaper(book.paper);
      const kind = made.exam ? '문제' : '용어';
      const notes = [note, ...made.notes];
      if (made.exam && chosen.count > made.terms) notes.push(`낼 수 있는 문제가 ${number(made.terms)}개뿐입니다.`);
      const isOther = Boolean(made.exam && chosen.check && chosen.check !== made.exam.check);
      if (isOther) notes.push(`적은 번호의 시험지와 문제가 다릅니다. 고른 범위나 항목이 다르거나, 그 사이에 용어가 바뀌었습니다. (이번 번호 ${made.exam.number}-${made.exam.check})`);
      state(`모두 ${number(made.pages)}쪽`);
      say([`다 만들었습니다. ${number(made.pages)}쪽에 ${kind} ${number(made.terms)}개가 빠짐없이 들어 있습니다.`, ...notes].filter(Boolean).join(' '), isOther);
    } catch (error) {
      if (job !== mine) return;
      isStale = true;
      if (error.code === 'invalid_key') say('');
      else {
        if (!(error instanceof Stopped)) console.error(error);
        say(`책을 만들지 못했습니다. ${error.code ? describeProblem(error) : error.message}`, true);
      }
    } finally {
      if (job === mine) {
        job = null;
        drawButtons();
        if (!isPreview && isShown) $(book ? 'book-print' : 'book-make').focus();
      }
    }
  }

  $('book-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!$('book-make').hidden) work(false);
  });
  $('book-stop').addEventListener('click', () => {
    changed();
    say('만들기를 취소했습니다.');
    $('book-make').focus();
  });
  $('book-print').addEventListener('click', async () => {
    const guide = [...PRINT_GUIDE];
    if (book.shape === 'cards') guide.push('양면 인쇄: 켜고, ‘긴 쪽으로 넘기기’를 고릅니다. 그래야 앞면 뒤에 맞는 뜻이 찍힙니다.');
    else guide.push('용지: 고른 크기와 같은지 봅니다. 양면으로 뽑으면 ‘긴 쪽으로 넘기기’를 고릅니다.');
    const list = make('ol', { class: 'same-list' }, ...guide.map((text) => make('li', { text })));
    const answer = await ask('인쇄 창에서 확인하세요', ['Chrome이나 Edge를 쓰세요. 인쇄 창에서 [설정 더보기]를 열면 아래 항목이 보입니다. 쪽이 많으면 인쇄 창이 열리는 데 시간이 걸립니다.', list],
      [['', '닫기'], ['print', '인쇄 창 열기', 'main']]);
    if (answer && book) printBook(book.name);
  });

  for (const id of ['book-shape', 'book-range']) {
    $(id).addEventListener('change', () => {
      drawForm();
      changed();
    });
  }
  for (const id of ['book-from', 'book-to', 'book-blank', 'book-questions', 'book-paper-size', 'book-size', 'book-sort']) $(id).addEventListener('change', changed);
  $('book-exam-number').addEventListener('input', changed);
  $('book-exam-new').addEventListener('click', () => {
    $('book-exam-number').value = newExamNumber();
    changed();
  });
  $('book-query').addEventListener('input', drawResults);
  $('book-query').addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
  $('book-pick-all').addEventListener('click', () => {
    for (const term of found()) values.chosen.add(term.id);
    drawResults();
    changed();
  });
  $('book-pick-none').addEventListener('click', () => {
    values.chosen.clear();
    drawResults();
    changed();
  });

  return {
    // 용어나 설정이 바뀌었을 때. 다 만든 책은 그대로 두고 알려만 준다.
    refresh(newDictionary) {
      if (dictionary && dictionary.version === newDictionary.version) return;
      dictionary = newDictionary;
      search = null;
      for (const id of values.chosen) if (!dictionary.byId.has(id)) values.chosen.delete(id);
      drawForm();
      if (book) drawButtons();
      else if (!job || job.isPreview) changed();
    },
    show() {
      isShown = true;
      if (book) setPaper(book.paper);
      else if (isStale && !(job && !job.isPreview)) work(true);
    },
    hide() {
      isShown = false;
      setPaper(null);
    },
  };
}
