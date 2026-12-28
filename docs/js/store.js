// 기기의 브라우저 안(IndexedDB)에 자료를 보관한다.
//   cache : 서버에서 받은 것. 입장 열쇠(studentKey)와 용어·학교 정보(dictionary)
//   stars : 학습 기록 중 별표. 용어ID를 이름으로 쓴다. 입장이 풀려도 지우지 않는다.

const DB_NAME = 'aviation-dictionary';
const DB_VERSION = 1;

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
    request.result.createObjectStore('cache');
    request.result.createObjectStore('stars');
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
    stars: () => result(db.transaction('stars').objectStore('stars').getAllKeys()),
    setStar: (id, on) => change('stars', async (stars) => {
      if (on) stars.put(Date.now(), id);
      else stars.delete(id);
    }),
  };
}

// 저장할 수 없는 브라우저와 테스트에서 쓴다. 하는 일은 databaseStore와 같다.
export function memoryStore() {
  let key = null;
  let dictionary = null;
  const stars = new Set();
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
    stars: async () => [...stars],
    setStar: async (id, on) => { if (on) stars.add(id); else stars.delete(id); },
  };
}
