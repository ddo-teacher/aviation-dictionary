// 용어 한 개를 그린다. 목록의 줄과 오늘의 용어가 함께 쓴다.
// 보여 줄 항목, 순서, 이름은 모두 서버의 항목 설정(fields)을 따른다.
import { categoryOf } from './data.js';
import { icon, make } from './dom.js';
import { labelSize } from './label-size.js';
import { speak } from './speech.js';

const MAIN = ['en', 'ko', 'abbr', 'category', 'categoryCode'];

// actions: { toggleStar(term), isStarred(id), opened(term), report(term) 또는 null, goTo(term), findTerm(글) }
export function createTermView(dictionary, actions) {
  const inList = dictionary.fields.filter((f) => f.list && f.type !== '그림 주소');
  const shows = (id) => inList.some((f) => f.id === id);
  const extraInList = inList.filter((f) => !MAIN.includes(f.id));
  // 줄에 이미 보이는 항목은 펼친 곳에 다시 적지 않는다. 분야코드는 분야와 함께 보인다.
  const inDetail = dictionary.fields.filter((f) => f.detail && !inList.includes(f)
    && !(f.id === 'categoryCode' && shows('category')));

  // 용어에만 적혀 있고 분야 목록에는 없는 분야도 함께 센다.
  const label = labelSize([...new Set(dictionary.terms.map((term) => term.categoryCode))]
    .map((code) => categoryOf(dictionary, dictionary.terms.find((term) => term.categoryCode === code))));

  function labelBox(term) {
    const { code, name } = categoryOf(dictionary, term);
    return make('span', { class: 'term-label' },
      make('span', { class: 'term-code', text: code }), make('span', { class: 'term-category', text: name }));
  }

  // 모든 줄의 높이가 같도록, 값이 비어도 칸은 만든다.
  function summary(term) {
    const second = make('span', { class: 'term-second' }, make('span', { class: 'term-ko', text: shows('ko') ? term.ko : '' }));
    if (shows('abbr') && term.abbr) second.append(make('b', { class: 'term-abbr', text: term.abbr }));
    const box = make('span', { class: 'term-summary' });
    if (shows('en')) {
      box.append(make('span', { class: 'term-en', lang: 'en', text: term.en }));
    }
    box.append(second);
    if (extraInList.length) {
      box.append(make('span', { class: 'term-extra', text: extraInList.map((f) => term[f.id]).filter(Boolean).join(' · ') }));
    }
    return box;
  }

  function fieldValue(field, value) {
    if (field.type === '그림 주소') {
      if (!/^https:\/\//i.test(value)) return null;
      const image = make('img', { class: 'term-image', alt: field.name, loading: 'lazy', referrerpolicy: 'no-referrer', src: value });
      image.addEventListener('error', () => image.replaceWith('그림을 불러오지 못했습니다.'));
      return image;
    }
    if (field.type === '관련 용어') {
      const box = make('span', { class: 'term-related' });
      for (const name of value.split(/[,\n]/).map((text) => text.trim()).filter(Boolean)) {
        const target = actions.findTerm(name);
        if (!target) {
          box.append(make('span', { text: name }));
          continue;
        }
        const button = make('button', { class: 'button', type: 'button', text: name });
        button.addEventListener('click', () => actions.goTo(target));
        box.append(button);
      }
      return box;
    }
    return document.createTextNode(value);
  }

  function detail(term) {
    const list = make('dl', { class: 'term-fields' });
    for (const field of inDetail) {
      const value = term[field.id] && fieldValue(field, term[field.id]);
      if (!value) continue;
      list.append(make('dt', { text: field.name }), make('dd', {}, value));
    }

    const buttons = make('div', { class: 'term-actions' });
    if (term.en) {
      const listen = make('button', { class: 'button only-speak', type: 'button' }, icon('sound'), '발음 듣기');
      listen.addEventListener('click', () => speak(term.en));
      buttons.append(listen);
    }
    const star = make('button', { class: 'button star-button', type: 'button', 'data-star': term.id }, icon('star'), '별표');
    star.setAttribute('aria-pressed', actions.isStarred(term.id));
    star.addEventListener('click', () => actions.toggleStar(term));
    buttons.append(star);
    if (actions.report) {
      const report = make('button', { class: 'button', type: 'button' }, icon('flag'), '틀린 내용 알리기');
      report.addEventListener('click', () => actions.report(term));
      buttons.append(report);
    }
    return make('div', { class: 'term-detail' }, list, buttons);
  }

  // 펼치고 접을 수 있는 한 줄. onToggle은 줄을 눌렀을 때 불린다.
  function row(tag, term, onToggle) {
    const mark = make('span', { class: 'star-mark', 'data-mark': term.id }, icon('star'));
    mark.hidden = !actions.isStarred(term.id);
    const head = make('button', { class: 'term-head', type: 'button', 'aria-expanded': 'false' }, ...(shows('category') ? [labelBox(term)] : []), summary(term), mark, icon('open'));
    const element = make(tag, { class: 'term', 'data-id': term.id }, head);
    head.addEventListener('click', () => {
      onToggle();
      if (element.classList.contains('is-open')) actions.opened(term); // 최근 본 용어
    });
    element.style.setProperty('--category', categoryOf(dictionary, term).color); // 분야코드의 글자 색
    element.style.setProperty('--label-room', `${label.width}rem`);
    element.style.setProperty('--label-height', `${label.height}rem`);
    return element;
  }

  function setOpen(element, term, open) {
    element.classList.toggle('is-open', open);
    element.querySelector('.term-head').setAttribute('aria-expanded', open);
    element.querySelector('.term-detail')?.remove();
    if (open) element.append(detail(term));
  }

  return { row, setOpen };
}
