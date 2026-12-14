import { useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';

/** 명세서 파일 → 서버 함수 read-statement 에 보낼 내용. 엑셀은 시트별 CSV 글자, 이미지·PDF 는 base64 */
export const statementFileBody = async (f: File) => {
  if (/\.(xlsx|xls|csv)$/i.test(f.name)) {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    return { text: wb.SheetNames.map(n => `## ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`).join('\n\n') };
  }
  const data = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });
  return { mediaType: f.type || 'application/pdf', data };
};

export const STATEMENT_ACCEPT = '.xlsx,.xls,.csv,.pdf,image/png,image/jpeg,image/webp';

/** 캡처한 화면을 Ctrl+V 로 붙여넣으면 이미지 파일로 넘긴다 (글자 붙여넣기는 그대로 둔다) */
export const usePastedImages = (onFiles: (files: File[]) => void) => {
  const ref = useRef(onFiles);
  ref.current = onFiles;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const time = new Date().toTimeString().slice(0, 8);
      const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'))
        .map((f, i) => new File([f], `붙여넣은 캡처 ${time}${i ? `-${i + 1}` : ''}.${f.type.split('/')[1] || 'png'}`, { type: f.type }));
      if (!images.length) return;
      e.preventDefault();
      ref.current(images);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
};
