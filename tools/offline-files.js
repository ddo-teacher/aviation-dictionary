// 학생 화면이 쓰는 파일을 모두 찾아 docs/sw.js에 적고, 교사 화면이 부르는 파일의 주소에 지문을 붙인다. `npm run offline`으로 실행한다.
// docs/의 파일을 고치면 반드시 다시 실행해야 학생 기기가 새 버전을 알아차린다. 테스트가 빠뜨렸는지 확인한다.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOCS = join(import.meta.dirname, '..', 'docs');
const WORKER = join(DOCS, 'sw.js');
const CONFIG = 'config.js'; // 손으로 고치는 파일이라 목록에 넣지 않는다. sw.js가 따로 다룬다.
const AREA = /(\/\/ 여기부터는[^\n]*\n)[\s\S]*?(\/\/ 여기까지)/;

// 파일 종류마다 다른 파일을 부르는 방법
const LINKS = {
  html: /(?:href|src)="([^"]+)"/g,
  js: /(?:\bfrom|\bimport)\s*\(?\s*'(\.[^']+)'/g,
  css: /url\(\s*['"]?([^'")]+)['"]?\s*\)/g,
  webmanifest: /"src":\s*"([^"]+)"/g,
};

// start에서 시작해 부르는 파일을 끝까지 따라간다. 출력할 때 늦게 부르는 파일도 찾는다.
const readPage = (path) => readFileSync(join(DOCS, path), 'utf8');

export function findFiles(start = 'index.html', read = readPage) {
  const found = new Set([start]);
  for (const path of found) {
    const links = LINKS[path.split('.').pop()];
    if (!links) continue;
    for (const [, link] of read(path).matchAll(links)) {
      if (/^([a-z]+:|#)/i.test(link)) continue; // 바깥 주소와 data:
      const target = posix.join(posix.dirname(path), link.split('?')[0]);
      if (target !== CONFIG) found.add(target);
    }
  }
  return [...found].sort();
}

const hashOf = (content) => createHash('sha256').update(content).digest('hex').slice(0, 16);

export function makeList() {
  const files = findFiles().map((path) => [path, hashOf(readFileSync(join(DOCS, path)))]);
  // sw.js의 나머지 코드가 바뀌어도 새 버전이 되게 함께 섞는다.
  const code = readFileSync(WORKER, 'utf8').replace(AREA, '');
  const release = hashOf(code + files.flat().join('\n'));
  return `const RELEASE = '${release}';\nconst FILES = {\n${files.map(([path, hash]) => `  '${path}': '${hash}',\n`).join('')}};\n`;
}

// ── 교사 화면 ─────────────────────────────────────────────
// 브라우저는 받은 파일을 10분 동안 다시 쓴다. 그 사이에 새 버전이 나오면 새 화면에 예전 파일이 섞여 망가진다.
// 그래서 주소 뒤에 파일의 지문을 붙인다. 파일이 바뀌면 주소도 바뀌어 새로 받는다.

const PREVIEW = 'preview.html';
const MAP = /  <script type="importmap">[\s\S]*?<\/script>\n/;
const mark = (path) => `${path}?v=${hashOf(readFileSync(join(DOCS, path)))}`;

function stamp(page, preview = '') {
  // 모듈이 부르는 다른 모듈의 주소는 importmap이 바꿔 준다.
  const modules = findFiles(page).filter((path) => path.endsWith('.js')).map((path) => [`./${path}`, `./${mark(path)}`]);
  const map = `  <script type="importmap">\n${JSON.stringify({ imports: Object.fromEntries(modules) }, null, 2)}\n  </script>\n`;
  return readPage(page).replace(MAP, '')
    .replace(/(href|src)="((?:css|js)\/[^"?]+)(?:\?[^"]*)?"/g, (_, name, path) => `${name}="${mark(path)}"`)
    .replace(/src="preview\.html[^"]*"/, () => `src="${PREVIEW}?v=${hashOf(preview)}"`)
    .replace('  <script type="module"', () => `${map}  <script type="module"`);
}

export function makeTeacherPages() {
  const preview = stamp(PREVIEW);
  return { [PREVIEW]: preview, 'admin.html': stamp('admin.html', preview) };
}

export const writtenList = () => readFileSync(WORKER, 'utf8').match(AREA)[0].split('\n').slice(1, -1).join('\n') + '\n';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = makeList();
  writeFileSync(WORKER, readFileSync(WORKER, 'utf8').replace(AREA, (_, start, end) => start + list + end));
  console.log(`오프라인용 파일 ${list.match(/^ {2}'/gm).length}개를 docs/sw.js에 적었습니다.`);
  for (const [path, text] of Object.entries(makeTeacherPages())) writeFileSync(join(DOCS, path), text);
  console.log('교사 화면이 부르는 파일의 주소를 새로 적었습니다.');
}
