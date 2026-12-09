/* 06_Hometax_Denglu/src/lib/hometax 에서 가져온 홈택스 일괄발급 양식 로직. 고칠 때는 원본과 같이 고친다. */
/**
 * 홈택스 업로드 양식 열 정의 (명세 5.1~5.3)
 * - 일반 양식: 1~100건, 공급자 열 포함 (과세 59열 / 면세 54열)
 * - 대량 양식: 101~1000건, 공급자 열 없음 — 홈택스에 로그인한 사업자가 공급자 (과세 51열 / 면세 46열)
 *   대량 양식 문구는 국세청 원본(docs/hometax-forms/*_대량.xls)과 같게 쓴다.
 */
import type { TaxKind } from "./types.ts";

export type FormType = "general" | "bulk";

export const SHEET_NAME = "엑셀업로드양식";
export const HEADER_ROW = 6;
export const FIRST_DATA_ROW = 7;
export const MAX_ITEMS_PER_INVOICE = 4;
/** 일반 양식 최대 건수. 넘으면 대량 양식 */
export const MAX_GENERAL_INVOICES = 100;
/** 대량 양식 한 파일 최대 건수. 넘으면 파일을 나눈다 */
export const MAX_BULK_INVOICES_PER_FILE = 1000;

export const TYPE_CODE: Record<TaxKind, string> = { taxable: "01", exempt: "05" };

/** 일반 양식 행에서 공급자 8열(3~10열)의 위치 — 대량 양식은 이 열을 뺀다 */
export const SUPPLIER_COL_START = 2; // 0부터 센 위치
export const SUPPLIER_COL_COUNT = 8;

/** 필수 머리글 배경(주황) / 나머지(연두) */
export const FILL_REQUIRED = "FFCC99";
export const FILL_OPTIONAL = "CCFFCC";

/** 길이 제한(byte) */
export const LIMITS = {
  supplierBizNo: 10,
  buyerBizNo: 13,
  subNo: 4,
  name: 70,
  ceo: 30,
  address: 150,
  bizType: 40,
  bizItem: 60,
  email: { taxable: 40, exempt: 50 } as Record<TaxKind, number>,
  note: 150,
  itemName: 100,
  spec: 60,
  itemNote: 100,
  moneyDigits: 15,
  qtyIntDigits: 10,
  unitPriceIntDigits: 13,
} as const;

export interface ColumnDef {
  header: string;
  required: boolean;
  width: number;
}

const col = (header: string, required = false, width = 14): ColumnDef => ({ header, required, width });

const supplierColumns = (): ColumnDef[] => [
  col('공급자 등록번호\n("-" 없이 입력)', true, 16),
  col("공급자\n종사업장번호", false, 10),
  col("공급자 상호", true, 20),
  col("공급자 성명", true, 12),
  col("공급자 사업장주소", false, 30),
  col("공급자 업태", false, 14),
  col("공급자 종목", false, 14),
  col("공급자 이메일", false, 22),
];

const buyerColumns = (): ColumnDef[] => [
  col('공급받는자 등록번호\n("-" 없이 입력)', true, 16),
  col("공급받는자 \n종사업장번호", false, 10),
  col("공급받는자 상호", true, 20),
  col("공급받는자 성명", true, 12),
  col("공급받는자 사업장주소", false, 30),
  col("공급받는자 업태", false, 14),
  col("공급받는자 종목", false, 14),
  col("공급받는자 이메일1", false, 22),
  col("공급받는자 이메일2", false, 22),
];

function itemColumns(n: number, withTax: boolean): ColumnDef[] {
  const cols = [
    col(`일자${n}\n(2자리, 작성년월 제외)`, n === 1, 12),
    col(`품목${n}`, false, 20),
    col(`규격${n}`, false, 10),
    col(`수량${n}`, false, 8),
    col(`단가${n}`, false, 12),
    col(`공급가액${n}`, n === 1, 14),
  ];
  if (withTax) cols.push(col(`세액${n}`, n === 1, 12));
  cols.push(col(`품목비고${n}`, false, 14));
  return cols;
}

const paymentColumns = (): ColumnDef[] => [col("현금"), col("수표"), col("어음"), col("외상미수금")];
const receiptColumn = () => col("영수(01),\n청구(02)", true, 10);

function taxableColumns(form: FormType): ColumnDef[] {
  return [
    form === "bulk"
      ? col("전자세금계산서 종류\n(01:일반, 02:영세율)", true, 18)
      : col("전자(세금)계산서 종류\n(01:일반, 02:영세율)", true, 18),
    form === "bulk" ? col("작성일자\n(8자리,\nYYYYMMDD 형식)", true, 12) : col("작성일자", true, 12),
    ...(form === "general" ? supplierColumns() : []),
    ...buyerColumns(),
    col("공급가액\n합계", true, 14),
    col("세액\n합계", true, 12),
    col("비고", false, 20),
    ...[1, 2, 3, 4].flatMap((n) => itemColumns(n, true)),
    ...paymentColumns(),
    receiptColumn(),
  ];
}

