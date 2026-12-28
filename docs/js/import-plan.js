// 가져온 표를 사전과 견주어 새 용어, 이미 있는 용어, 문제가 있는 줄로 나눈다. 화면과 상관없이 동작한다.

const simple = (text) => text.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
const simpleTitle = (text) => simple(text).replace(/[\s·_\-/*:.]/g, '');

// 엑셀에서 흔히 쓰는 열 이름. 항목 이름과 같은 열이 없을 때만 쓴다.
const OTHER_TITLES = {
  en: ['영문', '영어', '영문용어', '영어용어', '영문명', 'english'],
  ko: ['한글용어', '한글', '국문', '한국어', '한글명', '국문용어', 'korean'],
  abbr: ['약어', '약자', '약칭', 'abbreviation', 'abbr'],
  description: ['해설', '설명', '용어해설', '용어설명', '정의', '내용', 'description'],
  category: ['분야', '분야명', '분류', '분류명', 'category'],
  categoryCode: ['분야코드', '분류코드', '코드', 'code'],
};

export const NEW_COLORS = ['#0B5C8A', '#9A4F16', '#1E7B4C', '#6A4C93', '#B3372B', '#2F6F73', '#7A6A00', '#A23B72', '#4A5A9A', '#52616F'];
export const CHUNK = 500;

// 엑셀의 열을 짝지을 수 있는 사전 항목. 분야는 저장하지 않고 분야코드와 맞는지 볼 때 쓴다.
export function targetsOf({ editFields, fieldSettings }) {
  const category = fieldSettings.find((f) => f.id === 'category');
  const targets = editFields.map((f) => ({ ...f, options: f.options ?? [] }));
  const place = targets.findIndex((f) => f.id === 'categoryCode');
  targets.splice(place, 0, { id: 'category', name: category?.name || '분야', type: '선택', required: false, options: [] });
  return targets;
}

// 항목ID → 열 번호. 짝이 없으면 -1. 한 열은 한 항목에만 짝짓는다.
export function matchColumns(headers, targets) {
  const titles = headers.map((title) => [simpleTitle(title), simpleTitle(title.replace(/[([].*$/s, ''))]);
  const columns = Object.fromEntries(targets.map((t) => [t.id, -1]));
  const used = new Set();
  const match = (find) => {
    for (const { id, name } of targets) {
      if (columns[id] >= 0) continue;
      const index = titles.findIndex((title, i) => !used.has(i) && title[0] && find(title, id, simpleTitle(name)));
      if (index < 0) continue;
      columns[id] = index;
      used.add(index);
    }
  };
  match(([title], id, name) => title === name);
  match(([title], id) => OTHER_TITLES[id]?.includes(title));
  match(([, title], id, name) => title === name || OTHER_TITLES[id]?.includes(title)); // '영문(English)' 같은 제목
  return columns;
}

// 제목 줄의 위치. 표 위에 큰 제목이 있을 수 있어 앞의 10줄에서 가장 많이 맞는 줄을 고른다.
export function findHeader(rows, targets) {
  let best = { index: Math.max(0, rows.findIndex((row) => row.some((cell) => cell.trim()))), score: 0 };
  rows.slice(0, 10).forEach((row, index) => {
    const score = Object.values(matchColumns(row, targets)).filter((column) => column >= 0).length;
    if (score > best.score) best = { index, score };
  });
  return best.index;
}

// 서버가 저장할 때와 똑같이 다듬는다.
export function cleanValue(type, value) {
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim().replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  return type === '긴 글' ? text : text.replace(/\s*\n\s*/g, ' ');
}

