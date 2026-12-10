/**
 * 창원시축산농협 발주 보고서 (A4 한 장). 왼쪽 위 제목, 오른쪽 위 결재란(담당·점장·팀장 + 날짜), 순번 붙은 품목표.
 * SheetJS 무료판은 서식을 못 쓰므로 만든 zip 의 styles.xml 을 통째로 바꾸고 칸마다 s 번호를 단다 (xlsxPaint 와 같은 방식).
 */
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { cellRef } from './xlsxPaint.ts';
import type { CoopItem } from './report.ts';

// 칸 서식 번호 = 아래 cellXfs 순서
const S = { title: 1, head: 2, text: 3, num: 4, center: 5, totalLabel: 6, totalNum: 7, info: 8 } as const;

const BORDER = '<left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/>';
// 제품명(text)은 줄바꿈 대신 글씨를 줄여 한 줄에 맞춘다 (행 높이가 고정이라 줄바꿈하면 넘친다)
const xf = (font: number, fill: number, border: number, numFmt: number, h: string, fit = 'wrapText') =>
  `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment${h ? ` horizontal="${h}"` : ''} vertical="center" ${fit}="1"/></xf>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>
<fonts count="3"><font><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><b/><sz val="18"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${BORDER}</border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${[
  xf(2, 0, 0, 0, 'center'),     // title
  xf(1, 2, 1, 0, 'center'),     // head
  xf(0, 0, 1, 0, '', 'shrinkToFit'), // text
  xf(0, 0, 1, 164, 'right'),    // num
  xf(0, 0, 1, 0, 'center'),     // center
  xf(1, 2, 1, 0, 'center'),     // totalLabel
  xf(1, 2, 1, 164, 'right'),    // totalNum
  xf(0, 0, 0, 0, 'left'),       // info
].join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export interface CoopReportInfo { scope: string; date: string }

const HEAD = ['순번', '품목군', '제품명', '수량', '단가', '금액', '비고'];
const TABLE_TOP = 8;   // 품목표 머리글 행 (0부터)

/** 칸 값(aoa)·서식·병합. 테스트에서 직접 확인한다 */
export const coopReportLayout = (items: CoopItem[], info: CoopReportInfo) => {
  const aoa: (string | number)[][] = Array.from({ length: TABLE_TOP }, () => Array(7).fill(''));
  const style = new Map<string, number>();
  const set = (c: number, r: number, v: string | number, s: number) => {
    (aoa[r] ??= Array(7).fill(''))[c] = v; style.set(cellRef(c, r), s);
  };
  const merges: XLSX.Range[] = [];
  const merge = (c1: number, r1: number, c2: number, r2: number) => merges.push({ s: { c: c1, r: r1 }, e: { c: c2, r: r2 } });

  // 제목 (A1:C3) + 결재란 (D1:G3)
  set(0, 0, '창원시축산농협 발주 보고서', S.title); merge(0, 0, 2, 2);
  set(3, 0, '결\n재', S.head); set(3, 1, '', S.head); set(3, 2, '', S.head); merge(3, 0, 3, 2);
  ['담당', '점장', '팀장'].forEach((t, i) => { set(4 + i, 0, t, S.head); set(4 + i, 1, '', S.center); set(4 + i, 2, '   .   .', S.center); });

  set(0, 4, `작성일: ${info.date}`, S.info); merge(0, 4, 2, 4);
  set(0, 5, `대상: ${info.scope}`, S.info); merge(0, 5, 6, 5);
  set(0, 6, '금액 = 수량 × 업체공급가 (부가세 포함, 택배비 제외)', S.info); merge(0, 6, 6, 6);

  HEAD.forEach((h, c) => set(c, TABLE_TOP, h, S.head));
  items.forEach((it, i) => {
    const r = TABLE_TOP + 1 + i;
    set(0, r, it.no, S.center); set(1, r, it.group, S.center); set(2, r, it.name, S.text);
    set(3, r, it.qty, S.num); set(4, r, it.unitCost, S.num); set(5, r, it.amount, S.num);
    set(6, r, it.ramenBoxes ? `라면 ${it.ramenBoxes}박스` : '', S.center);
  });
  const t = TABLE_TOP + 1 + items.length;
  set(0, t, '합계', S.totalLabel); set(1, t, '', S.totalLabel); set(2, t, '', S.totalLabel); merge(0, t, 2, t);
  set(3, t, items.reduce((a, x) => a + x.qty, 0), S.totalNum); set(4, t, '', S.totalNum);
  set(5, t, items.reduce((a, x) => a + x.amount, 0), S.totalNum); set(6, t, '', S.totalNum);
  return { aoa, style, merges, rows: t + 1 };
};

export const writeCoopReportXlsx = async (items: CoopItem[], info: CoopReportInfo): Promise<Uint8Array> => {
  const { aoa, style, merges, rows } = coopReportLayout(items, info);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = merges;
  ws['!cols'] = [5, 9, 42, 7, 11, 13, 11].map(wch => ({ wch }));
  ws['!rows'] = Array.from({ length: rows }, (_, r) => ({ hpt: r === 1 ? 46 : r < 3 ? 20 : r === 3 || r === 7 ? 8 : 20 }));
  ws['!margins'] = { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '발주 보고서');

  const zip = await JSZip.loadAsync(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  const path = 'xl/worksheets/sheet1.xml';
  let sheet = await zip.file(path)!.async('string');
  sheet = sheet.replace(/<c r="([A-Z]+\d+)"([^>]*?)(\/?)>/g, (m, ref: string, attrs: string, close: string) =>
    style.has(ref) ? `<c r="${ref}"${attrs.replace(/\s+s="\d+"/, '')} s="${style.get(ref)}"${close}>` : m);
  // A4 세로 한 장에 맞춰 인쇄
  sheet = sheet   // SheetJS 는 sheetPr 를 쓰지 않는다 (테스트로 확인)
    .replace(/(<worksheet[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>').replace(/(<pageMargins[^>]*\/>)/, '<printOptions horizontalCentered="1"/>$1<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>');
  zip.file(path, sheet);
  zip.file('xl/styles.xml', STYLES);
  return zip.generateAsync({ type: 'uint8array' });
};
