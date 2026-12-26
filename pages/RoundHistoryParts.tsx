import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { MarginLine } from '../services/marginSplitXlsx';
import { supplierGroup } from '../services/report';

/** 회차 기록 화면의 조각: 제목을 눌러 정렬하는 제품표, 펼쳐지는 합계표, 그래프 */
export const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
export const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '');
export const th = 'px-3 py-2 text-left font-bold whitespace-nowrap';
export const td = 'px-3 py-2 border-b border-slate-100';
export const num = `${td} text-right tabular-nums whitespace-nowrap`;
export const card = 'bg-white rounded-xl border border-slate-200 overflow-x-auto';

/** 단가·택배비·기타비용은 1개 기준. 백마진 줄의 기타비용은 돌려준 돈 */
const COLS: { name: string; value: (l: MarginLine) => string | number | undefined }[] = [
  { name: '공급처', value: l => supplierGroup(l.supplier, l.appliance) }, { name: 'SKU', value: l => l.sku }, { name: '제품명', value: l => l.name },
  { name: '수량', value: l => l.qty }, { name: '판매 단가', value: l => l.unit }, { name: '매입 단가', value: l => l.cost },
  { name: '택배비', value: l => l.ship }, { name: '기타비용', value: l => l.other },
  { name: '매출', value: l => l.sales }, { name: '마진', value: l => l.margin }, { name: '마진율', value: l => (l.margin === undefined || !l.sales ? undefined : l.margin / l.sales) },
];

/** 제목을 누르면 정렬 (숫자는 큰 것부터, 글자는 가나다부터). 값이 없는 줄은 늘 맨 아래 */
export const ProductTable: React.FC<{ lines: MarginLine[] }> = ({ lines }) => {
  const [sort, setSort] = useState({ col: 8, desc: true });
  const sorted = useMemo(() => {
    const { value } = COLS[sort.col];
    return [...lines].sort((a, b) => {
      const x = value(a), y = value(b);
      if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko');
      return sort.desc ? -c : c;
    });
  }, [lines, sort]);
  return (
    <table className="w-full text-xs bg-white">
      <thead className="bg-slate-50 text-slate-500"><tr>{COLS.map((c, i) => (
        <th key={c.name} className={`${th} ${i > 2 ? 'text-right' : ''}`} aria-sort={sort.col === i ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
          <button className={`font-bold hover:text-blue-700 ${sort.col === i ? 'text-blue-700' : ''}`} onClick={() => setSort(s => ({ col: i, desc: s.col === i ? !s.desc : i > 2 }))}>
            {c.name}<span aria-hidden="true" className={sort.col === i ? '' : 'text-slate-300'}> {sort.col === i ? (sort.desc ? '▼' : '▲') : '↕'}</span>
          </button>
        </th>))}</tr></thead>
      <tbody>{sorted.map((l, i) => (
        <tr key={i} className={l.back ? 'text-blue-700' : ''}>
          <td className={`${td} whitespace-nowrap`}>{supplierGroup(l.supplier, l.appliance)}</td><td className={`${td} font-mono whitespace-nowrap`}>{l.sku}</td><td className={`${td} break-keep min-w-[200px]`}>{l.name}</td>
          <td className={num}>{won(l.qty)}</td><td className={num}>{won(l.unit)}</td><td className={num}>{l.cost === undefined ? '없음' : won(l.cost)}</td><td className={num}>{won(l.ship)}</td><td className={num}>{won(l.other)}</td><td className={num}>{won(l.sales)}</td>
          <td className={num}>{l.margin === undefined ? '' : won(l.margin)}</td><td className={num}>{l.margin === undefined ? '' : pct(l.margin, l.sales)}</td>
        </tr>))}</tbody>
    </table>
  );
};

/** margin 은 백마진을 뺀 값, back 은 백마진 때문에 줄어든 마진 */
export interface TotalRow { name: string; items: number; qty: number; sales: number; refund: number; margin: number; back: number; cut?: number; lines: MarginLine[] }
const costOf = (r: Pick<TotalRow, 'lines'>, f: (l: MarginLine) => number) => r.lines.reduce((s, l) => s + l.qty * f(l), 0);

/** 합계표: 이름을 누르면 그 안의 제품이 펼쳐진다 */
export const TotalsTable: React.FC<{ title: string; rows: TotalRow[]; cutLabel?: string }> = ({ title, rows, cutLabel }) => {
  const [open, setOpen] = useState<string[]>([]);
  const add = (f: (r: TotalRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const hasBack = rows.some(r => r.refund);
  const cells = (r: Omit<TotalRow, 'name'>) => <>
    <td className={num}>{won(r.items)}</td><td className={num}>{won(r.qty)}</td><td className={num}>{won(r.sales)}{r.refund ? <span className="block text-xs font-bold text-blue-700">(백마진 제외 {won(r.sales - r.refund)})</span> : null}</td>
    <td className={num}>{won(costOf(r, l => l.cost ?? 0))}</td><td className={num}>{won(costOf(r, l => l.ship))}</td><td className={num}>{won(costOf(r, l => l.other) - r.refund)}</td>
    {hasBack && <td className={num}>{r.refund ? won(r.refund) : ''}</td>}
    <td className={`${num} font-bold`}>{won(r.margin)}{r.back ? <span className="block text-xs font-normal text-slate-500">(백마진 전 {won(r.margin + r.back)})</span> : null}</td><td className={num}>{pct(r.margin, r.sales)}</td>{cutLabel && <td className={num}>{won(r.cut ?? 0)}</td>}
  </>;
  const heads = [title, '품목 수', '수량', '매출', '−매입', '−택배비', '−기타비용', ...(hasBack ? ['−백마진'] : []), '=마진', '마진율', ...(cutLabel ? [cutLabel] : [])];
  return (
    <div className={card}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-500"><tr>{heads.map((h, i) => <th key={h} className={`${th} ${i ? 'text-right' : ''} ${h === cutLabel ? '!whitespace-normal break-keep min-w-[110px]' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map(r => {
            const on = open.includes(r.name);
            return (
              <React.Fragment key={r.name}>
                <tr className={on ? 'bg-blue-50' : ''}>
                  <td className={`${td} whitespace-nowrap`}>
                    <button className="font-bold text-blue-700 hover:underline disabled:text-slate-500 disabled:no-underline" disabled={!r.lines.length} aria-expanded={on}
                      onClick={() => setOpen(o => (on ? o.filter(n => n !== r.name) : [...o, r.name]))}><span aria-hidden="true">{on ? '▼' : '▶'}</span> {r.name}</button>
                  </td>
                  {cells(r)}
                </tr>
                {on && <tr><td colSpan={heads.length} className="p-0 pl-4 bg-blue-50 border-b-2 border-blue-200"><ProductTable lines={r.lines} /></td></tr>}
              </React.Fragment>);
          })}
          <tr className="font-bold bg-slate-50"><td className={td}>합계</td>{cells({ items: add(r => r.items), qty: add(r => r.qty), sales: add(r => r.sales), refund: add(r => r.refund), margin: add(r => r.margin), back: add(r => r.back), cut: add(r => r.cut ?? 0), lines: rows.flatMap(r => r.lines) })}</tr>
        </tbody>
      </table>
    </div>
  );
};

