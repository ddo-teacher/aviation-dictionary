// 저장소에 올리면 안 되는 것을 찾는 도구.

// 저장소에 둘 수 있는 이미지. 직접 그린 아이콘만 'docs/icons/파일이름'으로 적는다.
export const ALLOWED_ICONS = [
  'docs/icons/app.svg', 'docs/icons/app-180.png', 'docs/icons/app-192.png', 'docs/icons/app-512.png',
];

const BLOCKED_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|tiff?|heic|xlsx?|xlsm|csv)$/i;

// 학교의 종류를 나타낼 뿐, 어느 학교인지 드러내지 않는 말
const GENERIC_WORDS = [
  '특성화', '마이스터', '일반', '일반계', '인문계', '직업계', '전문계', '실업계', '자율형', '사립', '공립', '국립',
  '공업', '상업', '농업', '기계', '전자', '정보', '기술', '과학', '외국어', '체육', '예술', '여자', '남자', '종합',
  '초', '중', '초중', '각급', '각', '전국', '모든', '우리', '해당', '전문',
];
const GENERIC_STEM = new RegExp(`^(?:${GENERIC_WORDS.join('|')})*$`);

const FULL_NAME = /^(.*?)(초등학교|중학교|고등학교|대학교|고교)/;
const SHORT_NAME = new RegExp(
  '^(.+?)(공고|상고|농고|여고|외고|'
  + '(?:공업|상업|농업|기계|전자|정보|기술|과학|항공|마이스터|특성화|하이텍|디지텍|여자|외국어)고)'
  + '(은|는|이|가|을|를|의|에|에서|에게|와|과|도|로|만|나|처럼|용|생|측|입니다|이다)?$',
);

// '모집공고'(알림), '항공고도'(높이), '최저지상고'(땅과의 간격)처럼 학교가 아닌 말
function isOrdinaryWord(stem, suffix, particle) {
  if (suffix === '공고' && /(채용|입찰|모집|변경|사전|행정|시험|합격)$/.test(stem)) return true;
  if (suffix === '상고' && stem.endsWith('지')) return true;
  return particle === '도' && (suffix !== '공고' || stem.endsWith('항'));
}

function schoolSuffix(word) {
  const full = word.match(FULL_NAME);
  if (full) return GENERIC_STEM.test(full[1]) ? null : full[2];
  const short = word.match(SHORT_NAME);
  if (!short) return null;
  const [, stem, suffix, particle] = short;
  if (GENERIC_STEM.test(stem) || isOrdinaryWord(stem, suffix, particle)) return null;
  return suffix;
}

// 글에서 구체적인 학교 이름을 찾는다. 결과에 이름을 다시 적지 않도록 앞부분은 ○○로 가린다.
export function findSchoolNames(text) {
  const found = [];
  text.normalize('NFC').split(/\r?\n/).forEach((line, index) => {
    // 코드 속 줄바꿈 기호(\n)의 n이 이름에 붙어 보이지 않게 한다.
    const words = line.replace(/\\[nrt]/g, ' ').match(/[가-힣A-Za-z0-9]+/g) ?? [];
    for (const word of words) {
      const suffix = schoolSuffix(word);
      if (suffix) found.push({ line: index + 1, masked: `○○${suffix}` });
    }
  });
  return found;
}

// 허용 목록에 없는 이미지와 표 파일을 찾는다. 이미지는 docs/icons/ 안에서만 허용한다.
export function findBlockedFiles(paths, allowedIcons = ALLOWED_ICONS) {
  return paths.filter((path) => {
    if (!BLOCKED_FILE.test(path)) return false;
    const isTable = /\.(xlsx?|xlsm|csv)$/i.test(path);
    return isTable || !path.startsWith('docs/icons/') || !allowedIcons.includes(path);
  });
}
