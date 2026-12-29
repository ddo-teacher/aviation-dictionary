// 사용 설명서가 실제 화면, 시트와 어긋나지 않는지 검사한다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { createGoogle } from './helpers/fake-google.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const GUIDE = /<section id="guide"[\s\S]*?\n {6}<\/section>/;
const NAME = '활용설명서';

const ready = (prepare) => {
  const google = createGoogle();
  prepare?.(google);
  google.run('updateServer');
  google.run('setup');
  return google;
};

test('설명서에 적은 버튼과 메뉴의 이름이 실제 화면에 있다', () => {
  const pages = ['docs/index.html', 'docs/admin.html'].map(read);
  const screens = pages.map((page) => page.replace(GUIDE, '')).join('')
    + readdirSync(new URL('../docs/js/', import.meta.url)).map((name) => read(`docs/js/${name}`)).join('');
  for (const page of pages) {
    const names = [...page.match(GUIDE)[0].matchAll(/<b class="ui">([^<]+)<\/b>/g)].map(([, name]) => name);
    assert.ok(names.length > 20);
    assert.deepEqual(names.filter((name) => !screens.includes(name)), []);
  }
});

test('교사 설명서의 차례는 모두 이어지는 곳이 있다', () => {
  const guide = read('docs/admin.html').match(GUIDE)[0];
  const links = [...guide.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id);
  assert.ok(links.length > 5);
  for (const id of links) assert.ok(guide.includes(`id="${id}"`), id);
});

test('비어 있는 시트1이 활용설명서가 되고, 자료가 바뀐 것으로 세지 않는다', () => {
  const google = ready();
  google.book.insertSheet('임시', 0);
  const version = google.props.map.get('DATA_VERSION');
  google.sheets.delete(NAME);
  google.sheet('임시').setName('시트1');
  google.run('setup');
  assert.equal([...google.sheets.keys()][0], NAME);
  assert.ok(!google.sheets.has('시트1'));
  assert.equal(google.sheet(NAME).table[0][0], '구글 시트 활용 설명서');
  assert.equal(google.props.map.get('DATA_VERSION'), version);
});

test('시트1에 글자가 있으면 그대로 두고 설명서를 맨 앞에 새로 만든다', () => {
  const google = ready((g) => {
    g.book.insertSheet('시트1').getRange(1, 1).setValues([['선생님의 메모']]);
  });
  assert.deepEqual([...google.sheets.keys()].slice(0, 2), [NAME, '시트1']);
  assert.deepEqual(google.sheet('시트1').table, [['선생님의 메모']]);
});

test('설명서에 더한 글은 처음 설정을 다시 눌러도 남는다', () => {
  const google = ready();
  google.sheet(NAME).getRange(1, 1).setValues([['우리 학교 설명서']]);
  const { writes } = google.sheet(NAME);
  google.run('setup');
  assert.equal(google.sheet(NAME).table[0][0], '우리 학교 설명서');
  assert.equal(google.sheet(NAME).writes, writes);
});

test('시트 설명서에 자료 시트와 메뉴가 빠짐없이 있고, 수식으로 바뀐 칸이 없다', () => {
  const google = ready();
  const table = google.sheet(NAME).table;
  const first = table.map((row) => row[0]);
  for (const name of [...google.sheets.keys()].filter((n) => n !== NAME)) assert.ok(first.includes(name), name);
  const menus = [...read('loader/Loader.gs').matchAll(/addItem\('([^']+)'/g)].map(([, name]) => name);
  assert.equal(menus.length, 4);
  for (const name of menus) assert.ok(first.includes(name), name);
  assert.ok(!table.flat().includes('#수식 실행됨'));
});
