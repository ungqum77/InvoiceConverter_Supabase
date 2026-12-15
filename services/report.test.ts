import assert from 'node:assert/strict';
import { settleLine } from './settlement.ts';
import {
  detailRows, supplierSubtotals, checkRows, byRound, byProduct, bySupplier,
  coopRows, coopGroupTotals, coopMonthly, coopSheetRows, COOP_SUPPLIER, NO_GROUP, coopGroupOf, isCoopAppliance, backMarginByRound,
} from './report.ts';

// ── 정산요약: 같은 SKU 는 합치고, 업체공급가 없는 줄은 수익을 비운다
const line = (sku: string, qty: number, price: number, cost: number, ship: number, supplier = 'A') => ({
  project: 'KITO', roundName: '17회', roundSeq: '1차', supplier, sku, name: sku, salesPrice: price,
  line: settleLine({ qty, salesPrice: price, cost, shippingUnit: ship, vat: 'taxable' }),
  checks: cost ? [] : ['업체공급가 없음'],
});
const lines = [line('S1', 1, 33000, 26972, 0), line('S1', 2, 33000, 26972, 0), line('S2', 1, 11000, 0, 0, 'B')];
const detail = detailRows(lines);
assert.equal(detail.length, 2);
assert.equal(detail[0]['수량'], 3); assert.equal(detail[0]['매출'], 99000); assert.equal(detail[0]['수익'], 6028 * 3);
assert.equal(detail[0]['프로젝트'], '키토');
assert.equal(detail[1]['수익'], ''); assert.equal(detail[1]['구매비용'], '');

const sub = supplierSubtotals(detail);
const total = sub[sub.length - 1];
assert.equal(total['정산공급처'], '합계'); assert.equal(total['매출'], 110000);
assert.equal(total['수익'], 6028 * 3); assert.equal(total['수익 빠진 줄'], 1);
assert.equal(total['수익률'], Math.round((6028 * 3 / 99000) * 1000) / 1000); // 수익률은 수익을 아는 매출로만
assert.deepEqual(checkRows(lines).map(r => r['SKU']), ['S2']);

// ── 누적: 회차 없는 기록은 세지 않는다
const rec = (o: any) => ({
  id: '', user_id: '', product_name: o.sku, product_sku: o.sku, supplier_name: '', quantity: o.qty,
  unit_sales_price: 0, unit_purchase_cost: o.cost ?? 0, total_sales_amount: o.sales ?? 0, total_purchase_amount: o.purchase ?? 0,
  total_shipping_cost: o.ship ?? 0, total_market_fee: 0, net_profit: o.profit === undefined ? 0 : o.profit,
  project: o.project ?? 'KITO', round_name: o.round, round_seq: o.seq, settle_supplier: o.supplier,
  order_date: o.date ?? '2026-11-10', created_at: '',
});
const records = [
  rec({ sku: 'S1', qty: 2, sales: 100, purchase: 60, profit: 40, round: '17회', seq: '1차' }),
  rec({ sku: 'S1', qty: 1, sales: 50, profit: null, round: '17회', seq: '1차' }),
  rec({ sku: 'S2', qty: 5, sales: 10, profit: 3, round: undefined }),
];
const rounds = byRound(records as any);
assert.equal(rounds.length, 1);
assert.equal(rounds[0].round, '17회 1차'); assert.equal(rounds[0].qty, 3); assert.equal(rounds[0].profit, 40); assert.equal(rounds[0].missing, 1);
assert.equal(byProduct(records as any).length, 1);
// 공급처별: 회차 없는 줄은 빼고, 정산 공급처로 모은다
assert.deepEqual(bySupplier([...records, rec({ sku: 'S3', qty: 4, sales: 400, round: '17회', supplier: '설국' })] as any),
  [{ name: '설국', qty: 4, sales: 400, appliance: 0 }, { name: '(공급처 없음)', qty: 3, sales: 150, appliance: 0 }]);
// 전자제품 매출은 따로 센다
assert.deepEqual(bySupplier([rec({ sku: 'TV', qty: 1, sales: 900, round: '17회', supplier: COOP_SUPPLIER }), rec({ sku: 'EGG', qty: 2, sales: 100, round: '17회', supplier: COOP_SUPPLIER })] as any, r => r.product_sku === 'TV'),
  [{ name: COOP_SUPPLIER, qty: 3, sales: 1000, appliance: 900 }]);

// ── 축협 보고서: 축협 줄만, 금액 = 수량 × 업체공급가, 라면 20봉 = 0.5박스
const coopRecs = [
  rec({ sku: 'SUP-0001-P0117', qty: 3, cost: 15000, round: '17회', supplier: COOP_SUPPLIER, date: '2026-11-10' }),
  rec({ sku: 'SUP-0001-P0059', qty: 1, cost: 26972, round: '17회', supplier: COOP_SUPPLIER, date: '2026-12-07' }),
  rec({ sku: 'SUP-0001-P0011', qty: 9, cost: 7140, round: '17회', supplier: '미성상회' }),
  rec({ sku: 'SUP-0001-P0139', qty: 9, cost: 39000, round: undefined, supplier: COOP_SUPPLIER }),
];
const info = new Map([['SUP-0001-P0117', { coopGroup: '라면', ramenPacks: 20 }]]);
const coop = coopRows(coopRecs as any, info);
assert.equal(coop.length, 2);
assert.equal(coop[0].amount, 45000); assert.equal(coop[0].ramenBoxes, 1.5);
assert.equal(coop[1].group, NO_GROUP);
assert.deepEqual(coopGroupTotals(coop).map(g => g.group), ['라면', NO_GROUP]);
assert.deepEqual(coopMonthly(coop).map(m => m.month), ['2026-11', '2026-12']);
// 판매가·매출·수익 열이 없어야 한다 (내 마진이 드러나면 안 된다)
const cols = Object.keys(coopSheetRows(coop)[0]).join(',');
for (const bad of ['판매', '매출', '수익']) assert.ok(!cols.includes(bad), `축협 시트에 ${bad} 열이 있음: ${cols}`);
assert.ok(!JSON.stringify(coop).includes('sales'));

// 품목군: 지정값 우선, 없으면 카테고리가 품목군 이름일 때만
assert.equal(coopGroupOf({ category: '가전제품' }), '가전제품');
assert.equal(coopGroupOf({ category: '식품' }), NO_GROUP);
assert.equal(coopGroupOf({ coopGroup: '가전제품', category: '생활용품' }), '가전제품');
assert.equal(isCoopAppliance({ supplierName: COOP_SUPPLIER, category: '가전제품' }), true);
assert.equal(isCoopAppliance({ supplierName: '미성상회', category: '가전제품' }), false);

// 백마진: 회차별로 갯수 × 1개당 금액을 더한다
const bm = backMarginByRound([
  { project: 'KITO', round_label: '17회 12차', qty: 3, unit_amount: 2000 },
  { project: 'KITO', round_label: '17회 12차', qty: 1, unit_amount: 5000 },
  { project: 'DAON', round_label: '17회 12차', qty: 2, unit_amount: 2000 },
]);
assert.equal(bm.get('KITO|17회 12차'), 11000);
assert.equal(bm.get('DAON|17회 12차'), 4000);

console.log('report.test.ts 통과');
