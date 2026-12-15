/** 업체 파일에 적힌 택배사 이름 → 조회 함수(track-parcel)의 택배사. 모르면 null */
export type Carrier = 'cj' | 'lotte' | 'logen' | 'epost' | 'hanjin';
export const carrierOf = (name: string): Carrier | null => {
  const n = String(name ?? '').replace(/\s+/g, '').toUpperCase();
  if (/CJ|대한통운/.test(n)) return 'cj';
  if (/롯데|LOTTE|현대택배/.test(n)) return 'lotte';
  if (/로젠|LOGEN/.test(n)) return 'logen';
  if (/우체국|우편|EPOST/.test(n)) return 'epost';
  if (/한진|HANJIN/.test(n)) return 'hanjin';
  return null;
};
export const PARCEL_STATUSES = ['집하', '배송중', '배송완료', '정보없음'] as const;
export const DIRECT_KINDS = ['직접배송', '물류직접배송', '직접수령'] as const;

/** 택배가 아닌 배송이면 그 종류. 택배사·송장 칸에 '물류직접배송' 같은 글이 있거나 송장번호에 숫자가 없으면 직접 */
export const directKind = (courier: string, tracking: string): string | null => {
  const s = `${courier ?? ''} ${tracking ?? ''}`.replace(/\s+/g, '');
  if (/물류직접/.test(s)) return '물류직접배송';
  if (/수령/.test(s)) return '직접수령';
  if (/직접|퀵|방문/.test(s) || (tracking && !/\d/.test(tracking))) return '직접배송';
  return null;
};

type Row = { order_key: string; courier: string; tracking_no: string; receiver: string; address: string };
const who = (r: Row) => `${r.receiver}|${r.address}`.replace(/\s+/g, '');

/**
 * 주문 KEY → 묶음(박스) 하나. 같은 송장번호는 받는 사람이 여럿이어도 한 묶음 (합포장).
 * 직접배송(송장 칸에 글자)은 받는 사람마다, 송장 대기는 주문마다 한 묶음.
 */
export const parcelGroups = (rows: Row[]) => {
  const out = new Map<string, { id: string; direct: string | null }>();
  for (const r of rows) {
    const kind = directKind(r.courier, r.tracking_no);
    out.set(r.order_key, !r.tracking_no ? { id: `대기:${r.order_key}`, direct: null }
      : kind ? { id: `${kind}:${r.tracking_no}:${who(r)}`, direct: kind }
      : { id: r.tracking_no, direct: null });
  }
  return out;
};
