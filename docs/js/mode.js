// 교사 화면의 모양: 휴대폰(phone)이나 PC(pc). 자동이면 기기에 맞춰 정하고, 직접 고른 것은 이 기기에만 저장한다.
const KEY = 'aviation-dictionary.teacher-mode';
export const MODES = ['auto', 'pc', 'phone'];
const PC_WIDTH = 1280; // 휴대폰에서 PC 모양을 고르면 이 폭으로 그리고 줄여서 보여 준다.

// width: 창의 폭, short: 기기 화면의 짧은 변, touch: 손가락으로 쓰는 기기인지
// 휴대폰은 눕혀도 휴대폰이다. 태블릿은 세우면 휴대폰, 눕히면 PC 모양이 맞다.
export function modeFor({ width, short, touch }) {
  if (touch) return short < 500 || width < 1000 ? 'phone' : 'pc';
  return width < 800 ? 'phone' : 'pc'; // PC에서는 창을 아주 좁게 줄였을 때만
}

export function startMode(select) {
  const root = document.documentElement;
  const viewport = document.querySelector('meta[name="viewport"]');
  const normal = viewport.content;
  let chosen = 'auto';
  let isInside = false; // 로그인 화면은 늘 기기의 폭에 맞춘다.
  try {
    const saved = localStorage.getItem(KEY);
    if (MODES.includes(saved)) chosen = saved;
  } catch { /* 저장을 막아 둔 브라우저 */ }

  function apply() {
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const found = modeFor({ width: window.innerWidth, short: Math.min(screen.width, screen.height), touch });
    const mode = chosen === 'auto' || !isInside ? found : chosen;
    const content = isInside && chosen === 'pc' && touch ? `width=${PC_WIDTH}` : normal;
    if (viewport.content !== content) viewport.content = content;
    root.dataset.mode = mode;
  }

  select.value = chosen;
  select.addEventListener('change', () => {
    chosen = select.value;
    try {
      localStorage.setItem(KEY, chosen);
    } catch { /* 저장하지 못해도 지금 화면에는 적용된다. */ }
    apply();
  });
  // PC 모양을 고른 휴대폰은 창의 폭이 1280으로 바뀌므로, 자동일 때만 다시 살핀다.
  window.addEventListener('resize', () => { if (chosen === 'auto' || !isInside) apply(); });
  apply();

  return {
    get isPhone() { return root.dataset.mode === 'phone'; },
    // 로그인했거나 로그인 화면으로 돌아왔다.
    inside(value) {
      isInside = value;
      apply();
    },
  };
}
