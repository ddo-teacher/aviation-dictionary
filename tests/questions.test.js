// 퀴즈 문제 만들기와 채점을 검사한다. 용어는 모두 지어낸 예시이다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeDictionary } from '../docs/js/data.js';
import { QUIZ_TYPES, createQuestionMaker, hideNames, isRight } from '../docs/js/questions.js';
import { SAMPLE_DATA } from '../docs/js/sample-data.js';
import { manyTerms } from './helpers/many-terms.js';

// [영문, 한글용어, 약어, 해설, 분야코드]
function dictionaryOf(rows, more = {}) {
  return makeDictionary({
    ...SAMPLE_DATA,
    ...more,
    terms: {
      fields: ['id', 'en', 'ko', 'abbr', 'description', 'categoryCode'],
      rows: rows.map(([en, ko, abbr = '', description = '', code = 'AE'], i) => [`Q${i}`, en, ko, abbr, description, code]),
    },
  });
}

// 정답이 둘이 되거나 문제에 답이 드러나기 쉬운 용어들
const TRICKY = [
  ['Center of Gravity', '무게중심(CG)', 'CG', '무게 중심은 항공기 무게가 모이는 점이다. CG라고 적는다.'],
  ['Clearance', '유격', '', '부품 사이의 틈. clearance를 잰다.'],
  ['Backlash', '유격', '', '톱니 사이의 틈.', 'EN'],
  ['Alternating Current', '교류', 'AC', '방향이 바뀌는 전류. AC는 aircraft와 다르다.', 'AV'],
  ['Air Conditioning', '공기조화', 'AC', '객실 온도를 맞추는 일. A-C라고도 적는다.'],
  ['AC Generator', '교류 발전기', 'ACG', '교류를 만드는 장치.', 'AV'],
  ['VOR', 'VOR', 'VOR', 'VOR 전파로 방위를 안다.', 'AV'],
  ['Lift Force', '양력, 뜨는 힘', '', '양력은 떠받치는 힘이다.'],
  ['Lifting Power', '뜨는 힘', '', '떠받치는 힘.'],
  ['Shaft', '축', '-', '축이 압축기를 돌린다. 축소 모형에도 축은 있다.', 'EN'],
  ['Anti-ice', '방빙', '', 'Anti ice 장치는 얼음을 막는다.'],
  ['Deicing', '제빙', '', '얼음을 없앤다.'],
  ['Defrosting', '서리 제거', '', '얼음을 없앤다.'],
  ['', '영문 없음', 'NON', '영문이 빈 용어.'],
];

// 만드는 코드와 따로, 여기서 다시 비교한다.
const flat = (text) => text.normalize('NFC').toLowerCase().replace(/[\s-]/g, '');
const meanings = (ko) => ko.replace(/\(.*?\)/g, '').split(',').map(flat);
const seeded = (seed) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

test('문제 1,000개의 정답이 하나뿐이고, 정답이 문제에 드러나지 않는다', () => {
  const { terms: { fields, rows } } = manyTerms(1500);
  const many = rows.map((row) => ['en', 'ko', 'abbr', 'description', 'categoryCode'].map((id) => row[fields.indexOf(id)]));
  const sets = [dictionaryOf([...TRICKY, ...many]), dictionaryOf([...TRICKY, ...many.slice(0, 6)])];
  const random = seeded(7);
  let made = 0;
  for (const type of QUIZ_TYPES) {
    let left = 200;
    for (let i = 0; left > 0; i += 1) {
      const maker = createQuestionMaker(sets[i % 2]);
      const questions = maker.make(type.id, { count: Math.min(left, 100), random });
      assert.ok(questions.length > 0);
      left -= questions.length;
      made += questions.length;
      for (const question of questions) check(question, type, sets[i % 2]);
    }
  }
  assert.equal(made, 1000);
});

