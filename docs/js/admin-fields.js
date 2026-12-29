// 교사 화면의 항목 관리와 분야 관리
import { describeProblem } from './admin-editor.js';
import { ask } from './ask.js';
import { icon, make, nameCells } from './dom.js';
import { NEW_COLORS } from './import-plan.js';

const $ = (id) => document.getElementById(id);
const TYPES = ['짧은 글', '긴 글', '선택', '숫자', '그림 주소', '관련 용어'];
const copy = (value) => JSON.parse(JSON.stringify(value));

const isAdded = (field) => field.id.startsWith('x'); // 교사가 더한 항목의 내부 번호. 이름이 바뀌어도 이 번호는 그대로이다.
const newId = () => `x${[...crypto.getRandomValues(new Uint8Array(6))].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;

function textInput(value, label, attributes, onInput) {
  const input = make('input', { type: 'text', 'aria-label': label, autocomplete: 'off', spellcheck: 'false', ...attributes });
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

// 줄을 더하고, 순서를 바꾸고, 한꺼번에 저장하는 표. 항목과 분야가 함께 쓴다.
// read(자료): 줄 목록, makeCells(줄, 다시 그리기): 칸 목록, blank(목록): 새 줄, save(목록, 처음 목록): 서버의 대답. 그만두면 null
function createListForm({ name, read, makeCells, blank, save, teacher, reload }) {
  const form = $(`${name}-form`);
  let start = [];
  let draft = [];
  let busy = false;

  const isDirty = () => JSON.stringify(draft) !== JSON.stringify(start);
  const say = (text, isWrong = false) => {
    $(`${name}-message`).textContent = text;
    $(`${name}-message`).classList.toggle('is-wrong', isWrong);
  };

  function update() {
    say(isDirty() ? '저장하지 않은 내용이 있습니다.' : '');
    form.querySelector('[type=submit]').disabled = busy || !isDirty();
    form.querySelector('[type=reset]').disabled = busy || !isDirty();
  }

  function moveButton(index, step) {
    const button = make('button', { class: 'button', type: 'button', 'aria-label': step < 0 ? '위로' : '아래로', 'data-move': step }, icon(step < 0 ? 'up' : 'open'));
    button.disabled = !draft[index + step];
    button.addEventListener('click', () => {
      [draft[index], draft[index + step]] = [draft[index + step], draft[index]];
      draw();
      const row = $(`${name}-rows`).children[index + step];
      (row.querySelector(`[data-move="${step}"]:enabled`) ?? row.querySelector('[data-move]:enabled')).focus();
    });
    return button;
  }

  function draw() {
    $(`${name}-rows`).replaceChildren(...draft.map((item, i) => make('tr', {},
      make('td', { class: 'moves' }, moveButton(i, -1), moveButton(i, 1)),
      ...makeCells(item, {
        changed: update,
        redraw: draw,
        remove() {
          draft.splice(i, 1);
          draw();
        },
      }).map((content) => make('td', {}, ...[content].flat())))));
    nameCells($(`${name}-rows`));
    update();
  }

  $(`${name}-add`).addEventListener('click', () => {
    draft.push(blank(draft));
    draw();
    $(`${name}-rows`).lastElementChild.querySelector('input').focus();
  });
  form.addEventListener('reset', (event) => {
    event.preventDefault();
    draft = copy(start);
    draw();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !isDirty()) return;
    busy = true;
    const controls = [...form.querySelectorAll('button, input, select')].filter((control) => !control.disabled);
    for (const control of controls) control.disabled = true;
    let message = ['', false];
    try {
      say('저장하고 있습니다.');
      const reply = await save(draft, start);
      if (reply) {
        start = copy(draft);
        await reload(reply.version);
        message = ['저장했습니다. 학생이 앱을 다시 열면 바뀐 내용이 보입니다.', false];
      } else message = ['아직 저장하지 않았습니다.', false];
    } catch (error) {
      if (!error.code) console.error(error);
      message = [describeProblem(error), true];
      if (error.code === 'conflict') { // 지금 시트의 내용을 바탕으로 다시 고치게 한다.
        start = copy(draft);
        await reload(0);
      }
    } finally {
      busy = false;
      for (const control of controls) control.disabled = false;
      update();
      say(...message);
    }
  });

  return {
    isDirty,
    refresh(dictionary) {
      if (isDirty()) return; // 고치던 내용은 그대로 둔다. 저장할 때 서버가 비교한다.
      const old = $(`${name}-message`).textContent;
      start = read(dictionary);
      draft = copy(start);
      draw();
      say(old);
    },
  };
}

export function createFields({ teacher, reload }) {
  const check = (field, id, label, tools, locked = false) => {
    const input = make('input', { type: 'checkbox', 'aria-label': `${field.name || '새 항목'} ${label}` });
    input.checked = field[id];
    input.disabled = locked;
    input.addEventListener('change', () => {
      field[id] = input.checked;
      tools.changed();
    });
    return make('label', { class: 'check-cell' }, input);
  };

  function typeCell(field, tools) {
    if (!isAdded(field)) return make('span', { text: field.type });
    const select = make('select', { 'aria-label': '종류' }, ...TYPES.map((type) => make('option', { value: type, text: type })));
    select.value = field.type;
    select.addEventListener('change', () => {
      field.type = select.value;
      if (field.type === '그림 주소') field.list = field.search = false;
      if (field.type !== '선택') field.options = [];
      tools.redraw();
    });
    if (field.type !== '선택') return select;
    return [select, textInput(field.options.join(', '), '고를 말', { placeholder: '고를 말을 쉼표로 나누어 적기' }, (value) => {
      field.options = value.split(',').map((word) => word.trim()).filter(Boolean);
      tools.changed();
    })];
  }

  return createListForm({
    name: 'fields',
    teacher,
    reload,
    read: (dictionary) => copy(dictionary.fieldSettings),
    blank: () => ({
      id: newId(), name: '', type: '짧은 글', required: false, enabled: true, list: false, detail: true, book: true, search: false, options: [],
    }),
    makeCells: (field, tools) => [
      [textInput(field.name, '항목 이름', { maxlength: '20' }, (value) => {
        field.name = value;
        tools.changed();
      }), ...(field.required ? [make('span', { class: 'required', text: '필수' })] : [])],
      typeCell(field, tools),
      check(field, 'enabled', '사용', tools, field.required && field.enabled),
      check(field, 'list', '목록', tools, field.type === '그림 주소'),
      check(field, 'detail', '상세', tools),
      check(field, 'book', '책', tools),
      check(field, 'search', '검색', tools, field.type === '그림 주소'),
    ],
    save: (fields, before) => teacher.call('saveFields', { before, fields }),
  });
}

export function createCategories({ teacher, reload }) {
  let counts = new Map();
  return createListForm({
    name: 'categories',
    teacher,
    reload,
    read(dictionary) {
      counts = new Map();
      for (const { categoryCode } of dictionary.terms) counts.set(categoryCode, (counts.get(categoryCode) ?? 0) + 1);
      return dictionary.categories.map(({ code, name, color }) => ({ from: code, code, name, color }));
    },
    blank: (list) => ({ from: '', code: '', name: '', color: NEW_COLORS[list.length % NEW_COLORS.length] }),
    makeCells(category, tools) {
      const count = counts.get(category.from) ?? 0;
      const set = (id) => (value) => {
        category[id] = value;
        tools.changed();
      };
      const color = make('input', { type: 'color', 'aria-label': '색' });
      color.value = category.color;
      color.addEventListener('input', () => set('color')(color.value.toUpperCase()));
      const remove = make('button', { class: 'button', type: 'button', text: '삭제' });
      remove.disabled = category.from !== '' && count > 0;
      remove.addEventListener('click', tools.remove);
      return [
        textInput(category.code, '분야코드', { maxlength: '20', class: 'code' }, set('code')),
        textInput(category.name, '분야 이름', { maxlength: '30' }, set('name')),
        color,
        category.from ? `${count.toLocaleString('ko-KR')}개` : '',
        remove,
      ];
    },
    async save(categories, before) {
      const moved = categories.filter((c) => c.from && c.from !== c.code.trim() && counts.get(c.from));
      if (moved.length) {
        const list = make('ul', { class: 'same-list' }, ...moved.map((c) => make('li', { text: `${c.from} → ${c.code}: 용어 ${counts.get(c.from).toLocaleString('ko-KR')}개` })));
        const answer = await ask('분야코드를 바꿀까요?', ['아래 용어의 분야코드도 함께 바뀝니다.', list], [['save', '바꾸기', 'main'], ['', '취소']]);
        if (!answer) return null;
      }
      return teacher.call('saveCategories', {
        before: before.map(({ code, name, color }) => ({ code, name, color })), categories,
      });
    },
  });
}
