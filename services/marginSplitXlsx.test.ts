import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { marginLines, writeMarginXlsx } from './marginSplitXlsx.ts';
import type { InvoiceLine } from './invoiceSplit.ts';

const P = (sku: string, supplierName: string, purchaseCost: number, shippingCost = 0, otherCost = 0) => ({ id: sku, sku, name: sku, supplierName, templateId: '', purchaseCost, shippingCost, otherCost });
const products = [P('EGG', '희만농장(달걀)', 20900), { ...P('TV', '내서농협', 700), category: '가전제품' }, { ...P('POT', '창원시축산농협', 600), category: '생활용품', coopGroup: '가전제품' }, P('COLA', '금농', 18300, 3000), P('PORK', '온유푸드', 55000, 0, 100), P('BEEF', '온유푸드', 125000), P('NOCOST', '식객', 0)];
const L = (sku: string, qty: number, supply: number, tax = 0): InvoiceLine => ({ sheet: tax ? '과세' : '면세', sku, name: sku, spec: '', qty, unit: 1, supply, tax });
const history = [{ sku: 'EGG', supplierName: '창원시축산농협', effectiveFrom: '2026-11-10' }];
const file = [L('EGG', 10, 340000), L('TV', 1, 1000, 100), L('POT', 1, 1000, 100), L('COLA', 2, 61818, 6182), L('BEEF', 1, 170000), L('PORK', 3, 255000), L('NOCOST', 1, 500), L('???', 1, 700)];
const pick = (l: InvoiceLine) => products.find(p => p.sku === l.sku);
const lines = marginLines(file, pick, history, '2026-12-26');

// 공급처 이력: 계란은 11월 10일부터 축협, 그 전에는 제품의 공급처. 매출은 공급가액 + 세액(과세도 부가세 포함)
assert.deepEqual([lines[0].supplier, lines[0].margin], ['창원시축산농협', 131000]);
assert.equal(marginLines(file, pick, history, '2026-11-09')[0].supplier, '희만농장(달걀)');
assert.deepEqual([lines[3].unit, lines[3].margin], [34000, 25400]);
assert.equal(lines[6].margin, undefined); // 매입가 없음 → 0원 마진이 아니라 빈칸

const buf = await writeMarginXlsx(lines, '키토 18회차');
const wb = XLSX.read(buf, { type: 'array' });
assert.deepEqual(wb.SheetNames, ['요약', '전자제품(축협+내서)', '축협 그외', '금농', '그외']);
const rows = (n: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: '' });
assert.deepEqual(rows('요약')[4].slice(0, 7), ['전자제품(축협+내서)', 2, 2, 2200, 900, 850, 50]); // 축협만 10% 줄고 내서는 그대로
assert.deepEqual(rows('요약')[5].slice(0, 7), ['축협 그외', 1, 10, 340000, 131000, 117900, 13100]);
assert.deepEqual(rows('요약')[8].slice(0, 6), ['합계', 8, 20, 836400, 292000, 278850]);
// 마진 큰 순, 매입가 없는 줄은 맨 뒤, 합계 앞은 빈 줄이고 필터·합계 범위는 제품 줄까지만
assert.deepEqual(rows('그외').map(r => r[1]), ['제품코드', 'PORK', 'BEEF', 'NOCOST', '???', '', '']);
assert.equal(rows('그외')[6][0], '합계');
assert.equal(wb.Sheets['그외']['A6'], undefined); // 진짜 빈 줄
assert.equal(wb.Sheets['그외']['J7'].f, 'SUM(J$2:J$5)');
assert.equal(wb.Sheets['그외']['!autofilter']?.ref, 'A1:L5');
assert.match(wb.Sheets['요약']['E8'].f!, /^SUMIF\('그외'!\$B:\$B/);

const zip = await JSZip.loadAsync(buf);
assert.match(await zip.file('xl/worksheets/sheet5.xml')!.async('string'), /<pane xSplit="3"/);
assert.match(await zip.file('xl/worksheets/sheet1.xml')!.async('string'), /<c r="B2"[^>]* s="8"/);
await writeMarginXlsx([], '빈 파일'); // 묶음이 비어도 만들어진다
console.log('marginSplitXlsx ok');
