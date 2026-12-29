// 퀴즈 문제를 만들고 채점한다. 화면과 상관없이 동작한다.
//
// 문제 하나: { type, term, prompts, options, accepted }
//   prompts  : 문제로 보여 줄 글 [{ id: 항목ID, text }]. 정답은 ○○○로 가려져 있다.
//   options  : 보기로 쓸 용어 4개. 직접 쓰기면 null
//   accepted : 직접 쓰기에서 정답으로 보는 글들. 고르는 문제면 null
import { simplify } from './search.js';

// ask: 문제로 보여 줄 항목, answer: 답이 되는 항목, hide: 문제에서 가릴 항목
export const QUIZ_TYPES = [
  { id: 'meaning', name: '뜻 고르기', ask: ['en'], answer: ['ko'], hide: ['ko'] },
  { id: 'english', name: '영문 고르기', ask: ['ko'], answer: ['en'], hide: ['en'] },
  { id: 'abbr', name: '약어 풀이', ask: ['abbr'], answer: ['en'], hide: ['en'] },
  { id: 'description', name: '해설 보고 맞히기', ask: ['description'], answer: ['en', 'ko'], hide: ['en', 'ko', 'abbr'] },
  { id: 'write', name: '직접 쓰기', ask: ['ko', 'description'], answer: ['en', 'abbr'], hide: ['en', 'abbr'], write: true },
];
export const typeOf = (id) => QUIZ_TYPES.find((type) => type.id === id);

const WRONG_OPTIONS = 3;
const MASK = '○○○';

// ── 이름 비교 ─────────────────────────────────────────────

const PARENTHESES = /\([^()]*\)|（[^（）]*）|\[[^[\]]*\]/g;
const COMMA = /[,，、]/;

// 같은 말로 볼 이름들. '무게중심(CG)'은 '무게중심'으로도 보고, '양력, 뜨는 힘'은 두 가지 뜻으로 본다.
// 영문의 쉼표는 'Pump, Fuel'처럼 말의 순서를 바꾼 것이므로 나누지 않는다.
export function namesOf(text, split) {
  const outside = text.replace(PARENTHESES, ' ');
  const names = [text, ...(split ? outside.split(COMMA) : [outside])].map(simplify);
  return [...new Set(names)].filter((name) => /[\p{L}\p{N}]/u.test(name)); // '-'만 적힌 칸은 빈칸으로 본다.
}

const share = (a, b) => a.some((name) => b.includes(name));

// ── 정답 가리기 ───────────────────────────────────────────

const PARTICLES = '은|는|이|가|을|를|의|에|에서|에게|와|과|도|로|으로|만|이다|이며|이고';

