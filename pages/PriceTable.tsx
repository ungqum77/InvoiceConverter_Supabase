import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Upload, History, AlertTriangle, X, Trash2, RefreshCw } from 'lucide-react';
import { Button } from '../components/Button';
import { Product, Supplier } from '../types';
import {
  fetchProducts, fetchSuppliers, updateProduct, getSchemaSupport,
  fetchSupplierHistory, saveSupplierHistory, deleteSupplierHistory,
} from '../services/dbService';
import { classifyProject, Project, PROJECT_LABEL, SupplierHistoryEntry } from '../services/project';
import {
  parsePriceTable, diffPriceTable, buildPriceTableAoa, unitProfit, priceIssues,
  PriceChange, PriceField, FIELD_LABEL, DEFAULT_APPLY, PriceRow, META_FIELDS, compareSortValues, SortValue,
} from '../services/priceTable';
import { COOP_GROUPS } from '../services/report';

/**
 * 단가표 (관리자 전용)
 * 제품 테이블의 판매가·업체공급가·택배비·공급처·과세와 단가표 항목을 한 화면에서 고친다.
 * 이미 저장된 정산 기록은 당시 단가를 따로 갖고 있어서 여기서 고쳐도 바뀌지 않는다.
 */
type ProjectFilter = 'ALL' | Project;

/** 열 제목 → 정렬 값. 값이 없는 열(확인·이력)은 정렬하지 않는다 */
const COLUMNS: [string, ((p: Product) => SortValue)?][] = [
  ['프로젝트', p => PROJECT_LABEL[classifyProject(p.sku)]], ['SKU', p => p.sku], ['제품명', p => p.name],
  ['규격·옵션', p => p.spec], ['카테고리', p => p.category], ['과세', p => (p.vatType === 'exempt' ? '면세' : '과세')],
  ['공급처', p => p.supplierName], ['판매가', p => p.salesPrice], ['업체공급가', p => p.purchaseCost], ['택배비', p => p.shippingCost],
  ['개당 수익', p => unitProfit(p)], ['수익률', p => { const u = unitProfit(p); return u !== undefined && p.salesPrice ? u / p.salesPrice : undefined; }],
  ['상대 SKU', p => p.counterpartSku], ['비고', p => p.note], ['축협 품목군', p => p.coopGroup],
  ['라면 봉수', p => p.ramenPacks], ['백마진(1개당)', p => p.backMargin], ['확인'], [''],
];

const won = (n?: number) => (n === undefined ? '' : n.toLocaleString('ko-KR'));
const today = () => new Date().toISOString().slice(0, 10);

