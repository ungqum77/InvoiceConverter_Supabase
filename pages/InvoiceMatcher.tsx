import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, FileSpreadsheet, ShieldAlert, Merge, X, AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { Button } from '../components/Button';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import {
  findOriginalKeyCol, pickCourierKeyCol, findHeaderCol, buildTrackingMap, duplicateKeys, keyText, splitKeys,
} from '../services/trackingMatch';
import { cellRef } from '../services/xlsxPaint';
import { saveShipments, ShipmentRow } from '../services/dbService';

/**
 * 송장번호 되돌려 넣기 (관리자 전용)
 * 원본 주문서 1개 + 업체가 운송장번호를 채운 발주서 여러 개 → 원본 주문서에 택배사·운송장번호를 채운다.
 * KEY: 키토 = 상품발주번호, 다온 = 상품주문번호. 원본 파일의 다른 시트·시트 이름·칸 모양은 그대로 둔다.
 */
type Original = { name: string; wb: XLSX.WorkBook; aoa: unknown[][] };
type Courier = { name: string; rows: unknown[][] };
type Cols = { keyCol: number; courierCol: number; trackingCol: number };
type Result = {
  total: number; filled: number; kept: number;
  missing: { key: string; receiver: string }[];
  notInOriginal: { key: string; file: string }[];
  conflicts: { key: string; values: string[] }[];
  emptyTracking: { file: string; key: string }[];
  bytesName: string; wb: XLSX.WorkBook;
  saved?: string;   // 보낸 택배 저장 결과
};

const readBook = (file: File) => file.arrayBuffer().then(buf => XLSX.read(buf, { type: 'array' }));
const firstSheet = (wb: XLSX.WorkBook) => wb.Sheets[wb.SheetNames[0]];

