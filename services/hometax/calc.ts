/* 06_Hometax_Denglu/src/lib/hometax 에서 가져온 홈택스 일괄발급 양식 로직. 고칠 때는 원본과 같이 고친다. */
/** 금액 계산 (명세 4.1 ② 금액 계산 규칙) */
import type { TaxKind } from "./types.ts";

/** "1,500,000원" 같은 입력을 숫자로. 빈 값은 null, 숫자가 아니면 NaN */
export function parseNumber(text: string | number | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  if (typeof text === "number") return Number.isFinite(text) ? text : NaN;
  const s = text.replace(/[,\s원₩]/g, "");
  if (s === "") return null;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

/** 0.5 를 0에서 먼 쪽으로 반올림 (음수 금액도 대칭) */
export function roundHalfAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n));
}

/** 수량×단가. 부동소수 오차를 없애기 위해 소수 둘째 자리에서 한 번 정리한 뒤 원 단위로 반올림 */
export function lineTotal(qty: number, unitPrice: number): number {
  const raw = Math.round(qty * unitPrice * 100) / 100;
  return roundHalfAway(raw);
}

/**
 * 공급가액·세액 자동 계산
 * - 과세 + 부가세 포함: 합계 = 단가×수량, 공급가액 = round(합계 / 1.1), 세액 = 합계 − 공급가액
 * - 과세 + 부가세 별도: 공급가액 = 단가×수량, 세액 = round(공급가액 × 0.1)
 * - 면세: 공급가액 = 단가×수량, 세액 없음
 */
export function computeAmounts(
  kind: TaxKind,
  qty: number,
  unitPrice: number,
  vatIncluded: boolean,
): { supply: number; tax: number } {
  const total = lineTotal(qty, unitPrice);
  if (kind === "exempt") return { supply: total, tax: 0 };
  if (vatIncluded) {
    const supply = roundHalfAway((total * 10) / 11);
    return { supply, tax: total - supply };
  }
  return { supply: total, tax: roundHalfAway(total / 10) };
}

/** 수량·단가 표기: 정수면 정수로, 아니면 소수 둘째 자리까지 (끝의 0 제거) */
export function formatQuantity(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "";
  const r = Math.round(n * 100) / 100;
  if (Number.isInteger(r)) return String(r);
  return r.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/** 금액 표기: 정수 문자열 */
export function formatMoney(n: number): string {
  return String(roundHalfAway(n));
}

/** 정수부 자릿수 */
export function integerDigits(n: number): number {
  return String(Math.trunc(Math.abs(n))).length;
}
