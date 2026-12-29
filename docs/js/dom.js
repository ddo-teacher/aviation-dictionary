// 화면 요소를 만드는 도구. 자료는 항상 textContent로만 넣는다.

// make('p', { class: 'note', text: '글' }, 안에 넣을 것들…)
export function make(tag, { class: className, text, ...attributes } = {}, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

// 선 굵기가 같은 24×24 아이콘
const ICONS = {
  search: 'M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
  cards: 'M4 8h12v12H4ZM8 8V4h12v12h-4',
  quiz: 'M5 3h14v18H5ZM8.5 9l1.5 1.5L13 7.5M8.5 15.5h7',
  star: 'm12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8Z',
  guide: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5ZM12 6.5v13',
  history: 'M4 12a8 8 0 1 0 2.4-5.7M4 4.5v4h4M12 8v4.5l3 2',
  school: 'M4 21V10l8-6 8 6v11ZM9.5 21v-6h5v6',
  more: 'M4 7h16M4 12h16M4 17h16',
  import: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M4 16v4h16v-4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7Z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M17 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  close: 'M6 6l12 12M18 6 6 18',
  sound: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11',
  flag: 'M6 21V4M6 4.5h12l-2.5 4 2.5 4H6',
  open: 'm6 9.5 6 6 6-6',
  up: 'm6 14.5 6-6 6 6',
  before: 'm14.5 6-6 6 6 6',
  next: 'm9.5 6 6 6-6 6',
};

export function icon(name) {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(space, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

// 표의 칸마다 제목 줄의 이름을 적어 둔다. 휴대폰에서 표를 카드로 보여 줄 때 쓴다.
export function nameCells(body) {
  const names = [...body.closest('table').querySelectorAll('thead th')].map((th) => th.textContent);
  for (const row of body.rows) [...row.cells].forEach((cell, i) => { cell.dataset.label = names[i] ?? ''; });
}
