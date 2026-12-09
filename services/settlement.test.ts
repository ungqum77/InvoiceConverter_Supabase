import assert from 'node:assert/strict';
import { settleLine, parseRound, readOrderPrices, vatOf } from './settlement.ts';
import { isRemoteArea } from './remoteArea.ts';

// 도서산간·제주: 택배비 3,500 × 2 + 5,000
assert.equal(settleLine({ qty: 2, salesPrice: 10000, cost: 5000, shippingUnit: 3500, shippingExtra: 5000, vat: 'taxable' }).shipping, 12000);
assert.equal(isRemoteArea('63100', ''), true);                     // 제주
assert.equal(isRemoteArea('', '(40240) 경북 울릉군 울릉읍'), true); // 주소 안 우편번호
assert.equal(isRemoteArea('', '제주특별자치도 제주시 연동'), true);
assert.equal(isRemoteArea('54808', '(54808) 전북 전주시'), false);
assert.equal(isRemoteArea('', '서울 중구 청파로'), false);

// 문서 8번 테스트
let r = settleLine({ qty: 1, salesPrice: 33000, cost: 26972, shippingUnit: 0, vat: 'taxable' }); // 화장지 24롤 키토
assert.equal(r.sales, 33000); assert.equal(r.salesVat, 3000); assert.equal(r.purchase, 26972); assert.equal(r.profit, 6028);

r = settleLine({ qty: 2, salesPrice: 15900, cost: 12000, shippingUnit: 3000, vat: 'taxable' }); // 햇반 다온
assert.equal(r.sales, 31800); assert.equal(r.purchase, 24000); assert.equal(r.shipping, 6000); assert.equal(r.profit, 1800);

r = settleLine({ qty: 1, salesPrice: 34000, cost: 28000, vat: 'exempt' }); // 계란 면세
assert.equal(r.salesVat, 0); assert.equal(r.purchaseVat, 0);

r = settleLine({ qty: 3, salesPrice: 10000, cost: 0, vat: 'taxable' }); // 업체공급가 없음
assert.equal(r.sales, 30000); assert.equal(r.purchase, null); assert.equal(r.profit, null); assert.equal(r.margin, null);

// 부가세 포함가 분리: 22,000 → 2,000 / 11,000 → 1,000
assert.equal(vatOf(22000, 'taxable'), 2000); assert.equal(vatOf(11000, 'taxable'), 1000); assert.equal(vatOf(11000, 'exempt'), 0);

// 수수료·기타비용, 실제 택배 건수
r = settleLine({ qty: 2, salesPrice: 100000, cost: 70000, shippingUnit: 3000, shippingCount: 1, vat: 'taxable', marketFeeRate: 5, otherCost: 1000 });
assert.equal(r.shipping, 3000); assert.equal(r.marketFee, 10000); assert.equal(r.other, 2000);
assert.equal(r.profit, 200000 - 140000 - 3000 - 10000 - 2000);

// 회차·차수
assert.deepEqual(parseRound('K2 17회차 17회차 10차마감 (택배요청서_㈜미성상회).xlsx'), { roundName: '17회', roundSeq: '10차' });
assert.deepEqual(parseRound('다온형식_주식회사 미성상회 16회.xlsx'), { roundName: '16회', roundSeq: '' });
assert.deepEqual(parseRound('D16 발주.xlsx'), { roundName: '16회', roundSeq: '' });
assert.deepEqual(parseRound('17회 2차.xlsx'), { roundName: '17회', roundSeq: '2차' });
assert.deepEqual(parseRound('주문.xlsx'), { roundName: '', roundSeq: '' });

// 다온 품목 합계: 사용자 '단가'(원가) 열은 쓰지 않는다, 합계 줄은 건너뛴다
const daon = readOrderPrices([{ name: '품목 합계', rows: [
  ['발주번호', '협력업체', '상품명', '품목 SKU', '옵션', '과세 구분', '수량', '매입단가(공급대가)', '공급대가', '공급가액', '세액', '단가'],
  ['합계', '', '', '', '', '', 1594, '', 45335700],
  ['PO1', '미성', '계란', 'P280-DEFAULT', '', '면세', 364, 25000, 9100000, 9100000, 0, 21000],
  ['PO1', '미성', '햇반', 'p267-default', '', '과세', 68, '15,900', 1081200, 982872, 98328, 12000],
]}]);
assert.equal(daon.prices.get('P280-DEFAULT')?.unit, 25000);
assert.equal(daon.prices.get('P267-DEFAULT')?.unit, 15900);
assert.equal(daon.prices.get('P280-DEFAULT')?.vatLabel, '면세');

// 키토 집계: 제목 줄 다음 헤더, 금액 ÷ 수량. SKU 없는 시트는 건너뛴다
const kito = readOrderPrices([
  { name: '과세', rows: [['제품명', '모델명', '수량', '새가격'], ['밥솥', '밥솥', 3, 306000]] },
  { name: '면세', rows: [
    ['㈜미성상회 · 17회차 · 세금계산서 집계'],
    ['제품코드', '제품명', '세금', '수량', '판매금액(P)', '공급가액', '세액', '세금계산서 금액'],
    ['SUP-0001-P0001', '한우', '면세', 35, 38500000, 5950000, 0, 5950000],
  ]},
]);
assert.equal(kito.prices.get('SUP-0001-P0001')?.unit, 170000);
assert.deepEqual(kito.skipped, ['과세']);

// 같은 SKU 에 단가가 둘이면 알린다
const c = readOrderPrices([{ name: 's', rows: [['SKU', '판매단가'], ['A-1', 100], ['A-1', 120]] }]);
assert.deepEqual(c.conflicts, [{ sku: 'A-1', values: [100, 120] }]);

console.log('settlement.test.ts OK');
