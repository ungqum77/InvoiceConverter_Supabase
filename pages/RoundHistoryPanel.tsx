import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { Button } from '../components/Button';
import { SalesRecord } from '../types';
import { BackMarginRow, fetchRoundDaily, fetchRoundDailyAll, fetchRoundDailyTotals, syncRounds } from '../services/dbService';
import { applyBackMargins, dailyLines, dayDeltas, recordLines, RoundDailyRow, RoundDailyTotal, roundNoIn, totalsBy } from '../services/roundHistory';
import { COOP_CUT, countItems, groupTotals, MarginLine, writeMarginXlsx } from '../services/marginSplitXlsx';
import { roundLabel, supplierGroup } from '../services/report';
import { RoundBackMargin } from './RoundBackMargin';
import { SupplierChecks } from './SupplierChecks';
import { card, DayBars, DayCross, num, pct, ProductTable, SupplierBars, td, th, TopList, TotalsTable, won } from './RoundHistoryParts';

/** 키토 회차 기록: 이번 회차는 열 때마다 지금 판매량으로 다시 저장하고, 날짜별 기록과 지난 회차를 보여 준다. */
const diff = (n: number) => (n > 0 ? `+${won(n)}` : won(n));
const roundNoOf = (r: SalesRecord) => roundNoIn(r.round_name);

