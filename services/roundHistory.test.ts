// 실행: node services/roundHistory.test.ts
import assert from 'node:assert/strict';
import { applyBackMargins, backMarginLosses, dailyLines, recordLines, totalsBy } from './roundHistory.ts';
import { groupTotals } from './marginSplitXlsx.ts';

const D = (o: object) => ({ sku: 'A', name: 'A', qty: 2, unit_price: 1000, supplier: '금농', appliance: false, purchase_cost: 700, shipping_cost: 50, other_cost: 10, ...o });
const daily = dailyLines([D({}), D({ sku: 'B', purchase_cost: null, supplier: null }), D({ sku: 'C', supplier: '창원시축산농협', appliance: true })]);
assert.deepEqual(daily.map(l => [l.supplier, l.sales, l.margin]), [['금농', 2000, 480], ['발주처 없음', 2000, undefined], ['창원시축산농협', 2000, 480]]);

const t = groupTotals(daily);
assert.deepEqual(t.map(g => [g.items, g.qty, g.sales, g.margin, g.cut]), [[1, 2, 2000, 480, 432], [0, 0, 0, 0, 0], [1, 2, 2000, 480, 480], [1, 2, 2000, 0, 0]]);

// 같은 제품은 합치되 저장된 순수익 합계가 그대로여야 한다 (택배비가 줄마다 달라도)
const R = (o: object): any => ({ product_sku: 'A', product_name: 'A', supplier_name: '옛 업체', settle_supplier: '금농', quantity: 1, unit_sales_price: 1000, unit_purchase_cost: 700, total_shipping_cost: 100, total_market_fee: 0, total_other_cost: 0, net_profit: 200, ...o });
const past = recordLines([R({}), R({ quantity: 2, total_shipping_cost: 0, net_profit: 600 }), R({ unit_sales_price: 1100, net_profit: 300 }), R({ product_sku: 'X', unit_purchase_cost: 0, net_profit: null })],
  new Map([['X', { category: '가전제품' }]]));
assert.equal(past.length, 3);
assert.equal(past[0].qty, 3);
assert.ok(Math.abs(past.reduce((s, l) => s + (l.margin ?? 0), 0) - 1100) < 1e-6);
assert.equal(past[2].margin, undefined);
assert.equal(past[2].appliance, true);
// 백마진: 여러 단가로 나뉜 제품도 합계에서 딱 그 금액만 빠지고, 매입가를 모르거나 다른 제품은 그대로
const sumMargin = (ls: typeof past) => ls.reduce((s, l) => s + (l.margin ?? 0), 0);
const net = applyBackMargins(past, [{ sku: 'A', qty: 2, unit_amount: 50 }, { sku: 'A', qty: 1, unit_amount: 30 }, { sku: 'X', qty: 1, unit_amount: 999 }]);
assert.ok(Math.abs(sumMargin(past) - sumMargin(net) - 130) < 1e-6);
assert.equal(net[2].margin, undefined);
assert.deepEqual(applyBackMargins(past, []), past);
// 전액을 돌려준 제품(한돈 구이세트 140개): 매출은 계산서 그대로, 140개의 마진만 0. 품목 수는 늘지 않는다
const pork = dailyLines([D({ sku: 'P', qty: 152, unit_price: 85000, purchase_cost: 55000, shipping_cost: 0, other_cost: 0 })]);
const [porkTotal] = totalsBy(applyBackMargins(pork, [{ sku: 'P', qty: 140, unit_amount: 85000 }]), 'sku');
assert.deepEqual([porkTotal.items, porkTotal.qty, porkTotal.sales, porkTotal.refund, porkTotal.margin], [1, 152, 12920000, 11900000, 360000]);
// 판 것보다 많이 적어도 판 만큼만, 두 번 적어도 이미 뺀 것은 다시 빼지 않는다
const all = applyBackMargins(pork, [{ sku: 'P', qty: 100, unit_amount: 85000 }, { sku: 'P', qty: 999, unit_amount: 85000 }]);
assert.deepEqual([all.reduce((s, l) => s + l.qty, 0), all.reduce((s, l) => s + l.refund!, 0), sumMargin(all)], [152, 12920000, 0]);
assert.equal(totalsBy(all, 'sku')[0].items, 1);
// 일부만 돌려주면 그 금액만 빠진다
const partly = applyBackMargins(pork, [{ sku: 'P', qty: 10, unit_amount: 1000 }])[0];
assert.deepEqual([partly.sales, Math.round(partly.refund!), Math.round(partly.margin!)], [12920000, 10000, 4550000]);
// 누적 탭: 전액이면 1개당 수익만, 일부면 적은 금액 그대로, 정산 기록이 없으면 그대로
const rec = [R({ project: 'KITO', round_name: '17회', product_sku: 'P', quantity: 434, unit_sales_price: 85000, unit_purchase_cost: 55000, total_shipping_cost: 0, net_profit: 1 })];
const B = (o: object) => ({ project: 'KITO', round_label: '17회 11차', sku: 'P', qty: 410, unit_amount: 85000, ...o });
assert.deepEqual(backMarginLosses(rec, [B({}), B({ qty: 5, unit_amount: 1000 }), B({ round_label: '18회' })]).map(b => b.unit_amount), [30000, 1000, 85000]);
const bySku = totalsBy(past, 'sku');
assert.deepEqual(bySku.map(t => [t.key, t.items, t.qty, t.sales]), [['A', 2, 4, 4100], ['X', 1, 1, 1000]]);
console.log('roundHistory 통과');
