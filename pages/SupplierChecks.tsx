import React from 'react';

/** 업체 체크: 체크한 업체만 본다. 아무것도 체크하지 않으면 전체 */
export const SupplierChecks: React.FC<{ names: string[]; checked: string[]; onChange: (names: string[]) => void }> = ({ names, checked, onChange }) => (
  <fieldset className="bg-white rounded-xl border border-slate-200 p-3 text-sm min-w-0">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2">
      <legend className="font-bold float-left">업체 골라 보기</legend>
      <span className="text-slate-500 break-keep">{checked.length ? <><b className="text-blue-700">{checked.length}곳</b>만 보는 중입니다. 총합도 이 업체들만 더한 값입니다.</> : '체크한 업체만 보여 주고 총합을 냅니다. 체크가 없으면 전체입니다.'}</span>
      {checked.length > 0 && <button className="font-bold text-blue-700 underline" onClick={() => onChange([])}>전체 보기</button>}
    </div>
    <div className="flex flex-wrap gap-2">
      {[...new Set<string>([...names, ...checked])].sort((a, b) => a.localeCompare(b, 'ko')).map(n => {
        const on = checked.includes(n);
        return (
          <label key={n} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer ${on ? 'bg-blue-50 border-blue-600 font-bold text-blue-800' : 'border-slate-200 text-slate-700'}`}>
            <input type="checkbox" checked={on} onChange={() => onChange(on ? checked.filter(c => c !== n) : [...checked, n])} />{n}
          </label>);
      })}
    </div>
  </fieldset>
);
