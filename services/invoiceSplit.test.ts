import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseInvoiceLines, parseUpload, modelOf, buildNameIndex, groupBySupplier, splitWorkbook, similarity, normName, UNKNOWN_SUPPLIER } from './invoiceSplit.ts';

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
  { ...P('SUP-0001-P0077', '무항생제 1등급 특란 40알 오메가3', '희만농장(달걀)'), purchaseCost: 30000 },
  P('P280-DEFAULT', '무항생제 1등급 특란 40알 오메가3', '다른농장'),
  { ...P('SUP-0001-P0125', '한돈  삼겹살 1kg 국내산', '새나라육가공'), purchaseCost: 45000 },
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
// 지불 금액 = 매입가 × 수량. 매입가 모르는 줄은 0원으로 더하지 않고 표시한다
assert.deepEqual(sum.at(-1), ['합계', 3, 333, '10470000 (매입가 없음 1줄)', 11868000, 0, 11868000]);
const egg = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['희만농장(달걀)'], { header: 1 });
assert.deepEqual(egg[1].slice(4, 8), ['수량', '매입 단가(업체→나)', '매입 금액', '계산서 단가(플랫폼→나)']);
assert.deepEqual(egg[2].slice(4, 7), [295, 30000, 8850000]);
assert.equal(egg.at(-1)![6], 8850000);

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
assert.deepEqual(up.lines[0], { sheet: '과세', sku: 'SUP-0001-P0161', name: '[국일] 전기요', spec: '더블', qty: 5, unit: 170000, supply: 772725, tax: 77275 });
assert.equal(up.lines[1].spec, '손질 / 1.2kg');
assert.equal(parseUpload([{ name: '면세', rows }]).kind, '세금계산서');
// 세금계산서집계: 카테고리별 시트는 건너뛰고, 과세/면세는 '세금' 칸, 금액은 파일 값 그대로
const th = ['카테고리', '제품코드', '제품명', '세금', '수량', '단가', '판매금액(P)', '공급가액', '세액', '세금계산서 금액'];
const ts = parseUpload([
  { name: '카테고리별', rows: [['제목'], ['카테고리', '제품 수', '수량']] },
  { name: '과세', rows: [['제목'], th, ['가전', 'SUP-0001-P0063', '쿠쿠 글라스 에어플라이어', '과세', 2, 165000, 2200000, 300000, 30000, 330000], ['합계', '', '', '', 2, '', 0, 300000, 30000, 330000]] },
  { name: '면세', rows: [['제목'], th, ['수산', 'SUP-0001-P0004', '건어물 선물세트 C', '면세', 2, 51000, 660000, 102000, 0, 102000]] },
]);
assert.equal(ts.kind, '세금계산서집계');
assert.deepEqual(ts.lines.map(l => [l.sheet, l.sku, l.qty, l.unit, l.supply, l.tax]), [['면세', 'SUP-0001-P0004', 2, 51000, 102000, 0], ['과세', 'SUP-0001-P0063', 2, 165000, 300000, 30000]]);
// 축협: 가전제품(품목군 또는 K2 카테고리)과 그 밖을 다른 시트로
const coop = [{ ...P('SUP-9', 'TV', '창원시축산농협'), category: '가전제품' }, { ...P('SUP-8', '한우', '창원시축산농협'), category: '축산,정육' }, { ...P('SUP-7', '냉동고', '창원시축산농협'), coopGroup: '가전제품' }];
const cg = groupBySupplier(coop.map(p => ({ sheet: '과세', name: p.name, spec: '', qty: 1, unit: 1, supply: 1, tax: 0 })), l => coop.find(p => p.name === l.name));
assert.deepEqual(cg.map(g => [g.supplier, g.lines.length]), [['창원시축산농협_가전제품', 2], ['창원시축산농협_그외', 1]]);
// 모델 번호: 추가 제품명 먼저, 용량 표기는 빼고, 한글 뒤에 붙은 것도 떼어 냄
assert.equal(modelOf('LG 디오스 김치톡톡 327L  Z330MEEF21.AKOR', 'x'), 'Z330MEEF21.AKOR');
assert.equal(modelOf('쿠쿠 3.5L 초음파가습기-CH-G0320FW'), 'CH-G0320FW');
assert.equal(modelOf('', '전기주전자 HD-9351 (1.7L)'), 'HD-9351');
assert.equal(modelOf('[애플] 아이패드 에어 M4 11 256GB'), '');
assert.equal(modelOf('[한일의료기] EMF프리미엄 카본매트  HLD-S207(26) HLD-D207(26)'), 'HLD-S207(26) HLD-D207(26)');
assert.equal(modelOf('원터치 가마솥 3~4인용 (가스불/인덕션/하이라이트)  MP1.4'), 'MP1.4');
assert.equal(modelOf('로보락 로봇 청소기 Qrevo L Pro  Q-REVO_L_PRO'), 'Q-REVO_L_PRO');
assert.equal(modelOf('LG전자 HOM-BOT AI 오브제컬렉션'), ''); // 숫자·밑줄 없는 영문은 모델 아님
// 가전제품이 있는 시트만 품목과 규격 사이에 모델 칸, 그 밖 줄은 빈칸
const tv = { ...P('SUP-9', 'TV', '내서농협'), category: '가전제품', additionalName: 'LG 85 TV 85QNED82BKA.AKR' };
const mg = groupBySupplier([{ sheet: '과세', name: 'TV', spec: '85인치', qty: 1, unit: 1, supply: 1, tax: 0 }, { sheet: '과세', name: '한우', spec: '', qty: 1, unit: 1, supply: 1, tax: 0 }],
  l => (l.name === 'TV' ? tv : P('SUP-8', '한우', '온유푸드')));
const mw = XLSX.read(splitWorkbook(mg, 't'), { type: 'array' });
const tvRows = XLSX.utils.sheet_to_json<unknown[]>(mw.Sheets['내서농협'], { header: 1 });
assert.deepEqual(tvRows[1].slice(0, 4), ['구분', '품목', '모델', '규격']);
assert.deepEqual(tvRows[2].slice(1, 4), ['TV', '85QNED82BKA.AKR', '85인치']);
assert.equal(XLSX.utils.sheet_to_json<unknown[]>(mw.Sheets['온유푸드'], { header: 1 })[1][2], '규격');
console.log('invoiceSplit ok');
