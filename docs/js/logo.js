// 로고 그림을 화면용과 인쇄용 두 크기로 줄인다. 브라우저 안에서만 하고, 원본은 어디에도 보내지 않는다.
const SCREEN = 256;
const PRINT = 1200;

// 긴 변을 max에 맞춘 크기. 작은 그림은 늘리지 않는다.
export function fitSize(width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

// 이름이 아니라 파일의 첫 부분을 보고 정한다. 다른 형식이면 빈 글자
export function imageType(buffer) {
  const bytes = new Uint8Array(buffer.slice(0, 8));
  const starts = (...head) => head.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return 'image/png';
  return starts(0xFF, 0xD8, 0xFF) ? 'image/jpeg' : '';
}

// 한 번에 많이 줄이면 선이 깨지므로 절반씩 줄인다.
function shrink(source, max) {
  const [width, height] = fitSize(source.width, source.height, max);
  let now = source;
  do {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(width, Math.ceil(now.width / 2));
    canvas.height = Math.max(height, Math.ceil(now.height / 2));
    const pen = canvas.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(now, 0, 0, canvas.width, canvas.height);
    now = canvas;
  } while (now.width > width || now.height > height);
  return now;
}

// { screen, print, width, height }. screen과 print는 { type, data(base64), url, width, height }
export async function readLogo(file) {
  const type = imageType(await file.arrayBuffer());
  if (!type) throw new Error('PNG나 JPG 그림만 쓸 수 있습니다.');
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('그림 파일을 열지 못했습니다. 다른 프로그램에서 PNG로 다시 저장한 뒤 넣어 주세요.');
  }
  const make = (max) => {
    const canvas = shrink(image, max);
    const url = canvas.toDataURL(type, 0.92);
    return { type, url, data: url.slice(url.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  };
  return { screen: make(SCREEN), print: make(PRINT), width: image.width, height: image.height };
}
