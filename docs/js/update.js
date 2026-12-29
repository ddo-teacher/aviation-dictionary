// 오프라인용 파일을 저장하는 서비스 워커를 켜고, 새 버전이 나오면 알려 준다.
// 화면을 스스로 새로고침하지 않는다. 학생이 버튼을 눌렀을 때만 바꾼다.
const RELOAD_ANYWAY = 4000; // 바뀌었다는 소식이 오지 않는 브라우저에서 기다리는 시간

// onReady: 새 버전으로 바꿀 수 있게 되었을 때 부른다.
export function startUpdates({ onReady, workers = navigator.serviceWorker, page = window }) {
  let registration = null;
  let hadWorker = Boolean(workers?.controller); // 처음 저장한 것은 새 버전이 아니다.
  let pressed = false;

  const reload = () => page.location.reload();

  function watch(worker) {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && registration.active) onReady();
    });
  }

  async function register() {
    try {
      registration = await workers.register('sw.js', { updateViaCache: 'none' });
      if (!registration) return; // 서비스 워커를 막아 둔 브라우저
    } catch (error) {
      console.warn('오프라인 기능을 켜지 못했습니다.', error);
      return;
    }
    if (registration.waiting && registration.active) onReady();
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
  }

  if (workers) {
    workers.addEventListener('controllerchange', () => {
      if (pressed) reload();
      else if (hadWorker) onReady(); // 다른 창에서 새 버전으로 바꾸었다. 이 창은 아직 이전 화면이다.
      hadWorker = true;
    });
    // 첫 화면을 그리는 일을 늦추지 않도록 다 열린 뒤에 시작한다.
    if (page.document.readyState === 'complete') register();
    else page.addEventListener('load', register, { once: true });
  }

  return {
    // 새 버전이 있는지 확인한다. 인터넷이 없으면 조용히 넘어간다.
    check: () => registration?.update().catch(() => {}),
    useNow() {
      pressed = true;
      if (!registration?.waiting) {
        reload();
        return;
      }
      registration.waiting.postMessage('use-now');
      page.setTimeout(reload, RELOAD_ANYWAY);
    },
  };
}
