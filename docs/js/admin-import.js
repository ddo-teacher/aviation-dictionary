// 교사 화면의 엑셀 가져오기: 표 넣기 → 열 짝짓기 → 미리보기 → 나누어 보내기
import { describeProblem } from './admin-editor.js';
import { ask } from './ask.js';
import { make, nameCells } from './dom.js';
import {
  NEW_COLORS, createImportRun, findHeader, matchColumns, planImport, rowsToSend, targetsOf,
} from './import-plan.js';
import { decodeText, parseTable } from './table-text.js';

const $ = (id) => document.getElementById(id);
const PAGE = 100; // 미리보기에 한 번에 보여 줄 줄 수
const number = (n) => n.toLocaleString('ko-KR');
const wait = (seconds) => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

export function createImporter({ teacher, reload }) {
  let dictionary = null;
  let table = null; // { rows, header, columns }
  let codes = new Map(); // 분야 시트에 없는 코드 → { use, name, color }
  let plan = null;
  let group = 'new';
  let shown = PAGE;
  let run = null; // 보내는 중이거나 끊긴 가져오기
  let sending = false;

  const say = (id, text, isWrong = false) => {
    $(id).textContent = text;
    $(id).classList.toggle('is-wrong', isWrong);
  };
  const isOverwrite = () => document.querySelector('input[name="import-mode"]:checked').value === 'overwrite';

  // ── 1. 표 넣기 ──

  function read(text, note = '') {
    const rows = parseTable(text);
    const targets = targetsOf(dictionary);
    const header = findHeader(rows, targets);
    if (rows.slice(header + 1).every((row) => row.every((cell) => !cell.trim())) || rows[header].length < 2) {
      say('import-source', '표를 읽지 못했습니다. 제목 줄과 내용 줄을 함께 복사했는지 확인해 주세요.', true);
      return;
    }
    table = { rows, header, columns: matchColumns(rows[header], targets) };
    codes = new Map();
    group = 'new';
    const count = rows.slice(header + 1).filter((row) => row.some((cell) => cell.trim())).length;
    say('import-source', `제목 줄을 빼고 ${number(count)}줄을 읽었습니다.${note}`, Boolean(note));
    $('import-steps').hidden = false;
    drawColumns();
    makePlan();
  }

  function reset() {
    table = null;
    plan = null;
    run = null;
    $('import-paste').value = '';
    say('import-source', '');
    $('import-steps').hidden = true;
    $('import-work').hidden = true;
    $('import-setup').hidden = false;
  }

  // 표가 크면 칸에 그대로 넣는 것만으로 화면이 느려지므로, 글을 넣지 않고 바로 읽는다.
  $('import-paste').addEventListener('paste', (event) => {
    event.preventDefault();
    $('import-paste').value = '';
    read(event.clipboardData.getData('text/plain'));
  });
  $('import-paste').addEventListener('change', () => { // 끌어다 놓거나 직접 적은 경우
    if ($('import-paste').value.trim()) read($('import-paste').value);
  });
  $('import-file').addEventListener('change', async () => {
    const [file] = $('import-file').files;
    $('import-file').value = '';
    if (!file) return;
    try {
      const { text, broken } = decodeText(await file.arrayBuffer());
      read(text, broken ? " 읽지 못한 글자가 있습니다. 엑셀에서 'CSV UTF-8'로 다시 저장해 주세요." : '');
    } catch (error) {
      say('import-source', error.message, true);
    }
  });

  // ── 2. 열 짝짓기 ──

  function drawColumns() {
    const { rows, header, columns } = table;
    const width = Math.max(...rows.slice(header, header + 50).map((row) => row.length));
    const names = Array.from({ length: width }, (_, i) => rows[header][i]?.trim().replace(/\s+/g, ' ') || `${i + 1}번째 열`);
    const sample = (column) => {
      const row = column < 0 ? null : rows.slice(header + 1).find((r) => r[column]?.trim());
      return row ? row[column].trim().slice(0, 80) : '';
    };
    $('import-columns').replaceChildren(...targetsOf(dictionary).map((target) => {
      const select = make('select', { 'aria-label': `${target.name}에 넣을 엑셀의 열` },
        make('option', { value: '-1', text: '(가져오지 않음)' }), ...names.map((name, i) => make('option', { value: i, text: name })));
      select.value = columns[target.id];
      select.addEventListener('change', () => {
        const column = Number(select.value);
        for (const id of Object.keys(columns)) if (column >= 0 && columns[id] === column) columns[id] = -1; // 한 열은 한 곳에만
        columns[target.id] = column;
        codes = new Map();
        drawColumns();
        $('import-columns').querySelector(`[data-id="${target.id}"] select`).focus();
        makePlan();
      });
      const label = make('th', { scope: 'row', text: target.name });
      if (target.required) label.append(make('span', { class: 'required', text: ' 필수' }));
      if (target.id === 'category') label.append(make('span', { class: 'required', text: ' 분야코드와 맞는지 확인' }));
      return make('tr', { 'data-id': target.id }, label, make('td', {}, select), make('td', { class: 'sample', text: sample(columns[target.id]) }));
    }));
    nameCells($('import-columns'));
    const left = names.filter((_, i) => !Object.values(columns).includes(i));
    $('import-left').textContent = left.length
      ? `가져오지 않는 열: ${left.join(', ')}. 필요하면 [항목·분야]에서 항목을 추가한 뒤 다시 하세요.` : '';
  }

  // ── 새 분야와 미리보기 ──

  const chosenCodes = () => new Map([...codes].filter(([, code]) => code.use && code.name.trim()));

  function makePlan() {
    plan = planImport({ ...table, dictionary, newCategories: chosenCodes(), codeFirst: $('import-code-first').checked });
    drawCodes();
    shown = PAGE;
    drawPlan();
  }

  function drawCodes() {
    const old = codes;
    codes = new Map(plan.newCodes.map(({ code, name, count }, i) => [code, {
      use: false, name, color: NEW_COLORS[(dictionary.categories.length + i) % NEW_COLORS.length], ...old.get(code), count }]));
    $('import-new').hidden = !codes.size;
    if (old.size === codes.size && [...codes.keys()].every((code) => old.has(code)) && $('import-codes').children.length === codes.size) return;
    $('import-codes').replaceChildren(...[...codes].map(([key, first]) => {
      const now = () => codes.get(key);
      const use = make('input', { type: 'checkbox', 'aria-label': `${key} 추가` });
      use.checked = first.use;
      use.addEventListener('change', () => {
        now().use = use.checked;
        if (use.checked && !now().name.trim()) name.focus();
        makePlan();
      });
      const name = make('input', { type: 'text', maxlength: '30', 'aria-label': `${key}의 분야 이름`, autocomplete: 'off' });
      name.value = first.name;
      name.addEventListener('change', () => {
        now().name = name.value;
        makePlan();
      });
      const color = make('input', { type: 'color', 'aria-label': `${key}의 색` });
      color.value = first.color;
      color.addEventListener('input', () => { now().color = color.value.toUpperCase(); });
      const same = dictionary.categories.find((c) => c.name && c.name === first.name);
      return make('tr', {}, make('td', {}, make('label', { class: 'check-cell' }, use)), make('td', { class: 'code', text: key }),
        make('td', {}, name, ...(same ? [make('p', { class: 'note', text: `이름이 같은 분야 ${same.code}이(가) 이미 있습니다.` })] : [])),
        make('td', {}, color), make('td', { text: `${number(first.count)}개` }));
    }));
    nameCells($('import-codes'));
  }
  $('import-codes-all').addEventListener('click', () => {
    for (const code of codes.values()) code.use = true;
    $('import-codes').replaceChildren(); // 다시 그리게 한다.
    makePlan();
  });

  const inGroup = {
    new: (item) => item.status === 'new',
    old: (item) => item.status === 'same' || item.status === 'differs',
    problem: (item) => item.status === 'problem',
  };

  function about(item) {
    if (item.status === 'same') return ['사전의 내용과 같습니다.'];
    const parts = item.problems.map((text) => make('p', { class: 'is-wrong', text }));
    if (item.status === 'differs') {
      for (const { name, before, after } of item.changes) {
        parts.push(make('dl', {}, make('dt', { text: name }), make('dd', {}, make('del', { text: before || '(비어 있음)' }),
          make('span', { class: 'arrow', text: ' → ' }), make('ins', { text: after }))));
      }
    }
    if (item.status === 'new') parts.push(make('p', { class: 'clip', text: item.values.description }));
    parts.push(...item.notes.map((text) => make('p', { class: 'note', text })));
    return parts;
  }

  function drawPlan() {
    const { items } = plan;
    const counts = Object.fromEntries(Object.entries(inGroup).map(([id, has]) => [id, items.filter(has).length]));
    const differs = items.filter((item) => item.status === 'differs').length;
    if (!counts[group]) group = ['new', 'problem', 'old'].find((id) => counts[id]) ?? 'new';
    $('import-sum').textContent = `모두 ${number(items.length)}줄 = 새 용어 ${number(counts.new)} + 이미 있는 용어 ${number(counts.old)}`
      + `(내용이 다른 것 ${number(differs)}) + 문제 있는 줄 ${number(counts.problem)}`;
    $('import-groups').replaceChildren(...[['new', '새 용어'], ['old', '이미 있는 용어'], ['problem', '문제 있는 줄']].map(([id, text]) => {
      const button = make('button', { class: 'button', type: 'button', 'aria-pressed': id === group, text: `${text} ${number(counts[id])}` });
      button.addEventListener('click', () => {
        group = id;
        shown = PAGE;
        drawPlan();
        $('import-groups').querySelector('[aria-pressed="true"]').focus();
      });
      return button;
    }));
    $('import-about').textContent = { new: '해설', old: '바뀔 내용', problem: '고칠 내용' }[group];
    const rows = items.filter(inGroup[group]);
    const box = $('import-rows');
    box.closest('table').hidden = !rows.length;
    box.replaceChildren(...rows.slice(0, shown).map((item) => make('tr', {},
      make('td', { text: item.line }), make('td', { class: 'en', text: item.values.en ?? '' }), make('td', { text: item.values.ko ?? '' }),
      make('td', { class: 'code', text: item.code || item.raw.categoryCode || '' }), make('td', { class: 'changes' }, ...about(item)))));
    nameCells(box);
    $('import-more').hidden = rows.length <= shown;

    const total = counts.new + (isOverwrite() ? differs : 0);
    $('import-start').textContent = total ? `${number(total)}개 가져오기` : '가져올 용어가 없습니다';
    $('import-start').disabled = !total;
  }

  for (const input of document.querySelectorAll('input[name="import-mode"]')) input.addEventListener('change', drawPlan);
  $('import-code-first').addEventListener('change', makePlan);
  $('import-more').addEventListener('click', () => {
    shown += PAGE;
    drawPlan();
  });
  $('import-reset').addEventListener('click', reset);

  // ── 3. 보내기 ──

  $('import-start').addEventListener('click', async () => {
    const overwrite = isOverwrite();
    const list = rowsToSend(plan.items, overwrite, dictionary.editFields);
    const added = plan.items.filter((item) => item.status === 'new').length;
    const problems = plan.items.filter((item) => item.status === 'problem').length;
    const categories = [...chosenCodes()].map(([code, { name, color }]) => ({ code, name, color }));
    const lines = [`새 용어 ${number(added)}개를 넣습니다.`];
    if (list.length > added) lines.push(`이미 있는 용어 ${number(list.length - added)}개를 엑셀의 내용으로 바꿉니다.`);
    if (categories.length) lines.push(`새 분야 ${categories.length}개를 추가합니다: ${categories.map((c) => `${c.code} ${c.name}`).join(', ')}`);
    if (problems) lines.push(`문제 있는 줄 ${number(problems)}개는 가져오지 않습니다.`);
    lines.push('시작하기 전에 시트를 자동으로 백업합니다.');
    if (!await ask('가져올까요?', lines, [['start', '가져오기', 'main'], ['', '취소']])) return;

    run = createImportRun({ call: teacher.call, importId: crypto.randomUUID(), categories, list, onProgress, wait });
    $('import-setup').hidden = true;
    $('import-work').hidden = false;
    await send();
  });

  function onProgress({ step, done, total }) {
    $('import-progress').max = total;
    $('import-progress').value = done;
    say('import-message', step === 'backup' ? '시트를 백업하고 있습니다.'
      : `${number(total)}개 중 ${number(done)}개를 보냈습니다. (${Math.floor((done / total) * 100)}%) 끝날 때까지 이 창을 닫지 마세요.`);
  }

  function showWork(title, { resume = false, again = false } = {}) {
    $('import-state').textContent = title;
    $('import-resume').hidden = $('import-stop').hidden = !resume;
    $('import-again').hidden = !again;
    const { failed } = run.result;
    $('import-failed').closest('table').hidden = !failed.length;
    $('import-failed').replaceChildren(...failed.map((item) => make('tr', {},
      make('td', { text: item.line }), make('td', { text: item.name }), make('td', { text: item.reason }))));
    nameCells($('import-failed'));
  }

  async function send() {
    if (sending) return;
    sending = true;
    showWork('가져오는 중입니다');
    try {
      const { added, updated, same, failed, backup } = await run.run();
      say('import-message', '새 용어 목록을 불러오고 있습니다.');
      await reload(0);
      showWork('가져오기를 마쳤습니다', { again: true });
      say('import-message', [
        `새 용어 ${number(added)}개를 넣었습니다.`, updated && `${number(updated)}개를 덮어썼습니다.`,
        same && `${number(same)}개는 그 사이에 이미 들어 있어 넣지 않았습니다.`, failed.length && `${number(failed.length)}개는 가져오지 못했습니다.`,
        `지금 사전의 용어는 모두 ${number(dictionary.terms.length)}개입니다.`, `백업 파일: ${backup}`,
      ].filter(Boolean).join(' '));
      run = null;
      table = null;
    } catch (error) {
      if (!error.code) console.error(error);
      showWork('가져오기가 중간에 멈췄습니다', { resume: true });
      const why = { timeout: '서버의 대답이 늦어지고 있습니다.', invalid_key: '로그인이 풀렸습니다.' }[error.code] ?? describeProblem(error);
      say('import-message', `${why} [이어서 하기]를 누르면 멈춘 곳부터 다시 보냅니다. 이미 들어간 용어는 다시 넣지 않습니다.`, true);
    } finally {
      sending = false;
    }
  }

  $('import-resume').addEventListener('click', send);
  $('import-stop').addEventListener('click', async () => {
    if (!await ask('가져오기를 그만둘까요?', ['지금까지 들어간 용어는 사전에 남습니다. 같은 표를 다시 넣으면 남은 용어만 새 용어로 나옵니다.'],
      [['', '돌아가기', 'main'], ['stop', '그만두기', 'danger']])) return;
    reset();
    await reload(0);
  });
  $('import-again').addEventListener('click', reset);

  return {
    isDirty: () => sending || run !== null || table !== null,
    refresh(newDictionary) {
      const shape = (d) => JSON.stringify(d && targetsOf(d));
      const sameShape = shape(dictionary) === shape(newDictionary);
      dictionary = newDictionary;
      if (!table || run) return;
      if (!sameShape) { // 항목이 바뀌면 열을 다시 맞춘다. 직접 고른 짝은 남긴다.
        const columns = matchColumns(table.rows[table.header], targetsOf(dictionary));
        const kept = Object.entries(table.columns).filter(([id, column]) => id in columns && column >= 0);
        const used = kept.map(([, column]) => column);
        for (const id of Object.keys(columns)) if (used.includes(columns[id])) columns[id] = -1;
        table.columns = { ...columns, ...Object.fromEntries(kept) };
        drawColumns();
      }
      makePlan();
    },
  };
}
