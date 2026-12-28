// 교사 화면에서 묻는 창. 누른 버튼의 값을 돌려주고, 닫으면 null을 돌려준다.
import { make } from './dom.js';

// buttons: [[값, 글, 모양]]. 모양은 main(주 버튼)이나 danger(지우는 버튼)
export function ask(title, content, buttons) {
  const dialog = document.getElementById('ask');
  if (dialog.open) dialog.close();
  dialog.returnValue = ''; // Esc로 닫으면 지난번 값이 남기 때문에 비워 둔다.
  document.getElementById('ask-title').textContent = title;
  document.getElementById('ask-content').replaceChildren(...content.map((c) => (typeof c === 'string' ? make('p', { text: c }) : c)));
  document.getElementById('ask-buttons').replaceChildren(...buttons.map(([value, text, look]) => (
    make('button', { class: `button${look ? ` button-${look}` : ''}`, type: 'submit', value, text }))));
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue || null), { once: true });
  });
}