function check({ term, prompts, options, accepted }, type, { terms }) {
  const shown = prompts.map((p) => p.text).join('\n');
  const why = `${type.name}: ${term.en} / ${shown}`;
  assert.ok(shown.trim(), why);
  if (type.id === 'abbr') assert.match(term.abbr, /[A-Z]/, why);

  // 정답이 문제에 드러나지 않는다.
  const answers = type.id === 'write' ? [term.en, term.abbr] : type.answer.map((id) => term[id]);
  if (type.id === 'description') answers.push(term.abbr);
  for (const text of answers.filter((a) => /[\p{L}]/u.test(a))) {
    if (/^[A-Za-z0-9]{1,3}$/.test(text)) assert.doesNotMatch(shown, new RegExp(`(^|[^A-Za-z0-9])${text}s?([^A-Za-z0-9]|$)`, 'i'), why);
    else if (text === '축') assert.doesNotMatch(shown, /(^|\s)축(이|은|\s|$)/, why);
    else assert.ok(!flat(shown).includes(flat(text)), why);
  }

  if (!options) {
    assert.ok(accepted.length > 0, why);
    return;
  }
  assert.equal(options.length, 4, why);
  assert.equal(options.filter((o) => o.id === term.id).length, 1, why);
  assert.equal(new Set(options.map((o) => type.answer.map((id) => flat(o[id])).join('/'))).size, 4, why);
  assert.ok(options.every((o) => terms.includes(o) && type.answer.every((id) => o[id])), why);
  // 정답과 영문, 뜻, 약어 중 하나라도 같은 보기는 없다.
  for (const other of options.filter((o) => o !== term)) {
    assert.notEqual(flat(other.en), flat(term.en), why);
    assert.ok(!meanings(other.ko).some((m) => meanings(term.ko).includes(m)), why);
    if (/[A-Z]/.test(term.abbr)) assert.notEqual(flat(other.abbr), flat(term.abbr), why);
    if (type.id === 'description') assert.notEqual(other.description, term.description, why);
  }
}

test('오답 보기는 같은 분야에서 먼저 뽑고, 모자라면 다른 분야에서 뽑는다', () => {
  const rows = [['A1', '가', '', '', 'AE'], ['A2', '나', '', '', 'AE'], ['A3', '다', '', '', 'AE'], ['A4', '라', '', '', 'AE'],
    ['A5', '마', '', '', 'AE'], ['B1', '바', '', '', 'EN'], ['B2', '사', '', '', 'EN']];
  const maker = createQuestionMaker(dictionaryOf(rows));
  for (let i = 0; i < 20; i += 1) {
    for (const { term, options } of maker.make('meaning', { count: 10 })) {
      const same = options.filter((o) => o.categoryCode === term.categoryCode).length;
      assert.equal(same, term.categoryCode === 'AE' ? 4 : 2);
    }
  }
});

test('분야와 문항 수를 지키고, 모자라면 낼 수 있는 만큼만 겹치지 않게 낸다', () => {
  const maker = createQuestionMaker(makeDictionary(SAMPLE_DATA));
  const abbr = maker.make('abbr', { count: 10 });
  assert.equal(abbr.length, SAMPLE_DATA.terms.rows.filter((row) => row[3]).length);
  assert.equal(maker.terms('abbr').length, abbr.length);
  assert.equal(new Set(abbr.map((q) => q.term.id)).size, abbr.length);
  const engine = maker.make('meaning', { category: 'EN', count: 10 });
  assert.deepEqual(engine.map((q) => q.term.categoryCode), ['EN', 'EN']);
  assert.equal(maker.make('meaning', { count: 3 }).length, 3);
  assert.equal(createQuestionMaker(dictionaryOf([['A', '가'], ['B', '나'], ['C', '다']])).terms('meaning').length, 0);
  assert.equal(createQuestionMaker(dictionaryOf([])).terms('write').length, 0);
});

