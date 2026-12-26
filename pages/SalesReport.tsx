import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LabelList, Cell } from 'recharts';
import { Download, Printer, RefreshCw, AlertTriangle, Trash2 } from 'lucide-react';
import { Button } from '../components/Button';
import { HometaxPanel } from './HometaxPanel';
import { InvoiceSplitPanel } from './InvoiceSplitPanel';
import { RoundHistoryPanel } from './RoundHistoryPanel';
import { SupplierChecks } from './SupplierChecks';
import { ReportTabGuide, Tab } from './ReportTabGuide';
import { StatementCheckPanel } from './StatementCheckPanel';
import { ActualProfitPanel } from './ActualProfitPanel';
import { BackMarginTransferPanel } from './BackMarginTransferPanel';
import { SalesRecord } from '../types';
import { fetchRoundSalesRecords, fetchProducts, deleteSalesRecords, fetchBackMargins, saveBackMargin, BackMarginRow } from '../services/dbService';
import { PROJECT_LABEL, Project } from '../services/project';
import { backMarginLosses } from '../services/roundHistory';
import {
  byRound, byProduct, bySupplier, supplierOf, roundLabel, coopRows, coopGroupTotals, coopMonthly, coopItems, NO_GROUP, backMarginByRound, supplierGroup, coopGroupOf, APPLIANCE,
} from '../services/report';
import { writeCoopReportXlsx } from '../services/coopReportXlsx';

/**
 * 누적 판매·수익 + 창원시축산농협 보고서 (관리자 전용)
 * 회차가 있는 정산 기록만 센다. 이미 저장된 금액을 그대로 쓰고 새 단가로 다시 계산하지 않는다.
 */
type ProjectFilter = 'ALL' | Project;

const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
const pct = (profit: number, sales: number) => (sales ? `${((profit / sales) * 100).toFixed(1)}%` : '');
const today = () => new Date().toISOString().slice(0, 10);
type SortKey = 'project' | 'supplier' | 'sku' | 'name' | 'qty' | 'sales' | 'profit';
const SORT_COLS: [SortKey, string][] = [['project', '프로젝트'], ['supplier', '업체'], ['sku', 'SKU'], ['name', '제품명'], ['qty', '수량'], ['sales', '매출'], ['profit', '수익']];
const cut = (s: string, n = 16) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 가로 막대: 매출 (막대 끝에 매출·수량). onPick 을 주면 막대를 눌러 고른다 */
/** 매출 글자. 전자제품이 있으면 괄호로 (예: 168,000,000원 (전자제품 40,000,000원)) */
const salesText = (sales: number, appliance?: number) => `${won(sales)}원${appliance ? ` (전자제품 ${won(appliance)}원)` : ''}`;
const SalesBars: React.FC<{ data: { name: string; qty: number; sales: number; appliance?: number }[]; selected?: string; onPick?: (name: string) => void }> = ({ data, selected, onPick }) => (
  <ResponsiveContainer width="100%" height={Math.max(120, data.length * 28 + 30)}>
    <BarChart data={data.map(d => ({ ...d, label: `${salesText(d.sales, d.appliance)} · ${won(d.qty)}개` }))} layout="vertical"
      margin={{ left: 4, right: data.some(d => d.appliance) ? 290 : 150, top: 4, bottom: 4 }}>
      <CartesianGrid horizontal={false} strokeDasharray="3 3" />
      <XAxis type="number" tickFormatter={v => `${Math.round(v / 10000).toLocaleString()}만`} tick={{ fontSize: 11 }} />
      <YAxis type="category" dataKey="name" width={150} interval={0} tick={{ fontSize: 11 }} tickFormatter={v => cut(String(v).replace(/^창원시축산농협\((\d)\) /, '축협($1) '))} />
      <Tooltip formatter={(v: number, _n, item: any) => [`${salesText(v, item.payload.appliance)} · ${won(item.payload.qty)}개`, '매출']} />
      <Bar dataKey="sales" name="매출" barSize={14} radius={[0, 4, 4, 0]} cursor={onPick ? 'pointer' : undefined}
        onClick={(d: any) => onPick?.(d?.payload?.name ?? d?.name)}>
        {data.map(d => <Cell key={d.name} fill={!selected || d.name === selected ? '#2563eb' : '#bfdbfe'} />)}
        <LabelList dataKey="label" position="right" style={{ fontSize: 11, fill: '#334155' }} />
      </Bar>
    </BarChart>
  </ResponsiveContainer>
);

