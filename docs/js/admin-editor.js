// 교사 화면 오른쪽의 수정 칸: 작성, 미리보기, 저장, 삭제
import { ask } from './ask.js';
import { categoryOf, createTermFinder } from './data.js';
import { make } from './dom.js';
import { conflictRows, findSame } from './term-edit.js';

const $ = (id) => document.getElementById(id);

// 저장 요청을 보낸다. 같은 영문이나 약어가 있으면 물어보고, 그래도 저장한다고 하면 다시 보낸다.
// 저장하지 않기로 하면 null을 돌려준다.
export async function sendTerm(teacher, request) {
  try {
    return await teacher.call('saveTerm', request);
  } catch (error) {
    if (error.code !== 'duplicate') throw error;
    const { duplicates, count } = error.reply;
    const list = make('ul', { class: 'same-list' }, ...duplicates.map((term) => make('li', {
      text: `${[term.en, term.ko, term.abbr].filter(Boolean).join(' · ')} (${term.same.map((id) => (id === 'en' ? '영문' : '약어')).join(', ')} 같음)`,
    })));
    if (count > duplicates.length) list.append(make('li', { text: `그 밖에 ${count - duplicates.length}개` }));
    const answer = await ask('이미 있는 용어와 같습니다', [list, '뜻이 다른 용어라면 그대로 저장해도 됩니다.'],
      [['save', '그대로 저장', 'main'], ['', '돌아가서 고치기']]);
    return answer ? sendTerm(teacher, { ...request, allowDuplicate: true }) : null;
  }
}

export const describeProblem = (error) => (error.code === 'timeout'
  ? '저장되었는지 확인하지 못했습니다. 잠시 뒤 같은 버튼을 한 번 더 눌러 주세요.'
  : error.message || '문제가 생겼습니다. 잠시 뒤 다시 해 주세요.');

