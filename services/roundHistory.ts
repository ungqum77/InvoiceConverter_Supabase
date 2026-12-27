/** 회차 기록: 날마다 저장한 줄(18회차부터)이나 지난 정산 기록을 매출·마진 엑셀과 같은 줄(MarginLine)로 바꾼다. 저장된 단가를 그대로 쓴다. */
import type { SalesRecord } from '../types';
import type { MarginLine } from './marginSplitXlsx.ts';
import { APPLIANCE, coopGroupOf, roundLabel, supplierGroup, supplierOf } from './report.ts';

export interface RoundDailyTotal { round_no: number; snap_date: string; round_status: 'open' | 'closed'; items: number; qty: number; sales: number; margin: number; missing: number; saved_at: string }
export interface RoundDailyRow { sku: string; name: string; qty: number; unit_price: number; supplier: string | null; appliance: boolean; purchase_cost: number | null; shipping_cost: number; other_cost: number }

const withMargin = (l: Omit<MarginLine, 'sales' | 'margin'>): MarginLine => ({
  ...l, sales: l.qty * l.unit, margin: l.cost === undefined ? undefined : l.qty * (l.unit - l.cost - l.ship - l.other),
});

export interface BackMargin { project: string; round_label: string; sku: string; qty: number; unit_amount: number }
export const roundNoIn = (s?: string) => Number(s?.match(/\d+/)?.[0]) || 0;
const marginSum = (ls: MarginLine[]) => ls.reduce((s, l) => s + (l.margin ?? 0), 0);

/**
 * 백마진 빼기. 매출은 계산서 금액 그대로 두고 마진만 줄인다.
 * 돌려준 금액이 판매 단가 전액이면 물건을 안 보낸 것: 그 갯수를 '(백마진)' 줄로 나눠 매입 0, 돌려준 돈은 기타비용 → 마진 0.
 * 일부 금액이면 물건은 보낸 것이므로 그 금액만 1개당 기타비용에 나눠 넣는다.
 */
export const applyBackMargins = (lines: MarginLine[], back: Pick<BackMargin, 'sku' | 'qty' | 'unit_amount'>[]): MarginLine[] => {
  let out = lines;
  for (const b of back) {
    let rest = b.qty;
    out = out.flatMap(l => {
      const n = l.sku === b.sku && !l.back && b.unit_amount >= l.unit ? Math.min(rest, l.qty) : 0;
      if (!n) return [l];
      rest -= n;
      const returned = withMargin({ ...l, name: `${l.name} (백마진)`, qty: n, cost: 0, ship: 0, other: l.unit, refund: n * l.unit, back: n < l.qty ? 'part' : 'all' });
      return n < l.qty ? [withMargin({ ...l, qty: l.qty - n }), returned] : [returned];
    });
    const part = (l: MarginLine) => l.sku === b.sku && !l.back && b.unit_amount < l.unit && l.cost !== undefined;
    const sold = out.reduce((s, l) => s + (part(l) ? l.qty : 0), 0);
    if (rest && sold) {
      const each = (rest * b.unit_amount) / sold;
      out = out.map(l => (part(l) ? withMargin({ ...l, other: l.other + each, refund: (l.refund ?? 0) + each * l.qty }) : l));
    }
  }
  return out;
};

/**
 * 누적 판매·수익 탭: 백마진을 실제로 판 차수에 나눈다 (적은 차수부터, 모자라면 같은 회차의 다른 차수).
 * unit_amount = 1개당 수익에서 줄어드는 금액 (전액이면 그 회차의 평균 마진), refund = 돌려준 돈.
 */
