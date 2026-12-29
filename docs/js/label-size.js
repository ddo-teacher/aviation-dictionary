// 분야 상자의 크기를 정한다. 분야코드와 분야 이름이 길어도 잘리지 않고, 모든 줄의 높이가 같아야 한다.
// 글자 너비는 조금 넉넉하게 어림한다. 단위는 글자 크기의 배수(em)이다.
const CODE = 0.9375; // 분야코드의 글자 크기(rem). student.css의 .term-code와 같게 적는다.
const NAME = 0.875; // 분야 이름의 글자 크기(rem). student.css의 .term-category와 같게 적는다.
const LINE = 1.25;
const NARROW = 3.5; // 글자가 들어갈 너비(rem)의 범위
const WIDE = 5.25;

function letterWidth(letter) {
  if (/[MW@%]/.test(letter)) return 1;
  if (/[A-Z]/.test(letter)) return 0.78;
  if (/[a-z0-9]/.test(letter)) return 0.66;
  if (/[\s.,·:;'|()/_-]/.test(letter)) return 0.5;
  return 0.96; // 한글 등
}

const widthOf = (text, size) => [...text].reduce((sum, letter) => sum + letterWidth(letter), 0) * size;

// 낱말 단위로 줄을 바꾸고, 한 줄보다 긴 낱말은 글자에서 나눈다.
function countLines(text, size, room) {
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const space = used ? 0.5 * size : 0;
    const width = widthOf(word, size);
    if (used + space + width <= room) {
      used += space + width;
      continue;
    }
    if (used) lines += 1;
    used = 0;
    for (const letter of word) {
      const step = letterWidth(letter) * size;
      if (used + step > room) {
        lines += 1;
        used = 0;
      }
      used += step;
    }
  }
  return lines;
}

// categories: [{ code, name }]. 글자가 들어갈 너비와 높이를 rem으로 돌려준다.
export function labelSize(categories) {
  const longest = Math.max(0, ...categories.flatMap(({ code, name }) => [
    widthOf(code, CODE), ...name.split(/\s+/).map((word) => widthOf(word, NAME)),
  ]));
  const width = Math.min(WIDE, Math.max(NARROW, longest));
  const height = Math.max(0, ...categories.map(({ code, name }) => (
    (code ? countLines(code, CODE, width) * CODE * LINE : 0) + (name ? countLines(name, NAME, width) * NAME * LINE : 0))));
  return { width: Number(width.toFixed(3)), height: Number(height.toFixed(3)) };
}
