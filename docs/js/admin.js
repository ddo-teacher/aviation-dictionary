// 교사 화면의 시작점. 로그인, 용어 목록, 화면 바꾸기를 맡는다.
import { API_URL } from '../config.js';
import { createBookPanel } from './admin-book.js';
import { createEditor } from './admin-editor.js';
import { createCategories, createFields } from './admin-fields.js';
import { createImporter } from './admin-import.js';
import { createHistory, createReports, createTrash } from './admin-records.js';
import { createSchool } from './admin-school.js';
import { ApiError, createApi } from './api.js';
import { ask } from './ask.js';
import { categoryOf, makeTeacherDictionary } from './data.js';
import { icon, make } from './dom.js';
import { startMode } from './mode.js';
import { createSearch } from './search.js';
import { createTeacher } from './teacher.js';
import { createVirtualList } from './virtual-list.js';

const $ = (id) => document.getElementById(id);
const CHECK_AGAIN = 60 * 1000; // 화면으로 돌아왔을 때 1분이 지났으면 다른 교사가 고친 것이 있는지 확인한다.

let dictionary = null; // 로그인한 뒤에 받은 용어와 설정
let search = null;
let results = [];
let checkedAt = 0;
let listPlace = 0; // 목록이 가려지기 전에 보던 자리

const mode = startMode($('mode'));
for (const place of document.querySelectorAll('[data-icon]')) place.prepend(icon(place.dataset.icon));

const teacher = createTeacher({
  api: createApi(API_URL),
  onExpired() {
    const dialog = $('ask');
    if (dialog.open) dialog.close();
    showLogin('로그인이 풀렸습니다. 다시 로그인하면 작성 중이던 내용이 그대로 있습니다.');
  },
});

const editor = createEditor({
  teacher,
  onSaved: applyReply,
  onDeleted(id, { version }) {
    replaceTerms(dictionary.terms.filter((term) => term.id !== id), version);
    say('휴지통으로 옮겼습니다.');
  },
  onClosed() {
    const wasHidden = !$('list-scroller').clientHeight; // 휴대폰에서는 고치는 동안 목록이 가려진다.
    $('terms').classList.remove('is-editing');
    if (wasHidden) showListAgain();
    markSelected();
  },
  onHistory(term) {
    selectTab('history', term);
  },
});
const trash = createTrash({ teacher, onChanged: applyReply });
const history = createHistory({
  teacher, getDictionary: () => dictionary, onChanged: applyReply, onStale: reload, openTrash: () => selectTab('trash'),
});
const reports = createReports({
  teacher,
  getDictionary: () => dictionary,
  async openTerm(term) {
    if (!(await openTerm(term))) return;
    selectTab('terms');
    editor.focus();
  },
});
// 저장하지 않은 내용이 남을 수 있는 화면. refresh(자료), isDirty()
const panels = [createImporter, createFields, createCategories, createSchool].map((create) => create({ teacher, reload: reloadTo }));
const bookPanel = createBookPanel({ teacher });
let leaving = false;
window.addEventListener('beforeunload', (event) => { if (!leaving && panels.some((panel) => panel.isDirty())) event.preventDefault(); });

// ── 로그인 ────────────────────────────────────────────────

function showLogin(note, canLogin = true) {
  $('app').hidden = true;
  $('login').hidden = false;
  mode.inside(false);
  $('login-note').textContent = note;
  $('login-form').hidden = !canLogin;
  $('login-retry').hidden = true;
  $('login-message').textContent = '';
  if (canLogin) $($('login-name').value ? 'login-password' : 'login-name').focus();
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('login-name').value.trim();
  const password = $('login-password').value;
  const say = (text) => { $('login-message').textContent = text; };
  if ($('login-button').disabled) return;
  if (!name || !password.trim()) {
    say('이름과 비밀번호를 모두 입력해 주세요.');
    return;
  }
  $('login-button').disabled = true;
  say('확인하고 있습니다.');
  try {
    await teacher.enter(password, name);
    $('login-password').value = '';
    await start();
  } catch (error) {
    say(error.code === 'password_not_set'
      ? '교사 비밀번호가 아직 없습니다. 구글 시트의 [사전 관리 > 3. 교사 비밀번호 정하기]에서 먼저 정해 주세요.'
      : error.message || '문제가 생겼습니다. 잠시 뒤 다시 해 주세요.');
    $('login-password').focus();
  } finally {
    $('login-button').disabled = false;
  }
});

