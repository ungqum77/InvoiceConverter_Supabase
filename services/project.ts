/**
 * 키토 / 다온 프로젝트 구분 — 판별은 이 파일의 classifyProject 한 곳에서만 한다.
 *   키토(K2):   SUP-0001-P0059 처럼 'SUP-' 로 시작
 *   다온(결사대): P263-DEFAULT, P532-001 처럼 'P숫자-옵션'
 *   그 밖:      미분류 (추측해서 넣지 않는다)
 */
export type Project = 'KITO' | 'DAON' | 'UNKNOWN';

export const PROJECT_LABEL: Record<Project, string> = { KITO: '키토', DAON: '다온', UNKNOWN: '미분류' };

export const classifyProject = (sku: unknown): Project => {
  const s = String(sku ?? '').trim().toUpperCase();
  if (s.startsWith('SUP-')) return 'KITO';
  if (/^P\d+-.+/.test(s)) return 'DAON';
  return 'UNKNOWN';
};

/** 한 파일 안의 SKU 들을 프로젝트별로 나눈다. 키토와 다온이 함께 있으면 mixed. */
export const summarizeProjects = (skus: unknown[]) => {
  const unknown = new Map<string, number>();
  let kito = 0, daon = 0;
  for (const raw of skus) {
    const p = classifyProject(raw);
    if (p === 'KITO') kito++;
    else if (p === 'DAON') daon++;
    else {
      const key = String(raw ?? '').trim() || '(SKU 칸이 비어 있음)';
      unknown.set(key, (unknown.get(key) ?? 0) + 1);
    }
  }
  const project: Project = kito && !daon ? 'KITO' : daon && !kito ? 'DAON' : 'UNKNOWN';
  return { kito, daon, mixed: kito > 0 && daon > 0, project, unknown: Array.from(unknown.entries()) };
};

/**
 * 정산 공급처 이력 한 줄: effectiveFrom(YYYY-MM-DD) 부터 이 공급처에 돈을 준다.
 * 업체별 발주서 파일은 이와 상관없이 제품의 공급처·송장 양식으로 만든다.
 * (키토 계란: 파일은 희만농장, 17회부터 정산은 창원시축산농협)
 */
export interface SupplierHistoryEntry {
  id?: string;
  sku: string;
  supplierName: string;
  supplierId?: string;
  effectiveFrom: string; // YYYY-MM-DD
}

/**
 * 그 날짜에 적용되는 정산 공급처 이력. 이력이 없거나 날짜가 첫 이력보다 앞서면 undefined
 * (그때는 제품에 저장된 공급처를 쓴다).
 */
export const supplierOn = (history: SupplierHistoryEntry[], sku: string, date: string) => {
  const key = String(sku).trim().toUpperCase();
  return history
    .filter(h => h.sku.trim().toUpperCase() === key && h.effectiveFrom <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
};
