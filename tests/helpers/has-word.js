// 글 속에 word가 따로 떨어져 있는지 본다. 4자리 숫자는 무작위로 만든 긴 열쇠 속에 우연히 들어갈 수 있어 구분한다.
export function hasWord(text, word) {
  return new RegExp(`(?<![0-9A-Za-z+/_-])${word}(?![0-9A-Za-z+/_-])`).test(text);
}