export const backMarginLosses = (records: SalesRecord[], back: BackMargin[]): (BackMargin & { refund: number; supplier: string })[] => {
  const state = new Map<string, { lines: MarginLine[]; sold: Map<string, number>; supplier: string }>();
  return back.flatMap(b => {
    const round = roundNoIn(b.round_label), key = `${b.project}|${round}|${b.sku}`;
    let st = state.get(key);
    if (!st) {
      const recs = records.filter(r => r.product_sku === b.sku && r.project === b.project && roundNoIn(r.round_name) === round);
      const sold = new Map<string, number>();
      for (const r of recs) sold.set(roundLabel(r), (sold.get(roundLabel(r)) ?? 0) + r.quantity);
      state.set(key, st = { lines: recordLines(recs, new Map()), sold, supplier: recs.length ? supplierOf(recs[0]) : '' });
    }
    const full = st.lines.some(l => b.unit_amount >= l.unit);
    const next = full ? applyBackMargins(st.lines, [b]) : st.lines;
    const loss = marginSum(st.lines) - marginSum(next);
    st.lines = next;
    let rest = b.qty;
    const parts: [string, number][] = [];
    for (const label of [b.round_label, ...[...st.sold.keys()].filter(l => l !== b.round_label).reverse()]) {
      const n = Math.min(rest, st.sold.get(label) ?? 0);
      if (n) { parts.push([label, n]); st.sold.set(label, st.sold.get(label)! - n); rest -= n; }
    }
    const used = b.qty - rest;
    if (rest && !full) parts.push([b.round_label, rest]);   // 판 기록보다 많이 적은 '일부 금액'은 적은 대로 뺀다
    return parts.map(([round_label, n]) => ({ ...b, round_label, qty: n, unit_amount: full ? loss / used : b.unit_amount, refund: n * b.unit_amount, supplier: st!.supplier }));
  });
};

/** 공급처별(key = supplier) 또는 제품별(key = sku) 합계 */
export const totalsBy = (lines: MarginLine[], key: 'supplier' | 'sku') => {
  const map = new Map<string, { key: string; name: string; items: number; qty: number; sales: number; refund: number; margin: number; lines: MarginLine[] }>();
  for (const l of lines) {
    const k = key === 'sku' ? l.sku : supplierGroup(l.supplier, l.appliance);
    const t = map.get(k) ?? { key: k, name: key === 'sku' ? l.name : k, items: 0, qty: 0, sales: 0, refund: 0, margin: 0, lines: [] };
    if (l.back !== 'part') t.items++;
    t.qty += l.qty; t.sales += l.sales; t.refund += l.refund ?? 0; t.margin += l.margin ?? 0; t.lines.push(l);
    map.set(k, t);
  }
  return [...map.values()];
};

export const dailyLines = (rows: RoundDailyRow[]): MarginLine[] => rows.map(r => withMargin({
  supplier: r.supplier || '발주처 없음', appliance: r.appliance, sku: r.sku, name: r.name, qty: r.qty,
  unit: r.unit_price, cost: r.purchase_cost ?? undefined, ship: r.shipping_cost, other: r.other_cost,
}));

export interface DayDelta { date: string; days: number; lines: MarginLine[] }
/**
 * 누적 기록에서 하루 판매량을 낸다: 앞 기록보다 늘어난 수량 × 그날 단가 (매입가를 고쳐도 지난 판매량이 그날 마진에 섞이지 않는다).
 * days 는 앞 기록과의 날짜 차이 (2 이상이면 여러 날 치). 첫 기록은 앞 기록이 없어 빼고, fromStart(회차 시작부터 저장)면 0개에서 늘어난 것으로 본다.
 */
export const dayDeltas = (rows: (RoundDailyRow & { snap_date: string })[], fromStart: boolean): DayDelta[] => {
  const byDate = new Map<string, Map<string, RoundDailyRow>>();
  for (const r of rows) byDate.set(r.snap_date, (byDate.get(r.snap_date) ?? new Map()).set(r.sku, r));
  const dates = [...byDate.keys()].sort();
  return dates.flatMap((date, i) => {
    if (!i && !fromStart) return [];
    const now = byDate.get(date)!, prev = i ? byDate.get(dates[i - 1])! : new Map<string, RoundDailyRow>();
    const changed = [...new Set([...now.keys(), ...prev.keys()])].map(sku => ({ ...(now.get(sku) ?? prev.get(sku)!), qty: (now.get(sku)?.qty ?? 0) - (prev.get(sku)?.qty ?? 0) }));
    return [{ date, days: i ? Math.round((Date.parse(date) - Date.parse(dates[i - 1])) / 86_400_000) : 1, lines: dailyLines(changed.filter(r => r.qty)) }];
  });
};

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
