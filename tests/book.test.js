// 책에 넣을 용어를 고르고, 묶고, 찾아보기와 시험지를 만드는 계산을 검사한다. 용어는 모두 지어낸 것이다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  bookFields, cardPages, createFiller, edgeMark, groupTerms, importanceValues, makeExam, makeIndex, newExamNumber, pickTerms, rangeName, readExamNumber,
  meaningOf, pickSample, shorten, splitMeanings,
} from '../docs/js/book-plan.js';
import { makeDictionary } from '../docs/js/data.js';
import { SAMPLE_DATA } from '../docs/js/sample-data.js';
import { qrcode } from '../docs/vendor/qrcode.js';
import { manyTerms } from './helpers/many-terms.js';

const sample = makeDictionary(SAMPLE_DATA);
const many = makeDictionary(manyTerms(5000));
const ids = (terms) => terms.map((term) => term.id);
const range = (kind, more = {}) => ({ kind, values: new Set(), ...more });

test('책 표시를 켠 항목만, 항목 설정의 순서대로 쓴다', () => {
  assert.deepEqual(bookFields([{ id: 'ko', book: true }, { id: 'en', book: true }, { id: 'x1', book: false }, { id: 'x2', book: true }]).map((f) => f.id), ['ko', 'en', 'x2']);
});

test('범위를 고르면 맞는 용어만 남는다', () => {
  assert.equal(pickTerms(sample.terms, range('all')).length, 10);
  assert.deepEqual(ids(pickTerms(sample.terms, range('category', { values: new Set(['EN']) }))), ['S004', 'S005']);
  assert.deepEqual(ids(pickTerms(sample.terms, range('letter', { from: 'A', to: 'D' }))), ['S002', 'S003', 'S005', 'S006']);
  assert.deepEqual(ids(pickTerms(sample.terms, range('letter', { from: 'D', to: 'A' }))), ['S002', 'S003', 'S005', 'S006'], '거꾸로 골라도 같다');
  assert.deepEqual(ids(pickTerms(sample.terms, range('chosen', { values: new Set(['S010', 'S001']) }))), ['S001', 'S010']);
  const odd = [{ id: 'a', en: '4 Stroke', importance: '3 ' }, { id: 'b', en: '', ko: '이름', importance: '10' }, { id: 'c', en: 'Élan', importance: '' }];
  assert.deepEqual(ids(pickTerms(odd, range('letter', { from: '#', to: '#' }))), ['a', 'b'], '숫자로 시작하거나 영문이 없는 용어');
  assert.deepEqual(ids(pickTerms(odd, range('importance', { values: new Set(['3']) }))), ['a']);
  assert.deepEqual(importanceValues({ fields: [{ id: 'importance' }], terms: odd }), ['3', '10']);
  assert.deepEqual(importanceValues({ fields: [], terms: odd }), []);
  assert.equal(rangeName(range('category', { values: new Set(['EN', 'AF']) }), sample.categories), '엔진 외 1개 분야');
  assert.equal(rangeName(range('letter', { from: 'A', to: 'C' }), []), 'A–C');
});

test('어떻게 정렬해도 용어 5,000개가 빠지거나 겹치지 않는다', () => {
  for (const sort of ['en', 'ko', 'category']) {
    const placed = groupTerms(many, sort).flatMap((group) => ids(group.terms));
    assert.equal(placed.length, 5000);
    assert.equal(new Set(placed).size, 5000);
  }
  const groups = groupTerms({ ...sample, terms: [...sample.terms, { id: 'Z', en: 'Yaw', ko: '', categoryCode: 'ZZ', category: '새 분야' }, { id: 'Y', en: 'Zone', ko: '구역' }] }, 'category');
  assert.deepEqual(groups.map((g) => [g.code, g.title]), [['AE', '항공역학'], ['EN', '엔진'], ['AF', '기체'], ['AV', '항공전자'], ['ZZ', '새 분야'], ['', '분야 없음']]);
  assert.deepEqual(groups[0].terms.map((t) => t.en), ['Angle of Attack', 'Drag', 'Lift']);
  assert.deepEqual(edgeMark('en', { en: 'Zone' }, { en: '3D' }), { text: 'Z–#', place: 25 / 26 });
});

test('찾아보기는 뜻마다 나누고, 같은 말의 쪽 번호를 모은다', () => {
  assert.deepEqual(splitMeanings('밸브, 판막(심장, 기계),  날개'), ['밸브', '판막(심장, 기계)', '날개']);
  assert.deepEqual(splitMeanings('밸브(가, 나'), ['밸브(가, 나']);
  const placed = [
    { term: { en: 'Valve', ko: '밸브, 판', abbr: 'V' }, page: 9 }, { term: { en: 'Panel', ko: '판', abbr: '' }, page: 5 },
    { term: { en: 'Plate', ko: '판', abbr: 'V' }, page: 5 }, { term: { en: 'X', ko: '', abbr: '3D' }, page: 7 },
  ];
  assert.deepEqual(makeIndex('ko', placed), [{ letter: 'ㅂ', items: [{ text: '밸브', note: '', pages: [9] }] }, { letter: 'ㅍ', items: [{ text: '판', note: '', pages: [5, 9] }] }]);
  assert.deepEqual(makeIndex('abbr', placed).map((g) => [g.letter, ...g.items.map((i) => `${i.text} ${i.note} ${i.pages}`)]), [['V', 'V Plate 5', 'V Valve 9'], ['#', '3D X 7']]);
});

