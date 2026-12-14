import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { Product, SalesRecord } from '../types';
import {
  deleteVendorStatement, fetchProducts, fetchVendorStatements, readStatement, saveVendorStatement,
  updateVendorStatement, vendorStatementUrl, VendorStatementRow,
} from '../services/dbService';
import { PROJECT_LABEL, Project } from '../services/project';
import { supplierOf } from '../services/report';
import { OrderedProduct, Part, Statement } from '../services/statementCheck';
import { actualByRound, inferRound, partsOf, RoundCandidate, roundKey, statementTotals } from '../services/statementArchive';
import { STATEMENT_ACCEPT, statementFileBody, usePastedImages } from '../services/statementFile';

/**
 * 실제 수익 (명세서 기준). 예전 거래명세서를 모아 올리면 AI가 읽고, 날짜·수량으로 회차를 추정해 원본과 함께 저장한다.
 * 회차마다 단가표 기준 수익(정산 기록)과 명세서 기준 실제 수익을 나란히 보여 준다. 정산 기록은 바꾸지 않는다.
 * 명세서가 없는 업체는 단가표 값으로 채운다 (사용자 결정 2026-12-15).
 */
type Upload = { id: number; name: string; status: 'reading' | 'saving' | 'done' | 'error'; error?: string; note?: string };

const won = (n: number | null | undefined) => (n == null ? '' : Math.round(n).toLocaleString('ko-KR'));
const projectName = (p: string | null | undefined) => PROJECT_LABEL[p as Project] ?? p ?? '';
const splitKey = (key: string) => { const i = key.indexOf('|'); return { project: key.slice(0, i), round: key.slice(i + 1) }; };
const PARALLEL = 3; // AI 읽기를 한꺼번에 너무 많이 보내지 않는다

