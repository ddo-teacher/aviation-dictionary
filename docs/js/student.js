// 학생 화면의 시작점. 지금은 예시 용어를 보여 주기만 한다.
import { API_URL } from '../config.js';
import { getDictionary } from './data.js';

function textLine(className, text) {
  const line = document.createElement('p');
  line.className = className;
  line.textContent = text; // 자료는 항상 글자로만 넣는다.
  return line;
}

function termItem(term, category) {
  const item = document.createElement('li');
  item.className = 'term';
  item.style.borderLeftColor = category.color;
  item.append(
    textLine('term-en', term.en),
    textLine('term-ko', term.ko),
    textLine('term-meta', [term.abbr, category.code, category.name].filter(Boolean).join(' · ')),
    textLine('term-desc', term.description),
  );
  return item;
}

const { data } = getDictionary(API_URL);
const notice = document.getElementById('notice');

if (data) {
  const categories = new Map(data.categories.map((c) => [c.code, c]));
  document.getElementById('term-list').append(
    ...data.terms.map((term) => termItem(term, categories.get(term.categoryCode))),
  );
  notice.textContent = `예시 용어 ${data.terms.length}개를 보여 주고 있습니다.`;
} else {
  notice.textContent = '서버에서 용어를 받아 오는 기능은 아직 준비 중입니다.';
}
