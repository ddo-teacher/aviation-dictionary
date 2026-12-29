// 책의 쪽을 만든다. 브라우저의 자동 쪽 나눔에 맡기지 않고, 실제 높이를 재서 직접 나눈다.
// 그래서 차례와 찾아보기에 적는 쪽 번호가 정확하다. 쪽 번호는 표지를 1쪽으로 세므로 PDF의 쪽 번호와 같다.
import { qrcode } from '../vendor/qrcode.js';
import {
  PAPERS, bookFields, cardPages, createFiller, edgeMark, groupTerms, letterName, makeExam, makeIndex, meaningOf, pickSample, pickTerms, rangeName, shorten,
} from './book-plan.js';
import { categoryOf } from './data.js';
import { make } from './dom.js';

const BATCH = 40; // 한 번에 높이를 재는 용어 수
const SPARE = 6; // 인쇄할 때 글자 너비가 조금 달라져도 넘치지 않게 단마다 남겨 두는 높이(px)
const PREVIEW_PAGES = 4; // 미리보기에 만들 본문 쪽 수
const IMAGE_WAIT = 10000;
const SAMPLE_TEXT = 150; // 어휘 설명의 예시에 적을 긴 글의 글자 수
const MANY_CODES = 5; // 분야가 이보다 많으면 한 줄에 둘씩 놓아 어휘 설명까지 한 쪽에 담는다
const SHORT = 60; // 단어장의 '짧은 해설' 글자 수
const number = (n) => n.toLocaleString('ko-KR');

export class Stopped extends Error {}

// 화면이 멈추지 않게 잠깐 쉬고, 취소했으면 멈춘다. 다른 탭을 보고 있어도 느려지지 않는 방법으로 쉰다.
let restedAt = 0;
async function rest(signal) {
  if (performance.now() - restedAt > 25) {
    await new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      port2.postMessage(null);
    });
    restedAt = performance.now();
  }
  if (signal?.aborted) throw new Stopped();
}

// 글꼴을 불러오기 전에 재면 높이가 달라진다.
async function loadFonts() {
  await Promise.all(['400 12px Pretendard', '700 12px Pretendard']
    .map((font) => document.fonts.load(font, '가A1')));
  await document.fonts.ready;
}

function waitForImages(box) {
  return Promise.all([...box.querySelectorAll('img')].map((image) => {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, IMAGE_WAIT, false); });
    return Promise.race([image.decode().then(() => true, () => false), late]).then((ok) => {
      clearTimeout(timer);
      if (!ok) image.remove();
      return ok;
    });
  })).then((results) => results.filter((ok) => !ok).length);
}

