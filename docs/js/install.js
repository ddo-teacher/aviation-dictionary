// 홈 화면에 추가하는 방법을 처음 한 번 알려 준다. 화면 설정에서 다시 볼 수 있다.
import { make } from './dom.js';

const $ = (id) => document.getElementById(id);
const SEEN = 'aviation-dictionary.install-guide';

// 쓰는 기기와 브라우저: iphone, galaxy(삼성 인터넷), android(그 밖의 안드로이드), pc
export function deviceOf({ userAgent, maxTouchPoints = 0 }) {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iphone'; // 아이패드는 맥이라고 알린다.
  if (/SamsungBrowser/.test(userAgent)) return 'galaxy';
  return /Android/.test(userAgent) ? 'android' : 'pc';
}

// 카카오톡 같은 앱 안에서 열면 홈 화면에 추가할 수 없다.
export const isInsideApp = (userAgent) => /KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|\bLine\/|DaumApps|; wv\)/i.test(userAgent);

const GUIDES = {
  iphone: {
    name: '아이폰·아이패드 (사파리)',
    steps: [
      '화면의 공유 버튼(네모에서 화살표가 위로 나온 모양)을 누릅니다. 보이지 않으면 주소 옆의 점 세 개(…)를 누르고 ‘공유’를 고릅니다.',
      '목록을 내려 ‘홈 화면에 추가’를 누릅니다. 보이지 않으면 ‘더 보기’를 누릅니다.',
      '‘웹 앱으로 열기’가 보이면 켠 채로 두고 ‘추가’를 누릅니다.',
    ],
    notes: [
      '홈 화면의 앱과 사파리는 기록을 따로 저장합니다. 앱을 처음 열면 입장 코드를 한 번 더 입력하세요.',
      '사파리에서 공부한 기록은 [내 단어장 > 기록 관리]의 ‘기록 내보내기’로 파일을 만든 뒤, 앱에서 ‘기록 가져오기’로 옮길 수 있습니다.',
    ],
  },
  galaxy: {
    name: '갤럭시 (삼성 인터넷)',
    steps: [
      '오른쪽 아래의 메뉴 버튼(줄 세 개)을 누릅니다.',
      '‘현재 페이지 추가’를 누르고 ‘홈 화면’을 고릅니다.',
      '‘추가’를 누릅니다.',
    ],
    notes: ['공부하던 브라우저에서 추가하세요. 삼성 인터넷과 Chrome은 기록을 따로 저장합니다.'],
  },
  android: {
    name: '갤럭시 등 안드로이드 (Chrome)',
    steps: [
      '오른쪽 위의 점 세 개(⋮)를 누릅니다.',
      '‘홈 화면에 추가’를 누릅니다.',
      '‘설치’나 ‘추가’를 누릅니다.',
    ],
    notes: ['공부하던 브라우저에서 추가하세요. 삼성 인터넷과 Chrome은 기록을 따로 저장합니다.'],
  },
};

export function guidesFor(browser) {
  const device = deviceOf(browser);
  return device === 'pc' ? Object.values(GUIDES) : [GUIDES[device]];
}

const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function wasSeen() {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return true; // 저장을 막아 둔 브라우저에서는 열 때마다 뜨지 않게 한다.
  }
}

function draw() {
  const guides = guidesFor(navigator);
  const list = (tag, texts) => make(tag, {}, ...texts.map((text) => make('li', { text })));
  $('install-guide').replaceChildren(
    ...(isInsideApp(navigator.userAgent)
      ? [make('p', { class: 'install-note', text: '지금은 다른 앱 안에서 열려 있어 추가할 수 없습니다. 아이폰은 사파리, 갤럭시는 삼성 인터넷이나 Chrome에서 이 주소를 다시 열어 주세요.' })] : []),
    ...guides.flatMap(({ name, steps, notes }) => [make('h3', { text: name }), list('ol', steps), list('ul', notes)]),
  );
}

export function startInstallGuide() {
  let prompt = null; // 브라우저가 바로 추가하는 창을 빌려주면 여기에 담는다.
  const drawButton = () => { $('install-now').hidden = prompt === null; };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // 브라우저가 따로 띄우는 안내는 막고 우리 버튼을 쓴다.
    prompt = event;
    drawButton();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    if ($('install').open) $('install').close();
  });
  $('install-now').addEventListener('click', async () => {
    const used = prompt;
    prompt = null; // 한 번만 쓸 수 있다.
    drawButton();
    await used.prompt();
  });

  function open() {
    draw();
    drawButton();
    $('install').showModal();
  }

  $('open-install').hidden = isInstalled();
  $('open-install').addEventListener('click', () => {
    $('settings').close();
    open();
  });

  return {
    // 휴대폰에서 처음 입장했을 때 한 번만 보여 준다.
    showOnce() {
      if (isInstalled()) {
        navigator.storage?.persist?.().catch(() => {}); // 기기의 자리가 모자라도 학습 기록을 먼저 지우지 않게 부탁한다.
        return;
      }
      if (wasSeen() || deviceOf(navigator) === 'pc' || document.querySelector('dialog[open]')) return;
      try {
        localStorage.setItem(SEEN, new Date().toISOString());
      } catch { /* wasSeen에서 이미 걸러진다. */ }
      open();
    },
  };
}
