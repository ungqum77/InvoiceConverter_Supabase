/* 06_Hometax_Denglu/src/lib/hometax 에서 가져온 홈택스 일괄발급 양식 로직. 고칠 때는 원본과 같이 고친다. */
/**
 * 품목을 계산서 행으로 배치 (명세 5.1~5.2): 한 행 = 1건, 품목 4개씩.
 * 건수가 100건 이하면 일반 양식(파일 1개), 100건을 넘으면 홈택스 대량 양식(101~1000건, 공급자 열 없음).
 * 1000건을 넘으면 대량 양식 파일을 고르게 나눈다(각 파일 101건 이상이 되도록).
 */
import { truncateBytes } from "./bytes.ts";
import { formatMoney, formatQuantity } from "./calc.ts";
import {
  COLUMN_COUNT,
  LIMITS,
  MAX_BULK_INVOICES_PER_FILE,
  MAX_GENERAL_INVOICES,
  MAX_ITEMS_PER_INVOICE,
  SUPPLIER_COL_COUNT,
  SUPPLIER_COL_START,
  TYPE_CODE,
  type FormType,
} from "./columns.ts";
import { digitsOnly } from "./bytes.ts";
import type { ConvertOptions, Item, Party, TaxKind } from "./types.ts";

export interface BuildResult {
  kind: TaxKind;
  /** general: 일반 양식(1~100건) / bulk: 대량 양식(101~1000건, 공급자 열 없음) */
  form: FormType;
  /** 파일별 행 목록. 각 행은 열 순서대로의 문자열 배열 (빈 값은 "") */
  files: string[][][];
  itemCount: number;
  invoiceCount: number;
  supplyTotal: number;
  taxTotal: number;
  /** 길이 제한으로 잘린 항목 이름 */
  truncated: string[];
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** n개를 최대 size개씩, 가능한 한 고르게 나눈다 (예: 1050 → 525 + 525) */
export function splitEvenly<T>(list: T[], size: number): T[][] {
  if (list.length === 0) return [];
  const parts = Math.ceil(list.length / size);
  const base = Math.floor(list.length / parts);
  let extra = list.length % parts;
  const out: T[][] = [];
  let i = 0;
  for (let p = 0; p < parts; p++) {
    const n = base + (extra-- > 0 ? 1 : 0);
    out.push(list.slice(i, i + n));
    i += n;
  }
  return out;
}

/** "2026-11-23" / "20261123" → "20261123" (형식이 틀리면 null) */
export function normalizeDate(value: string): string | null {
  const d = digitsOnly(value);
  if (d.length !== 8) return null;
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(4, 6));
  const day = Number(d.slice(6, 8));
  const date = new Date(Date.UTC(y, m - 1, day));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== day) return null;
  return d;
}

/** 단가 열에 넣을 값 */
function unitPriceCell(item: Item, mode: ConvertOptions["unitPriceMode"]): string {
  const bySupply = item.qty ? formatQuantity(item.supply / item.qty) : "";
  if (item.kind === "taxable") {
    if (mode === "input") return item.unitPrice !== null ? formatQuantity(item.unitPrice) : bySupply;
    return bySupply;
  }
  return item.unitPrice !== null ? formatQuantity(item.unitPrice) : bySupply;
}

