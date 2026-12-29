// 학생 화면이 쓰는 파일을 모두 찾아 docs/sw.js에 적는다. `npm run offline`으로 실행한다.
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

// index.html에서 시작해 부르는 파일을 끝까지 따라간다. 출력할 때 늦게 부르는 파일도 찾는다.
export function findFiles(read = (path) => readFileSync(join(DOCS, path), 'utf8')) {
  const found = new Set(['index.html']);
  for (const path of found) {
    const links = LINKS[path.split('.').pop()];
    if (!links) continue;
    for (const [, link] of read(path).matchAll(links)) {
      if (/^([a-z]+:|#)/i.test(link)) continue; // 바깥 주소와 data:
      const target = posix.join(posix.dirname(path), link);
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

export const writtenList = () => readFileSync(WORKER, 'utf8').match(AREA)[0].split('\n').slice(1, -1).join('\n') + '\n';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = makeList();
  writeFileSync(WORKER, readFileSync(WORKER, 'utf8').replace(AREA, (_, start, end) => start + list + end));
  console.log(`오프라인용 파일 ${list.match(/^ {2}'/gm).length}개를 docs/sw.js에 적었습니다.`);
}
