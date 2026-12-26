/**
 * 3단계 출력물 계산 (순수 함수 — 화면·엑셀·테스트가 같이 쓴다)
 * 1) 정산요약 엑셀의 정산내역 / 공급처별 소계 / 단가 확인 필요
 * 2) 누적 판매·수익 (회차별, 제품별)
 * 3) 창원시축산농협 보고서 — 판매가·매출·수익은 절대 넣지 않는다
 */
import type { SalesRecord } from '../types';
import type { SettleResult } from './settlement.ts';
import { PROJECT_LABEL } from './project.ts';
import type { Project } from './project.ts';

export const COOP_SUPPLIER = '창원시축산농협';
export const COOP_GROUPS = ['가전제품', '휴지·티슈', '라면', '세제', '햇반·쌀', '한우', '계란', '선물세트', '식품'];
export const NO_GROUP = '품목군 미지정';
const RAMEN_BOX = 40;   // 봉지라면 40봉 = 1박스
export const APPLIANCE = '가전제품';

type GroupSource = { coopGroup?: string; category?: string };
/**
 * 축협 품목군: 단가표에 지정한 값, 없으면 K2 카테고리가 '가전제품'일 때만 가전제품. 이름으로 짐작하지 않는다.
 * (K2 카테고리 '식품'은 라면·선물세트·삼계탕까지 섞여 있어 품목군 '식품'으로 쓰지 않는다)
 */
export const coopGroupOf = (p?: GroupSource) =>
  p?.coopGroup || (p?.category === APPLIANCE ? APPLIANCE : NO_GROUP);

/** 화면에서 업체를 고르고 더할 때의 이름: 축협만 가전제품과 그 외로 나눈다 */
export const supplierGroup = (supplier: string, appliance: boolean) =>
  supplier.trim() !== COOP_SUPPLIER ? supplier : appliance ? `${COOP_SUPPLIER}(1) 가전제품` : `${COOP_SUPPLIER}(2) 가전제품 외`;

/** 축협 가전제품은 발주서를 따로 낸다 */
export const isCoopAppliance = (p: GroupSource & { supplierName?: string }) =>
  String(p.supplierName || '').trim() === COOP_SUPPLIER && coopGroupOf(p) === APPLIANCE;

const projectLabel = (p?: string) => PROJECT_LABEL[(p as Project)] ?? (p || '');
const rate = (profit: number, sales: number) => (sales ? Math.round((profit / sales) * 1000) / 1000 : '');

/* ── 1. 정산요약 엑셀 ───────────────────────────────────────────── */

export interface SettleLineIn {
  project: string; roundName: string; roundSeq: string; supplier: string;
  sku: string; name: string; salesPrice: number; line: SettleResult; checks: string[];
}

export type SheetRow = Record<string, string | number>;

/** 정산내역: 회차·차수·정산공급처·SKU·판매단가가 같은 줄은 합친다. 다시 읽어 이어붙일 수 있게 소계 줄은 넣지 않는다. */
export const detailRows = (lines: SettleLineIn[]): SheetRow[] => {
  const map = new Map<string, SheetRow>();
  for (const l of lines) {
    const key = [l.roundName, l.roundSeq, l.supplier, l.sku, l.salesPrice].join('|');
    const r = map.get(key) ?? {
      '프로젝트': projectLabel(l.project), '회차': l.roundName, '차수': l.roundSeq, '정산공급처': l.supplier,
      'SKU': l.sku, '제품명': l.name, '수량': 0, '판매단가': l.salesPrice, '매출': 0, '매출중부가세': 0,
      '구매비용': 0, '택배비': 0, '수수료·기타': 0, '수익': 0, '수익률': '', '확인필요': '',
    };
    r['수량'] = Number(r['수량']) + l.line.qty;
    r['매출'] = Number(r['매출']) + l.line.sales;
    r['매출중부가세'] = Number(r['매출중부가세']) + l.line.salesVat;
    r['택배비'] = Number(r['택배비']) + l.line.shipping;
    r['수수료·기타'] = Number(r['수수료·기타']) + l.line.marketFee + l.line.other;
    // 업체공급가를 모르는 줄이 하나라도 있으면 구매비용·수익을 비운다 (0 으로 채우면 수익이 부풀려진다)
    if (l.line.purchase === null || r['구매비용'] === '') { r['구매비용'] = ''; r['수익'] = ''; }
    else { r['구매비용'] = Number(r['구매비용']) + l.line.purchase; r['수익'] = Number(r['수익']) + (l.line.profit ?? 0); }
    if (l.checks.length) r['확인필요'] = l.checks.join(', ');
    map.set(key, r);
  }
  return [...map.values()].map(r => ({ ...r, '수익률': r['수익'] === '' ? '' : rate(Number(r['수익']), Number(r['매출'])) }));
};

