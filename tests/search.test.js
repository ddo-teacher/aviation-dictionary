// 검색, 정렬, 바로가기, 오늘의 용어를 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryOf, koreanDate, makeDictionary, sampleDictionary, termOfDay } from '../docs/js/data.js';
import { createSearch, letterOf, shortcuts } from '../docs/js/search.js';
import { manyTerms } from './helpers/many-terms.js';

const sample = sampleDictionary('');
const fields = sample.fields;
const ens = (terms) => terms.map((t) => t.en);

// [영문, 한글, 약어, 해설, 분야코드]
function dictionary(rows, extra = {}) {
  return {
    fields, categories: [],
    terms: rows.map(([en, ko, abbr = '', description = '', categoryCode = ''], i) =>
      ({ id: `T${i}`, en, ko, abbr, description, categoryCode })),
    ...extra,
  };
}

test('영문, 한글, 약어, 해설, 초성으로 찾는다', () => {
  const search = createSearch(sample);
  const first = (query) => search({ query })[0]?.en;
  assert.equal(first('landing'), 'Landing Gear');
  assert.equal(first('착륙'), 'Landing Gear');
  assert.equal(first('apu'), 'Auxiliary Power Unit');
  assert.equal(first('몸통'), 'Fuselage');
  assert.equal(first('ㅂㅇㄱ'), 'Angle of Attack');
  assert.deepEqual(search({ query: '없는말' }), []);
  assert.equal(search().length, 10);
});

test('PRD의 예처럼 ㅁㄱㅈㅅ으로 무게중심을 찾는다', () => {
  const search = createSearch(dictionary([['Center of Gravity', '무게중심', 'CG'], ['Lift', '양력']]));
  for (const query of ['ㅁㄱㅈㅅ', 'ㅁㄱ ㅈㅅ', 'ㄱㅈㅅ', '무ㄱㅈㅅ']) assert.deepEqual(ens(search({ query })), ['Center of Gravity'], query);
});

test('결과는 약어 일치, 영문 앞, 한글 앞, 중간, 해설 순서이다', () => {
  const rows = [
    ['E', '라', '', '해설에 fc가 있다'],
    ['Afc', '다'],
    ['D', 'FC장치'],
    ['Fc Valve', '나'],
    ['Zero', '가', 'FC'],
  ];
  assert.deepEqual(ens(createSearch(dictionary(rows))({ query: 'fc' })), ['Zero', 'Fc Valve', 'D', 'Afc', 'E']);
});

test('쉼표로 나눈 둘째 뜻도 앞부분 일치로 본다', () => {
  const search = createSearch(dictionary([['A', '큰날개'], ['B', '깃, 날개']]));
  assert.deepEqual(ens(search({ query: '날개' })), ['B', 'A']);
});

test('대소문자, 띄어쓰기, 하이픈, 풀린 자모의 차이를 무시한다', () => {
  const search = createSearch(dictionary([['Fly-by-Wire', '전기 신호 조종']]));
  for (const query of ['FLY BY WIRE', 'flybywire', 'by-w', '전기신호', '전기신호'.normalize('NFD'), ' 신호 조종 ']) {
    assert.equal(search({ query }).length, 1, query);
  }
});

test('글자를 치는 도중에도 결과가 사라지지 않는다', () => {
  const search = createSearch(dictionary([['Center of Gravity', '무게중심'], ['Value', '값싼것'], ['Lift', '양력']]));
  // 자판으로 '무게중심'을 칠 때 차례로 나타나는 글자
  for (const query of ['ㅁ', '무', '묵', '무게', '무겢', '무게주', '무게중', '무게중ㅅ', '무게중시', '무게중심']) {
    assert.equal(search({ query })[0]?.en, 'Center of Gravity', query);
  }
  for (const query of ['가', '갑', '값', '값ㅆ', '값싸', '값싼']) assert.equal(search({ query })[0]?.en, 'Value', query);
  const engine = createSearch(dictionary([['A', '기관']]));
  for (const query of ['기고', '기과', '기관']) assert.equal(engine({ query }).length, 1, query);
  assert.equal(createSearch(dictionary([['A', '감속기']]))({ query: 'ㄳㄱ' }).length, 1); // ㄱ, ㅅ이 ㄳ으로 붙은 경우
  // 있는 말이면 넘겨짚은 결과를 섞지 않는다.
  assert.deepEqual(ens(createSearch(dictionary([['A', '상부'], ['B', '사용']]))({ query: '상' })), ['A']);
});

test('초성만으로는 해설을 찾지 않고, 특수 문자도 글자로 다룬다', () => {
  const search = createSearch(dictionary([['A', '가', '', '나비'], ['Air (Bleed)', '다', 'A/C']]));
  assert.deepEqual(search({ query: 'ㄴㅂ' }), []);
  assert.deepEqual(ens(search({ query: '(b' })), ['Air (Bleed)']);
  assert.deepEqual(ens(search({ query: 'a/c' })), ['Air (Bleed)']);
  assert.deepEqual(search({ query: '.*ㄱ[' }), []);
});

