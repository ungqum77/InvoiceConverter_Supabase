/**
 * xlsx 칸 배경색 칠하기. SheetJS 무료판은 스타일을 쓰지 못해서, 만든 파일(zip)의 styles.xml 과
 * 시트 xml 을 직접 고친다. SheetJS 가 쓴 파일(스타일이 기본 하나뿐)을 전제로 한다.
 */
import JSZip from 'jszip';

export const YELLOW = 'FFFFFF00';

/** 열 번호(0부터) + 행 번호(0부터) → "O5" */
export const cellRef = (col: number, row: number) => {
  let s = '', n = col + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return `${s}${row + 1}`;
};

/** 주어진 열들에서 값에 쉼표가 있는 칸 (KEY 가 여러 개 들어간 묶음배송 줄). 머리글 줄(0)은 뺀다 */
export const multiKeyCells = (aoa: unknown[][], cols: number[]) => {
  const refs: string[] = [];
  aoa.forEach((row, r) => {
    if (r === 0) return;
    cols.forEach(c => { if (String(row?.[c] ?? '').includes(',')) refs.push(cellRef(c, r)); });
  });
  return refs;
};

export const paintCells = async (
  buf: ArrayBuffer | Uint8Array, refs: string[], rgb = YELLOW, sheetPath = 'xl/worksheets/sheet1.xml',
): Promise<Uint8Array> => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (refs.length === 0) return bytes;
  const zip = await JSZip.loadAsync(bytes);
  let styles = await zip.file('xl/styles.xml')!.async('string');
  let sheet = await zip.file(sheetPath)!.async('string');

  const fillCount = Number(styles.match(/<fills count="(\d+)"/)?.[1]);
  const xfCount = Number(styles.match(/<cellXfs count="(\d+)"/)?.[1]);
  if (!Number.isFinite(fillCount) || !Number.isFinite(xfCount)) return bytes;   // 모르는 모양이면 칠하지 않는다
  styles = styles
    .replace(/<fills count="\d+">([\s\S]*?)<\/fills>/, (_, inner) =>
      `<fills count="${fillCount + 1}">${inner}<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill></fills>`)
    .replace(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/, (_, inner) =>
      `<cellXfs count="${xfCount + 1}">${inner}<xf numFmtId="0" fontId="0" fillId="${fillCount}" borderId="0" xfId="0" applyFill="1"/></cellXfs>`);

  for (const ref of refs) {
    sheet = sheet.replace(new RegExp(`<c r="${ref}"([^>]*?)(/?)>`), (_, attrs: string, close: string) =>
      `<c r="${ref}"${attrs.replace(/\s+s="\d+"/, '')} s="${xfCount}"${close}>`);
  }
  zip.file('xl/styles.xml', styles);
  zip.file(sheetPath, sheet);
  return zip.generateAsync({ type: 'uint8array' });
};
