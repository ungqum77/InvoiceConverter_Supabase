/**
 * 거래명세서 보관함: 명세서가 어느 회차 것인지 추정하고, 회차별 실제 수익(명세서 금액 기준)을 계산한다.
 * 정산 기록(단가표 기준)은 바꾸지 않고 나란히 비교만 한다. 명세서가 없는 업체는 단가표 값으로 채운다 (사용자 결정 2026-12-15).
 */
import type { SalesRecord } from '../types';
import { checkSupplier, norm } from './statementCheck.ts';
import type { OrderedProduct, Part, Statement } from './statementCheck.ts';
import { roundLabel, supplierOf } from './report.ts';

export const roundKey = (r: Pick<SalesRecord, 'project' | 'round_name' | 'round_seq'>) => `${r.project || 'UNKNOWN'}|${roundLabel(r)}`;

/** 명세서가 청구한 합계 (부가세·택배비 포함)와 그중 택배비 */
export const statementTotals = (st: Statement) => {
  const r = checkSupplier([], () => [], [st]);
  return { total: r.printedTotal ?? r.stLinesTotal, shipping: r.shipping.stTotal };
};

/** 저장된 구성 → AI 제안 순으로 제품 구성 */
export const partsOf = (p: OrderedProduct, saved: Map<string, Part[]>, sts: Statement[]): Part[] =>
  saved.get(p.id)?.length ? saved.get(p.id)! : sts.flatMap(s => s.mapping).find(m => norm(m.product) === norm(p.name))?.parts ?? [];

export interface RoundCandidate { key: string; date: string; products: OrderedProduct[] }
export interface RoundGuess { key: string; how: string; qtyMiss: number }

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

/**
 * 그 업체가 판매된 회차 중에서 명세서와 수량이 가장 잘 맞는 회차를 고른다. 수량이 같으면 날짜가 가까운 회차.
 * qtyMiss = 명세서 품목 수량과 발주 환산 수량의 차이 합.
 */
export const inferRound = (st: Statement, cands: RoundCandidate[], parts: (p: OrderedProduct) => Part[]): RoundGuess | null => {
  const scored = cands.map(c => {
    const r = checkSupplier(c.products, parts, [st]);
    const qtyMiss = r.items.reduce((a, i) => a + Math.abs((i.stQty ?? 0) - i.orderQty), 0);
    return { key: c.key, qtyMiss, dist: st.date && c.date ? days(st.date, c.date) : 0 };
  }).sort((a, b) => a.qtyMiss - b.qtyMiss || a.dist - b.dist);
  const best = scored[0];
  if (!best) return null;
  return { key: best.key, qtyMiss: best.qtyMiss, how: best.qtyMiss === 0 ? '수량 일치' : st.date ? '날짜·수량으로 추정' : '수량으로 추정' };
};

export interface SupplierActual {
  supplier: string;
  sales: number;
  tableCost: number;      // 단가표 기준 구매비용 + 택배비 (정산 기록)
  tableProfit: number;    // 정산 기록 수익 (단가표 기준)
  statementCost: number | null; // 명세서 청구 합계 (없으면 null)
  actualProfit: number;   // 명세서가 있으면 매출 − 명세서 − 수수료·기타, 없으면 단가표 수익
  statements: number;     // 명세서 장 수
  missing: number;        // 단가표 업체공급가가 없어 수익이 빠진 줄 (명세서가 있으면 실제 수익에는 들어감)
}
export interface RoundActual {
  key: string; project: string; round: string; date: string;
  sales: number; tableCost: number; tableProfit: number; actualCost: number; actualProfit: number;
  withStatement: number; suppliers: SupplierActual[];
}

/** 회차·업체별로 단가표 기준과 명세서 기준을 나란히 */
export const actualByRound = (
  records: SalesRecord[],
  statements: { key: string; supplier: string; total: number }[],
): RoundActual[] => {
  const rounds = new Map<string, RoundActual>();
  const sup = new Map<string, SupplierActual & { feeOther: number }>();
  for (const r of records) {
    if (!r.round_name) continue;
    const key = roundKey(r);
    const date = String(r.order_date || '').slice(0, 10);
    const round = rounds.get(key) ?? { key, project: r.project || 'UNKNOWN', round: roundLabel(r), date, sales: 0, tableCost: 0, tableProfit: 0, actualCost: 0, actualProfit: 0, withStatement: 0, suppliers: [] };
    if (date && date < round.date) round.date = date;
    rounds.set(key, round);
    const name = supplierOf(r);
    const sk = `${key}|${name}`;
    const s = sup.get(sk) ?? { supplier: name, sales: 0, tableCost: 0, tableProfit: 0, statementCost: null, actualProfit: 0, statements: 0, missing: 0, feeOther: 0 };
    const known = r.net_profit !== null && r.net_profit !== undefined;
    s.sales += Number(r.total_sales_amount) || 0;
    s.tableCost += (known ? Number(r.total_purchase_amount) || 0 : 0) + (Number(r.total_shipping_cost) || 0);
    s.tableProfit += known ? Number(r.net_profit) : 0;
    s.feeOther += (Number(r.total_market_fee) || 0) + (Number(r.total_other_cost) || 0);
    if (!known) s.missing++;
    sup.set(sk, s);
  }
  for (const st of statements) {
    const s = sup.get(`${st.key}|${st.supplier}`);
    if (!s) continue;
    s.statementCost = (s.statementCost ?? 0) + st.total;
    s.statements++;
  }
  for (const [sk, s] of sup) {
    s.actualProfit = s.statementCost == null ? s.tableProfit : s.sales - s.statementCost - s.feeOther;
    const round = rounds.get(sk.slice(0, sk.lastIndexOf('|')))!;
    const { feeOther: _f, ...row } = s;
    round.suppliers.push(row);
    round.sales += s.sales; round.tableCost += s.tableCost; round.tableProfit += s.tableProfit;
    round.actualCost += s.statementCost ?? s.tableCost; round.actualProfit += s.actualProfit;
    if (s.statements) round.withStatement++;
  }
  rounds.forEach(r => r.suppliers.sort((a, b) => b.sales - a.sales));
  return [...rounds.values()].sort((a, b) => a.project.localeCompare(b.project) || a.date.localeCompare(b.date) || a.round.localeCompare(b.round, undefined, { numeric: true }));
};
