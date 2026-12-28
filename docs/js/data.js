// 화면에 보여 줄 용어 자료를 고른다.
import { SAMPLE_DATA } from './sample-data.js';

// 서버 주소가 비어 있으면 예시 용어를 돌려준다.
// 서버에서 받아 오는 기능은 아직 없으므로, 주소가 있으면 data 없이 돌려준다.
export function getDictionary(apiUrl) {
  if (apiUrl.trim() === '') return { source: 'sample', data: SAMPLE_DATA };
  return { source: 'server', data: null };
}