/** 공급처별 소계 + 전체 합계. 수익·수익률은 업체공급가를 아는 줄만으로 계산하고, 빠진 줄 수를 적는다. */
export const supplierSubtotals = (detail: SheetRow[]): SheetRow[] => {
  type Acc = { qty: number; sales: number; vat: number; purchase: number; ship: number; fee: number; profit: number; profitSales: number; missing: number };
  const blank = (): Acc => ({ qty: 0, sales: 0, vat: 0, purchase: 0, ship: 0, fee: 0, profit: 0, profitSales: 0, missing: 0 });
  const by = new Map<string, Acc>();
  const total = blank();
  const add = (a: Acc, r: SheetRow) => {
    const n = (k: string) => Number(r[k]) || 0;
    a.qty += n('수량'); a.sales += n('매출'); a.vat += n('매출중부가세'); a.ship += n('택배비'); a.fee += n('수수료·기타');
    if (r['수익'] === '' || r['수익'] === undefined) a.missing++;
    else { a.purchase += n('구매비용'); a.profit += n('수익'); a.profitSales += n('매출'); }
  };
  for (const r of detail) {
    const k = String(r['정산공급처'] ?? '');
    if (!by.has(k)) by.set(k, blank());
    add(by.get(k)!, r); add(total, r);
  }
  const row = (name: string, a: Acc): SheetRow => ({
    '정산공급처': name, '수량': a.qty, '매출': a.sales, '매출중부가세': a.vat, '구매비용': a.purchase,
    '택배비': a.ship, '수수료·기타': a.fee, '수익': a.profit, '수익률': rate(a.profit, a.profitSales),
    '수익 빠진 줄': a.missing || '',
  });
  return [...[...by.entries()].sort((a, b) => b[1].sales - a[1].sales).map(([k, a]) => row(k || '(공급처 없음)', a)), row('합계', total)];
};

/** 단가 확인 필요 목록 (SKU 별) */
export const checkRows = (lines: SettleLineIn[]): SheetRow[] => {
  const map = new Map<string, SheetRow>();
  for (const l of lines) {
    if (!l.checks.length) continue;
    const r = map.get(l.sku) ?? { '프로젝트': projectLabel(l.project), '회차': l.roundName, '차수': l.roundSeq, 'SKU': l.sku, '제품명': l.name, '정산공급처': l.supplier, '수량': 0, '이유': l.checks.join(', ') };
    r['수량'] = Number(r['수량']) + l.line.qty;
    map.set(l.sku, r);
  }
  return [...map.values()];
};

/* ── 2. 누적 판매·수익 ─────────────────────────────────────────── */

export const roundLabel = (r: Pick<SalesRecord, 'round_name' | 'round_seq'>) =>
  [r.round_name, r.round_seq].filter(Boolean).join(' ');

export interface RoundTotal {
  project: string; round: string; firstDate: string;
  qty: number; sales: number; purchase: number; shipping: number; other: number; profit: number; missing: number;
}

