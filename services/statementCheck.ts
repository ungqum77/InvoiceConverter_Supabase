/**
 * 거래명세서 검수: 업체가 보낸 명세서(AI가 읽은 결과)를 우리 정산 기록(발주 수량·단가표 단가)과 맞춘다.
 * 우리는 세트로 팔고 업체는 낱개로 청구하므로, 제품마다 "업체 품목 × 개수" 구성(parts)으로 환산한다.
 * 금액은 모두 부가세 포함(공급대가)으로 비교한다. 우리 업체공급가도 부가세 포함가다.
 */

export interface Part { item: string; count: number }

export interface StatementLine {
  item: string;       // 품명 + 규격 (명세서에 적힌 그대로)
  qty: number;
  unitPrice: number;  // 명세서 단가 (적힌 그대로, 없으면 0)
  supply: number;     // 공급가액 또는 금액 칸 (없으면 0)
  vat: number;        // 줄 세액 (없으면 0)
  isShipping: boolean;
}

export interface Statement {
  supplier: string;          // 우리 공급처 이름 (목록에서 고름, 못 고르면 '')
  supplierAsWritten: string; // 명세서의 공급자 상호
  date: string;
  lines: StatementLine[];
  docVat: number;            // 문서 전체 세액 (줄마다 세액이 없을 때만 쓴다)
  printedTotal: number | null;
  mapping: { product: string; parts: Part[] }[];
  notes: string;
}

export interface OrderedProduct { id: string; name: string; qty: number; purchase: number; shipping: number }

export const norm = (s: string) => String(s ?? '').replace(/[\s()[\]{}·,.\-_/]/g, '').toLowerCase();

/** "들깨장어탕 500g*2, 장어곰탕 500g" → [{item, count:2}, {item, count:1}] */
export const parseParts = (text: string): Part[] => text.split(/[,\n]/).map(s => s.trim()).filter(Boolean).map(s => {
  const m = s.match(/^(.*?)\s*[*×x]\s*(\d+(?:\.\d+)?)$/);
  return m ? { item: m[1].trim(), count: Number(m[2]) } : { item: s, count: 1 };
});
export const partsText = (parts: Part[]) => parts.map(p => (p.count === 1 ? p.item : `${p.item}*${p.count}`)).join(', ');

const near = (a: number, b: number) => Math.abs(a - b) <= 2;

export interface ItemRow {
  item: string;
  stQty: number | null;    // 명세서 수량 (명세서에 없으면 null)
  orderQty: number;        // 우리 발주를 업체 품목으로 환산한 수량
  unitIncl: number | null; // 부가세 포함 개당 금액
  total: number;           // 부가세 포함 줄 금액
  mathOk: boolean | null;  // 단가 × 수량 = 금액 인지 (단가나 금액이 없으면 null)
  ourUnits: number[];      // 단가표 금액을 이 품목 1개로 환산한 값 (한 품목으로만 된 제품에서만 알 수 있다)
}
export interface ProductRow {
  id: string; name: string; qty: number; parts: Part[];
  ourUnit: number;          // 단가표 금액 (정산 기록의 구매비용 ÷ 수량)
  shipUnit: number;         // 단가표 택배비 (정산 기록의 택배비 ÷ 수량)
  stUnit: number | null;    // 명세서 단가로 구성대로 더한 값 (구성이 없거나 품목을 못 찾으면 null)
  diff: number | null;      // (우리 − 명세서) × 수량
}
export interface SupplierCheck {
  items: ItemRow[];
  products: ProductRow[];
  shipping: { stQty: number; stTotal: number; ours: number };
  stLinesTotal: number;
  printedTotal: number | null;
  ours: number;              // 구매비용 + 택배비
  problems: number;
}

/** 줄마다 세액이 없고 문서 전체 세액만 있으면, 그 비율로 줄 금액에 나눠 붙인다 */
const lineTotals = (st: Statement) => {
  const base = st.lines.map(l => (l.supply || l.unitPrice * l.qty) + l.vat);
  const lineVat = st.lines.reduce((a, l) => a + l.vat, 0);
  const supply = base.reduce((a, b) => a + b, 0);
  const scale = lineVat === 0 && st.docVat > 0 && supply > 0 ? 1 + st.docVat / supply : 1;
  return base.map(b => Math.round(b * scale));
};

