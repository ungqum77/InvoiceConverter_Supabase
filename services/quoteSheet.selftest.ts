// 실행: node services/quoteSheet.selftest.ts
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert';
import JSZip from 'jszip';
import { fillQuote, excelDate, QUOTE_TEMPLATES } from './quoteSheet.ts';

assert.equal(excelDate(new Date(2026, 10, 8)), 46334); // 키토 원본 A6
const products: any[] = [
  { name: '과세 A & <B>', salesPrice: 22000, vatType: 'taxable', spec: '1kg' },
  { name: '면세 한우', salesPrice: 50000, vatType: 'exempt' },
];
for (const [key, t] of Object.entries(QUOTE_TEMPLATES)) {
  const out = await fillQuote(readFileSync(`public${t.url}`), products, t.lastRow, new Date(2026, 11, 21));
  const xml = await (await JSZip.loadAsync(out)).file('xl/worksheets/sheet1.xml')!.async('string');
  assert.match(xml, /<c r="B12"[^>]*t="inlineStr"><is><t xml:space="preserve">과세 A &amp; &lt;B&gt;<\/t>/);
  assert.match(xml, /<c r="N12"[^>]*><f>L12\/1.1<\/f><v>20000<\/v>/);
  assert.match(xml, /<c r="R13"[^>]*><v>0<\/v><\/c>/);
  assert.match(xml, /<c r="N13"[^>]*><f>L13<\/f><v>50000<\/v>/);
  assert.match(xml, /<c r="B14" s="\d+"\/>/); // 예전 견본 줄은 비움
  assert.doesNotMatch(xml, /t="shared"/);
  writeFileSync(`${process.env.OUT ?? '.'}/test_${key}.xlsx`, out);
}
// 양식 줄(키토 15줄)보다 많으면 줄을 늘린다: 20개 → 12~31행, 총계는 27→32행, 아래 도장 그림도 5줄 내려감
{
  const many = Array.from({ length: 20 }, (_, i) => ({ ...products[0], name: `제품${i + 1}` }));
  const out = await fillQuote(readFileSync('public/quote-templates/kito.xlsx'), many as any, 26, new Date());
  writeFileSync(`${process.env.OUT ?? '.'}/test_KITO_20.xlsx`, out);
  const z = await JSZip.loadAsync(out);
  const xml = await z.file('xl/worksheets/sheet1.xml')!.async('string');
  assert.match(xml, /<c r="B31"[^>]*><is><t xml:space="preserve">제품20<\/t>/);
  assert.match(xml, /<c r="A31"[^>]*><v>20<\/v><\/c>/);
  assert.match(xml, /<mergeCell ref="B31:I31"\/>/);
  assert.match(xml, /<mergeCell ref="A32:M32"\/>/);        // 총계 줄
  assert.doesNotMatch(xml, /<mergeCell ref="A27:M27"\/>/);
  assert.match(xml, /<dimension ref="A1:Y63"\/>/);
  for (let r = 13; r <= 31; r++) assert.match(xml, new RegExp(`<c r="V${r}" s="40"`)); // 비고 서식 = 첫 줄
  const count = Number(xml.match(/<mergeCells count="(\d+)"/)![1]);
  assert.equal(count, (xml.match(/<mergeCell ref=/g) || []).length);
  const rows = [...xml.matchAll(/<row r="(\d+)"/g)].map(m => +m[1]);
  assert.deepEqual(rows, [...rows].sort((a, b) => a - b));       // 줄 번호 순서 그대로
  assert.equal(new Set(rows).size, rows.length);
  const dr = await z.file('xl/drawings/drawing1.xml')!.async('string');
  assert.deepEqual([...dr.matchAll(/<xdr:row>(\d+)/g)].map(m => +m[1]), [31, 37, 0, 6]);
}
console.log('quoteSheet ok');