// 글에서 이름을 찾는 정규식. 띄어쓰기와 하이픈이 달라도 찾는다.
// 오래된 아이폰은 (?<!…)를 읽지 못하므로, 앞 글자를 함께 찾은 뒤 되돌려 넣는다.
function namePattern(name) {
  const chars = [...name];
  const body = chars.map((char) => char.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('[\\s\\u00ad\\u2010-\\u2015-]*');
  let before = '()';
  let after = '';
  if (/^[가-힣]$/.test(name)) {
    // '축'처럼 한 글자면 '압축', '축소'는 그대로 두고 낱말일 때만 가린다.
    before = '(^|[^가-힣])';
    after = `(?=(?:${PARTICLES})?(?![가-힣]))`;
  } else {
    if (/^[a-z0-9]/.test(name)) before = '(^|[^a-z0-9])'; // aircraft 속의 AC는 약어가 아니다.
    if (/[a-z]$/.test(name) && chars.length <= 3) after = '(?:e?s)?(?![a-z0-9])';
    else if (/[0-9]$/.test(name)) after = '(?![0-9])';
  }
  return new RegExp(before + body + after, 'gi');
}

export function hideNames(text, names) {
  const plain = simplify(text); // 들어 있지 않은 이름은 정규식을 만들지 않고 건너뛴다.
  return names.filter((name) => plain.includes(name)).sort((a, b) => b.length - a.length)
    .reduce((hidden, name) => hidden.replace(namePattern(name), `$1${MASK}`), text.normalize('NFC'));
}

// ── 문제 만들기 ───────────────────────────────────────────

function shuffle(list, random) {
  const mixed = [...list];
  for (let i = mixed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
}

export function createQuestionMaker({ fields, terms }) {
  const entries = terms.map((term) => ({
    term,
    en: namesOf(term.en ?? '', false),
    ko: namesOf(term.ko ?? '', true),
    abbr: namesOf(term.abbr ?? '', true),
    description: simplify(term.description ?? ''),
  }));
  const byId = new Map(entries.map((entry) => [entry.term.id, entry]));

  const byMeaning = new Map(); // 한글 뜻 → 그 뜻을 가진 용어들
  for (const entry of entries) {
    for (const name of entry.ko) {
      if (!byMeaning.has(name)) byMeaning.set(name, []);
      byMeaning.get(name).push(entry);
    }
  }

  // 한 문제에 함께 나오면 정답이 둘이 되거나 보기가 같아지는 용어인지
  const alike = (a, b) => share(a.en, b.en) || share(a.ko, b.ko) || share(a.abbr, b.abbr)
    || (a.description !== '' && a.description === b.description);

  // 직접 쓰기: 문제에 나온 한글 뜻을 모두 가진 다른 용어도 정답이다.
  function acceptedFor(entry) {
    const meanings = (entry.term.ko ?? '').split(/[,，、](?![^(（]*[)）])/).map(simplify).filter(Boolean);
    const same = (byMeaning.get(meanings[0]) ?? []).filter((other) => meanings.every((name) => other.ko.includes(name)));
    return [...new Set([entry, ...same].flatMap((e) => [...e.en, ...e.abbr]))];
  }

  // 문제로 보여 줄 글. 낼 수 없는 용어면 null이다.
  function prompt(entry, type) {
    const accepted = type.write ? acceptedFor(entry) : null;
    if (type.write ? !accepted.length : !type.answer.every((id) => entry[id].length)) return null;
    // 약어 풀이의 보기에 'Center of Gravity (CG)'가 있으면 답이 보인다.
    if (!type.write && type.ask.some((id) => id !== 'description' && type.answer.some((answer) => {
      const text = entry.term[answer].normalize('NFC');
      return hideNames(text, entry[id]) !== text;
    }))) return null;

    const secrets = accepted ?? type.hide.flatMap((id) => entry[id]);
    const prompts = type.ask
      .map((id) => ({ id, text: hideNames(entry.term[id] ?? '', secrets).trim() }))
      .filter(({ text }) => /[\p{L}\p{N}]/u.test(text)); // 가리고 나서 남은 글이 없으면 뺀다.
    return prompts.length ? { prompts, accepted } : null;
  }

  // 앞에 있는 용어부터 차례로, 서로 겹치지 않는 오답 보기 세 개를 찾는다.
  function wrongOptions(entry, pool) {
    const chosen = [entry];
    const search = (from) => {
      if (chosen.length > WRONG_OPTIONS) return true;
      for (let i = from; i < pool.length; i += 1) {
        if (chosen.some((other) => alike(other, pool[i]))) continue;
        chosen.push(pool[i]);
        if (search(i + 1)) return true;
        chosen.pop();
      }
      return false;
    };
    return search(0) ? chosen.slice(1) : null;
  }

  // 오답 보기 후보. 같은 분야를 앞에 둔다.
  const candidates = (type) => entries.filter((entry) => type.answer.every((id) => entry[id].length));
  const nearFirst = (pool, code) => [
    ...pool.filter(({ term }) => term.categoryCode === code), ...pool.filter(({ term }) => term.categoryCode !== code),
  ];

  const usable = new Map(); // 유형 → 낼 수 있는 용어들. 한 번 찾은 결과는 다시 쓴다.
  function usableEntries(type) {
    if (!usable.has(type.id)) {
      const pools = new Map();
      const pool = type.write ? [] : candidates(type);
      usable.set(type.id, entries.filter((entry) => {
        if (!prompt(entry, type)) return false;
        if (type.write) return true;
        const code = entry.term.categoryCode;
        if (!pools.has(code)) pools.set(code, nearFirst(pool, code));
        return wrongOptions(entry, pools.get(code)) !== null;
      }));
    }
    return usable.get(type.id);
  }

  function question(entry, type, pool, random) {
    const { prompts, accepted } = prompt(entry, type);
    const options = type.write ? null : shuffle(
      [entry, ...wrongOptions(entry, nearFirst(shuffle(pool, random), entry.term.categoryCode))], random,
    ).map(({ term }) => term);
    return { type: type.id, term: entry.term, prompts, options, accepted };
  }

  function questions(chosen, type, random) {
    const pool = type.write ? [] : candidates(type);
    return chosen.map((entry) => question(entry, type, pool, random));
  }

  return {
    // 교사가 끈 항목이 필요한 유형은 뺀다.
    types: () => QUIZ_TYPES.filter((type) => [...type.ask, ...type.answer].every((id) => fields.some((f) => f.id === id))),
    // 이 유형으로 낼 수 있는 용어
    terms: (typeId) => usableEntries(typeOf(typeId)).map(({ term }) => term),
    // 문제를 count개까지 만든다. 용어가 모자라면 낼 수 있는 만큼만 만든다.
    make(typeId, { category = '', count, random = Math.random }) {
      const type = typeOf(typeId);
      const chosen = usableEntries(type).filter(({ term }) => !category || term.categoryCode === category);
      return questions(shuffle(chosen, random).slice(0, count), type, random);
    },
    // 고른 용어로 문제를 다시 만든다. 순서와 보기는 새로 섞는다.
    again(typeId, ids, random = Math.random) {
      const type = typeOf(typeId);
      const able = new Set(usableEntries(type));
      return questions(shuffle(ids.map((id) => byId.get(id)).filter((entry) => able.has(entry)), random), type, random);
    },
  };
}

// answer는 고른 용어의 ID이거나 직접 쓴 글이다. 직접 쓴 글은 대소문자, 하이픈, 띄어쓰기 차이를 무시한다.
export function isRight(question, answer) {
  return question.options ? answer === question.term.id : question.accepted.includes(simplify(answer));
}