function exemptColumns(form: FormType): ColumnDef[] {
  return [
    form === "bulk"
      ? col("전자(세금)계산서 종류\n(05::일반)", true, 18)
      : col("전자(세금)계산서 종류\n(05:일반)", true, 18),
    form === "bulk" ? col("작성일자\n(8자리,\n(YYYYMMDD 형식)", true, 12) : col("작성일자", true, 12),
    ...(form === "general" ? supplierColumns() : []),
    ...buyerColumns(),
    col("공급가액\n합계", true, 14),
    col("비고", false, 20),
    ...[1, 2, 3, 4].flatMap((n) => itemColumns(n, false)),
    ...paymentColumns(),
    receiptColumn(),
  ];
}

export const COLUMNS: Record<FormType, Record<TaxKind, ColumnDef[]>> = {
  general: { taxable: taxableColumns("general"), exempt: exemptColumns("general") },
  bulk: { taxable: taxableColumns("bulk"), exempt: exemptColumns("bulk") },
};

/** 열 개수: 일반 59/54, 대량 51/46 */
export const COLUMN_COUNT: Record<FormType, Record<TaxKind, number>> = {
  general: { taxable: 59, exempt: 54 },
  bulk: { taxable: 51, exempt: 46 },
};

// 하위 호환 (일반 양식)
export const TAXABLE_COLUMNS = COLUMNS.general.taxable;
export const EXEMPT_COLUMNS = COLUMNS.general.exempt;

/** 1~5행 제목·안내문 */
const BULK_NOTES = [
  "○ 필수항목(주황색)은 반드시 입력하셔야 합니다.\n     > 아래 '항목설명' 및 '올바른 예시' 시트를 참고하여 작성하시기 바랍니다.",
  "○ 임의로 양식을 변경[행 또는 열 추가 삭제 등]하는 경우 발급시 오류가 발생할 수 있으므로, 정해진 양식으로 작성하시기 바랍니다\n     > 실제 업로드할 DATA는 7행부터 입력하여야 하며, 최대 1000건까지 입력이 가능합니다.(1000건 초과 자료는 다른 파일에 작성 필요)",
  "     > 거래한 재화 또는 용역에 맞는 전자세금계산서 종류코드(세율종류)를 정확히 입력하셔야 합니다.(영세율에 관한 문의는 관할세무서 부가가치세 담당자에게 문의)\n     > 품목은 1건 이상 입력해야 합니다.\n     > 공급받는자 등록번호는 사업자등록번호, 주민등록번호를 입력할 수 있습니다. \n        외국인의 경우 공급받는자 등록번호(C열)에 '9999999999999'를 입력하시고, 비고란(N열)에  외국인등록번호 또는 여권번호를 입력하시기 바랍니다.\n     > 마지막 열(오른쪽 끝)의 '영수(01), 청구(02)'는 필수 항목이니 누락하지 마시기 바랍니다.(영수 : 대가를 받은 경우, 청구 : 대가를 아직 못 받은 경우)",
  "○ 처음 사용자께서는 '올바른 예시' 시트에 있는 내용을 복사ᆞ붙여넣기 하신 후 내용을 수정하시면 오류 없이 쉽게 발급하실 수 있습니다.\n     > 오류발생시 '잘못된 예시' 시트에 있는 내용들을 참고하시면 대표적인 오류 원인을 확인할 수 있습니다. \n○ 발급가능한 파일 확장자는 XLS, XLSX 입니다.\n○ 일괄발급에 도움을 받고자 하시면 국세상담센터(국번없이 126번→ 1번 → 2번)로 문의주시기 바랍니다.",
];

const GENERAL_NOTES = [
  "※ 6행은 머리글이며, 7행부터 한 행에 계산서 1건씩 입력되어 있습니다. 행·열을 추가하거나 삭제하지 마세요.",
  "※ 주황색 머리글은 필수 항목입니다. 한 건에 품목은 최대 4개, 한 파일에 최대 100건입니다.",
  '※ 모든 값은 텍스트 서식입니다. 등록번호는 "-" 없이, 작성일자는 YYYYMMDD, 일자는 일(2자리)만 입력합니다.',
  "※ 이 파일은 '홈택스 일괄발급 엑셀 변환기'에서 만들었습니다.",
];

export const TOP_ROWS: Record<FormType, Record<TaxKind, string[]>> = {
  general: {
    taxable: ["전자세금계산서 일괄발급 엑셀 업로드 양식 (일반)", ...GENERAL_NOTES],
    exempt: ["전자계산서 일괄발급 엑셀 업로드 양식 (일반)", ...GENERAL_NOTES],
  },
  bulk: {
    taxable: ["엑셀 대량 업로드 양식(전자세금계산서-일반(영세율)), 101건 ~ 1000건", ...BULK_NOTES],
    exempt: ["엑셀 대량 업로드 양식(전자계산서-일반), 101건 ~ 1000건", ...BULK_NOTES],
  },
};
