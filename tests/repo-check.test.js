// 저장소에 학교 이름이나 허용하지 않은 파일이 들어왔는지 검사한다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { findBlockedFiles, findSchoolNames } from './helpers/repo-check.js';

const root = join(import.meta.dirname, '..');

// Git이 추적하는 파일에 더해, 곧 커밋될 새 파일도 미리 검사한다.
const files = execFileSync(
  'git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: root, encoding: 'utf8' },
).split('\0').filter(Boolean);

test('저장소의 글과 파일 이름에 구체적인 학교 이름이 없다', () => {
  assert.ok(files.length > 0, '검사할 파일을 찾지 못했습니다.');
  const problems = [];
  files.forEach((file, index) => {
    // 파일 이름에 학교 이름이 있으면 이름을 다시 적지 않고 순서로 알린다.
    const inPath = findSchoolNames(file);
    const label = inPath.length ? `git ls-files의 ${index + 1}번째 파일` : file;
    for (const { masked } of inPath) problems.push(`${label}: 파일 이름에 ${masked}`);

    const path = join(root, file);
    if (!existsSync(path)) return; // 지웠지만 아직 커밋하지 않은 파일
    const content = readFileSync(path);
    if (content.includes(0)) return; // 글꼴 같은 글이 아닌 파일
    for (const { line, masked } of findSchoolNames(content.toString('utf8'))) {
      problems.push(`${label}:${line}: ${masked}`);
    }
  });
  assert.deepEqual(problems, [], '학교 이름으로 보이는 글자가 있습니다. "우리 학교"로 바꿔 주세요.');
});

test('허용 목록 밖에 이미지, xlsx, csv 파일이 없다', () => {
  assert.deepEqual(findBlockedFiles(files), [], '허용하지 않은 파일이 있습니다.');
});

test('구체적인 학교 이름 형태를 찾아낸다', () => {
  // 이 파일이 검사에 걸리지 않도록, 지어낸 이름을 조각으로 나누어 적는다.
  const names = [
    ['가나', '고등학교'], ['가나공업', '고등학교'], ['가나항공', '고등학교'], ['가나특성화', '고등학교'],
    ['가나', '중학교'], ['가나', '고교'], ['가나', '공고'], ['가나기계', '공고'], ['가나', '여고'],
    ['가나항공', '고'], ['가나마이스터', '고'], ['가나', '공고에서'], ['가나', '공고도'], ['가나', '고등학교장'],
  ];
  for (const parts of names) {
    assert.equal(findSchoolNames(`앞 줄\n(${parts.join('')})`)[0]?.line, 2, parts.join(' + '));
  }
  // 맥에서 만든 파일 이름처럼 자모가 풀려 있어도 찾는다.
  assert.equal(findSchoolNames(['가나', '공고'].join('').normalize('NFD')).length, 1);
});

test('일반 명칭과 비슷하게 생긴 말은 통과시킨다', () => {
  const words = [
    '특성화고등학교', '마이스터고등학교', '공업고등학교', '고등학교', '중학교', '우리 학교', '○○고등학교', '○○공고',
    '특성화고', '마이스터고는', '공고', '모집공고', '채용공고를', '항공고도', '항공고시보', '기계고장', '최저지상고',
  ];
  for (const word of words) assert.deepEqual(findSchoolNames(word), [], word);
});

test('이미지는 허용 목록에 적힌 docs/icons/ 파일만 통과시킨다', () => {
  const allowed = ['docs/icons/app.svg', 'docs/logo.png', 'docs/icons/list.csv'];
  const paths = [
    'docs/icons/app.svg', 'docs/icons/logo.PNG', 'docs/logo.png', 'docs/icons/list.csv',
    'data/terms.xlsx', 'docs/index.html',
  ];
  assert.deepEqual(findBlockedFiles(paths, allowed), [
    'docs/icons/logo.PNG', 'docs/logo.png', 'docs/icons/list.csv', 'data/terms.xlsx',
  ]);
});