export function drawQr(text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`); // 둘레를 네 칸 비워야 카메라가 읽는다.
  svg.setAttribute('class', 'book-qr');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const shape = document.createElementNS(space, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

// 한 단보다 긴 용어를 room(px) 높이에서 자른다. 앞부분을 돌려주고 element에는 나머지를 남긴다. 한 줄도 못 넣으면 null
function cutAt(element, room) {
  const limit = element.getBoundingClientRect().top + room - 4;
  const range = document.createRange();
  const fits = (node, end) => {
    range.setStart(node, 0);
    range.setEnd(node, end);
    return range.getBoundingClientRect().bottom <= limit;
  };
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    if (fits(node, node.length)) continue;
    let [low, high] = [0, node.length]; // low글자까지는 들어가고 high글자는 넘친다.
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (fits(node, middle)) low = middle;
      else high = middle;
    }
    range.setStart(element, 0);
    range.setEnd(node, low);
    if (!range.toString().trim()) return null;
    const head = element.cloneNode(false);
    head.append(range.extractContents());
    return head;
  }
  return null;
}

// ── 쪽을 차례로 만드는 도구 ───────────────────────────────

function createPress({ paper, size, signal }) {
  const [width, height] = PAPERS[paper];
  const look = `is-${paper} is-${size}`;
  const bench = make('div', { class: `book book-bench ${look}`, 'aria-hidden': 'true' }); // 높이를 재는 곳. 화면에는 보이지 않는다.
  bench.style.setProperty('--page-width', `${width}mm`);
  bench.style.setProperty('--page-height', `${height}mm`);
  document.body.append(bench);
  const pages = [];
  let lostImages = 0;

  // 쪽 하나의 틀: 위(머리글) | 단 | 아래(쪽 번호)
  function makeFrame(kind, columns, top) {
    const frame = {
      head: make('div', { class: 'book-head' }),
      foot: make('div', { class: 'book-foot' }),
      columns: Array.from({ length: columns }, () => make('div', { class: 'book-column' })),
      items: [],
    };
    frame.page = make('div', { class: `book-page book-${kind}` },
      frame.head, ...(top ? [top()] : []), make('div', { class: 'book-columns' }, ...frame.columns), frame.foot);
    return frame;
  }

  // 홀수 쪽이 오른쪽이다. 안쪽(제본하는 쪽) 여백은 CSS가 좌우에 따라 다르게 준다.
  function add(page) {
    pages.push(page);
    page.classList.add(pages.length % 2 ? 'is-right' : 'is-left');
    page.dataset.page = pages.length;
    return pages.length;
  }
  const addBlank = () => add(make('div', { class: 'book-page book-blank' }));

  // items를 차례로 단에 채운다. item: { make: 요소를 만드는 함수, isHeading, newPage, data, placed(쪽 번호) }
  // finish(frame): 쪽이 다 찬 뒤 머리글 등을 적는다. limit쪽을 넘으면 그만두고 false를 돌려준다.
  async function flow({ kind, columns, items, top, finish, limit = Infinity }) {
    const probe = makeFrame(kind, columns, top);
    probe.page.classList.add('is-right');
    bench.append(probe.page);
    const full = probe.columns[0].getBoundingClientRect().height - SPARE;
    const table = probe.columns[0];
    table.classList.add('is-probe');

    const filler = createFiller({ height: full, columns });
    const frames = [];
    let waiting = []; // 다음 용어와 함께 놓을 제목

    function next(newPage) {
      filler.next(newPage);
      if (filler.page < frames.length) return;
      const frame = makeFrame(kind, columns, top);
      frame.number = add(frame.page);
      frames.push(frame);
    }
    function put({ element, height: size, item }) {
      const frame = frames[filler.page];
      frame.columns[filler.column].append(element);
      filler.add(size);
      if (item.data) frame.items.push(item.data);
      item.placed?.(frame.number);
    }
    const measure = (element) => element.getBoundingClientRect().height;

    function place(one) {
      const { item } = one;
      if (item.newPage && !(filler.isFresh && filler.column === 0)) next(true);
      if (item.isHeading) {
        waiting.push(one);
        return;
      }
      const headings = waiting.reduce((sum, w) => sum + w.height, 0);
      const isLong = headings + one.height > full;
      const enough = isLong ? headings + full / 4 : headings + one.height;
      if (filler.room < enough && !filler.isFresh) next(false);
      waiting.forEach(put);
      waiting = [];
      if (!isLong) {
        put(one);
        return;
      }
      // 한 단을 넘는 용어만 나눈다.
      let { element } = one;
      let isFirst = true;
      while (measure(element) > filler.room) {
        const head = cutAt(element, filler.room);
        if (!head) {
          if (filler.isFresh) break; // 더 나눌 수 없다.
          next(false);
          continue;
        }
        element.before(head);
        const size = measure(head);
        element.classList.add('is-rest');
        put({ element: head, height: size, item: isFirst ? item : { data: item.data } });
        isFirst = false;
        next(false);
      }
      put({ element, height: measure(element), item: isFirst ? item : { data: item.data } });
    }

    const list = items[Symbol.iterator]();
    let isOver = false;
    for (let done = false; !done && !isOver;) {
      const batch = [];
      while (batch.length < BATCH && !done) {
        const { value, done: ended } = list.next();
        done = ended;
        if (!ended) batch.push({ item: value, element: value.make() });
      }
      table.append(...batch.map((one) => one.element));
      if (table.querySelector('img')) lostImages += await waitForImages(table);
      for (const one of batch) one.height = measure(one.element);
      for (const one of batch) {
        place(one);
        isOver = frames.length > limit;
        if (isOver) break;
      }
      table.replaceChildren(...waiting.map((one) => one.element));
      await rest(signal);
    }
    if (isOver) for (const frame of frames.splice(limit)) pages.splice(pages.indexOf(frame.page), 1);
    probe.page.remove();
    for (const frame of frames) {
      frame.foot.append(make('span', { class: 'book-number', text: String(frame.number) }));
      finish?.(frame);
    }
    return !isOver;
  }

  return {
    pages, bench, add, addBlank, flow, signal, look,
    get lostImages() { return lostImages; },
    close: () => bench.remove(),
  };
}

// ── 용어 한 개의 글 ───────────────────────────────────────

function createReader(dictionary) {
  return (field, term) => {
    if (field.id === 'category') return categoryOf(dictionary, term).name;
    const value = (term[field.id] ?? '').trim();
    // 관련 용어를 용어ID로 적어 두었으면 이름으로 바꾼다.
    if (field.type === '관련 용어') {
      return value.split(/[,\n]/).map((name) => name.trim()).filter(Boolean)
        .map((name) => dictionary.byId.get(name)?.en || dictionary.byId.get(name)?.ko || name).join(', ');
    }
    return value;
  };
}

const KNOWN = { en: 'book-en', ko: 'book-ko', abbr: 'book-abbr', category: 'book-category', categoryCode: 'book-code' };
const pictureOf = (value) => (/^https:\/\//i.test(value) ? make('img', { class: 'book-image', alt: '', referrerpolicy: 'no-referrer', src: value }) : null);

// 이름을 모르는 항목은 항목 이름을 함께 적는다.
function labelled(field, value) {
  if (KNOWN[field.id]) return [make('span', { class: KNOWN[field.id], text: value })];
  if (field.id === 'description') return [value];
  return [make('span', { class: 'book-label', text: field.name }), ' ', value];
}

// 사전형의 용어 하나. 항목은 항목 설정의 순서를 따른다. 긴 글은 새 줄에서 시작한다.
// mark(field)가 있으면 그 결과를 항목 바로 앞에 붙인다.
function makeEntry(term, fields, read, mark) {
  const box = make('div', { class: 'book-entry', 'data-id': term.id });
  let line = null;
  for (const field of fields) {
    const value = read(field, term);
    if (!value) continue;
    if (field.type === '그림 주소') {
      const picture = pictureOf(value);
      if (picture) {
        box.append(picture);
        line = null;
      }
      continue;
    }
    if (!line || field.type === '긴 글') {
      line = make('p', { class: `book-line${field.type === '긴 글' ? ' is-long' : ''}` });
      box.append(line);
    } else line.append(' ');
    line.append(...(mark ? [mark(field)] : []), ...labelled(field, value));
  }
  if (!box.childNodes.length) box.append(make('p', { class: 'book-line' }, make('span', { class: 'book-en', text: term.en || term.ko })));
  return box;
}

// 본문에서 고른 예시 하나에 번호를 붙이고, 번호마다 무엇인지 적는다. 본문과 같은 함수로 그려 모양이 늘 같다.
function makeSample(term, fields, read) {
  const shown = fields.filter((field) => field.type !== '그림 주소' && read(field, term));
  const numberOf = (field) => make('span', { class: 'book-mark', text: String(shown.indexOf(field) + 1) });
  const readShort = (field, one) => (field.type === '긴 글' ? shorten(read(field, one), SAMPLE_TEXT) : read(field, one));
  return make('div', { class: 'book-sample' },
    makeEntry(term, shown, readShort, numberOf),
    ...shown.map((field) => make('div', { class: 'book-sample-row' },
      numberOf(field), make('span', { class: 'book-sample-name', text: field.name }), make('span', { text: meaningOf(field) }))));
}

// ── 네 가지 모양 ──────────────────────────────────────────

async function makeDictionaryBook(press, { dictionary, options, terms, logo, address, isPreview, report }) {
  const { school, categories } = dictionary;
  const { sort, range, paper } = options;
  const { fields } = options;
  const read = createReader(dictionary);
  const title = school.title || '항공용어사전';
  const scope = range.kind === 'all' ? '' : rangeName(range, categories);
  const groups = groupTerms({ ...dictionary, terms }, sort);
  const has = (id) => fields.some((f) => f.id === id);
  const headOf = (term) => ((has('en') || !has('ko')) && term.en) || term.ko || term.en;

  // 표지. 뒷면은 비운다.
  const cover = make('div', { class: 'book-page book-cover' });
  if (/^data:image\/(png|jpeg);base64,/.test(logo)) cover.append(make('img', { class: 'book-logo', alt: '', src: logo }));
  cover.append(make('p', { class: 'book-title', text: title }));
  for (const [name, text] of [['scope', scope], ['school', school.name], ['year', school.year]]) {
    if (text) cover.append(make('p', { class: `book-${name}`, text }));
  }
  await waitForImages(cover);
  press.add(cover);
  press.addBlank();

  // 일러두기
  const block = (className, ...children) => ({ make: () => make('div', { class: className }, ...children) });
  const heading = (text, more = {}) => ({ ...block('book-chapter', text), isHeading: true, ...more });
  const order = { en: '영문 알파벳순', ko: '한글 가나다순', category: '분야별로 나누고, 분야 안에서는 영문 알파벳순' }[sort];
  const counts = new Map();
  for (const term of terms) counts.set(term.categoryCode ?? '', (counts.get(term.categoryCode ?? '') ?? 0) + 1);
  const codes = [...categories.filter((c) => counts.has(c.code)),
    ...[...counts.keys()].filter((code) => !categories.some((c) => c.code === code)).map((code) => ({ code, name: terms.find((t) => (t.categoryCode ?? '') === code).category || '분야 없음' }))];
  const rules = [
    `이 책에는 용어 ${number(terms.length)}개가 실려 있습니다.`,
    `용어는 ${order}으로 놓았습니다.`,
    `용어마다 ${fields.map((f) => f.name).join(' → ')} 순서로 적었습니다. 내용이 없는 항목은 적지 않았습니다.`,
    '쪽 위의 왼쪽은 그 쪽의 첫 용어, 오른쪽은 마지막 용어입니다.',
    `바깥쪽 가장자리의 글자는 그 쪽에 실린 용어의 첫 ${sort === 'ko' ? '자음' : '알파벳'}입니다.`,
    '책 뒤의 찾아보기에서 약어와 한글용어로 쪽 번호를 찾을 수 있습니다.',
  ];
  const codeCells = (c) => [make('span', { class: 'book-code', text: c.code || '-' }),
    make('span', { text: c.name }), make('span', { class: 'book-count', text: `${number(counts.get(c.code))}개` })];
  const half = Math.ceil(codes.length / 2);
  const codeRows = codes.length > MANY_CODES
    ? codes.slice(0, half).map((c, i) => block('book-code-row is-pair', ...codeCells(c), ...(codes[half + i] ? codeCells(codes[half + i]) : [])))
    : codes.map((c) => block('book-code-row', ...codeCells(c)));
  const sample = pickSample(groups.flatMap((g) => g.terms), fields.filter((f) => f.type !== '그림 주소'), read);
  await press.flow({
    kind: 'guide', columns: 1,
    items: [
      heading('일러두기'),
      ...rules.map((text) => block('book-rule', text)),
      heading('분야코드'),
      ...codeRows,
      ...(sample ? [heading('어휘 설명'), { make: () => makeSample(sample, fields, read) }] : []),
    ],
  });

  // 차례. 쪽 번호 자리는 비워 두고, 본문을 다 나눈 뒤에 적는다.
  const places = new Map();
  const tocRow = (key, text, code = '') => ({
    make() {
      const place = make('span', { class: 'book-toc-page' });
      places.set(key, place);
      return make('div', { class: 'book-toc-row' }, ...(code ? [make('span', { class: 'book-code', text: code })] : []),
        make('span', { text }), make('span', { class: 'book-dots' }), place);
    },
  });
  const indexes = [['abbr', '약어순'], ['ko', '한글순']]
    .filter(([id]) => has(id) && terms.some((term) => term[id]))
    .map(([id, name]) => ({ id, name: `찾아보기 (${name})` }));
  await press.flow({
    kind: 'toc', columns: 1,
    items: [heading('차례'), ...groups.map((g) => tocRow(g, g.title, g.code)), ...indexes.map((index) => tocRow(index.id, index.name))],
  });
  const fill = (key, page) => {
    const place = places.get(key);
    if (!place.textContent) place.textContent = String(page);
  };

  // 본문은 오른쪽(홀수) 쪽에서 시작한다.
  if (press.pages.length % 2) press.addBlank();
  const placed = [];
  function* body() {
    for (const group of groups) {
      yield {
        isHeading: true,
        newPage: group.newPage,
        make: () => make('div', { class: 'book-group' }, ...(group.code ? [make('span', { class: 'book-code', text: group.code }), ' '] : []), group.title),
        placed: (page) => fill(group, page),
      };
      for (const term of group.terms) {
        yield {
          data: { term, group },
          make: () => makeEntry(term, fields, read),
          placed(page) {
            placed.push({ term, page });
            if (placed.length % 50 === 0) report(placed.length / terms.length * 0.8, `용어 ${number(placed.length)} / ${number(terms.length)}개`);
          },
        };
      }
    }
  }
  const isWhole = await press.flow({
    kind: 'body', columns: 2, items: body(), limit: isPreview ? PREVIEW_PAGES : Infinity,
    finish({ page, head, foot, items }) {
      const [first, last] = [items[0], items.at(-1)];
      head.append(make('span', { text: headOf(first.term) }), make('span', { text: headOf(last.term) }));
      foot.append(make('span', { text: sort === 'category' ? first.group.title : title }));
      const { text, place } = edgeMark(sort, first.term, last.term);
      const mark = make('div', { class: 'book-edge', text });
      mark.style.setProperty('--place', place.toFixed(4));
      page.append(mark);
    },
  });
  if (!isWhole) return null; // 미리보기는 여기까지만 만든다.

  for (const [i, index] of indexes.entries()) {
    const letters = makeIndex(index.id, placed);
    let shown = 0;
    function* rows() {
      for (const { letter, items } of letters) {
        yield { isHeading: true, make: () => make('div', { class: 'book-index-letter', text: letterName(letter) }) };
        for (const { text, note, pages } of items) {
          yield {
            data: letter,
            make: () => make('div', { class: 'book-index-row' }, make('span', {}, make('span', { class: index.id === 'abbr' ? 'book-abbr' : '', text }),
              ...(note ? [' ', make('span', { class: 'book-note', text: note })] : [])), make('span', { class: 'book-dots' }), make('span', { class: 'book-index-page', text: pages.join(', ') })),
            placed: () => { shown += 1; },
          };
        }
        report(0.8 + 0.1 * i + 0.1 * (shown / placed.length), index.name);
      }
    }
    await press.flow({
      kind: 'index', columns: paper === 'A5' ? 2 : 3, items: rows(),
      finish({ number: page, head, foot }) {
        head.append(make('span', { text: index.name }));
        foot.append(make('span', { text: title }));
        fill(index.id, page);
      },
    });
  }

  // 뒤표지는 마지막 장의 바깥쪽(짝수 쪽)에 오게 한다.
  if (press.pages.length % 2 === 0) press.addBlank();
  press.add(make('div', { class: 'book-page book-back' },
    make('p', { class: 'book-back-title', text: '휴대폰으로 찾아보기' }), drawQr(address), make('p', { class: 'book-address', text: address }),
    make('p', { text: '입장 코드는 선생님께 물어보세요.' })));
  return placed.map(({ term }) => term.id);
}

// 단어장에 넣을 칸. 영문과 한글용어는 항상 넣고, 나머지 항목은 한 칸에 모은다. 칸의 순서는 항목 설정을 따른다.
function wordCells(fields) {
  const cells = [];
  for (const field of fields) {
    if (field.id === 'abbr' || field.type === '그림 주소') continue;
    const id = field.id === 'en' || field.id === 'ko' ? field.id : 'more';
    const cell = cells.find((c) => c.id === id);
    if (cell) cell.fields.push(field);
    else cells.push({ id, fields: [field] });
  }
  const abbr = fields.find((f) => f.id === 'abbr');
  if (abbr) cells.find((c) => c.id === 'en').fields.push(abbr);
  return cells;
}

async function makeWords(press, { dictionary, options, terms, isPreview, report }) {
  const read = createReader(dictionary);
  const cells = wordCells(options.fields);
  const columns = `6mm ${cells.map((c) => ({ en: '3fr', ko: '2.4fr', more: '4.4fr' })[c.id]).join(' ')}`;
  const groups = groupTerms({ ...dictionary, terms }, options.sort);
  const title = [dictionary.school.title || '항공용어사전', '단어장'].join(' ');
  const scope = options.scope ?? rangeName(options.range, dictionary.categories);
  const placed = [];
  const row = (className, contents) => {
    const element = make('div', { class: className }, ...contents);
    element.style.gridTemplateColumns = columns;
    return element;
  };

  function* rows() {
    for (const group of groups) {
      if (options.sort === 'category') yield { isHeading: true, make: () => make('div', { class: 'book-group' }, make('span', { class: 'book-code', text: group.code }), ' ', group.title) };
      for (const term of group.terms) {
        yield {
          data: term,
          make() {
            const element = row('book-word', [make('span', { class: 'book-check' }), ...cells.map((cell) => make('div', { class: `is-${cell.id}` },
              ...cell.fields.map((field) => {
                const value = read(field, term);
                if (!value) return '';
                const text = cell.id === 'more' ? shorten(value, SHORT) : value;
                return make('p', { class: 'book-line' }, ...labelled(field, text));
              })))]);
            element.dataset.id = term.id;
            return element;
          },
          placed() {
            placed.push(term.id);
            if (placed.length % 50 === 0) report(placed.length / terms.length, `용어 ${number(placed.length)} / ${number(terms.length)}개`);
          },
        };
      }
    }
  }
  const isWhole = await press.flow({
    kind: 'words', columns: 1, items: rows(), limit: isPreview ? PREVIEW_PAGES : Infinity,
    top: () => row('book-word book-word-names', [make('span', { text: '외움' }), ...cells.map((c) => make('span', { text: c.fields.map((f) => f.name).join(' · ') }))]),
    finish: ({ head }) => head.append(make('span', { text: title }), make('span', { text: scope })),
  });
  return isWhole ? placed : null;
}

async function makeExamPaper(press, { dictionary, options, terms, isPreview, report }) {
  const { blank, count, paper, fields } = options;
  const hint = fields.some((f) => f.id === 'description');
  const exam = makeExam({ terms, all: dictionary.terms, blank, count, number: options.number, hint });
  const label = `${exam.number}-${exam.check}`;
  const nameOf = (id) => dictionary.fields.find((f) => f.id === id)?.name ?? { en: '영문', ko: '한글용어' }[id];
  const scope = `${rangeName(options.range, dictionary.categories)} · ${exam.questions.length}문제`;
  const heads = (title, isAnswer) => () => make('div', { class: 'book-exam-top' },
    make('p', { class: 'book-exam-title', text: title }),
    make('p', { class: 'book-exam-info' }, make('span', { text: scope }), make('span', { text: `시험지 번호 ${label}` })),
    ...(isAnswer ? [] : [make('p', { class: 'book-exam-name' }, ...['학년', '반', '번호', '이름', '점수'].map((text) => make('span', { text })))]));
  const placed = [];
  const isWhole = await press.flow({
    kind: 'exam', columns: hint || paper === 'A5' ? 1 : 2, limit: isPreview ? PREVIEW_PAGES : Infinity,
    top: heads(`${nameOf(blank)} 쓰기`, false),
    items: exam.questions.map((q, i) => ({
      make: () => make('div', { class: 'book-question', 'data-id': q.id }, make('span', { class: 'book-question-number', text: `${i + 1}.` }),
        make('div', {}, make('p', { class: blank === 'ko' ? 'book-en' : 'book-ko', text: q.prompt }), ...(q.hint ? [make('p', { class: 'book-line is-long', text: q.hint })] : []),
          make('p', { class: 'book-answer-line' }))),
      placed: () => {
        placed.push(q.id);
        report((i + 1) / exam.questions.length / 2, `문제 ${number(i + 1)}개`);
      },
    })),
  });
  if (!isWhole) return { placed: null, exam };
  // 양면으로 인쇄해도 문제 뒷면에 답이 찍히지 않게, 답지는 새 장(홀수 쪽)에서 시작한다.
  if (press.pages.length % 2) press.addBlank();
  await press.flow({
    kind: 'answers', columns: 2, top: heads(`${nameOf(blank)} 쓰기 답지`, true),
    items: exam.questions.map((q, i) => ({
      make: () => make('div', { class: 'book-answer', 'data-id': q.id }, make('span', { class: 'book-question-number', text: `${i + 1}.` }),
        make('span', { class: blank === 'ko' ? 'book-ko' : 'book-en', text: q.answer })),
    })),
  });
  return { placed, exam };
}

async function makeCards(press, { dictionary, options, terms, isPreview, report }) {
  const read = createReader(dictionary);
  const sorted = groupTerms({ ...dictionary, terms }, options.sort).flatMap((group) => group.terms);
  const sheets = cardPages(sorted);
  const front = options.fields.filter((f) => ['en', 'abbr'].includes(f.id));
  const back = options.fields.filter((f) => !['en', 'abbr'].includes(f.id) && f.type !== '그림 주소');
  const placed = [];
  let shortened = 0;

  const makeCard = (slot, fields) => {
    const cell = make('div', { class: 'book-card' });
    if (!slot) return cell;
    cell.dataset.id = slot.term.id;
    cell.append(make('span', { class: 'book-card-number', text: String(slot.number) }), make('div', { class: 'book-card-text' },
      ...fields.map((field) => [field, read(field, slot.term)]).filter(([, value]) => value)
        .map(([field, value]) => make('p', { class: 'book-line' }, ...labelled(field, value)))));
    return cell;
  };

  // 칸을 넘치면 글자를 줄이고, 그래도 넘치면 가장 긴 글을 줄여 …을 붙인다.
  function fit(cell) {
    const text = cell.querySelector('.book-card-text');
    if (!text) return;
    const isOver = () => text.scrollHeight > text.clientHeight || text.scrollWidth > text.clientWidth;
    for (const size of [0.9, 0.8]) {
      if (!isOver()) return;
      text.style.fontSize = `${size}em`;
    }
    if (!isOver()) return;
    shortened += 1;
    while (isOver()) {
      const line = [...text.children].sort((a, b) => b.textContent.length - a.textContent.length)[0];
      const length = [...line.textContent].length;
      if (length < 12) return;
      const last = line.lastChild.firstChild ?? line.lastChild;
      const spare = length - [...last.data].length;
      last.data = shorten(last.data, Math.max(1, Math.floor(length * 0.92) - spare));
    }
  }

  for (const sheet of isPreview ? sheets.slice(0, 2) : sheets) {
    const pair = [[sheet.front, front, 'front'], [sheet.back, back, 'back']].map(([slots, fields, side]) => (
      make('div', { class: `book-page book-cards is-${side}` }, ...slots.map((slot) => makeCard(slot, fields)))));
    press.bench.append(...pair);
    for (const page of pair) {
      for (const cell of page.children) fit(cell);
      press.add(page);
      page.remove();
    }
    placed.push(...sheet.front.filter(Boolean).map((slot) => slot.term.id));
    report(placed.length / sorted.length, `카드 ${number(placed.length)} / ${number(sorted.length)}장`);
    await rest(press.signal);
  }
  return { placed: isPreview && sheets.length > 2 ? null : placed, shortened };
}

// ── 바깥에서 쓰는 함수 ────────────────────────────────────

// options: { shape, paper, size, sort, range, fieldIds: Set(넣을 항목), blank, count, number, scope }
// 결과: { element, pages, terms, isWhole, notes: [안내], exam }
export async function makeBook(dictionary, options, { signal, report = () => {}, logo = '', address = '', isPreview = false } = {}) {
  await loadFonts();
  const terms = pickTerms(dictionary.terms, options.range);
  const isMain = (field) => options.shape !== 'dictionary' && (field.id === 'en' || field.id === 'ko'); // 사전형이 아니면 영문과 한글용어는 꼭 있어야 한다.
  const books = new Set(bookFields(dictionary.fields));
  const fields = dictionary.fields.filter((field) => isMain(field) || (books.has(field) && options.fieldIds.has(field.id)));
  const press = createPress({ ...options, signal });
  try {
    const maker = { dictionary: makeDictionaryBook, words: makeWords, exam: makeExamPaper, cards: makeCards }[options.shape];
    const result = await maker(press, { dictionary, options: { ...options, fields }, terms, logo, address, isPreview, report });
    const { placed, exam = null, shortened = 0 } = Array.isArray(result) || !result ? { placed: result } : result;
    const expected = exam ? exam.questions.length : terms.length;
    if (placed && (placed.length !== expected || new Set(placed).size !== expected)) throw new Error('빠지거나 겹친 용어가 있어 책을 만들지 않았습니다.');
    if (signal?.aborted) throw new Stopped();

    const notes = [];
    if (press.lostImages) notes.push(`불러오지 못한 그림 ${number(press.lostImages)}개를 뺐습니다.`);
    if (shortened) notes.push(`칸에 다 들어가지 않는 카드 ${number(shortened)}장은 글을 줄이고 …을 붙였습니다.`);
    const [width, height] = PAPERS[options.paper];
    const element = make('div', { class: `book ${press.look}${isPreview ? ' is-preview' : ''}` }, ...press.pages);
    element.style.setProperty('--page-width', `${width}mm`);
    element.style.setProperty('--page-height', `${height}mm`);
    return { element, pages: press.pages.length, terms: expected, isWhole: placed !== null, notes, exam };
  } finally {
    press.close();
  }
}

// 인쇄할 용지의 크기를 정한다. null이면 되돌린다.
export function setPaper(paper) {
  document.getElementById('book-paper')?.remove();
  document.body.classList.toggle('is-book', paper !== null);
  if (paper === null) return;
  const [width, height] = PAPERS[paper];
  document.head.append(make('style', { id: 'book-paper', text: `@page { size: ${width}mm ${height}mm; margin: 0; }` }));
}

// 인쇄 창을 연다. PDF로 저장할 때의 파일 이름이 되도록 제목을 잠깐 바꾼다.
export function printBook(name) {
  const title = document.title;
  document.title = name.replace(/[\\/:*?"<>|]/g, ' ');
  window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}

export const PRINT_GUIDE = [
  '대상: PDF 파일로 만들려면 ‘PDF로 저장’, 종이에 뽑으려면 프린터를 고릅니다.',
  '배율: ‘기본값’ 또는 ‘맞춤설정 100’으로 둡니다. ‘용지에 맞춤’을 고르면 글자가 작아집니다.',
  '머리글과 바닥글: 끕니다.',
  '배경 그래픽: 켭니다.',
];
