/** 업체 파일에 적힌 택배사 이름 → 조회 함수(track-parcel)의 택배사. 모르면 null */
export type Carrier = 'cj' | 'lotte' | 'logen' | 'epost';
export const carrierOf = (name: string): Carrier | null => {
  const n = String(name ?? '').replace(/\s+/g, '').toUpperCase();
  if (/CJ|대한통운/.test(n)) return 'cj';
  if (/롯데|LOTTE|현대택배/.test(n)) return 'lotte';
  if (/로젠|LOGEN/.test(n)) return 'logen';
  if (/우체국|우편|EPOST/.test(n)) return 'epost';
  return null;
};
export const PARCEL_STATUSES = ['집하', '배송중', '배송완료', '정보없음'] as const;
