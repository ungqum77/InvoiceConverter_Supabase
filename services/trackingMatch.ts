/**
 * 택배사, 송장번호 입력하기: 업체가 운송장번호를 채운 발주서들 → 원본 주문서.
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

/** 주문서 머리글에서 보낸 택배 정보 열을 찾는다 (없으면 -1) */
export const shipmentCols = (headers: unknown[]) => {
  const h = headers.map(x => String(x ?? ''));
  const find = (re: RegExp, not?: RegExp) => h.findIndex(x => re.test(x) && !(not && not.test(x)));
  return {
    key: findOriginalKeyCol(h),
    courier: find(/택배사/),
    tracking: find(/운송장|송장번호/),
    receiver: find(/수령인|수령자|수취인|받는/, /전화|연락|휴대|주소|우편/),
    address: find(/주소|배송지/, /우편|메일/),
    product: find(/상품명|제품명/),
    option: find(/옵션/),
    qty: find(/수량/),
  };
};
export type ShipmentCols = ReturnType<typeof shipmentCols>;

/** 주문서 한 줄 → 보낸 택배 한 건. 송장번호가 아직 없으면 tracking 은 '' */
export const shipmentOf = (row: unknown[], c: ShipmentCols, key: string, tracking = '', courier = '') => {
  const cell = (i: number) => (i >= 0 ? String(row?.[i] ?? '').trim() : '');
  return {
    order_key: key, tracking_no: tracking || keyText(row?.[c.tracking] ?? ''), courier: courier || cell(c.courier),
    receiver: cell(c.receiver), address: cell(c.address),
    product: [cell(c.product), cell(c.option)].filter(Boolean).join(' / '), qty: Math.round(Number(cell(c.qty).replace(/[^\d.]/g, ''))) || null,
  };
};

/** 주문서 → 보낸 택배 목록 (송장이 없는 줄은 tracking_no ''). 합포장으로 KEY 가 여러 개 적힌 칸은 KEY 마다 한 건 */
export const shipmentsFromSheet = (aoa: unknown[][]) => {
  const c = shipmentCols(aoa[0] ?? []);
  if (c.key < 0) return { rows: [], keyHeader: '', error: '주문 KEY 열(상품발주번호·상품주문번호)을 찾지 못했습니다.' };
  const rows = aoa.slice(1).flatMap(r => splitKeys(r?.[c.key]).map(k => shipmentOf(r, c, k)));
  return { rows, keyHeader: String(aoa[0][c.key]) };
};

/**
 * 새로 올린 주문서와 저장된 송장 합치기: 파일에 송장이 없으면 저장된 송장을 지키고,
 * 저장된 송장이 파일 값으로 바뀌는 주문은 changed 로 알린다 (덮어쓰기 전에 묻기).
 */
export const mergeWithSaved = <R extends { order_key: string; courier: string; tracking_no: string }>(rows: R[], saved: Map<string, { courier: string; tracking: string }>) => {
  const changed: string[] = [];
  const out = rows.map(r => {
    const s = saved.get(r.order_key);
    if (!s?.tracking) return r;
    if (!r.tracking_no) return { ...r, tracking_no: s.tracking, courier: r.courier || s.courier };
    if (r.tracking_no !== s.tracking) changed.push(r.order_key);
    return r;
  });
  return { rows: out, changed };
};

/**
 * 원본 주문서에 송장을 채울 칸 목록. 택배사·운송장 열이 없으면 맨 뒤에 붙인다.
 * KEY 칸에 여러 KEY 가 있으면 처음 찾은 송장을 쓴다. 찾지 못한 줄은 그대로 둔다.
 */
export const trackingWrites = (aoa: unknown[][], keyHeader: string, lookup: (key: string) => { courier: string; tracking: string } | undefined) => {
  const head = (aoa[0] ?? []).map(h => String(h ?? ''));
  let keyCol = findOriginalKeyCol(head);
  if (keyCol < 0) keyCol = head.findIndex(h => norm(h) === norm(keyHeader));
  if (keyCol < 0) return { writes: [], filled: 0, error: `KEY 열(${keyHeader})을 찾지 못했습니다.` };
  const width = Math.max(head.length, ...aoa.map(r => r?.length ?? 0));
  const writes: { c: number; r: number; v: string }[] = [];
  let cCol = head.findIndex(h => h.includes('택배사'));
  let tCol = head.findIndex(h => h.includes('운송장') || h.includes('송장번호'));
  if (cCol < 0) { cCol = width; writes.push({ c: cCol, r: 0, v: '택배사' }); }
  if (tCol < 0) { tCol = Math.max(width, cCol + 1); writes.push({ c: tCol, r: 0, v: '운송장번호' }); }
  let filled = 0;
  aoa.slice(1).forEach((row, i) => {
    const hit = splitKeys(row?.[keyCol]).map(lookup).find(x => x?.tracking);
    if (!hit) return;
    writes.push({ c: cCol, r: i + 1, v: hit.courier }, { c: tCol, r: i + 1, v: hit.tracking });
    filled++;
  });
  return { writes, filled };
};

/**
 * 새 주문서를 원본으로 보관할지. 예전 파일의 일부만 담은 파일(업체별 송장 정리 등)은 보관하지 않고,
 * 예전 파일 주문의 절반 넘게 담으면 같은 회차의 새 버전으로 보고 그 파일을 바꾼다.
 */
export const fileReplacePlan = <F extends { order_keys: string[] }>(newKeys: string[], old: F[]) => {
  const keys = new Set(newKeys);
  const overlap = (f: F) => f.order_keys.filter(k => keys.has(k)).length;
  const replace = old.filter(f => overlap(f) * 2 > f.order_keys.length);
  if (replace.length) return { kind: 'replaced' as const, replace };
  const known = new Set(old.flatMap(f => f.order_keys));
  if (keys.size && [...keys].every(k => known.has(k))) return { kind: 'partial' as const, replace: [] as F[] };
  return { kind: 'kept' as const, replace: [] as F[] };
};
