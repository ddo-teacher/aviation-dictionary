// 화면에 보이는 줄만 그리는 목록. 용어가 5,000개여도 실제로 만드는 줄은 수십 개뿐이다.
import { RowPositions } from './row-positions.js';

const SPARE_ROWS = 10; // 빠르게 내릴 때 빈 곳이 보이지 않게 위아래로 더 그리는 줄 수

// scroller: 스크롤되는 칸, box: 목록이 들어갈 ul, coverHeight(): 위쪽에 고정된 검색창이 가리는 높이
// makeRow(item): li를 만든다. setOpen(li, item, open): 줄을 펼치거나 접은 모양으로 바꾼다.
export function createVirtualList({ scroller, box, coverHeight, makeRow, setOpen }) {
  let items = [];
  let rowHeight = 68; // 처음 그린 뒤 실제 높이로 바뀐다.
  let positions = new RowPositions(0, rowHeight);
  const nodes = new Map(); // 용어ID → 지금 그려 둔 li
  const opened = new Map(); // 펼친 용어ID → 높이

  const boxTop = () => box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const visibleTop = () => scroller.scrollTop + coverHeight() - boxTop();

  // 마지막으로 보던 자리: 맨 위에 보이는 줄의 번호와, 그 줄이 위로 가려진 정도
  let seen = { index: 0, hidden: 0, inList: false };
  function remember() {
    if (!scroller.clientHeight) return;
    const y = visibleTop();
    const index = positions.indexAt(y);
    seen = { index, hidden: y - positions.top(index), inList: y > 0 };
  }

  // 줄 높이가 바뀌어도 지금 보고 있는 줄이 제자리에 있도록 스크롤을 맞춘 뒤 다시 그린다.
  function layout(findAnchor = (index) => index) {
    const { hidden, inList } = seen;
    const index = findAnchor(seen.index);

    const rows = [];
    if (opened.size) {
      items.forEach((item, i) => {
        if (opened.has(item.id)) rows.push({ index: i, height: opened.get(item.id) });
      });
    }
    positions = new RowPositions(items.length, rowHeight, rows);
    box.style.height = `${positions.top(items.length)}px`;
    if (inList) {
      const moved = positions.top(index) + hidden - visibleTop();
      if (Math.abs(moved) > 0.5) scroller.scrollTop += moved;
    }
    remember();
    render();
  }

  function render() {
    if (!scroller.clientHeight) return; // 다른 탭을 보고 있다.
    const y = scroller.scrollTop - boxTop();
    const first = Math.max(0, positions.indexAt(y) - SPARE_ROWS);
    const last = Math.min(items.length - 1, positions.indexAt(y + scroller.clientHeight) + SPARE_ROWS);

    const wanted = new Set();
    for (let i = first; i <= last; i += 1) wanted.add(items[i].id);
    for (const [id, li] of nodes) {
      if (wanted.has(id)) continue;
      sizes.unobserve(li);
      li.remove();
      nodes.delete(id);
    }

    let next = box.firstElementChild;
    for (let i = first; i <= last; i += 1) {
      const item = items[i];
      let li = nodes.get(item.id);
      if (!li) {
        li = makeRow(item);
        if (opened.has(item.id)) setOpen(li, item, true);
        nodes.set(item.id, li);
      }
      li.style.top = `${positions.top(i)}px`;
      li.setAttribute('aria-setsize', items.length);
      li.setAttribute('aria-posinset', i + 1);
      if (li === next) next = next.nextElementSibling;
      else box.insertBefore(li, next);
      sizes.observe(li);
    }
  }

  // 줄을 펼치거나, 글자 크기나 화면 폭이 바뀌면 실제 높이를 다시 잰다. 화면에 그려지기 전에 불린다.
  const sizes = new ResizeObserver((entries) => {
    let changed = false;
    for (const { target } of entries) {
      const height = target.getBoundingClientRect().height;
      const { id } = target.dataset;
      if (!height || nodes.get(id) !== target) continue;
      if (opened.has(id)) {
        if (opened.get(id) !== height) changed = true;
        opened.set(id, height);
      } else if (Math.abs(rowHeight - height) > 0.01) {
        rowHeight = height;
        changed = true;
      }
    }
    if (changed) layout();
  });
  new ResizeObserver(() => render()).observe(scroller);
  scroller.addEventListener('scroll', () => {
    remember();
    render();
  }, { passive: true });

  function clearNodes() {
    for (const li of nodes.values()) sizes.unobserve(li);
    nodes.clear();
    box.replaceChildren();
  }

  return {
    // 새 검색 결과를 보여 준다. 모두 접힌 상태로 시작한다.
    show(newItems) {
      items = newItems;
      opened.clear();
      clearNodes();
      seen = { index: 0, hidden: 0, inList: false };
      layout();
    },
    // 자료가 새로 왔을 때. 보던 줄과 펼친 줄을 그대로 둔다.
    replace(newItems) {
      const places = new Map(newItems.map((item, index) => [item.id, index]));
      const oldItems = items;
      items = newItems;
      for (const id of opened.keys()) if (!places.has(id)) opened.delete(id);
      clearNodes();
      layout((index) => {
        const kept = oldItems.slice(index).find((item) => places.has(item.id)); // 보던 용어가 지워졌으면 그다음 용어
        return kept ? places.get(kept.id) : 0;
      });
    },
    toggle(id, open = !opened.has(id)) {
      if (open === opened.has(id)) return;
      const li = nodes.get(id);
      if (open) opened.set(id, rowHeight);
      else opened.delete(id);
      if (li) {
        setOpen(li, items.find((item) => item.id === id), open);
        if (open) opened.set(id, li.getBoundingClientRect().height);
      }
      layout();
    },
    scrollTo(index) {
      scroller.scrollTop = boxTop() + positions.top(index) - coverHeight();
      remember();
      render();
    },
    firstVisible: () => positions.indexAt(visibleTop() + 1),
    node: (id) => nodes.get(id),
    render,
  };
}
