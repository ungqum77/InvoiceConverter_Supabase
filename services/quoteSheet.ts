/**
 * 키토·다온 견적서: 원본 엑셀(public/quote-templates)을 그대로 열어 값 칸만 바꾼다.
 * SheetJS 로 다시 쓰면 서식·도장 그림이 사라지므로 시트 XML 을 직접 고친다.
 * 공급가 = 판매가(부가세 포함). 과세: 공급가액 = 공급가/1.1, 세액 = 공급가액×0.1 / 면세: 공급가액 = 공급가, 세액 0.
 */
import JSZip from 'jszip';
import type { Product } from '../types';

export const QUOTE_TEMPLATES = {
  KITO: { url: '/quote-templates/kito.xlsx', lastRow: 26, fileLabel: '키토라이프' },
  DAON: { url: '/quote-templates/daon.xlsx', lastRow: 30, fileLabel: '다온플랫폼' },
} as const;
export type QuoteProject = keyof typeof QUOTE_TEMPLATES;

const FIRST_ROW = 12;
const SHEET = 'xl/worksheets/sheet1.xml';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 셀 하나를 바꾼다. 원래 셀의 서식(s)은 그대로 둔다. 셀이 없으면 양식이 바뀐 것이라 멈춘다. */
const setCell = (xml: string, ref: string, inner: string, type = '') => {
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  const m = xml.match(re);
  if (!m) throw new Error(`견적서 양식에 ${ref} 칸이 없습니다. 양식 파일이 바뀌었는지 확인하세요.`);
  const style = m[1].match(/ s="\d+"/)?.[0] ?? '';
  const t = type ? ` t="${type}"` : '';
  return xml.replace(re, inner ? `<c r="${ref}"${style}${t}>${inner}</c>` : `<c r="${ref}"${style}/>`);
};
const str = (s: string) => (s ? `<is><t xml:space="preserve">${esc(s)}</t></is>` : '');

/**
 * after 줄(마지막 품목 줄)을 n번 복사해 바로 아래에 넣고, 그 아래 줄·칸 합치기를 n줄 내린다.
 * shortcut: 아래로 내려가는 줄 안의 계산식 참조는 고치지 않는다 — 지금 양식은 총계 아래에 계산식이 없다. 생기면 함께 고칠 것.
 */
const insertRows = (xml: string, after: number, n: number) => {
  const shift = (row: number) => (row > after ? row + n : row);
  const rowRe = new RegExp(`<row r="${after}"[^>]*>[\\s\\S]*?</row>`);
  const template = xml.match(rowRe)?.[0];
  if (!template) throw new Error(`견적서 양식에 ${after}번 줄이 없습니다.`);
  const noAfter = Number(template.match(/<c r="A\d+"[^>]*><v>(\d+)<\/v>/)?.[1] ?? after - FIRST_ROW + 1);

  const [head, rest] = [xml.slice(0, xml.indexOf('<sheetData>')), xml.slice(xml.indexOf('<sheetData>'))];
  const dataEnd = rest.indexOf('</sheetData>');
  let data = rest.slice(0, dataEnd).replace(/( r="[A-Z]*)(\d+)"/g, (_, pre, row) => `${pre}${shift(+row)}"`);
  const copies = Array.from({ length: n }, (_, i) => {
    const row = after + 1 + i;
    return setCell(template.replace(/( r="[A-Z]*)\d+"/g, `$1${row}"`), `A${row}`, `<v>${noAfter + 1 + i}</v>`); // NO 번호 이어서
  }).join('');
  data = data.replace(new RegExp(`(<row r="${after}"[^>]*>[\\s\\S]*?</row>)`), `$1${copies}`);

  let tail = rest.slice(dataEnd);
  const mergesOfAfter: string[] = [];
  tail = tail.replace(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g, (_, c1, r1, c2, r2) => {
    if (+r1 === after && +r2 === after) mergesOfAfter.push(`${c1}:${c2}`);
    return `<mergeCell ref="${c1}${shift(+r1)}:${c2}${shift(+r2)}"/>`;
  });
  const newMerges = Array.from({ length: n }, (_, i) =>
    mergesOfAfter.map(cc => { const [c1, c2] = cc.split(':'); return `<mergeCell ref="${c1}${after + 1 + i}:${c2}${after + 1 + i}"/>`; }).join('')).join('');
  tail = tail.replace(/<mergeCells count="(\d+)">/, (_, c) => `<mergeCells count="${+c + mergesOfAfter.length * n}">${newMerges}`);

  return head.replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)(\d+)"/, (_, a, c, r) => `<dimension ref="${a}:${c}${shift(+r)}"`) + data + tail;
};

/** 오늘(로컬 날짜)의 엑셀 날짜 숫자 */
export const excelDate = (d: Date) =>
  Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);