test('긴 해설은 문장이나 낱말에서 끊는다', () => {
  assert.equal(shorten('짧은 글.\n다음 줄', 60), '짧은 글. 다음 줄');
  assert.equal(shorten('첫 문장은 여기에서 끝난다. 둘째 문장은 길어서 다 들어가지 않는다.', 20), '첫 문장은 여기에서 끝난다.');
  assert.equal(shorten('비율은 1.5배이며 이 문장은 끝나지 않고 계속 이어진다', 12), '비율은 1.5배이며…');
  assert.ok([...shorten('띄어쓰기가없는아주긴글'.repeat(10), 30)].length <= 31);
});

test('어휘 설명의 예시는 적힌 항목이 가장 많고 길지 않은 앞의 용어이다', () => {
  const fields = [{ id: 'en', name: '영문' }, { id: 'abbr', name: '약어' }, { id: 'description', name: '해설' }];
  const read = (field, term) => term[field.id] ?? '';
  const list = [{ id: 'a', en: 'A', description: '뜻' }, { id: 'b', en: 'B', abbr: 'B', description: '긴 뜻'.repeat(100) },
    { id: 'c', en: 'C', abbr: 'C', description: '뜻' }, { id: 'd', en: 'D', abbr: 'D', description: '뜻' }];
  assert.equal(pickSample(list, fields, read).id, 'c');
  assert.equal(pickSample(list.slice(0, 2), fields, read).id, 'b', '긴 글이라도 항목이 많은 것이 먼저다');
  assert.equal(pickSample([], fields, read), null);
  assert.match(meaningOf(fields[1]), /줄여/);
  assert.match(meaningOf({ id: 'x1', name: '어원' }), /'어원' 뒤에/);
});

test('시험지 번호가 같으면 같은 문제가 나오고, 내용이 바뀌면 확인 번호가 달라진다', () => {
  const make = (more = {}) => makeExam({ terms: many.terms, blank: 'ko', count: 20, number: '123456', ...more });
  const first = make();
  assert.equal(first.questions.length, 20);
  assert.equal(new Set(ids(first.questions)).size, 20);
  assert.deepEqual(make({ terms: [...many.terms].reverse() }), first, '용어가 놓인 순서와 상관없다');
  assert.notDeepEqual(ids(make({ number: '123457' }).questions), ids(first.questions));
  const edited = many.terms.map((term) => (term.id === first.questions[3].id ? { ...term, ko: '바뀐 뜻' } : term));
  assert.notEqual(make({ terms: edited }).check, first.check);
  assert.equal(make({ count: 0 }).questions.length, 5000);

  assert.deepEqual(readExamNumber(` 123456-${first.check} `), { number: '123456', check: first.check });
  assert.deepEqual(readExamNumber('123456'), { number: '123456', check: '' });
  for (const wrong of ['', '12345', 'abcdef', '123456-1']) assert.equal(readExamNumber(wrong), null);
  assert.match(newExamNumber(() => 0), /^\d{6}$/);
  assert.match(newExamNumber(() => 0.999999), /^\d{6}$/);
});

test('시험지는 답을 드러내지 않고, 답이 여럿이면 답지에 모두 적는다', () => {
  const terms = [
    { id: '1', en: 'Lift', ko: '양력(Lift)', abbr: '', description: '양력은 Lift라고 한다.' }, { id: '2', en: 'Panel', ko: '판', description: '' },
    { id: '3', en: 'Plate', ko: '판', description: '' }, { id: '4', en: 'Gear', ko: '-', description: '' },
  ];
  const { questions } = makeExam({ terms, blank: 'en', count: 0, number: '111111', hint: true });
  assert.equal(questions.length, 2, '같은 문제는 한 번만 내고, 뜻이 없는 용어는 내지 않는다');
  const lift = questions.find((q) => q.id === '1');
  assert.ok(!/lift/i.test(lift.prompt + lift.hint));
  assert.equal(lift.answer, 'Lift');
  assert.deepEqual(questions.find((q) => q.id !== '1').answer.split(' / ').sort(), ['Panel', 'Plate']);
});

test('카드 뒷면은 긴 쪽으로 넘겼을 때 앞면 뒤에 온다', () => {
  const terms = many.terms.slice(0, 11);
  const pages = cardPages(terms);
  assert.equal(pages.length, 2);
  for (const { front, back } of pages) {
    for (let row = 0; row < 4; row += 1) {
      assert.equal(front[row * 2], back[row * 2 + 1]);
      assert.equal(front[row * 2 + 1], back[row * 2]);
    }
  }
  assert.deepEqual(ids(pages.flatMap((p) => p.front.filter(Boolean).map((slot) => slot.term))), ids(terms));
});

test('단과 쪽을 차례로 채운다', () => {
  const filler = createFiller({ height: 100, columns: 2 });
  const places = [60, 30, 20, 100, 10].map((size) => {
    if (filler.room < size) filler.next();
    filler.add(size);
    return [filler.page, filler.column];
  });
  assert.deepEqual(places, [[0, 0], [0, 0], [0, 1], [1, 0], [1, 1]]);
  filler.next(true);
  assert.deepEqual([filler.page, filler.column, filler.room, filler.isFresh], [2, 0, 100, true]);
});

test('QR 코드는 저장소의 라이브러리로 만들고, 라이선스가 함께 있다', () => {
  const code = qrcode(0, 'M');
  code.addData('https://example.com/dictionary/');
  code.make();
  assert.ok(code.getModuleCount() >= 21);
  const read = (path) => readFileSync(new URL(`../docs/${path}`, import.meta.url), 'utf8');
  assert.match(read('vendor/LICENSE-qrcode.txt'), /MIT License/);
  for (const file of ['js/book-pages.js', 'js/admin-book.js', 'js/mine-print.js']) assert.doesNotMatch(read(file), /innerHTML|https?:\/\/(?!www\.w3\.org)[a-z]/);
});
