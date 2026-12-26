import React, { useEffect, useMemo, useState } from 'react';
import { Download, AlertTriangle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '../components/Button';
import { Product, SalesRecord } from '../types';
import { fetchProducts, fetchSupplierHistory } from '../services/dbService';
import { PROJECT_LABEL, Project, summarizeProjects, SupplierHistoryEntry } from '../services/project';
import { parseUpload, buildNameIndex, groupBySupplier, splitWorkbook, paySum, similarity, InvoiceLine, UNKNOWN_SUPPLIER } from '../services/invoiceSplit';
import { marginLines, writeMarginXlsx, COOP_CUT } from '../services/marginSplitXlsx';

/**
 * 세금계산서 입력용 엑셀 또는 판매갯수 엑셀(SKU 있음)을 올리면 발주처별 시트로 나눠 내려받는다.
 * 같은 파일로 공급처별 매출·마진 엑셀(전자제품 / 축협 그외 / 금농 / 그외)도 뽑는다.
 * 이름으로 못 찾은 품목은 직접 고르고, 고른 짝은 이 브라우저에 기억한다.
 */
const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
const memoKey = (p: Project) => `invoiceSplit.manual.${p}`;
const loadMemo = (p: Project): Record<string, string> => { try { return JSON.parse(localStorage.getItem(memoKey(p)) || '{}'); } catch { return {}; } };

export const InvoiceSplitPanel: React.FC<{ records: SalesRecord[]; project: 'ALL' | Project }> = ({ records, project: pageProject }) => {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [project, setProject] = useState<Project | ''>(pageProject === 'ALL' ? '' : pageProject);
  const [file, setFile] = useState<{ name: string; round: string; kind: string; lines: InvoiceLine[] } | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<SupplierHistoryEntry[] | null>(null);

  useEffect(() => { fetchProducts().then(setProducts).catch(e => { alert('제품 목록을 못 읽었습니다: ' + e.message); setProducts([]); }); }, []);
  useEffect(() => { fetchSupplierHistory().then(setHistory).catch(e => alert('공급처 이력을 못 읽어 매출·마진 엑셀을 만들 수 없습니다: ' + e.message)); }, []);
  useEffect(() => { if (project) setManual(loadMemo(project)); }, [project]);

  const load = async (f: File | undefined) => {
    if (!f) return;
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: '' }) }));
    const { kind, lines } = parseUpload(sheets);
    if (!lines.length) { alert('세금계산서집계(제품코드·세금·공급가액), 판매갯수(SKU·총 판매갯수), 세금계산서(품목·수량) 중 어느 머리글도 있는 시트를 찾지 못했습니다.'); return; }
    const skus = summarizeProjects(lines.filter(l => l.sku).map(l => l.sku));
    if (skus.project !== 'UNKNOWN' && skus.project !== project) { alert(`이 파일의 SKU 는 ${PROJECT_LABEL[skus.project]} 것입니다. 위에서 ${PROJECT_LABEL[skus.project]}를 고르고 다시 올리세요.`); return; }
    // 회차는 파일 이름에서, 없으면(temp.xlsx) 시트 첫 줄 제목에서
    const round = [f.name, ...sheets.map(s => (s.rows[0] ?? []).join(' '))].map(t => t.match(/\d+회차/)?.[0]).find(Boolean) ?? '';
    setFile({ name: f.name, round, kind, lines });
  };

  const idx = useMemo(() => (products && project ? buildNameIndex(products, records, project) : null), [products, records, project]);
  const pick = (l: InvoiceLine) => {
    if (!idx) return undefined;
    const m = manual[l.name];
    return (m ? idx.bySku.get(m) : undefined) ?? (l.sku ? idx.bySku.get(l.sku) : undefined) ?? idx.index.get(l.name) ?? undefined;
  };
  const groups = useMemo(() => (file && idx ? groupBySupplier(file.lines, pick) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [file, idx, manual]);
  const unknownNames: string[] = [...new Set<string>(groups.find(g => g.supplier === UNKNOWN_SUPPLIER)?.lines.map(l => l.name) ?? [])];

  const choose = (name: string, sku: string) => {
    if (!project) return;
    const next = { ...manual };
    if (sku) next[name] = sku; else delete next[name];
    setManual(next);
    localStorage.setItem(memoKey(project), JSON.stringify(next));
  };

  const title = file ? `${PROJECT_LABEL[project as Project]} ${file.round}`.trim() : '';
  const save = (data: BlobPart, name: string) => {
    const blob = new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const fileTitle = title.replace(/\s+/g, '_');
  const download = () => save(splitWorkbook(groups, title), `발주처별_${fileTitle}_${file!.name.replace(/\.xlsx?$/i, '')}.xlsx`);
  const downloadMargin = async () => {
    try {
      const lines = marginLines(file!.lines, pick, history!, new Date().toLocaleDateString('sv-SE'));
      save(await writeMarginXlsx(lines, title) as BlobPart, `${fileTitle}_공급처별_매출마진_축협${COOP_CUT * 100}%감소.xlsx`);
    } catch (e: any) { alert('매출·마진 엑셀을 만들지 못했습니다: ' + e.message); }
  };

  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100';
  const num = `${td} text-right tabular-nums whitespace-nowrap`;
  const sum = (ls: InvoiceLine[], k: 'qty' | 'supply' | 'tax') => ls.reduce((s, l) => s + l[k], 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-sm bg-white rounded-xl border border-slate-200 p-3">
        <span className="font-bold">어느 쪽 파일인가요?</span>
        {(['KITO', 'DAON'] as Project[]).map(p => (
          <button key={p} onClick={() => setProject(p)}
            className={`px-3 py-1.5 rounded-lg font-bold border ${project === p ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200'}`}>{PROJECT_LABEL[p]}</button>
        ))}
        <label className={`flex items-center gap-1.5 ${project ? '' : 'opacity-50'}`}>엑셀 (세금계산서집계·판매갯수·세금계산서)
          <input type="file" accept=".xlsx,.xls" disabled={!project} onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} className="text-xs" /></label>
        {file && <span className="text-xs text-blue-700 break-all">[{file.kind}] {file.name} <button className="underline ml-1" onClick={() => setFile(null)}>지우기</button></span>}
        {!products && <span className="text-xs text-slate-400">제품 목록 불러오는 중…</span>}
      </div>

      {!project && <div className="p-6 text-center text-slate-500">먼저 키토 또는 다온을 고르세요. 같은 이름이라도 프로젝트마다 제품과 발주처가 다릅니다.</div>}

      {file && idx && (
        <>
          {unknownNames.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm space-y-2">
              <div className="flex items-center gap-1.5 font-bold"><AlertTriangle size={14} /> 이름으로 제품을 못 찾은 품목 {unknownNames.length}개 — 직접 고르면 이 브라우저가 기억합니다. 안 고르면 '{UNKNOWN_SUPPLIER}' 시트로 갑니다.</div>
              {unknownNames.map(name => (
                <div key={name} className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 min-w-[240px] break-keep">{name}</span>
                  <select value={manual[name] ?? ''} onChange={e => choose(name, e.target.value)} className="border rounded px-2 py-1 text-xs max-w-full w-[420px]">
                    <option value="">고르세요 (비슷한 이름순)</option>
                    {[...idx.mine].sort((a, b) => similarity(name, b.name) - similarity(name, a.name)).map(p => (
                      <option key={p.sku} value={p.sku}>{p.name} · {p.supplierName || '발주처 없음'} · {p.sku}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 bg-white rounded-xl border border-slate-200 p-4 text-sm">
            <div>발주처 <b>{groups.length}</b>곳 · 품목 <b>{file.lines.length}</b>개 · 수량 <b>{won(sum(file.lines, 'qty'))}</b>개 · 합계 <b className="text-lg">{won(sum(file.lines, 'supply') + sum(file.lines, 'tax'))}</b>원</div>
            <div className="flex-1" />
            <Button size="sm" icon={<Download size={14} />} onClick={download}>발주처별 엑셀 내려받기</Button>
            <Button size="sm" icon={<Download size={14} />} onClick={downloadMargin} disabled={!history}>매출·마진 엑셀 내려받기</Button>
          </div>

          {groups.map(g => (
            <div key={g.supplier} className={`bg-white rounded-xl border overflow-x-auto ${g.supplier === UNKNOWN_SUPPLIER ? 'border-amber-300' : 'border-slate-200'}`}>
              <div className="px-3 py-2 font-bold text-sm flex flex-wrap gap-x-3">
                <span>{g.supplier}</span>
                <span className="font-normal text-slate-500">품목 {g.lines.length}개 · 수량 {won(sum(g.lines, 'qty'))}개 · <b className="text-slate-900">매입 {won(paySum(g.lines).pay)}원</b>{paySum(g.lines).missing ? <span className="text-amber-700"> (매입가 없음 {paySum(g.lines).missing}줄)</span> : null} · 계산서 합계 {won(sum(g.lines, 'supply') + sum(g.lines, 'tax'))}원</span>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr>{['구분', '품목', ...(g.lines.some(l => l.model !== undefined) ? ['모델'] : []), '규격', 'SKU', '수량', '매입 단가(업체→나)', '매입 금액', '계산서 단가(플랫폼→나)', '공급가액', '세액'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {g.lines.map((l, i) => (
                    <tr key={i}>
                      <td className={`${td} whitespace-nowrap`}>{l.sheet}</td><td className={`${td} break-keep`}>{l.name}</td>{g.lines.some(x => x.model !== undefined) && <td className={`${td} font-mono whitespace-nowrap`}>{l.model}</td>}<td className={`${td} break-keep`}>{l.spec}</td>
                      <td className={`${td} font-mono whitespace-nowrap`}>{l.sku}</td>
                      <td className={num}>{won(l.qty)}</td>
                      <td className={`${num} ${l.cost === undefined ? 'bg-amber-50' : ''}`}>{l.cost === undefined ? '없음' : won(l.cost)}</td><td className={num}>{l.cost === undefined ? '' : won(l.cost * l.qty)}</td>
                      <td className={num}>{won(l.unit)}</td><td className={num}>{won(l.supply)}</td><td className={num}>{won(l.tax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
    </div>
  );
};
