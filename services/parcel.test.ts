import assert from 'node:assert/strict';
import { carrierOf, directKind, parcelGroups } from './parcel.ts';

assert.equal(carrierOf('CJ대한통운'), 'cj');
assert.equal(carrierOf('cj 택배'), 'cj');
assert.equal(carrierOf('대한통운'), 'cj');
assert.equal(carrierOf('롯데택배'), 'lotte');
assert.equal(carrierOf('롯데글로벌로지스'), 'lotte');
assert.equal(carrierOf('로젠택배'), 'logen');
assert.equal(carrierOf('우체국택배'), 'epost');
assert.equal(carrierOf('한진택배'), 'hanjin');
assert.equal(carrierOf('경동택배'), null);
assert.equal(directKind('물류직접배송', '물류직접배송'), '물류직접배송');
assert.equal(directKind('직접수령', '직접수령'), '직접수령');
assert.equal(directKind('', '직접배송'), '직접배송');
assert.equal(directKind('로젠택배', '45789355161'), null);

const r = (order_key: string, courier: string, tracking_no: string, receiver: string) => ({ order_key, courier, tracking_no, receiver, address: '주소' + receiver });
const g = parcelGroups([
  r('A', '로젠', '111', '김'), r('B', '로젠', '111', '김'), // 같은 사람 → 합포장
  r('C', '로젠', '222', '이'), r('D', '로젠', '222', '박'), // 여러 사람이 한 송장 → 그래도 한 묶음
  r('E', '물류직접배송', '물류직접배송', '최'), r('F', '물류직접배송', '물류직접배송', '정'),
  r('G', '', '', '한'),
]);
assert.equal(g.get('A')!.id, g.get('B')!.id);
assert.equal(g.get('A')!.direct, null);
assert.equal(g.get('C')!.id, g.get('D')!.id);
assert.equal(g.get('C')!.direct, null);
assert.notEqual(g.get('E')!.id, g.get('F')!.id);
assert.equal(g.get('E')!.direct, '물류직접배송');
assert.equal(g.get('G')!.id, '대기:G');
assert.equal(carrierOf(''), null);
console.log('parcel.test.ts 통과');
