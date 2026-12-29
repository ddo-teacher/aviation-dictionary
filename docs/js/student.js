// 학생 화면의 시작점. 어느 화면을 보여 줄지 정하고 입장, 탭, 오류 신고 창을 맡는다.
import { API_URL } from '../config.js';
import { createApi } from './api.js';
import { createCardsScreen } from './cards.js';
import { createTermFinder, makeDictionary, sampleDictionary } from './data.js';
import { icon } from './dom.js';
import { createFindScreen } from './find.js';
import { startInstallGuide } from './install.js';
import { createMineScreen } from './mine.js';
import { createQuizScreen } from './quiz.js';
import { openRecords } from './records.js';
import { createSession } from './session.js';
import { startSettings } from './settings.js';
import { startSpeech } from './speech.js';
import { openStore } from './store.js';
import { createTermView } from './term-view.js';
import { startUpdates } from './update.js';
import { VERSION } from './version.js';

const $ = (id) => document.getElementById(id);
const CHECK_AGAIN = 10 * 60 * 1000; // 앱으로 돌아왔을 때 10분이 지났으면 새 자료가 있는지 확인한다.

for (const place of document.querySelectorAll('[data-icon]')) place.prepend(icon(place.dataset.icon));
startSettings($('settings'));
startSpeech();
$('version').textContent = VERSION;
const installGuide = startInstallGuide();

// ── 화면 바꾸기 ───────────────────────────────────────────

// name: wait(기다리는 중), enter(입장), app(사전)
function showScreen(name) {
  for (const id of ['wait', 'enter', 'app']) $(id).hidden = id !== name;
}

function showWait(text, canRetry) {
  $('wait-text').textContent = text;
  $('wait-retry').hidden = !canRetry;
  showScreen('wait');
}

const sample = sampleDictionary(API_URL);
const store = await openStore();
const records = await openRecords(store);
const find = createFindScreen();
const cards = createCardsScreen({ records });
const quiz = createQuizScreen({ records, onFinished: () => mine.drawSummary() });
const mine = createMineScreen({
  records,
  onReplaced() {
    cards.reset();
    drawStars();
  },
  onCleared() {
    cards.forgetChoice();
    cards.reset();
    quiz.reset();
    drawStars();
  },
});

// ── 자료 보여 주기 ────────────────────────────────────────

function showDictionary(dictionary) {
  const view = createTermView(dictionary, {
    isStarred: (id) => records.has('stars', id),
    toggleStar(term) {
      records.toggleStar(term.id);
      drawStars();
      mine.drawSummary();
    },
    opened: (term) => records.addRecent(term.id),
    report: sample ? null : openReport,
    goTo(term) {
      records.addRecent(term.id);
      selectTab('find');
      find.goTo(term);
    },
    findTerm: createTermFinder(dictionary),
  });
  showScreen('app');
  find.show(dictionary, view);
  cards.show(dictionary);
  quiz.show(dictionary);
  mine.show(dictionary, view);
  installGuide.showOnce();
}

function drawStars() {
  for (const button of document.querySelectorAll('[data-star]')) {
    button.setAttribute('aria-pressed', records.has('stars', button.dataset.star));
  }
  for (const mark of document.querySelectorAll('[data-mark]')) mark.hidden = !records.has('stars', mark.dataset.mark);
}

let failed = false;
let checkedAt = 0;

const session = sample ? null : createSession({
  api: createApi(API_URL),
  store,
  view: {
    askCode(rejected) {
      for (const screen of [find, cards, quiz, mine]) screen.clear();
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
      $('report-text').value = '';
      $('report-term').textContent = '';
      $('notice').hidden = true;
      $('enter-message').textContent = rejected ? '입장 코드가 바뀌었습니다. 새 코드를 입력해 주세요.' : '';
      showScreen('enter');
      $('code').focus();
    },
    showLoading: () => showWait('용어를 받고 있습니다. 처음 한 번은 시간이 조금 걸립니다.', false),
    showDictionary: (saved) => showDictionary(makeDictionary(saved)),
    showProblem(error, hasDictionary) {
      failed = error !== null;
      checkedAt = Date.now();
      if (!hasDictionary) {
        showWait(error.message, true);
        return;
      }
      $('notice').hidden = !failed;
      if (failed) $('notice-text').textContent = `${error.message} 저장된 용어를 보여 주고 있습니다.`;
    },
  },
});

async function refresh(button) {
  button.disabled = true;
  await session.refresh().finally(() => { button.disabled = false; });
}
$('notice-retry').addEventListener('click', () => refresh($('notice-retry')));
$('wait-retry').addEventListener('click', () => refresh($('wait-retry')));

// 퀴즈나 카드를 보는 중에는 student.css가 이 안내를 숨긴다.
const updates = startUpdates({ onReady() { $('update').hidden = false; } });
$('update-now').addEventListener('click', () => {
  $('update-now').disabled = true;
  updates.useNow();
});

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  find.newDay();
  await records.reload();
  drawStars();
  cards.newDay();
  mine.drawSummary();
  if (Date.now() - checkedAt > CHECK_AGAIN) {
    if (!session) checkedAt = Date.now();
    session?.refresh();
    updates.check();
  }
});
window.addEventListener('online', () => { if (failed) session?.refresh(); });

// ── 입장 ──────────────────────────────────────────────────

