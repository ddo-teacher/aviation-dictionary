// 서비스 워커(docs/sw.js)와 새 버전 안내, 홈 화면 안내를 검사한다.
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { deviceOf, guidesFor, isInsideApp } from '../docs/js/install.js';
import { startUpdates } from '../docs/js/update.js';
import { VERSION } from '../docs/js/version.js';
import { DOCS, findFiles, makeList, makeTeacherPages, writtenList } from '../tools/offline-files.js';
import { ALLOWED_ICONS } from './helpers/repo-check.js';

const SITE = 'https://example.github.io/aviation-dictionary/';
const API = 'https://script.example.com/macros/s/test/exec';
const WORKER_CODE = readFileSync(join(DOCS, 'sw.js'), 'utf8');

test('sw.js의 파일 목록이 지금 파일과 같다', () => {
  assert.equal(writtenList(), makeList(), 'docs/의 파일을 고친 뒤에는 `npm run offline`을 실행해 주세요.');
});

test('교사 화면은 부르는 파일마다 지금 내용의 지문을 붙여 예전 파일이 섞이지 않는다', () => {
  for (const [page, text] of Object.entries(makeTeacherPages())) {
    const written = readFileSync(join(DOCS, page), 'utf8');
    assert.equal(written, text, 'docs/의 파일을 고친 뒤에는 `npm run offline`을 실행해 주세요.');
    for (const [, link] of written.matchAll(/(?:href|src)="((?:css|js)\/[^"]+|preview[^"]+)"/g)) assert.match(link, /\?v=[0-9a-f]{16}$/, link);
    const { imports } = JSON.parse(written.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
    for (const path of findFiles(page).filter((file) => file.endsWith('.js'))) {
      assert.equal(imports[`./${path}`], `./${path}?v=${hashOf(readFileSync(join(DOCS, path)))}`, path);
    }
  }
});

test('학생 화면과 A4 출력에 쓰는 파일이 모두 들어 있고, 교사 화면은 없다', () => {
  const files = findFiles();
  for (const path of ['index.html', 'js/student.js', 'js/cards.js', 'js/quiz.js', 'js/mine-print.js', 'js/book-pages.js', 'js/book-plan.js',
    'vendor/qrcode.js', 'css/book.css',
    'fonts/Pretendard-Regular.subset.woff2', 'fonts/Pretendard-Bold.subset.woff2']) assert.ok(files.includes(path), path);
  assert.deepEqual(files.filter((path) => /admin|preview|config|sw\.js|teacher/.test(path)), []);
  for (const path of files) assert.ok(existsSync(join(DOCS, path)), `${path} 파일이 없습니다.`);
});

test('앱 이름은 항공용어사전이고, 아이콘은 허용한 그림뿐이다', () => {
  const manifest = JSON.parse(readFileSync(join(DOCS, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, '항공용어사전');
  assert.equal(manifest.short_name, '항공용어사전');
  assert.equal(manifest.display, 'standalone');
  for (const { src, sizes } of manifest.icons) {
    assert.ok(ALLOWED_ICONS.includes(`docs/${src}`), src);
    const png = readFileSync(join(DOCS, src));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
  }
  assert.equal(JSON.parse(readFileSync(join(DOCS, '..', 'package.json'), 'utf8')).version, VERSION);
});

// ── 서비스 워커 ───────────────────────────────────────────

const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// 브라우저 하나를 흉내 낸다. site는 GitHub에 있는 파일, boxes는 기기에 저장된 캐시이다.
function createBrowser() {
  const site = { 'index.html': '첫 화면', 'js/a.js': '코드 1', 'fonts/f.woff2': '글꼴', 'config.js': "export const API_URL = '1';" };
  const boxes = new Map();
  const asked = [];
  const browser = { site, boxes, asked, online: true };
  const caches = {
    keys: async () => [...boxes.keys()],
    delete: async (name) => boxes.delete(name),
    open: async (name) => {
      if (!boxes.has(name)) boxes.set(name, new Map());
      const box = boxes.get(name);
      return { match: async (url) => box.get(url)?.clone(), put: async (url, response) => { box.set(url, response); } };
    },
  };
  const fetch = async (request) => {
    const url = typeof request === 'string' ? request : request.url;
    asked.push(url);
    if (!browser.online) throw new TypeError('연결 안 됨');
    const path = url.slice(SITE.length);
    return path in site ? new Response(site[path], { headers: { 'Content-Type': 'text/plain' } }) : new Response('', { status: 404 });
  };

  // files를 저장하는 서비스 워커를 만든다. 실제 sw.js에서 목록만 바꾼다.
  browser.worker = (release, files) => {
    const code = WORKER_CODE.replace(/const RELEASE = .*/, `const RELEASE = '${release}';`).replace(/const FILES = \{[\s\S]*?\n\};/, `const FILES = ${JSON.stringify(files)};`);
    const listeners = {};
    const state = { skipped: false, page: `${SITE}` };
    const self = {
      location: { href: `${SITE}sw.js` },
      addEventListener: (name, work) => { listeners[name] = work; },
      skipWaiting: async () => { state.skipped = true; },
      clients: { claim: async () => {}, get: async () => ({ url: state.page }) },
    };
    vm.runInNewContext(code, { self, caches, fetch, crypto: webcrypto, Response, URL, Uint8Array });
    const send = async (name, extra = {}) => {
      const waits = [];
      let answer;
      listeners[name]({ ...extra, waitUntil: (work) => waits.push(work), respondWith: (reply) => { answer = reply; } });
      const reply = await answer;
      await Promise.all(waits);
      return reply;
    };
    return {
      state, send,
      open: (url, { method = 'GET', mode = 'cors' } = {}) => send('fetch', { clientId: '1', request: { url, method, mode } }),
    };
  };
  browser.files = () => Object.fromEntries(Object.entries(site).filter(([path]) => path !== 'config.js').map(([path, text]) => [path, hashOf(text)]));
  browser.saved = () => [...boxes.values()].flatMap((box) => [...box.keys()]);
  return browser;
}

test('저장한 뒤에는 인터넷이 없어도 화면 파일을 꺼내 준다', async () => {
  const browser = createBrowser();
  const worker = browser.worker('v1', browser.files());
  await worker.send('install');
  browser.online = false;
  assert.equal(await (await worker.open(SITE, { mode: 'navigate' })).text(), '첫 화면');
  assert.equal(await (await worker.open(`${SITE}index.html?utm=1`, { mode: 'navigate' })).text(), '첫 화면');
  assert.equal(await (await worker.open(`${SITE}js/a.js`)).text(), '코드 1');
  assert.match(await (await worker.open(`${SITE}config.js`)).text(), /'1'/);
});

test('서버 요청과 목록에 없는 주소는 건드리지 않고, 저장하는 것은 화면 파일뿐이다', async () => {
  const browser = createBrowser();
  const worker = browser.worker('v1', browser.files());
  await worker.send('install');
  assert.equal(await worker.open(API, { method: 'POST' }), undefined);
  assert.equal(await worker.open(API), undefined);
  assert.equal(await worker.open('https://images.example.com/a.png'), undefined);
  assert.equal(await worker.open(`${SITE}admin.html`, { mode: 'navigate' }), undefined);
  assert.equal(await worker.open(`${SITE}constructor`), undefined);
  assert.deepEqual(browser.saved().sort(), ['config.js', 'fonts/f.woff2', 'index.html', 'js/a.js'].map((path) => SITE + path));
});

test('교사 화면은 학생 화면과 같은 파일도 늘 새로 받는다', async () => {
  const browser = createBrowser();
  const worker = browser.worker('v1', browser.files());
  await worker.send('install');
  browser.site['js/a.js'] = '코드 2';
  for (const page of ['admin.html', 'preview.html']) {
    worker.state.page = SITE + page;
    assert.equal(await (await worker.open(`${SITE}js/a.js`)).text(), '코드 2', page);
  }
  worker.state.page = SITE;
  assert.equal(await (await worker.open(`${SITE}js/a.js`)).text(), '코드 1');
});

test('새 파일과 옛 파일이 섞여 오면 저장하지 않고, 이전 버전을 그대로 쓴다', async () => {
  const browser = createBrowser();
  const old = browser.worker('v1', browser.files());
  await old.send('install');
  const mixed = browser.worker('v2', { ...browser.files(), 'js/a.js': hashOf('코드 2') });
  await assert.rejects(mixed.send('install'), /이 버전의 것이 아닙니다/);
  assert.deepEqual([...browser.boxes.keys()], ['aviation-dictionary-v1']);
});

test('새 버전은 버튼을 눌러야 바뀌고, 바뀐 파일만 받으며, 다른 캐시는 지우지 않는다', async () => {
  const browser = createBrowser();
  await browser.worker('v1', browser.files()).send('install');
  browser.boxes.set('other-app', new Map());
  browser.site['js/a.js'] = '코드 2';
  browser.asked.length = 0;
  const worker = browser.worker('v2', browser.files());
  await worker.send('install');
  assert.deepEqual(browser.asked.sort(), [`${SITE}config.js`, `${SITE}js/a.js`]);
  assert.equal(worker.state.skipped, false);
  await worker.send('message', { data: 'use-now' });
  assert.equal(worker.state.skipped, true);
  await worker.send('activate');
  assert.deepEqual([...browser.boxes.keys()].sort(), ['aviation-dictionary-v2', 'other-app']);
  assert.equal(await (await worker.open(`${SITE}js/a.js`)).text(), '코드 2');
});

test('config.js의 서버 주소를 바꾸면 다음에 열 때 새 주소를 쓴다', async () => {
  const browser = createBrowser();
  const worker = browser.worker('v1', browser.files());
  await worker.send('install');
  browser.site['config.js'] = "export const API_URL = '2';";
  assert.match(await (await worker.open(`${SITE}config.js`)).text(), /'1'/);
  assert.match(await (await worker.open(`${SITE}config.js`)).text(), /'2'/);
  browser.site['config.js'] = '<html>로그인하세요</html>'; // 공용 와이파이의 안내 화면
  await worker.open(`${SITE}config.js`);
  assert.match(await (await worker.open(`${SITE}config.js`)).text(), /'2'/);
});

// ── 새 버전 안내 ──────────────────────────────────────────

function createPage({ controller = null, waiting = null, active = null } = {}) {
  const page = Object.assign(new EventTarget(), {
    reloads: 0, ready: 0, document: { readyState: 'complete' }, location: { reload: () => { page.reloads += 1; } }, setTimeout() {},
  });
  const registration = Object.assign(new EventTarget(), { waiting, active, installing: null, update: async () => {} });
  const workers = Object.assign(new EventTarget(), { controller, register: async () => registration });
  const updates = startUpdates({ onReady: () => { page.ready += 1; }, workers, page });
  return { page, registration, workers, updates };
}
const newWorker = () => Object.assign(new EventTarget(), { state: 'installing', sent: [], postMessage(text) { this.sent.push(text); } });
const tick = () => new Promise((resolve) => { setTimeout(resolve); });

test('처음 저장한 것은 새 버전이라고 알리지 않는다', async () => {
  const { page, registration, workers } = createPage();
  await tick();
  registration.installing = newWorker();
  registration.dispatchEvent(new Event('updatefound'));
  registration.installing.state = 'installed';
  registration.installing.dispatchEvent(new Event('statechange'));
  workers.dispatchEvent(new Event('controllerchange'));
  assert.deepEqual([page.ready, page.reloads], [0, 0]);
});

test('새 버전이 오면 알리기만 하고, 버튼을 눌러야 새로고침한다', async () => {
  const { page, registration, workers, updates } = createPage({ controller: {}, active: {} });
  await tick();
  const worker = newWorker();
  registration.installing = worker;
  registration.dispatchEvent(new Event('updatefound'));
  worker.state = 'installed';
  registration.waiting = worker;
  worker.dispatchEvent(new Event('statechange'));
  assert.deepEqual([page.ready, page.reloads], [1, 0]);
  updates.useNow();
  assert.deepEqual(worker.sent, ['use-now']);
  assert.equal(page.reloads, 0); // 새 버전이 켜진 뒤에 새로고침한다.
  workers.dispatchEvent(new Event('controllerchange'));
  assert.equal(page.reloads, 1);
});

test('다른 창에서 새 버전으로 바꾸어도 이 창은 스스로 새로고침하지 않는다', async () => {
  const { page, workers, updates } = createPage({ controller: {}, active: {} });
  await tick();
  workers.dispatchEvent(new Event('controllerchange'));
  assert.deepEqual([page.ready, page.reloads], [1, 0]);
  updates.useNow();
  assert.equal(page.reloads, 1);
});

// ── 홈 화면 안내 ──────────────────────────────────────────

test('기기에 맞는 안내를 고르고, 아이폰에는 기록이 따로 저장된다고 알린다', () => {
  const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1' };
  const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5 };
  const galaxy = { userAgent: 'Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-S921N) SamsungBrowser/27.0 Chrome/125 Mobile' };
  const chrome = { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Mobile Safari/537.36' };
  const pc = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36', maxTouchPoints: 10 };
  assert.deepEqual([iphone, ipad, galaxy, chrome, pc].map(deviceOf), ['iphone', 'iphone', 'galaxy', 'android', 'pc']);
  assert.match(guidesFor(iphone)[0].notes.join(' '), /사파리는 기록을 따로 저장/);
  assert.equal(guidesFor(pc).length, 3);
  assert.ok(isInsideApp(`${iphone.userAgent} KAKAOTALK 11.0`));
  assert.ok(![iphone, ipad, galaxy, chrome, pc].some(({ userAgent }) => isInsideApp(userAgent)));
});
