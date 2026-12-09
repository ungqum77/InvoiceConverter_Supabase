import assert from 'node:assert/strict';
import XLSX from 'xlsx';
import { roundLines, toItems } from './fromRecords.ts';
import { buildRows } from './buildRows.ts';
import { writeHometaxXlsx } from './writeXlsx.ts';
import { COLUMN_COUNT } from './columns.ts';
import { emptyParty } from './types.ts';

const rec = (sku: string, qty: number, total: number, vat?: number) => ({
  product_sku: sku, product_name: sku, quantity: qty, total_sales_amount: total, sales_vat: vat,
} as any);
const product = new Map([
  ['A', { name: '장어탕 곰탕 세트 (6팩)', vatType: 'taxable' }],
  ['B', { name: '계란', vatType: 'exempt' }],
  ['C', { name: '미정', vatType: undefined }],
]);
// 다온 품목 합계와 같은 값: 38,000 × 13 줄 → 공급가액 449,085 / 세액 44,915 (줄마다 반올림)
const records = [...Array(13)].map(() => rec('A', 1, 38000, 3455)).concat([rec('B', 2, 50000, 0), rec('C', 1, 1000)]);
const lines = roundLines(records, product);
const a = lines.find(l => l.sku === 'A')!;
assert.equal(a.total, 494000); assert.equal(a.supply, 449085); assert.equal(a.tax, 44915);
assert.equal(lines.find(l => l.sku === 'B')!.tax, 0);
assert.equal(lines.find(l => l.sku === 'C')!.kind, null);   // 과세 구분 모르면 파일에 넣지 않는다
const items = toItems(lines);
assert.equal(items.length, 2);

const supplier = { ...emptyParty(), bizNo: '551-87-02467', name: '주식회사 미성상회', ceo: '대표' };
const buyer = { ...emptyParty(), bizNo: '1234567890', name: '키토', ceo: '대표' };
const opts = { issueDate: '2026-12-10', receiptType: '02' as const, note: '키토 17회 1차', vatIncluded: true, unitPriceMode: 'supply' as const };
const t = buildRows('taxable', supplier, buyer, items, opts);
assert.equal(t.form, 'general'); assert.equal(t.invoiceCount, 1);
const row = t.files[0][0];
assert.equal(row.length, COLUMN_COUNT.general.taxable);
assert.equal(row[0], '01'); assert.equal(row[1], '20261210'); assert.equal(row[2], '5518702467');
assert.ok(row.includes('449085') && row.includes('44915') && row.includes('A'));   // 공급가액·세액·품목비고(SKU)
const e = buildRows('exempt', supplier, buyer, items, opts);
assert.equal(e.files[0][0].length, COLUMN_COUNT.general.exempt); assert.equal(e.files[0][0][0], '05');

// 파일: 시트 이름, 6행 머리글, 7행 데이터, 등록번호는 텍스트
const wb = XLSX.read(writeHometaxXlsx('taxable', t.files[0], 'general'));
assert.deepEqual(wb.SheetNames, ['엑셀업로드양식']);
const ws = wb.Sheets['엑셀업로드양식'];
assert.equal(ws['C7'].v, '5518702467'); assert.equal(ws['C7'].t, 's'); assert.equal(ws['B7'].v, '20261210');
assert.match(String(ws['A6'].v), /전자\(세금\)계산서 종류/);

// 품목 5개 → 계산서 2건 (한 건에 4개)
const five = [...Array(5)].map((_, i) => ({ ...items[0], index: i + 1 }));
assert.equal(buildRows('taxable', supplier, buyer, five, opts).invoiceCount, 2);

console.log('hometax.test.ts OK');
