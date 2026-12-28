// Loader가 서버 코드를 받아 실행할 수 있는지, 구글 서비스를 흉내 내어 검사한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('서버 업데이트를 누르면 Server.gs를 저장하고 버전을 알려 준다', () => {
  const serverCode = read('server/Server.gs');
  const props = new Map([['CODE_URL', 'https://example.com/Server.gs']]);
  const messages = [];
  let saved;
  const google = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => props.get(key) ?? null,
        setProperty: (key, value) => props.set(key, value),
      }),
    },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => serverCode }) },
    DriveApp: { createFile: (name, code) => { saved = code; return { getId: () => 'file-1' }; } },
    CacheService: { getScriptCache: () => ({ remove() {} }) },
    SpreadsheetApp: { getActive: () => ({ toast: (message) => messages.push(message) }) },
  };
  const updateServer = new Function(...Object.keys(google), `${read('loader/Loader.gs')}\nreturn updateServer;`)(
    ...Object.values(google),
  );

  updateServer();

  assert.equal(saved, serverCode);
  assert.equal(props.get('SERVER_FILE_ID'), 'file-1');
  assert.match(messages[0], /^서버 버전 \d+\.\d+\.\d+ 적용 완료$/);
});