export const RoundHistoryPanel: React.FC<{
  records: SalesRecord[]; product: Map<string, { coopGroup?: string; category?: string }>; backMargins: BackMarginRow[]; onBackMargin: (r: BackMarginRow) => void;
}> = ({ records, product, backMargins, onBackMargin }) => {
  const [totals, setTotals] = useState<RoundDailyTotal[]>([]);
  const [busy, setBusy] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [picked, setPicked] = useState<{ round: number; date: string } | null>(null);   // date 가 비면 정산 기록
  const [base, setBase] = useState<MarginLine[] | null>(null);   // 백마진을 빼기 전

  const kito = useMemo(() => records.filter(r => r.project === 'KITO' && roundNoOf(r)), [records]);
  const daysOf = (round: number) => totals.filter(t => t.round_no === round);   // 최근 날짜가 먼저
  const rounds = useMemo(() => [...new Set<number>([...totals.map(t => t.round_no), ...kito.map(roundNoOf)])].sort((a, b) => b - a), [totals, kito]);

  const load = async () => {
    setBusy(true);
    setSyncError('');
    try { await syncRounds(); } catch (e: any) { setSyncError(e.message); }
    try {
      const t = await fetchRoundDailyTotals();
      setTotals(t);
      const first = t.length ? Math.max(...t.map(x => x.round_no)) : Math.max(0, ...kito.map(roundNoOf));
      const round = picked?.round ?? first;
      setPicked(round ? { round, date: t.find(x => x.round_no === round)?.snap_date ?? '' } : null);
    } catch (e: any) { setSyncError(e.message); } finally { setBusy(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  useEffect(() => {
    setBase(null);
    if (!picked) return;
    if (!picked.date) { setBase(recordLines(kito.filter(r => roundNoOf(r) === picked.round), product)); return; }
    let live = true;
    fetchRoundDaily(picked.round, picked.date).then(r => { if (live) setBase(dailyLines(r)); }).catch(e => { if (live) setSyncError(e.message); });
    return () => { live = false; };
  }, [picked, kito, product]);

  const round = picked?.round;
  const [snaps, setSnaps] = useState<{ round: number; rows: (RoundDailyRow & { snap_date: string })[] } | null>(null);   // 그 회차의 모든 날짜
  useEffect(() => {
    if (!round || !totals.some(t => t.round_no === round)) return;
    let live = true;
    fetchRoundDailyAll(round).then(rows => { if (live) setSnaps({ round, rows }); }).catch(e => { if (live) setSyncError(e.message); });
    return () => { live = false; };
  }, [round, totals]);

  const days = picked ? daysOf(picked.round) : [];
  const day = days.find(d => d.snap_date === picked?.date);
  // 누적 판매·수익 탭에서 차수별로 적은 백마진('17회 12차')도 같은 회차면 함께 뺀다
  const back = useMemo(() => backMargins.filter(b => b.project === 'KITO' && roundNoIn(b.round_label) === picked?.round), [backMargins, picked]);
  const [checked, setChecked] = useState<string[]>([]);   // 업체. 비면 전체
  const shown = useMemo(() => base && base.filter(l => !checked.length || checked.includes(supplierGroup(l.supplier, l.appliance))), [base, checked]);
  // 앞 회차 기록이 있으면 이 회차는 시작부터 저장된 것이라 첫날도 하루 판매량으로 본다
  const deltas = useMemo(() => (snaps && snaps.round === round ? dayDeltas(snaps.rows, totals.some(t => t.round_no < snaps.round)) : [])
    .map(d => ({ ...d, lines: d.lines.filter(l => !checked.length || checked.includes(supplierGroup(l.supplier, l.appliance))) })), [snaps, round, totals, checked]);
  const supplierNames = useMemo(() => totalsBy(base ?? [], 'supplier').sort((a, b) => b.sales - a.sales).map(s => s.name), [base]);
  const lines = useMemo(() => shown && applyBackMargins(shown, back), [shown, back]);
  const { groups, suppliers, skus } = useMemo(() => {
    if (!shown || !lines) return { groups: [], suppliers: [], skus: [] };
    const before = groupTotals(shown), beforeSup = new Map(totalsBy(shown, 'supplier').map(t => [t.key, t.margin]));
    return {
      groups: groupTotals(lines).map((g, i) => ({ ...g, back: before[i].margin - g.margin })),
      suppliers: totalsBy(lines, 'supplier').map(t => ({ ...t, back: beforeSup.get(t.key)! - t.margin })).sort((a, b) => b.margin - a.margin),
      skus: totalsBy(lines, 'sku'),
    };
  }, [shown, lines]);
  const total = groups.reduce((a, g) => ({ refund: a.refund + g.refund, sales: a.sales + g.sales, margin: a.margin + g.margin, back: a.back + g.back }), { refund: 0, sales: 0, margin: 0, back: 0 });
  const over = [...new Set(back.map(b => b.sku))].map(sku => ({ sku, entered: back.reduce((s, b) => s + (b.sku === sku ? b.qty : 0), 0), sold: (base ?? []).reduce((s, l) => s + (l.sku === sku ? l.qty : 0), 0) })).filter(o => o.entered > o.sold);
  /** 백마진을 적을 회차 이름: 정산 기록이 있는 회차는 그 제품의 마지막 차수로 적어야 누적 판매·수익 탭에도 나온다 */
  const labelOf = (sku: string) => {
    const rec = picked?.date ? undefined : kito.filter(r => roundNoOf(r) === picked?.round && r.product_sku === sku).at(-1);
    return rec ? roundLabel(rec) : `${picked?.round}회`;
  };
  const missing = lines?.filter(l => l.margin === undefined).length ?? 0;

  const download = async () => {
    try {
      const title = `키토 ${picked!.round}회차${picked!.date ? ` ${picked!.date}` : ''}${checked.length ? ` 업체 ${checked.length}곳` : ''}`;
      const data = await writeMarginXlsx(lines!, title, (checked.length ? `고른 업체만 담았습니다: ${checked.join(', ')}. ` : '') + (total.refund ? `매출은 계산서 금액 그대로입니다. 백마진으로 돌려준 ${won(total.refund)}원을 제외한 매출은 ${won(total.sales - total.refund)}원입니다. 전액 돌려준 갯수는 '(백마진)' 줄로 나눴고, 매입 0원에 돌려준 돈을 기타비용으로 넣어 마진이 0원입니다. ` : '') + (picked!.date
        ? `매입 단가·택배비·기타비용은 ${picked!.date} 에 저장된 값이고, 택배비는 1개당 1건으로 계산했습니다.`
        : '매입 단가·택배비·기타비용은 정산할 때 저장한 값입니다. 택배비(1개)는 저장된 택배비 합계를 수량으로 나눈 평균입니다.'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `${title.replace(/\s+/g, '_')}_공급처별_매출마진_축협${COOP_CUT * 100}%감소.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e: any) { alert('매출·마진 엑셀을 만들지 못했습니다: ' + e.message); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 p-3 text-sm">
        <span className="font-bold">키토 회차</span>
        {rounds.map(r => (
          <button key={r} onClick={() => setPicked({ round: r, date: daysOf(r)[0]?.snap_date ?? '' })}
            className={`px-3 py-1.5 rounded-lg font-bold border ${picked?.round === r ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200'}`}>
            {r}회차{daysOf(r)[0]?.round_status === 'open' ? ' (진행 중)' : ''}
          </button>
        ))}
        <div className="flex-1" />
        <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} isLoading={busy} onClick={load}>지금 판매량 가져오기</Button>
      </div>

      {syncError && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm break-keep [overflow-wrap:anywhere]">
          <AlertTriangle size={14} className="inline mr-1" /><b>지금 판매량을 가져오지 못했습니다.</b> 아래는 마지막으로 저장된 기록입니다. ({syncError})
        </div>
      )}
      {busy && !lines && <div className="p-10 text-center text-slate-400">키토 판매량을 가져오는 중…</div>}

      {picked && lines && (
        <>
          <SupplierChecks names={supplierNames} checked={checked} onChange={setChecked} />
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3 bg-white rounded-xl border border-slate-200 p-4">
            <div><div className="text-xs text-slate-500">매출</div><div className="text-2xl font-bold tabular-nums">{won(total.sales)}원</div>{total.refund ? <div className="text-sm font-bold text-blue-700 tabular-nums">(백마진 제외 {won(total.sales - total.refund)}원)</div> : null}</div>
            <div><div className="text-xs text-slate-500">{total.back ? '백마진 뺀 마진' : '마진'} (부가세 내기 전)</div><div className="text-2xl font-bold tabular-nums">{won(total.margin)}원 <span className="text-base text-slate-500">{pct(total.margin, total.sales)}</span></div>{total.back ? <div className="text-xs text-slate-500">빼기 전 {won(total.margin + total.back)}원 − 백마진 제품의 마진 {won(total.back)}원</div> : null}</div>
            <div className="text-sm text-slate-500 break-keep">
              {day ? <>{day.snap_date} 기록 · {new Date(day.saved_at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 저장{day.round_status === 'closed' ? ' · 마감' : ''}</> : '송장.com 정산 기록'}
            </div>
            <div className="flex-1" />
            <Button size="sm" icon={<Download size={14} />} onClick={download}>매출·마진 엑셀 내려받기</Button>
          </div>
          {missing > 0 && <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm break-keep">매입가를 모르는 {missing}줄은 매출에만 들어가고 마진에서는 빠졌습니다.</div>}

          {over.length > 0 && <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm break-keep">백마진 갯수가 이 기록의 판매 수량보다 많습니다: {over.map(o => `${o.sku} 백마진 ${won(o.entered)}개 / 판매 ${won(o.sold)}개`).join(', ')}. 판매 수량까지만 뺐습니다.</div>}

          <RoundBackMargin key={picked.round} rows={back} lines={base!} labelOf={labelOf} onSaved={onBackMargin} />

          <TotalsTable title="구분" rows={groups} cutLabel={`가상 마진 (축협 ${COOP_CUT * 100}% 감소)`} />

          <div className="grid md:grid-cols-2 gap-5">
            <TopList title="마진을 가장 많이 남긴 제품" items={[...skus].sort((a, b) => b.margin - a.margin).slice(0, 5).map(t => ({ name: t.name, main: `${won(t.margin)}원`, sub: `${won(t.qty)}개 · 마진율 ${pct(t.margin, t.sales)}` }))} />
            <TopList title="가장 많이 팔린 제품" items={[...skus].sort((a, b) => b.qty - a.qty).slice(0, 5).map(t => ({ name: t.name, main: `${won(t.qty)}개`, sub: `매출 ${won(t.sales)}원` }))} />
          </div>

          <div className="grid lg:grid-cols-2 gap-5">
            <SupplierBars title="공급처별 마진" data={suppliers.map(s => ({ name: s.name, value: s.margin, label: `${won(s.margin / 10000)}만 · ${pct(s.margin, s.sales)}` }))} />
            <SupplierBars title="공급처별 매출" data={suppliers.map(s => ({ name: s.name, value: s.sales, label: `${won(s.sales / 10000)}만` }))} />
          </div>
          <TotalsTable title="공급처" rows={suppliers} />

          {deltas.length > 0 && <>
            <div className="grid lg:grid-cols-2 gap-5">
              <DayBars title="하루 매출" metric="sales" days={deltas} />
              <DayBars title="하루 마진 (백마진 빼기 전)" metric="margin" days={deltas} />
            </div>
            <DayCross key={`${picked.round}|${checked.join()}`} days={deltas} />
          </>}
          {days.length === 1 && !deltas.length && !busy && <div className="p-4 bg-white rounded-xl border border-slate-200 text-sm text-slate-500 break-keep">하루 판매 그래프와 교차표는 기록이 이틀 치 이상 쌓이면 나옵니다. 지금은 {days[0].snap_date} 하루 기록만 있습니다.</div>}

          {days.length > 0 && (
            <div className={card}>
              <div className="px-3 py-2 font-bold text-sm">날짜별 기록{checked.length ? ' (전체 업체)' : ''} <span className="font-normal text-slate-500">날짜를 누르면 그날 값을 봅니다. 괄호는 바로 앞 기록에서 늘어난 만큼입니다.</span></div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500"><tr>{['날짜', '수량', '매출', back.length ? '마진 (백마진 빼기 전)' : '마진'].map((h, i) => <th key={h} className={`${th} ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody>{days.map((d, i) => {
                  const prev = days[i + 1];
                  const cell = (k: 'qty' | 'sales' | 'margin') => <td className={num}>{won(d[k])}{prev && <span className="ml-1 text-xs text-slate-500">({diff(d[k] - prev[k])})</span>}</td>;
                  return (
                    <tr key={d.snap_date} className={d.snap_date === picked.date ? 'bg-blue-50' : ''}>
                      <td className={`${td} whitespace-nowrap`}><button className="font-bold text-blue-700 underline" onClick={() => setPicked({ round: picked.round, date: d.snap_date })}>{d.snap_date}</button>{d.round_status === 'closed' ? ' 마감' : ''}</td>
                      {cell('qty')}{cell('sales')}{cell('margin')}
                    </tr>);
                })}</tbody>
              </table>
            </div>
          )}

          <details className={card}>
            <summary className="cursor-pointer px-3 py-2 font-bold text-sm">제품별로 보기 ({countItems(lines)}개)</summary>
            <ProductTable lines={lines} />
          </details>
        </>
      )}
    </div>
  );
};