export const InvoiceMatcher: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [original, setOriginal] = useState<Original | null>(null);
  const [origKeyCol, setOrigKeyCol] = useState(-1);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [overrides, setOverrides] = useState<Record<string, Partial<Cols>>>({});
  const [result, setResult] = useState<Result | null>(null);
  const origRef = useRef<HTMLInputElement>(null);
  const courierRef = useRef<HTMLInputElement>(null);

  const headers = (original?.aoa[0] ?? []).map(h => String(h ?? ''));
  const originalKeys = useMemo(() => {
    if (!original || origKeyCol < 0) return [] as string[];
    return original.aoa.slice(1).map(r => keyText(r?.[origKeyCol]));
  }, [original, origKeyCol]);
  const keySet = useMemo(() => new Set(originalKeys.filter(Boolean)), [originalKeys]);
  const dups = useMemo(() => duplicateKeys(originalKeys), [originalKeys]);

  /** 업체 파일마다 KEY·택배사·운송장 열. 자동으로 고르고, 사용자가 바꾼 것은 덮어쓴다 */
  const courierCols = useMemo(() => couriers.map(c => {
    const h = c.rows[0] ?? [];
    const auto = pickCourierKeyCol(c.rows, keySet);
    const cols: Cols = {
      keyCol: auto.col,
      courierCol: findHeaderCol(h, ['택배사']),
      trackingCol: findHeaderCol(h, ['운송장', '송장번호']),
      ...overrides[c.name],
    };
    const hits = c.rows.slice(1).filter(r => splitKeys(r?.[cols.keyCol]).some(k => keySet.has(k))).length;
    return { ...c, ...cols, hits };
  }), [couriers, keySet, overrides]);

  if (!user || !isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-4">
        <ShieldAlert size={48} className="text-red-500 mb-4" />
        <h2 className="text-2xl font-bold text-slate-900">접근 권한이 없습니다</h2>
        <Button onClick={() => navigate('/')}>홈으로 돌아가기</Button>
      </div>
    );
  }

  const onOriginal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = await readBook(file);
      const aoa = XLSX.utils.sheet_to_json(firstSheet(wb), { header: 1, raw: true, defval: '' }) as unknown[][];
      setOriginal({ name: file.name, wb, aoa });
      setOrigKeyCol(findOriginalKeyCol(aoa[0] ?? []));
      setResult(null);
    } catch (err: any) { alert('원본 주문서를 읽지 못했습니다: ' + err.message); }
  };

  const onCouriers = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files ?? []);
    e.target.value = '';
    const read: Courier[] = [];
    for (const f of files) {
      try {
        // 운송장번호는 화면에 보이는 글자 그대로 (앞자리 0, 긴 숫자 보존)
        const rows = XLSX.utils.sheet_to_json(firstSheet(await readBook(f)), { header: 1, raw: false, defval: '' }) as unknown[][];
        read.push({ name: f.name, rows });
      } catch (err: any) { alert(`${f.name} 을 읽지 못했습니다: ${err.message}`); }
    }
    setCouriers(list => [...list.filter(c => !read.some(r => r.name === c.name)), ...read]);
    setResult(null);
  };

  const run = () => {
    if (!original) return;
    if (origKeyCol < 0) { alert('원본 주문서의 KEY 열(상품발주번호·상품주문번호)을 골라 주세요.'); return; }
    if (dups.length) { alert(`원본 주문서의 KEY 열에 같은 값이 ${dups.length}개 있습니다. 이 열은 주문마다 하나뿐인 KEY 가 아닙니다.\n예: ${dups.slice(0, 3).join(', ')}`); return; }
    const bad = courierCols.filter(c => c.keyCol < 0 || c.trackingCol < 0);
    if (bad.length) { alert(`KEY 열이나 운송장번호 열을 못 찾은 파일이 있습니다:\n${bad.map(b => b.name).join('\n')}`); return; }

    const { map, conflicts, emptyTracking } = buildTrackingMap(courierCols.map(c => ({ name: c.name, rows: c.rows, keyCol: c.keyCol, courierCol: c.courierCol, trackingCol: c.trackingCol })));

    const ws = firstSheet(original.wb);
    const range = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
    let cCol = headers.findIndex(h => h.includes('택배사'));
    let tCol = headers.findIndex(h => h.includes('운송장') || h.includes('송장번호'));
    const set = (c: number, r: number, v: string) => { ws[cellRef(c, r)] = { t: 's', v }; if (c > range.e.c) range.e.c = c; };
    if (cCol < 0) { cCol = range.e.c + 1; set(cCol, 0, '택배사'); }
    if (tCol < 0) { tCol = range.e.c + 1; set(tCol, 0, '운송장번호'); }

    const recvCol = headers.findIndex(h => /수령인|수령자|수취인|받는/.test(h));
    const addrCol = headers.findIndex(h => /주소|배송지/.test(h) && !/우편|메일/.test(h));
    const prodCol = headers.findIndex(h => /상품명|제품명/.test(h));
    const optCol = headers.findIndex(h => /옵션/.test(h));
    const qtyCol = headers.findIndex(h => /수량/.test(h));
    const cell = (row: unknown[], c: number) => (c >= 0 ? String(row?.[c] ?? '').trim() : '');
    const shipments: ShipmentRow[] = [];
    let filled = 0, kept = 0;
    const missing: Result['missing'] = [];
    original.aoa.slice(1).forEach((row, i) => {
      const key = keyText(row?.[origKeyCol]);
      if (!key) return;
      const hit = map.get(key);
      const tracking = hit?.tracking ?? keyText(row?.[tCol]);
      if (tracking) shipments.push({
        order_key: key, tracking_no: tracking, courier: hit?.courier || cell(row, cCol), receiver: cell(row, recvCol), address: cell(row, addrCol),
        product: [cell(row, prodCol), cell(row, optCol)].filter(Boolean).join(' / '), qty: Math.round(Number(cell(row, qtyCol))) || null,
      });
      if (!hit) {
        if (keyText(row?.[tCol])) kept++;   // 원래 송장번호가 있던 줄은 그대로 둔다
        else missing.push({ key, receiver: recvCol >= 0 ? String(row?.[recvCol] ?? '') : '' });
        return;
      }
      if (hit.courier) set(cCol, i + 1, hit.courier);
      set(tCol, i + 1, hit.tracking);
      filled++;
    });
    ws['!ref'] = XLSX.utils.encode_range(range);

    const notInOriginal = [...map.entries()].filter(([k]) => !keySet.has(k)).map(([key, v]) => ({ key, file: v.file }));
    const res: Result = { total: keySet.size, filled, kept, missing, notInOriginal, conflicts, emptyTracking, bytesName: original.name, wb: original.wb };
    setResult({ ...res, saved: `보낸 택배 ${shipments.length}건 저장 중…` });
    // 거래명세서 검수의 박스 수·배송 조회에 쓴다. 저장이 실패해도 파일 내려받기는 그대로 된다
    saveShipments(shipments)
      .then(() => setResult(r => (r?.wb === res.wb ? { ...r, saved: `보낸 택배 ${shipments.length}건을 저장했습니다.` } : r)))
      .catch((e: any) => setResult(r => (r?.wb === res.wb ? { ...r, saved: `보낸 택배 저장 실패: ${e.message}` } : r)));
  };

  const download = () => result && XLSX.writeFile(result.wb, result.bytesName);
  const sel = 'text-xs border border-slate-200 rounded px-1.5 py-1 max-w-[160px]';
  const colOptions = (h: unknown[]) => [<option key={-1} value={-1}>(없음)</option>, ...h.map((x, i) => <option key={i} value={i}>{String(x || `${i + 1}열`)}</option>)];

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2 bg-indigo-100 text-indigo-600 rounded-lg"><Merge size={24} /></div>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">송장번호 되돌려 넣기</h1>
          <p className="text-sm text-slate-500">원본 주문서에 업체 발주서의 택배사·운송장번호를 KEY(키토 상품발주번호, 다온 상품주문번호)로 맞춰 채웁니다.</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className={`p-5 border-2 border-dashed rounded-xl ${original ? 'border-green-300 bg-green-50' : 'border-slate-300 bg-white'}`}>
          <div className="flex justify-between mb-2">
            <span className="text-xs font-bold text-slate-500">1. 원본 주문서 (채워질 파일)</span>
            {original && <button onClick={() => { setOriginal(null); setResult(null); }}><X size={16} className="text-slate-400" /></button>}
          </div>
          {original ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 font-bold text-green-700"><FileSpreadsheet size={18} />{original.name}</div>
              <div>주문 {original.aoa.length - 1}줄 · KEY 열{' '}
                <select className={sel} value={origKeyCol} onChange={e => { setOrigKeyCol(Number(e.target.value)); setResult(null); }}>{colOptions(headers)}</select>
              </div>
              {origKeyCol < 0 && <div className="text-red-600 text-xs">상품발주번호·상품주문번호 열을 찾지 못했습니다. 직접 골라 주세요.</div>}
              {dups.length > 0 && <div className="text-red-600 text-xs">이 열에 같은 값이 {dups.length}개 있습니다 — 주문마다 하나뿐인 KEY 열이 아닙니다.</div>}
            </div>
          ) : (
            <button className="w-full py-6 text-center" onClick={() => origRef.current?.click()}>
              <Upload size={28} className="mx-auto text-slate-300 mb-2" /><span className="text-sm font-bold text-slate-600">원본 주문서 올리기</span>
            </button>
          )}
          <input ref={origRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={onOriginal} />
        </div>

        <div className="p-5 border-2 border-dashed rounded-xl border-slate-300 bg-white">
          <div className="flex justify-between mb-2">
            <span className="text-xs font-bold text-slate-500">2. 운송장번호가 채워진 업체 발주서 (여러 개 가능)</span>
            {couriers.length > 0 && <button onClick={() => { setCouriers([]); setOverrides({}); setResult(null); }}><X size={16} className="text-slate-400" /></button>}
          </div>
          <button className="w-full py-6 text-center" onClick={() => courierRef.current?.click()}>
            <Upload size={28} className="mx-auto text-slate-300 mb-2" /><span className="text-sm font-bold text-slate-600">업체 파일 올리기 ({couriers.length}개)</span>
          </button>
          <input ref={courierRef} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={onCouriers} />
        </div>
      </div>

      {courierCols.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500"><tr>
              {['업체 파일', '줄', 'KEY 열 (자동: 원본과 가장 많이 맞는 열)', '택배사 열', '운송장번호 열', '원본과 맞는 줄', ''].map(h => <th key={h} className="px-2 py-2 text-left">{h}</th>)}
            </tr></thead>
            <tbody>
              {courierCols.map(c => {
                const h = c.rows[0] ?? [];
                const ov = (k: keyof Cols) => (e: React.ChangeEvent<HTMLSelectElement>) => { setOverrides(o => ({ ...o, [c.name]: { ...o[c.name], [k]: Number(e.target.value) } })); setResult(null); };
                return (
                  <tr key={c.name} className="border-t border-slate-100">
                    <td className="px-2 py-1.5 font-bold">{c.name}</td>
                    <td className="px-2 py-1.5">{c.rows.length - 1}</td>
                    <td className="px-2 py-1.5"><select className={sel} value={c.keyCol} onChange={ov('keyCol')}>{colOptions(h)}</select></td>
                    <td className="px-2 py-1.5"><select className={sel} value={c.courierCol} onChange={ov('courierCol')}>{colOptions(h)}</select></td>
                    <td className="px-2 py-1.5"><select className={sel} value={c.trackingCol} onChange={ov('trackingCol')}>{colOptions(h)}</select></td>
                    <td className={`px-2 py-1.5 font-bold ${c.hits === 0 ? 'text-red-600' : ''}`}>{original ? c.hits : '-'}</td>
                    <td className="px-2 py-1.5"><button onClick={() => { setCouriers(l => l.filter(x => x.name !== c.name)); setResult(null); }}><X size={14} className="text-slate-400" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex justify-end">
        <Button onClick={run} disabled={!original || couriers.length === 0} icon={<Merge size={16} />}>송장번호 채우기</Button>
      </div>

      {result && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-4">
            <CheckCircle2 className="text-green-600" size={20} />
            <span>원본 주문 <b>{result.total}</b>줄 중 <b className="text-green-700">{result.filled}</b>줄 채움</span>
            {result.kept > 0 && <span className="text-slate-500">원래 송장번호가 있어 둔 줄 {result.kept}</span>}
            <span className={result.missing.length ? 'text-red-600 font-bold' : 'text-slate-500'}>송장번호 없는 주문 {result.missing.length}줄</span>
            <Button className="ml-auto" icon={<Download size={16} />} onClick={download}>채운 원본 주문서 내려받기</Button>
          </div>
          <p className="text-xs text-slate-500">내려받는 파일은 원본과 이름·시트가 같고, 택배사·운송장번호 칸만 채워져 있습니다.</p>
          {result.saved && <p className={`text-xs ${result.saved.includes('실패') ? 'text-red-600 font-bold' : 'text-slate-500'}`}>{result.saved} (거래명세서 검수의 택배 박스 수에 씁니다)</p>}

          {result.conflicts.length > 0 && (
            <Notice title={`같은 KEY 에 다른 운송장번호 ${result.conflicts.length}건 — 첫 번호를 넣었습니다. 확인해 주세요`}>
              {result.conflicts.map(c => <div key={c.key} className="font-mono">{c.key}: {c.values.join(' / ')}</div>)}
            </Notice>
          )}
          {result.missing.length > 0 && (
            <Notice title={`송장번호를 못 찾은 원본 주문 ${result.missing.length}줄`}>
              {result.missing.map(m => <div key={m.key} className="font-mono">{m.key} {m.receiver}</div>)}
            </Notice>
          )}
          {result.emptyTracking.length > 0 && (
            <Notice title={`업체 파일에 운송장번호가 비어 있는 줄 ${result.emptyTracking.length}개`}>
              {result.emptyTracking.map((m, i) => <div key={i} className="font-mono">{m.file}: {m.key}</div>)}
            </Notice>
          )}
          {result.notInOriginal.length > 0 && (
            <Notice title={`업체 파일에는 있는데 이 원본 주문서에 없는 KEY ${result.notInOriginal.length}개 (다른 회차·다른 프로젝트 주문일 수 있음)`}>
              {result.notInOriginal.map(m => <div key={m.key} className="font-mono">{m.file}: {m.key}</div>)}
            </Notice>
          )}
        </div>
      )}
    </div>
  );
};

const Notice: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
    <div className="flex items-center gap-1.5 font-bold mb-1"><AlertTriangle size={14} />{title}</div>
    <div className="text-xs max-h-48 overflow-y-auto">{children}</div>
  </div>
);