export const PriceTable: React.FC = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [history, setHistory] = useState<SupplierHistoryEntry[]>([]);
  const [metaReady, setMetaReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState<ProjectFilter>('ALL');
  const [query, setQuery] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [sort, setSort] = useState({ col: 'SKU', desc: false });
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ fileName: string; changes: PriceChange[]; missing: PriceRow[] } | null>(null);
  const [apply, setApply] = useState<Record<PriceField, boolean>>(DEFAULT_APPLY);
  const [applying, setApplying] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      const schema = await getSchemaSupport(true);
      setMetaReady(schema.productMeta);
      const [p, s, h] = await Promise.all([
        fetchProducts(), fetchSuppliers().catch(() => []),
        schema.productMeta ? fetchSupplierHistory() : Promise.resolve([]),
      ]);
      setProducts(p); setSuppliers(s); setHistory(h);
    } catch (e: any) {
      alert('불러오기 실패: ' + e.message);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products
      .filter(p => project === 'ALL' || classifyProject(p.sku) === project)
      .filter(p => !q || p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || (p.supplierName || '').toLowerCase().includes(q))
      .filter(p => !onlyIssues || priceIssues(p).length > 0)
      .sort((a, b) => {
        const get = COLUMNS.find(c => c[0] === sort.col)![1]!;
        return compareSortValues(get(a), get(b), sort.desc) || compareSortValues(a.sku, b.sku);
      });
  }, [products, project, query, onlyIssues, sort]);

  const counts = useMemo(() => {
    const c = { KITO: 0, DAON: 0, UNKNOWN: 0, issues: 0 };
    products.forEach(p => { c[classifyProject(p.sku)]++; if (priceIssues(p).length) c.issues++; });
    return c;
  }, [products]);

  /** 한 칸 저장. 값이 그대로면 아무것도 하지 않는다. */
  const saveField = async (p: Product, patch: Partial<Product>) => {
    const changed = (Object.keys(patch) as (keyof Product)[]).some(k => (p[k] ?? '') !== (patch[k] ?? ''));
    if (!changed) return;
    try {
      const saved = await updateProduct(p.id, patch);
      setProducts(list => list.map(x => (x.id === p.id ? saved : x)));
    } catch (e: any) { alert(`${p.sku} 저장 실패: ${e.message}`); }
  };

  const supplierPatch = (name: string): Partial<Product> => {
    const s = suppliers.find(x => x.name.trim() === name.trim());
    return { supplierName: name.trim(), supplierId: s?.id ?? '' };
  };

  const download = () => {
    const label = project === 'ALL' ? '전체' : PROJECT_LABEL[project];
    const title = `${label} 단가표 — ${today()} 기준`;
    const ws = XLSX.utils.aoa_to_sheet(buildPriceTableAoa(rows, title));
    ws['!cols'] = [16, 6, 40, 16, 12, 6, 14, 11, 11, 9, 11, 7, 11, 16, 30, 12, 8, 24].map(wch => ({ wch }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '단가표');
    XLSX.writeFile(wb, `단가표_${label}_${today()}.xlsx`);
  };

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    file.arrayBuffer().then(buf => {
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets['단가표'] ?? wb.Sheets[wb.SheetNames[0]];
      const { rows: parsed, error } = parsePriceTable(XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }) as unknown[][]);
      if (error) { alert(error); return; }
      const d = diffPriceTable(parsed, products);
      setApply(DEFAULT_APPLY);
      setUpload({ fileName: file.name, ...d });
    }).catch(err => alert('엑셀을 읽지 못했습니다: ' + err.message));
  };

  const selectedChanges = upload ? upload.changes.filter(c => apply[c.field] && (metaReady || !META_FIELDS.includes(c.field))) : [];

  const applyUpload = async () => {
    if (!upload) return;
    setApplying(true);
    const byProduct = new Map<string, { p: Product; patch: Partial<Product> }>();
    selectedChanges.forEach(c => {
      const entry = byProduct.get(c.product.id) ?? { p: c.product, patch: {} };
      Object.assign(entry.patch, c.field === 'supplierName' ? supplierPatch(String(c.to)) : { [c.field]: c.to });
      byProduct.set(c.product.id, entry);
    });
    const failed: string[] = [];
    for (const { p, patch } of byProduct.values()) {
      try {
        const saved = await updateProduct(p.id, patch);
        setProducts(list => list.map(x => (x.id === p.id ? saved : x)));
      } catch (e: any) { failed.push(`${p.sku}: ${e.message}`); }
    }
    setApplying(false);
    setUpload(null);
    alert(`${byProduct.size - failed.length}개 제품을 고쳤습니다.` + (failed.length ? `\n\n실패 ${failed.length}건\n${failed.slice(0, 5).join('\n')}` : ''));
  };

  const fieldCounts = useMemo(() => {
    const c: Partial<Record<PriceField, number>> = {};
    upload?.changes.forEach(ch => { c[ch.field] = (c[ch.field] ?? 0) + 1; });
    return c;
  }, [upload]);

  const cell = 'px-2 py-1.5 border-b border-slate-100';
  const input = 'w-full bg-transparent px-1 py-0.5 rounded border border-transparent hover:border-slate-200 focus:border-primary focus:bg-white outline-none';

  return (
    <div className="px-4 py-8 min-h-screen">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">단가표</h1>
          <p className="text-sm text-slate-500 mt-1">
            고친 단가는 그 뒤에 처리하는 발주서부터 적용됩니다. 이미 저장된 정산은 당시 단가를 그대로 갖고 있습니다.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={load}>새로고침</Button>
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={download} disabled={!rows.length}>엑셀 내려받기</Button>
          <Button size="sm" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()}>엑셀 올리기</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={onUpload} />
        </div>
      </div>

      {!metaReady && !loading && (
        <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
          단가표 항목(규격·카테고리·비고)과 공급처 이력은 DB 마이그레이션(<code>migration-stage1-pricetable.sql</code>) 적용 후에 쓸 수 있습니다.
          판매가·업체공급가·택배비·공급처·과세는 지금도 고칠 수 있습니다.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {(['ALL', 'KITO', 'DAON', 'UNKNOWN'] as ProjectFilter[]).map(f => (
          <button key={f} onClick={() => setProject(f)}
            className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${project === f ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            {f === 'ALL' ? `전체 ${products.length}` : `${PROJECT_LABEL[f]} ${counts[f]}`}
          </button>
        ))}
        <label className="flex items-center gap-1.5 text-sm text-slate-600 ml-2">
          <input type="checkbox" checked={onlyIssues} onChange={e => setOnlyIssues(e.target.checked)} />
          단가 확인 필요만 ({counts.issues})
        </label>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="SKU·제품명·공급처 검색"
          className="ml-auto w-64 px-3 py-1.5 rounded-lg border border-slate-200 text-sm" />
      </div>

      <datalist id="supplier-names">{suppliers.map(s => <option key={s.id} value={s.name} />)}</datalist>
      <datalist id="coop-groups">{COOP_GROUPS.map(g => <option key={g} value={g} />)}</datalist>

      <div className="overflow-auto max-h-[calc(100vh-12rem)] bg-white rounded-xl border border-slate-200">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500 sticky top-0 z-10">
            <tr>
              {COLUMNS.map(([h, get]) =>
                <th key={h} className="px-2 py-2 text-left font-bold whitespace-nowrap"
                  aria-sort={sort.col === h ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                  {get
                    ? <button type="button" className={`hover:text-primary ${sort.col === h ? 'text-primary' : ''}`} title="눌러서 정렬"
                        onClick={() => setSort(s => ({ col: h, desc: s.col === h && !s.desc }))}>
                        {h}{sort.col === h ? (sort.desc ? ' ▼' : ' ▲') : ''}
                      </button>
                    : h}
                </th>)}
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={19} className="p-8 text-center text-slate-400">불러오는 중…</td></tr>}
            {!loading && rows.map(p => {
              const issues = priceIssues(p);
              const profit = unitProfit(p);
              const skuHistory = history.filter(h => h.sku === p.sku);
              const text = (f: 'spec' | 'category' | 'counterpartSku' | 'note', w: string) => (
                <td className={`${cell} ${w}`}>
                  <input className={input} defaultValue={p[f] ?? ''} disabled={!metaReady}
                    onBlur={e => saveField(p, { [f]: e.target.value.trim() })} />
                </td>
              );
              const money = (f: 'salesPrice' | 'purchaseCost' | 'shippingCost') => (
                <td className={`${cell} min-w-[96px]`}>
                  <input className={`${input} text-right`} defaultValue={p[f] || ''} inputMode="numeric"
                    onBlur={e => {
                      const n = Math.round(Number(e.target.value.replace(/[,\s]/g, '')) || 0);
                      saveField(p, { [f]: n });
                    }} />
                </td>
              );
              return (
                <React.Fragment key={p.id}>
                  <tr className={issues.length ? 'bg-amber-50/60' : ''}>
                    <td className={cell}>{PROJECT_LABEL[classifyProject(p.sku)]}</td>
                    <td className={`${cell} font-mono whitespace-nowrap`}>{p.sku}</td>
                    <td className={`${cell} min-w-[220px]`}>
                      <input className={input} defaultValue={p.name} onBlur={e => e.target.value.trim() && saveField(p, { name: e.target.value.trim() })} />
                    </td>
                    {text('spec', 'min-w-[100px]')}
                    {text('category', 'min-w-[80px]')}
                    <td className={cell}>
                      <select className={input} value={p.vatType ?? 'taxable'} onChange={e => saveField(p, { vatType: e.target.value as any })}>
                        <option value="taxable">과세</option><option value="exempt">면세</option>
                      </select>
                    </td>
                    <td className={`${cell} min-w-[120px]`}>
                      <input className={input} list="supplier-names" defaultValue={p.supplierName}
                        onBlur={e => saveField(p, supplierPatch(e.target.value))} />
                    </td>
                    {money('salesPrice')}
                    {money('purchaseCost')}
                    {money('shippingCost')}
                    <td className={`${cell} text-right`}>{won(profit)}</td>
                    <td className={`${cell} text-right`}>{profit !== undefined && p.salesPrice ? `${((profit / p.salesPrice) * 100).toFixed(1)}%` : ''}</td>
                    {text('counterpartSku', 'min-w-[110px]')}
                    {text('note', 'min-w-[160px]')}
                    <td className={`${cell} min-w-[90px]`}>
                      <input className={input} list="coop-groups" defaultValue={p.coopGroup ?? ''} disabled={!metaReady}
                        onBlur={e => saveField(p, { coopGroup: e.target.value.trim() })} />
                    </td>
                    <td className={`${cell} w-16`}>
                      <input className={`${input} text-right`} defaultValue={p.ramenPacks ?? ''} inputMode="numeric" disabled={!metaReady} title="봉지라면 봉 수 (40봉 = 1박스)"
                        onBlur={e => {
                          const t = e.target.value.replace(/[,\s]/g, '');
                          // 빈 칸은 '' 로 넘겨야 DB 에서 null 로 지워진다
                          saveField(p, { ramenPacks: (Math.round(Number(t)) || '') as any });
                        }} />
                    </td>
                    <td className={`${cell} w-20`}>
                      <input className={`${input} text-right`} defaultValue={p.backMargin || ''} inputMode="numeric" disabled={!metaReady} title="산 사람에게 돌려주는 1개당 금액 (3.3% 원천세 포함 전액)"
                        onBlur={e => saveField(p, { backMargin: (Math.round(Number(e.target.value.replace(/[,\s]/g, ''))) || '') as any })} />
                    </td>
                    <td className={`${cell} text-amber-700 whitespace-nowrap`}>{issues.join(', ')}</td>
                    <td className={cell}>
                      <button disabled={!metaReady} onClick={() => setOpenHistory(openHistory === p.sku ? null : p.sku)}
                        className="flex items-center gap-1 text-slate-500 hover:text-primary disabled:opacity-30" title="정산 공급처 이력">
                        <History size={14} />{skuHistory.length || ''}
                      </button>
                    </td>
                  </tr>
                  {openHistory === p.sku && (
                    <tr><td colSpan={19} className="bg-slate-50 px-4 py-3 border-b border-slate-200">
                      <HistoryEditor sku={p.sku} entries={skuHistory} suppliers={suppliers}
                        onSaved={h => setHistory(list => [...list.filter(x => !(x.sku === h.sku && x.effectiveFrom === h.effectiveFrom)), h])}
                        onDeleted={id => setHistory(list => list.filter(x => x.id !== id))} />
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {upload && (
        <div className="fixed inset-0 z-[200] bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b">
              <h2 className="font-bold">엑셀과 DB 비교 — {upload.fileName}</h2>
              <button onClick={() => setUpload(null)}><X size={18} /></button>
            </div>
            <div className="p-4 overflow-y-auto space-y-4 text-sm">
              <p className="text-slate-600">엑셀에 값이 있고 DB 와 다른 칸만 보입니다. 반영할 항목을 고르세요. 엑셀의 빈 칸은 바꾸지 않습니다.</p>
              <div className="flex flex-wrap gap-3">
                {(Object.keys(FIELD_LABEL) as PriceField[]).map(f => (
                  <label key={f} className={`flex items-center gap-1.5 ${fieldCounts[f] ? '' : 'opacity-40'}`}>
                    <input type="checkbox" checked={apply[f]} disabled={!fieldCounts[f]}
                      onChange={e => setApply(a => ({ ...a, [f]: e.target.checked }))} />
                    {FIELD_LABEL[f]} ({fieldCounts[f] ?? 0})
                  </label>
                ))}
              </div>
              {upload.missing.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                  <div className="flex items-center gap-1.5 font-bold mb-1"><AlertTriangle size={14} /> DB 에 없는 SKU {upload.missing.length}개 — 반영하지 않습니다 (제품 관리에서 송장 양식과 함께 등록)</div>
                  <div className="font-mono text-xs">{upload.missing.map(m => m.sku).join(', ')}</div>
                </div>
              )}
              <table className="w-full text-xs">
                <thead className="text-slate-500"><tr>
                  <th className="text-left p-1">SKU</th><th className="text-left p-1">제품명</th><th className="text-left p-1">항목</th>
                  <th className="text-right p-1">지금 DB</th><th className="text-right p-1">엑셀</th>
                </tr></thead>
                <tbody>
                  {upload.changes.map((c, i) => (
                    <tr key={i} className={apply[c.field] ? '' : 'opacity-35'}>
                      <td className="p-1 font-mono">{c.product.sku}</td>
                      <td className="p-1 truncate max-w-[220px]">{c.product.name}</td>
                      <td className="p-1">{FIELD_LABEL[c.field]}</td>
                      <td className="p-1 text-right">{fmt(c.field, c.from)}</td>
                      <td className="p-1 text-right font-bold">{fmt(c.field, c.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="p-4 border-t flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setUpload(null)}>취소</Button>
              <Button onClick={applyUpload} isLoading={applying} disabled={!selectedChanges.length}>
                {selectedChanges.length}칸 반영
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const fmt = (f: PriceField, v: unknown) => {
  if (v === undefined || v === null || v === '') return '—';
  if (f === 'vatType') return v === 'exempt' ? '면세' : '과세';
  if (typeof v === 'number') return v.toLocaleString('ko-KR');
  return String(v);
};

/** 한 SKU 의 정산 공급처 이력: 날짜부터 이 공급처에 돈을 준다 (발주서 파일은 제품 공급처·양식 그대로) */
const HistoryEditor: React.FC<{
  sku: string; entries: SupplierHistoryEntry[]; suppliers: Supplier[];
  onSaved: (h: SupplierHistoryEntry) => void; onDeleted: (id: string) => void;
}> = ({ sku, entries, suppliers, onSaved, onDeleted }) => {
  const [from, setFrom] = useState(today());
  const [supplier, setSupplier] = useState('');

  const add = async () => {
    if (!supplier.trim()) { alert('공급처를 입력하세요.'); return; }
    try {
      onSaved(await saveSupplierHistory({
        sku, effectiveFrom: from, supplierName: supplier.trim(),
        supplierId: suppliers.find(s => s.name === supplier.trim())?.id,
      }));
      setSupplier('');
    } catch (e: any) { alert('저장 실패: ' + e.message); }
  };

  return (
    <div className="text-xs space-y-2">
      <div className="font-bold text-slate-700">{sku} 정산 공급처 이력 — 회차 날짜가 시작일 이후면 정산·축협 보고서에 이 공급처로 잡힙니다.</div>
      <div className="text-slate-500">업체별 발주서 파일은 이력과 상관없이 위의 공급처·송장 양식으로 나갑니다. 이력이 없으면 위의 공급처가 정산 공급처입니다.</div>
      {entries.length === 0 && <div className="text-slate-400">이력 없음</div>}
      {[...entries].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).map(h => (
        <div key={h.id} className="flex items-center gap-3">
          <span className="font-mono w-24">{h.effectiveFrom}~</span>
          <span className="w-32 font-bold">{h.supplierName}</span>
          <button className="text-slate-400 hover:text-red-600" onClick={async () => {
            if (!h.id || !confirm(`${h.effectiveFrom} ${h.supplierName} 이력을 지울까요?`)) return;
            try { await deleteSupplierHistory(h.id); onDeleted(h.id); } catch (e: any) { alert('삭제 실패: ' + e.message); }
          }}><Trash2 size={13} /></button>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="border rounded px-2 py-1" />
        <input list="supplier-names" value={supplier} onChange={e => setSupplier(e.target.value)} placeholder="공급처" className="border rounded px-2 py-1 w-36" />
        <Button size="sm" onClick={add}>추가</Button>
      </div>
    </div>
  );
};
