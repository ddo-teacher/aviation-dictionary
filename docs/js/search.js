// 검색, 정렬, 바로가기 글자를 계산한다. 화면과 상관없이 동작한다.

const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
// 받침 28가지. 겹받침은 두 글자로 적는다.
const FINALS = ['', 'ㄱ', 'ㄲ', 'ㄱㅅ', 'ㄴ', 'ㄴㅈ', 'ㄴㅎ', 'ㄷ', 'ㄹ', 'ㄹㄱ', 'ㄹㅁ', 'ㄹㅂ', 'ㄹㅅ', 'ㄹㅌ', 'ㄹㅍ', 'ㄹㅎ',
  'ㅁ', 'ㅂ', 'ㅂㅅ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
// 자판에서 ㄱ, ㅅ을 이어 누르면 한 글자 ㄳ이 되기도 한다.
const DOUBLES = {
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
};
const TENSE = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' };

const HANGUL_START = 0xac00;
const isSyllable = (char) => char >= '가' && char <= '힣';

// 대소문자, 띄어쓰기, 하이픈 차이는 무시한다.
export function simplify(text) {
  return text.normalize('NFC').toLowerCase().replace(/[\s\u00ad\u2010-\u2015-]/g, '');
}

// ── 검색어 ────────────────────────────────────────────────

// 초성 ㅁ → '마'부터 '밓'까지의 모든 글자
function initialRange(initial) {
  return range(HANGUL_START + INITIALS.indexOf(initial) * 588, 588);
}

const range = (start, count) => `[${String.fromCharCode(start)}-${String.fromCharCode(start + count - 1)}]`;

// 검색어를 정규식 글로 바꾼다. 초성은 그 초성으로 시작하는 모든 글자를 뜻한다.
const toPattern = (query) => [...query]
  .map((char) => (INITIALS.includes(char) ? initialRange(char) : char.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')))
  .join('');

function patternMatcher(source) {
  const pattern = new RegExp(source);
  return { at: (text) => text.search(pattern), exact: () => false };
}

// at(글)은 검색어가 나온 자리(없으면 -1), exact(글)은 완전히 같은지를 알려 준다.
function makeMatcher(query) {
  const hasInitial = [...query].some((char) => INITIALS.includes(char));
  const matcher = hasInitial ? patternMatcher(toPattern(query)) : { at: (text) => text.indexOf(query), exact: (text) => text === query };
  // 초성만으로 해설까지 찾으면 관계없는 결과가 너무 많다.
  matcher.skipLong = [...query].every((char) => INITIALS.includes(char));
  return matcher;
}

// '무게중심'을 치는 도중에는 잠깐 '무겢'이나 '무게주'가 된다. 마지막 글자를 아직 덜 친 것으로 보고 찾는다.
function unfinishedMatcher(query) {
  const last = query.at(-1);
  if (!isSyllable(last)) return null;
  const code = last.charCodeAt(0) - HANGUL_START;
  const open = HANGUL_START + code - (code % 28); // 받침을 뺀 글자
  const final = FINALS[code % 28];
  const guesses = [];
  if (final) {
    // 겢 → 게 + ㅈ으로 시작하는 글자. 겹받침이면 앞의 하나는 남긴다.
    const kept = final.length === 2 ? FINALS.indexOf(final[0]) : 0;
    guesses.push(String.fromCharCode(open + kept) + initialRange(final.at(-1)));
    // 갑 → 값
    FINALS.forEach((f, i) => { if (f.length === 2 && f[0] === final) guesses.push(String.fromCharCode(open + i)); });
  } else {
    // 주 → 중. ㅗ, ㅜ, ㅡ는 뒤에 모음이 더 붙을 수도 있다(고 → 과, 구 → 귀, 그 → 긔).
    const vowels = { 8: 4, 13: 4, 18: 2 }[Math.floor((code % 588) / 28)] ?? 1;
    guesses.push(range(open, 28 * vowels));
  }
  const matcher = patternMatcher(`${toPattern(query.slice(0, -1))}(?:${guesses.join('|')})`);
  matcher.skipLong = false;
  return matcher;
}

// ── 결과 순서 ─────────────────────────────────────────────

const [ABBR_SAME, EN_START, KO_START, MIDDLE, LONG_TEXT, NONE] = [0, 1, 2, 3, 4, 5];

// 항목 설정에서 검색을 켠 항목만 담는다.
function makeEntry(term, searchable) {
  const entry = { term, en: '', ko: '', koParts: [], abbr: '', short: [], long: [] };
  for (const { id, type } of searchable) {
    const text = simplify(term[id] ?? '');
    if (!text) continue;
    if (id === 'en' || id === 'abbr') entry[id] = text;
    else if (id === 'ko') {
      entry.ko = text;
      entry.koParts = text.split(','); // 뜻이 여럿이면 둘째 뜻의 앞부분도 앞부분으로 본다.
    } else if (type === '긴 글') entry.long.push(text);
    else entry.short.push(text);
  }
  return entry;
}

function rank(entry, matcher) {
  if (entry.abbr && matcher.exact(entry.abbr)) return ABBR_SAME;
  const en = matcher.at(entry.en);
  if (en === 0) return EN_START;
  if (entry.koParts.some((part) => matcher.at(part) === 0)) return KO_START;
  if (en > 0 || matcher.at(entry.ko) >= 0 || matcher.at(entry.abbr) >= 0
    || entry.short.some((text) => matcher.at(text) >= 0)) return MIDDLE;
  if (!matcher.skipLong && entry.long.some((text) => matcher.at(text) >= 0)) return LONG_TEXT;
  return NONE;
}

function find(entries, matcher) {
  const groups = Array.from({ length: NONE }, () => []);
  for (const entry of entries) {
    const place = rank(entry, matcher);
    if (place !== NONE) groups[place].push(entry);
  }
  return groups.flat();
}

// ── 정렬과 바로가기 ───────────────────────────────────────

const OTHER = '#';
export const LETTERS = {
  en: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', OTHER],
  abbr: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', OTHER],
  ko: [...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ', OTHER],
};
export const SORT_IDS = Object.keys(LETTERS);

// 바로가기 글자. 값이 비어 있으면 빈 글자를 돌려준다.
export function letterOf(sort, text) {
  const first = text.trim().normalize('NFC')[0];
  if (!first) return '';
  if (sort === 'ko') {
    if (!isSyllable(first)) return OTHER;
    const initial = INITIALS[Math.floor((first.charCodeAt(0) - HANGUL_START) / 588)];
    return TENSE[initial] ?? initial;
  }
  const letter = first.normalize('NFD')[0].toUpperCase();
  return letter >= 'A' && letter <= 'Z' ? letter : OTHER;
}

function sortEntries(entries, sort) {
  const compare = new Intl.Collator(sort === 'ko' ? 'ko' : 'en', { numeric: true }).compare;
  const letters = LETTERS[sort];
  return entries
    .map((entry) => {
      const text = (entry.term[sort] ?? '').trim();
      const letter = letterOf(sort, text);
      return { entry, text, place: letter ? letters.indexOf(letter) : letters.length }; // 빈 값은 맨 뒤로
    })
    .sort((a, b) => a.place - b.place || compare(a.text, b.text)
      || compare(a.entry.term.en ?? '', b.entry.term.en ?? '') || compare(a.entry.term.id, b.entry.term.id))
    .map(({ entry }) => entry);
}

// 바로가기: [{ letter, index }]. index는 그 글자가 처음 나오는 줄이고, 용어가 없으면 -1이다.
export function shortcuts(terms, sort) {
  const starts = new Map();
  terms.forEach((term, index) => {
    const letter = letterOf(sort, term[sort] ?? '');
    if (!starts.has(letter)) starts.set(letter, index);
  });
  return LETTERS[sort].map((letter) => ({ letter, index: starts.get(letter) ?? -1 }));
}

// ── 바깥에서 쓰는 함수 ────────────────────────────────────

export function createSearch({ fields, terms }) {
  const searchable = fields.filter((field) => field.search);
  const entries = terms.map((term) => makeEntry(term, searchable));
  const sorted = new Map(); // 한 번 정렬한 결과는 다시 쓴다.

  // 용어 목록을 돌려준다. 검색 결과는 PRD의 순서로 묶고, 같은 묶음 안에서는 고른 정렬을 따른다.
  return function search({ query = '', category = '', sort = 'en' } = {}) {
    if (!sorted.has(sort)) sorted.set(sort, sortEntries(entries, sort));
    let list = sorted.get(sort);
    if (category) list = list.filter(({ term }) => term.categoryCode === category);

    const text = simplify(query).replace(/[ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ]/g, (char) => DOUBLES[char]);
    if (text) {
      let found = find(list, makeMatcher(text));
      const guess = found.length ? null : unfinishedMatcher(text);
      if (guess) found = find(list, guess);
      list = found;
    }
    return list.map(({ term }) => term);
  };
}
