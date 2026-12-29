// 구글 Apps Script 서비스를 흉내 낸다. 실제 한도(캐시 100KB 등)를 넘으면 오류를 낸다.
// 여기에 없는 서비스를 서버가 쓰면 '정의되지 않았다'는 오류가 나므로, 허락받은 권한 안에서만 쓰는지도 검사된다.
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
export const SERVER_CODE = read('server/Server.gs');
const LOADER_CODE = read('loader/Loader.gs');

const signed = (buffer) => [...buffer].map((b) => (b > 127 ? b - 256 : b)); // 구글은 바이트를 -128~127로 준다.
const toBuffer = (value) => (typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from([...value]));
const check = (ok, message) => { if (!ok) throw new Error(message); };

// 시트가 글자를 알아서 바꾸는 방식: 작은따옴표는 숨기고 글자로, =·+·-·@는 수식으로, 숫자 모양은 숫자로
function parseCell(value) {
  if (typeof value !== 'string') return { value };
  if (value.startsWith("'")) return { value: value.slice(1) };
  if (/^[=+\-@]/.test(value)) return { value: '#수식 실행됨', formula: value };
  if (value !== '' && Number.isFinite(Number(value))) return { value: Number(value) };
  return { value };
}

class FakeSheet {
  constructor(name, google) {
    Object.assign(this, { name, google, cells: [], maxRows: 1000, maxColumns: 26, reads: 0, writes: 0, checkboxes: 0, looks: [] });
  }
  getName() { return this.name; }
  setName(name) { this.google.rename(this, name); return this; }
  setRowHeight(row, height) { check(row <= this.maxRows && height > 0, '없는 줄'); }
  setColumnWidth(column, width) { check(column <= this.maxColumns && width > 0, '없는 열'); }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxColumns; }
  insertColumnsAfter(after, count) { check(after <= this.maxColumns, '없는 열'); this.maxColumns += count; }
  // 'B2:B5' 같은 주소 여러 곳에 같은 값을 쓴다.
  getRangeList(addresses) {
    check(addresses.length > 0, '범위가 없음');
    const ranges = addresses.map((address) => {
      const [, from, first, to, last] = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(address);
      check(from === to, '한 열만 흉내 냄');
      const column = [...from].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
      return [this.getRange(Number(first), column, last - first + 1, 1), last - first + 1];
    });
    return {
      setValue: (value) => {
        const { writes } = this;
        for (const [range, rows] of ranges) range.setValues(Array.from({ length: rows }, () => [value]));
        this.writes = writes + 1;
      },
    };
  }
  insertRowsAfter(after, count) { check(after <= this.maxRows, '없는 줄'); this.maxRows += count; }
  deleteRows(row, count) {
    check(row >= 1 && count >= 1 && row + count - 1 <= this.maxRows, '없는 줄');
    check(this.maxRows - count > (this.frozen ?? 0), '고정되지 않은 줄을 모두 지울 수 없음');
    this.cells.splice(row - 1, count);
    this.maxRows -= count;
  }
  setFrozenRows(count) { this.frozen = count; }
  getLastRow() {
    return this.cells.findLastIndex((row) => row?.some((cell) => cell && cell.value !== '')) + 1;
  }
  getDataRange() {
    const rows = Math.max(1, this.getLastRow());
    const columns = Math.max(1, ...this.cells.map((row) => row?.length ?? 0));
    return this.getRange(1, 1, rows, columns);
  }
  getRange(row, column, rows = 1, columns = 1) {
    check(row >= 1 && column >= 1 && rows >= 1 && columns >= 1, '범위가 올바르지 않음');
    check(row + rows - 1 <= this.maxRows, '시트의 줄 수를 넘음');
    check(column + columns - 1 <= this.maxColumns, '시트의 열 수를 넘음');
    const at = (r, c) => this.cells[row - 1 + r]?.[column - 1 + c]?.value ?? '';
    const display = (value) => (typeof value === 'boolean' ? String(value).toUpperCase() : String(value));
    const look = (name) => (...values) => {
      this.looks.push([name, row, ...values]);
      return api;
    };
    const api = {
      ...Object.fromEntries(['setWrap', 'setVerticalAlignment', 'setFontSize', 'setFontWeight', 'setFontColor', 'setBackground', 'setBorder', 'merge']
        .map((name) => [name, look(name)])),
      getDisplayValues: () => {
        this.reads += 1;
        return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (__, c) => display(at(r, c))));
      },
      setValues: (values) => {
        check(values.length === rows && values.every((v) => v.length === columns), '값과 범위의 크기가 다름');
        this.writes += 1;
        check(values.flat().every((v) => String(v).length <= 50000), '한 칸은 50,000자까지');
        values.forEach((line, r) => {
          const target = (this.cells[row - 1 + r] ??= []);
          line.forEach((value, c) => { target[column - 1 + c] = parseCell(value); });
          for (let c = 0; c < target.length; c += 1) target[c] ??= { value: '' };
        });
      },
      insertCheckboxes: () => {
        this.checkboxes += rows * columns;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < columns; c += 1) {
            const line = (this.cells[row - 1 + r] ??= []);
            if (typeof line[column - 1 + c]?.value !== 'boolean') line[column - 1 + c] = { value: false };
            for (let i = 0; i < line.length; i += 1) line[i] ??= { value: '' };
          }
        }
      },
    };
    return api;
  }
  // ── 테스트에서 쓰는 도구 ──
  get table() { return this.cells.map((row) => row.map((cell) => cell.value)); }
  // 교사가 시트에 직접 입력한 것처럼 제목에 맞춰 줄을 더한다.
  add(...records) {
    const headers = this.table[0];
    for (const record of records) {
      for (const title of Object.keys(record)) check(headers.includes(title), `${this.name} 시트에 ${title} 제목이 없음`);
      this.cells.push(headers.map((h) => ({ value: record[h] ?? '' })));
    }
    this.maxRows = Math.max(this.maxRows, this.cells.length);
  }
  set(key, title, value) {
    const row = this.table.findIndex((line) => line[0] === key);
    const column = this.table[0].indexOf(title);
    check(row >= 0 && column >= 0, `${key} / ${title}를 찾지 못함`);
    this.cells[row][column] = { value };
  }
}

