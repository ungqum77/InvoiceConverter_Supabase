import assert from 'node:assert/strict';
import { checkSupplier, parseParts, partsText, countBoxes, type Statement } from './statementCheck.ts';

assert.deepEqual(parseParts('들깨장어탕 500g*2, 장어곰탕 500g'), [{ item: '들깨장어탕 500g', count: 2 }, { item: '장어곰탕 500g', count: 1 }]);
assert.equal(partsText([{ item: 'A', count: 2 }, { item: 'B', count: 1 }]), 'A*2, B');

// 설국 12/10: 단가는 부가세 포함, 금액 칸은 공급가액 + 세액
const line = (item: string, qty: number, unitPrice: number, supply: number, vat: number, isShipping = false) => ({ item, qty, unitPrice, supply, vat, isShipping });
const st: Statement = {
  supplier: '설국', supplierAsWritten: '㈜설국', date: '2026-12-10', docVat: 0, printedTotal: 113364, notes: '', mapping: [],
  lines: [
    line('들깨장어탕 500g', 15, 3300, 45000, 4500),
    line('얼큰들깨장어탕 500g', 8, 3500, 25455, 2545),
    line('장어곰탕 500g', 3, 4488, 12240, 1224),
    line('택배비', 7, 3200, 20364, 2036, true),
  ],
};
const P = { a: '들깨장어탕 500g', b: '얼큰들깨장어탕 500g', c: '장어곰탕 500g' };
const parts: Record<string, string> = { p2: `${P.a}, ${P.b}`, p4: `${P.a}*2, ${P.b}, ${P.c}`, p6: `${P.a}*4, ${P.b}, ${P.c}` };
const r = checkSupplier([
  { id: 'p2', name: '2팩', qty: 5, purchase: 34000, shipping: 0 },
  { id: 'p4', name: '4팩', qty: 1, purchase: 13600, shipping: 0 },
  { id: 'p6', name: '6팩', qty: 2, purchase: 27200, shipping: 0 },
], p => parseParts(parts[p.id]), [st]);

assert.deepEqual(r.items.map(i => [i.stQty, i.orderQty, i.mathOk]), [[15, 15, true], [8, 8, true], [3, 3, true]]);
assert.deepEqual(r.products.map(p => p.stUnit), [6800, 14588, 21188]);
assert.deepEqual(r.products.map(p => p.diff), [0, -988, -15176]);
assert.equal(r.stLinesTotal, 113364);
assert.deepEqual(r.shipping, { stQty: 7, stTotal: 22400, ours: 0 });
assert.equal(r.problems, 2); // 4팩·6팩 단가

// 계산이 틀린 줄, 발주에 없는 품목, 명세서에 없는 제품
const bad = checkSupplier([{ id: 'x', name: 'X', qty: 2, purchase: 2000, shipping: 0 }], () => [{ item: '없는품목', count: 1 }], [{
  ...st, printedTotal: null, lines: [line('A', 2, 1000, 2500, 0)],
}]);
assert.equal(bad.items.find(i => i.item === 'A')!.mathOk, false);
assert.equal(bad.items.find(i => i.item === '없는품목')!.stQty, null);
assert.equal(bad.products[0].stUnit, null);

// 줄 세액 없이 문서 세액만 있으면 비율로 나눠 붙인다
const docVat = checkSupplier([], () => [], [{ ...st, docVat: 100, printedTotal: 1100, lines: [line('A', 1, 1000, 1000, 0)] }]);
assert.equal(docVat.stLinesTotal, 1100);

// 한 품목으로만 된 제품은 단가표 금액을 업체 품목 1개로 환산해 보여 준다 (500g x 2 세트 7,400 → 3,700)
const one = checkSupplier([{ id: 'd', name: '동태 x2', qty: 21, purchase: 155400, shipping: 98700 }], () => [{ item: '동태알곤이탕 500g', count: 2 }],
  [{ ...st, printedTotal: null, lines: [line('동태알곤이탕 500g', 42, 3700, 155400, 0)] }]);
assert.deepEqual(one.items[0].ourUnits, [3700]);
assert.equal(one.products[0].shipUnit, 4700);

console.log('statementCheck ok');

// 박스 수: 같은 송장번호 = 합포장 1박스, 송장 없는 주문은 1박스로 추정, KEY 없는 옛 기록은 명세서 박스 수
{
  const t = new Map([['A', '111'], ['B', '111'], ['C', '222']]);
  assert.deepEqual(countBoxes(['A', 'B', 'C'], t, 9), { boxes: 2, orders: 3, how: '송장번호 기준' });
  assert.equal(countBoxes(['A', 'B', 'C', 'D'], t, 9).boxes, 3);
  assert.equal(countBoxes(['A', null], t, 9).boxes, 9);
  assert.equal(countBoxes([], t, 0).orders, null);
}
