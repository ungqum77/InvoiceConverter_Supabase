// 실행: node services/priceTable.test.ts
import assert from 'node:assert/strict';
import { parsePriceTable, diffPriceTable, buildPriceTableAoa, unitProfit, priceIssues, compareSortValues } from './priceTable.ts';

const db: any[] = [
  { id: '1', sku: 'SUP-0001-P0059', name: '화장지 24롤', supplierName: '창원시축산농협', templateId: 't', salesPrice: 33000, purchaseCost: 26972, shippingCost: 0, vatType: 'taxable' },
  { id: '2', sku: 'P267-DEFAULT', name: '햇반', supplierName: '창원시축산농협', templateId: 't', salesPrice: 15900, purchaseCost: 12000, shippingCost: 3000, vatType: 'taxable' },
  { id: '3', sku: 'SUP-0001-P0158', name: '사과즙', supplierName: '', templateId: 't', salesPrice: 34000, purchaseCost: 0, shippingCost: 0, vatType: 'taxable' },
];

// 참고자료 단가표와 같은 모양: 4행 머리글
const aoa = [
  ['키토 단가표'], ['안내'], [],
  ['SKU', '제품명', '규격·옵션', '카테고리', '과세', '상태', '공급처', '판매가(원)', '업체공급가(원)', '택배비(원)', '개당 수익(원)', '수익률', '판매가 중 부가세(원)', '다온 SKU', '확인 필요·비고'],
  [' sup-0001-p0059 ', '화장지 24롤', '24롤', '생활용품', '과세', '판매중', '창원시축산농협', 33000, 26972, 0, 6028, 0.18, 3000, 'P263-DEFAULT', null],
  ['P267-DEFAULT', '햇반', null, null, '면세', null, '창원시축산농협', '16,900', 12000, 3000, null, null, null, null, '메모'],
  ['SUP-0001-P0158', '사과즙', null, null, '과세', null, null, 34000, null, null, null, null, null, null, '업체공급가 확인 필요'],
  ['SUP-0001-P9999', '없는 제품', null, null, '과세', null, '금농', 1000, 500, 0],
];

const { rows, error } = parsePriceTable(aoa);
assert.equal(error, undefined);
assert.equal(rows.length, 4);
assert.equal(rows[0].sku, 'SUP-0001-P0059');            // 공백 제거·대문자
assert.equal(rows[1].salesPrice, 16900);                 // '16,900' → 숫자
assert.equal(rows[1].vatType, 'exempt');
assert.equal(rows[2].purchaseCost, undefined);           // 빈 칸은 읽지 않는다
assert.equal(rows[0].counterpartSku, 'P263-DEFAULT');

const { changes, missing } = diffPriceTable(rows, db);
const pick = (sku: string, f: string) => changes.find(c => c.product.sku === sku && c.field === f);
assert.equal(pick('SUP-0001-P0059', 'salesPrice'), undefined);          // 같으면 변경 없음
assert.equal(pick('SUP-0001-P0059', 'spec')?.to, '24롤');
assert.equal(pick('P267-DEFAULT', 'salesPrice')?.to, 16900);
assert.equal(pick('P267-DEFAULT', 'vatType')?.to, 'exempt');
assert.equal(pick('SUP-0001-P0158', 'purchaseCost'), undefined);        // 빈 칸이면 DB 값 유지
assert.deepEqual(missing.map(m => m.sku), ['SUP-0001-P9999']);

// 단가 확인 필요: 업체공급가·공급처 빈 SKU
assert.equal(unitProfit(db[2]), undefined);
assert.deepEqual(priceIssues(db[2]), ['업체공급가 없음', '공급처 없음']);
assert.equal(unitProfit(db[0]), 6028);

// 내보낸 파일을 그대로 다시 올리면 바뀌는 것이 없어야 한다
const back = parsePriceTable(buildPriceTableAoa(db, '테스트'));
assert.equal(back.rows.length, 3);
assert.deepEqual(diffPriceTable(back.rows, db).changes, []);

// 열 정렬: 빈 값은 오름·내림 모두 맨 뒤, SKU 숫자는 자연 정렬
const sortBy = (xs: any[], desc = false) => [...xs].sort((a, b) => compareSortValues(a, b, desc));
assert.deepEqual(sortBy(['P10', '', 'P9', null]), ['P9', 'P10', '', null]);
assert.deepEqual(sortBy([3, undefined, 10, 1], true), [10, 3, 1, undefined]);
assert.deepEqual(sortBy(['축협', '내서농협', '순수한우곰탕']), ['내서농협', '순수한우곰탕', '축협']);

console.log('priceTable.test.ts OK');