function fakeProperties() {
  const map = new Map([['CODE_URL', 'https://example.com/Server.gs']]);
  const set = (key, value) => {
    check(Buffer.byteLength(value) <= 9 * 1024, '속성 한 칸은 9KB까지');
    map.set(key, String(value));
  };
  return {
    map,
    getProperty: (key) => map.get(key) ?? null,
    getProperties: () => Object.fromEntries(map),
    setProperty: set,
    setProperties: (values) => Object.entries(values).forEach(([key, value]) => set(key, value)),
  };
}

function fakeCache(clock) {
  const map = new Map();
  const get = (key) => {
    check(key.length <= 250, '캐시 이름은 250자까지');
    const item = map.get(key);
    return item && item.until > clock.now ? item.value : null;
  };
  const put = (key, value, seconds = 600) => {
    check(typeof value === 'string' && key.length <= 250, '캐시에는 글자만');
    check(Buffer.byteLength(value) <= 100 * 1024, 'Argument too large: value');
    check(seconds > 0 && seconds <= 21600, '캐시는 6시간까지');
    map.set(key, { value, until: clock.now + seconds * 1000 });
  };
  return {
    map,
    get,
    put,
    getAll: (keys) => Object.fromEntries([...keys].map((k) => [k, get(k)]).filter(([, v]) => v !== null)),
    putAll: (values, seconds) => Object.entries(values).forEach(([key, value]) => put(key, value, seconds)),
    remove: (key) => map.delete(key),
    removeAll: (keys) => [...keys].forEach((key) => map.delete(key)),
  };
}

function fakeDrive(clock) {
  const files = new Map();
  const folders = new Map();
  const find = (map, id) => { check(map.has(id), '파일을 찾을 수 없음'); return map.get(id); };
  const addFile = (name, bytes, type = 'text/plain') => {
    const id = `file-${files.size + 1}`;
    const created = clock.now;
    const file = {
      name, bytes: toBuffer(bytes), type, trashed: false, copies: [],
      getId: () => id,
      getName: () => file.name,
      getDateCreated: () => new Date(created),
      setTrashed: (value) => { file.trashed = value; },
      setContent: (text) => { file.bytes = toBuffer(text); },
      getBlob: () => ({
        getDataAsString: () => file.bytes.toString('utf8'),
        getBytes: () => signed(file.bytes),
        getContentType: () => file.type,
      }),
      makeCopy: (copyName, folder) => {
        const copy = addFile(copyName, file.bytes, file.type);
        folder.files.push(copy);
        return copy;
      },
    };
    files.set(id, file);
    return file;
  };
  const createFolder = (name) => {
    const id = `folder-${folders.size + 1}`;
    const folder = {
      name, files: [], trashed: false,
      createFile: (blob) => {
        const file = addFile(blob.name, blob.getBytes(), blob.type);
        folder.files.push(file);
        return file;
      },
      getId: () => id,
      isTrashed: () => folder.trashed,
      getFiles: () => {
        const list = folder.files.filter((f) => !f.trashed);
        return { hasNext: () => list.length > 0, next: () => list.shift() };
      },
    };
    folders.set(id, folder);
    return folder;
  };
  return {
    files, folders, addFile, createFolder,
    createFile: addFile,
    getFileById: (id) => find(files, id),
    getFolderById: (id) => find(folders, id),
  };
}

