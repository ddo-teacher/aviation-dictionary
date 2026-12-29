// 저장된 자료를 화면에서 쓰기 좋은 모양으로 바꾼다.
import { SAMPLE_DATA } from './sample-data.js';
import { simplify } from './search.js';

const OTHER_COLOR = '#52616F';

// 서버 주소가 비어 있을 때만 예시 용어를 돌려준다. 주소가 있으면 null이다.
export function sampleDictionary(apiUrl) {
  return apiUrl.trim() === '' ? makeDictionary(SAMPLE_DATA) : null;
}

// 용어를 { id, en, ko, … } 모양으로 바꾼다. 이름은 서버가 보낸 항목ID를 그대로 쓴다.
export function makeDictionary({ school, fields, categories, terms }) {
  const list = terms.rows.map((row) => Object.fromEntries(terms.fields.map((id, i) => [id, String(row[i] ?? '')])));
  return { school, fields, categories, terms: list, byId: new Map(list.map((term) => [term.id, term])) };
}

// 교사 화면에서 쓸 자료. 수정번호는 서버가 숫자로 비교하므로 숫자로 되돌려 둔다.
export function makeTeacherDictionary(data) {
  const dictionary = makeDictionary(data);
  for (const term of dictionary.terms) term.revision = Number(term.revision);
  return { ...dictionary, version: data.version, editFields: data.editFields, fieldSettings: data.fieldSettings };
}

// 관련 용어에 적힌 글(용어ID, 영문, 한글용어, 약어)로 용어를 찾는 함수를 만든다.
export function createTermFinder({ terms }) {
  let names = null; // 처음 필요할 때 만든다.
  return (name) => {
    if (!names) {
      names = new Map();
      const add = (text, term) => { if (text && !names.has(simplify(text))) names.set(simplify(text), term); };
      for (const id of ['id', 'en', 'ko', 'abbr']) for (const term of terms) add(term[id], term);
    }
    return names.get(simplify(name)) ?? null;
  };
}

// 용어의 분야. '분야' 시트에 없는 코드여도 용어에 적힌 이름으로 보여 준다.
export function categoryOf(dictionary, term) {
  return dictionary.categories.find((c) => c.code === term.categoryCode)
    ?? { code: term.categoryCode ?? '', name: term.category ?? '', color: OTHER_COLOR };
}

export function koreanDate(now = Date.now()) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 오늘의 용어. 날짜와 용어ID를 섞은 값이 가장 작은 용어를 고른다.
// 모든 기기에서 결과가 같고, 다른 용어가 추가되어도 오늘의 용어가 거의 바뀌지 않는다.
export function termOfDay(terms, date) {
  let best = null;
  let smallest = Infinity;
  for (const term of terms) {
    const value = mix(`${date}:${term.id}`);
    if (value < smallest) {
      smallest = value;
      best = term;
    }
  }
  return best;
}

// 글자를 고르게 흩어진 숫자로 바꾼다. (FNV-1a 방식)
export function mix(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
