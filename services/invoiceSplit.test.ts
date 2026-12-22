import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseInvoiceLines, parseUpload, buildNameIndex, groupBySupplier, splitWorkbook, similarity, normName, UNKNOWN_SUPPLIER } from './invoiceSplit.ts';

const rows = [
  ['㈜미성상회 · 18회차 · [면세]'],
  ['품목', '규격', '수량', '단가', '공급가액', '세액', '카테고리'],
  ['무항생제 1등급 특란 40알 오메가3 계란 달걀', '특란 40알', 295, 34000, 10030000, 0, '식품'],
  ['한돈 삼겹살 1kg 국내산', '500g x 2팩', 36, 51000, 1836000, 0, '식품'],
  ['처음 보는 제품', '', 2, 1000, 2000, 0, ''],
  ['합계', '', 333, '', 11868000, 0, ''],
];
const lines = parseInvoiceLines([{ name: '면세', rows }]);
assert.equal(lines.length, 3);
assert.equal(lines[0].qty, 295);

const P = (sku: string, name: string, supplierName: string) => ({ id: sku, sku, name, supplierName, templateId: '' });
const products = [
  P('SUP-0001-P0077', '무항생제 1등급 특란 40알 오메가3', '희만농장(달걀)'),
  P('P280-DEFAULT', '무항생제 1등급 특란 40알 오메가3', '다른농장'),
  P('SUP-0001-P0125', '한돈  삼겹살 1kg 국내산', '새나라육가공'),
];
const rec = (sku: string, name: string) => ({ product_sku: sku, product_name: name }) as any;
// 계란: 키토는 키토 SKU, 다온은 다온 SKU 로 찾아야 한다
const kito = buildNameIndex(products, [rec('P280-DEFAULT', lines[0].name), rec('SUP-0001-P0077', lines[0].name)], 'KITO');
assert.equal(kito.index.get(lines[0].name)?.sku, 'SUP-0001-P0077');
assert.equal(kito.index.get(normName('한돈 삼겹살 1kg 국내산'))?.supplierName, '새나라육가공'); // 띄어쓰기 차이 무시
const daon = buildNameIndex(products, [rec('P280-DEFAULT', lines[0].name)], 'DAON');
assert.equal(daon.index.get(lines[0].name)?.supplierName, '다른농장');

// 같은 이름, 다른 발주처 → 모름(null)
const amb = buildNameIndex([P('SUP-1', 'A', 'x'), P('SUP-2', 'A', 'y')], [], 'KITO');
assert.equal(amb.index.get('A'), null);

const groups = groupBySupplier(lines, l => kito.index.get(l.name) ?? undefined);
assert.deepEqual(groups.map(g => g.supplier), ['새나라육가공', '희만농장(달걀)', UNKNOWN_SUPPLIER]);

const wb = XLSX.read(splitWorkbook(groups, '키토 18회차'), { type: 'array' });
assert.deepEqual(wb.SheetNames, ['요약', '새나라육가공', '희만농장(달걀)', UNKNOWN_SUPPLIER]);
const sum = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['요약'], { header: 1 });
assert.deepEqual(sum.at(-1), ['합계', 3, 333, 11868000, 0, 11868000]);

assert.ok(similarity('참굴비 20미 가정용 특대 1.8kg 이상', '참굴비 20미 가정용 왕특대 1.8kg 이상') > similarity('참굴비 20미 가정용 특대 1.8kg 이상', '코카콜라 245ml x 30 일반'));
// 판매갯수 파일: '전체' 시트만 읽고(카테고리 시트 중복 제외), 과세는 공급가 ÷ 1.1 반올림 단가
const head = ['SKU', '제품명', '옵션', '규격', '과세여부', 'Point(판매가)', '공급가', '12/14', '총 판매갯수'];
const cnt = [['제목'], head,
  ['SUP-0001-P0161', '[국일] 전기요', '', '더블', '과세', 1100000, 170000, 5, 5],
  ['SUP-0001-P0002', '민물장어', '손질', '1.2kg', '면세', 550000, 85000, '', 10],
  ['SUP-0001-P0003', '안 팔림', '', '', '과세', 1, 1, '', ''],
  ['합계', '', '', '', '', '', '', 5, 15]];
const up = parseUpload([{ name: '요약', rows: [['카테고리', '제품 줄 수', '총 판매갯수']] }, { name: '전체', rows: cnt }, { name: '가전제품', rows: cnt.slice(0, 3) }]);
assert.equal(up.kind, '판매갯수');
assert.equal(up.lines.length, 2);
assert.deepEqual(up.lines[0], { sheet: '과세', sku: 'SUP-0001-P0161', name: '[국일] 전기요', spec: '더블', qty: 5, unit: 154545, supply: 772725, tax: 77275 });
assert.equal(up.lines[1].spec, '손질 / 1.2kg');
assert.equal(parseUpload([{ name: '면세', rows }]).kind, '세금계산서');
console.log('invoiceSplit ok');
