/**
 * 공급처별 매출·마진 엑셀: 요약 + 전자제품(축협+내서) / 축협 그외 / 금농 / 그외 시트. 요약의 노란 칸(축협 마진 줄이는 비율)을 바꾸면 전체가 다시 계산된다.
 * SheetJS 무료판은 서식을 못 쓰므로 styles.xml 을 바꾸고 칸마다 s 번호를 단다 (coopReportXlsx 와 같은 방식).
 */
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import type { Product } from '../types';
import type { InvoiceLine } from './invoiceSplit.ts';
import { normName, UNKNOWN_SUPPLIER } from './invoiceSplit.ts';
import { cellRef } from './xlsxPaint.ts';
import { supplierOn } from './project.ts';
import type { SupplierHistoryEntry } from './project.ts';
import { APPLIANCE, COOP_SUPPLIER, coopGroupOf } from './report.ts';

export const COOP_CUT = 0.1;
const NAESEO = '내서농협';
const GROUPS = ['전자제품(축협+내서)', '축협 그외', '금농', '그외'];
const groupOf = (l: MarginLine) => (l.appliance && (l.supplier === COOP_SUPPLIER || l.supplier === NAESEO) ? 0 : l.supplier === COOP_SUPPLIER ? 1 : l.supplier === '금농' ? 2 : 3);

/** refund: 매출 가운데 백마진으로 돌려준 돈. back: 백마진 줄 (part = 같은 제품의 보통 줄이 따로 있어 품목 수에 다시 세지 않는다) */
export interface MarginLine { refund?: number; back?: 'part' | 'all'; supplier: string; appliance: boolean; sku: string; name: string; qty: number; unit: number; cost?: number; ship: number; other: number; sales: number; margin?: number }

/** 공급처는 정산 공급처 이력(그 날짜)이 먼저, 없으면 제품의 공급처. 매입가가 없으면 마진을 비운다 (0원으로 계산하지 않는다) */
export const marginLines = (lines: InvoiceLine[], pick: (l: InvoiceLine) => Product | undefined, history: SupplierHistoryEntry[], date: string): MarginLine[] =>
  lines.map(l => {
    const p = pick(l);
    const sales = l.supply + l.tax, unit = l.qty ? sales / l.qty : l.unit;
    const cost = p?.purchaseCost || undefined, ship = p?.shippingCost || 0;
    const other = (p?.otherCost || 0) + Math.round(unit * (p?.marketFeeRate || 0) / 100);
    return {
      supplier: p ? normName(supplierOn(history, p.sku, date)?.supplierName ?? p.supplierName) || '발주처 없음' : UNKNOWN_SUPPLIER,
      appliance: coopGroupOf(p) === APPLIANCE,
      sku: p?.sku ?? (l.sku || '코드 없음'), name: l.name, qty: l.qty, unit, cost, ship, other, sales,
      margin: cost === undefined ? undefined : l.qty * (unit - cost - ship - other),
    };
  });

// 칸 서식 번호 = STYLES 의 cellXfs 순서
const S = { title: 1, head: 2, text: 3, num: 4, pct: 5, totalNum: 6, totalPct: 7, input: 8 } as const;
const xf = (font: number, fill: number, numFmt: number, align = '') =>
  `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment${align} vertical="center"/></xf>`;