function valueProblem(field, value) {
  if (/^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!|SPILL!|CALC!)$|^#{3,}$/.test(value)) return `${field.name} 칸이 엑셀 오류(${value.slice(0, 8)})로 되어 있습니다.`;
  if (value.length > 5000) return `${field.name}이(가) 5000자를 넘습니다.`;
  if (field.type === '숫자' && !Number.isFinite(Number(value))) return `${field.name}은(는) 숫자여야 합니다: ${value}`;
  if (field.type === '그림 주소' && !/^https:\/\//i.test(value)) return `${field.name}은(는) https://로 시작해야 합니다.`;
  if (field.type === '선택' && field.options.length && !field.options.includes(value)) return `${field.name}에서 고를 수 없는 말입니다: ${value}`;
  return '';
}

// rows: 표 전체, header: 제목 줄 번호, columns: matchColumns의 결과
// newCategories: 추가하기로 한 새 분야 Map(코드 → { name }), codeFirst: 분야 이름이 달라도 분야코드를 따른다.
// 결과 items: [{ line, status, values, raw, term, changes, problems, notes }]
//   status는 new(새 용어), same(내용까지 같음), differs(이미 있고 내용이 다름), problem(가져오지 않는 줄)
// newCodes: 분야 시트에 없는 코드 [{ code, name, count }]
export function planImport({ rows, header, columns, dictionary, newCategories = new Map(), codeFirst = false }) {
  const targets = targetsOf(dictionary);
  const mapped = targets.filter((t) => columns[t.id] >= 0);
  const items = [];
  rows.forEach((row, index) => {
    if (index <= header) return;
    const raw = Object.fromEntries(mapped.map((t) => [t.id, cleanValue(t.type, row[columns[t.id]] ?? '')]));
    if (!Object.values(raw).some(Boolean)) return; // 빈 줄
    items.push({ line: index + 1, raw, values: {}, term: null, changes: [], problems: [], notes: [], status: 'new' });
  });

  const newCodes = resolveCategories(items, dictionary.categories, newCategories, codeFirst);
  for (const item of items) {
    for (const field of mapped) {
      if (field.id === 'category') continue;
      const value = item.raw[field.id];
      if (value) item.values[field.id] = value; // 빈 칸은 지금 내용을 지우지 않는다.
      const problem = value && field.id !== 'categoryCode' && valueProblem(field, value);
      if (problem) item.problems.push(problem);
    }
    if (item.code) item.values.categoryCode = item.code;
  }

  matchTerms(items, dictionary.terms);
  findRepeated(items);
  for (const item of items) finish(item, dictionary.editFields);
  return { items, newCodes };
}

// 분야코드를 정하고, 분야 이름과 맞지 않는 줄을 찾는다.
function resolveCategories(items, categories, newCategories, codeFirst) {
  const known = new Map(categories.map((c) => [c.code, c.name]));
  const anyCase = new Map(categories.map((c) => [simple(c.code), c.code]));
  const byName = new Map();
  for (const { code, name } of categories) byName.set(simple(name), byName.has(simple(name)) ? null : code);

  const fresh = new Map(); // 새 코드 → { code, names: Map(이름 → 줄 수), count }
  for (const item of items) {
    const { category: name = '', categoryCode: written = '' } = item.raw;
    if (!written) {
      item.code = (name && byName.get(simple(name))) || ''; // 이름만 있고 그 이름의 분야가 하나뿐이면 코드를 채운다.
      if (!item.code && name) item.problems.push(`분야코드가 비어 있고, '${name}' 분야를 찾을 수 없습니다.`);
      continue;
    }
    item.code = known.has(written) ? written : anyCase.get(simple(written)) ?? written;
    if (known.has(item.code)) continue;
    const key = simple(item.code);
    if (!fresh.has(key)) fresh.set(key, { code: item.code, names: new Map(), count: 0 });
    const group = fresh.get(key);
    item.code = group.code;
    group.count += 1;
    if (name) group.names.set(name, (group.names.get(name) ?? 0) + 1);
  }

  const newCodes = [...fresh.values()].map(({ code, names, count }) => (
    { code, count, name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '' }));
  const freshNames = new Map(newCodes.map((c) => [c.code, c.name]));

  for (const item of items) {
    const { category: name = '', categoryCode: written = '' } = item.raw;
    if (!written) continue;
    const isKnown = known.has(item.code);
    const rightName = isKnown ? known.get(item.code) : freshNames.get(item.code);
    if (name && rightName && simple(name) !== simple(rightName)) {
      const text = `분야와 분야코드가 맞지 않습니다: ${item.code}은(는) '${rightName}'인데 '${name}'(으)로 적혀 있습니다.`;
      (codeFirst ? item.notes : item.problems).push(text);
    }
    if (isKnown) continue;
    if (item.code.length > 20) item.problems.push('분야코드가 20자를 넘습니다.');
    else if (!newCategories.has(item.code)) item.problems.push(`분야 시트에 없는 분야코드입니다: ${item.code}`);
  }
  return newCodes;
}

// 영문이 같은 용어끼리 한글용어와 분야코드를 견주어 짝을 찾는다. 한 용어는 한 줄하고만 짝이 된다.
// 영문이 같아도 한글용어와 분야가 모두 다르면 뜻이 다른 용어로 보고 새로 넣는다.
function matchTerms(items, terms) {
  const byEnglish = new Map();
  for (const term of terms) {
    if (!term.en) continue;
    const key = simple(term.en);
    if (!byEnglish.has(key)) byEnglish.set(key, []);
    byEnglish.get(key).push(term);
  }
  const taken = new Set();
  const sameKo = (v, t) => Boolean(v.ko) && simple(v.ko) === simple(t.ko);
  const sameCode = (v, t) => Boolean(v.categoryCode) && v.categoryCode === t.categoryCode;
  for (const rule of [(v, t) => sameKo(v, t) && sameCode(v, t), sameKo, sameCode]) {
    for (const item of items) {
      if (item.term || !item.values.en) continue;
      item.term = byEnglish.get(simple(item.values.en))?.find((t) => !taken.has(t.id) && rule(item.values, t)) ?? null;
      if (item.term) taken.add(item.term.id);
    }
  }
  for (const item of items) {
    const others = !item.term && item.values.en ? byEnglish.get(simple(item.values.en)) : null;
    if (others) item.notes.push(`영문이 같은 다른 용어가 있습니다: ${others.slice(0, 3).map((t) => t.ko || t.id).join(', ')}`);
  }
}

// 표 안에 영문·한글용어·분야코드가 모두 같은 줄이 또 있으면 처음 줄만 가져온다.
function findRepeated(items) {
  const first = new Map();
  for (const item of items) {
    const { en, ko, categoryCode } = item.values;
    if (!en || !ko || !categoryCode) continue;
    const key = [en, ko, categoryCode].map(simple).join('\n');
    if (first.has(key)) item.problems.push(`${first.get(key)}번째 줄과 같은 용어입니다.`);
    else first.set(key, item.line);
  }
}

function finish(item, editFields) {
  const now = item.term ?? {};
  for (const field of editFields) {
    if (field.required && !item.values[field.id] && !now[field.id]
      && !(field.id === 'categoryCode' && item.raw.category)) item.problems.push(`${field.name}이(가) 비어 있습니다.`);
  }
  if (item.term) {
    item.changes = editFields.filter((f) => item.values[f.id] && item.values[f.id] !== now[f.id].normalize('NFC'))
      .map((f) => ({ id: f.id, name: f.name, before: now[f.id], after: item.values[f.id] }));
  }
  if (item.problems.length) item.status = 'problem';
  else if (item.term) item.status = item.changes.length ? 'differs' : 'same';
}

// 서버에 보낼 줄. 덮어쓰기는 고치기 전 내용도 함께 보내, 그 사이에 다른 사람이 고친 것을 지우지 않는다.
export function rowsToSend(items, overwrite, editFields) {
  return items.filter((item) => item.status === 'new' || (overwrite && item.status === 'differs')).map((item) => ({
    line: item.line,
    name: [item.values.en, item.values.ko].filter(Boolean).join(' · '),
    row: item.term
      ? {
        id: item.term.id,
        before: Object.fromEntries(editFields.map((f) => [f.id, item.term[f.id]])),
        values: Object.fromEntries(item.changes.map((c) => [c.id, c.after])),
      }
      : { values: item.values },
  }));
}

// 백업한 뒤 500줄씩 보낸다. 끊기면 오류를 던지고, run을 다시 부르면 보내던 묶음부터 잇는다.
// onProgress({ step: 'backup' 또는 'send', done, total }), wait(초): 서버가 바쁠 때 기다린다.
export function createImportRun({ call, importId, categories, list, onProgress = () => {}, wait }) {
  const result = { added: 0, updated: 0, same: 0, backup: '', failed: [] };
  let done = 0;
  let retrying = false; // 지금 묶음을 전에 보낸 적이 있다. 대답만 못 받고 저장되었을 수 있다.

  async function callWhenFree(action, data) {
    for (let tries = 0; ; tries += 1) {
      try {
        return await call(action, data);
      } catch (error) {
        if (error.code !== 'busy' || tries >= 5) throw error;
        await wait(error.retryAfter || 5);
      }
    }
  }

  return {
    result,
    async run() {
      onProgress({ step: 'backup', done, total: list.length });
      if (!result.backup) result.backup = (await callWhenFree('importStart', { importId, categories })).backup;
      while (done < list.length) {
        onProgress({ step: 'send', done, total: list.length });
        const chunk = list.slice(done, done + CHUNK);
        const again = retrying;
        retrying = true;
        const { results } = await callWhenFree('importTerms', { importId, rows: chunk.map((item) => item.row) });
        chunk.forEach((item, i) => {
          const { status, message = '' } = results[i];
          if (status === 'added' || status === 'updated') result[status] += 1;
          else if (status === 'same' && again) result[item.row.id ? 'updated' : 'added'] += 1; // 끊기기 전에 저장된 줄
          else if (status === 'same') result.same += 1;
          else {
            result.failed.push({ line: item.line, name: item.name, reason: {
              conflict: '미리보기를 만든 뒤 다른 사람이 이 용어를 고쳐서 덮어쓰지 않았습니다.',
              gone: '그 사이에 삭제된 용어입니다.',
            }[status] ?? message });
          }
        });
        done += chunk.length;
        retrying = false;
      }
      onProgress({ step: 'send', done, total: list.length });
      return result;
    },
  };
}
