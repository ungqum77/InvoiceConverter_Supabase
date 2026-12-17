/**
 * 돼지고기 빽마진 사업소득 엑셀 → 농협 다계좌(단체) 이체 파일 행.
 * 엑셀 읽기·쓰기는 화면에서 하고, 여기는 표(행 배열)만 다룬다.
 */

/** 농협 인터넷뱅킹 은행 코드표 (이름은 아래 bankKey 로 정규화한 모양) */
const BANK_CODES: Record<string, string> = {
  농협: '011', 지역농협: '012', 단위농협: '012', 농축협: '012',
  경남: '039', 광주: '034', 국민: '004', kb국민: '004', 기업: '003', ibk기업: '003',
  아이엠: '031', 아이엠대구: '031', 아이엠뱅크: '031', im뱅크: '031', 대구: '031', 부산: '032', 산업: '002', kdb산업: '002',
  산림조합: '064', 새마을금고: '045', 새마을: '045', 수협: '007', 신한: '088', 신협: '048',
  sc제일: '023', 제일: '023', 우리: '020', 우체국: '071', 전북: '037', 저축: '050',
  제주: '035', 중국건설: '067', ccb: '067', 중국공상: '062', icbc: '062', 중국: '063', boc: '063',
  하나: '081', keb하나: '081', 한국씨티: '027', 씨티: '027',
  k뱅크: '089', 케이뱅크: '089', 카카오뱅크: '090', 카카오: '090', 토스뱅크: '092', 토스: '092',
  뱅크오브아메리카: '060', bnp파리바: '061', 도이치: '055', jp모간: '057', hsbc: '054', 홍콩: '054',
  nh투자증권: '247', 교보증권: '261', 다올투자증권: '227', 대신증권: '267', 메리츠증권: '287',
  미래에셋증권: '238', 부국증권: '290', 삼성증권: '240', 상상인증권: '221', 신영증권: '291',
  신한투자증권: '278', 유안타증권: '209', 유진투자증권: '280', 카카오페이증권: '288',
  케이프투자증권: '292', 키움증권: '264', 토스증권: '271', 하나증권: '270', 하이투자증권: '262',
  한국투자증권: '243', 한국포스증권: '294', 한화투자증권: '269', 현대차증권: '263',
  bnk투자증권: '224', db증권: '279', ibk투자증권: '225', kb증권: '218', ls증권: '265', sk증권: '266',
};

/** "NH농협은행" → "농협", "아이엠 (구)대구" → "아이엠대구", "우리은행" → "우리" */
const bankKey = (name: string) => name.toLowerCase().replace(/\(.*?\)|\s/g, '').replace(/^nh(?=농협)/, '').replace(/은행$/, '');

/** 은행 이름(또는 숫자 코드) → 3자리 코드. 모르면 null */
export const bankCode = (name: string): string | null => {
  const s = String(name ?? '').trim();
  if (/^\d{1,3}$/.test(s)) return s.padStart(3, '0');
  return BANK_CODES[bankKey(s)] ?? null;
};

/** 한글 2바이트·그 밖 1바이트로 세어 자른다 (농협: 한글 10자 / 영문·숫자 20자) */
export const cutBytes = (s: string, max: number) => {
  let out = '', n = 0;
  for (const ch of s) { n += ch.charCodeAt(0) > 127 ? 2 : 1; if (n > max) break; out += ch; }
  return out;
};

export type TransferRow = { no: string; name: string; bank: string; code: string | null; account: string; amount: number };
export type Parsed = { rows: TransferRow[]; total: number | null };

const clean = (v: unknown) => String(v ?? '').replace(/\s/g, '');
const num = (v: unknown) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0;

/**
 * 사업소득 표(엑셀 글자 그대로, header:1 · raw:false)에서 성명·은행명·계좌번호·지급액을 뽑는다.
 * 머리글 줄은 '성명' 칸으로 찾고, '합계' 줄의 지급액은 대조용으로 돌려준다.
 */
export const parseBackMargin = (aoa: unknown[][]): Parsed => {
  const h = aoa.findIndex(r => r.some(c => clean(c) === '성명'));
  if (h < 0) throw new Error("'성명' 머리글을 찾지 못했습니다.");
  const col = (label: string) => {
    const i = aoa[h].findIndex(c => clean(c) === label);
    if (i < 0) throw new Error(`'${label}' 열을 찾지 못했습니다.`);
    return i;
  };
  const [cName, cBank, cAcc, cPay] = ['성명', '은행명', '계좌번호', '지급액'].map(col);
  const rows: TransferRow[] = [];
  let total: number | null = null;
  for (const r of aoa.slice(h + 1)) {
    if (r.some(c => clean(c) === '합계')) { total = num(r[cPay]); break; }
    const name = String(r[cName] ?? '').trim();
    const amount = num(r[cPay]);
    if (!name || amount <= 0) continue;
    const bank = String(r[cBank] ?? '').trim();
    rows.push({ no: String(r[0] ?? ''), name, bank, code: bankCode(bank), account: String(r[cAcc] ?? '').replace(/[^0-9]/g, ''), amount });
  }
  return { rows, total };
};

/** 농협 샘플(MultipleTransferNewSample.xls)과 같은 6열 표 */
export const transferAoa = (rows: TransferRow[], recvLabel: string, memo: string) => [
  ['은행코드/은행명', '입금계좌번호', '이체금액', '입금통장표시내용', '출금통장표시내용', '이체메모'],
  ...rows.map(r => [Number(r.code), r.account, r.amount, cutBytes(recvLabel, 20), cutBytes(r.name, 20), cutBytes(memo, 40)]),
];