type ProductInfo = { coopGroup?: string; category?: string; ramenPacks?: number; name?: string; vatType?: string; backMargin?: number };

/** 한 회차의 백마진 갯수 입력: 단가표에 백마진(1개당)이 있거나 이미 적은 제품만 */
const BackMarginEditor: React.FC<{ project: string; round: string; records: SalesRecord[]; info: Map<string, ProductInfo>; saved: BackMarginRow[]; onSaved: (r: BackMarginRow) => void }> =
  ({ project, round, records, info, saved, onSaved }) => {
    const items = byProduct(records.filter(r => (r.project || 'UNKNOWN') === project && roundLabel(r) === round))
      .map(p => {
        const row = saved.find(b => b.project === project && b.round_label === round && b.sku === p.sku);
        return { ...p, row, unit: row?.unit_amount ?? info.get(p.sku.trim().toUpperCase())?.backMargin ?? 0 };
      })
      .filter(p => p.unit > 0);
    const save = async (p: typeof items[number], text: string) => {
      const qty = Math.max(0, Math.round(Number(text.replace(/[,\s]/g, '')) || 0));
      if (qty === (p.row?.qty ?? 0)) return;
      const row = { project, round_label: round, sku: p.sku, qty, unit_amount: p.unit };
      try { await saveBackMargin(row); onSaved(row); } catch (e: any) { alert('백마진 저장 실패: ' + e.message); }
    };
    if (!items.length) return <div className="text-slate-500 whitespace-normal">이 회차에는 백마진 제품이 없습니다. 단가표 화면의 "백마진(1개당)" 칸에 금액을 넣은 제품만 나옵니다.</div>;
    return (
      <div className="space-y-1">
        <div className="text-slate-500 whitespace-normal">돌려준 갯수를 적으면 갯수 × 1개당 금액(3.3% 원천세 포함 전액)을 수익에서 뺍니다. 1개당 금액이 판매가 전액이면 물건을 안 보낸 것으로 보고 그 제품의 수익만 뺍니다. 0 이면 지웁니다.</div>
        <table className="text-xs">
          <thead className="text-slate-500"><tr>{['SKU', '제품명', '판매 수량', '1개당', '백마진 갯수', '돌려준 돈'].map(h => <th key={h} className="px-2 py-1 text-left font-bold">{h}</th>)}</tr></thead>
          <tbody>
            {items.map(p => (
              <tr key={p.sku}>
                <td className="px-2 py-1 font-mono">{p.sku}</td><td className="px-2 py-1 whitespace-normal break-keep">{p.name}</td>
                <td className="px-2 py-1 text-right tabular-nums">{won(p.qty)}</td><td className="px-2 py-1 text-right tabular-nums">{won(p.unit)}원</td>
                <td className="px-2 py-1"><input className="w-20 border rounded px-2 py-0.5 text-right" inputMode="numeric" defaultValue={p.row?.qty || ''}
                  onBlur={e => save(p, e.target.value)} /></td>
                <td className="px-2 py-1 text-right tabular-nums">{p.row ? `${won(p.row.qty * p.row.unit_amount)}원` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

const saveBook = (sheets: [string, Record<string, unknown>[]][], fileName: string) => {
  const wb = XLSX.utils.book_new();
  sheets.forEach(([name, rows]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name));
  XLSX.writeFile(wb, fileName);
};

export const SalesReport: React.FC = () => {
  const [tab, setTab] = useState<Tab>('sum');
  const [records, setRecords] = useState<SalesRecord[]>([]);
  const [productInfo, setProductInfo] = useState(new Map<string, ProductInfo>());
  const [backMargins, setBackMargins] = useState<BackMarginRow[]>([]);
  const [openBM, setOpenBM] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState<ProjectFilter>('ALL');
  // 축협 보고서 범위: 회차 하나 또는 기간
  const [coopRound, setCoopRound] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // 업체·제품별 판매: 회차 하나 또는 전체, 업체 하나 또는 전체
  const [drillRound, setDrillRound] = useState('');
  const [drillSupplier, setDrillSupplier] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'sales', desc: true });

  const load = async () => {
    setLoading(true);
    try {
      const [recs, products, bms] = await Promise.all([fetchRoundSalesRecords(), fetchProducts(), fetchBackMargins()]);
      setRecords(recs);
      setBackMargins(bms);
      setProductInfo(new Map(products.map(p => [p.sku.trim().toUpperCase(), { coopGroup: p.coopGroup, category: p.category, ramenPacks: p.ramenPacks, name: p.name, vatType: p.vatType, backMargin: p.backMargin }])));
    } catch (e: any) { alert('불러오기 실패: ' + e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => records.filter(r => project === 'ALL' || r.project === project), [records, project]);
  const onBackMargin = (row: BackMarginRow) => setBackMargins(list => [...list.filter(b => !(b.project === row.project && b.round_label === row.round_label && b.sku === row.sku)), ...(row.qty ? [row] : [])]);
  // 누적 판매·수익: 체크한 업체만 (체크가 없으면 전체). 축협 보고서 등 다른 탭에는 영향이 없다
  const [picked, setPicked] = useState<string[]>([]);
  // 축협은 (1) 가전제품 / (2) 가전제품 외 로 나눈 이름을 업체로 쓴다
  const groupName = useCallback((supplier: string, sku: string) => supplierGroup(supplier, coopGroupOf(productInfo.get(sku.trim().toUpperCase())) === APPLIANCE), [productInfo]);
  const named = useMemo(() => filtered.map(r => ({ ...r, settle_supplier: groupName(supplierOf(r), r.product_sku) })), [filtered, groupName]);
  const supplierNames = useMemo(() => bySupplier(named).map(s => s.name), [named]);
  const sumRecs = useMemo(() => named.filter(r => !picked.length || picked.includes(r.settle_supplier)), [named, picked]);
  const rounds = useMemo(() => {
    const bms = backMarginLosses(records, backMargins).filter(b => !picked.length || picked.includes(groupName(b.supplier, b.sku)));
    const loss = backMarginByRound(bms), refunds = backMarginByRound(bms.map(b => ({ ...b, qty: 1, unit_amount: b.refund })));
    return byRound(sumRecs).map(r => {
      const key = `${r.project}|${r.round}`, backMargin = loss.get(key) ?? 0;
      return { ...r, backMargin, refund: refunds.get(key) ?? 0, net: r.profit - backMargin };
    });
  }, [records, backMargins, sumRecs, picked, groupName]);
  const products = useMemo(() => byProduct(sumRecs), [sumRecs]);
  const total = useMemo(() => rounds.reduce((a, r) => ({
    qty: a.qty + r.qty, sales: a.sales + r.sales, purchase: a.purchase + r.purchase, shipping: a.shipping + r.shipping,
    other: a.other + r.other, profit: a.profit + r.profit, missing: a.missing + r.missing, backMargin: a.backMargin + r.backMargin, refund: a.refund + r.refund, net: a.net + r.net,
  }), { qty: 0, sales: 0, purchase: 0, shipping: 0, other: 0, profit: 0, missing: 0, backMargin: 0, refund: 0, net: 0 }), [rounds]);
  const chart = rounds.map(r => ({ name: `${PROJECT_LABEL[r.project as Project] ?? r.project} ${r.round}`, 매출: r.sales, 순수익: r.net }));

  // ── 축협
  const roundOptions = useMemo(() => [...new Set(filtered.map(r => `${r.project}|${roundLabel(r)}`))], [filtered]);

  // ── 업체·제품별 판매
  const drillRecs = useMemo(() => sumRecs.filter(r => !drillRound || `${r.project}|${roundLabel(r)}` === drillRound), [sumRecs, drillRound]);
  const supplierSales = useMemo(() => bySupplier(drillRecs), [drillRecs]);
  const supRecs = useMemo(() => drillRecs.filter(r => !drillSupplier || supplierOf(r) === drillSupplier), [drillRecs, drillSupplier]);
  const drillProducts = useMemo(() => byProduct(supRecs).sort((a, b) => b.sales - a.sales), [supRecs]);
  // 고른 범위(회차·업체)의 판매액·수익, 업체를 고르면 회차별로도
  const supRounds = useMemo(() => byRound(supRecs), [supRecs]);
  const supTotal = supRounds.reduce((a, r) => ({ qty: a.qty + r.qty, sales: a.sales + r.sales, purchase: a.purchase + r.purchase, shipping: a.shipping + r.shipping, profit: a.profit + r.profit, missing: a.missing + r.missing }),
    { qty: 0, sales: 0, purchase: 0, shipping: 0, profit: 0, missing: 0 });
  // 표만 정렬한다 (그래프는 늘 매출 순)
  const sortedProducts = useMemo(() => [...drillProducts].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko');
    return sort.desc ? -c : c;
  }), [drillProducts, sort]);
  const drillTotal = drillProducts.reduce((a, p) => ({ qty: a.qty + p.qty, sales: a.sales + p.sales, profit: a.profit + p.profit }), { qty: 0, sales: 0, profit: 0 });
  const TOP = 15;
  const coop = useMemo(() => coopRows(filtered.filter(r => {
    if (coopRound && `${r.project}|${roundLabel(r)}` !== coopRound) return false;
    const d = String(r.order_date || '').slice(0, 10);
    return (!from || d >= from) && (!to || d <= to);
  }), productInfo), [filtered, coopRound, from, to, productInfo]);
  const groups = useMemo(() => coopGroupTotals(coop), [coop]);
  const months = useMemo(() => coopMonthly(coop), [coop]);
  const coopTotal = coop.reduce((a, r) => ({ qty: a.qty + r.qty, amount: a.amount + r.amount, boxes: a.boxes + (r.ramenBoxes ?? 0) }), { qty: 0, amount: 0, boxes: 0 });
  const noGroup = [...new Set(coop.filter(r => r.group === NO_GROUP).map(r => r.sku))];
  const coopScope = coopRound ? coopRound.split('|').map((v, i) => (i === 0 ? PROJECT_LABEL[v as Project] ?? v : v)).join(' ')
    : from || to ? `${from || '처음'} ~ ${to || '지금'}` : '전체 기간';

  /** 발주서를 잘못 만들었을 때: 그 회차의 정산(CRM) 기록을 모두 지운다. 만들어진 발주서 파일은 그대로 */
  const deleteRound = async (r: { project: string; round: string; sales: number }) => {
    const ids = records.filter(x => x.round_name && (x.project || 'UNKNOWN') === r.project && roundLabel(x) === r.round).map(x => x.id);
    const label = `${PROJECT_LABEL[r.project as Project] ?? r.project} ${r.round}`;
    if (!ids.length || !window.confirm(`${label} 정산 기록 ${ids.length}줄(매출 ${won(r.sales)}원)을 모두 삭제할까요?\n되돌릴 수 없습니다.`)) return;
    try { await deleteSalesRecords(ids); alert(`${label} ${ids.length}줄을 삭제했습니다.`); } catch (e: any) { alert('삭제 실패: ' + e.message); }
    load();
  };

  const downloadSum = () => saveBook([
    ['회차별', [...rounds.map(r => ({
      '프로젝트': PROJECT_LABEL[r.project as Project] ?? r.project, '회차': r.round, '날짜': r.firstDate, '수량': r.qty, '매출': r.sales, '백마진 제외 매출': r.sales - r.refund,
      '구매비용': r.purchase, '택배비': r.shipping, '수수료·기타': r.other, '수익': r.profit, '백마진': r.backMargin, '순수익': r.net, '순수익률': pct(r.net, r.sales), '수익 빠진 줄': r.missing || '',
    })), { '프로젝트': '합계', '수량': total.qty, '매출': total.sales, '백마진 제외 매출': total.sales - total.refund, '구매비용': total.purchase, '택배비': total.shipping, '수수료·기타': total.other, '수익': total.profit, '백마진': total.backMargin, '순수익': total.net, '순수익률': pct(total.net, total.sales), '수익 빠진 줄': total.missing || '' }]],
    ['제품별', products.map(p => ({
      '프로젝트': PROJECT_LABEL[p.project as Project] ?? p.project, 'SKU': p.sku, '제품명': p.name, '누적 수량': p.qty, '매출': p.sales, '수익': p.profit, '수익 빠진 줄': p.missing || '',
    }))],
  ], `누적판매수익_${project === 'ALL' ? '전체' : PROJECT_LABEL[project]}${picked.length ? `_업체${picked.length}곳` : ''}_${today()}.xlsx`);

  // 축협에 내는 발주 보고서 (A4 한 장, 결재란): 판매가·매출·수익은 담지 않는다
  const downloadCoop = async () => {
    const bytes = await writeCoopReportXlsx(coopItems(coop), { scope: `${PROJECT_LABEL[project as Project] ?? '키토·다온'} · ${coopScope}`, date: today() });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `창원시축산농협_발주보고서_${coopScope.replace(/[\\/:*?"<>|~ ]+/g, '_')}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100 whitespace-nowrap';
  const num = `${td} text-right tabular-nums`;

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-8 min-h-screen">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">판매·수익 보고</h1>
          <p className="text-sm text-slate-500 mt-1">회차가 있는 정산 기록만 셉니다. 저장할 때의 단가를 그대로 쓰고 다시 계산하지 않습니다.</p>
        </div>
        <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={load}>새로고침</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-5 print:hidden">
        {([['sum', '누적 판매·수익'], ['rounds', '회차 기록 (매일)'], ['coop', '창원시축산농협 보고서'], ['hometax', '홈택스 일괄발급 파일'], ['split', '세금계산서 → 발주처별'], ['check', '거래명세서 검수'], ['actual', '실제 수익 (명세서)'], ['transfer', '빽마진 농협 이체']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-4 py-2 rounded-lg text-sm font-bold border ${tab === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>{label}</button>
        ))}
        <span className="mx-2 h-6 w-px bg-slate-200" />
        {(['ALL', 'KITO', 'DAON'] as ProjectFilter[]).map(f => (
          <button key={f} onClick={() => { setProject(f); setPicked([]); setCoopRound(''); setDrillRound(''); setDrillSupplier(''); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${project === f ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200'}`}>
            {f === 'ALL' ? '전체' : PROJECT_LABEL[f]}
          </button>
        ))}
      </div>

      <ReportTabGuide tab={tab} />

      {loading && <div className="p-10 text-center text-slate-400">불러오는 중…</div>}

      {!loading && tab === 'sum' && (
        <div className="space-y-6">
          <SupplierChecks names={supplierNames} checked={picked} onChange={names => { setPicked(names); setDrillSupplier(''); }} />
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
            {[['판매 수량', `${won(total.qty)}개`], ['매출', `${won(total.sales)}원`], ['구매비용', `${won(total.purchase)}원`],
              ['택배비', `${won(total.shipping)}원`], ['수익', `${won(total.profit)}원 (${pct(total.profit, total.sales)})`],
              ['백마진', `${won(total.backMargin)}원`], ['순수익', `${won(total.net)}원 (${pct(total.net, total.sales)})`]].map(([k, v]) => (
              <div key={k} className="bg-white rounded-xl border border-slate-200 p-4 min-w-0">
                <div className="text-xs text-slate-500">{k}</div><div className={`text-lg font-bold mt-1 break-keep ${k === '순수익' ? 'text-blue-700' : 'text-slate-900'}`}>{v}</div>
                {k === '매출' && total.refund > 0 && <div className="text-xs font-bold text-blue-700 break-keep">(백마진 제외 {won(total.sales - total.refund)}원)</div>}
              </div>
            ))}
          </div>
          {total.missing > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm flex items-center gap-2">
              <AlertTriangle size={14} /> 업체공급가를 몰라 수익을 계산하지 못한 줄 {total.missing}개는 구매비용·수익에서 뺐습니다.
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="font-bold text-slate-800 mb-3">회차별 매출·수익</div>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={v => `${Math.round(v / 10000).toLocaleString()}만`} tick={{ fontSize: 11 }} width={60} />
                  <Tooltip formatter={(v: number) => `${won(v)}원`} />
                  <Legend />
                  <Bar dataKey="매출" fill="#94a3b8" />
                  <Bar dataKey="순수익" fill="#2563eb" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <div className="flex items-center justify-between p-4">
              <div className="font-bold text-slate-800">회차별</div>
              <Button size="sm" icon={<Download size={14} />} onClick={downloadSum} disabled={!rounds.length}>엑셀 내려받기</Button>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['프로젝트', '회차', '날짜', '수량', '매출', '구매비용', '택배비', '수수료·기타', '수익', '백마진', '순수익', '순수익률', '수익 빠진 줄', ''].map(h => <th key={h} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {rounds.map(r => (
                  <React.Fragment key={`${r.project}|${r.round}`}>
                  <tr>
                    <td className={td}>{PROJECT_LABEL[r.project as Project] ?? r.project}</td><td className={td}>{r.round}</td><td className={td}>{r.firstDate}</td>
                    <td className={num}>{won(r.qty)}</td><td className={num}>{won(r.sales)}{r.refund > 0 && <span className="block font-bold text-blue-700">(백마진 제외 {won(r.sales - r.refund)})</span>}</td><td className={num}>{won(r.purchase)}</td>
                    <td className={num}>{won(r.shipping)}</td><td className={num}>{won(r.other)}</td><td className={num}>{won(r.profit)}</td>
                    <td className={num}>
                      <button onClick={() => setOpenBM(openBM === `${r.project}|${r.round}` ? null : `${r.project}|${r.round}`)} className="text-blue-600 hover:underline" title="백마진 갯수 입력">
                        {r.backMargin ? won(r.backMargin) : '입력'}
                      </button>
                    </td>
                    <td className={`${num} font-bold`}>{won(r.net)}</td>
                    <td className={num}>{pct(r.net, r.sales)}</td><td className={`${num} text-amber-700`}>{r.missing || ''}</td>
                    <td className={`${td} text-right`}>
                      {!picked.length && <button onClick={() => deleteRound(r)} title="이 회차 정산 기록 전체 삭제" className="inline-flex items-center gap-1 text-slate-400 hover:text-red-600"><Trash2 size={13} />삭제</button>}
                    </td>
                  </tr>
                  {openBM === `${r.project}|${r.round}` && (
                    <tr><td colSpan={14} className="bg-slate-50 px-4 py-3 border-b border-slate-200">
                      <BackMarginEditor project={r.project} round={r.round} records={filtered} info={productInfo} saved={backMargins}
                        onSaved={onBackMargin} />
                    </td></tr>
                  )}
                  </React.Fragment>
                ))}
                {rounds.length > 0 && (
                  <tr className="bg-slate-50 font-bold text-slate-900">
                    <td className={td} colSpan={3}>합계</td>
                    <td className={num}>{won(total.qty)}</td><td className={num}>{won(total.sales)}{total.refund > 0 && <span className="block text-blue-700">(백마진 제외 {won(total.sales - total.refund)})</span>}</td><td className={num}>{won(total.purchase)}</td>
                    <td className={num}>{won(total.shipping)}</td><td className={num}>{won(total.other)}</td><td className={num}>{won(total.profit)}</td>
                    <td className={num}>{won(total.backMargin)}</td><td className={num}>{won(total.net)}</td>
                    <td className={num}>{pct(total.net, total.sales)}</td><td className={`${num} text-amber-700`}>{total.missing || ''}</td><td className={td} />
                  </tr>
                )}
                {rounds.length === 0 && <tr><td colSpan={14} className="p-6 text-center text-slate-400">회차가 있는 정산 기록이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="font-bold text-slate-800 mr-2">업체·제품별 판매</div>
              <select value={drillRound} onChange={e => { setDrillRound(e.target.value); setDrillSupplier(''); }} className="border rounded-lg px-3 py-1.5 text-sm">
                <option value="">회차 전체</option>
                {roundOptions.map(k => { const [p, r] = k.split('|'); return <option key={k} value={k}>{PROJECT_LABEL[p as Project] ?? p} {r}</option>; })}
              </select>
              <select value={drillSupplier} onChange={e => setDrillSupplier(e.target.value)} className="border rounded-lg px-3 py-1.5 text-sm">
                <option value="">업체 전체</option>
                {supplierSales.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
              {drillSupplier && <button onClick={() => setDrillSupplier('')} className="text-sm text-blue-600 underline">업체 전체 보기</button>}
              <span className="text-xs text-slate-500 ml-auto">업체 막대를 누르면 그 업체의 제품만 봅니다.</span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[['판매 수량', `${won(supTotal.qty)}개`], ['판매액 (매출)', `${won(supTotal.sales)}원`], ['구매비용', `${won(supTotal.purchase)}원`],
                ['택배비', `${won(supTotal.shipping)}원`], ['수익', `${won(supTotal.profit)}원 (${pct(supTotal.profit, supTotal.sales) || '-'})`]].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">{drillSupplier || '전체 업체'} · {k}</div>
                  <div className={`text-lg font-bold mt-0.5 ${k === '수익' ? 'text-blue-700' : 'text-slate-900'}`}>{v}</div>
                </div>
              ))}
            </div>
            {supTotal.missing > 0 && <div className="text-xs text-amber-700">업체공급가를 몰라 수익을 계산하지 못한 줄 {supTotal.missing}개는 구매비용·수익에서 뺐습니다.</div>}

            {drillSupplier && !drillRound && supRounds.length > 0 && (
              <div className="overflow-x-auto">
                <div className="text-sm font-bold text-slate-700 mb-1">{drillSupplier} 회차별 판매액·수익</div>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500"><tr>
                    {['프로젝트', '회차', '날짜', '수량', '판매액', '구매비용', '택배비', '수익', '수익률'].map(h => <th key={h} className={th}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {supRounds.map(r => (
                      <tr key={`${r.project}|${r.round}`}>
                        <td className={td}>{PROJECT_LABEL[r.project as Project] ?? r.project}</td><td className={td}>{r.round}</td><td className={td}>{r.firstDate}</td>
                        <td className={num}>{won(r.qty)}</td><td className={num}>{won(r.sales)}</td><td className={num}>{won(r.purchase)}</td>
                        <td className={num}>{won(r.shipping)}</td><td className={`${num} font-bold`}>{won(r.profit)}</td><td className={num}>{pct(r.profit, r.sales)}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold text-slate-900">
                      <td className={td} colSpan={3}>합계</td>
                      <td className={num}>{won(supTotal.qty)}</td><td className={num}>{won(supTotal.sales)}</td><td className={num}>{won(supTotal.purchase)}</td>
                      <td className={num}>{won(supTotal.shipping)}</td><td className={num}>{won(supTotal.profit)}</td><td className={num}>{pct(supTotal.profit, supTotal.sales)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid lg:grid-cols-2 gap-6">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-700 mb-1">업체별 매출 · 수량 ({supplierSales.length}곳)</div>
                <SalesBars data={supplierSales} selected={drillSupplier} onPick={name => setDrillSupplier(name === drillSupplier ? '' : name)} />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-700 mb-1">
                  {drillSupplier || '전체'} 제품별 매출 · 수량{drillProducts.length > TOP ? ` (상위 ${TOP}개, 전체 ${drillProducts.length}개는 아래 표)` : ''}
                </div>
                <SalesBars data={drillProducts.slice(0, TOP).map(p => ({ name: p.name, qty: p.qty, sales: p.sales }))} />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr>
                  {SORT_COLS.map(([k, h]) => (
                    <th key={k} className={th}>
                      <button onClick={() => setSort(cur => ({ key: k, desc: cur.key === k ? !cur.desc : ['qty', 'sales', 'profit'].includes(k) }))}
                        className={`inline-flex items-center gap-0.5 hover:text-slate-900 ${sort.key === k ? 'text-slate-900' : ''}`}>
                        {h}<span className="text-[10px]">{sort.key === k ? (sort.desc ? '▼' : '▲') : '↕'}</span>
                      </button>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {sortedProducts.map(p => (
                    <tr key={p.sku}>
                      <td className={td}>{PROJECT_LABEL[p.project as Project] ?? p.project}</td><td className={td}>{p.supplier}</td>
                      <td className={`${td} font-mono`}>{p.sku}</td><td className="px-2 py-1.5 border-b border-slate-100 whitespace-normal break-keep">{p.name}</td>
                      <td className={num}>{won(p.qty)}</td><td className={num}>{won(p.sales)}</td><td className={num}>{won(p.profit)}{p.missing ? ' *' : ''}</td>
                    </tr>
                  ))}
                  {drillProducts.length > 0 && (
                    <tr className="bg-slate-50 font-bold text-slate-900">
                      <td className={td} colSpan={4}>합계 ({drillProducts.length}개 제품)</td>
                      <td className={num}>{won(drillTotal.qty)}</td><td className={num}>{won(drillTotal.sales)}</td><td className={num}>{won(drillTotal.profit)}</td>
                    </tr>
                  )}
                  {drillProducts.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-400">판매 기록이 없습니다.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {!loading && tab === 'transfer' && <BackMarginTransferPanel />}
      {!loading && tab === 'actual' && <ActualProfitPanel records={records} project={project} />}
      {!loading && tab === 'check' && <StatementCheckPanel records={records} project={project} />}
      {!loading && tab === 'hometax' && <HometaxPanel records={records} project={project} product={productInfo} />}
      {!loading && tab === 'rounds' && <RoundHistoryPanel records={records} product={productInfo} backMargins={backMargins} onBackMargin={onBackMargin} />}
      {!loading && tab === 'split' && <InvoiceSplitPanel records={records} project={project} />}

      {!loading && tab === 'coop' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select value={coopRound} onChange={e => setCoopRound(e.target.value)} className="border rounded-lg px-3 py-1.5 text-sm">
              <option value="">회차 전체</option>
              {roundOptions.map(k => { const [p, r] = k.split('|'); return <option key={k} value={k}>{PROJECT_LABEL[p as Project] ?? p} {r}</option>; })}
            </select>
            <span className="text-sm text-slate-500 ml-2">기간</span>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="border rounded-lg px-2 py-1 text-sm" />
            <span className="text-slate-400">~</span>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} className="border rounded-lg px-2 py-1 text-sm" />
            <div className="ml-auto flex gap-2">
              <Button variant="secondary" size="sm" icon={<Printer size={14} />} onClick={() => window.print()} disabled={!coop.length}>인쇄</Button>
              <Button size="sm" icon={<Download size={14} />} onClick={downloadCoop} disabled={!coop.length}>발주 보고서 엑셀</Button>
            </div>
          </div>

          {noGroup.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm print:hidden">
              <div className="flex items-center gap-1.5 font-bold"><AlertTriangle size={14} /> 품목군이 지정되지 않은 제품 {noGroup.length}개 — "{NO_GROUP}"로 모았습니다.</div>
              <div className="mt-1">단가표 화면의 "축협 품목군"·"라면 봉수" 칸에서 지정하세요. 제품명으로 짐작해 채우지 않습니다.</div>
              <div className="font-mono text-xs mt-1">{noGroup.join(', ')}</div>
            </div>
          )}

          <div>
            <h2 className="text-xl font-bold text-slate-900">창원시축산농협 판매 보고</h2>
            <p className="text-sm text-slate-500">{PROJECT_LABEL[project as Project] ?? '키토·다온'} · {coopScope} · 축협 금액 = 수량 × 업체공급가 (택배비 제외)</p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <div className="p-3 font-bold text-slate-800">품목군별 소계</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr>{['품목군', '수량', '라면 박스(40봉)', '축협 금액'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {groups.map(g => (
                    <tr key={g.group}><td className={td}>{g.group}</td><td className={num}>{won(g.qty)}</td>
                      <td className={num}>{g.ramenBoxes ? g.ramenBoxes.toLocaleString('ko-KR') : ''}</td><td className={num}>{won(g.amount)}</td></tr>
                  ))}
                  <tr className="font-bold"><td className={td}>합계</td><td className={num}>{won(coopTotal.qty)}</td>
                    <td className={num}>{coopTotal.boxes ? coopTotal.boxes.toLocaleString('ko-KR') : ''}</td><td className={num}>{won(coopTotal.amount)}</td></tr>
                </tbody>
              </table>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3">
              <div className="font-bold text-slate-800 mb-2">월별 합계</div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={months.map(m => ({ name: m.month, '축협 금액': m.amount }))}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tickFormatter={v => `${Math.round(v / 10000).toLocaleString()}만`} tick={{ fontSize: 11 }} width={60} />
                    <Tooltip formatter={(v: number) => `${won(v)}원`} />
                    <Bar dataKey="축협 금액" fill="#16a34a" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['날짜', '프로젝트', '회차', '품목군', '제품명', '수량', '라면 박스', '업체공급가', '축협 금액'].map(h => <th key={h} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {coop.map((r, i) => (
                  <tr key={i}>
                    <td className={td}>{r.date}</td><td className={td}>{r.project}</td><td className={td}>{r.round}</td><td className={td}>{r.group}</td>
                    <td className={`${td} whitespace-normal`}>{r.name}</td><td className={num}>{won(r.qty)}</td>
                    <td className={num}>{r.ramenBoxes ?? ''}</td><td className={num}>{won(r.unitCost)}</td><td className={num}>{won(r.amount)}</td>
                  </tr>
                ))}
                {coop.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-slate-400">이 범위에 축협 정산 기록이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
