import * as XLSX from 'xlsx';
import type { Product, SalesRecord } from '../types';
import { classifyProject } from './project.ts';
import type { Project } from './project.ts';
import { taxSummaryLines } from './hometax/fromRecords.ts';
import { isCoopAppliance, coopGroupOf, COOP_SUPPLIER, APPLIANCE } from './report.ts';

/**
 * 세금계산서 입력용 엑셀(시트 과세·면세, 머리글 품목·규격·수량·단가·공급가액·세액)을
 * 발주처별 시트로 나눈다. 판매갯수 파일은 SKU 로 찾고, 세금계산서 파일은 SKU 가 없어 품목 이름으로 찾는다:
 *   ① 사용자가 직접 고른 짝 ② 제품 이름 ③ 정산 기록에 남은 플랫폼 이름 → SKU
 * 키토·다온에 같은 이름(계란 등)이 있어 프로젝트를 먼저 고른다.
 */
export interface InvoiceLine { sheet: string; sku?: string; name: string; spec: string; qty: number; unit: number; supply: number; tax: number }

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

/**
 * 판매갯수 엑셀(머리글 SKU·제품명·옵션·규격·과세여부·공급가·날짜들·총 판매갯수).
 * '전체' 시트가 있으면 그것만 읽는다 (카테고리 시트는 같은 줄을 나눠 담은 것이라 같이 읽으면 두 번 센다).
 * 공급가는 부가세 포함 1개 값 → 단가 칸에는 그대로 쓰고, 공급가액은 세금계산서 파일과 같게 (공급가 ÷ 1.1 반올림) × 수량.
 */
export const parseSalesCountLines = (sheets: { name: string; rows: unknown[][] }[]): InvoiceLine[] => {
  const hasHeader = (rows: unknown[][]) => rows.findIndex(r => r.some(c => normName(c) === 'SKU') && r.some(c => normName(c) === '총 판매갯수'));
  const usable = sheets.filter(s => hasHeader(s.rows) >= 0);
  const pickSheets = usable.some(s => s.name === '전체') ? usable.filter(s => s.name === '전체') : usable;
  const out: InvoiceLine[] = [];
  for (const { rows } of pickSheets) {
    const h = hasHeader(rows);
    const col = (t: string) => rows[h].findIndex(c => normName(c) === t);
    const [ki, ni, oi, si, vi, pi, qi] = ['SKU', '제품명', '옵션', '규격', '과세여부', '공급가', '총 판매갯수'].map(col);
    for (const r of rows.slice(h + 1)) {
      const sku = normName(r[ki]).toUpperCase(), name = normName(r[ni]);
      if (!name || sku === '합계') continue;
      const qty = num(r[qi]), price = num(r[pi]);
      if (!qty) continue;
      const exempt = normName(r[vi]) === '면세';
      const net = exempt ? price : Math.round(price / 1.1); // 공급가액 계산용 (세금계산서 파일과 같은 값)
      out.push({ sheet: exempt ? '면세' : '과세', sku, name, spec: [r[oi], r[si]].map(normName).filter(Boolean).join(' / '), qty, unit: price, supply: net * qty, tax: price * qty - net * qty });
    }
  }
  return out;
};

/**
 * 올린 파일 종류를 머리글로 알아본다: 세금계산서집계(제품코드·세금·공급가액·세액, 홈택스 탭과 같은 읽기)
 * → 판매갯수(SKU·총 판매갯수) → 세금계산서 입력용(품목·수량, SKU 없음).
 * 세금계산서집계는 과세/면세를 '세금' 칸으로 나누고 금액·단가 모두 파일 값 그대로.
 */
