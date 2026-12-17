import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, Download, Upload } from 'lucide-react';
import { Parsed, parseBackMargin, transferAoa } from '../services/nhTransfer';

/**
 * 돼지고기 빽마진 이체 (판매·수익 보고 탭). 회차별 "사업소득(돼지고기빽마진).xlsx" 를 올리면
 * 성명·은행명·계좌번호·지급액(K열)으로 농협 다계좌 이체 파일(.xls)을 만든다.
 */
const won = (n: number) => n.toLocaleString('ko-KR');

export const BackMarginTransferPanel: React.FC = () => {
  const [fileName, setFileName] = useState('');
  const [data, setData] = useState<Parsed | null>(null);
  const [recvLabel, setRecvLabel] = useState('키토빽마진');
  const [memo, setMemo] = useState('');

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const wb = XLSX.read(await f.arrayBuffer());
      setData(parseBackMargin(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false })));
      setFileName(f.name.replace(/\.[^.]+$/, ''));
      setMemo(f.name.match(/\d+월\s*\d+차/)?.[0] ?? '');
    } catch (e) { setData(null); alert('파일 읽기 실패: ' + (e as Error).message); }
  };

  const ok = data?.rows.filter(r => r.code && r.account) ?? [];
  const unknown = data?.rows.filter(r => !r.code || !r.account) ?? [];
  const sum = ok.reduce((s, r) => s + r.amount, 0);
  const mismatch = data?.total != null && data.total !== sum;

  const download = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(transferAoa(ok, recvLabel, memo)), 'Sheet1');
    XLSX.writeFile(wb, `${fileName}_농협이체.xls`);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <p className="text-sm text-slate-600 break-keep">
          회차별 <b>사업소득(돼지고기빽마진)</b> 엑셀을 올리면 성명·은행명·계좌번호·<b>지급액</b>으로 농협 단체 이체 파일(.xls)을 만듭니다.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer">
            <Upload size={15} /> 사업소득 엑셀 올리기
            <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <label className="text-sm text-slate-600">받는 분 통장 표시
            <input value={recvLabel} onChange={e => setRecvLabel(e.target.value)} maxLength={10} className="block mt-1 border rounded-lg px-3 py-1.5 w-40" />
          </label>
          <label className="text-sm text-slate-600">이체 메모
            <input value={memo} onChange={e => setMemo(e.target.value)} maxLength={20} className="block mt-1 border rounded-lg px-3 py-1.5 w-40" />
          </label>
        </div>
        <p className="text-xs text-slate-400 break-keep">보내는 분 통장 표시에는 받는 사람 이름이 들어갑니다 (우리 통장에서 누구에게 보냈는지 보이게).</p>
      </div>

      {data && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-sm text-slate-500 break-all">{fileName} · {ok.length}명</div>
              <div className="text-3xl font-extrabold text-slate-900">{won(sum)}원</div>
              {data.total != null && (
                <div className={`text-sm mt-1 ${mismatch ? 'text-red-600 font-bold' : 'text-green-700'}`}>
                  원본 합계 {won(data.total)}원 {mismatch ? `— ${won(data.total - sum)}원 차이` : '— 맞음'}
                </div>
              )}
            </div>
            <button onClick={download} disabled={!ok.length}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm font-bold disabled:opacity-40">
              <Download size={15} /> 농협 이체 파일 내려받기
            </button>
          </div>

          {unknown.length > 0 && (
            <div className="flex gap-2 p-3 rounded-lg bg-red-50 text-red-700 text-sm break-keep">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>은행 코드를 모르거나 계좌번호가 없는 {unknown.length}명은 파일에서 빠집니다: {unknown.map(r => `${r.name}(${r.bank || '은행명 없음'} ${r.account || '계좌 없음'})`).join(', ')}. 원본을 고쳐 다시 올려 주세요.</span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-slate-500 border-b">
                <tr><th className="p-2 text-left">NO</th><th className="p-2 text-left">성명</th><th className="p-2 text-left">은행</th><th className="p-2 text-left">코드</th><th className="p-2 text-left">계좌번호</th><th className="p-2 text-right">지급액</th></tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className={`border-b last:border-0 ${r.code && r.account ? '' : 'bg-red-50 text-red-700'}`}>
                    <td className="p-2">{r.no}</td><td className="p-2">{r.name}</td><td className="p-2">{r.bank}</td>
                    <td className="p-2">{r.code ?? '?'}</td><td className="p-2 font-mono">{r.account}</td><td className="p-2 text-right">{won(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
