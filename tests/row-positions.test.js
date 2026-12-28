// 보이는 줄만 그리는 목록의 위치 계산을 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { RowPositions } from '../docs/js/row-positions.js';

test('펼친 줄이 있어도 하나씩 더한 것과 위치가 같다', () => {
  const opened = [{ index: 7, height: 200.5 }, { index: 0, height: 90 }, { index: 8, height: 300 }, { index: 19, height: 120 }];
  const positions = new RowPositions(20, 60, opened);
  let y = 0;
  for (let i = 0; i < 20; i += 1) {
    const height = opened.find((row) => row.index === i)?.height ?? 60;
    assert.equal(positions.top(i), y);
    for (const inside of [0, 1, height / 2, height - 0.1]) assert.equal(positions.indexAt(y + inside), i, `${i} + ${inside}`);
    y += height;
  }
  assert.equal(positions.top(20), y);
});

test('목록 밖의 위치는 첫 줄이나 마지막 줄로 본다', () => {
  const positions = new RowPositions(5000, 68);
  assert.equal(positions.indexAt(-100), 0);
  assert.equal(positions.indexAt(1e9), 4999);
  assert.equal(new RowPositions(0, 68).indexAt(10), 0);
});