export function buildRows(
  kind: TaxKind,
  supplier: Party,
  buyer: Party,
  allItems: Item[],
  opts: ConvertOptions,
): BuildResult {
  const items = allItems.filter((i) => i.kind === kind);
  const truncated = new Set<string>();
  const cut = (value: string, max: number, label: string) => {
    const r = truncateBytes((value ?? "").trim(), max);
    if (r.truncated) truncated.add(label);
    return r.value;
  };

  const date = normalizeDate(opts.issueDate) ?? "";
  const day = date.slice(6, 8);
  const emailMax = LIMITS.email[kind];

  const supplierCells = [
    cut(digitsOnly(supplier.bizNo), LIMITS.supplierBizNo, "공급자 등록번호"),
    cut(digitsOnly(supplier.subNo), LIMITS.subNo, "공급자 종사업장번호"),
    cut(supplier.name, LIMITS.name, "공급자 상호"),
    cut(supplier.ceo, LIMITS.ceo, "공급자 성명"),
    cut(supplier.address, LIMITS.address, "공급자 사업장주소"),
    cut(supplier.bizType, LIMITS.bizType, "공급자 업태"),
    cut(supplier.bizItem, LIMITS.bizItem, "공급자 종목"),
    cut(supplier.email1, emailMax, "공급자 이메일"),
  ];
  const buyerCells = [
    cut(digitsOnly(buyer.bizNo), LIMITS.buyerBizNo, "공급받는자 등록번호"),
    cut(digitsOnly(buyer.subNo), LIMITS.subNo, "공급받는자 종사업장번호"),
    cut(buyer.name, LIMITS.name, "공급받는자 상호"),
    cut(buyer.ceo, LIMITS.ceo, "공급받는자 성명"),
    cut(buyer.address, LIMITS.address, "공급받는자 사업장주소"),
    cut(buyer.bizType, LIMITS.bizType, "공급받는자 업태"),
    cut(buyer.bizItem, LIMITS.bizItem, "공급받는자 종목"),
    cut(buyer.email1, emailMax, "공급받는자 이메일1"),
    cut(buyer.email2, emailMax, "공급받는자 이메일2"),
  ];
  const note = cut(opts.note, LIMITS.note, "비고");

  const itemCells = (item: Item | undefined): string[] => {
    const width = kind === "taxable" ? 8 : 7;
    if (!item) return Array(width).fill("");
    const cells = [
      day,
      cut(item.name, LIMITS.itemName, `품목명(${item.index}번)`),
      cut(item.spec, LIMITS.spec, `규격(${item.index}번)`),
      formatQuantity(item.qty),
      unitPriceCell(item, opts.unitPriceMode),
      formatMoney(item.supply),
    ];
    if (kind === "taxable") cells.push(formatMoney(item.tax));
    cells.push(cut(item.note, LIMITS.itemNote, `품목비고(${item.index}번)`));
    return cells;
  };

  const rows = chunk(items, MAX_ITEMS_PER_INVOICE).map((group) => {
    const supplySum = group.reduce((s, i) => s + i.supply, 0);
    const taxSum = group.reduce((s, i) => s + i.tax, 0);
    const sums = kind === "taxable" ? [formatMoney(supplySum), formatMoney(taxSum)] : [formatMoney(supplySum)];
    const slots = [0, 1, 2, 3].flatMap((k) => itemCells(group[k]));
    const row = [TYPE_CODE[kind], date, ...supplierCells, ...buyerCells, ...sums, note, ...slots, "", "", "", "", opts.receiptType];
    if (row.length !== COLUMN_COUNT.general[kind]) {
      throw new Error(`열 개수 오류: ${kind} ${row.length}`);
    }
    return row;
  });

  const form: FormType = rows.length > MAX_GENERAL_INVOICES ? "bulk" : "general";
  const outRows =
    form === "bulk"
      ? rows.map((r) => [...r.slice(0, SUPPLIER_COL_START), ...r.slice(SUPPLIER_COL_START + SUPPLIER_COL_COUNT)])
      : rows;
  if (outRows[0] && outRows[0].length !== COLUMN_COUNT[form][kind]) {
    throw new Error(`열 개수 오류: ${form} ${kind} ${outRows[0].length}`);
  }

  return {
    kind,
    form,
    files: form === "bulk" ? splitEvenly(outRows, MAX_BULK_INVOICES_PER_FILE) : outRows.length ? [outRows] : [],
    itemCount: items.length,
    invoiceCount: rows.length,
    supplyTotal: items.reduce((s, i) => s + i.supply, 0),
    taxTotal: items.reduce((s, i) => s + i.tax, 0),
    truncated: [...truncated],
  };
}
