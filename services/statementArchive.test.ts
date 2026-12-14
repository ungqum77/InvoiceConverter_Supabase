import assert from 'node:assert/strict';
import { actualByRound, inferRound, statementTotals } from './statementArchive.ts';
import type { Statement } from './statementCheck.ts';

const line = (item: string, qty: number, unitPrice: number, supply: number, isShipping = false) => ({ item, qty, unitPrice, supply, vat: 0, isShipping });

// 해마푸드 26.11.11 명세서: 17회 1차(11/10)와 수량이 모두 맞고, 12차(12/10)와는 다르다
const haema: Statement = {
  supplier: '해마푸드', supplierAsWritten: '(주)해마푸드', date: '2026-11-11', docVat: 0, printedTotal: 706600, notes: '',
  lines: [
    line('동태알곤이탕 500g', 42, 3700, 155400), line('메로구이 120g', 40, 4200, 168000),
    line('알품은 순살게장 180g', 4, 6500, 26000), line('연평도 양념게장 1kg', 14, 15500, 217000),
    line('택배비 소', 19, 4700, 89300, true), line('택배비 중', 7, 5000, 35000, true), line('택배비 대', 3, 5300, 15900, true),
  ],
  mapping: [
    { product: '동태알곤이탕 500g x 2', parts: [{ item: '동태알곤이탕 500g', count: 2 }] },
    { product: '메로구이 120g x 2', parts: [{ item: '메로구이 120g', count: 2 }] },
    { product: '알 품은 순살 게장 180g', parts: [{ item: '알품은 순살게장 180g', count: 1 }] },
    { product: '양념게장 1kg', parts: [{ item: '연평도 양념게장 1kg', count: 1 }] },
  ],
};
const prods = (q: number[]) => ['동태알곤이탕 500g x 2', '메로구이 120g x 2', '알 품은 순살 게장 180g', '양념게장 1kg']
  .map((name, i) => ({ id: name, name, qty: q[i], purchase: 0, shipping: 0 }));
const parts = (p: { name: string }) => haema.mapping.find(m => m.product === p.name)!.parts;

const guess = inferRound(haema, [
  { key: 'KITO|17회 12차', date: '2026-12-10', products: prods([22, 3, 15, 12]) },
  { key: 'KITO|17회 1차', date: '2026-11-10', products: prods([21, 20, 4, 14]) },
], parts)!;
assert.equal(guess.key, 'KITO|17회 1차');
assert.equal(guess.how, '수량 일치');

// 수량이 똑같이 안 맞으면 날짜가 가까운 회차
const near = inferRound(haema, [
  { key: 'A', date: '2026-12-10', products: prods([0, 0, 0, 0]) },
  { key: 'B', date: '2026-11-12', products: prods([0, 0, 0, 0]) },
], parts)!;
assert.equal(near.key, 'B');
assert.equal(near.how, '날짜·수량으로 추정');

assert.deepEqual(statementTotals(haema), { total: 706600, shipping: 140200 });

// 회차별 실제 수익: 명세서 있는 업체는 매출 − 명세서 − 수수료·기타, 없는 업체는 단가표 수익 그대로
const rec = (o: { sup: string; sales: number; purchase: number; ship: number; profit: number | null; fee?: number }) => ({
  id: '', user_id: '', product_name: 'x', product_sku: 'x', supplier_name: o.sup, settle_supplier: o.sup, quantity: 1,
  unit_sales_price: 0, unit_purchase_cost: 0, total_sales_amount: o.sales, total_purchase_amount: o.purchase,
  total_shipping_cost: o.ship, total_market_fee: o.fee ?? 0, net_profit: o.profit,
  project: 'KITO', round_name: '17회', round_seq: '1차', order_date: '2026-11-10', created_at: '',
});
const [round] = actualByRound([
  rec({ sup: '해마푸드', sales: 1000000, purchase: 650000, ship: 277300, profit: 72700 }),
  rec({ sup: '해마푸드', sales: 50000, purchase: 0, ship: 0, profit: null }), // 단가 몰라 수익 빠진 줄
  rec({ sup: '설국', sales: 100000, purchase: 70000, ship: 0, profit: 30000 }),
] as any, [{ key: 'KITO|17회 1차', supplier: '해마푸드', total: 706600 }]);
assert.equal(round.key, 'KITO|17회 1차');
const h = round.suppliers.find(s => s.supplier === '해마푸드')!;
assert.equal(h.tableCost, 927300);
assert.equal(h.tableProfit, 72700);
assert.equal(h.statementCost, 706600);
assert.equal(h.actualProfit, 1050000 - 706600);
assert.equal(h.missing, 1);
const s = round.suppliers.find(x => x.supplier === '설국')!;
assert.equal(s.statementCost, null);
assert.equal(s.actualProfit, 30000);
assert.equal(round.actualProfit, 343400 + 30000);
assert.equal(round.actualCost, 706600 + 70000);
assert.equal(round.withStatement, 1);

console.log('statementArchive ok');
