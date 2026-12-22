import * as XLSX from 'xlsx';
import type { Product, SalesRecord } from '../types';
import { classifyProject } from './project.ts';
import type { Project } from './project.ts';

/**
 * 세금계산서 입력용 엑셀(시트 과세·면세, 머리글 품목·규격·수량·단가·공급가액·세액)을
 * 발주처별 시트로 나눈다. 파일에는 SKU 가 없어서 품목 이름으로 제품을 찾는다:
 *   ① 사용자가 직접 고른 짝 ② 제품 이름 ③ 정산 기록에 남은 플랫폼 이름 → SKU
 * 키토·다온에 같은 이름(계란 등)이 있어 프로젝트를 먼저 고른다.
 */
export interface InvoiceLine { sheet: string; name: string; spec: string; qty: number; unit: number; supply: number; tax: number }

export const normName = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const num = (v: unknown) => Number(String(v ?? '').replace(/,/g, '')) || 0;

export const parseInvoiceLines = (sheets: { name: string; rows: unknown[][] }[]): InvoiceLine[] => {
  const out: InvoiceLine[] = [];
  for (const { name: sheet, rows } of sheets) {
    const h = rows.findIndex(r => r.some(c => normName(c) === '품목') && r.some(c => normName(c) === '수량'));
    if (h < 0) continue;
    const col = (t: string) => rows[h].findIndex(c => normName(c) === t);
    const [ni, si, qi, ui, pi, ti] = ['품목', '규격', '수량', '단가', '공급가액', '세액'].map(col);
    for (const r of rows.slice(h + 1)) {
      const name = normName(r[ni]);
      if (!name || name === '합계') continue;
      out.push({ sheet, name, spec: si < 0 ? '' : normName(r[si]), qty: num(r[qi]), unit: ui < 0 ? 0 : num(r[ui]), supply: pi < 0 ? 0 : num(r[pi]), tax: ti < 0 ? 0 : num(r[ti]) });
    }
  }
  return out;
};

/** 이름 → 제품. 같은 이름인데 발주처가 다른 제품이 둘 이상이면 null (직접 고르게 함) */
export const buildNameIndex = (products: Product[], records: SalesRecord[], project: Project) => {
  const mine = products.filter(p => classifyProject(p.sku) === project);
  const bySku = new Map(mine.map(p => [p.sku.trim().toUpperCase(), p]));
  const index = new Map<string, Product | null>();
  for (const p of mine) {
    const k = normName(p.name), cur = index.get(k);
    index.set(k, cur === undefined || (cur && cur.supplierName === p.supplierName) ? (cur ?? p) : null);
  }
  // 정산 기록은 날짜순이라 뒤에 온 것(최근)이 이긴다. 제품 이름으로 찾은 것은 건드리지 않는다
  const fromRecords = new Map<string, Product>();
  for (const r of records) {
    const p = bySku.get(String(r.product_sku ?? '').trim().toUpperCase());
    if (p) fromRecords.set(normName(r.product_name), p);
  }
  fromRecords.forEach((p, k) => { if (!index.has(k)) index.set(k, p); });
  return { index, bySku, mine };
};

/** 고를 후보 정렬용: 글자 두 개씩 묶어 겹치는 정도 (0~1) */
export const similarity = (a: string, b: string) => {
  const grams = (s: string) => { const t = normName(s).replace(/\s/g, ''); const m = new Map<string, number>(); for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1); return m; };
  const A = grams(a), B = grams(b);
  let hit = 0, total = 0;
  A.forEach((n, g) => { hit += Math.min(n, B.get(g) ?? 0); total += n; });
  B.forEach(n => { total += n; });
  return total ? (2 * hit) / total : 0;
};

export const UNKNOWN_SUPPLIER = '발주처 모름';

export interface SplitGroup { supplier: string; lines: (InvoiceLine & { sku: string })[] }

export const groupBySupplier = (lines: InvoiceLine[], pick: (l: InvoiceLine) => Product | undefined): SplitGroup[] => {
  const m = new Map<string, SplitGroup>();
  for (const l of lines) {
    const p = pick(l);
    const supplier = p ? (normName(p.supplierName) || '발주처 없음') : UNKNOWN_SUPPLIER;
    if (!m.has(supplier)) m.set(supplier, { supplier, lines: [] });
    m.get(supplier)!.lines.push({ ...l, sku: p?.sku ?? '' });
  }
  return [...m.values()].sort((a, b) => (a.supplier === UNKNOWN_SUPPLIER ? 1 : b.supplier === UNKNOWN_SUPPLIER ? -1 : a.supplier.localeCompare(b.supplier, 'ko')));
};

const sheetName = (s: string, used: Set<string>) => {
  const base = s.replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 28) || '시트';
  let n = base, i = 2;
  while (used.has(n)) n = `${base}_${i++}`;
  used.add(n);
  return n;
};

const sum = (ls: InvoiceLine[], k: 'qty' | 'supply' | 'tax') => ls.reduce((s, l) => s + l[k], 0);

export const splitWorkbook = (groups: SplitGroup[], title: string) => {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>(['요약']);
  const summary: unknown[][] = [[title], ['발주처', '품목 수', '수량', '공급가액', '세액', '합계']];
  groups.forEach(g => summary.push([g.supplier, g.lines.length, sum(g.lines, 'qty'), sum(g.lines, 'supply'), sum(g.lines, 'tax'), sum(g.lines, 'supply') + sum(g.lines, 'tax')]));
  const all = groups.flatMap(g => g.lines);
  summary.push(['합계', all.length, sum(all, 'qty'), sum(all, 'supply'), sum(all, 'tax'), sum(all, 'supply') + sum(all, 'tax')]);
  const ws = XLSX.utils.aoa_to_sheet(summary);
  ws['!cols'] = [{ wch: 24 }, { wch: 8 }, { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws, '요약');
  for (const g of groups) {
    const aoa: unknown[][] = [[`${g.supplier} · ${title}`], ['구분', '품목', '규격', 'SKU', '수량', '단가', '공급가액', '세액', '합계']];
    g.lines.forEach(l => aoa.push([l.sheet, l.name, l.spec, l.sku, l.qty, l.unit, l.supply, l.tax, l.supply + l.tax]));
    aoa.push(['합계', '', '', '', sum(g.lines, 'qty'), '', sum(g.lines, 'supply'), sum(g.lines, 'tax'), sum(g.lines, 'supply') + sum(g.lines, 'tax')]);
    const s = XLSX.utils.aoa_to_sheet(aoa);
    s['!cols'] = [{ wch: 6 }, { wch: 48 }, { wch: 18 }, { wch: 16 }, { wch: 7 }, { wch: 11 }, { wch: 13 }, { wch: 11 }, { wch: 13 }];
    XLSX.utils.book_append_sheet(wb, s, sheetName(g.supplier, used));
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