/** 회차가 있는 기록만 센다. 수익을 모르는 줄은 구매비용·수익에서 빼고 missing 으로 센다. */
export const byRound = (records: SalesRecord[]): RoundTotal[] => {
  const map = new Map<string, RoundTotal>();
  for (const r of records) {
    if (!r.round_name) continue;
    const round = roundLabel(r), project = r.project || 'UNKNOWN';
    const key = `${project}|${round}`;
    const date = String(r.order_date || '').slice(0, 10);
    const t = map.get(key) ?? { project, round, firstDate: date, qty: 0, sales: 0, purchase: 0, shipping: 0, other: 0, profit: 0, missing: 0 };
    if (date && (!t.firstDate || date < t.firstDate)) t.firstDate = date;
    t.qty += r.quantity; t.sales += r.total_sales_amount; t.shipping += r.total_shipping_cost;
    t.other += (r.total_market_fee || 0) + (r.total_other_cost || 0);
    if (r.net_profit === null || r.net_profit === undefined) t.missing++;
    else { t.purchase += r.total_purchase_amount; t.profit += r.net_profit; }
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => a.project.localeCompare(b.project) || a.firstDate.localeCompare(b.firstDate) || a.round.localeCompare(b.round, undefined, { numeric: true }));
};

/** 회차별 백마진 합계 (갯수 × 입력 때의 1개당 금액). 키는 byRound 와 같은 `프로젝트|회차` */
export const backMarginByRound = (rows: { project: string; round_label: string; qty: number; unit_amount: number }[]) => {
  const map = new Map<string, number>();
  for (const r of rows) map.set(`${r.project}|${r.round_label}`, (map.get(`${r.project}|${r.round_label}`) ?? 0) + r.qty * r.unit_amount);
  return map;
};

export interface ProductTotal { project: string; sku: string; name: string; supplier: string; qty: number; sales: number; profit: number; missing: number }

/** 정산 공급처 (공급처 이력 기준), 없으면 발주처 */
export const supplierOf = (r: Pick<SalesRecord, 'settle_supplier' | 'supplier_name'>) => r.settle_supplier || r.supplier_name || '(공급처 없음)';

export const byProduct = (records: SalesRecord[]): ProductTotal[] => {
  const map = new Map<string, ProductTotal>();
  for (const r of records) {
    if (!r.round_name) continue;
    const t = map.get(r.product_sku) ?? { project: r.project || 'UNKNOWN', sku: r.product_sku, name: r.product_name, supplier: supplierOf(r), qty: 0, sales: 0, profit: 0, missing: 0 };
    t.qty += r.quantity; t.sales += r.total_sales_amount;
    if (r.net_profit === null || r.net_profit === undefined) t.missing++; else t.profit += r.net_profit;
    map.set(r.product_sku, t);
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty);
};

/** 공급처별 판매 수량·매출 (매출 큰 순). isAppliance 를 주면 그중 전자제품 매출도 센다 */
export const bySupplier = (records: SalesRecord[], isAppliance: (r: SalesRecord) => boolean = () => false) => {
  const map = new Map<string, { name: string; qty: number; sales: number; appliance: number }>();
  for (const r of records) {
    if (!r.round_name) continue;
    const name = supplierOf(r);
    const t = map.get(name) ?? { name, qty: 0, sales: 0, appliance: 0 };
    t.qty += r.quantity; t.sales += r.total_sales_amount;
    if (isAppliance(r)) t.appliance += r.total_sales_amount;
    map.set(name, t);
  }
  return [...map.values()].sort((a, b) => b.sales - a.sales);
};

/* ── 3. 창원시축산농협 보고서 ───────────────────────────────────── */

export interface CoopRow {
  date: string; project: string; round: string; sku: string; name: string;
  qty: number; unitCost: number; amount: number; group: string; ramenBoxes?: number;
}