$('login-retry').addEventListener('click', start);

$('logout').addEventListener('click', async () => {
  if (!(await editor.canLeave())) return;
  if (panels.some((panel) => panel.isDirty())
    && !await ask('끝나지 않은 일이 있습니다', ['가져오던 표나 저장하지 않은 설정이 사라집니다.'], [['', '계속하기', 'main'], ['leave', '로그아웃', 'danger']])) return;
  leaving = true;
  editor.close();
  $('app').hidden = true;
  // 연결이 끊겨 서버에 알리지 못해도 이 탭의 열쇠는 지워지고, 서버의 로그인은 2시간 안에 끝난다.
  await teacher.leave().catch(console.warn);
  window.location.reload(); // 화면에 남은 용어와 학교 정보를 모두 치운다.
});

// ── 자료 받기 ─────────────────────────────────────────────

async function download() {
  const data = await teacher.call('teacherData');
  if (!Array.isArray(data.terms?.rows) || !Array.isArray(data.terms.fields) || !Array.isArray(data.editFields)) {
    throw new ApiError('bad_reply', '서버가 보낸 자료가 올바르지 않습니다.');
  }
  return data;
}

// 로그인한 뒤 첫 화면을 연다.
async function start() {
  $('login-form').hidden = true;
  $('login-retry').hidden = true;
  $('login-note').textContent = '용어를 불러오고 있습니다.';
  try {
    const data = await download();
    $('login').hidden = true;
    $('app').hidden = false;
    mode.inside(true);
    show(data);
  } catch (error) {
    if (error.code === 'invalid_key') return; // onExpired가 로그인 화면을 보여 준다.
    if (!error.code) console.error(error);
    $('login-note').textContent = error.code === 'bad_request'
      ? '서버가 아직 이전 버전입니다. 구글 시트에서 [사전 관리 > 1. 서버 업데이트]를 누른 뒤 다시 시도해 주세요.'
      : error.message;
    $('login-retry').hidden = false;
  }
}

let loading = null;
function reload() {
  loading ??= download().then(show, (error) => {
    if (error.code !== 'invalid_key') say(`${error.message} 목록이 최신이 아닐 수 있습니다.`);
  }).finally(() => { loading = null; });
  return loading;
}

// 설정을 저장하거나 가져온 뒤에 부른다. 먼저 받고 있던 자료가 저장하기 전의 것이면 한 번 더 받는다.
async function reloadTo(version) {
  await reload();
  if (dictionary.version < version) await reload();
}

function show(data) {
  if (!teacher.login) return; // 받는 사이에 로그인이 풀렸다.
  const isFirst = dictionary === null;
  // 받는 사이에 내가 저장한 것이 있으면 이미 지난 자료이다. 다시 받는다.
  if (!isFirst && data.version < dictionary.version) {
    setTimeout(reload, 1000);
    return;
  }
  dictionary = makeTeacherDictionary(data);
  checkedAt = Date.now();
  search = createSearch(dictionary);
  drawTop();
  fill($('category'), [['', '모든 분야'], ...dictionary.categories.map((c) => [c.code, `${c.code} ${c.name}`]),
    ...unknownCategories().map((code) => [code, `${code} (분야 시트에 없음)`])]);
  fill($('sort'), [['en', '영문순'], ['ko', '한글순'], ['abbr', '약어순'], ['updated', '최근 수정순']]);
  const names = Object.fromEntries(dictionary.fields.map((f) => [f.id, f.name]));
  $('list-head').replaceChildren(...[['en', '영문'], ['ko', '한글용어'], ['abbr', '약어'], ['category', '분야']]
    .map(([id, name]) => make('span', { class: `cell-${id}`, text: names[id] ?? name })), make('span', { class: 'cell-updated', text: '수정일시' }));
  drawList(!isFirst);
  editor.refresh(dictionary);
  drawPanels();
  $('terms').classList.toggle('is-editing', !$('editor').hidden);
  markSelected();
}

