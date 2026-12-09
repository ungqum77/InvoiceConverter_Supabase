/**
 * 송장번호 되돌려 넣기: 업체가 운송장번호를 채운 발주서들 → 원본 주문서.
 * 주문 KEY: 키토 = 상품발주번호, 다온 = 상품주문번호 (각 주문 줄마다 하나뿐인 값).
 * 묶음배송 줄은 KEY 칸에 "A, B" 처럼 여러 개가 들어 있어 나눠서 같은 송장번호를 넣는다.
 */
export const ORDER_KEY_HEADERS = ['상품발주번호', '상품주문번호'];

const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, '');
export const keyText = (v: unknown) => String(v ?? '').trim().replace(/\.0+$/, '');
/** "A, B / C" → ['A','B','C'] */
export const splitKeys = (v: unknown) => keyText(v).split(/[,/\s]+/).map(s => s.trim()).filter(Boolean);

/** 원본 주문서의 KEY 열: 상품발주번호 → 상품주문번호 순서로 찾는다 */
export const findOriginalKeyCol = (headers: unknown[]) => {
  for (const k of ORDER_KEY_HEADERS) { const i = headers.findIndex(h => norm(h) === k); if (i >= 0) return i; }
  return -1;
};

/** 업체 파일의 KEY 열: 원본 KEY 와 가장 많이 맞는 열 (머리글 이름이 출고번호·주문번호 등으로 바뀌어 있어도 찾는다) */
export const pickCourierKeyCol = (rows: unknown[][], originalKeys: Set<string>) => {
  const width = Math.max(0, ...rows.map(r => r?.length ?? 0));
  let best = -1, bestHits = 0;
  for (let c = 0; c < width; c++) {
    let hits = 0;
    for (const r of rows.slice(1)) if (splitKeys(r?.[c]).some(k => originalKeys.has(k))) hits++;
    if (hits > bestHits) { best = c; bestHits = hits; }
  }
  return { col: best, hits: bestHits };
};

export const findHeaderCol = (headers: unknown[], words: string[]) =>
  headers.findIndex(h => words.some(w => norm(h).includes(w)));

export interface TrackingInfo { courier: string; tracking: string; file: string }

/** 여러 업체 파일 → KEY 별 송장. 같은 KEY 에 다른 송장번호가 오면 conflicts 로 따로 알린다 (첫 값을 쓴다) */
export const buildTrackingMap = (files: { name: string; rows: unknown[][]; keyCol: number; courierCol: number; trackingCol: number }[]) => {
  const map = new Map<string, TrackingInfo>();
  const conflicts: { key: string; values: string[] }[] = [];
  const emptyTracking: { file: string; key: string }[] = [];
  for (const f of files) {
    if (f.keyCol < 0 || f.trackingCol < 0) continue;
    for (const r of f.rows.slice(1)) {
      const keys = splitKeys(r?.[f.keyCol]);
      if (!keys.length) continue;
      const tracking = keyText(r?.[f.trackingCol]);
      if (!tracking) { keys.forEach(key => emptyTracking.push({ file: f.name, key })); continue; }
      const courier = f.courierCol >= 0 ? String(r?.[f.courierCol] ?? '').trim() : '';
      for (const key of keys) {
        const prev = map.get(key);
        if (prev && prev.tracking !== tracking) {
          const c = conflicts.find(x => x.key === key);
          if (c) { if (!c.values.includes(tracking)) c.values.push(tracking); } else conflicts.push({ key, values: [prev.tracking, tracking] });
          continue;
        }
        map.set(key, { courier, tracking, file: f.name });
      }
    }
  }
  return { map, conflicts, emptyTracking };
};

/** 원본 KEY 중복 (있으면 송장이 엉뚱하게 들어가므로 진행하지 않는다) */
export const duplicateKeys = (keys: string[]) => {
  const seen = new Set<string>(), dup = new Set<string>();
  keys.forEach(k => { if (!k) return; if (seen.has(k)) dup.add(k); seen.add(k); });
  return [...dup];
};