export const checkSupplier = (products: OrderedProduct[], partsOf: (p: OrderedProduct) => Part[], statements: Statement[]): SupplierCheck => {
  const items = new Map<string, ItemRow>();
  let stShipQty = 0, stShipTotal = 0, stLinesTotal = 0, printed: number | null = null;
  for (const st of statements) {
    const totals = lineTotals(st);
    st.lines.forEach((l, i) => {
      stLinesTotal += totals[i];
      if (l.isShipping) { stShipQty += l.qty; stShipTotal += totals[i]; return; }
      const k = norm(l.item);
      const row = items.get(k) ?? { item: l.item, stQty: 0, orderQty: 0, unitIncl: null, total: 0, mathOk: null, ourUnits: [] as number[] };
      const amount = l.supply || 0;
      const ok = l.unitPrice > 0 && amount > 0 ? near(l.unitPrice * l.qty, amount) || near(l.unitPrice * l.qty, amount + l.vat) : null;
      row.stQty = (row.stQty ?? 0) + l.qty;
      row.total += totals[i];
      row.unitIncl = row.stQty ? row.total / row.stQty : null;
      row.mathOk = row.mathOk === false || ok === false ? false : ok ?? row.mathOk;
      items.set(k, row);
    });
    if (st.printedTotal != null) printed = (printed ?? 0) + st.printedTotal;
  }

  const productRows = products.map(p => {
    const parts = partsOf(p);
    parts.forEach(part => {
      const k = norm(part.item);
      const row = items.get(k) ?? { item: part.item, stQty: null, orderQty: 0, unitIncl: null, total: 0, mathOk: null, ourUnits: [] as number[] };
      row.orderQty += p.qty * part.count;
      items.set(k, row);
    });
    const ourUnit = p.qty ? p.purchase / p.qty : 0;
    if (parts.length === 1) {
      const row = items.get(norm(parts[0].item))!;
      const u = Math.round(ourUnit / parts[0].count);
      if (!row.ourUnits.includes(u)) row.ourUnits.push(u);
    }
    const units = parts.map(part => items.get(norm(part.item))?.unitIncl);
    const stUnit = parts.length && units.every(u => u != null) ? Math.round(parts.reduce((a, part, i) => a + part.count * units[i]!, 0)) : null;
    return { id: p.id, name: p.name, qty: p.qty, parts, ourUnit, shipUnit: p.qty ? p.shipping / p.qty : 0, stUnit, diff: stUnit == null ? null : Math.round((ourUnit - stUnit) * p.qty) };
  });

  const itemRows = [...items.values()];
  const ours = products.reduce((a, p) => a + p.purchase + p.shipping, 0);
  const problems = itemRows.filter(r => r.stQty !== r.orderQty || r.mathOk === false).length
    + productRows.filter(r => r.stUnit == null || Math.abs(r.ourUnit - r.stUnit) > 1).length
    + (printed != null && !near(printed, stLinesTotal) ? 1 : 0);
  return {
    items: itemRows, products: productRows,
    shipping: { stQty: stShipQty, stTotal: stShipTotal, ours: products.reduce((a, p) => a + p.shipping, 0) },
    stLinesTotal, printedTotal: printed, ours, problems,
  };
};

/**
 * 우리 박스 수. 송장번호가 있으면 서로 다른 송장번호 수 (합포장은 같은 송장번호),
 * 송장번호가 없는 주문은 주문 줄 하나를 한 박스로 추정한다. 주문 KEY 가 없는 옛 기록이 섞이면 명세서 박스 수를 쓴다.
 */
export const countBoxes = (orderKeys: (string | null | undefined)[], trackingOf: Map<string, string>, stBoxes: number) => {
  const keys = orderKeys.filter((k): k is string => !!k);
  if (!keys.length || keys.length < orderKeys.length) return { boxes: stBoxes, orders: null as number | null, how: '명세서 박스 수 (우리 주문 KEY 없음)' };
  const tracked = new Set<string>();
  let untracked = 0;
  for (const k of new Set(keys)) { const t = trackingOf.get(k); if (t) tracked.add(t); else untracked++; }
  const how = !untracked ? '송장번호 기준' : tracked.size ? `송장번호 기준 + 송장 없는 주문 ${untracked}건은 1박스로 추정` : '주문 1건 = 1박스로 추정 (송장번호 없음)';
  return { boxes: tracked.size + untracked, orders: new Set(keys).size, how };
};
