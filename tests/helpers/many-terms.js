// 속도를 재기 위한 예시 용어를 count개 만든다. 낱말을 섞어 지어낸 것으로 실제 용어 자료가 아니다.
import { SAMPLE_DATA } from '../../docs/js/sample-data.js';

const FRONT = [['Main', '주'], ['Forward', '전방'], ['Aft', '후방'], ['Upper', '상부'], ['Lower', '하부'], ['Digital', '디지털'],
  ['Hydraulic', '유압'], ['Electric', '전기'], ['Standby', '예비'], ['Primary', '1차'], ['Outer', '바깥쪽'], ['Variable', '가변']];
const MIDDLE = [['Fuel', '연료'], ['Pressure', '압력'], ['Control', '조종'], ['Oil', '윤활유'], ['Speed', '속도'], ['Cabin', '객실'],
  ['Brake', '제동'], ['Turbine', '터빈'], ['Altitude', '고도'], ['Rudder', '방향타'], ['Flap', '플랩'], ['Exhaust', '배기']];
const BACK = [['Valve', '밸브'], ['Sensor', '감지기'], ['Pump', '펌프'], ['Panel', '판'], ['Indicator', '지시계'], ['Unit', '장치'],
  ['Switch', '스위치'], ['Filter', '여과기'], ['Actuator', '작동기'], ['Line', '배관']];

export function manyTerms(count = 5000) {
  const { categories } = SAMPLE_DATA;
  const rows = Array.from({ length: count }, (_, i) => {
    const parts = [FRONT[i % 12], MIDDLE[Math.floor(i / 12) % 12], BACK[Math.floor(i / 144) % 10]];
    const number = Math.floor(i / 1440) + 1;
    const en = `${parts.map((p) => p[0]).join(' ')} ${number}`;
    const ko = `${parts.map((p) => p[1]).join(' ')} ${number}`;
    const abbr = i % 3 ? '' : `${parts.map((p) => p[0][0]).join('')}${number}`;
    const category = categories[i % categories.length];
    const description = `${ko}의 뜻을 설명하는 예시 문장이다. ${parts[1][1]} 계통에서 쓰이며, 점검할 때는 연결 부위와 작동 상태를 확인한다. `
      + '속도를 재기 위해 실제 해설과 비슷한 길이로 적은 글이며 내용은 사실과 다를 수 있다.';
    return [`T${String(i + 1).padStart(5, '0')}`, en, ko, abbr, category.name, category.code, description];
  });
  return { ...SAMPLE_DATA, version: 1, terms: { fields: SAMPLE_DATA.terms.fields, rows } };
}
