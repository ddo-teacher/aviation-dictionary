// 입장과 자료 갱신을 맡는다. 화면은 view로 넘겨받은 네 가지 함수로만 바꾼다.
//   askCode(rejected)        입장 화면을 보여 준다. rejected면 쓰던 열쇠가 거절된 것이다.
//   showLoading()            처음 받는 중
//   showDictionary(saved)    자료를 보여 준다.
//   showProblem(error, has)  갱신 실패를 알린다. error가 null이면 안내를 지운다. has면 보여 줄 자료가 있다.
import { ApiError } from './api.js';

export function createSession({ api, store, view }) {
  let key = null;
  let saved = null;
  let working = null;

  async function open() {
    try {
      ({ key, dictionary: saved } = await store.load());
    } catch (error) {
      console.warn(error); // 저장된 자료를 못 읽으면 처음 온 기기처럼 시작한다.
    }
    if (!key) {
      view.askCode(false);
      return;
    }
    if (saved) view.showDictionary(saved);
    else view.showLoading();
    await refresh();
  }

  // 코드는 서버에 보내기만 하고 저장하지 않는다. 틀리면 ApiError를 던진다.
  async function enter(code) {
    const { studentKey } = await api.enter(code);
    key = studentKey;
    await store.saveKey(key).catch(console.warn);
    view.showLoading();
    await working?.catch(() => {}); // 이전 열쇠로 하던 확인이 남아 있으면 끝나기를 기다린다.
    await refresh();
  }

  // 여러 번 불러도 한 번에 하나만 일한다.
  function refresh() {
    working ??= update().finally(() => { working = null; });
    return working;
  }

  async function update() {
    const usedKey = key;
    if (!usedKey) return;
    try {
      const latest = saved && (await api.dataVersion(usedKey)).version;
      if (key !== usedKey) return; // 확인하는 사이에 로그아웃했다.
      if (!saved || latest !== saved.version) {
        const fresh = await download(api, usedKey);
        if (key !== usedKey) return; // 받는 사이에 입장이 풀렸다.
        saved = fresh;
        await store.saveDictionary(usedKey, fresh).catch(console.warn);
        if (key !== usedKey) return;
        view.showDictionary(fresh);
      }
      view.showProblem(null, true);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === 'invalid_key') await reject(usedKey);
      else if (key === usedKey) view.showProblem(error, Boolean(saved)); // 저장된 자료는 그대로 둔다.
    }
  }

  // 서버가 열쇠를 거절했을 때만 자료를 지운다. 별표 같은 학습 기록은 남는다.
  async function reject(usedKey) {
    if (key !== usedKey) return;
    key = await store.forget(usedKey).catch(() => null);
    if (key) {
      await update();
      return;
    }
    saved = null;
    view.askCode(true);
  }

  // 이 기기의 입장 열쇠와 받은 자료를 지운다. 학습 기록은 남는다. 지우지 못하면 오류를 던지고 입장한 채로 둔다.
  async function leave() {
    let rest = key;
    while (rest) rest = await store.forget(rest); // 다른 창에서 새 열쇠를 받았으면 그것도 지운다.
    key = null;
    saved = null;
    view.askCode(false);
  }

  async function report(termId, text) {
    const usedKey = key;
    try {
      await api.report(usedKey, termId, text);
    } catch (error) {
      if (error.code === 'invalid_key') await reject(usedKey);
      throw error;
    }
  }

  return { open, enter, refresh, report, leave };
}

// 설정과 용어를 함께 받는다. 받는 사이에 자료가 바뀌어 버전이 다르면 한 번 더 받는다.
async function download(api, key) {
  let [config, terms] = await Promise.all([api.config(key), api.terms(key)]);
  if (config.version !== terms.version) [config, terms] = await Promise.all([api.config(key), api.terms(key)]);
  const right = Array.isArray(config.fields) && Array.isArray(config.categories)
    && Array.isArray(terms.fields) && terms.fields.includes('id') && Array.isArray(terms.rows);
  if (!right) throw new ApiError('bad_reply', '서버가 보낸 용어 자료가 올바르지 않습니다.');
  return {
    // 그래도 다르면 작은 번호를 적어, 다음에 확인할 때 다시 받게 한다.
    version: Math.min(config.version, terms.version),
    school: config.school ?? {},
    fields: config.fields,
    categories: config.categories,
    terms: { fields: terms.fields, rows: terms.rows },
  };
}
