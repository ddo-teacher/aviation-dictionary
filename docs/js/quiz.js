// 퀴즈 화면: 고르기 → 문제 → 결과
import { make } from './dom.js';
import { createQuestionMaker, isRight, typeOf } from './questions.js';

const $ = (id) => document.getElementById(id);

const CHOICE_KEY = 'aviation-dictionary.quiz';
const FIRST_CHOICE = { type: 'meaning', category: '', count: '10' };

function readChoice() {
  try {
    return { ...FIRST_CHOICE, ...JSON.parse(localStorage.getItem(CHOICE_KEY)) };
  } catch {
    return { ...FIRST_CHOICE };
  }
}

// onFinished: 점수가 새로 남았을 때 부른다.
export function createQuizScreen({ records, onFinished }) {
  const form = $('quiz-setup');
  const input = $('quiz-input');

  let dictionary = null;
  let made = null; // 문제를 만드는 도구. 앱이 늦게 열리지 않도록 처음 필요할 때 만든다.
  let choice = readChoice();
  let round = null; // { questions, position, answered, wrong: [{ question, answer }], again }

  const maker = () => { made ??= createQuestionMaker(dictionary); return made; };
  const nameOf = (id) => dictionary.fields.find((field) => field.id === id).name;
  const chosenType = () => maker().types().find((type) => type.id === choice.type) ?? maker().types()[0];

  // ── 고르기 ──

  function drawSetup() {
    const now = chosenType();
    $('quiz-type').replaceChildren(...maker().types().map((type) => {
      const radio = make('input', { type: 'radio', name: 'type', value: type.id });
      radio.checked = type === now;
      const names = (ids, or) => ids.map(nameOf).join(or);
      const hint = `${names(type.ask, '·')} → ${names(type.answer, type.write ? ' 또는 ' : '·')}`;
      return make('label', {}, radio, make('span', {}, make('b', { text: type.name }), make('small', { text: hint })));
    }));
    for (const radio of form.querySelectorAll('input[name="count"]')) radio.checked = radio.value === choice.count;

    const terms = now ? maker().terms(now.id) : [];
    const counts = new Map();
    for (const { categoryCode } of terms) counts.set(categoryCode, (counts.get(categoryCode) ?? 0) + 1);
    const option = (value, name, count) => make('option', { value, text: `${name} (${count.toLocaleString('ko-KR')})` });
    const select = $('quiz-category');
    select.replaceChildren(
      option('', '모든 분야', terms.length),
      ...dictionary.categories.map((c) => option(c.code, `${c.code} ${c.name}`, counts.get(c.code) ?? 0)),
    );
    select.value = choice.category;
    if (select.selectedIndex < 0) select.value = ''; // 고른 분야가 없어졌다.

    const able = select.value ? counts.get(select.value) ?? 0 : terms.length;
    const wanted = Number(choice.count);
    let text = `${wanted}문제를 냅니다.`;
    if (!able) text = '이 조건으로는 낼 수 있는 문제가 없습니다. 다른 유형이나 분야를 골라 주세요.';
    else if (able < wanted) text = `조건에 맞는 용어가 부족해 ${able}문제까지 낼 수 있습니다.`;
    $('quiz-count').textContent = text;
    $('quiz-start').disabled = able === 0;
  }

  form.addEventListener('change', (event) => {
    const data = new FormData(form);
    choice = { type: data.get('type') ?? choice.type, category: data.get('category'), count: data.get('count') };
    try {
      localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
    } catch { /* 저장하지 못해도 지금은 고른 대로 동작한다. */ }
    const { name } = event.target;
    drawSetup(); // 유형에 따라 분야별로 낼 수 있는 문제 수가 달라진다.
    if (name === 'type') form.querySelector('input[name="type"]:checked').focus({ preventScroll: true });
  });

  function begin(questions, again) {
    if (!questions.length) {
      showSetup();
      return;
    }
    round = { questions, position: 0, answered: false, wrong: [], again };
    openQuestion();
  }

  const start = () => begin(maker().make(chosenType().id, { category: $('quiz-category').value, count: Number(choice.count) }), false);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!$('quiz-start').disabled) start();
  });

  // ── 화면 바꾸기 ──

  function showPart(name) {
    for (const id of ['quiz-setup', 'quiz-play', 'quiz-done']) $(id).hidden = id !== name;
    $('quiz-stop').hidden = name !== 'quiz-play';
  }

  function showSetup() {
    round = null;
    for (const id of ['quiz-prompts', 'quiz-options', 'quiz-explain', 'quiz-wrong']) $(id).replaceChildren();
    input.value = '';
    showPart('quiz-setup');
    if (dictionary) drawSetup();
  }

  // ── 문제 ──

  const words = (term, ids) => ids.filter((id) => term[id])
    .map((id) => make('span', { class: `quiz-${id}`, ...(id === 'en' && { lang: 'en' }), text: term[id] }));

  // 용어의 이름과 해설. 보여 줄 항목은 항목 설정을 따른다.
  function explain(term) {
    const shown = (id) => dictionary.fields.some((field) => field.id === id);
    const long = dictionary.fields.filter((f) => f.type === '긴 글' && f.detail && term[f.id]);
    return [
      make('p', { class: 'quiz-name' }, ...words(term, ['en', 'ko', 'abbr'].filter(shown))),
      ...long.map((f) => make('p', { class: 'quiz-long', text: term[f.id] })),
    ];
  }

  function openQuestion() {
    const { questions, position } = round;
    const question = questions[position];
    const type = typeOf(question.type);
    round.answered = false;

    $('quiz-place').textContent = `${position + 1} / ${questions.length} · ${type.name}${round.again ? ' · 다시 풀기' : ''}`;
    $('quiz-prompts').replaceChildren(...question.prompts.map(({ id, text }) => (
      make('p', { class: `quiz-ask-${id}`, ...(id === 'en' && { lang: 'en' }), text }))));
    $('quiz-options').replaceChildren(...(question.options ?? []).map((term) => {
      const button = make('button', { class: 'quiz-option', type: 'button', value: term.id },
        make('span', { class: 'quiz-words' }, ...words(term, type.answer)));
      button.addEventListener('click', () => answer(term.id));
      return button;
    }));
    $('quiz-write').hidden = !type.write;
    $('quiz-input-name').textContent = type.answer.map(nameOf).join(' 또는 ');
    input.value = '';
    input.readOnly = false;
    $('quiz-write-buttons').hidden = false;
    $('quiz-explain').replaceChildren();
    $('quiz-verdict').textContent = '';
    $('quiz-verdict').className = '';
    $('quiz-next').hidden = true;
    showPart('quiz-play');
    $('quiz-scroller').scrollTop = 0;
    (type.write ? input : $('quiz-place')).focus({ preventScroll: true });
  }

  function answer(value) {
    if (!round || round.answered) return;
    round.answered = true;
    const question = round.questions[round.position];
    const right = isRight(question, value);
    records.addAnswer(question.term.id, right);
    if (!right) round.wrong.push({ question, answer: value });

    // 색과 함께 O, X와 글로도 알린다.
    for (const button of $('quiz-options').children) {
      button.disabled = true;
      const correct = button.value === question.term.id;
      if (!correct && button.value !== value) continue;
      button.classList.add(correct ? 'is-right' : 'is-wrong');
      button.append(make('span', { class: 'quiz-mark', text: correct ? 'O 정답' : 'X 고른 답' }));
    }
    input.readOnly = true;
    $('quiz-write-buttons').hidden = true;
    $('quiz-explain').replaceChildren(...explain(question.term));
    $('quiz-verdict').className = right ? 'is-right' : 'is-wrong';
    $('quiz-verdict').textContent = right ? 'O 정답입니다' : 'X 오답입니다';
    $('quiz-next').textContent = round.position + 1 < round.questions.length ? '다음 문제' : '결과 보기';
    $('quiz-next').hidden = false;
    $('quiz-next').focus({ preventScroll: true });
    $('quiz-explain').scrollIntoView({ block: 'nearest' });
  }

  $('quiz-write').addEventListener('submit', (event) => {
    event.preventDefault();
    if (input.value.trim()) answer(input.value);
    else input.focus();
  });
  $('quiz-skip').addEventListener('click', () => {
    input.value = '';
    answer('');
  });

  $('quiz-next').addEventListener('click', () => {
    if (!round?.answered) return;
    round.position += 1;
    if (round.position < round.questions.length) openQuestion();
    else finish();
  });
  // 답을 쓰고 엔터를 길게 눌러도 해설을 건너뛰지 않게 한다.
  $('quiz-next').addEventListener('keydown', (event) => { if (event.repeat) event.preventDefault(); });

  // ── 결과 ──

  function finish() {
    const { questions, wrong, again } = round;
    const right = questions.length - wrong.length;
    if (!again) { // 틀린 문제만 다시 푼 점수는 남기지 않는다.
      records.saveQuiz(right, questions.length);
      onFinished();
    }
    $('quiz-score').textContent = `${questions.length}문제 중 ${right}문제를 맞혔습니다`;
    $('quiz-note').textContent = wrong.length
      ? '틀린 용어는 내 단어장의 오답 노트에 넣었습니다.' : '모두 맞혔습니다.';
    $('quiz-wrong').replaceChildren(...wrong.map(({ question, answer: value }) => {
      const picked = question.options?.find((term) => term.id === value);
      const mine = picked ? typeOf(question.type).answer.map((id) => picked[id]).join(' · ') : value.trim();
      return make('li', {}, ...explain(question.term),
        make('p', { class: 'quiz-mine', text: mine ? `X 내 답: ${mine}` : 'X 답을 쓰지 않음' }));
    }));
    $('quiz-again').hidden = wrong.length === 0;
    $('quiz-again').textContent = `틀린 ${wrong.length}문제 다시 풀기`;
    showPart('quiz-done');
    $('quiz-done').scrollTop = 0;
    $('quiz-score').focus({ preventScroll: true });
  }

  $('quiz-again').addEventListener('click', () => {
    const { questions, wrong } = round;
    begin(maker().again(questions[0].type, wrong.map(({ question }) => question.term.id)), true);
  });
  $('quiz-stop').addEventListener('click', showSetup);
  $('quiz-back').addEventListener('click', showSetup);

  return {
    // 푸는 중에 새 자료가 와도 지금 문제는 그대로 두고, 다음에 만드는 문제부터 새 자료를 쓴다.
    show(newDictionary) {
      dictionary = newDictionary;
      made = null;
      if (!round && !$('quiz').hidden) drawSetup();
    },
    clear() {
      dictionary = null;
      made = null;
      showSetup();
      $('quiz-type').replaceChildren();
      $('quiz-category').replaceChildren();
    },
    enter() { if (!round) drawSetup(); },
    reset() {
      choice = { ...FIRST_CHOICE };
      try {
        localStorage.removeItem(CHOICE_KEY);
      } catch { /* 저장을 막아 둔 브라우저 */ }
      showSetup();
    },
  };
}
