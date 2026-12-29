// 교사 화면이 기기에 맞는 모양을 고르는지 검사한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { modeFor } from '../docs/js/mode.js';

const of = (width, height, touch) => modeFor({ width, short: Math.min(width, height), touch });

test('휴대폰은 세우거나 눕혀도 휴대폰 모양이다', () => {
  for (const [w, h] of [[320, 568], [360, 740], [390, 844], [430, 932]]) {
    assert.equal(of(w, h, true), 'phone');
    assert.equal(of(h, w, true), 'phone');
  }
});

test('태블릿은 세우면 휴대폰, 눕히면 PC 모양이다', () => {
  assert.equal(of(820, 1180, true), 'phone');
  assert.equal(of(1180, 820, true), 'pc');
});

test('PC는 창을 아주 좁게 줄였을 때만 휴대폰 모양이다', () => {
  assert.equal(of(1366, 768, false), 'pc');
  assert.equal(of(911, 512, false), 'pc'); // 배율 150%인 노트북
  assert.equal(of(600, 900, false), 'phone');
});

test('휴대폰 모양은 인쇄에 섞이지 않는다', () => {
  const css = readFileSync(new URL('../docs/css/admin-phone.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(css, /^@media screen \{[\s\S]*\}$/);
  assert.equal(css.slice(1).includes('@media'), false);
});
