// 교사 화면의 학교 정보: 학교명, 로고, 학생 입장 코드
import { describeProblem } from './admin-editor.js';
import { ask } from './ask.js';
import { make } from './dom.js';
import { readLogo } from './logo.js';

const $ = (id) => document.getElementById(id);
const SCHOOL_KEYS = ['name', 'title', 'year'];

export function createSchool({ teacher, reload }) {
  const form = $('school-form');
  let start = { name: '', title: '', year: '' };
  let savedLogo = ''; // 지금 등록된 로고
  let chosen = null; // 고르기만 하고 아직 저장하지 않은 로고
  let busy = false;

  const values = () => Object.fromEntries(SCHOOL_KEYS.map((key) => [key, form.elements[key].value.trim()]));
  const isChanged = () => SCHOOL_KEYS.some((key) => values()[key] !== start[key]);
  const say = (name, text, isWrong = false) => {
    $(`${name}-message`).textContent = text;
    $(`${name}-message`).classList.toggle('is-wrong', isWrong);
  };

  function drawButtons() {
    for (const button of form.querySelectorAll('button')) button.disabled = busy || !isChanged();
    $('code-form').querySelector('button').disabled = busy;
    $('logo-save').disabled = busy || !chosen;
    $('logo-remove').disabled = $('logo-file').disabled = busy;
    $('logo-remove').hidden = !savedLogo;
  }

  function drawLogo() {
    const url = chosen?.screen.url ?? savedLogo;
    if (url) $('logo-preview').src = url;
    $('logo-preview').hidden = !url;
    $('logo-empty').hidden = Boolean(url);
    const size = ({ width, height }) => `${width}×${height}`;
    let text = '';
    if (chosen) {
      text = `화면용 ${size(chosen.screen)}, 인쇄용 ${size(chosen.print)} 크기로 저장합니다.`;
      if (Math.max(chosen.width, chosen.height) < 1200) text += ' 원본이 작아 책으로 인쇄하면 흐릴 수 있습니다.';
    }
    $('logo-size').textContent = text;
    drawButtons();
  }

  async function work(name, text, job) {
    if (busy) return;
    busy = true;
    drawButtons();
    say(name, text);
    try {
      say(name, await job());
    } catch (error) {
      if (!error.code) console.error(error);
      say(name, describeProblem(error), true);
      if (error.code === 'conflict') {
        start = values(); // 새 내용으로 바꿔 보여 준다.
        await reload(0);
      }
    } finally {
      busy = false;
      drawButtons();
    }
  }

  form.addEventListener('input', () => {
    say('school', isChanged() ? '저장하지 않은 내용이 있습니다.' : '');
    drawButtons();
  });
  form.addEventListener('reset', (event) => {
    event.preventDefault();
    for (const key of SCHOOL_KEYS) form.elements[key].value = start[key];
    say('school', '');
    drawButtons();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!isChanged()) return;
    work('school', '저장하고 있습니다.', async () => {
      const { version } = await teacher.call('saveSchool', { before: start, values: values() });
      start = values();
      await reload(version);
      return '저장했습니다. 학생이 앱을 다시 열면 바뀐 내용이 보입니다.';
    });
  });

  // ── 로고 ──

  $('logo-file').addEventListener('change', async () => {
    const [file] = $('logo-file').files;
    $('logo-file').value = ''; // 같은 파일을 다시 골라도 불리게 한다.
    if (!file) return;
    try {
      chosen = await readLogo(file);
      say('logo', '아직 저장하지 않았습니다. 모양을 확인하고 [로고 저장]을 눌러 주세요.');
    } catch (error) {
      chosen = null;
      say('logo', error.message, true);
    }
    drawLogo();
  });
  $('logo-save').addEventListener('click', () => work('logo', '로고를 저장하고 있습니다.', async () => {
    const part = ({ type, data }) => ({ type, data });
    const { version } = await teacher.call('saveLogo', { logo: { screen: part(chosen.screen), print: part(chosen.print) } });
    savedLogo = chosen.screen.url;
    chosen = null;
    await reload(version);
    drawLogo();
    return '로고를 저장했습니다. 학생이 앱을 다시 열면 보입니다.';
  }));
  $('logo-remove').addEventListener('click', async () => {
    if (!await ask('로고를 뺄까요?', ['학생 화면과 교사 화면에서 로고가 사라집니다. 드라이브에 저장한 파일은 남습니다.'], [['', '취소', 'main'], ['remove', '로고 빼기', 'danger']])) return;
    work('logo', '로고를 빼고 있습니다.', async () => {
      const { version } = await teacher.call('saveLogo', { logo: null });
      savedLogo = '';
      chosen = null;
      await reload(version);
      drawLogo();
      return '로고를 뺐습니다.';
    });
  });

  // ── 입장 코드 ──

  $('code-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = $('code-input').value.normalize('NFC').trim();
    if (!/^[0-9]{4}$/.test(code)) {
      say('code', '숫자 4자리로 정해 주세요.', true);
      return;
    }
    if (busy || !await ask('학생 입장 코드를 바꿀까요?', [
      '저장하면 지금 코드는 바로 쓸 수 없고, 모든 학생이 새 코드를 입력해야 합니다.',
      '새 코드는 저장한 직후 한 번만 보여 줍니다.',
    ], [['', '취소', 'main'], ['save', '새 코드로 바꾸기', 'danger']])) return;
    await work('code', '저장하고 있습니다.', async () => {
      await teacher.call('saveStudentCode', { code });
      $('code-input').value = '';
      ask('새 입장 코드를 저장했습니다', [
        '이 창을 닫으면 다시 볼 수 없습니다. 지금 적어 두세요.', make('p', { class: 'new-code', text: code }),
      ], [['', '적어 두었습니다', 'main']]).then(() => document.getElementById('ask-content').replaceChildren());
      return '입장 코드를 바꿨습니다.';
    });
  });

  return {
    isDirty: () => isChanged() || chosen !== null || $('code-input').value !== '',
    refresh({ school }) {
      savedLogo = /^data:image\/(png|jpeg);base64,/.test(school.logo) ? school.logo : '';
      if (!isChanged()) {
        start = Object.fromEntries(SCHOOL_KEYS.map((key) => [key, school[key] ?? '']));
        for (const key of SCHOOL_KEYS) form.elements[key].value = start[key];
      }
      drawLogo();
    },
  };
}
