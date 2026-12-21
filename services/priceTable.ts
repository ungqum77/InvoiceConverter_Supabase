/**
 * 단가표 엑셀 읽기 / 비교 / 내보내기 (순수 함수 — 화면과 테스트가 같이 쓴다)
 * 양식: 시트 "단가표", 1~3행 제목·안내, 4행 머리글. 참고자료/단가표_키토.xlsx 와 같은 모양.
 */
import type { Product, VatType } from '../types';
import { classifyProject, PROJECT_LABEL } from './project.ts';

export type PriceField =
  | 'name' | 'spec' | 'category' | 'vatType' | 'supplierName'
  | 'salesPrice' | 'purchaseCost' | 'shippingCost' | 'counterpartSku' | 'note' | 'coopGroup' | 'ramenPacks' | 'backMargin';

export const FIELD_LABEL: Record<PriceField, string> = {
  name: '제품명', spec: '규격·옵션', category: '카테고리', vatType: '과세', supplierName: '공급처',
  salesPrice: '판매가', purchaseCost: '업체공급가', shippingCost: '택배비', counterpartSku: '상대 SKU', note: '비고',
  coopGroup: '축협 품목군', ramenPacks: '라면 봉수', backMargin: '백마진(1개당)',
};

/** 표시용 항목은 기본으로 반영, 금액·공급처·과세·제품명은 사용자가 골라야 반영 */
export const DEFAULT_APPLY: Record<PriceField, boolean> = {
  name: false, spec: true, category: true, vatType: false, supplierName: false,
  salesPrice: false, purchaseCost: false, shippingCost: false, counterpartSku: true, note: true,
  coopGroup: true, ramenPacks: true, backMargin: false,
};

const MONEY: PriceField[] = ['salesPrice', 'purchaseCost', 'shippingCost', 'ramenPacks', 'backMargin'];
/** DB 단가표 항목(migration-stage1) — 마이그레이션 전에는 반영하지 않는다 */
export const META_FIELDS: PriceField[] = ['spec', 'category', 'counterpartSku', 'note', 'coopGroup', 'ramenPacks', 'backMargin'];

/** 머리글 이름 → 항목. 앞부분 일치로 찾는다 ('판매가(원)', '다온 SKU' 등) */
const HEADER_MATCH: [string, PriceField | 'sku'][] = [
  ['sku', 'sku'], ['제품명', 'name'], ['규격', 'spec'], ['카테고리', 'category'], ['과세', 'vatType'],
  ['공급처', 'supplierName'], ['판매가중', '' as any], ['판매가', 'salesPrice'], ['업체공급가', 'purchaseCost'],
  ['택배비', 'shippingCost'], ['다온sku', 'counterpartSku'], ['키토sku', 'counterpartSku'], ['상대sku', 'counterpartSku'],
  ['확인필요', 'note'], ['비고', 'note'], ['축협품목군', 'coopGroup'], ['품목군', 'coopGroup'], ['라면봉수', 'ramenPacks'], ['백마진', 'backMargin'],
];
const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, '').toLowerCase();

export type PriceRow = { sku: string } & Partial<Record<PriceField, string | number>>;

export const parsePriceTable = (aoa: unknown[][]): { rows: PriceRow[]; error?: string } => {
  const headerIdx = aoa.slice(0, 15).findIndex(r => norm(r?.[0]) === 'sku');
  if (headerIdx < 0) return { rows: [], error: '첫 열이 "SKU" 인 머리글 줄을 찾지 못했습니다 (위에서 15줄 안).' };
  const cols: (PriceField | 'sku' | undefined)[] = (aoa[headerIdx] || []).map(h => {
    const n = norm(h);
    const hit = HEADER_MATCH.find(([k]) => n.startsWith(k));
    return hit && hit[1] ? hit[1] : undefined;
  });
  const rows: PriceRow[] = [];
  for (const r of aoa.slice(headerIdx + 1)) {
    const row: any = {};
    cols.forEach((f, i) => {
      if (!f) return;
      const v = r?.[i];
      if (v === null || v === undefined || String(v).trim() === '') return;
      if (f !== 'sku' && MONEY.includes(f)) {
        const n = Number(String(v).replace(/[,\s원]/g, ''));
        if (Number.isFinite(n)) row[f] = Math.round(n);
      } else if (f === 'vatType') {
        const t = String(v).trim();
        if (t === '면세' || t === '비과세') row.vatType = 'exempt';
        else if (t === '과세') row.vatType = 'taxable';
      } else row[f] = String(v).trim();
    });
    if (row.sku) { row.sku = String(row.sku).trim().toUpperCase(); rows.push(row); }
  }
  return { rows };
};