// onSaved(대답), onDeleted(용어ID, 대답): 목록을 고친다. onClosed: 수정 칸이 닫혔다. onHistory(용어)
export function createEditor({ teacher, onSaved, onDeleted, onClosed, onHistory }) {
  const form = $('editor');
  const inputs = new Map(); // 항목ID → { field, input, start: 처음 값, problem: 안내 칸 }
  let dictionary = null;
  let findTerm = null;
  let base; // 고치기 전 용어. 새 용어면 null, 닫혀 있으면 undefined
  let busy = false;

  const isOpen = () => base !== undefined;
  // 입력 칸은 줄바꿈 같은 글자를 바꿀 수 있으므로, 용어가 아니라 칸에 처음 들어간 값과 비교한다.
  const changedValues = () => Object.fromEntries([...inputs]
    .filter(([, { input, start }]) => input.value !== start).map(([id, { input }]) => [id, input.value]));
  const isDirty = () => isOpen() && Object.keys(changedValues()).length > 0;

  // ── 입력 칸 ──

  function makeInput(field, value) {
    const id = `field-${field.id}`;
    const about = { id, 'aria-describedby': `${id}-note` };
    if (field.id === 'categoryCode') {
      const options = dictionary.categories.map((c) => [c.code, `${c.code} ${c.name}`]);
      if (value && !options.some(([code]) => code === value)) options.unshift([value, `${value} (분야 시트에 없음)`]);
      return make('select', about, ...[['', '고르세요'], ...options].map(([code, text]) => make('option', { value: code, text })));
    }
    if (field.type === '선택' && field.options?.length) {
      const words = value && !field.options.includes(value) ? [value, ...field.options] : field.options;
      return make('select', about, make('option', { value: '', text: '(고르지 않음)' }), ...words.map((word) => make('option', { value: word, text: word })));
    }
    if (field.type === '긴 글') return make('textarea', { ...about, rows: field.id === 'description' ? 6 : 3 });
    const input = make('input', { ...about, type: 'text', autocomplete: 'off', spellcheck: 'false' });
    if (field.type === '숫자') input.inputMode = 'decimal';
    if (field.id === 'en') input.lang = 'en';
    return input;
  }

  // values: 다시 채워 넣을 작성 중이던 내용
  function draw(values = {}) {
    inputs.clear();
    const boxes = dictionary.editFields.map((field) => {
      const value = base?.[field.id] ?? '';
      const input = makeInput(field, value);
      input.value = value;
      const start = input.value;
      if (field.id in values) {
        if (input.tagName === 'SELECT' && ![...input.options].some((o) => o.value === values[field.id])) {
          input.append(make('option', { value: values[field.id], text: `${values[field.id]} (목록에 없음)` }));
        }
        input.value = values[field.id];
      }
      const problem = make('p', { class: 'field-note', id: `field-${field.id}-note` });
      inputs.set(field.id, { field, input, start, problem });
      const label = make('label', { for: input.id, text: field.name });
      if (field.required) label.append(make('span', { class: 'required', text: ' 필수' }));
      return make('div', { class: 'field' }, label, input, problem);
    });
    $('editor-fields').replaceChildren(...boxes);
    if (!dictionary.categories.length) showProblem('categoryCode', '분야가 아직 없습니다. 메뉴의 [항목·분야]에서 분야를 먼저 추가해 주세요.');

    $('editor-title').textContent = base ? '용어 수정' : '용어 추가';
    $('editor-info').textContent = base ? [base.id, base.updatedAt && `마지막 수정 ${base.updatedAt.slice(0, 16)}`].filter(Boolean).join(' · ') : '용어ID는 저장할 때 자동으로 붙습니다.';
    for (const id of ['editor-delete', 'editor-history']) $(id).hidden = !base;
    showSame();
    drawButtons();
    drawPreview();
  }

  function showProblem(id, text) {
    const item = inputs.get(id);
    if (!item) return;
    item.problem.textContent = text;
    item.problem.classList.add('is-wrong');
    item.input.setAttribute('aria-invalid', 'true');
  }

  function clearProblems() {
    for (const { input, problem } of inputs.values()) {
      problem.textContent = '';
      problem.classList.remove('is-wrong');
      input.removeAttribute('aria-invalid');
    }
    showSame();
  }

  // 같은 영문이나 약어가 있으면 적는 동안 바로 알려 준다.
  function showSame() {
    for (const id of ['en', 'abbr']) {
      const item = inputs.get(id);
      if (!item || item.problem.classList.contains('is-wrong')) continue;
      const same = findSame(dictionary.terms, id, item.input.value, base?.id);
      const names = same.slice(0, 3).map((term) => (id === 'en' ? term.ko : term.en) || term.id).join(', ');
      item.problem.textContent = same.length ? `이미 같은 ${item.field.name}을 쓰는 용어가 ${same.length}개 있습니다: ${names}` : '';
    }
  }

  function drawButtons() {
    $('editor-save').disabled = busy || !isDirty();
    for (const id of ['editor-close', 'editor-delete', 'editor-history']) $(id).disabled = busy;
    $('editor-fields').disabled = busy;
  }

  function say(text, isWrong = false) {
    $('editor-message').textContent = text;
    $('editor-message').classList.toggle('is-wrong', isWrong);
  }

  // ── 미리보기 ──

  let previewTimer = 0;
  function drawPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      const show = $('phone-screen').contentWindow?.showTerm;
      if (!show || !isOpen()) return; // 미리보기 화면이 아직 열리는 중이면 load에서 다시 부른다.
      const term = { ...base, id: base?.id ?? '새 용어' };
      for (const [id, { input }] of inputs) term[id] = input.value.trim();
      term.category = categoryOf(dictionary, { ...term, category: base?.categoryCode === term.categoryCode ? base?.category : '' }).name;
      show(dictionary, term, findTerm);
    }, 150);
  }
  $('phone-screen').addEventListener('load', drawPreview);

  // ── 열고 닫기 ──

  function open(term, values) {
    base = term;
    form.hidden = false;
    $('phone').hidden = false;
    say('');
    draw(values);
    form.scrollTop = 0;
    $('editor-fields').scrollTop = 0;
  }

  function close() {
    base = undefined;
    form.hidden = true;
    $('phone').hidden = true;
    inputs.clear();
    $('editor-fields').replaceChildren();
    teacher.forgetDraft();
    onClosed();
  }

  // 저장하지 않은 내용이 있으면 버려도 되는지 묻는다.
  async function canLeave() {
    if (busy) return false;
    if (!isDirty()) return true;
    return Boolean(await ask('저장하지 않은 내용이 있습니다', ['지금 옮기면 작성 중이던 내용이 사라집니다.'],
      [['', '계속 작성하기', 'main'], ['leave', '버리고 옮기기', 'danger']]));
  }

  form.addEventListener('input', (event) => {
    const item = [...inputs.values()].find(({ input }) => input === event.target);
    if (!item) return;
    item.problem.classList.remove('is-wrong');
    item.problem.textContent = '';
    item.input.removeAttribute('aria-invalid');
    say('');
    showSame();
    drawButtons();
    drawPreview();
    if (isDirty()) teacher.saveDraft({ base, values: changedValues() });
    else teacher.forgetDraft();
  });

  // ── 저장과 삭제 ──

  async function work(text, job) {
    if (busy) return;
    busy = true;
    drawButtons();
    say(text);
    try {
      await job();
    } catch (error) {
      if (error.code === 'invalid_term') for (const [id, note] of Object.entries(error.reply.fields)) showProblem(id, note);
      let note = describeProblem(error);
      if (error.code === 'invalid_key') note = '로그인이 풀려 아직 저장하지 못했습니다. 작성한 내용은 그대로 있으니 다시 저장해 주세요.';
      if (error.code === 'timeout' && !base) note = '저장되었는지 확인하지 못했습니다. 다시 저장을 눌러 보세요. 이미 저장되었다면 같은 용어가 있다고 알려 줍니다.';
      say(note, true);
      if (!error.code) console.error(error);
    } finally {
      busy = false;
      if (isOpen()) drawButtons();
    }
  }

  async function save() {
    clearProblems();
    const values = changedValues();
    let reply;
    try {
      reply = await sendTerm(teacher, base ? { id: base.id, revision: base.revision, before: base, values } : { values });
    } catch (error) {
      if (error.code !== 'conflict') throw error;
      await choose(error.reply);
      return;
    }
    if (!reply) {
      say('아직 저장하지 않았습니다.');
      return;
    }
    teacher.forgetDraft();
    open(reply.term);
    say('저장했습니다. 학생이 앱을 다시 열면 바뀐 내용이 보입니다.');
    onSaved(reply);
  }

  // 두 사람이 함께 고쳤을 때 두 내용을 나란히 놓고 고르게 한다.
  async function choose({ current, changedBy }) {
    const mine = changedValues();
    const rows = conflictRows(dictionary.editFields, base, mine, current);
    const pick = (row, i, side, text) => {
      const input = make('input', { type: 'radio', name: `choice-${i}`, value: side });
      input.checked = row.choice === side;
      input.addEventListener('change', () => { row.choice = side; });
      return make('td', {}, make('label', {}, input, make('span', { text: text || '(비어 있음)' })));
    };
    if (rows.length) {
      const table = make('table', { class: 'compare' },
        make('thead', {}, make('tr', {}, make('th', { text: '항목' }), make('th', { text: '지금 저장된 내용' }), make('th', { text: '내 화면의 내용' }))),
        make('tbody', {}, ...rows.map((row, i) => make('tr', {}, make('th', { text: row.field.name }),
          pick(row, i, 'theirs', row.theirs), pick(row, i, 'mine', row.mine)))));
      const who = changedBy ? `${changedBy} 선생님이 ${current.updatedAt.slice(11, 16)}에 먼저 저장했습니다.` : '그 사이에 이 용어의 내용이 바뀌었습니다.';
      const answer = await ask('어느 내용을 남길까요?', [`${who} 항목마다 남길 내용을 고르세요.`, table],
        [['save', '고른 내용으로 저장', 'main'], ['', '저장하지 않고 돌아가기']]);
      if (!answer) {
        say('아직 저장하지 않았습니다. 작성한 내용은 그대로 있습니다.');
        return;
      }
    }
    // 지금 저장된 내용을 바탕으로 삼고, 내 내용을 고른 항목만 다시 바꾼다.
    const chosen = Object.fromEntries(rows.filter((row) => row.choice === 'mine').map((row) => [row.field.id, row.mine]));
    open(current, chosen);
    if (isDirty()) {
      teacher.saveDraft({ base, values: changedValues() });
      say('저장하고 있습니다.');
      await save();
      return;
    }
    teacher.forgetDraft();
    say('지금 저장된 내용을 그대로 두었습니다.');
    onSaved({ term: current });
  }

  async function remove(target) {
    const { id, revision } = target;
    try {
      const reply = await teacher.call('deleteTerm', { id, revision, before: target });
      close();
      onDeleted(id, reply);
    } catch (error) {
      if (error.code !== 'conflict') throw error;
      const { current } = error.reply;
      const answer = await ask('그 사이에 내용이 바뀐 용어입니다', [
        make('dl', { class: 'now' }, ...dictionary.editFields.filter((f) => current[f.id])
          .flatMap((f) => [make('dt', { text: f.name }), make('dd', { text: current[f.id] })])),
        '바뀐 내용까지 휴지통으로 옮길까요?',
      ], [['', '그만두기', 'main'], ['delete', '휴지통으로 옮기기', 'danger']]);
      if (answer) await remove(current);
      else say('삭제하지 않았습니다.');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (isDirty()) work('저장하고 있습니다.', save);
  });
  $('editor-delete').addEventListener('click', async () => {
    const lines = [`'${[base.en, base.ko].filter(Boolean).join(' · ')}' 용어를 휴지통으로 옮깁니다. 나중에 휴지통에서 되살릴 수 있습니다.`];
    if (isDirty()) lines.push('저장하지 않은 내용은 사라집니다.');
    const answer = await ask('용어를 삭제할까요?', lines, [['', '취소', 'main'], ['delete', '휴지통으로 옮기기', 'danger']]);
    if (answer) work('삭제하고 있습니다.', () => remove(base));
  });
  $('editor-close').addEventListener('click', async () => { if (await canLeave()) close(); });
  $('editor-history').addEventListener('click', () => onHistory(base));
  window.addEventListener('beforeunload', (event) => { if (isDirty() || busy) event.preventDefault(); });

  return {
    canLeave,
    close,
    get termId() { return base?.id ?? null; },
    focus: () => $('editor-fields').querySelector('input, select, textarea')?.focus(),

    async edit(term) {
      if (!(await canLeave())) return false;
      teacher.forgetDraft();
      open(term);
      return true;
    },

    // 새 자료가 왔을 때. 작성 중이면 그대로 두고, 저장할 때 서버가 비교한다.
    refresh(newDictionary) {
      const shape = (d) => JSON.stringify([d?.editFields, d?.categories]);
      const sameShape = shape(dictionary) === shape(newDictionary);
      dictionary = newDictionary;
      findTerm = createTermFinder(dictionary);
      if (!isOpen()) { // 새로고침했거나 처음 연 때
        const draft = teacher.readDraft();
        if (!draft?.values) return;
        open(draft.base ?? null, draft.values);
        say('저장하지 않은 내용을 다시 불러왔습니다.');
        return;
      }
      if (busy) return;
      if (isDirty()) {
        // 항목이나 분야가 바뀐 때만 칸을 다시 그린다. 그 밖에는 적던 자리를 건드리지 않는다.
        if (!sameShape) draw(changedValues());
        return;
      }
      if (!base) return;
      const term = dictionary.byId.get(base.id);
      if (!term) close();
      else if (dictionary.editFields.some((f) => term[f.id] !== base[f.id]) || term.revision !== base.revision) open(term);
    },
  };
}
