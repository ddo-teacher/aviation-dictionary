// 교사 화면의 휴지통, 변경 기록, 오류 신고
import { describeProblem, sendTerm } from './admin-editor.js';
import { ask } from './ask.js';
import { make, nameCells } from './dom.js';
import { groupHistory, revertChanges } from './term-edit.js';

const $ = (id) => document.getElementById(id);
const COUNT = 300;

function createTable(name) {
  const table = $(`${name}-rows`).closest('table');
  return {
    say(text, isWrong = false) {
      $(`${name}-message`).textContent = text;
      $(`${name}-message`).classList.toggle('is-wrong', isWrong);
    },
    draw(rows) {
      $(`${name}-rows`).replaceChildren(...rows);
      nameCells($(`${name}-rows`));
      table.hidden = rows.length === 0;
    },
    lock(locked) { for (const button of table.querySelectorAll('button')) button.disabled = locked; },
  };
}

const cell = (text, className = '') => make('td', { class: className, text });

// onChanged(대답): 용어가 바뀌었을 때 목록을 고친다. onStale: 자료를 다시 받는다. getDictionary: 지금 용어 자료
export function createTrash({ teacher, onChanged }) {
  const table = createTable('trash');
  let asked = 0;

  async function show() {
    const turn = asked += 1;
    table.say('불러오고 있습니다.');
    try {
      const { items } = await teacher.call('trash');
      if (turn !== asked) return;
      table.draw(items.map((item) => {
        const button = make('button', { class: 'button', type: 'button', text: '되살리기' });
        button.addEventListener('click', () => restore(item));
        return make('tr', {}, cell(item.en, 'en'), cell(item.ko), cell(item.deletedAt.slice(0, 16)), cell(item.name), make('td', {}, button));
      }));
      table.say(items.length ? `${items.length}개` : '휴지통이 비어 있습니다.');
    } catch (error) {
      if (turn === asked) table.say(describeProblem(error), true);
    }
  }

  async function restore(item) {
    table.lock(true);
    table.say('되살리고 있습니다.');
    try {
      const reply = await teacher.call('restoreTerm', { id: item.id });
      onChanged(reply);
      await show();
      table.say(`'${item.en || item.ko}' 용어를 되살렸습니다.`);
    } catch (error) {
      table.say(describeProblem(error), true);
    } finally {
      table.lock(false);
    }
  }

  return { show };
}

