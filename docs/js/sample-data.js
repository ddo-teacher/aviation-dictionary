// 직접 지은 예시 용어 10개. 실제 용어 자료는 이 저장소에 넣지 않는다.
// 분야 이름과 코드도 예시이다. 서버가 보내는 자료와 같은 모양이다.
const field = (id, name, type, list, detail, search) => ({ id, name, type, list, detail, book: id !== 'categoryCode', search });

export const SAMPLE_DATA = {
  school: { name: '', title: '항공용어사전', year: '', logo: '' },
  fields: [
    field('en', '영문', '짧은 글', true, true, true),
    field('ko', '한글용어', '짧은 글', true, true, true),
    field('abbr', '약어', '짧은 글', true, true, true),
    field('description', '해설', '긴 글', false, true, true),
    field('category', '분야', '선택', true, true, false),
    field('categoryCode', '분야코드', '선택', false, true, false),
  ],
  categories: [
    { code: 'AE', name: '항공역학', color: '#0B5C8A' },
    { code: 'EN', name: '엔진', color: '#9A4F16' },
    { code: 'AF', name: '기체', color: '#1E7B4C' },
    { code: 'AV', name: '항공전자', color: '#6A4C93' },
  ],
  terms: {
    fields: ['id', 'en', 'ko', 'abbr', 'category', 'categoryCode', 'description'],
    rows: [
      ['S001', 'Lift', '양력', '', '항공역학', 'AE',
        '날개 주위로 공기가 흐를 때 흐름의 직각 방향으로 생겨 항공기를 떠받치는 힘.'],
      ['S002', 'Drag', '항력', '', '항공역학', 'AE',
        '항공기가 나아가는 것을 공기가 방해하는 힘. 진행 방향의 반대쪽으로 작용한다.'],
      ['S003', 'Angle of Attack', '받음각', 'AOA', '항공역학', 'AE',
        '날개의 시위선과 다가오는 공기 흐름 사이의 각도. 너무 커지면 실속이 일어난다.'],
      ['S004', 'Exhaust Gas Temperature', '배기가스 온도', 'EGT', '엔진', 'EN',
        '엔진에서 빠져나오는 가스의 온도. 엔진이 지나치게 뜨거운지 살필 때 본다.'],
      ['S005', 'Auxiliary Power Unit', '보조동력장치', 'APU', '엔진', 'EN',
        '주 엔진이 꺼져 있을 때 전기와 압축 공기를 공급하는 작은 엔진.'],
      ['S006', 'Aileron', '도움날개', '', '기체', 'AF',
        '양쪽 날개 뒷전에 달린 조종면. 서로 반대로 움직여 항공기를 좌우로 기울인다.'],
      ['S007', 'Landing Gear', '착륙장치', 'LG', '기체', 'AF',
        '지상에서 항공기 무게를 받치고 착륙할 때의 충격을 줄이는 장치.'],
      ['S008', 'Fuselage', '동체', '', '기체', 'AF',
        '승객, 승무원, 화물을 싣는 몸통. 날개와 꼬리날개가 여기에 붙는다.'],
      ['S009', 'Inertial Navigation System', '관성항법장치', 'INS', '항공전자', 'AV',
        '움직임의 변화를 스스로 재서 현재 위치를 계산하는 장치.\n외부 신호가 없어도 쓸 수 있다.'],
      ['S010', 'Flight Data Recorder', '비행기록장치', 'FDR', '항공전자', 'AV',
        '고도, 속도, 조종 상태를 계속 기록하는 장치. 사고 원인을 밝힐 때 쓴다.'],
    ],
  },
};