export async function fillQuote(template: ArrayBuffer | Uint8Array, products: Product[], lastRow: number, date: Date) {
  const zip = await JSZip.loadAsync(template);
  let xml = await zip.file(SHEET)!.async('string');
  xml = setCell(xml, 'A6', `<v>${excelDate(date)}</v>`);

  // 양식 줄보다 제품이 많으면 마지막 품목 줄을 복사해 그 아래에 줄을 더 끼운다
  const extra = products.length - (lastRow - FIRST_ROW + 1);
  if (extra > 0) {
    xml = insertRows(xml, lastRow, extra);
    const drawing = 'xl/drawings/drawing1.xml'; // 아래쪽 도장 그림도 같이 내린다
    const d = await zip.file(drawing)?.async('string');
    if (d) zip.file(drawing, d.replace(/<xdr:row>(\d+)<\/xdr:row>/g, (m, n) => (+n >= lastRow ? `<xdr:row>${+n + extra}</xdr:row>` : m)));
    lastRow += extra;
  }

  // 비고(V~Y)는 양식 줄마다 정렬·글자 크기가 제각각이라 첫 품목 줄 서식으로 맞춘다
  const noteCols = ['V', 'W', 'X', 'Y'];
  const noteStyles = noteCols.map(c => xml.match(new RegExp(`<c r="${c}${FIRST_ROW}"( s="\\d+")?`))?.[1] ?? '');

  for (let r = FIRST_ROW; r <= lastRow; r++) {
    noteCols.forEach((c, i) => { xml = xml.replace(new RegExp(`<c r="${c}${r}"( s="\\d+")?`), `<c r="${c}${r}"${noteStyles[i]}`); });
    const p = products[r - FIRST_ROW];
    const price = p?.salesPrice ?? 0;
    const exempt = p?.vatType === 'exempt';
    const supply = exempt ? price : price / 1.1;
    xml = setCell(xml, `B${r}`, str(p?.name ?? ''), p ? 'inlineStr' : '');
    xml = setCell(xml, `J${r}`, str(p ? (exempt ? '면세' : '과세') : ''), p ? 'inlineStr' : '');
    xml = setCell(xml, `K${r}`, '');
    xml = setCell(xml, `L${r}`, p ? `<v>${price}</v>` : '');
    xml = setCell(xml, `N${r}`, p ? `<f>${exempt ? `L${r}` : `L${r}/1.1`}</f><v>${supply}</v>` : '');
    xml = setCell(xml, `R${r}`, p ? (exempt ? '<v>0</v>' : `<f>N${r}*0.1</f><v>${supply * 0.1}</v>`) : '');
    xml = setCell(xml, `V${r}`, str(p?.spec ?? ''), p?.spec ? 'inlineStr' : '');
  }
  zip.file(SHEET, xml);

  // 계산식 위치가 바뀌었으니 계산 순서 파일을 지우고, 열 때 다시 계산하게 한다
  zip.remove('xl/calcChain.xml');
  const ct = await zip.file('[Content_Types].xml')!.async('string');
  zip.file('[Content_Types].xml', ct.replace(/<Override[^>]*calcChain[^>]*\/>/, ''));
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  zip.file('xl/_rels/workbook.xml.rels', rels.replace(/<Relationship[^>]*calcChain[^>]*\/>/, ''));
  const wb = await zip.file('xl/workbook.xml')!.async('string');
  zip.file('xl/workbook.xml', wb.replace(/<calcPr(?![^>]*fullCalcOnLoad)/, '<calcPr fullCalcOnLoad="1"'));

  return zip.generateAsync({ type: 'uint8array' });
}

export const quoteFileName = (project: QuoteProject, date: Date) =>
  `주식회사 미성상회 견적서_${QUOTE_TEMPLATES[project].fileLabel}_${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}.xlsx`;
