// 기기의 브라우저 안(IndexedDB)에 자료를 보관한다.
//   cache : 서버에서 받은 것. 입장 열쇠(studentKey)와 용어·학교 정보(dictionary)
//   나머지 : 학습 기록(종류는 records.js). 입장이 풀려도 지우지 않는다.
import { RECORD_KINDS, emptyRecords } from './records.js';

const DB_NAME = 'aviation-dictionary';
const DB_VERSION = 3; // 1: 별표만 있던 때, 2: 암기 기록·오답 노트·최근 본 용어·학습일 추가, 3: 퀴즈 점수 추가

const result = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = () => reject(transaction.error);
});

function openDatabase() {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const name of ['cache', ...RECORD_KINDS]) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name); // 이미 있는 자료는 그대로 둔다.
    }
  };
  return result(request);
}

// 브라우저가 저장을 막아 두었으면 창을 닫을 때까지만 기억한다.
export async function openStore() {
  try {
    return databaseStore(await openDatabase());
  } catch (error) {
    console.warn('이 브라우저에는 자료를 저장할 수 없습니다.', error);
    return memoryStore();
  }
}

function databaseStore(db) {
  db.onversionchange = () => db.close(); // 나중에 새 버전이 저장 공간을 바꿀 때 막지 않는다.

  // work가 쓴 내용은 모두 저장되거나, 하나라도 실패하면 모두 취소된다.
  async function change(name, work) {
    const transaction = db.transaction(name, 'readwrite');
    const end = finished(transaction);
    const [value] = await Promise.all([work(transaction.objectStore(name)), end]);
    return value;
  }

  async function readRecords(transaction) {
    const records = emptyRecords();
    await Promise.all(RECORD_KINDS.map(async (kind) => {
      const box = transaction.objectStore(kind);
      const [ids, values] = await Promise.all([result(box.getAllKeys()), result(box.getAll())]);
      ids.forEach((id, i) => records[kind].set(id, values[i]));
    }));
    return records;
  }

  return {
    async load() {
      const cache = db.transaction('cache').objectStore('cache');
      const [key, dictionary] = await Promise.all([result(cache.get('studentKey')), result(cache.get('dictionary'))]);
      return { key: key ?? null, dictionary: dictionary ?? null };
    },
    saveKey: (key) => change('cache', async (cache) => { cache.put(key, 'studentKey'); }),
    // 받는 사이에 다른 창에서 입장이 풀렸으면 저장하지 않는다.
    saveDictionary: (key, dictionary) => change('cache', async (cache) => {
      if (await result(cache.get('studentKey')) === key) cache.put(dictionary, 'dictionary');
    }),
    // 거절된 열쇠와 받은 자료를 지운다. 다른 창에서 이미 새 열쇠를 받았으면 지우지 않고 그 열쇠를 돌려준다.
    forget: (key) => change('cache', async (cache) => {
      const current = await result(cache.get('studentKey'));
      if (current && current !== key) return current;
      cache.clear();
      return null;
    }),
    loadRecords: () => readRecords(db.transaction(RECORD_KINDS)),
    // value가 undefined면 지운다.
    setRecord: (kind, id, value) => change(kind, async (box) => {
      if (value === undefined) box.delete(id);
      else box.put(value, id);
    }),
    // work(지금 기록)이 돌려준 기록으로 전체를 바꾼다. 읽기부터 쓰기까지 한 묶음이라 중간에 끊겨도 섞이지 않는다.
    async changeRecords(work) {
      const transaction = db.transaction(RECORD_KINDS, 'readwrite');
      const end = finished(transaction);
      const write = async () => {
        const next = work(await readRecords(transaction));
        for (const kind of RECORD_KINDS) {
          const box = transaction.objectStore(kind);
          box.clear();
          for (const [id, value] of next[kind]) box.put(value, id);
        }
        return next;
      };
      const written = write().catch((error) => {
        transaction.abort(); // 일부만 바뀐 채로 남지 않게 한다.
        throw error;
      });
      const [next] = await Promise.all([written, end]);
      return next;
    },
  };
}

// 저장할 수 없는 브라우저와 테스트에서 쓴다. 하는 일은 databaseStore와 같다.
export function memoryStore() {
  let key = null;
  let dictionary = null;
  let records = emptyRecords();
  const copy = (from) => Object.fromEntries(RECORD_KINDS.map((kind) => [kind, new Map(from[kind])]));
  return {
    load: async () => ({ key, dictionary }),
    saveKey: async (value) => { key = value; },
    saveDictionary: async (usedKey, value) => { if (usedKey === key) dictionary = value; },
    forget: async (usedKey) => {
      if (key && key !== usedKey) return key;
      key = null;
      dictionary = null;
      return null;
    },
    loadRecords: async () => copy(records),
    setRecord: async (kind, id, value) => {
      if (value === undefined) records[kind].delete(id);
      else records[kind].set(id, value);
    },
    changeRecords: async (work) => {
      records = copy(work(copy(records)));
      return copy(records);
    },
  };
}
