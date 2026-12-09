/* 06_Hometax_Denglu/src/lib/hometax 에서 가져온 홈택스 일괄발급 양식 로직. 고칠 때는 원본과 같이 고친다. */
/** 홈택스 변환 로직 타입 (명세 4.1, 5장) */

export type TaxKind = "taxable" | "exempt"; // 과세 → 전자세금계산서(01) / 면세 → 전자계산서(05)
export type ReceiptType = "01" | "02"; // 01 영수, 02 청구
export type UnitPriceMode = "supply" | "input"; // 과세 단가 표기: 공급가액÷수량 / 입력한 단가 그대로

export interface Party {
  bizNo: string;
  subNo: string;
  name: string;
  ceo: string;
  address: string;
  bizType: string;
  bizItem: string;
  email1: string;
  /** 공급받는자만 사용 */
  email2: string;
}

export const emptyParty = (): Party => ({
  bizNo: "",
  subNo: "",
  name: "",
  ceo: "",
  address: "",
  bizType: "",
  bizItem: "",
  email1: "",
  email2: "",
});

/** 화면·엑셀에서 받은 품목 (입력한 문자열 그대로) */
export interface ItemDraft {
  /** null = 과세/면세 미정 (엑셀에 표시가 없을 때). 정하기 전에는 파일을 만들 수 없다 */
  kind: TaxKind | null;
  name: string;
  qty: string;
  unitPrice: string;
  /** 비우면 자동 계산 */
  supply: string;
  /** 비우면 자동 계산 */
  tax: string;
}

/** 계산이 끝난 품목 */
export interface Item {
  kind: TaxKind;
  name: string;
  spec: string;
  qty: number | null;
  unitPrice: number | null;
  supply: number;
  tax: number;
  note: string;
  /** 화면상의 순번 (1부터) — 메시지용 */
  index: number;
}

export interface ConvertOptions {
  /** YYYY-MM-DD 또는 YYYYMMDD */
  issueDate: string;
  receiptType: ReceiptType;
  note: string;
  /** 단가에 부가세 포함 (기본 true) */
  vatIncluded: boolean;
  unitPriceMode: UnitPriceMode;
}

export interface ValidationMessage {
  level: "error" | "warning";
  text: string;
}
