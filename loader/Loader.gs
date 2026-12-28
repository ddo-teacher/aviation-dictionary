// Loader.gs - Apps Script에 붙여 넣는 유일한 코드
const SHEET_MENU = '사전 관리';

function onOpen() {
  SpreadsheetApp.getUi().createMenu(SHEET_MENU)
    .addItem('1. 서버 업데이트', 'updateServer')
    .addItem('2. 처음 설정', 'setup')
    .addItem('3. 교사 비밀번호 정하기', 'changePassword')
    .addItem('4. 학생 입장 코드 정하기', 'changeStudentCode')
    .addToUi();
}

// GitHub의 서버 코드를 내 드라이브에 저장한다.
function updateServer() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('CODE_URL');
  if (!url) throw new Error('스크립트 속성에 CODE_URL을 먼저 넣어 주세요.');
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('서버 코드를 받지 못했습니다: ' + res.getResponseCode());
  }
  const code = res.getContentText('UTF-8');
  const app = new Function(code + '\nreturn App;')(); // 오류가 있으면 여기서 멈춘다.
  const id = props.getProperty('SERVER_FILE_ID');
  if (id) {
    DriveApp.getFileById(id).setContent(code);
  } else {
    const file = DriveApp.createFile('dictionary-server-code.txt', code);
    props.setProperty('SERVER_FILE_ID', file.getId());
  }
  CacheService.getScriptCache().remove('server_code');
  SpreadsheetApp.getActive().toast('서버 버전 ' + app.VERSION + ' 적용 완료');
}

function app_() {
  const cache = CacheService.getScriptCache();
  let code = cache.get('server_code');
  if (!code) {
    const id = PropertiesService.getScriptProperties().getProperty('SERVER_FILE_ID');
    if (!id) throw new Error('[사전 관리 > 1. 서버 업데이트]를 먼저 실행해 주세요.');
    code = DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8');
    try { cache.put('server_code', code, 21600); } catch (e) { /* 크면 캐시 없이 동작 */ }
  }
  return new Function(code + '\nreturn App;')();
}

function setup() {
  app_().setup();
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onSheetChange')
    .forSpreadsheet(SpreadsheetApp.getActive()).onChange().create();
  ScriptApp.newTrigger('weeklyBackup')
    .timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
}

function changePassword() { app_().changePassword(); }
function changeStudentCode() { app_().changeStudentCode(); }
function onSheetChange(e) { app_().onSheetChange(e); }
function weeklyBackup() { app_().weeklyBackup(); }
function doGet(e) { return app_().doGet(e); }
function doPost(e) { return app_().doPost(e); }