/** 정산 공급처가 축협인 줄만. 금액 = 수량 × 업체공급가 (택배비 제외). 판매가·매출·수익은 담지 않는다. */
export const coopRows = (
  records: SalesRecord[],
  productInfo: Map<string, GroupSource & { ramenPacks?: number }>,
): CoopRow[] => records
  .filter(r => r.round_name && (r.settle_supplier || '').trim() === COOP_SUPPLIER)
  .map(r => {
    const info = productInfo.get(r.product_sku.trim().toUpperCase());
    const packs = info?.ramenPacks;
    return {
      date: String(r.order_date || '').slice(0, 10), project: projectLabel(r.project), round: roundLabel(r),
      sku: r.product_sku, name: r.product_name, qty: r.quantity, unitCost: r.unit_purchase_cost,
      amount: r.quantity * r.unit_purchase_cost, group: coopGroupOf(info),
      ramenBoxes: packs ? Math.round((r.quantity * packs / RAMEN_BOX) * 100) / 100 : undefined,
    };
  })
  .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

export const coopGroupTotals = (rows: CoopRow[]) => {
  const order = [...COOP_GROUPS, NO_GROUP];
  const map = new Map<string, { group: string; qty: number; amount: number; ramenBoxes: number }>();
  for (const r of rows) {
    const t = map.get(r.group) ?? { group: r.group, qty: 0, amount: 0, ramenBoxes: 0 };
    t.qty += r.qty; t.amount += r.amount; t.ramenBoxes += r.ramenBoxes ?? 0;
    map.set(r.group, t);
  }
  const idx = (g: string) => (order.indexOf(g) < 0 ? order.length : order.indexOf(g));
  return [...map.values()].sort((a, b) => idx(a.group) - idx(b.group));
};

export const coopMonthly = (rows: CoopRow[]) => {
  const map = new Map<string, { month: string; qty: number; amount: number }>();
  for (const r of rows) {
    const month = r.date.slice(0, 7) || '(날짜 없음)';
    const t = map.get(month) ?? { month, qty: 0, amount: 0 };
    t.qty += r.qty; t.amount += r.amount;
    map.set(month, t);
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
};

export interface CoopItem {
  no: number; group: string; sku: string; name: string; qty: number; unitCost: number; amount: number; ramenBoxes?: number;
}

/** 발주 보고서 품목: 같은 SKU·같은 단가는 한 줄로 합치고 품목군 순서 → 제품명 순으로 순번을 매긴다 */
export const coopItems = (rows: CoopRow[]): CoopItem[] => {
  const order = [...COOP_GROUPS, NO_GROUP];
  const idx = (g: string) => (order.indexOf(g) < 0 ? order.length : order.indexOf(g));
  const map = new Map<string, CoopItem>();
  for (const r of rows) {
    const k = `${r.sku.trim().toUpperCase()}|${r.unitCost}`;
    const t = map.get(k) ?? { no: 0, group: r.group, sku: r.sku, name: r.name, qty: 0, unitCost: r.unitCost, amount: 0 };
    t.qty += r.qty; t.amount += r.amount;
    if (r.ramenBoxes !== undefined) t.ramenBoxes = Math.round(((t.ramenBoxes ?? 0) + r.ramenBoxes) * 100) / 100;
    map.set(k, t);
  }
  return [...map.values()]
    .sort((a, b) => idx(a.group) - idx(b.group) || a.name.localeCompare(b.name) || a.unitCost - b.unitCost)
    .map((t, i) => ({ ...t, no: i + 1 }));
};

/** 축협 엑셀 시트용 행. 판매가·매출·수익 열은 만들지 않는다 (테스트로 확인) */
export const coopSheetRows = (rows: CoopRow[]): SheetRow[] => rows.map(r => ({
  '날짜': r.date, '프로젝트': r.project, '회차': r.round, '품목군': r.group, '제품명': r.name,
  '수량': r.qty, '라면 박스(40봉)': r.ramenBoxes ?? '', '업체공급가': r.unitCost, '축협 금액': r.amount,
}));
