// 용어를 고칠 때 필요한 계산. 화면과 상관없이 동작한다.

const simple = (text) => text.trim().toLowerCase().replace(/\s+/g, ' ');

// 같은 영문이나 약어를 쓰는 다른 용어. 서버도 저장할 때 같은 방법으로 다시 확인한다.
export function findSame(terms, fieldId, value, ownId) {
  const wanted = simple(value);
  return wanted ? terms.filter((term) => term.id !== ownId && simple(term[fieldId] ?? '') === wanted) : [];
}

// 두 사람이 함께 고쳤을 때 서로 다른 항목. mine은 내가 바꾼 항목만 들어 있다.
// 내가 바꾼 항목은 내 내용을, 나머지는 지금 저장된 내용을 먼저 골라 둔다.
export function conflictRows(fields, base, mine, current) {
  return fields
    .map((field) => ({
      field,
      theirs: current[field.id],
      mine: mine[field.id] ?? base[field.id],
      choice: field.id in mine ? 'mine' : 'theirs',
    }))
    .filter((row) => row.theirs !== row.mine);
}

// 한 번에 저장한 여러 항목을 한 묶음으로 모은다.
export function groupHistory(items) {
  const groups = [];
  for (const item of items) {
    const last = groups.at(-1);
    const same = last && item.field && last.changes[0].field && !last.changes.some((c) => c.field === item.field)
      && ['time', 'name', 'work', 'termId'].every((key) => last[key] === item[key]);
    const change = { field: item.field, title: item.title, before: item.before, after: item.after };
    if (same) last.changes.unshift(change); // 기록은 최근 것부터 오므로, 적힌 순서대로 되돌린다.
    else groups.push({ time: item.time, name: item.name, work: item.work, termId: item.termId, changes: [change] });
  }
  return groups;
}

// 되돌리면 실제로 바뀌는 항목: [{ id, title, now, next }]
export function revertChanges(group, term) {
  return group.changes
    .filter((change) => change.field && change.before !== term[change.field])
    .map((change) => ({ id: change.field, title: change.title, now: term[change.field], next: change.before }));
}
