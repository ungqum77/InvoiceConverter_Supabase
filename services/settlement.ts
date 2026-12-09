/**
 * 정산 계산 (발주서 한 줄 = SKU·수량).
 * 금액은 모두 원 단위 정수. 판매가·업체공급가는 부가세 포함가(공급대가)다:
 * 과세 11,000 → 공급가액 10,000 + 세액 1,000.
 * 수익 = 매출 − 구매비용 − 택배비 − 마켓수수료 − 기타비용 (사용자 결정, 문서 공식보다 수수료·기타비용을 더 뺀다)
 */

export type VatKind = 'taxable' | 'exempt';

/** 부가세 포함 합계에서 세액만: 과세면 합계 − round(합계/1.1), 면세면 0 */
export const vatOf = (total: number, vat: VatKind) => (vat === 'exempt' ? 0 : total - Math.round(total / 1.1));

export interface SettleInput {
  qty: number;
  salesPrice: number;
  /** 업체공급가. 비었거나 0 이하면 '단가 확인 필요'로 보고 수익을 비운다 */
  cost?: number | null;
  shippingUnit?: number;
  /** 공급처가 실제로 청구한 택배 건수. 주면 수량 대신 이 건수로 택배비를 계산한다 */
  shippingCount?: number;
  /** 도서산간·제주 추가 택배비 (한 줄에 한 번) */
  shippingExtra?: number;
  vat: VatKind;
  marketFeeRate?: number; // %
  otherCost?: number;     // 개당
}

export interface SettleResult {
  qty: number;
  sales: number;
  salesVat: number;
  salesSupply: number;
  purchase: number | null;
  purchaseVat: number | null;
  shipping: number;
  marketFee: number;
  other: number;
  profit: number | null;
  /** 수익 ÷ 매출 (0~1). 수익이 없거나 매출이 0이면 null */
  margin: number | null;
}

const n = (v: unknown) => Number(v) || 0;

export const settleLine = (i: SettleInput): SettleResult => {
  const qty = Math.max(0, n(i.qty));
  const sales = Math.round(n(i.salesPrice) * qty);
  const salesVat = vatOf(sales, i.vat);
  const hasCost = n(i.cost) > 0;
  const purchase = hasCost ? Math.round(n(i.cost) * qty) : null;
  const shipping = Math.round(n(i.shippingUnit) * (i.shippingCount ?? qty)) + Math.round(n(i.shippingExtra));
  const marketFee = Math.round(sales * n(i.marketFeeRate) / 100);
  const other = Math.round(n(i.otherCost) * qty);
  const profit = purchase === null ? null : sales - purchase - shipping - marketFee - other;
  return {
    qty, sales, salesVat, salesSupply: sales - salesVat,
    purchase, purchaseVat: purchase === null ? null : vatOf(purchase, i.vat),
    shipping, marketFee, other, profit,
    margin: profit === null || sales === 0 ? null : profit / sales,
  };
};

/**
 * 파일 이름에서 회차·마감 차수. 못 찾으면 빈 문자열 (화면에서 직접 입력).
 * "K2 17회차 17회차 10차마감 (택배요청서…)" → 17회 / 10차, "다온형식_… 16회" → 16회, "D16 …" → 16회
 */
export const parseRound = (fileName: string) => {
  const s = String(fileName ?? '');
  const r = s.match(/(\d+)\s*회/) ?? s.match(/(?:^|[^A-Za-z])D\s*(\d+)(?!\d)/i);
  const q = s.match(/(\d+)\s*차(?!\s*회)/);
  return { roundName: r ? `${Number(r[1])}회` : '', roundSeq: q ? `${Number(q[1])}차` : '' };
};

export interface OrderPrice { unit: number; vatLabel?: string; sheet: string }

const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, '').toUpperCase();
const money = (v: unknown) => {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').replace(/[,\s원]/g, '');
  return t === '' || isNaN(Number(t)) ? NaN : Number(t);
};
const SKU_HEADERS = ['품목SKU', 'SKU', '제품코드', '상품번호'];
/** 앞에 있을수록 먼저 쓴다. 다온 품목합계의 '단가'·'총계'는 사용자가 적은 원가라 쓰지 않는다 */
const UNIT_HEADERS = ['매입단가(공급대가)', '판매단가'];
const AMOUNT_HEADERS = ['세금계산서금액', '공급대가'];

/**
 * 발주서·계산서 집계 엑셀의 시트들에서 SKU별 판매단가(부가세 포함)를 읽는다.
 * - 다온 "품목 합계": 품목 SKU + 매입단가(공급대가)
 * - 키토 세금계산서 집계: 제품코드 + 세금계산서 금액 ÷ 수량
 * SKU 칸이 없는 시트는 건너뛴다 (제품명으로 맞추지 않는다).
 */
export const readOrderPrices = (sheets: { name: string; rows: unknown[][] }[]) => {
  const prices = new Map<string, OrderPrice>();
  const conflicts: { sku: string; values: number[] }[] = [];
  const skipped: string[] = [];
  for (const { name, rows } of sheets) {
    const h = rows.slice(0, 10).findIndex(r => (r || []).some(c => SKU_HEADERS.includes(norm(c))));
    if (h < 0) { skipped.push(name); continue; }
    const head = (rows[h] || []).map(norm);
    const col = (list: string[]) => list.map(x => head.indexOf(norm(x))).find(i => i >= 0) ?? -1;
    const skuCol = col(SKU_HEADERS), unitCol = col(UNIT_HEADERS), amtCol = col(AMOUNT_HEADERS);
    const qtyCol = col(['수량']), vatCol = col(['과세구분', '세금', '과세']);
    if (unitCol < 0 && (amtCol < 0 || qtyCol < 0)) { skipped.push(name); continue; }
    for (const r of rows.slice(h + 1)) {
      const sku = String(r?.[skuCol] ?? '').trim().toUpperCase();
      if (!sku) continue;
      let unit = unitCol >= 0 ? money(r[unitCol]) : money(r[amtCol]) / money(r[qtyCol]);
      if (!isFinite(unit) || unit <= 0) continue;
      unit = Math.round(unit);
      const prev = prices.get(sku);
      if (prev && prev.unit !== unit) {
        const c = conflicts.find(x => x.sku === sku);
        if (c) { if (!c.values.includes(unit)) c.values.push(unit); } else conflicts.push({ sku, values: [prev.unit, unit] });
        continue;
      }
      prices.set(sku, { unit, vatLabel: vatCol >= 0 ? String(r[vatCol] ?? '').trim() || undefined : undefined, sheet: name });
    }
  }
  return { prices, conflicts, skipped };
};