export function createGoogle() {
  const clock = { now: Date.parse('2026-03-02T01:00:00Z') };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const props = fakeProperties();
  const cache = fakeCache(clock);
  const drive = fakeDrive(clock);
  const sheets = new Map();
  const bookFile = drive.addFile('DB', 'book');
  const lock = { heldByOther: false, held: false };
  const ui = { answers: [], alerts: [], prompts: 0 };
  const toasts = [];
  const triggers = [];
  const logs = [];
  const hmacCalls = { count: 0 };

  const reorder = (list) => {
    sheets.clear();
    for (const [name, sheet] of list) sheets.set(name, sheet);
  };
  const book = {
    getId: () => bookFile.getId(),
    getSheetByName: (name) => sheets.get(name) ?? null,
    // place는 시트를 끼워 넣을 자리(0이 맨 앞). 없으면 맨 뒤에 만든다.
    insertSheet: (name, place = sheets.size) => {
      check(!sheets.has(name), '같은 이름의 시트가 있음');
      const list = [...sheets];
      list.splice(place, 0, [name, new FakeSheet(name, book)]);
      reorder(list);
      return sheets.get(name);
    },
    rename: (sheet, name) => {
      check(!sheets.has(name), '같은 이름의 시트가 있음');
      reorder([...sheets].map(([old, each]) => [each === sheet ? name : old, each]));
      sheet.name = name;
    },
    toast: (message) => toasts.push(message),
  };
  const trigger = (name) => {
    const chain = new Proxy({}, {
      get: (_, method) => () => {
        if (method !== 'create') return chain;
        triggers.push(name);
        return name;
      },
    });
    return chain;
  };

  const services = {
    Date: FakeDate,
    console: { warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) },
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    LockService: {
      getScriptLock: () => {
        let mine = false;
        return {
          tryLock: () => {
            check(!lock.held, '잠금 안에서 다시 잠금');
            if (lock.heldByOther) return false;
            mine = lock.held = true;
            return true;
          },
          releaseLock: () => { if (mine) mine = lock.held = false; },
        };
      },
    },
    SpreadsheetApp: {
      getActive: () => book,
      flush() {},
      getUi: () => ({
        Button: { OK: 'OK', CANCEL: 'CANCEL' },
        ButtonSet: { OK_CANCEL: 'OK_CANCEL' },
        prompt: () => {
          check(!lock.held, '입력을 기다리는 동안 잠그면 안 됨');
          ui.prompts += 1;
          const text = ui.answers.shift();
          return { getSelectedButton: () => (text === null ? 'CANCEL' : 'OK'), getResponseText: () => text ?? '' };
        },
        alert: (message) => ui.alerts.push(message),
      }),
    },
    DriveApp: drive,
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => SERVER_CODE }) },
    ScriptApp: {
      WeekDay: { SUNDAY: 'SUNDAY' },
      getProjectTriggers: () => [...triggers],
      deleteTrigger: (name) => triggers.splice(triggers.indexOf(name), 1),
      newTrigger: trigger,
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType(type) { this.type = type; return this; } }),
    },
    Utilities: {
      getUuid: randomUUID,
      newBlob: (value, type, name) => ({ type, name, getBytes: () => signed(toBuffer(value)) }),
      base64Decode: (text) => signed(Buffer.from(text, 'base64')),
      base64Encode: (value) => toBuffer(value).toString('base64'),
      base64EncodeWebSafe: (value) => toBuffer(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      computeHmacSha256Signature: (value, key) => {
        check(key != null && key.length > 0 && typeof value === typeof key, '서명할 값과 열쇠의 종류가 다름');
        hmacCalls.count += 1;
        return signed(createHmac('sha256', toBuffer(key)).update(toBuffer(value)).digest());
      },
      formatDate: (date, zone, format) => {
        check(zone === 'Asia/Seoul' && format === 'yyyy-MM-dd HH:mm:ss', '흉내 내지 않은 날짜 형식');
        return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
      },
    },
  };

  // 실제와 똑같이 Loader를 거쳐 서버를 실행한다.
  const context = vm.createContext(services);
  vm.runInContext(LOADER_CODE, context);
  const raw = (body) => context.doPost({ postData: { contents: body, type: 'text/plain' } }).text;

  return {
    book, clock, props, cache, drive, sheets, lock, ui, toasts, triggers, logs, hmacCalls,
    run: (name, ...args) => context[name](...args),
    sheet: (name) => sheets.get(name),
    raw,
    post: (request) => JSON.parse(raw(JSON.stringify(request))),
    get: (parameter) => JSON.parse(context.doGet({ parameter }).text),
    answer(name, text) { // 시트 메뉴를 누르고 입력 창에 text를 넣는다. null이면 취소
      ui.answers.push(text);
      const before = ui.alerts.length;
      context[name]();
      return ui.alerts.slice(before).join('\n');
    },
  };
}
