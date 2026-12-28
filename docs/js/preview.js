// 휴대폰 미리보기. 교사 화면이 window.showTerm을 불러 작성 중인 용어를 넘긴다.
import { make } from './dom.js';
import { startSpeech } from './speech.js';
import { createTermView } from './term-view.js';

startSpeech(); // 발음 듣기 버튼이 학생 화면처럼 보이게 한다.

const nothing = () => {};

window.showTerm = (dictionary, term, findTerm) => {
  const view = createTermView(dictionary, {
    isStarred: () => false, toggleStar: nothing, opened: nothing, report: nothing, goTo: nothing, findTerm,
  });
  const closed = view.row('div', term, nothing);
  const open = view.row('div', term, nothing);
  view.setOpen(open, term, true);
  const part = (title, element) => make('section', {}, make('p', { class: 'field-name', text: title }), element);
  document.getElementById('preview').replaceChildren(part('목록에서', closed), part('눌러서 펼쳤을 때', open));
};
