// 실행: node services/nhTransfer.check.ts <사업소득.xlsx>
import { createRequire } from 'node:module';
import assert from 'node:assert';
import { bankCode, cutBytes, parseBackMargin, transferAoa } from './nhTransfer.ts';
const XLSX = createRequire(import.meta.url)('xlsx');
assert.equal(bankCode('NH농협은행'), '011'); assert.equal(bankCode('케이뱅크'), '089');
assert.equal(bankCode('한국투자증권'), '243'); assert.equal(bankCode('아이엠 (구)대구'), '031');
assert.equal(bankCode('11'), '011'); assert.equal(bankCode('없는은행'), null);
assert.equal(cutBytes('가나다라마바사아자차카', 20), '가나다라마바사아자차');
const file = process.argv[2];
if (file) {
  const wb = XLSX.readFile(file);
  const { rows, total } = parseBackMargin(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false }));
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  console.log(rows.length, '명', sum, '원본합계', total, '모르는 은행', rows.filter(r => !r.code).map(r => r.bank));
  assert.equal(sum, total);
  const out = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(out, XLSX.utils.aoa_to_sheet(transferAoa(rows, '키토빽마진', '12월 17차')), 'Sheet1');
  XLSX.writeFile(out, process.env.OUT ?? 'out.xls');
}
console.log('ok');
