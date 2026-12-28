// 발음 듣기. 기기에 내장된 영어 음성을 쓴다. 영어 음성이 없으면 버튼을 숨긴다.
const speech = window.speechSynthesis;
let voice = null;
let speaking = null; // 말하는 도중에 사라지지 않게 붙잡아 둔다.

function pickVoice() {
  const english = speech.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));
  const american = (list) => list.find((v) => /^en[-_]us/i.test(v.lang)) ?? list[0];
  voice = american(english.filter((v) => v.localService)) ?? american(english) ?? null;
  document.body.classList.toggle('can-speak', voice !== null);
}

// 음성 목록은 화면이 열린 뒤 늦게 도착하기도 한다.
export function startSpeech() {
  if (!speech || !window.SpeechSynthesisUtterance) return;
  pickVoice();
  speech.addEventListener?.('voiceschanged', pickVoice);
}

export function speak(text) {
  if (!voice) return;
  speech.cancel();
  speaking = new SpeechSynthesisUtterance(text);
  speaking.voice = voice;
  speaking.lang = voice.lang.replace('_', '-');
  speaking.rate = 0.9;
  speech.speak(speaking);
}
