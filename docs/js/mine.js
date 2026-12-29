// 내 단어장 화면: 별표, 오답 노트, 최근 본 용어, 학습 현황, 기록 옮기기와 지우기
import { makeBackup, mergeRecords, readBackup } from './backup.js';
import { koreanDate } from './data.js';
import { make } from './dom.js';
import { streak } from './review.js';
import { createPrinter } from './mine-print.js';
import { createVirtualList } from './virtual-list.js';

const $ = (id) => document.getElementById(id);

const EMPTY = {
  stars: '별표한 용어가 없습니다. 찾기에서 용어를 펼쳐 별표를 눌러 보세요.',
  wrong: '오답 노트가 비어 있습니다. 퀴즈에서 틀린 용어가 여기에 모입니다.',
  recent: '최근 본 용어가 없습니다. 찾기에서 펼쳐 본 용어가 여기에 모입니다.',
};
const FILE_LIMIT = 5 * 1024 * 1024;

// onReplaced: 기록을 통째로 바꾼 뒤에 부른다. onCleared: 모두 지운 뒤에 부른다.
export function createMineScreen({ records, onReplaced, onCleared }) {
  let dictionary = null;
  let view = null;
  let incoming = null; // 고른 파일에서 읽은 기록

  const list = createVirtualList({
    scroller: $('mine-scroller'),
    box: $('mine-list'),
    coverHeight: () => 0,
    makeRow: (term) => view.row('li', term, () => list.toggle(term.id)),
    setOpen: (li, term, open) => view.setOpen(li, term, open),
  });

  const kind = () => document.querySelector('input[name="mine-kind"]:checked').value;
  const printer = createPrinter();
  // 삭제된 용어의 기록은 보여 주지 않는다.
  const termsOf = (name) => records.newest(name).map((id) => dictionary.byId.get(id)).filter(Boolean);

  function drawSummary() {
    if (!dictionary) return;
    const known = records.entries('cards').filter(([id, card]) => card.rating === 'know' && dictionary.byId.has(id));
    $('mine-streak').textContent = `${streak((date) => records.has('days', date), koreanDate())}일`;
    $('mine-known').textContent = `${known.length.toLocaleString('ko-KR')}개`;
    const quiz = records.get('quiz', 'last');
    $('mine-quiz').textContent = quiz ? `${quiz.right} / ${quiz.total}` : '없음';
    for (const place of document.querySelectorAll('[data-count]')) {
      place.textContent = termsOf(place.dataset.count).length.toLocaleString('ko-KR');
    }
  }

  function drawEmpty(terms) {
    $('mine-empty').hidden = terms.length > 0;
    $('mine-print').hidden = terms.length === 0;
  }
  $('mine-print').addEventListener('click', () => {
    const name = document.querySelector('input[name="mine-kind"]:checked + span').firstChild.data.trim();
    printer.open(dictionary, termsOf(kind()), name);
  });

  function draw() {
    if (!dictionary) return;
    drawSummary();
    const terms = termsOf(kind());
    drawEmpty(terms);
    $('mine-empty').textContent = EMPTY[kind()];
    list.show(terms);
  }

  for (const input of document.querySelectorAll('input[name="mine-kind"]')) input.addEventListener('change', draw);

  // ── 기록 내보내기 ──

  const say = (text) => { $('records-message').textContent = text; };

  $('open-records').addEventListener('click', () => {
    say('');
    $('records').showModal();
  });

  $('export-records').addEventListener('click', async () => {
    await records.reload(); // 다른 창에서 공부한 기록까지 담는다.
    const url = URL.createObjectURL(new Blob([makeBackup(records.all())], { type: 'application/json' }));
    // 한글 파일 이름은 일부 환경에서 사라져 .json까지 빠지므로 영문으로 적는다.
    const link = make('a', { href: url, download: `aviation-dictionary-records-${koreanDate()}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    say('기록 파일을 만들었습니다. 내려받은 파일을 다른 기기로 옮겨 기록 가져오기를 누르세요.');
  });

  // ── 기록 가져오기 ──

  $('import-records').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    $('import-file').value = ''; // 같은 파일을 다시 골라도 알아차리게 한다.
    if (!file) return;
    say('');
    try {
      if (file.size > FILE_LIMIT) throw new Error('파일이 너무 큽니다. 기록 내보내기로 만든 파일인지 확인해 주세요.');
      incoming = readBackup(await file.text());
    } catch (error) {
      say(error instanceof DOMException ? '파일을 읽지 못했습니다. 다시 골라 주세요.' : error.message);
      return;
    }
    const { stars, cards, wrong, days, quiz } = incoming.records;
    $('import-summary').textContent = `별표 ${stars.size}개, 암기 기록 ${cards.size}개, 오답 노트 ${wrong.size}개, 학습일 ${days.size}일${quiz.size ? ', 최근 퀴즈 점수가' : '이'} 들어 있습니다.`
      + (incoming.dropped ? ` 읽을 수 없는 기록 ${incoming.dropped}개는 뺐습니다.` : '');
    $('import').showModal();
  });

  async function importWith(work, done) {
    $('import').close();
    const { records: other } = incoming;
    incoming = null;
    try {
      await records.change((mine) => work(mine, other));
    } catch (error) {
      console.warn(error);
      say('기록을 저장하지 못했습니다. 기존 기록은 그대로입니다.');
      return;
    }
    onReplaced();
    draw();
    say(done);
  }
  $('import-merge').addEventListener('click', () => importWith(mergeRecords, '기존 기록과 합쳤습니다.'));
  $('import-replace').addEventListener('click', () => importWith((mine, other) => other, '가져온 기록으로 바꾸었습니다.'));

  // ── 모두 지우기 ──

  $('clear-records').addEventListener('click', () => $('clear').showModal());
  $('clear-yes').addEventListener('click', async () => {
    $('clear').close();
    try {
      await records.clear();
    } catch (error) {
      console.warn(error);
      say('기록을 지우지 못했습니다. 잠시 뒤 다시 해 주세요.');
      return;
    }
    onCleared();
    draw();
    say('내 기록을 모두 지웠습니다. 용어 자료는 그대로입니다.');
  });

  return {
    show(newDictionary, newView) {
      dictionary = newDictionary;
      view = newView;
      drawSummary();
      const terms = termsOf(kind());
      drawEmpty(terms);
      printer.clear();
      list.replace(terms); // 보던 자리와 펼친 줄을 그대로 둔다.
    },
    clear() {
      dictionary = null;
      view = null;
      printer.clear();
      list.show([]);
    },
    enter: draw,
    drawSummary,
  };
}
