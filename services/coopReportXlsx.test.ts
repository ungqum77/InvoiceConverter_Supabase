import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { coopItems, type CoopRow } from './report.ts';
import { coopReportLayout, writeCoopReportXlsx } from './coopReportXlsx.ts';

const row = (sku: string, name: string, group: string, qty: number, unitCost: number, ramenBoxes?: number): CoopRow =>
  ({ date: '2026-12-01', project: '키토', round: '17회', sku, name, qty, unitCost, amount: qty * unitCost, group, ramenBoxes });

// 같은 SKU·단가는 합치고, 단가가 다르면 따로. 품목군 순서(가전제품 → 라면 …)로 순번
const items = coopItems([
  row('R1', '신라면', '라면', 10, 1000, 0.5), row('A1', '가마솥', '가전제품', 1, 90000),
  row('r1', '신라면', '라면', 20, 1000, 1), row('R1', '신라면', '라면', 5, 1200, 0.25),
]);
assert.deepEqual(items.map(i => [i.no, i.name, i.qty, i.unitCost, i.amount]),
  [[1, '가마솥', 1, 90000, 90000], [2, '신라면', 30, 1000, 30000], [3, '신라면', 5, 1200, 6000]]);
assert.equal(items[1].ramenBoxes, 1.5);

// 결재란·순번·합계
const { aoa, merges, rows } = coopReportLayout(items, { scope: '키토 17회', date: '2026-12-10' });
assert.deepEqual(aoa[0].slice(4), ['담당', '점장', '팀장']);
assert.equal(aoa[2][4], '   .   .');
assert.deepEqual(aoa[8], ['순번', '품목군', '제품명', '수량', '단가', '금액', '비고']);
assert.equal(aoa[rows - 1][0], '합계'); assert.equal(aoa[rows - 1][3], 36); assert.equal(aoa[rows - 1][5], 126000);
assert.ok(merges.some(m => m.s.c === 3 && m.e.r === 2));   // '결재' 세로 병합

// 파일: 다시 읽어도 값이 그대로, 서식·한 장 인쇄 설정이 들어 있다
const buf = await writeCoopReportXlsx(items, { scope: '키토 17회', date: '2026-12-10' });
const back = XLSX.read(buf, { type: 'array' });
assert.deepEqual(back.SheetNames, ['발주 보고서']);
assert.equal(back.Sheets['발주 보고서']['F13'].v, 126000);
const xml = await (await JSZip.loadAsync(buf)).file('xl/worksheets/sheet1.xml')!.async('string');
assert.match(xml, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
assert.match(xml, /fitToWidth="1" fitToHeight="1"/);
assert.match(xml, /<c r="E1"[^>]* s="2"/);
assert.match(xml, /<c r="F13"[^>]* s="7"/);
console.log('coopReportXlsx.test.ts 통과');
