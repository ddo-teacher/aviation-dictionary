// 서버 주소가 없을 때 쓰는 예시 용어를 검사한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as config from '../docs/config.js';
import { getDictionary } from '../docs/js/data.js';

test('config.js에는 API_URL만 있다', () => {
  assert.deepEqual(Object.keys(config), ['API_URL']);
  assert.equal(typeof config.API_URL, 'string');
});

test('API_URL이 비어 있을 때만 예시 용어를 쓴다', () => {
  assert.equal(getDictionary('').source, 'sample');
  assert.deepEqual(getDictionary('https://example.com/exec'), { source: 'server', data: null });
});

test('예시 용어는 10개이고 필수 항목이 모두 있다', () => {
  const { terms, categories } = getDictionary('').data;
  const codes = categories.map((c) => c.code);
  assert.equal(terms.length, 10);
  assert.equal(new Set(terms.map((t) => t.id)).size, 10);
  for (const term of terms) {
    for (const key of ['en', 'ko', 'description']) assert.ok(term[key].trim(), `${term.id}: ${key}`);
    assert.ok(codes.includes(term.categoryCode), `${term.id}: 분야코드`);
  }
});