test('보기가 네 개 나올 수 있으면 겹치는 용어를 건너뛰어 찾아낸다', () => {
  // 넷째는 둘째, 셋째와 겹친다. 넷째를 먼저 고르면 보기가 모자란다.
  const maker = createQuestionMaker(dictionaryOf([['A', '가'], ['D', '나, 다'], ['B', '나'], ['C', '다'], ['E', '라']]));
  assert.ok(maker.terms('meaning').some((term) => term.en === 'A'));
  for (let i = 0; i < 30; i += 1) assert.ok(maker.make('meaning', { count: 10 }).every((q) => q.options.length === 4));
});

test('해설 속의 정답은 띄어쓰기와 대소문자가 달라도 가리고, 다른 낱말은 남긴다', () => {
  assert.equal(hideNames('착륙 장치(Landing-gear, LG)는 LGA와 다르다.', ['착륙장치', 'landinggear', 'lg']),
    '○○○(○○○, ○○○)는 LGA와 다르다.');
  assert.equal(hideNames('축이 압축기를 돌린다. 축소한 축.', ['축']), '○○○이 압축기를 돌린다. 축소한 ○○○.');
  assert.equal(hideNames('AC/AC, ACs, aircraft', ['ac']), '○○○/○○○, ○○○, aircraft');
  assert.equal(hideNames('C++ (A/C) $&', ['c++', 'a/c']), '○○○ (○○○) $&');
});

test('직접 쓰기는 대소문자, 하이픈, 띄어쓰기 차이를 맞게 보고, 뜻이 같은 용어도 정답으로 본다', () => {
  const maker = createQuestionMaker(dictionaryOf(TRICKY));
  const find = (en) => maker.again('write', maker.terms('write').filter((t) => t.en === en).map((t) => t.id))[0];
  const ice = find('Anti-ice');
  for (const text of ['anti-ice', 'ANTI ICE', ' antiice ', 'Anti–Ice']) assert.equal(isRight(ice, text), true, text);
  for (const text of ['', ' ', '-', 'anti', 'deicing']) assert.equal(isRight(ice, text), false, text);

  const gravity = find('Center of Gravity');
  assert.equal(isRight(gravity, 'cg'), true);
  assert.equal(gravity.prompts[0].text, '무게중심(○○○)');

  assert.equal(isRight(find('Clearance'), 'backlash'), true); // 둘 다 '유격'
  assert.equal(isRight(find('Lifting Power'), 'Lift Force'), true); // '뜨는 힘'이라는 뜻이 있다.
  assert.equal(isRight(find('Lift Force'), 'Lifting Power'), false); // '양력'이라는 뜻은 없다.
  assert.equal(isRight(find('Shaft'), '-'), false); // 빈 약어 표시
});

test('고르는 문제는 용어ID로 채점하고, 틀린 용어만으로 다시 낼 수 있다', () => {
  const maker = createQuestionMaker(makeDictionary(SAMPLE_DATA));
  const [question] = maker.make('english', { count: 1 });
  assert.equal(question.options.filter((o) => isRight(question, o.id)).length, 1);
  assert.deepEqual(maker.again('english', ['S003', '없는ID', 'S001']).map((q) => q.term.id).sort(), ['S001', 'S003']);
});

test('교사가 끈 항목이 필요한 유형은 고를 수 없다', () => {
  const ids = (off) => createQuestionMaker(dictionaryOf(TRICKY, { fields: SAMPLE_DATA.fields.filter((f) => f.id !== off) })).types().map((t) => t.id);
  assert.deepEqual(ids(''), ['meaning', 'english', 'abbr', 'description', 'write']);
  assert.deepEqual(ids('abbr'), ['meaning', 'english', 'description']);
  assert.deepEqual(ids('description'), ['meaning', 'english', 'abbr']);
});

test('용어 5,000개에서도 문제를 빨리 만든다', () => {
  const dictionary = makeDictionary(manyTerms(5000));
  const maker = createQuestionMaker(dictionary);
  for (const type of QUIZ_TYPES) {
    const start = performance.now();
    assert.equal(maker.make(type.id, { count: 30 }).length, 30);
    const time = performance.now() - start;
    assert.ok(time < 1000, `${type.name}: ${time.toFixed(0)}ms`);
  }
});
