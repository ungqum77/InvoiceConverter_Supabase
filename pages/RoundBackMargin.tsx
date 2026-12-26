import React, { useState } from 'react';
import { Button } from '../components/Button';
import { BackMarginRow, saveBackMargin } from '../services/dbService';
import { MarginLine } from '../services/marginSplitXlsx';
import { won } from './RoundHistoryParts';

/** 백마진 입력. 공급가격 전액을 돌려주면 물건을 안 보낸 것으로 보고 그 갯수의 마진을 0 으로, 일부면 그 금액만 뺀다 (applyBackMargins). */
export const RoundBackMargin: React.FC<{
  rows: BackMarginRow[]; lines: MarginLine[]; labelOf: (sku: string) => string; onSaved: (r: BackMarginRow) => void;
}> = ({ rows, lines, labelOf, onSaved }) => {
  const [sku, setSku] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('');
  const [busy, setBusy] = useState(false);

  // 매입가를 모르는 제품은 마진이 없어 뺄 곳이 없다
  const products = [...new Map<string, MarginLine>(lines.filter(l => l.cost !== undefined).map(l => [l.sku, l])).values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const suppliers = [...new Set<string>(products.map(p => p.supplier))].sort((a, b) => a.localeCompare(b, 'ko'));
  const nameOf = (s: string) => lines.find(l => l.sku === s)?.name ?? s;
  const soldOf = (s: string) => lines.filter(l => l.sku === s).reduce((n, l) => n + l.qty, 0);
  const toNum = (s: string) => Math.max(0, Math.round(Number(s.replace(/[,\s원개]/g, '')) || 0));

  const choose = (s: string) => {
    const old = rows.find(r => r.sku === s && r.round_label === labelOf(s));
    const u = old?.unit_amount ?? products.find(p => p.sku === s)?.unit;
    setSku(s); setQty(old ? String(old.qty) : ''); setUnit(u ? String(u) : '');
  };
  const store = async (row: BackMarginRow) => {
    setBusy(true);
    try { await saveBackMargin(row); onSaved(row); return true; } catch (e: any) { alert('백마진 저장 실패: ' + e.message); return false; } finally { setBusy(false); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = toNum(qty), u = toNum(unit);
    if (!sku || !q || !u) { alert('제품을 고르고 갯수를 적어 주세요.'); return; }
    if (q > soldOf(sku) && !window.confirm(`판매 수량(${won(soldOf(sku))}개)보다 많습니다. 그래도 저장할까요?`)) return;
    if (await store({ project: 'KITO', round_label: labelOf(sku), sku, qty: q, unit_amount: u })) { setSku(''); setQty(''); setUnit(''); }
  };

  const box = 'border border-slate-300 rounded-lg px-2 py-1.5 text-sm';
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
      <div className="text-sm break-keep"><b>백마진 빼기</b> <span className="text-slate-500">물건은 안 보내고 받은 돈만 돌려준 제품과 갯수를 적습니다. 매출은 그대로 두고 <b>그 갯수의 마진만 0원</b>이 됩니다. 물건을 보내고 일부만 돌려줬으면 돌려준 금액을 공급가격보다 적게 고쳐 적으세요. 그 금액만 마진에서 뺍니다.</span></div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600 flex-1 min-w-[min(100%,260px)]">제품
          <select value={sku} onChange={e => choose(e.target.value)} className={`${box} block w-full mt-1`}>
            <option value="">고르세요</option>
            {suppliers.map(s => <optgroup key={s} label={s}>{products.filter(p => p.supplier === s).map(p => <option key={p.sku} value={p.sku}>{p.name} · {won(soldOf(p.sku))}개 판매</option>)}</optgroup>)}
          </select>
        </label>
        <label className="text-xs text-slate-600">갯수<input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)} className={`${box} block w-24 mt-1 text-right`} /></label>
        <label className="text-xs text-slate-600">1개당 돌려준 돈(원)<input inputMode="numeric" value={unit} onChange={e => setUnit(e.target.value)} className={`${box} block w-32 mt-1 text-right`} /></label>
        <Button size="sm" type="submit" isLoading={busy}>저장</Button>
      </form>
      {rows.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm">{rows.map(r => (
          <li key={`${r.round_label}|${r.sku}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="flex-1 min-w-[180px] break-keep">{nameOf(r.sku)} <span className="text-xs text-slate-500">{r.round_label}</span></span>
            <span className="tabular-nums whitespace-nowrap">{won(r.qty)}개 × {won(r.unit_amount)}원 = <b>{won(r.qty * r.unit_amount)}원</b> 돌려줌</span>
            <button className="text-red-700 hover:underline whitespace-nowrap" disabled={busy} onClick={() => window.confirm(`${nameOf(r.sku)} 백마진을 지울까요?`) && store({ ...r, qty: 0 })}>지우기</button>
          </li>))}</ul>
      )}
    </div>
  );
};
