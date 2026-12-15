import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import JSZip from 'jszip';
import { findOriginalKeyCol, pickCourierKeyCol, buildTrackingMap, splitKeys, duplicateKeys, keyText, shipmentsFromSheet, mergeWithSaved } from './trackingMatch.ts';
import { cellRef, multiKeyCells, paintCells } from './xlsxPaint.ts';

// KEY 열 찾기: 키토 상품발주번호, 다온 상품주문번호. 주문번호는 고르지 않는다
assert.equal(findOriginalKeyCol(['주문번호', '상품발주번호']), 1);
assert.equal(findOriginalKeyCol(['주문번호', '상품주문번호']), 1);
assert.equal(findOriginalKeyCol(['주문번호']), -1);
assert.equal(keyText(22880), '22880');
assert.deepEqual(splitKeys('2026-L01, 2026-L02'), ['2026-L01', '2026-L02']);
assert.deepEqual(duplicateKeys(['a', 'b', 'a', '']), ['a']);

// 업체 파일 KEY 열: 머리글이 '출고번호'여도 값으로 찾는다
const orig = new Set(['K1', 'K2', 'K3']);
const courierRows = [['수령자', '출고번호', '택배사', '운송장번호'], ['홍', 'K1', '로젠', '111'], ['김', 'K2, K3', '로젠', 222]];
assert.deepEqual(pickCourierKeyCol(courierRows, orig), { col: 1, hits: 2 });

// 묶음배송 줄은 나눠서 같은 송장, 다른 송장이 겹치면 conflicts
const { map, conflicts } = buildTrackingMap([
  { name: 'a.xlsx', rows: courierRows, keyCol: 1, courierCol: 2, trackingCol: 3 },
  { name: 'b.xlsx', rows: [['KEY', '송장'], ['K1', '999']], keyCol: 0, courierCol: -1, trackingCol: 1 },
]);
assert.equal(map.get('K2')?.tracking, '222'); assert.equal(map.get('K3')?.tracking, '222');
assert.equal(map.get('K1')?.tracking, '111');
assert.deepEqual(conflicts, [{ key: 'K1', values: ['111', '999'] }]);

// 노란색 칠하기
assert.equal(cellRef(0, 0), 'A1'); assert.equal(cellRef(14, 4), 'O5'); assert.equal(cellRef(26, 0), 'AA1');
const aoa = [['이름', '상품발주번호'], ['홍', 'K1'], ['김', 'K2, K3']];
assert.deepEqual(multiKeyCells(aoa, [1]), ['B3']);
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
const painted = await paintCells(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }), ['B3']);
const z = await JSZip.loadAsync(painted);
assert.match(await z.file('xl/styles.xml')!.async('string'), /<fills count="3">.*FFFFFF00/);
assert.match(await z.file('xl/worksheets/sheet1.xml')!.async('string'), /<c r="B3"[^>]* s="1"/);
assert.equal(XLSX.utils.sheet_to_json(XLSX.read(painted).Sheets.Sheet1, { header: 1 })[2][1], 'K2, K3'); // 값은 그대로

console.log('trackingMatch.test.ts OK');