const solid = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
const font = (size: number, bold = '') => `<font>${bold}<sz val="${size}"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>
<fonts count="3">${font(11)}${font(11, '<b/>')}${font(14, '<b/>')}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid('FFDDE6F0')}${solid('FFFFF2CC')}</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${[
  xf(2, 0, 0), xf(1, 2, 0, ' horizontal="center" wrapText="1"'), xf(0, 0, 0, ' wrapText="1"'), xf(0, 0, 3), xf(0, 0, 164), xf(1, 2, 3), xf(1, 2, 164), xf(0, 3, 9),
].join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

type Cell = string | number | { f: string; v: number | '' };
interface Sheet { name: string; rows: Cell[][]; style: (col: number, row: number) => number; widths: number[]; filter?: string; freeze?: boolean }

const ratio = (a: number, b: number): number | '' => (b ? a / b : '');
const sumBy = (ls: MarginLine[], f: (l: MarginLine) => number) => ls.reduce((s, l) => s + f(l), 0);
const cutOf = (l: MarginLine) => (l.margin ?? 0) * (l.supplier === COOP_SUPPLIER ? 1 - COOP_CUT : 1);

export const countItems = (ls: MarginLine[]) => ls.filter(l => l.back !== 'part').length;
/** 화면용 묶음별 합계 (엑셀 요약과 같은 값) */
export const groupTotals = (all: MarginLine[]) => GROUPS.map((name, g) => {
  const ls = all.filter(l => groupOf(l) === g);
  return { name, items: countItems(ls), qty: sumBy(ls, l => l.qty), sales: sumBy(ls, l => l.sales), refund: sumBy(ls, l => l.refund ?? 0), margin: sumBy(ls, l => l.margin ?? 0), cut: sumBy(ls, cutOf), lines: ls };
});

const COST_NOTE = '매입 단가·택배비·기타비용은 송장.com 제품에 등록된 지금 값이고, 택배비는 1개당 1건으로 계산했습니다.';

export const marginSheets = (all: MarginLine[], title: string, costNote = COST_NOTE): Sheet[] => {
  const rank = (l: MarginLine) => (l.supplier === NAESEO ? 1 : 0);   // 축협 다음에 내서
  const groups = GROUPS.map((_, g) => all.filter(l => groupOf(l) === g)
    .sort((a, b) => (g === 0 ? rank(a) - rank(b) : 0) || (b.margin ?? -Infinity) - (a.margin ?? -Infinity) || 0));

  const details = groups.map((ls, g): Sheet => {
    const last = ls.length + 1, total = ls.length + 3;   // 엑셀 행 번호. 합계 앞에 빈 줄을 둬야 정렬할 때 합계가 딸려 올라가지 않는다
    const sum = (col: string, v: number): Cell => (ls.length ? { f: `SUM(${col}$2:${col}$${last})`, v } : 0);
    const sales = sumBy(ls, l => l.sales), cut = sumBy(ls, cutOf);
    return {
      name: GROUPS[g], freeze: true, widths: [17, 17, 48, 8, 12, 12, 11, 12, 14, 14, 14, 11], filter: ls.length ? `A1:L${last}` : undefined,
      style: (c, r) => (r === 0 ? S.head : r === total - 1 ? (c === 11 ? S.totalPct : S.totalNum) : c === 11 ? S.pct : c > 2 ? S.num : S.text),
      rows: [
        ['공급처', '제품코드', '제품명', '수량', '판매 단가', '매입 단가', '택배비(1개)', '기타비용(1개)', '매출', '원래 마진', '가상 마진', '가상 마진율'],
        ...ls.map((l, i): Cell[] => {
          const r = i + 2;
          const known = l.margin !== undefined;
          return [l.supplier, l.sku, l.name, l.qty, l.unit, l.cost ?? '매입가 없음', l.ship, l.other, { f: `D${r}*E${r}`, v: l.sales },
            known ? { f: `D${r}*(E${r}-F${r}-G${r}-H${r})`, v: l.margin! } : '',
            known ? { f: l.supplier === COOP_SUPPLIER ? `J${r}*(1-요약!$B$2)` : `J${r}`, v: cutOf(l) } : '',
            known ? { f: `IF(I${r}=0,"",K${r}/I${r})`, v: ratio(cutOf(l), l.sales) } : ''];
        }),
        [],   // 빈 글자('')도 넣지 않는다: 칸이 있으면 엑셀이 한 표로 보고 합계까지 정렬한다
        ['합계', '', '', sum('D', sumBy(ls, l => l.qty)), '', '', '', '', sum('I', sales), sum('J', sumBy(ls, l => l.margin ?? 0)), sum('K', cut),
          { f: `IF(I${total}=0,"",K${total}/I${total})`, v: ratio(cut, sales) }],
      ],
    };
  });

  const summaryRow = (name: string, ls: MarginLine[], r: number, cell: (col: string, v: number) => Cell, count: Cell): Cell[] => {
    const sales = sumBy(ls, l => l.sales), margin = sumBy(ls, l => l.margin ?? 0), cut = sumBy(ls, cutOf);
    return [name, count, cell('C', sumBy(ls, l => l.qty)), cell('D', sales), cell('E', margin), cell('F', cut), { f: `E${r}-F${r}`, v: margin - cut }, { f: `IF(D${r}=0,"",F${r}/D${r})`, v: ratio(cut, sales) }];
  };
  // 제품코드가 있는 줄만 더한다: 시트 안에서 합계 줄이 어디로 옮겨져도 값이 맞는다
  const source: Record<string, string> = { C: 'D', D: 'I', E: 'J', F: 'K' };
  const missing = all.filter(l => l.margin === undefined).length;
  const totalRow = GROUPS.length + 5;   // 엑셀 행 번호
  const summary: Sheet = {
    name: '요약', widths: [22, 10, 10, 15, 15, 15, 14, 13],
    style: (c, r) => (r === 0 ? S.title : r === 1 && c === 1 ? S.input : r === 3 ? S.head : r === totalRow - 1 ? (c === 7 ? S.totalPct : S.totalNum) : r > 3 && r < totalRow - 1 && c > 0 ? (c === 7 ? S.pct : S.num) : 0),
    rows: [
      [`${title} 매출·마진 (축협 마진 줄인 가상 계산)`],
      ['축협 마진 줄이는 비율', COOP_CUT, '노란 칸을 바꾸면 전체가 다시 계산됩니다'],
      [],
      ['구분', '품목 수', '수량', '매출', '원래 마진', '가상 마진', '줄어든 금액', '가상 마진율'],
      ...groups.map((ls, g) => summaryRow(GROUPS[g], ls, g + 5, (col, v) => ({ f: `SUMIF('${GROUPS[g]}'!$B:$B,"?*",'${GROUPS[g]}'!$${source[col]}:$${source[col]})`, v }), countItems(ls))),
      summaryRow('합계', all, totalRow, (col, v) => ({ f: `SUM(${col}5:${col}${totalRow - 1})`, v }), { f: `SUM(B5:B${totalRow - 1})`, v: countItems(all) }),
      [],
      [`비율은 ${COOP_SUPPLIER} 제품에만 적용했습니다. ${NAESEO} 제품은 원래 마진 그대로입니다.`],
      ['마진 = 매출 − 매입 − 택배비 − 기타비용(마켓수수료 포함). 부가세를 내기 전 금액입니다.'],
      [costNote],
      ...(missing ? [[`※ 매입가가 없는 ${missing}줄은 매출에만 들어가고 마진에서는 빠졌습니다. 매입가를 넣고 다시 뽑으세요.`]] : []),
    ],
  };
  return [summary, ...details];
};

export const writeMarginXlsx = async (lines: MarginLine[], title: string, costNote?: string): Promise<Uint8Array> => {
  const sheets = marginSheets(lines, title, costNote);
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows.map(r => r.map(c => (typeof c === 'object' ? { t: c.v === '' ? 's' : 'n', ...c } : c))));
    ws['!cols'] = s.widths.map(wch => ({ wch }));
    if (s.filter) ws['!autofilter'] = { ref: s.filter };
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  const zip = await JSZip.loadAsync(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  for (const [i, s] of sheets.entries()) {
    const path = `xl/worksheets/sheet${i + 1}.xml`;
    const style = new Map(s.rows.flatMap((r, y) => r.map((_, x) => [cellRef(x, y), s.style(x, y)] as const)));
    let xml = (await zip.file(path)!.async('string')).replace(/<c r="([A-Z]+\d+)"([^>]*?)(\/?)>/g, (_, ref: string, attrs: string, close: string) =>
      `<c r="${ref}"${attrs.replace(/\s+s="\d+"/, '')} s="${style.get(ref) ?? 0}"${close}>`);
    if (s.freeze) xml = xml.replace(/<sheetView ([^>]*?)\/>/, '<sheetView $1><pane xSplit="3" ySplit="1" topLeftCell="D2" activePane="bottomRight" state="frozen"/></sheetView>');
    zip.file(path, xml);
  }
  zip.file('xl/styles.xml', STYLES);
  return zip.generateAsync({ type: 'uint8array' });
};