test('검색을 켠 항목에서만 찾고, 추가 항목도 찾는다', () => {
  const extra = { id: 'pronunciation', name: '읽는 법', type: '짧은 글', search: true };
  const terms = [{ id: 'T1', en: 'Lift', ko: '양력', abbr: '', description: '', pronunciation: '리프트' }];
  assert.equal(createSearch({ fields: [...fields, extra], terms })({ query: '리프' }).length, 1);
  assert.equal(createSearch({ fields: [...fields, { ...extra, search: false }], terms })({ query: '리프' }).length, 0);
  assert.equal(createSearch({ fields: [], terms })({ query: 'lift' }).length, 0);
});

test('분야로 거르고 영문순, 한글순, 약어순으로 정렬한다', () => {
  const search = createSearch(sample);
  assert.deepEqual(ens(search({ category: 'AF' })), ['Aileron', 'Fuselage', 'Landing Gear']);
  assert.deepEqual(ens(search({ category: 'AF', query: '날개' })), ['Aileron', 'Fuselage']);
  assert.deepEqual(search({ sort: 'ko' }).slice(0, 2).map((t) => t.ko), ['관성항법장치', '도움날개']);
  const abbrs = search({ sort: 'abbr' }).map((t) => t.abbr);
  assert.deepEqual(abbrs, ['AOA', 'APU', 'EGT', 'FDR', 'INS', 'LG', '', '', '', '']);
});

test('바로가기는 글자가 처음 나오는 줄을 가리킨다', () => {
  assert.deepEqual(['깃', '뜻', 'Flap', '3축', ''].map((t) => letterOf('ko', t)), ['ㄱ', 'ㄷ', '#', '#', '']);
  assert.deepEqual(['élan', 'zulu', '3D', '한글'].map((t) => letterOf('en', t)), ['E', 'Z', '#', '#']);
  const dict = dictionary([['3D Part', '하'], ['beta', '까'], ['Alpha', '가'], ['Zulu', '나'], ['Bravo', '3']]);
  for (const sort of ['en', 'ko', 'abbr']) {
    const terms = createSearch(dict)({ sort });
    const found = shortcuts(terms, sort).filter((l) => l.index >= 0);
    // 같은 글자끼리 모여 있어야 바로가기가 맞는다.
    assert.deepEqual(found.map((l) => l.index), found.map((l) => l.index).toSorted((a, b) => a - b), sort);
    for (const { letter, index } of found) assert.equal(letterOf(sort, terms[index][sort]), letter);
  }
  assert.deepEqual(ens(createSearch(dict)({ sort: 'en' })), ['Alpha', 'beta', 'Bravo', 'Zulu', '3D Part']);
});

test('오늘의 용어는 한국 날짜로 정하고 순서와 상관없이 같다', () => {
  assert.equal(koreanDate(Date.parse('2026-03-01T14:59:59Z')), '2026-03-01');
  assert.equal(koreanDate(Date.parse('2026-03-01T15:00:00Z')), '2026-03-02');
  const { terms } = sample;
  const days = Array.from({ length: 60 }, (_, i) => `day-${i}`);
  for (const day of days) assert.equal(termOfDay(terms, day), termOfDay(terms.toReversed(), day));
  assert.ok(new Set(days.map((day) => termOfDay(terms, day).id)).size >= 8);
  assert.equal(termOfDay([], '2026-03-01'), null);
});

test('분야 시트에 없는 코드도 용어에 적힌 이름으로 보여 준다', () => {
  assert.equal(categoryOf(sample, { categoryCode: 'AE' }).name, '항공역학');
  assert.deepEqual(categoryOf(sample, { categoryCode: 'ZZ', category: '기타' }), { code: 'ZZ', name: '기타', color: '#52616F' });
});

test('용어 5,000개에서 0.1초 안에 찾는다', (t) => {
  const dict = makeDictionary(manyTerms(5000));
  assert.equal(new Set(ens(dict.terms)).size, 5000);
  const start = performance.now();
  const search = createSearch(dict);
  for (const sort of ['en', 'ko', 'abbr']) search({ sort });
  t.diagnostic(`검색 준비와 정렬 3가지: ${(performance.now() - start).toFixed(1)}ms`);

  for (const query of ['f', 'fuel', 'mfv1', '연', '연료', '연룟', 'ㅇ', 'ㅇㄹㅂㅂ', '계통에서', '없는말임']) {
    const times = Array.from({ length: 5 }, () => {
      const begin = performance.now();
      search({ query, sort: 'ko' });
      return performance.now() - begin;
    }).sort((a, b) => a - b);
    t.diagnostic(`${query}: ${times[2].toFixed(1)}ms, ${search({ query }).length}개`);
    assert.ok(times[2] < 100, `${query}: ${times[2]}ms`);
  }
});
