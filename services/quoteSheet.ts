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

/** 오늘(로컬 날짜)의 엑셀 날짜 숫자 */
export const excelDate = (d: Date) =>
  Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);

export async function fillQuote(template: ArrayBuffer | Uint8Array, products: Product[], lastRow: number, date: Date) {
  const max = lastRow - FIRST_ROW + 1;
  if (products.length > max) throw new Error(`견적서 한 장에 ${max}개까지 넣을 수 있습니다. (${products.length}개 선택)`);

  const zip = await JSZip.loadAsync(template);
  let xml = await zip.file(SHEET)!.async('string');
  xml = setCell(xml, 'A6', `<v>${excelDate(date)}</v>`);

  for (let r = FIRST_ROW; r <= lastRow; r++) {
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
