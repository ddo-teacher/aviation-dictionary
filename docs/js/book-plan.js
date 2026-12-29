// 책에 무엇을 어떤 순서로 넣을지 계산한다. 화면과 상관없이 동작한다.
import { mix } from './data.js';
import { hideNames, namesOf } from './questions.js';
import { LETTERS, createSearch, letterOf, simplify } from './search.js';

export const SHAPES = [['dictionary', '사전형'], ['words', '단어장형'], ['exam', '시험지형'], ['cards', '카드형']];
export const PAPERS = { B5: [182, 257], A5: [148, 210], A4: [210, 297] }; // mm
const OTHER = '#';
export const OTHER_NAME = '숫자·기호';
export const letterName = (letter) => (letter === OTHER ? OTHER_NAME : letter);

// ── 항목 ──────────────────────────────────────────────────

// 항목 설정에서 '책'을 켠 항목을, 정해 둔 순서대로 돌려준다.
export const bookFields = (fields) => fields.filter((field) => field.book);

// ── 범위 ──────────────────────────────────────────────────

const letterIn = (sort, text) => letterOf(sort, text ?? '') || OTHER;

// 중요도 항목에 적힌 값. 항목이 꺼져 있거나 적힌 것이 없으면 빈 목록이다.
export function importanceValues({ fields, terms }) {
  if (!fields.some((f) => f.id === 'importance')) return [];
  return [...new Set(terms.map((term) => (term.importance ?? '').trim()).filter(Boolean))]
    .sort(new Intl.Collator('ko', { numeric: true }).compare);
}

// range: { kind: 'all' | 'category' | 'letter' | 'importance' | 'chosen', values: Set, from, to }
export function pickTerms(terms, range) {
  if (range.kind === 'category') return terms.filter((term) => range.values.has(term.categoryCode));
  if (range.kind === 'importance') return terms.filter((term) => range.values.has((term.importance ?? '').trim()));
  if (range.kind === 'chosen') return terms.filter((term) => range.values.has(term.id));
  if (range.kind === 'letter') {
    const [from, to] = [range.from, range.to].map((letter) => LETTERS.en.indexOf(letter)).sort((a, b) => a - b);
    return terms.filter((term) => {
      const place = LETTERS.en.indexOf(letterIn('en', term.en));
      return place >= from && place <= to;
    });
  }
  return terms;
}

// 책에 적을 범위의 이름
export function rangeName(range, categories) {
  if (range.kind === 'category') {
    const codes = [...range.values];
    const first = categories.find((c) => c.code === codes[0])?.name || codes[0] || '';
    return codes.length > 1 ? `${first} 외 ${codes.length - 1}개 분야` : first;
  }
  if (range.kind === 'letter') return range.from === range.to ? letterName(range.from) : `${letterName(range.from)}–${letterName(range.to)}`;
  if (range.kind === 'importance') return `중요도 ${[...range.values].join(', ')}`;
  return range.kind === 'chosen' ? '고른 용어' : '전체';
}

// ── 순서와 묶음 ───────────────────────────────────────────

// 본문의 묶음: [{ title, code, newPage, terms }]. 분야별이면 분야, 아니면 첫 글자로 묶는다.
export function groupTerms({ fields, categories, terms }, sort) {
  const order = sort === 'ko' ? 'ko' : 'en';
  const sorted = createSearch({ fields, terms })({ sort: order });
  const groups = new Map();
  if (sort === 'category') for (const { code, name } of categories) groups.set(code, { title: name || code, code, newPage: true, terms: [] });
  for (const term of sorted) {
    const key = sort === 'category' ? term.categoryCode ?? '' : letterIn(order, term[order]);
    if (!groups.has(key)) {
      groups.set(key, sort === 'category'
        ? { title: term.category || key || '분야 없음', code: key, newPage: true, terms: [] }
        : { title: letterName(key), code: '', newPage: false, terms: [] });
    }
    groups.get(key).terms.push(term);
  }
  return [...groups.values()].filter((group) => group.terms.length);
}

// 쪽 가장자리에 적을 글자와 그 자리(0~1). 첫 용어와 마지막 용어의 첫 글자를 쓴다.
export function edgeMark(sort, first, last) {
  const order = sort === 'ko' ? 'ko' : 'en';
  const [a, b] = [first, last].map((term) => letterIn(order, term[order]));
  return { text: a === b ? a : `${a}–${b}`, place: LETTERS[order].indexOf(a) / (LETTERS[order].length - 1) };
}

