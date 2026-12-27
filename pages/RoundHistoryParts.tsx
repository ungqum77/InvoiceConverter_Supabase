import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { MarginLine } from '../services/marginSplitXlsx';
import { supplierGroup } from '../services/report';
import { DayDelta, totalsBy } from '../services/roundHistory';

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

const md = (date: string) => date.slice(5).replace('-', '/');
const dayName = (d: DayDelta) => (d.days > 1 ? `${md(d.date)}*` : md(d.date));
const sumOf = (lines: MarginLine[], k: 'qty' | 'sales' | 'margin') => lines.reduce((s, l) => s + (l[k] ?? 0), 0);

/** 하루 판매 막대. 취소가 더 많은 날은 0 아래로 내려간다 */
export const DayBars: React.FC<{ title: string; metric: 'sales' | 'margin'; days: DayDelta[] }> = ({ title, metric, days }) => (
  <div className="bg-white rounded-xl border border-slate-200 p-3 min-w-0">
    <h3 className="font-bold text-sm mb-1">{title}</h3>
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={days.map(d => ({ name: dayName(d), value: sumOf(d.lines, metric) }))} margin={{ left: 4, right: 16, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" />
        <XAxis dataKey="name" tick={axis} tickLine={false} minTickGap={2} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={man} />
        <ReferenceLine y={0} stroke="#94a3b8" />
        <Tooltip cursor={{ fill: '#f1f5f9' }} formatter={(v: any) => [`${won(Number(v))}원`, title]} />
        <Bar dataKey="value" fill={BLUE} maxBarSize={32} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
    {days.some(d => d.days > 1) && <p className="text-xs text-amber-700 break-keep">* 앞날 기록이 빠져 여러 날 치가 합쳐진 값: {days.filter(d => d.days > 1).map(d => `${md(d.date)} ${d.days}일 치`).join(', ')}</p>}
  </div>
);

const METRICS = [['sales', '매출'], ['margin', '마진'], ['qty', '수량']] as const;
const WEEK = 7;

/** 공급처 × 날짜 교차표. 7일씩 보여 주고, 공급처를 누르면 제품별로 펼쳐진다 */
export const DayCross: React.FC<{ days: DayDelta[] }> = ({ days }) => {
  const [metric, setMetric] = useState<'qty' | 'sales' | 'margin'>('sales');
  const [back, setBack] = useState(0);   // 최근에서 몇 쪽 앞인지
  const [open, setOpen] = useState<string[]>([]);
  const end = days.length - back * WEEK;
  const shown = days.slice(Math.max(0, end - WEEK), end);
  const rowsBy = (key: 'supplier' | 'sku', only?: string) => {
    const map = new Map<string, { key: string; name: string; values: number[]; total: number }>();
    shown.forEach((d, i) => totalsBy(only ? d.lines.filter(l => supplierGroup(l.supplier, l.appliance) === only) : d.lines, key).forEach(t => {
      const r = map.get(t.key) ?? { key: t.key, name: t.name, values: shown.map(() => 0), total: 0 };
      r.values[i] = t[metric]; r.total += t[metric];
      map.set(t.key, r);
    }));
    return [...map.values()].sort((a, b) => b.total - a.total);
  };
  const rows = rowsBy('supplier');
  const max = Math.max(1, ...rows.flatMap(r => r.values));
  const sums = shown.map(d => sumOf(d.lines, metric));
  const text = (v: number) => (metric === 'qty' ? won(v) : (v / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 1 }));
  const cell = (v: number, i: number, shade = false) => (
    <td key={i} title={metric === 'qty' ? `${won(v)}개` : `${won(v)}원`} className={`${num} ${v < 0 ? 'text-red-700' : v ? '' : 'text-slate-400'}`}
      style={shade && v > 0 ? { backgroundColor: `rgba(37, 99, 235, ${(0.35 * v) / max})` } : undefined}>{text(v)}</td>);
  const page = 'px-3 py-1.5 rounded-lg border border-slate-200 font-bold text-slate-600 disabled:text-slate-300';
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <span className="font-bold">공급처별 하루 판매</span>
        <span className="text-slate-500">{metric === 'qty' ? '단위 개' : '단위 만원'}{metric === 'margin' ? ' · 백마진 빼기 전' : ''}</span>
        {METRICS.map(([k, name]) => (
          <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)}
            className={`px-3 py-1.5 rounded-lg font-bold border ${metric === k ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200'}`}>{name}</button>))}
        <div className="flex-1" />
        {days.length > WEEK && <>
          <button className={page} disabled={end <= WEEK} onClick={() => setBack(back + 1)}>◀ 이전 날짜</button>
          <button className={page} disabled={!back} onClick={() => setBack(back - 1)}>다음 날짜 ▶</button>
        </>}
      </div>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-500"><tr>
          <th className={th}>공급처</th>
          {shown.map(d => <th key={d.date} className={`${th} text-right`}>{md(d.date)}{d.days > 1 && <span className="block text-xs text-amber-700">{d.days}일 치</span>}</th>)}
          <th className={`${th} text-right`}>합계</th>
        </tr></thead>
        <tbody>
          {rows.map(r => {
            const on = open.includes(r.key);
            return (
              <React.Fragment key={r.key}>
                <tr>
                  <td className={`${td} break-keep min-w-[130px]`}>
                    <button className="font-bold text-blue-700 hover:underline text-left" aria-expanded={on} onClick={() => setOpen(o => (on ? o.filter(k => k !== r.key) : [...o, r.key]))}><span aria-hidden="true">{on ? '▼' : '▶'}</span> {r.name}</button>
                  </td>
                  {r.values.map((v, i) => cell(v, i, true))}
                  <td className={`${num} font-bold`}>{text(r.total)}</td>
                </tr>
                {on && rowsBy('sku', r.key).map(p => (
                  <tr key={p.key} className="text-xs bg-slate-50"><td className={`${td} pl-8 break-keep [overflow-wrap:anywhere]`}>{p.name}</td>{p.values.map((v, i) => cell(v, i))}<td className={`${num} font-bold`}>{text(p.total)}</td></tr>))}
              </React.Fragment>);
          })}
          <tr className="font-bold bg-slate-50"><td className={td}>합계</td>{sums.map((v, i) => cell(v, i))}{cell(sums.reduce((a, b) => a + b, 0), -1)}</tr>
        </tbody>
      </table>
    </div>
  );
};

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