const BLUE = '#2563eb';
/** 그래프 축 이름: 축협 (1)·(2) 는 잘려도 구별되게 줄인다 */
const shortName = (s: string) => { const t = s.replace(/^창원시축산농협\((\d)\) /, '축협($1) '); return t.length > 10 ? `${t.slice(0, 10)}…` : t; };
const man = (v: number) => `${Math.round(v / 10000).toLocaleString('ko-KR')}만`;
const axis = { fontSize: 11, fill: '#64748b' };

/** 공급처별 가로 막대. 두 그래프(매출·마진)를 같은 순서로 나란히 놓는다 */
export const SupplierBars: React.FC<{ title: string; data: { name: string; value: number; label: string }[] }> = ({ title, data }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-3 min-w-0">
    <h3 className="font-bold text-sm mb-1">{title}</h3>
    <ResponsiveContainer width="100%" height={Math.max(110, data.length * 28 + 30)}>
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 105, top: 4, bottom: 0 }}>
        <CartesianGrid horizontal={false} stroke="#e2e8f0" />
        <XAxis type="number" tickFormatter={man} tick={axis} tickLine={false} axisLine={false} tickCount={4} />
        <YAxis type="category" dataKey="name" width={116} interval={0} tick={{ fontSize: 11, fill: '#334155' }} tickLine={false} tickFormatter={v => shortName(String(v))} />
        <Tooltip cursor={{ fill: '#f1f5f9' }} formatter={(v: any) => [`${won(Number(v))}원`, title]} />
        <Bar dataKey="value" fill={BLUE} barSize={14} radius={[0, 4, 4, 0]}><LabelList dataKey="label" position="right" style={{ fontSize: 11, fill: '#334155' }} /></Bar>
      </BarChart>
    </ResponsiveContainer>
  </div>
);

export const DayLine: React.FC<{ title: string; data: { date: string; value: number }[] }> = ({ title, data }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-3 min-w-0">
    <h3 className="font-bold text-sm mb-1">{title}</h3>
    <ResponsiveContainer width="100%" height={200}>
      <LineChart data={data} margin={{ left: 4, right: 16, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" />
        <XAxis dataKey="date" tick={axis} tickLine={false} tickFormatter={d => String(d).slice(5).replace('-', '/')} minTickGap={16} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={man} domain={['auto', 'auto']} />
        <Tooltip formatter={(v: any) => [`${won(Number(v))}원`, title]} />
        <Line dataKey="value" stroke={BLUE} strokeWidth={2} dot={{ r: 4, fill: BLUE }} activeDot={{ r: 6 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>
);

/** 상위 5개 (같은 SKU 는 합쳐서) */
export const TopList: React.FC<{ title: string; items: { name: string; main: string; sub: string }[] }> = ({ title, items }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-4 min-w-0">
    <h3 className="font-bold text-sm mb-2">{title}</h3>
    <ol className="space-y-2">{items.map((t, i) => (
      <li key={i} className="flex gap-3 text-sm">
        <span className="w-4 shrink-0 font-bold text-slate-400 tabular-nums">{i + 1}</span>
        <span className={`flex-1 min-w-0 break-keep [overflow-wrap:anywhere] ${i ? '' : 'font-bold'}`}>{t.name}</span>
        <span className="text-right shrink-0"><b className="tabular-nums whitespace-nowrap">{t.main}</b><span className="block text-xs text-slate-500 whitespace-nowrap">{t.sub}</span></span>
      </li>))}</ol>
  </div>
);
