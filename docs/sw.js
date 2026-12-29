// 서비스 워커. 화면을 그리는 파일을 기기에 저장해, 인터넷이 없어도 학생 화면이 열리게 한다.
//   - 저장하는 것은 아래 FILES와 config.js뿐이다. 모두 GitHub에 공개된 파일이다.
//   - 서버 응답, 학교명, 로고, 용어는 저장하지 않는다. 그 자료는 IndexedDB(js/store.js)에만 있다.
//   - 교사 화면(admin.html)은 늘 최신 파일을 써야 하므로 돕지 않는다.

const PREFIX = 'aviation-dictionary-';
// 여기부터는 `npm run offline`이 적는다. 손으로 고치지 않는다.
const RELEASE = 'db4275fa0c32c472';
const FILES = {
  'css/book.css': 'f0ed23b16258e73b',
  'css/common.css': 'cdbcbbd909957860',
  'css/student.css': 'a293dd6aa78802f1',
  'fonts/B612-Bold.woff2': '3317f77b97f3e0c8',
  'fonts/B612Mono-Regular.woff2': '69e9fcc49ef983f6',
  'fonts/Pretendard-Bold.subset.woff2': '78eb71c33101ee7d',
  'fonts/Pretendard-Regular.subset.woff2': '01dd73155fdfab7c',
  'icons/app-180.png': '5194e4384686fbfb',
  'icons/app-192.png': '9b47e23a4b29e7c8',
  'icons/app-512.png': '0a0c3c80761b94df',
  'icons/app.svg': 'd47b6d31aac68774',
  'index.html': '6bef48239afb3ef4',
  'js/api.js': '05134782ea28312b',
  'js/backup.js': 'd540727a9aa008ea',
  'js/book-pages.js': '5bcc5cb646ebf5fa',
  'js/book-plan.js': 'b1807b5dca29250c',
  'js/cards.js': 'ff033afdd498eeaf',
  'js/data.js': '09b1c54fce46c50f',
  'js/dom.js': '9d6ba155fbdf0bc8',
  'js/find.js': '554a6b69a34c88f0',
  'js/install.js': '44659ca8fc98a776',
  'js/mine-print.js': '2fe3fbdc73f61c08',
  'js/mine.js': '4267bbcac0d74911',
  'js/questions.js': '9c1289ec813f0913',
  'js/quiz.js': '42873f3a4c345b9f',
  'js/records.js': '5ffea9c0f29a32f6',
  'js/review.js': 'b732c237b5253ee4',
  'js/row-positions.js': '64ba2260b8bbe47e',
  'js/sample-data.js': '3607766ed884fb14',
  'js/search.js': 'bcdfa5b89b8c8ca6',
  'js/session.js': '6651c1b5cf3c1067',
  'js/settings.js': '311fb6e9e32a1057',
  'js/speech.js': 'da22064026d30222',
  'js/store.js': '277a4f1540b5223f',
  'js/student.js': '513f0d1701a73401',
  'js/term-view.js': '9fc0a0942ec2e77e',
  'js/update.js': '4db202e65c991f0d',
  'js/version.js': 'a50d824cca0ac688',
  'js/virtual-list.js': 'b3eed3dea38cd1bf',
  'manifest.webmanifest': '3355f8b0c4731284',
  'vendor/qrcode.js': 'ea91d7118a539528',
};
// 여기까지

const CACHE = PREFIX + RELEASE;
const CONFIG = 'config.js'; // GitHub에서 손으로 고치는 파일이라 지문을 적지 않는다.
const TEACHER_PAGE = /\/(admin|preview)\.html$/;
const SCOPE = new URL('./', self.location.href);
const urlOf = (path) => new URL(path, SCOPE).href;

// ── 저장하기 ──────────────────────────────────────────────

// 내용을 줄여 만든 지문. 앞 16글자만 비교한다.
async function hashOf(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const copyOf = (bytes, response) => new Response(bytes, { headers: { 'Content-Type': response.headers.get('Content-Type') ?? '' } });

async function download(path) {
  const response = await fetch(urlOf(path), { cache: 'no-cache', credentials: 'omit' }); // 바뀌지 않은 파일은 다시 받지 않는다.
  if (!response.ok) throw new Error(`${path} 파일을 받지 못했습니다: ${response.status}`);
  return response;
}

// 지문이 맞는 파일만 저장한다. GitHub가 새 파일과 옛 파일을 섞어 보내는 몇 분 동안 섞인 버전이 저장되지 않는다.
async function fetchFile(path, hash) {
  for (const name of await caches.keys()) {
    const old = name.startsWith(PREFIX) && await (await caches.open(name)).match(urlOf(path));
    if (!old) continue;
    const bytes = await old.arrayBuffer();
    if (await hashOf(bytes) === hash) return copyOf(bytes, old); // 이전 버전과 같은 파일(글꼴 등)
  }
  const response = await download(path);
  const bytes = await response.arrayBuffer();
  if (await hashOf(bytes) !== hash) throw new Error(`${path} 파일이 이 버전의 것이 아닙니다.`);
  return copyOf(bytes, response);
}

// 하나라도 받지 못하면 저장하지 않는다. 브라우저가 다음에 열 때 다시 해 본다.
async function saveAll() {
  const files = await Promise.all([
    ...Object.entries(FILES).map(async ([path, hash]) => [path, await fetchFile(path, hash)]),
    download(CONFIG).then((response) => [CONFIG, response]),
  ]);
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([path, response]) => cache.put(urlOf(path), response)));
}

self.addEventListener('install', (event) => event.waitUntil(saveAll()));

// 학생이 '새 버전으로 바꾸기'를 눌렀을 때만 바로 바꾼다. 누르지 않으면 앱을 모두 닫은 뒤에 바뀐다.
self.addEventListener('message', (event) => {
  if (event.data === 'use-now') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

// ── 꺼내 주기 ─────────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(SCOPE.href)) return; // 서버 요청과 바깥 그림은 건드리지 않는다.
  const path = url.pathname.slice(SCOPE.pathname.length) || 'index.html';
  if (path !== CONFIG && !Object.hasOwn(FILES, path)) return;
  event.respondWith(answer(event, path));
});

async function answer(event, path) {
  if (event.request.mode !== 'navigate') {
    const page = await self.clients.get(event.clientId);
    if (page && TEACHER_PAGE.test(new URL(page.url).pathname)) return fetch(event.request);
  }
  if (path === CONFIG) event.waitUntil(refreshConfig().catch(() => {})); // 새 주소는 다음에 열 때부터 쓴다.
  const saved = await (await caches.open(CACHE)).match(urlOf(path));
  return saved ?? fetch(event.request);
}

async function refreshConfig() {
  const response = await download(CONFIG);
  if ((await response.clone().text()).includes('API_URL')) await (await caches.open(CACHE)).put(urlOf(CONFIG), response);
}
