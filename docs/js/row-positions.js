// 목록에서 각 줄의 위치를 계산한다. 접힌 줄은 높이가 모두 같고, 펼친 줄만 따로 기억한다.
export class RowPositions {
  // opened: [{ index, height }] 펼친 줄의 번호와 높이
  constructor(count, rowHeight, opened = []) {
    this.count = count;
    this.rowHeight = rowHeight;
    this.extras = opened
      .map(({ index, height }) => ({ index, extra: height - rowHeight }))
      .sort((a, b) => a.index - b.index);
  }

  // index번째 줄의 위쪽 위치. index가 count이면 목록 전체 높이이다.
  top(index) {
    let y = index * this.rowHeight;
    for (const row of this.extras) {
      if (row.index >= index) break;
      y += row.extra;
    }
    return y;
  }

  // 위치 y에 걸친 줄의 번호
  indexAt(y) {
    let shift = 0; // 지나온 펼친 줄 때문에 밀린 만큼
    for (const { index, extra } of this.extras) {
      const top = index * this.rowHeight + shift;
      if (y < top) break;
      if (y < top + this.rowHeight + extra) return index;
      shift += extra;
    }
    return Math.max(0, Math.min(this.count - 1, Math.floor((y - shift) / this.rowHeight)));
  }
}
