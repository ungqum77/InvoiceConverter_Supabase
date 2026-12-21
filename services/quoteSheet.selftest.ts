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
await assert.rejects(fillQuote(readFileSync('public/quote-templates/kito.xlsx'), Array(16).fill(products[0]), 26, new Date()));
console.log('quoteSheet ok');