export function createHistory({ teacher, getDictionary, onChanged, onStale, openTrash }) {
  const table = createTable('history');
  let term = null; // 한 용어의 기록만 볼 때 그 용어
  let count = COUNT;
  let asked = 0;

  const nameOf = (id, group) => {
    if (!id) return ''; // 가져오기나 설정처럼 용어 하나의 일이 아닌 기록
    const found = getDictionary().byId.get(id);
    if (found) return [found.en, found.ko].filter(Boolean).join(' · ');
    return group.changes[0].before || group.changes[0].after || '';
  };

  function changeText(group) {
    const box = make('td', { class: 'changes' });
    for (const change of group.changes) {
      if (!change.title) { // 추가, 삭제, 복구
        box.append(make('p', { text: change.after || change.before }));
        continue;
      }
      box.append(make('dl', {},
        make('dt', { text: change.title }),
        make('dd', {}, make('del', { text: change.before || '(비어 있음)' }), make('span', { class: 'arrow', text: ' → ' }), make('ins', { text: change.after || '(비어 있음)' }))));
    }
    return box;
  }

  function actionFor(group) {
    const exists = getDictionary().byId.has(group.termId);
    const button = (text, work) => {
      const element = make('button', { class: 'button', type: 'button', text });
      element.addEventListener('click', work);
      return element;
    };
    if (group.work === '삭제') return exists ? '' : button('휴지통 열기', openTrash);
    if (!group.changes.some((c) => c.field)) return '';
    return exists ? button('되돌리기', () => revert(group)) : make('span', { class: 'note', text: '지금은 없는 용어' });
  }

  async function show(newTerm = term) {
    if (newTerm !== term) count = COUNT;
    term = newTerm;
    const turn = asked += 1;
    $('history-title').textContent = term ? `변경 기록: ${[term.en, term.ko].filter(Boolean).join(' · ')}` : '변경 기록';
    $('history-all').hidden = !term;
    table.say('불러오고 있습니다.');
    try {
      const { items, more } = await teacher.call('history', { count, ...(term && { termId: term.id }) });
      if (turn !== asked) return;
      table.draw(groupHistory(items).map((group) => make('tr', {},
        cell(group.time.slice(0, 16)), cell(group.name), cell(group.work),
        make('td', {}, make('b', { text: nameOf(group.termId, group) }), make('span', { class: 'note', text: ` ${group.termId}` })),
        changeText(group), make('td', {}, actionFor(group)))));
      $('history-more').hidden = !more;
      table.say(items.length ? '' : '아직 기록이 없습니다.');
    } catch (error) {
      if (turn === asked) table.say(describeProblem(error), true);
    }
  }

  async function revert(group) {
    const now = getDictionary().byId.get(group.termId);
    const changes = now ? revertChanges(group, now) : [];
    if (!changes.length) {
      table.say('지금 내용이 이미 그때의 이전 내용과 같습니다.');
      return;
    }
    const compare = make('table', { class: 'compare' },
      make('thead', {}, make('tr', {}, make('th', { text: '항목' }), make('th', { text: '지금 내용' }), make('th', { text: '되돌린 뒤' }))),
      make('tbody', {}, ...changes.map((c) => make('tr', {}, make('th', { text: c.title }),
        cell(c.now || '(비어 있음)'), cell(c.next || '(비어 있음)')))));
    if (!await ask('이전 내용으로 되돌릴까요?', [compare], [['revert', '되돌리기', 'main'], ['', '취소']])) return;

    table.lock(true);
    table.say('되돌리고 있습니다.');
    try {
      const reply = await sendTerm(teacher, {
        id: now.id, revision: now.revision, before: now, revert: true,
        values: Object.fromEntries(changes.map((c) => [c.id, c.next])),
      });
      if (!reply) {
        table.say('되돌리지 않았습니다.');
        return;
      }
      onChanged(reply);
      await show();
      table.say('되돌렸습니다.');
    } catch (error) {
      if (error.code === 'conflict') {
        table.say('그 사이에 다른 사람이 고쳤습니다. 새 내용을 불러왔으니 확인하고 다시 눌러 주세요.', true);
        onStale();
      } else table.say(describeProblem(error), true);
    } finally {
      table.lock(false);
    }
  }

  $('history-all').addEventListener('click', () => show(null));
  $('history-more').addEventListener('click', () => {
    count += COUNT;
    show();
  });

  return { show };
}

// openTerm(용어): 용어 관리 화면에서 그 용어를 연다.
export function createReports({ teacher, getDictionary, openTerm }) {
  const table = createTable('reports');
  let asked = 0;

  async function show() {
    const turn = asked += 1;
    table.say('불러오고 있습니다.');
    try {
      const { items, total } = await teacher.call('reports', { all: $('reports-all').checked });
      if (turn !== asked) return;
      table.draw(items.map(drawRow));
      if (!total) table.say($('reports-all').checked ? '받은 신고가 없습니다.' : '처리할 신고가 없습니다.');
      else table.say(total > items.length ? `${total}건 중 최근 ${items.length}건` : `${total}건`);
    } catch (error) {
      if (turn === asked) table.say(describeProblem(error), true);
    }
  }

  function drawRow(item) {
    const term = getDictionary().byId.get(item.termId);
    const mark = make('button', { class: 'button', type: 'button', text: item.done ? '처리 전으로' : '처리 완료' });
    mark.addEventListener('click', () => markDone(item));
    const work = make('td', {}, mark);
    if (term) {
      const open = make('button', { class: 'button', type: 'button', text: '용어 열기' });
      open.addEventListener('click', () => openTerm(term));
      work.prepend(open, ' ');
    }
    return make('tr', {}, cell(item.time.slice(0, 16)),
      make('td', {}, make('b', { text: term ? [term.en, term.ko].filter(Boolean).join(' · ') : item.en }),
        make('span', { class: 'note', text: term ? ` ${item.termId}` : ' 지금은 없는 용어' })),
      cell(item.text, 'report-text'), cell(item.status || '처리 전'), work);
  }

  async function markDone({ row, time, termId, text, done }) {
    table.lock(true);
    try {
      await teacher.call('markReport', { row, time, termId, text, done: !done });
      await show();
    } catch (error) {
      if (error.code === 'not_found') await show();
      table.say(describeProblem(error), true);
    } finally {
      table.lock(false);
    }
  }

  $('reports-all').addEventListener('change', show);
  return { show };
}