$('enter-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('enter-button').disabled) return;
  const code = $('code').value.trim();
  if (!code) {
    $('enter-message').textContent = '입장 코드를 입력해 주세요.';
    return;
  }
  $('enter-button').disabled = true;
  $('enter-message').textContent = '확인하고 있습니다.';
  try {
    await session.enter(code);
    $('code').value = '';
  } catch (error) {
    $('enter-message').textContent = enterProblem(error);
    $('code').focus();
  } finally {
    $('enter-button').disabled = false;
  }
});

// 숫자 자판으로 시작한다. 예전에 정한 코드에는 글자가 있을 수 있어 글자 자판으로 바꿀 수 있게 한다.
$('code-letters').addEventListener('click', () => {
  $('code').inputMode = 'text';
  $('code-letters').hidden = true;
  $('code').focus();
});

// 코드가 틀린 것과 연결이 안 된 것을 분명히 구분해 알린다.
function enterProblem(error) {
  switch (error.code) {
    case 'wrong_code': return '입장 코드가 맞지 않습니다. 다시 확인해 주세요.';
    case 'offline': return '서버에 연결하지 못해 코드를 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.';
    case 'code_not_set': return '아직 입장 코드가 정해지지 않았습니다. 선생님께 알려 주세요.';
    case 'too_many': return `틀린 코드가 너무 많이 들어왔습니다. ${error.retryAfter || 60}초 뒤에 다시 해 주세요.`;
    default: return error.message || '문제가 생겼습니다. 잠시 뒤 다시 해 주세요.';
  }
}

// ── 탭 ────────────────────────────────────────────────────

const tabs = [...document.querySelectorAll('.tabs button')];
const screens = { find, cards, quiz, mine };

function selectTab(name) {
  const now = tabs.find((tab) => tab.hasAttribute('aria-current'));
  if (now.value === name) return false;
  screens[now.value]?.leave?.();
  for (const tab of tabs) {
    if (tab.value === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
    $(tab.value).hidden = tab.value !== name;
  }
  screens[name]?.enter?.();
  return true;
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    if (!selectTab(tab.value) && tab.value === 'find') find.toTop();
  });
}

// ── 설정 창과 오류 신고 창 ─────────────────────────────────

$('open-settings').addEventListener('click', () => $('settings').showModal());
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

// ── 로그아웃 ──────────────────────────────────────────────
// 학생용 코드로 확인하던 교사가 교사 화면으로 돌아갈 때 쓴다.

$('logout-part').hidden = sample !== null; // 예시로 볼 때는 입장이 없다.
$('open-logout').addEventListener('click', () => {
  $('settings').close();
  $('logout-message').textContent = '';
  $('logout').showModal();
});

$('logout-now').addEventListener('click', async () => {
  $('logout-now').disabled = true;
  $('logout-message').textContent = '로그아웃하고 있습니다.';
  try {
    const online = await canOpenTeacherPage();
    await session.leave(); // 창을 닫고 입장 화면을 보여 준다.
    if (online) window.location.assign('admin.html');
    else $('enter-message').textContent = '로그아웃했습니다. 인터넷에 연결되지 않아 교사 로그인 화면은 열지 못했습니다.';
  } catch (error) {
    console.warn(error);
    $('logout-message').textContent = '로그아웃하지 못했습니다. 잠시 뒤 다시 해 주세요.';
  } finally {
    $('logout-now').disabled = false;
  }
});

// 교사 화면은 기기에 저장하지 않으므로 인터넷이 없으면 열 수 없다.
async function canOpenTeacherPage() {
  try {
    return (await fetch('admin.html', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(4000) })).ok;
  } catch {
    return false;
  }
}

let reportTerm = null;

function openReport(term) {
  if (reportTerm?.id !== term.id) $('report-text').value = ''; // 같은 용어면 쓰던 글을 남겨 둔다.
  reportTerm = term;
  $('report-term').textContent = [term.en, term.ko].filter(Boolean).join(' · ');
  $('report-message').textContent = '';
  $('report-form').hidden = false;
  countReport();
  $('report').showModal();
}

function countReport() {
  $('report-count').textContent = `${$('report-text').value.length} / 200`;
}
$('report-text').addEventListener('input', countReport);

$('report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('report-send');
  const text = $('report-text').value.trim();
  if (button.disabled) return;
  if (!text) {
    $('report-message').textContent = '어디가 틀렸는지 적어 주세요.';
    return;
  }
  button.disabled = true;
  $('report-message').textContent = '보내고 있습니다.';
  const { id } = reportTerm;
  let message = '보냈습니다. 알려 주어서 고맙습니다.';
  let sent = true;
  try {
    await session.report(id, text);
  } catch (error) {
    sent = false;
    message = error.code === 'timeout'
      ? '보내졌는지 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.'
      : error.message || '보내지 못했습니다. 잠시 뒤 다시 해 주세요.';
  } finally {
    button.disabled = false;
  }
  if (reportTerm.id !== id) return; // 그 사이에 다른 용어의 창을 열었다.
  if (sent) {
    $('report-text').value = '';
    $('report-form').hidden = true;
  }
  $('report-message').textContent = message;
});

// ── 시작 ──────────────────────────────────────────────────

if (sample) {
  showDictionary(sample);
} else {
  await session.open();
}
