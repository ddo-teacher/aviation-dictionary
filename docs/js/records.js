// 학습 기록. 이 기기에만 저장하고 서버로 보내지 않는다. 용어ID를 이름으로 쓴다.
//   stars  : 별표한 용어 → 누른 시각
//   cards  : 암기 기록(모양은 review.js)
//   wrong  : 오답 노트. 퀴즈에서 틀린 용어 → 틀린 시각
//   recent : 최근 본 용어 → 본 시각
//   days   : 공부한 날짜(한국 시간) → 그날 처음 공부한 시각
//   quiz   : 최근 퀴즈 점수. 'last' 하나만 둔다 → { right, total, at }
// 용어가 삭제되어도 기록은 남겨 둔다(휴지통에서 복구할 수 있으므로). 화면에서는 있는 용어만 보여 준다.
import { koreanDate } from './data.js';

export const RECORD_KINDS = ['stars', 'cards', 'wrong', 'recent', 'days', 'quiz'];
const RECENT_LIMIT = 100;

export const emptyRecords = () => Object.fromEntries(RECORD_KINDS.map((kind) => [kind, new Map()]));

const newestFirst = (map) => [...map].sort((a, b) => b[1] - a[1]);

export const trimRecent = (recent) => new Map(newestFirst(recent).slice(0, RECENT_LIMIT));

export async function openRecords(store) {
  let records = emptyRecords();
  let changes = 0;

  // 화면에는 바로 반영하고 저장은 뒤에서 한다.
  function set(kind, id, value) {
    changes += 1;
    records[kind].set(id, value);
    store.setRecord(kind, id, value).catch(console.warn);
  }
  function remove(kind, id) {
    changes += 1;
    records[kind].delete(id);
    store.setRecord(kind, id, undefined).catch(console.warn);
  }

  function studied(at) {
    const today = koreanDate(at);
    if (!records.days.has(today)) set('days', today, at);
  }

  // 다른 창에서 바꾼 기록까지 다시 읽는다. 읽는 사이에 여기서 바꾼 것이 있으면 그대로 둔다.
  async function reload() {
    const before = changes;
    try {
      const fresh = await store.loadRecords();
      if (before === changes) records = fresh;
    } catch (error) {
      console.warn(error);
    }
  }

  // 전체를 한꺼번에 바꾼다. 저장에 실패하면 아무것도 바꾸지 않고 오류를 던진다.
  async function change(work) {
    const fresh = await store.changeRecords(work);
    changes += 1;
    records = fresh;
  }

  await reload();
  return {
    has: (kind, id) => records[kind].has(id),
    get: (kind, id) => records[kind].get(id) ?? null,
    entries: (kind) => [...records[kind]],
    newest: (kind) => newestFirst(records[kind]).map(([id]) => id),
    toggleStar(id) {
      if (records.stars.has(id)) remove('stars', id);
      else set('stars', id, Date.now());
    },
    addRecent(id) {
      set('recent', id, Date.now());
      const kept = trimRecent(records.recent);
      for (const old of [...records.recent.keys()]) if (!kept.has(old)) remove('recent', old);
    },
    // 카드 하나를 마쳤다. 오늘을 공부한 날로 적는다.
    saveCard(id, card) {
      set('cards', id, card);
      studied(card.at);
    },
    // 퀴즈 한 문제에 답했다. 틀린 용어는 오답 노트에 넣고, 오늘을 공부한 날로 적는다.
    addAnswer(id, right, now = Date.now()) {
      if (!right) set('wrong', id, now);
      studied(now);
    },
    saveQuiz: (right, total, now = Date.now()) => set('quiz', 'last', { right, total, at: now }),
    all: () => records,
    reload,
    change,
    clear: () => change(emptyRecords),
  };
}
