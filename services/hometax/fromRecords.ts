/**
 * 회차 정산 기록 → 홈택스 일괄발급 품목.
 * 금액은 저장된 정산 기록 그대로 쓴다 (다시 계산하지 않는다): 합계 = 매출, 세액 = 매출 중 부가세, 공급가액 = 합계 − 세액.
 * 매출 중 부가세는 주문 줄마다 반올림해 더한 값이라 다온 "품목 합계"의 공급가액·세액과 같다.
 * 과세/면세는 제품 DB 값 (제품명으로 짐작하지 않는다). 한 건 = 같은 과세 구분 품목 4개.
 */
import type { SalesRecord } from '../../types';
import type { Item, TaxKind } from './types.ts';

/** unit = 세금집계 파일의 '단가' 칸 값 그대로 (있을 때만, 발주처별 나누기에서 씀) */
export interface RoundLine { sku: string; name: string; kind: TaxKind | null; qty: number; total: number; supply: number; tax: number; unit?: number }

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

/**
 * 플랫폼에서 받은 "세금집계" 엑셀(시트 과세·면세, 2행 머리글: 카테고리·제품코드·제품명·세금·수량·단가·판매금액·공급가액·세액·세금계산서 금액).
 * 여러 파일(차수)을 SKU 별로 더한다. 금액은 파일 값 그대로.
 */
export const taxSummaryLines = (sheets: unknown[][][]): RoundLine[] => {
  const map = new Map<string, RoundLine>();
  for (const rows of sheets) {
    const head = (rows[1] ?? []).map(v => String(v ?? '').trim());
    const col = (h: string) => head.indexOf(h);
    const c = { sku: col('제품코드'), name: col('제품명'), tax: col('세금'), qty: col('수량'), supply: col('공급가액'), vat: col('세액'), total: col('세금계산서 금액') };
    if (Object.values(c).some(i => i < 0)) continue; // 카테고리별 시트 등은 건너뜀
    for (const r of rows.slice(2)) {
      const sku = String(r[c.sku] ?? '').trim();
      if (!sku) continue; // 합계 줄
      const kind: TaxKind | null = r[c.tax] === '면세' ? 'exempt' : r[c.tax] === '과세' ? 'taxable' : null;
      const key = sku.toUpperCase();
      const line = map.get(key) ?? { sku, name: String(r[c.name] ?? ''), kind, qty: 0, total: 0, supply: 0, tax: 0 };
      line.qty += Number(r[c.qty]) || 0; line.supply += Number(r[c.supply]) || 0;
      line.tax += Number(r[c.vat]) || 0; line.total += Number(r[c.total]) || 0;
      if (!line.unit && head.includes('단가')) line.unit = Number(r[col('단가')]) || undefined;
      map.set(key, line);
    }
  }
  return [...map.values()].filter(l => l.total !== 0).sort((a, b) => a.sku.localeCompare(b.sku, undefined, { numeric: true }));
};