// 서버가 이전 버전이면 가져오기와 설정 화면을 숨기고 업데이트하는 방법을 알려 준다.
function drawPanels() {
  const ready = Array.isArray(dictionary.fieldSettings);
  bookPanel.refresh(dictionary);
  for (const tab of tabs) if (['import', 'fields', 'school', 'reports'].includes(tab.value)) tab.hidden = !ready;
  if (ready) for (const panel of panels) panel.refresh(dictionary);
  else say('가져오기와 설정을 쓰려면 구글 시트에서 [사전 관리 > 1. 서버 업데이트]를 누른 뒤 이 화면을 새로고침해 주세요.');
}

const unknownCategories = () => [...new Set(dictionary.terms.map((term) => term.categoryCode))]
  .filter((code) => code && !dictionary.categories.some((c) => c.code === code)).sort();

function fill(select, options) {
  const chosen = select.value;
  select.replaceChildren(...options.map(([value, text]) => make('option', { value, text })));
  if (options.some(([value]) => value === chosen)) select.value = chosen;
}

function drawTop() {
  const { name = '', title = '', logo = '' } = dictionary.school;
  $('school-title').textContent = title || '항공용어사전';
  $('school-name').textContent = name;
  const hasLogo = /^data:image\/(png|jpeg);base64,/.test(logo);
  if (hasLogo) $('school-logo').src = logo;
  $('school-logo').hidden = !hasLogo;
  const until = new Date(teacher.login.expiresAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  $('who').textContent = `${teacher.login.name} 선생님 · ${until}까지`;
}

// 저장하거나 되살린 용어 하나를 목록에 반영한다.
function applyReply({ term, version }) {
  const { terms, byId } = dictionary;
  replaceTerms(byId.has(term.id) ? terms.map((old) => (old.id === term.id ? term : old)) : [...terms, term], version);
}

function replaceTerms(terms, version = Infinity) {
  const missed = version > dictionary.version + 1; // 그 사이에 다른 사람이 고친 것이 있으므로 모두 다시 받는다.
  dictionary = { ...dictionary, terms, byId: new Map(terms.map((term) => [term.id, term])), version: missed ? dictionary.version : version };
  search = createSearch(dictionary);
  say('');
  drawList(true);
  editor.refresh(dictionary);
  drawPanels();
  markSelected();
  if (missed) reload();
}

function say(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !dictionary || !teacher.login || Date.now() - checkedAt < CHECK_AGAIN) return;
  checkedAt = Date.now();
  try {
    if ((await teacher.call('dataVersion')).version !== dictionary.version) await reload();
  } catch { /* 연결이 잠깐 끊긴 것은 알리지 않는다. 저장할 때 서버가 다시 비교한다. */ }
});

// ── 용어 목록 ─────────────────────────────────────────────

const list = createVirtualList({
  scroller: $('list-scroller'),
  box: $('term-list'),
  coverHeight: () => $('list-head').offsetHeight,
  makeRow(term) {
    const category = categoryOf(dictionary, term);
    const button = make('button', { class: 'row', type: 'button' },
      make('span', { class: 'cell-en', lang: 'en', text: term.en }),
      make('span', { class: 'cell-ko', text: term.ko }),
      make('span', { class: 'cell-abbr', text: term.abbr }),
      make('span', { class: 'cell-category' }, make('b', { text: category.code }), make('span', { class: 'category-name', text: ` ${category.name}` })),
      make('span', { class: 'cell-updated', text: term.updatedAt.slice(0, 16) }));
    button.addEventListener('click', () => openTerm(term));
    const li = make('li', { 'data-id': term.id }, button);
    li.style.setProperty('--category', category.color);
    if (term.id === editor.termId) button.setAttribute('aria-current', 'true');
    return li;
  },
  setOpen() {},
});

