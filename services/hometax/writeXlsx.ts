/**
 * 홈택스 업로드 파일 쓰기 — 06_Hometax_Denglu 의 excel-write.ts 를 SheetJS 로 옮긴 것.
 * 시트 "엑셀업로드양식", 1~5행 안내, 6행 머리글, 7행부터 데이터. 모든 값은 텍스트.
 * shortcut: 머리글 배경색(필수 주황/선택 연두)은 칠하지 않는다. 홈택스 업로드에는 영향이 없다.
 */
import * as XLSX from 'xlsx';
import { COLUMNS, FIRST_DATA_ROW, HEADER_ROW, SHEET_NAME, TOP_ROWS, type FormType } from './columns.ts';
import type { TaxKind } from './types.ts';

export const hometaxAoa = (kind: TaxKind, rows: string[][], form: FormType): string[][] => {
  const columns = COLUMNS[form][kind];
  const aoa: string[][] = [];
  TOP_ROWS[form][kind].forEach((t, i) => { aoa[i] = [t]; });
  while (aoa.length < HEADER_ROW - 1) aoa.push([]);
  aoa[HEADER_ROW - 1] = columns.map(c => c.header);
  rows.forEach((r, i) => { aoa[FIRST_DATA_ROW - 1 + i] = columns.map((_, c) => r[c] ?? ''); });
  return aoa;
};

export const writeHometaxXlsx = (kind: TaxKind, rows: string[][], form: FormType = 'general'): ArrayBuffer => {
  const ws = XLSX.utils.aoa_to_sheet(hometaxAoa(kind, rows, form));
  // 데이터 칸은 텍스트 서식 (등록번호·일자 앞자리 0 보존)
  Object.keys(ws).forEach(k => { if (!k.startsWith('!')) { const c = ws[k]; if (c.t === 's') c.z = '@'; } });
  ws['!cols'] = COLUMNS[form][kind].map(c => ({ wch: c.width }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, SHEET_NAME);
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
};
