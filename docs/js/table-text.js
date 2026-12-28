// 엑셀에서 복사한 글과 CSV 파일을 줄과 칸으로 나눈다. 화면과 상관없이 동작한다.

// 파일의 글자를 읽는다. UTF-8이 아니면 EUC-KR(엑셀의 기본 CSV)로 읽는다.
// broken: 읽지 못한 글자가 섞여 있다.
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  const starts = (...head) => head.every((byte, i) => bytes[i] === byte);
  if (starts(0x50, 0x4B) || starts(0xD0, 0xCF, 0x11, 0xE0)) {
    throw new Error("엑셀 파일은 바로 읽을 수 없습니다. 엑셀에서 표를 복사해 붙여 넣거나, '다른 이름으로 저장'에서 CSV를 골라 저장한 파일을 넣어 주세요.");
  }
  const read = (encoding, options) => new TextDecoder(encoding, options).decode(bytes);
  if (starts(0xFF, 0xFE)) return { text: read('utf-16le'), broken: false }; // 엑셀의 '유니코드 텍스트'
  try {
    return { text: read('utf-8', { fatal: true }), broken: false };
  } catch {
    const text = read('euc-kr');
    return { text, broken: text.includes('\uFFFD') };
  }
}

// 엑셀에서 복사한 글은 탭으로, CSV는 쉼표(드물게 세미콜론)로 칸을 나눈다.
function findSeparator(text) {
  const first = text.replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).find((line) => line.trim()) ?? '';
  if (first.includes('\t')) return '\t';
  return first.includes(';') && !first.includes(',') ? ';' : ',';
}

// 따옴표로 감싼 칸을 읽는다. 감싼 것이 아니라 내용에 따옴표가 있을 뿐이면 null을 돌려준다.
function readQuoted(text, start, separator) {
  let end = start + 1;
  for (;;) {
    end = text.indexOf('"', end);
    if (end < 0) return null;
    if (text[end + 1] !== '"') break;
    end += 2;
  }
  const next = text[end + 1];
  if (next !== undefined && next !== separator && next !== '\n' && next !== '\r') return null;
  const inside = text.slice(start + 1, end);
  // 엑셀은 줄바꿈·탭·따옴표가 있을 때만 칸을 감싼다. 그 밖의 "글"은 따옴표까지 내용이다.
  if (separator === '\t' && !/[\t\n\r]|""/.test(inside)) return null;
  return { value: inside.replaceAll('""', '"'), end: end + 1 };
}

// 줄마다 칸의 배열을 돌려준다. 빈 줄도 남겨 두어 줄 번호가 엑셀과 맞게 한다.
export function parseTable(source) {
  const text = source.replace(/^\uFEFF/, '');
  const separator = findSeparator(text);
  const rows = [];
  let row = [];
  let at = 0;
  while (at < text.length) {
    const quoted = text[at] === '"' ? readQuoted(text, at, separator) : null;
    let end = quoted?.end ?? at;
    if (!quoted) while (end < text.length && text[end] !== separator && text[end] !== '\n' && text[end] !== '\r') end += 1;
    row.push(quoted ? quoted.value.replace(/\r\n?/g, '\n') : text.slice(at, end));
    if (text[end] === separator) {
      at = end + 1;
      if (at === text.length) row.push('');
      continue;
    }
    rows.push(row);
    row = [];
    at = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
  }
  if (row.length) rows.push(row);
  return rows;
}