// ── 찾아보기 ──────────────────────────────────────────────

// '밸브, 판막'처럼 뜻이 여럿이면 나눈다. 괄호 안의 쉼표에서는 나누지 않는다.
export function splitMeanings(text) {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if ('([（［'.includes(char)) depth += 1;
    if (')]）］'.includes(char)) depth = Math.max(0, depth - 1);
    if (depth === 0 && ',，\n'.includes(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  // 닫는 괄호를 빠뜨린 글은 나누지 않는다.
  return (depth ? [text] : parts).map((part) => part.trim()).filter(Boolean);
}

// kind: 'abbr'(약어순) 또는 'ko'(한글순). placed: [{ term, page }]
// 결과: [{ letter, items: [{ text, note, pages: [쪽] }] }]. note는 약어 옆에 적는 영문이다.
export function makeIndex(kind, placed) {
  const items = new Map();
  for (const { term, page } of placed) {
    const names = kind === 'ko' ? splitMeanings(term.ko ?? '') : [(term.abbr ?? '').trim()].filter(Boolean);
    const note = kind === 'ko' ? '' : term.en ?? '';
    for (const text of names) {
      const key = JSON.stringify([text, note]);
      if (!items.has(key)) items.set(key, { text, note, pages: [] });
      const { pages } = items.get(key);
      if (!pages.includes(page)) pages.push(page);
    }
  }
  const compare = new Intl.Collator(kind === 'ko' ? 'ko' : 'en', { numeric: true }).compare;
  const groups = LETTERS[kind].map((letter) => ({ letter, items: [] }));
  for (const item of items.values()) {
    item.pages.sort((a, b) => a - b);
    groups[LETTERS[kind].indexOf(letterIn(kind, item.text))].items.push(item);
  }
  for (const group of groups) group.items.sort((a, b) => compare(a.text, b.text) || compare(a.note, b.note));
  return groups.filter((group) => group.items.length);
}

// ── 어휘 설명 ─────────────────────────────────────────────

const LONG_SAMPLE = 150; // 예시로 쓰기에 긴 글자 수

// 보는 법을 알려 줄 예시 용어. 적힌 항목이 가장 많은 것을 고르고, 같으면 해설이 길지 않은 것, 앞에 있는 것을 고른다.
export function pickSample(terms, fields, read) {
  let best = null;
  for (const term of terms) {
    const values = fields.map((field) => read(field, term)).filter(Boolean);
    const score = values.length + (values.some((value) => value.length > LONG_SAMPLE) ? 0 : 0.5);
    if (!best || score > best.score) best = { term, score };
  }
  return best?.term ?? null;
}

const MEANINGS = {
  en: '영어로 적은 용어입니다.',
  ko: '우리말로 적은 용어입니다.',
  abbr: '영문을 줄여 쓴 말입니다. 네모 안에 적습니다.',
  description: '용어의 뜻을 풀어 쓴 글입니다.',
  categoryCode: '용어가 속한 분야의 코드입니다.',
  category: '용어가 속한 분야의 이름입니다.',
};
// 그 밖의 항목은 본문에 항목 이름이 함께 적힌다.
export const meaningOf = (field) => MEANINGS[field.id] ?? `'${field.name}' 뒤에 적은 내용입니다.`;

// ── 글 줄이기 ─────────────────────────────────────────────

// max자 안에서 문장이 끝나는 곳까지만 남긴다. 그런 곳이 없으면 띄어쓰기에서 끊고 …을 붙인다.
export function shorten(text, max) {
  const line = text.replace(/\s+/g, ' ').trim();
  const chars = [...line];
  if (chars.length <= max) return line;
  const head = chars.slice(0, max).join('');
  const sentence = [...head.matchAll(/[.!?](?= |$)/g)].map((m) => m.index + 1).filter((end) => end >= max * 0.4).at(-1);
  if (sentence && (line[sentence] ?? ' ') === ' ') return head.slice(0, sentence);
  const space = head.lastIndexOf(' ');
  return `${(space > max * 0.4 ? head.slice(0, space) : head).replace(/[\s,.·]+$/, '')}…`;
}

// ── 시험지 ────────────────────────────────────────────────

export const newExamNumber = (random = Math.random) => String(Math.floor(random() * 900000) + 100000);

// '123456'이나 '123456-789'를 읽는다. 잘못 적었으면 null
export function readExamNumber(text) {
  const [, number, check = ''] = /^\s*(\d{6})(?:\s*-\s*(\d{3}))?\s*$/.exec(text) ?? [];
  return number ? { number, check } : null;
}

// 번호와 범위, 문항 수가 같으면 언제나 같은 문제를 낸다.
// check는 문제 내용으로 만든 확인 번호이다. 다시 뽑았을 때 다르면 그 사이에 용어나 범위가 바뀐 것이다.
// blank: 빈칸으로 둘 항목('ko'나 'en'), count: 0이면 모두, all: 사전의 모든 용어, hint: 해설을 함께 보여 줄지
export function makeExam({ terms, all = terms, blank, count, number, hint = false }) {
  const prompt = blank === 'ko' ? 'en' : 'ko';
  const nameOf = (term, id) => namesOf(term[id] ?? '', id === 'ko');
  const isUsable = (term) => nameOf(term, prompt).length > 0 && nameOf(term, blank).length > 0; // '-'만 적힌 칸은 빈칸으로 본다.
  const answers = new Map(); // 같은 문제에 맞는 답이 여럿이면 답지에 모두 적는다.
  for (const term of all) {
    if (!isUsable(term)) continue;
    const key = simplify(term[prompt]);
    if (!answers.has(key)) answers.set(key, new Map());
    const same = answers.get(key);
    if (!same.has(simplify(term[blank]))) same.set(simplify(term[blank]), term[blank]);
  }
  const used = new Set();
  const questions = terms.filter(isUsable)
    .map((term) => ({ term, order: mix(`${number}:${term.id}`) }))
    .sort((a, b) => a.order - b.order || (a.term.id < b.term.id ? -1 : 1))
    .filter(({ term }) => {
      const key = simplify(term[prompt]);
      return !used.has(key) && used.add(key);
    })
    .slice(0, count || undefined)
    .map(({ term }) => {
      const names = [...namesOf(term.en, false), ...namesOf(term.ko, true), ...namesOf(term.abbr ?? '', false)];
      const others = [...answers.get(simplify(term[prompt])).values()].filter((text) => simplify(text) !== simplify(term[blank]));
      // '무게중심(CG)'처럼 문제 속에 답이나 약어가 적혀 있으면 가린다.
      const shown = hideNames(term[prompt], [...nameOf(term, blank), ...namesOf(term.abbr ?? '', false)].filter((name) => name !== simplify(term[prompt])));
      return { id: term.id, prompt: shown, answer: [term[blank], ...others].join(' / '), hint: hint ? hideNames(term.description ?? '', names) : '' };
    });
  const check = String(mix(questions.map((q) => [q.prompt, q.answer, q.hint].join('\t')).join('\n')) % 1000).padStart(3, '0');
  return { number, check, questions };
}

// ── 카드 ──────────────────────────────────────────────────

export const CARDS_PER_PAGE = 8;

// 긴 쪽으로 넘겨 양면 인쇄했을 때 앞면 뒤에 오도록, 뒷면은 두 칸씩 좌우를 바꾼다. 빈칸은 null
export function cardPages(terms) {
  const pages = [];
  for (let i = 0; i < terms.length; i += CARDS_PER_PAGE) {
    const front = Array.from({ length: CARDS_PER_PAGE }, (_, j) => (terms[i + j] ? { term: terms[i + j], number: i + j + 1 } : null));
    pages.push({ front, back: front.map((_, j) => front[j % 2 ? j - 1 : j + 1]) });
  }
  return pages;
}

// ── 쪽 나누기 ─────────────────────────────────────────────

// 높이를 받아 어느 쪽 몇째 단에 놓을지 정한다. page는 0부터 센다.
export function createFiller({ height, columns }) {
  let page = -1;
  let column = columns - 1;
  let used = Infinity;
  return {
    get page() { return page; },
    get column() { return column; },
    get room() { return Math.max(0, height - used); },
    get isFresh() { return used === 0; },
    next(newPage = false) {
      if (newPage || column === columns - 1) {
        page += 1;
        column = 0;
      } else column += 1;
      used = 0;
    },
    add(size) { used += size; },
  };
}
