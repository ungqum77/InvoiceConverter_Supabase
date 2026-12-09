/**
 * 회차 정산 기록 → 홈택스 일괄발급 품목.
 * 금액은 저장된 정산 기록 그대로 쓴다 (다시 계산하지 않는다): 합계 = 매출, 세액 = 매출 중 부가세, 공급가액 = 합계 − 세액.
 * 매출 중 부가세는 주문 줄마다 반올림해 더한 값이라 다온 "품목 합계"의 공급가액·세액과 같다.
 * 과세/면세는 제품 DB 값 (제품명으로 짐작하지 않는다). 한 건 = 같은 과세 구분 품목 4개.
 */
import type { SalesRecord } from '../../types';
import type { Item, TaxKind } from './types.ts';

export interface RoundLine { sku: string; name: string; kind: TaxKind | null; qty: number; total: number; supply: number; tax: number }

const vatOfTotal = (total: number) => total - Math.round(total / 1.1);

export const roundLines = (
  records: SalesRecord[],
  product: Map<string, { name?: string; vatType?: string }>,
): RoundLine[] => {
  const map = new Map<string, RoundLine>();
  for (const r of records) {
    const sku = r.product_sku.trim().toUpperCase();
    const p = product.get(sku);
    const kind: TaxKind | null = p?.vatType === 'exempt' ? 'exempt' : p?.vatType === 'taxable' ? 'taxable' : null;
    const line = map.get(sku) ?? { sku: r.product_sku, name: p?.name || r.product_name, kind, qty: 0, total: 0, supply: 0, tax: 0 };
    const total = r.total_sales_amount;
    const tax = kind === 'exempt' ? 0 : (r.sales_vat ?? vatOfTotal(total));
    line.qty += r.quantity; line.total += total; line.tax += tax; line.supply += total - tax;
    map.set(sku, line);
  }
  return [...map.values()].filter(l => l.total !== 0).sort((a, b) => a.sku.localeCompare(b.sku, undefined, { numeric: true }));
};

/** 홈택스 buildRows 에 넣을 품목. 품목비고에 SKU 를 적어 나중에 대조할 수 있게 한다 */
export const toItems = (lines: RoundLine[]): Item[] => lines
  .filter(l => l.kind)
  .map((l, i) => ({
    kind: l.kind!, name: l.name, spec: '', qty: l.qty, unitPrice: l.qty ? l.total / l.qty : null,
    supply: l.supply, tax: l.tax, note: l.sku, index: i + 1,
  }));
