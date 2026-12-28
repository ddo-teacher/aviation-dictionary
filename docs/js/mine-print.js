// 내 단어장의 A4 단어장 출력. 책을 만드는 코드는 크므로 출력을 누를 때 불러온다.
import { make } from './dom.js';

const $ = (id) => document.getElementById(id);

export function createPrinter() {
  let stopper = null;
  let tools = null;
  let title = '';

  // 만든 단어장을 지운다. 용어가 바뀌거나 입장이 풀렸을 때도 부른다.
  function clear() {
    stopper?.abort();
    stopper = null;
    $('print-book').replaceChildren();
    tools?.setPaper(null);
    $('print-start').disabled = true;
    if ($('print').open) $('print').close();
  }

  async function open(dictionary, terms, name) {
    clear();
    const mine = new AbortController();
    stopper = mine;
    title = `항공용어사전 단어장 ${name}`;
    const say = (text) => { $('print-message').textContent = text; };
    say('단어장을 만들고 있습니다.');
    $('print').showModal();
    try {
      tools = await import('./book-pages.js');
      const { element, pages, terms: count } = await tools.makeBook(dictionary, {
        shape: 'words', paper: 'A4', size: 'normal', sort: 'en', scope: name,
        range: { kind: 'chosen', values: new Set(terms.map((term) => term.id)) },
        fieldIds: new Set(['abbr', 'description']),
      }, { signal: mine.signal });
      if (stopper !== mine) return;
      $('print-guide').replaceChildren(...tools.PRINT_GUIDE.map((text) => make('li', { text })));
      $('print-book').replaceChildren(element);
      tools.setPaper('A4');
      $('print-start').disabled = false;
      say(`${name} 용어 ${count.toLocaleString('ko-KR')}개를 A4 ${pages.toLocaleString('ko-KR')}쪽으로 만들었습니다.`);
    } catch (error) {
      if (stopper !== mine) return;
      console.warn(error);
      say('단어장을 만들지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.');
    }
  }

  $('print-start').addEventListener('click', () => tools.printBook(title));
  $('print').addEventListener('close', () => { if (stopper) clear(); });

  return { open, clear };
}