// 주문서 → 보낸 택배: 합포장 KEY 는 KEY 마다, 송장 없는 줄은 tracking_no ''
{
  const sheet = [
    ['상품주문번호', '수취인명', '수취인연락처', '배송지', '상품명', '옵션정보', '수량', '택배사', '송장번호'],
    ['A1, A2', '홍길동', '010', '서울시 어딘가', '전복죽', '3개입', '2', 'CJ대한통운', '123456789012'],
    ['A3', '김철수', '010', '부산', '전복', '', '1', '', ''],
  ];
  const { rows, error } = shipmentsFromSheet(sheet);
  if (error) throw new Error(error);
  if (rows.length !== 3 || rows[1].order_key !== 'A2' || rows[0].tracking_no !== '123456789012' || rows[2].tracking_no !== '') throw new Error('shipmentsFromSheet: ' + JSON.stringify(rows));
  if (rows[0].receiver !== '홍길동' || rows[0].product !== '전복죽 / 3개입' || rows[0].qty !== 2 || rows[0].courier !== 'CJ대한통운') throw new Error('shipmentsFromSheet cols: ' + JSON.stringify(rows[0]));
  if (!shipmentsFromSheet([['이름', '송장번호']]).error) throw new Error('KEY 열 없을 때 오류가 나야 함');

  // 저장된 송장과 합치기: 파일이 비면 저장값 유지, 다르면 changed
  const saved = new Map([['A1', { courier: '로젠', tracking: '999' }], ['A3', { courier: '한진', tracking: '777' }]]);
  const m = mergeWithSaved(rows, saved);
  assert.deepEqual(m.changed, ['A1']);
  assert.equal(m.rows[0].tracking_no, '123456789012');
  assert.equal(m.rows[2].tracking_no, '777');
  assert.equal(m.rows[2].courier, '한진');
  assert.equal(m.rows[1].tracking_no, '123456789012');
  console.log('mergeWithSaved OK');
}

{
  const { trackingWrites } = await import('./trackingMatch.ts');
  const look = (k: string) => ({ A: { courier: '로젠', tracking: '111' }, B: { courier: '한진', tracking: '222' } } as any)[k];
  // 택배사·운송장 열 없음 → 맨 뒤에 붙임
  const w = trackingWrites([['상품발주번호', '이름'], ['A', '김'], ['X', '이'], ['B, C', '박']], '상품발주번호', look);
  assert.equal(w.filled, 2);
  assert.deepEqual(w.writes, [
    { c: 2, r: 0, v: '택배사' }, { c: 3, r: 0, v: '운송장번호' },
    { c: 2, r: 1, v: '로젠' }, { c: 3, r: 1, v: '111' }, { c: 2, r: 3, v: '한진' }, { c: 3, r: 3, v: '222' },
  ]);
  // 열이 이미 있으면 그 자리에
  const w2 = trackingWrites([['운송장번호', '택배사', '상품주문번호'], ['', '', 'B']], '상품주문번호', look);
  assert.deepEqual(w2.writes, [{ c: 1, r: 1, v: '한진' }, { c: 0, r: 1, v: '222' }]);
  assert.ok(trackingWrites([['이름']], '없는열', look).error);
  console.log('trackingWrites OK');
}

{
  const { fileReplacePlan } = await import('./trackingMatch.ts');
  const r11 = { id: '11', order_keys: ['a', 'b', 'c', 'd'] }, r12 = { id: '12', order_keys: ['e', 'f', 'g', 'h'] };
  // 11차·12차에 걸친 일부 파일 (불고기세트만) → 둘 다 지키고 보관 안 함
  assert.equal(fileReplacePlan(['a', 'e'], [r11, r12]).kind, 'partial');
  assert.equal(fileReplacePlan(['a', 'b'], [r11]).kind, 'partial');
  // 같은 회차 새 버전 (주문 추가·취소) → 바꿈
  assert.deepEqual(fileReplacePlan(['a', 'b', 'c', 'x'], [r11, r12]).replace.map(f => f.id), ['11']);
  assert.deepEqual(fileReplacePlan(['a', 'b', 'c', 'd'], [r11]).replace.map(f => f.id), ['11']);
  // 겹치지 않음 → 따로 보관
  assert.equal(fileReplacePlan(['x', 'y'], [r11, r12]).kind, 'kept');
  // 예전에 잘못 보관된 일부 파일은 전체 원본이 오면 바뀜
  assert.deepEqual(fileReplacePlan(['a', 'b', 'c', 'd'], [{ id: 'p', order_keys: ['a', 'b'] }]).replace.map(f => f.id), ['p']);
  console.log('fileReplacePlan OK');
}
