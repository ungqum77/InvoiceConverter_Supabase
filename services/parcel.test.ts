import assert from 'node:assert/strict';
import { carrierOf } from './parcel.ts';

assert.equal(carrierOf('CJ대한통운'), 'cj');
assert.equal(carrierOf('cj 택배'), 'cj');
assert.equal(carrierOf('대한통운'), 'cj');
assert.equal(carrierOf('롯데택배'), 'lotte');
assert.equal(carrierOf('롯데글로벌로지스'), 'lotte');
assert.equal(carrierOf('로젠택배'), 'logen');
assert.equal(carrierOf('우체국택배'), 'epost');
assert.equal(carrierOf('한진택배'), null);
assert.equal(carrierOf(''), null);
console.log('parcel.test.ts 통과');
