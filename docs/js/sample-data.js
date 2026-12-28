// 직접 지은 예시 용어 10개. 실제 용어 자료는 이 저장소에 넣지 않는다.
// 분야 이름과 코드도 예시이다.
export const SAMPLE_DATA = {
  categories: [
    { code: 'AE', name: '항공역학', color: '#0B5C8A' },
    { code: 'EN', name: '엔진', color: '#9A4F16' },
    { code: 'AF', name: '기체', color: '#1E7B4C' },
    { code: 'AV', name: '항공전자', color: '#6A4C93' },
  ],
  terms: [
    { id: 'S001', en: 'Lift', ko: '양력', abbr: '', categoryCode: 'AE',
      description: '날개 주위로 공기가 흐를 때 흐름의 직각 방향으로 생겨 항공기를 떠받치는 힘.' },
    { id: 'S002', en: 'Drag', ko: '항력', abbr: '', categoryCode: 'AE',
      description: '항공기가 나아가는 것을 공기가 방해하는 힘. 진행 방향의 반대쪽으로 작용한다.' },
    { id: 'S003', en: 'Angle of Attack', ko: '받음각', abbr: 'AOA', categoryCode: 'AE',
      description: '날개의 시위선과 다가오는 공기 흐름 사이의 각도. 너무 커지면 실속이 일어난다.' },
    { id: 'S004', en: 'Exhaust Gas Temperature', ko: '배기가스 온도', abbr: 'EGT', categoryCode: 'EN',
      description: '엔진에서 빠져나오는 가스의 온도. 엔진이 지나치게 뜨거운지 살필 때 본다.' },
    { id: 'S005', en: 'Auxiliary Power Unit', ko: '보조동력장치', abbr: 'APU', categoryCode: 'EN',
      description: '주 엔진이 꺼져 있을 때 전기와 압축 공기를 공급하는 작은 엔진.' },
    { id: 'S006', en: 'Aileron', ko: '도움날개', abbr: '', categoryCode: 'AF',
      description: '양쪽 날개 뒷전에 달린 조종면. 서로 반대로 움직여 항공기를 좌우로 기울인다.' },
    { id: 'S007', en: 'Landing Gear', ko: '착륙장치', abbr: 'LG', categoryCode: 'AF',
      description: '지상에서 항공기 무게를 받치고 착륙할 때의 충격을 줄이는 장치.' },
    { id: 'S008', en: 'Fuselage', ko: '동체', abbr: '', categoryCode: 'AF',
      description: '승객, 승무원, 화물을 싣는 몸통. 날개와 꼬리날개가 여기에 붙는다.' },
    { id: 'S009', en: 'Inertial Navigation System', ko: '관성항법장치', abbr: 'INS', categoryCode: 'AV',
      description: '움직임의 변화를 스스로 재서 현재 위치를 계산하는 장치.\n외부 신호가 없어도 쓸 수 있다.' },
    { id: 'S010', en: 'Flight Data Recorder', ko: '비행기록장치', abbr: 'FDR', categoryCode: 'AV',
      description: '고도, 속도, 조종 상태를 계속 기록하는 장치. 사고 원인을 밝힐 때 쓴다.' },
  ],
};
