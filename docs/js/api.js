// 서버(Apps Script)에 요청을 보낸다. 보내는 형식은 server/Server.gs 맨 위에 적혀 있다.

const SHORT_WAIT = 30000;
const LONG_WAIT = 90000; // 용어가 많으면 서버가 처음 묶음을 만드는 데 시간이 걸린다.

// code: 서버가 알려 준 이름이거나 offline(연결 안 됨), timeout(대답이 늦음), bad_reply(알 수 없는 대답)
// reply: 서버의 대답 전체. 저장이 거절된 까닭처럼 더 자세한 내용이 들어 있다.
export class ApiError extends Error {
  constructor(code, message, retryAfter = 0, reply = {}) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
    this.reply = reply;
  }
}

export function createApi(url, send = (...args) => fetch(...args)) {
  async function post(request, wait = SHORT_WAIT) {
    const stopper = new AbortController();
    const timer = setTimeout(() => stopper.abort(), wait);
    let text;
    try {
      const response = await send(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(request), // 열쇠와 코드는 주소가 아니라 본문에만 넣는다.
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: stopper.signal,
      });
      text = await response.text();
    } catch {
      if (stopper.signal.aborted) throw new ApiError('timeout', '서버의 대답이 늦어지고 있습니다. 잠시 뒤 다시 해 주세요.');
      throw new ApiError('offline', '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
    } finally {
      clearTimeout(timer);
    }

    let reply = null;
    try {
      reply = JSON.parse(text);
    } catch { /* 구글이 안내 화면을 대신 보낸 경우. 아래에서 함께 처리한다. */ }
    if (reply?.ok === true) return reply;
    if (typeof reply?.error === 'string') throw new ApiError(reply.error, String(reply.message ?? ''), reply.retryAfter, reply);
    throw new ApiError('bad_reply', '서버가 알 수 없는 대답을 보냈습니다. 잠시 뒤 다시 해 주세요.');
  }

  return {
    enter: (code) => post({ action: 'enter', code }),
    dataVersion: (studentKey) => post({ action: 'dataVersion', studentKey }),
    config: (studentKey) => post({ action: 'config', studentKey }, LONG_WAIT),
    terms: (studentKey) => post({ action: 'terms', studentKey }, LONG_WAIT),
    report: (studentKey, termId, text) => post({ action: 'report', studentKey, termId, text }),
    login: (password, name) => post({ action: 'login', password, name }),
    logout: (teacherKey) => post({ action: 'logout', teacherKey }),
    // 교사 기능. action과 data의 모양은 server/Server.gs 맨 위에 적혀 있다.
    teacher: (teacherKey, action, data = {}) => post({ ...data, action, teacherKey }, LONG_WAIT),
  };
}