function drawList(keepPlace = false) {
  const sort = $('sort').value;
  results = search({ query: $('query').value, category: $('category').value, sort: sort === 'updated' ? 'en' : sort });
  if (sort === 'updated') results.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const total = dictionary.terms.length;
  $('count').textContent = results.length === total ? `용어 ${total.toLocaleString('ko-KR')}개`
    : `용어 ${total.toLocaleString('ko-KR')}개 중 ${results.length.toLocaleString('ko-KR')}개`;
  if (keepPlace) {
    list.replace(results);
    return;
  }
  $('list-scroller').scrollTop = 0;
  list.show(results);
}

function markSelected() {
  for (const button of $('term-list').querySelectorAll('.row')) {
    if (button.parentElement.dataset.id === editor.termId) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

async function openTerm(term) {
  if (term && term.id === editor.termId) return true;
  if (!(await editor.edit(term))) return false;
  say('');
  keepListPlace();
  $('terms').classList.add('is-editing');
  $('terms').scrollTop = 0;
  markSelected();
  if (mode.isPhone && term) $('editor-title').focus(); // 보기만 할 때 자판이 올라오지 않게 한다.
  else editor.focus();
  return true;
}

$('tools').addEventListener('submit', (event) => event.preventDefault());
$('query').addEventListener('input', () => drawList());
$('category').addEventListener('change', () => drawList());
$('sort').addEventListener('change', () => drawList());
$('add').addEventListener('click', () => openTerm(null));

// ── 화면 바꾸기 ───────────────────────────────────────────

const tabs = [...document.querySelectorAll('.tabs button[value]')];

// 가려진 칸은 스크롤 자리를 잊으므로 따로 적어 두었다가 되돌린다.
function keepListPlace() {
  if ($('list-scroller').clientHeight) listPlace = $('list-scroller').scrollTop;
}
function showListAgain() {
  $('list-scroller').scrollTop = listPlace;
  list.render();
}

// 휴대폰에서 자주 쓰지 않는 메뉴를 펼친다.
function openMore(open) {
  $('more').parentElement.classList.toggle('is-open', open);
  $('more').setAttribute('aria-expanded', open);
}
$('more').addEventListener('click', () => openMore($('more').getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', (event) => { if (!event.target.closest('.tabs')) openMore(false); });

// 다른 화면에 갔다 와도 작성 중이던 내용과 보던 자리는 그대로 남는다.
function selectTab(name, term = null) {
  const now = tabs.find((tab) => tab.hasAttribute('aria-current')).value;
  if (now !== name) say('');
  openMore(false);
  if (now === 'terms') keepListPlace();
  for (const tab of tabs) {
    if (tab.value === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
    $(tab.value).hidden = tab.value !== name;
  }
  if (name === 'book') bookPanel.show();
  else bookPanel.hide();
  if (name === 'reports') reports.show();
  if (name === 'trash') trash.show();
  if (name === 'history') history.show(term);
  if (name === 'terms' && now !== 'terms') showListAgain();
}
for (const tab of tabs) tab.addEventListener('click', () => selectTab(tab.value));

// ── 시작 ──────────────────────────────────────────────────

if (!API_URL.trim()) showLogin('서버 주소가 없습니다. docs/config.js에 주소를 넣은 뒤 다시 열어 주세요.', false);
else if (teacher.login) {
  $('login-name').value = teacher.login.name;
  await start();
} else showLogin('용어를 고치려면 로그인해 주세요.');
