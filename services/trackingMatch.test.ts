import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import JSZip from 'jszip';
import { findOriginalKeyCol, pickCourierKeyCol, buildTrackingMap, splitKeys, duplicateKeys, keyText } from './trackingMatch.ts';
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