export interface PriceChange {
  product: Product;
  field: PriceField;
  from: string | number | undefined;
  to: string | number;
}

/** 엑셀과 DB 가 다른 칸만 뽑는다. 엑셀 칸이 비어 있으면 DB 값을 그대로 둔다. */
export const diffPriceTable = (rows: PriceRow[], products: Product[]) => {
  const bySku = new Map(products.map(p => [p.sku.trim().toUpperCase(), p]));
  const changes: PriceChange[] = [];
  const missing: PriceRow[] = [];
  for (const row of rows) {
    const p = bySku.get(row.sku);
    if (!p) { missing.push(row); continue; }
    (Object.keys(FIELD_LABEL) as PriceField[]).forEach(f => {
      const to = row[f];
      if (to === undefined) return;
      const from = (p as any)[f];
      const same = MONEY.includes(f) ? Number(from || 0) === Number(to) : String(from ?? '').trim() === String(to);
      if (!same) changes.push({ product: p, field: f, from, to });
    });
  }
  return { changes, missing };
};

export const PRICE_HEADERS = [
  'SKU', '프로젝트', '제품명', '규격·옵션', '카테고리', '과세', '공급처', '판매가(원)', '업체공급가(원)', '택배비(원)',
  '개당 수익(원)', '수익률', '판매가 중 부가세(원)', '상대 SKU', '비고', '축협 품목군', '라면 봉수', '백마진(1개당)', '점검(읽지 않음)',
];

/** 개당 수익 = 판매가 − 업체공급가 − 택배비. 업체공급가가 없으면 비운다. */
export const unitProfit = (p: Pick<Product, 'salesPrice' | 'purchaseCost' | 'shippingCost'>) =>
  p.purchaseCost ? (p.salesPrice || 0) - p.purchaseCost - (p.shippingCost || 0) : undefined;

export type SortValue = string | number | undefined | null;
/** 표 열 정렬: 숫자는 크기순, 글자는 가나다순(숫자 섞인 SKU 도 자연스럽게). 빈 값은 방향과 상관없이 맨 뒤 */
export const compareSortValues = (a: SortValue, b: SortValue, desc = false): number => {
  const blankA = a === undefined || a === null || a === '', blankB = b === undefined || b === null || b === '';
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  const r = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ko', { numeric: true });
  return desc ? -r : r;
};

export const salesVatOf =(price: number, vat: VatType | undefined) =>
  vat === 'exempt' ? 0 : Math.round(price / 11);

/** 확인이 필요한 이유. 없으면 빈 배열 */
export const priceIssues = (p: Product): string[] => {
  const out: string[] = [];
  if (!p.purchaseCost) out.push('업체공급가 없음');
  if (!String(p.supplierName || '').trim()) out.push('공급처 없음');
  if (!p.salesPrice) out.push('판매가 없음');
  if (classifyProject(p.sku) === 'UNKNOWN') out.push('미분류 SKU');
  return out;
};

export const buildPriceTableAoa = (products: Product[], title: string): unknown[][] => [
  [title],
  ['다시 올릴 때 4행 머리글과 SKU 는 그대로 두세요. 빈 칸은 바꾸지 않습니다. 개당 수익·수익률·부가세 열은 읽지 않습니다.'],
  [],
  PRICE_HEADERS,
  ...products.map(p => {
    const profit = unitProfit(p);
    return [
      p.sku, PROJECT_LABEL[classifyProject(p.sku)], p.name, p.spec ?? '', p.category ?? '',
      p.vatType === 'exempt' ? '면세' : '과세', p.supplierName ?? '',
      p.salesPrice || 0, p.purchaseCost || '', p.shippingCost || 0,
      profit ?? '', profit !== undefined && p.salesPrice ? Math.round((profit / p.salesPrice) * 1000) / 1000 : '',
      salesVatOf(p.salesPrice || 0, p.vatType), p.counterpartSku ?? '', p.note ?? '',
      p.coopGroup ?? '', p.ramenPacks ?? '', p.backMargin ?? '', priceIssues(p).join(' / '),
    ];
  }),
];
