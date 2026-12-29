// 분야 상자의 크기를 검사한다. 분야코드와 이름은 지어낸 것이다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { labelSize } from '../docs/js/label-size.js';

const size = (...list) => labelSize(list.map(([code, name]) => ({ code, name })));

test('짧은 분야코드는 좁은 상자에 두 줄(코드와 이름)로 들어간다', () => {
  const { width, height } = size(['AE', '기체'], ['EN', '엔진']);
  assert.equal(width, 3.5);
  assert.ok(height > 2 && height < 2.3);
});

test('긴 분야코드가 있으면 상자가 넓어지고, 더 길면 줄을 늘려 모두 넣는다', () => {
  const short = size(['AE', '기체']);
  const middle = size(['AE', '기체'], ['AEROD', '기체']);
  const long = size(['AE', '기체'], ['ABCDEFGHIJKLMNOPQRST', '아주 긴 분야 이름을 적은 경우']);
  assert.ok(middle.width > short.width && middle.height === short.height);
  assert.equal(long.width, 5.25);
  assert.ok(long.height > middle.height * 2);
});

test('분야가 없거나 비어 있어도 동작한다', () => {
  assert.deepEqual(size(), { width: 3.5, height: 0 });
  assert.deepEqual(size(['', '']), { width: 3.5, height: 0 });
});
