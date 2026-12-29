// 화면 밝기와 글자 크기. 이 기기에만 저장한다.
const CHOICES = { theme: ['auto', 'light', 'dark'], size: ['normal', 'medium', 'large'] };

function read(name) {
  try {
    const value = localStorage.getItem(`aviation-dictionary.${name}`);
    return CHOICES[name].includes(value) ? value : CHOICES[name][0];
  } catch {
    return CHOICES[name][0]; // 저장을 막아 둔 브라우저
  }
}

function apply(name, value) {
  document.documentElement.dataset[name] = value;
}

export function startSettings(dialog) {
  for (const name of Object.keys(CHOICES)) {
    const value = read(name);
    apply(name, value);
    for (const input of dialog.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === value;
      input.addEventListener('change', () => {
        apply(name, input.value);
        try {
          localStorage.setItem(`aviation-dictionary.${name}`, input.value);
        } catch { /* 저장하지 못해도 지금 화면에는 적용된다. */ }
      });
    }
  }
}
