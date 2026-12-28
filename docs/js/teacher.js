// 교사 로그인을 맡는다. 임시 열쇠와 작성 중이던 내용은 이 탭(sessionStorage)에만 둔다. 탭을 닫으면 사라진다.
import { ApiError } from './api.js';

const LOGIN = 'aviation-dictionary.teacher';
const DRAFT = 'aviation-dictionary.teacher-draft';

// 브라우저가 저장을 막아 두었으면 새로고침할 때까지만 기억한다.
function safeStorage(storage) {
  const memory = new Map();
  const tryIt = (work) => { try { return work(); } catch { return undefined; } };
  return {
    read(name) {
      const text = tryIt(() => storage().getItem(name)) ?? memory.get(name);
      return tryIt(() => JSON.parse(text)) ?? null;
    },
    write(name, value) {
      const text = JSON.stringify(value);
      memory.set(name, text);
      tryIt(() => storage().setItem(name, text));
    },
    remove(name) {
      memory.delete(name);
      tryIt(() => storage().removeItem(name));
    },
  };
}

// onExpired: 서버가 열쇠를 거절했을 때 불린다. 작성 중이던 내용은 지우지 않는다.
export function createTeacher({ api, onExpired, storage = () => globalThis.sessionStorage }) {
  const saved = safeStorage(storage);
  let login = saved.read(LOGIN); // { teacherKey, name, expiresAt }

  return {
    get login() { return login; },

    // 비밀번호는 서버에 보내기만 하고 저장하지 않는다.
    async enter(password, name) {
      const { teacherKey, name: savedName, expiresAt } = await api.login(password, name);
      login = { teacherKey, name: savedName, expiresAt };
      saved.write(LOGIN, login);
    },

    async leave() {
      const key = login?.teacherKey;
      login = null;
      saved.remove(LOGIN);
      saved.remove(DRAFT);
      if (key) await api.logout(key);
    },

    async call(action, data) {
      const used = login;
      try {
        if (!used) throw new ApiError('invalid_key', '로그인이 풀렸습니다. 다시 로그인해 주세요.');
        return await api.teacher(used.teacherKey, action, data);
      } catch (error) {
        if (error.code === 'invalid_key' && login === used) {
          login = null;
          saved.remove(LOGIN);
          onExpired();
        }
        throw error;
      }
    },

    // 작성 중이던 내용: { base: 고치기 전 용어(새 용어면 null), values: 바꾼 항목 }
    readDraft: () => saved.read(DRAFT),
    saveDraft: (draft) => saved.write(DRAFT, draft),
    forgetDraft: () => saved.remove(DRAFT),
  };
}
