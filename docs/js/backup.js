// 학습 기록 파일을 만들고 읽는다. 파일에는 용어ID와 기록만 있고 용어 내용, 학교 정보, 입장 열쇠는 없다.
import { INTERVALS, RATINGS, addDays } from './review.js';
import { RECORD_KINDS, emptyRecords, trimRecent } from './records.js';

const APP = 'aviation-dictionary';
const TYPE = 'study-records';
const VERSION = 1;

export function makeBackup(records, now = Date.now()) {
  const plain = Object.fromEntries(RECORD_KINDS.map((kind) => [kind, Object.fromEntries(records[kind])]));
  return JSON.stringify({ app: APP, type: TYPE, version: VERSION, exportedAt: new Date(now).toISOString(), records: plain });
}

// ── 읽기 ──────────────────────────────────────────────────

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value) => Number.isFinite(value) && value > 0;
const isId = (id) => id.length > 0 && id.length <= 100;

function isDate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  return !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text; // 2월 30일 같은 날짜를 거른다.
}

function readCard(value) {
  if (!isObject(value)) return null;
  const { step, rating, due, at } = value;
  const right = Number.isInteger(step) && step >= 0 && step <= INTERVALS.length
    && RATINGS.includes(rating) && isDate(due) && isTime(at);
  return right ? { step, rating, due, at } : null;
}

function readQuiz(value) {
  if (!isObject(value)) return null;
  const { right, total, at } = value;
  const good = Number.isInteger(right) && Number.isInteger(total) && right >= 0 && total > 0 && right <= total && isTime(at);
  return good ? { right, total, at } : null;
}

const readTime = (value) => (isTime(value) ? value : null);
const READERS = { stars: readTime, wrong: readTime, recent: readTime, days: readTime, cards: readCard, quiz: readQuiz };
const NAMES = { days: isDate, quiz: (id) => id === 'last' }; // 나머지는 용어ID를 이름으로 쓴다.

// 파일의 글을 읽어 { records, dropped }를 돌려준다. dropped는 모양이 잘못되어 뺀 기록 수이다.
// 우리 기록 파일이 아니면 화면에 그대로 보여 줄 수 있는 말로 Error를 던진다.
export function readBackup(text) {
  let file = null;
  try {
    file = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch { /* 아래에서 함께 알린다. */ }
  if (!isObject(file) || file.app !== APP || file.type !== TYPE || !isObject(file.records)) {
    throw new Error('항공용어사전의 학습 기록 파일이 아닙니다. 기록 내보내기로 만든 파일을 골라 주세요.');
  }
  if (file.version !== VERSION) {
    throw new Error('이 앱이 읽을 수 없는 버전의 기록 파일입니다. 앱을 닫았다가 다시 열고 해 주세요.');
  }
  const records = emptyRecords();
  let dropped = 0;
  for (const kind of RECORD_KINDS) {
    const entries = isObject(file.records[kind]) ? Object.entries(file.records[kind]) : [];
    for (const [id, raw] of entries) {
      const value = READERS[kind](raw);
      if (value !== null && (NAMES[kind] ?? isId)(id)) records[kind].set(id, value);
      else dropped += 1;
    }
  }
  records.recent = trimRecent(records.recent);
  return { records, dropped };
}

// ── 합치기 ────────────────────────────────────────────────

// 두 기록을 합친다. 양쪽에 모두 있는 용어는 더 최근 기록을 남긴다. 같은 파일을 여러 번 합쳐도 결과가 같다.
export function mergeRecords(mine, other) {
  const time = (value) => value.at ?? value;
  const merged = emptyRecords();
  for (const kind of RECORD_KINDS) {
    merged[kind] = new Map(mine[kind]);
    for (const [id, value] of other[kind]) {
      const old = merged[kind].get(id);
      if (old === undefined || time(value) > time(old)) merged[kind].set(id, value);
    }
  }
  merged.recent = trimRecent(merged.recent);
  return merged;
}