export const ActualProfitPanel: React.FC<{ records: SalesRecord[]; project: 'ALL' | Project }> = ({ records, project }) => {
  const [products, setProducts] = useState(new Map<string, Product>());
  const [rows, setRows] = useState<VendorStatementRow[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetchProducts().then(ps => setProducts(new Map(ps.map(p => [p.id, p])))).catch(e => alert('제품 불러오기 실패: ' + e.message));
    fetchVendorStatements().then(setRows).catch(e => alert('저장된 명세서 불러오기 실패: ' + e.message));
  }, []);

  const scoped = useMemo(() => records.filter(r => r.round_name && (project === 'ALL' || r.project === project)), [records, project]);

  /** 업체 → 그 업체가 판매된 회차들 (회차 추정 후보) */
  const candidates = useMemo(() => {
    const byKey = new Map<string, { supplier: string; key: string; date: string; products: Map<string, OrderedProduct> }>();
    for (const r of scoped) {
      const supplier = supplierOf(r), key = roundKey(r), k = `${supplier}|${key}`;
      const date = String(r.order_date || '').slice(0, 10);
      const c = byKey.get(k) ?? { supplier, key, date, products: new Map<string, OrderedProduct>() };
      if (date && date < c.date) c.date = date;
      const id = r.product_id || r.product_sku || r.product_name;
      const p = c.products.get(id) ?? { id, name: r.product_name, qty: 0, purchase: 0, shipping: 0 };
      p.qty += Number(r.quantity) || 0;
      c.products.set(id, p);
      byKey.set(k, c);
    }
    const out = new Map<string, RoundCandidate[]>();
    byKey.forEach(c => out.set(c.supplier, [...(out.get(c.supplier) ?? []), { key: c.key, date: c.date, products: [...c.products.values()] }]));
    return out;
  }, [scoped]);
  const suppliers = useMemo(() => [...candidates.keys()].sort(), [candidates]);
  const allRounds = useMemo(() => [...new Set(scoped.map(roundKey))], [scoped]);
  const saved = useMemo(() => new Map<string, Part[]>([...products.values()].filter(p => p.vendorParts?.length).map(p => [p.id, p.vendorParts!])), [products]);

  const guess = (st: Statement, supplier: string) =>
    supplier ? inferRound(st, candidates.get(supplier) ?? [], p => partsOf(p, saved, [st])) : null;

  const addFiles = async (list: FileList | File[] | null) => {
    if (!list?.length) return;
    const catalog = Object.fromEntries(suppliers.map(s => [s, [...new Set(candidates.get(s)!.flatMap(c => c.products.map(p => p.name)))]]));
    const queue = Array.from(list).map((f, i) => ({ f, id: Date.now() + i }));
    setUploads(u => [...queue.map(q => ({ id: q.id, name: q.f.name, status: 'reading' as const })), ...u]);
    const set = (id: number, patch: Partial<Upload>) => setUploads(u => u.map(x => (x.id === id ? { ...x, ...patch } : x)));
    const work = async () => {
      for (let q = queue.shift(); q; q = queue.shift()) {
        const { f, id } = q;
        try {
          const st = await readStatement({ ...(await statementFileBody(f)), suppliers: catalog }) as Statement;
          const supplier = suppliers.includes(st.supplier) ? st.supplier : '';
          const g = guess(st, supplier);
          set(id, { status: 'saving' });
          const row = await saveVendorStatement(f, {
            supplier, doc_date: st.date || null, project: g ? splitKey(g.key).project : null, round_label: g ? splitKey(g.key).round : null,
            round_how: g?.how ?? null, ...statementTotals(st), parsed: st,
          });
          setRows(r => [row, ...r]);
          set(id, { status: 'done', note: `${supplier || st.supplierAsWritten} ${st.date} → ${g ? `${projectName(row.project)} ${row.round_label} (${g.how})` : '회차를 못 정함'}` });
        } catch (e: any) { set(id, { status: 'error', error: e.message }); }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
  };
  usePastedImages(addFiles);

  const patchRow = async (row: VendorStatementRow, patch: Partial<VendorStatementRow>) => {
    try {
      await updateVendorStatement(row.id, patch);
      setRows(rs => rs.map(r => (r.id === row.id ? { ...r, ...patch } : r)));
    } catch (e: any) { alert('고치기 실패: ' + e.message); }
  };
  const changeSupplier = (row: VendorStatementRow, supplier: string) => {
    const g = guess(row.parsed as Statement, supplier);
    patchRow(row, { supplier, project: g ? splitKey(g.key).project : null, round_label: g ? splitKey(g.key).round : null, round_how: g?.how ?? null });
  };
  const changeRound = (row: VendorStatementRow, key: string) => {
    if (!key) return patchRow(row, { project: null, round_label: null, round_how: null });
    const { project: p, round } = splitKey(key);
    return patchRow(row, { project: p, round_label: round, round_how: '직접 고름' });
  };
  const remove = async (row: VendorStatementRow) => {
    if (!window.confirm(`${row.file_name} 명세서를 지울까요? 원본 파일도 함께 지워집니다.`)) return;
    try { await deleteVendorStatement(row); setRows(rs => rs.filter(r => r.id !== row.id)); } catch (e: any) { alert('삭제 실패: ' + e.message); }
  };
  const openFile = async (row: VendorStatementRow) => {
    try { window.open(await vendorStatementUrl(row.file_path), '_blank'); } catch (e: any) { alert('원본 열기 실패: ' + e.message); }
  };

  const visibleRows = rows.filter(r => project === 'ALL' || !r.project || r.project === project);
  const rounds = useMemo(() => actualByRound(scoped, rows.filter(r => r.project && r.round_label && r.supplier)
    .map(r => ({ key: `${r.project}|${r.round_label}`, supplier: r.supplier, total: r.total }))), [scoped, rows]);
  const sum = rounds.reduce((a, r) => ({ sales: a.sales + r.sales, tableCost: a.tableCost + r.tableCost, actualCost: a.actualCost + r.actualCost, tableProfit: a.tableProfit + r.tableProfit, actualProfit: a.actualProfit + r.actualProfit }),
    { sales: 0, tableCost: 0, actualCost: 0, tableProfit: 0, actualProfit: 0 });

  const th = 'px-2 py-1.5 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1 border-b border-slate-100 whitespace-nowrap';
  const num = `${td} text-right tabular-nums`;
  const wrap = 'px-2 py-1 border-b border-slate-100 whitespace-normal break-keep';
  /** 실제 수익 − 단가표 수익: 줄었으면(손해) 빨강, 늘었으면 초록 */
  const diffCls = (d: number) => (d < -2 ? 'text-red-600 font-bold' : d > 2 ? 'text-green-700 font-bold' : 'text-slate-400');

  return (
    <div className="space-y-4" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
      <div className="bg-white rounded-xl border border-slate-200 p-3 text-sm space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 font-bold">예전 거래명세서 올리기 (여러 개)
            <input type="file" multiple accept={STATEMENT_ACCEPT} onChange={e => { addFiles(e.target.files); e.target.value = ''; }} className="text-xs font-normal" /></label>
        </div>
        <p className="text-xs text-slate-500 break-keep">
          엑셀·이미지·PDF를 한꺼번에 골라도 되고, 캡처는 <b>Ctrl+V</b>, 파일은 끌어다 놓아도 됩니다. AI가 읽은 날짜와 수량으로 회차를 정해 원본과 함께 저장합니다.
          정산 기록은 바꾸지 않습니다. 명세서가 없는 업체는 단가표 값으로 계산합니다.
        </p>
        {uploads.length > 0 && (
          <div className="space-y-0.5 max-h-48 overflow-y-auto">
            {uploads.map(u => (
              <div key={u.id} className="flex items-start gap-1.5 text-xs">
                {(u.status === 'reading' || u.status === 'saving') && <Loader2 size={13} className="animate-spin text-slate-400 mt-0.5 shrink-0" />}
                {u.status === 'done' && <CheckCircle2 size={13} className="text-green-600 mt-0.5 shrink-0" />}
                {u.status === 'error' && <AlertTriangle size={13} className="text-red-600 mt-0.5 shrink-0" />}
                <span className="font-medium">{u.name}</span>
                <span className={`break-keep ${u.error ? 'text-red-600' : 'text-slate-500'}`}>
                  {u.status === 'reading' ? '읽는 중…' : u.status === 'saving' ? '저장 중…' : u.error ?? u.note}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="font-bold text-slate-800 mb-2">회차별 수익: 단가표 기준 vs 명세서 기준</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500"><tr>
              {['', '프로젝트', '회차', '날짜', '매출', '단가표 비용', '명세서 기준 비용', '단가표 수익', '실제 수익', '차이', '명세서 있는 업체'].map((h, i) => <th key={i} className={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {rounds.map(r => {
                const isOpen = open.has(r.key);
                const toggle = () => setOpen(o => { const n = new Set(o); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; });
                return (
                  <React.Fragment key={r.key}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={toggle}>
                      <td className={td}>{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
                      <td className={td}>{projectName(r.project)}</td><td className={td}>{r.round}</td><td className={td}>{r.date}</td>
                      <td className={num}>{won(r.sales)}</td><td className={num}>{won(r.tableCost)}</td><td className={num}>{won(r.actualCost)}</td>
                      <td className={num}>{won(r.tableProfit)}</td><td className={`${num} font-bold text-slate-900`}>{won(r.actualProfit)}</td>
                      <td className={`${num} ${diffCls(r.actualProfit - r.tableProfit)}`}>{won(r.actualProfit - r.tableProfit)}</td>
                      <td className={num}>{r.withStatement} / {r.suppliers.length}</td>
                    </tr>
                    {isOpen && r.suppliers.map(s => (
                      <tr key={s.supplier} className="bg-slate-50/60 text-slate-600">
                        <td className={td} /><td className={td} colSpan={3}>└ {s.supplier}{s.missing ? <span className="text-amber-600"> (단가 없는 줄 {s.missing})</span> : ''}</td>
                        <td className={num}>{won(s.sales)}</td><td className={num}>{won(s.tableCost)}</td>
                        <td className={num}>{s.statementCost == null ? <span className="text-slate-400">명세서 없음</span> : <b className="text-slate-900">{won(s.statementCost)}</b>}</td>
                        <td className={num}>{won(s.tableProfit)}</td><td className={`${num} font-bold text-slate-900`}>{won(s.actualProfit)}</td>
                        <td className={`${num} ${diffCls(s.actualProfit - s.tableProfit)}`}>{s.statementCost == null ? '' : won(s.actualProfit - s.tableProfit)}</td>
                        <td className={num}>{s.statements ? `${s.statements}장` : ''}</td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
              {rounds.length > 0 && (
                <tr className="bg-slate-50 font-bold text-slate-900">
                  <td className={td} colSpan={4}>합계</td>
                  <td className={num}>{won(sum.sales)}</td><td className={num}>{won(sum.tableCost)}</td><td className={num}>{won(sum.actualCost)}</td>
                  <td className={num}>{won(sum.tableProfit)}</td><td className={num}>{won(sum.actualProfit)}</td>
                  <td className={`${num} ${diffCls(sum.actualProfit - sum.tableProfit)}`}>{won(sum.actualProfit - sum.tableProfit)}</td><td className={td} />
                </tr>
              )}
              {rounds.length === 0 && <tr><td colSpan={11} className="p-6 text-center text-slate-400">회차가 있는 정산 기록이 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500 mt-2 break-keep">
          비용 = 구매비용 + 택배비. 실제 수익 = 매출 − 명세서 청구 합계 − 수수료·기타 (명세서가 없는 업체는 단가표 수익 그대로).
          단가표에 업체공급가가 없어 수익에서 빠졌던 줄도 명세서가 있으면 실제 수익에 들어갑니다. 회차 줄을 누르면 업체별로 펼쳐집니다.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="font-bold text-slate-800 mb-2">저장된 거래명세서 ({visibleRows.length}장)</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500"><tr>
              {['명세서 날짜', '업체', '배정 회차', '근거', '청구 합계', '그중 택배비', '파일', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {visibleRows.map(r => {
                const key = r.project && r.round_label ? `${r.project}|${r.round_label}` : '';
                const options = [...new Set([...(candidates.get(r.supplier)?.map(c => c.key) ?? []), ...allRounds, ...(key ? [key] : [])])];
                return (
                  <tr key={r.id}>
                    <td className={td}>{r.doc_date ?? '-'}</td>
                    <td className={td}>
                      <select value={r.supplier} onChange={e => changeSupplier(r, e.target.value)} className={`border rounded px-1.5 py-0.5 ${r.supplier ? '' : 'border-red-400'}`}>
                        <option value="">업체 고르기</option>
                        {[...new Set([...suppliers, ...(r.supplier ? [r.supplier] : [])])].map(s => <option key={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className={td}>
                      <select value={key} onChange={e => changeRound(r, e.target.value)} className={`border rounded px-1.5 py-0.5 ${key ? '' : 'border-red-400'}`}>
                        <option value="">회차 고르기</option>
                        {options.map(k => { const { project: p, round } = splitKey(k); return <option key={k} value={k}>{projectName(p)} {round}</option>; })}
                      </select>
                    </td>
                    <td className={`${td} ${r.round_how === '수량 일치' || r.round_how === '직접 고름' ? 'text-green-700' : 'text-amber-600'}`}>{r.round_how ?? '-'}</td>
                    <td className={`${num} font-bold text-sm text-slate-900`}>{won(r.total)}</td>
                    <td className={num}>{won(r.shipping)}</td>
                    <td className={wrap}>
                      <button onClick={() => openFile(r)} className="inline-flex items-center gap-1 text-blue-600 hover:underline text-left"><ExternalLink size={12} className="shrink-0" />{r.file_name}</button>
                    </td>
                    <td className={`${td} text-right`}>
                      <button onClick={() => remove(r)} className="text-slate-400 hover:text-red-600" title="명세서와 원본 파일 삭제"><Trash2 size={13} /></button>
                    </td>
                  </tr>
                );
              })}
              {visibleRows.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-400">저장된 명세서가 없습니다. 위에서 올려 주세요.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