export const parseUpload = (sheets: { name: string; rows: unknown[][] }[]) => {
  const summary = taxSummaryLines(sheets.map(s => s.rows));
  if (summary.length) return {
    kind: '세금계산서집계' as const,
    lines: summary.map((l): InvoiceLine => ({
      sheet: l.kind === 'exempt' ? '면세' : l.kind === 'taxable' ? '과세' : '모름', sku: l.sku.trim().toUpperCase(), name: normName(l.name), spec: '',
      qty: l.qty, unit: l.unit ?? (l.qty ? Math.round(l.total / l.qty) : 0), supply: l.supply, tax: l.tax,
    })),
  };
  const counts = parseSalesCountLines(sheets);
  return counts.length ? { kind: '판매갯수' as const, lines: counts } : { kind: '세금계산서' as const, lines: parseInvoiceLines(sheets) };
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

/** cost = 업체 지불 단가(제품 매입가). 0·없음은 모름(undefined) — 0원으로 더하지 않는다 */
/**
 * 모델 번호: 따로 저장한 칸이 없어 추가 제품명 → 제품명 → 파일 품목명 순으로 글자에서 뽑는다.
 * 영문+숫자(또는 밑줄, Q-REVO_L_PRO)가 섞인 5글자 이상 덩어리 (1.7L·256GB 같은 용량은 뺌). "가습기-CH-G0320FW" 처럼 한글 뒤에 붙은 것도 떼어 낸다.
 * shortcut: 글자 규칙이라 "SI 707PU" 는 707PU 만 잡힌다. 틀리는 게 많아지면 제품에 모델 번호 칸을 만든다.
 */
const UNIT = /^\d+(\.\d+)?(L|ML|W|KW|GB|TB|KG|G|CM|MM|PA|V|HZ)$/i;
export const modelOf = (...texts: (string | undefined)[]) => {
  for (const t of texts) {
    // 바로 붙은 괄호는 모델의 일부 (HLD-S207(26)), 띄어 쓴 괄호는 떼어 냄 ((1.7L))
    const found = String(t ?? '').split(/[\s[\],]+/)
      .map(w => w.replace(/^\((.*)\)$/, '$1').replace(/^[^\x00-\x7F]+-?/, '').replace(/^-+|-+$/g, ''))
      .filter(w => w.length >= 5 && /[A-Za-z]/.test(w) && /[\d_]/.test(w) && !/[^\x00-\x7F]/.test(w) && !UNIT.test(w));
    if (found.length) return [...new Set(found)].join(' ');
  }
  return '';
};

/** model 은 가전제품 줄에만 (그 밖은 undefined) */
export interface SplitGroup { supplier: string; lines: (InvoiceLine & { sku: string; cost?: number; model?: string })[] }

export const groupBySupplier = (lines: InvoiceLine[], pick: (l: InvoiceLine) => Product | undefined): SplitGroup[] => {
  const m = new Map<string, SplitGroup>();
  for (const l of lines) {
    const p = pick(l);
    const name = p ? (normName(p.supplierName) || '발주처 없음') : UNKNOWN_SUPPLIER;
    // 축협은 발주서처럼 가전제품과 그 밖을 따로 낸다
    const supplier = name === COOP_SUPPLIER ? `${COOP_SUPPLIER}_${isCoopAppliance(p!) ? APPLIANCE : '그외'}` : name;
    if (!m.has(supplier)) m.set(supplier, { supplier, lines: [] });
    const model = p && coopGroupOf(p) === APPLIANCE ? modelOf(p.additionalName, p.name, l.name) : undefined;
    m.get(supplier)!.lines.push({ ...l, sku: p?.sku ?? l.sku ?? '', cost: p?.purchaseCost || undefined, model });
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
/** 지불 금액 합계. 매입가 모르는 줄이 있으면 '확인 필요'를 붙인다 */
export const paySum = (ls: SplitGroup['lines']) => ({ pay: ls.reduce((s, l) => s + (l.cost ?? 0) * l.qty, 0), missing: ls.filter(l => l.cost === undefined).length });
const payCell = (ls: SplitGroup['lines']) => { const { pay, missing } = paySum(ls); return missing ? `${pay} (매입가 없음 ${missing}줄)` : pay; };

export const splitWorkbook = (groups: SplitGroup[], title: string) => {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>(['요약']);
  const summary: unknown[][] = [[title], ['발주처', '품목 수', '수량', '매입 금액', '공급가액', '세액', '합계']];
  groups.forEach(g => summary.push([g.supplier, g.lines.length, sum(g.lines, 'qty'), payCell(g.lines), sum(g.lines, 'supply'), sum(g.lines, 'tax'), sum(g.lines, 'supply') + sum(g.lines, 'tax')]));
  const all = groups.flatMap(g => g.lines);
  summary.push(['합계', all.length, sum(all, 'qty'), payCell(all), sum(all, 'supply'), sum(all, 'tax'), sum(all, 'supply') + sum(all, 'tax')]);
  const ws = XLSX.utils.aoa_to_sheet(summary);
  ws['!cols'] = [{ wch: 24 }, { wch: 8 }, { wch: 8 }, { wch: 22 }, { wch: 14 }, { wch: 12 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws, '요약');
  for (const g of groups) {
    // 가전제품이 있는 시트만 품목과 규격 사이에 모델 칸
    const hasModel = g.lines.some(l => l.model !== undefined);
    const mid = (model: unknown) => (hasModel ? [model] : []);
    const aoa: unknown[][] = [[`${g.supplier} · ${title}`], ['구분', '품목', ...mid('모델'), '규격', 'SKU', '수량', '매입 단가(업체→나)', '매입 금액', '계산서 단가(플랫폼→나)', '공급가액', '세액', '합계']];
    g.lines.forEach(l => aoa.push([l.sheet, l.name, ...mid(l.model ?? ''), l.spec, l.sku, l.qty, l.cost ?? '', l.cost === undefined ? '' : l.cost * l.qty, l.unit, l.supply, l.tax, l.supply + l.tax]));
    aoa.push(['합계', '', ...mid(''), '', '', sum(g.lines, 'qty'), '', payCell(g.lines), '', sum(g.lines, 'supply'), sum(g.lines, 'tax'), sum(g.lines, 'supply') + sum(g.lines, 'tax')]);
    const s = XLSX.utils.aoa_to_sheet(aoa);
    s['!cols'] = [{ wch: 6 }, { wch: 48 }, ...mid({ wch: 20 }), { wch: 18 }, { wch: 16 }, { wch: 7 }, { wch: 13 }, { wch: 22 }, { wch: 11 }, { wch: 13 }, { wch: 11 }, { wch: 13 }];
    XLSX.utils.book_append_sheet(wb, s, sheetName(g.supplier, used));
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
