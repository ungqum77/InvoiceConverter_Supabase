/** 회차 기록: 날마다 저장한 줄(18회차부터)이나 지난 정산 기록을 매출·마진 엑셀과 같은 줄(MarginLine)로 바꾼다. 저장된 단가를 그대로 쓴다. */
import type { SalesRecord } from '../types';
import type { MarginLine } from './marginSplitXlsx.ts';
import { APPLIANCE, coopGroupOf } from './report.ts';

export interface RoundDailyTotal { round_no: number; snap_date: string; round_status: 'open' | 'closed'; items: number; qty: number; sales: number; margin: number; missing: number; saved_at: string }
export interface RoundDailyRow { sku: string; name: string; qty: number; unit_price: number; supplier: string | null; appliance: boolean; purchase_cost: number | null; shipping_cost: number; other_cost: number }

const withMargin = (l: Omit<MarginLine, 'sales' | 'margin'>): MarginLine => ({
  ...l, sales: l.qty * l.unit, margin: l.cost === undefined ? undefined : l.qty * (l.unit - l.cost - l.ship - l.other),
});

export const dailyLines = (rows: RoundDailyRow[]): MarginLine[] => rows.map(r => withMargin({
  supplier: r.supplier || '발주처 없음', appliance: r.appliance, sku: r.sku, name: r.name, qty: r.qty,
  unit: r.unit_price, cost: r.purchase_cost ?? undefined, ship: r.shipping_cost, other: r.other_cost,
}));

/** 지난 회차 정산 기록: 공급처·SKU·단가·매입가가 같은 줄은 합친다. 택배비·기타비용은 실제로 저장된 합계를 수량으로 나눈 평균 */
export const recordLines = (records: SalesRecord[], product: Map<string, { coopGroup?: string; category?: string }>): MarginLine[] => {
  const map = new Map<string, Omit<MarginLine, 'sales' | 'margin'>>();   // ship·other 는 합계를 모은 뒤 나눈다
  for (const r of records) {
    const supplier = (r.settle_supplier || r.supplier_name || '').trim() || '발주처 없음';
    const cost = r.net_profit === null ? undefined : Number(r.unit_purchase_cost);
    const key = [supplier, r.product_sku, r.unit_sales_price, cost].join('|');
    const l = map.get(key) ?? { supplier, appliance: coopGroupOf(product.get(r.product_sku.trim().toUpperCase())) === APPLIANCE, sku: r.product_sku, name: r.product_name, qty: 0, unit: Number(r.unit_sales_price), cost, ship: 0, other: 0 };
    l.qty += r.quantity;
    l.ship += Number(r.total_shipping_cost) || 0;
    l.other += (Number(r.total_market_fee) || 0) + (Number(r.total_other_cost) || 0);
    map.set(key, l);
  }
  return [...map.values()].filter(l => l.qty).map(l => withMargin({ ...l, ship: l.ship / l.qty, other: l.other / l.qty }));
};
