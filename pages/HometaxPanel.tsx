import React, { useEffect, useMemo, useState } from 'react';
import { Download, AlertTriangle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '../components/Button';
import { SalesRecord } from '../types';
import { fetchHometaxParties } from '../services/dbService';
import { PROJECT_LABEL, Project } from '../services/project';
import { roundLabel } from '../services/report';
import { roundLines, taxSummaryLines, toItems } from '../services/hometax/fromRecords';
import { buildRows } from '../services/hometax/buildRows';
import { writeHometaxXlsx } from '../services/hometax/writeXlsx';
import type { Party, ReceiptType, TaxKind } from '../services/hometax/types';

/**
 * 홈택스 일괄발급 파일 (4단계). 공급자 = 주식회사 미성상회, 공급받는자 = 키토·다온 운영사.
 * 한 회차의 정산 기록을 SKU 별로 모아 과세(전자세금계산서 01)·면세(전자계산서 05) 파일을 따로 만든다.
 * 작성일자 기본값 = 파일 만드는 날 (사용자 결정).
 */
const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
const today = () => new Date().toISOString().slice(0, 10);
const bizText = (d: string) => (d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : d);

export const HometaxPanel: React.FC<{
  records: SalesRecord[];
  project: 'ALL' | Project;
  product: Map<string, { name?: string; vatType?: string }>;
}> = ({ records, project, product }) => {
  const [parties, setParties] = useState<Record<string, Party> | null>(null);
  const [round, setRound] = useState('');
  const [issueDate, setIssueDate] = useState(today());
  const [receipt, setReceipt] = useState<ReceiptType>('02');
  const [note, setNote] = useState('');
  // 받은 세금집계 파일을 올리면 저장된 정산 기록 대신 그 파일 금액으로 만든다
  const [files, setFiles] = useState<{ names: string[]; lines: ReturnType<typeof taxSummaryLines> } | null>(null);

  const loadFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const sheets: unknown[][][] = [];
    for (const f of Array.from(list)) {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      wb.SheetNames.forEach(n => sheets.push(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: '' })));
    }
    const lines = taxSummaryLines(sheets);
    if (!lines.length) { alert('세금집계 형식(과세·면세 시트, 제품코드·공급가액·세액 열)을 찾지 못했습니다.'); return; }
    const names = Array.from(list).map(f => f.name);
    setFiles({ names, lines });
    setNote(`${PROJECT_LABEL[project as Project] ?? ''} ${names.map(n => n.match(/(\d+차)마감/)?.[1]).filter(Boolean).join('·')}`.trim());
  };

  useEffect(() => { fetchHometaxParties().then(setParties).catch(e => { alert('사업자 정보를 못 읽었습니다: ' + e.message); setParties({}); }); }, []);

  const rounds = useMemo(() => [...new Set(records.filter(r => r.project === project).map(roundLabel))], [records, project]);
  useEffect(() => { setRound(''); }, [project]);
  useEffect(() => { if (round) setNote(`${PROJECT_LABEL[project as Project] ?? ''} ${round}`); }, [round, project]);

  const dbLines = useMemo(() => roundLines(records.filter(r => r.project === project && roundLabel(r) === round), product), [records, project, round, product]);
  const lines = files?.lines ?? dbLines;
  const active = !!files || !!round;
  const unknown = lines.filter(l => !l.kind);
  const supplier = parties?.SUPPLIER, buyer = project === 'ALL' ? undefined : parties?.[project];

  const build = (kind: TaxKind) => supplier && buyer
    ? buildRows(kind, supplier, buyer, toItems(lines), { issueDate, receiptType: receipt, note, vatIncluded: true, unitPriceMode: 'supply' })
    : null;
  const results = useMemo(() => ({ taxable: build('taxable'), exempt: build('exempt') }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, supplier, buyer, issueDate, receipt, note]);

  const download = (kind: TaxKind) => {
    const r = results[kind];
    if (!r || r.invoiceCount === 0) return;
    const label = kind === 'taxable' ? '전자세금계산서' : '전자계산서';
    r.files.forEach((rows, i) => {
      const blob = new Blob([writeHometaxXlsx(kind, rows, r.form)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `홈택스_${label}_${PROJECT_LABEL[project as Project]}_${(files ? note : round).replace(/\s+/g, '_')}_${issueDate.replace(/-/g, '')}${r.files.length > 1 ? `_${i + 1}` : ''}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    });
  };

  if (project === 'ALL') return <div className="p-6 text-center text-slate-500">위에서 키토 또는 다온을 고르세요. 공급받는자가 프로젝트마다 다릅니다.</div>;
  if (!parties) return <div className="p-6 text-center text-slate-400">사업자 정보 불러오는 중…</div>;

  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100 whitespace-nowrap';
  const num = `${td} text-right tabular-nums`;

  return (
    <div className="space-y-5">
      {(!supplier || !buyer) && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
          사업자 정보가 없습니다 ({!supplier ? '공급자 미성상회 ' : ''}{!buyer ? `공급받는자 ${PROJECT_LABEL[project]}` : ''}). Supabase 의 hometax_parties 표를 확인하세요.
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-3 text-sm">
        {[['공급자', supplier], ['공급받는자', buyer]].map(([label, p]) => (
          <div key={label as string} className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-xs text-slate-500">{label as string}</div>
            {p ? <div className="font-bold">{(p as Party).name} <span className="font-mono font-normal text-slate-500">{bizText((p as Party).bizNo)}</span></div> : <div className="text-red-600">없음</div>}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm bg-white rounded-xl border border-slate-200 p-3">
        <label className="flex items-center gap-1.5">받은 세금집계 파일
          <input type="file" accept=".xlsx,.xls" multiple onChange={e => { loadFiles(e.target.files); e.target.value = ''; }} className="text-xs" /></label>
        {files && <span className="text-xs text-blue-700">{files.names.join(', ')} <button className="underline ml-1" onClick={() => setFiles(null)}>지우기</button></span>}
        <label className="flex items-center gap-1.5">회차
          <select value={round} disabled={!!files} onChange={e => setRound(e.target.value)} className="border rounded px-2 py-1">
            <option value="">고르세요</option>{rounds.map(r => <option key={r}>{r}</option>)}
          </select></label>
        <label className="flex items-center gap-1.5">작성일자 <input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} className="border rounded px-2 py-1" /></label>
        <label className="flex items-center gap-1.5">구분
          <select value={receipt} onChange={e => setReceipt(e.target.value as ReceiptType)} className="border rounded px-2 py-1">
            <option value="02">청구 (아직 돈을 못 받음)</option><option value="01">영수 (돈을 받음)</option>
          </select></label>
        <label className="flex items-center gap-1.5 flex-1 min-w-[200px]">비고 <input value={note} onChange={e => setNote(e.target.value)} className="border rounded px-2 py-1 flex-1" /></label>
      </div>

      {active && (
        <>
          {unknown.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
              <div className="flex items-center gap-1.5 font-bold"><AlertTriangle size={14} /> 과세/면세를 모르는 품목 {unknown.length}개 — 파일에 넣지 않았습니다. 단가표에서 과세 구분을 정하세요.</div>
              <div className="font-mono text-xs mt-1">{unknown.map(u => `${u.sku} ${u.name}`).join(', ')}</div>
            </div>
          )}
          <div className="grid md:grid-cols-2 gap-3">
            {(['taxable', 'exempt'] as TaxKind[]).map(kind => {
              const r = results[kind];
              return (
                <div key={kind} className="bg-white rounded-xl border border-slate-200 p-4 text-sm space-y-1">
                  <div className="font-bold">{kind === 'taxable' ? '과세 — 전자세금계산서(01)' : '면세 — 전자계산서(05)'}</div>
                  <div>품목 {r?.itemCount ?? 0}개 → 계산서 {r?.invoiceCount ?? 0}건 {r?.form === 'bulk' ? '(대량 양식)' : ''}</div>
                  <div>공급가액 {won(r?.supplyTotal ?? 0)}원{kind === 'taxable' ? ` · 세액 ${won(r?.taxTotal ?? 0)}원 · 합계 ${won((r?.supplyTotal ?? 0) + (r?.taxTotal ?? 0))}원` : ''}</div>
                  {r && r.truncated.length > 0 && <div className="text-amber-700 text-xs">길이 제한으로 잘린 칸: {r.truncated.join(', ')}</div>}
                  <Button size="sm" icon={<Download size={14} />} disabled={!r || r.invoiceCount === 0} onClick={() => download(kind)}>내려받기</Button>
                </div>
              );
            })}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['SKU', '품목', '과세', '수량', '합계', '공급가액', '세액'].map(h => <th key={h} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {lines.map(l => (
                  <tr key={l.sku} className={l.kind ? '' : 'bg-amber-50'}>
                    <td className={`${td} font-mono`}>{l.sku}</td><td className={`${td} whitespace-normal`}>{l.name}</td>
                    <td className={td}>{l.kind === 'exempt' ? '면세' : l.kind === 'taxable' ? '과세' : '모름'}</td>
                    <td className={num}>{won(l.qty)}</td><td className={num}>{won(l.total)}</td><td className={num}>{won(l.supply)}</td><td className={num}>{won(l.tax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">{files ? '금액은 올린 세금집계 파일 그대로입니다 (여러 파일은 SKU 별로 더함).' : '금액은 저장된 정산 기록 그대로입니다 (판매가 = 플랫폼 계산서 단가).'} 품목비고에 SKU 를 적습니다. 단가는 공급가액 ÷ 수량입니다.</p>
        </>
      )}
    </div>
  );
};
