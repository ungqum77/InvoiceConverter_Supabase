import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, Truck } from 'lucide-react';
import { Button } from '../components/Button';
import { fetchShipments, trackParcels, saveParcelStatus, ShipmentFull, ParcelEvent } from '../services/dbService';
import { carrierOf, PARCEL_STATUSES } from '../services/parcel';

/**
 * 보낸 택배 (관리자 전용): 송장번호 되돌려 넣기 때 저장한 목록. 같은 송장번호(합포장)는 한 줄로 보인다.
 * 상태는 서버 함수 track-parcel 로 택배사 홈페이지에서 조회한다. 배송완료는 다시 조회하지 않는다.
 */
type Parcel = {
  tracking: string; courier: string; receiver: string; address: string; products: string[]; orders: number;
  date: string; status: string | null; events: ParcelEvent[] | null; checkedAt: string | null;
};
const BATCH = 10;
const when = (iso: string) => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
const SHOW = 500;
const TONE: Record<string, string> = {
  집하: 'bg-amber-50 text-amber-700 border-amber-200', 배송중: 'bg-blue-50 text-blue-700 border-blue-200',
  배송완료: 'bg-green-50 text-green-700 border-green-200', 정보없음: 'bg-slate-50 text-slate-500 border-slate-200',
};

const group = (rows: ShipmentFull[]): Parcel[] => {
  const map = new Map<string, Parcel>();
  for (const r of rows) {
    const p = map.get(r.tracking_no) ?? {
      tracking: r.tracking_no, courier: r.courier, receiver: r.receiver, address: r.address, products: [], orders: 0,
      date: r.created_at.slice(0, 10), status: r.status, events: r.status_detail, checkedAt: r.checked_at,
    };
    p.products.push(r.qty && r.qty > 1 ? `${r.product} ×${r.qty}` : r.product);
    p.orders++;
    map.set(r.tracking_no, p);
  }
  return [...map.values()];
};

export const Shipments: React.FC = () => {
  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [progress, setProgress] = useState('');

  const load = async () => {
    setLoading(true);
    try { setParcels(group(await fetchShipments())); } catch (e: any) { alert('불러오기 실패: ' + e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = query.replace(/\s+/g, '').toLowerCase();
    return parcels.filter(p => (!status || (p.status ?? '정보없음') === status)
      && (!q || [p.tracking, p.receiver, p.address, p.courier, ...p.products].join('|').replace(/\s+/g, '').toLowerCase().includes(q)));
  }, [parcels, query, status]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    parcels.forEach(p => { const s = p.status ?? '조회 전'; c[s] = (c[s] ?? 0) + 1; });
    return c;
  }, [parcels]);

  /** 조회해서 화면과 DB 에 적는다 */
  const track = async (list: Parcel[]) => {
    const targets = list.filter(p => carrierOf(p.courier));
    for (let i = 0; i < targets.length; i += BATCH) {
      setProgress(`조회 중 ${i} / ${targets.length}`);
      const batch = targets.slice(i, i + BATCH);
      try {
        const results = await trackParcels(batch.map(p => ({ carrier: carrierOf(p.courier)!, tracking: p.tracking })));
        await Promise.all(results.filter(r => !r.error).map(r => saveParcelStatus(r.tracking, r.status, r.events)));
        const byNo = new Map(results.map(r => [r.tracking, r]));
        setParcels(ps => ps.map(p => {
          const r = byNo.get(p.tracking);
          return r ? { ...p, status: r.error ? p.status : r.status, events: r.error ? p.events : r.events, checkedAt: r.error ? p.checkedAt : new Date().toISOString() } : p;
        }));
        const failed = results.filter(r => r.error);
        if (failed.length) console.warn('배송 조회 실패', failed);
      } catch (e: any) { alert('조회 실패: ' + e.message); break; }
    }
    setProgress(targets.length < list.length ? `택배사를 모르는 ${list.length - targets.length}건은 건너뛰었습니다 (CJ·롯데·로젠·우체국만)` : '');
  };

  const pending = filtered.filter(p => p.status !== '배송완료');
  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100 align-top';

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-8 min-h-screen space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Truck size={24} /> 보낸 택배</h1>
          <p className="text-sm text-slate-500 mt-1 break-keep">송장번호 되돌려 넣기를 할 때 저장됩니다. 같은 송장번호(합포장)는 한 줄입니다. 상태를 누르면 자세한 기록을 봅니다.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={load}>새로고침</Button>
          <Button size="sm" icon={<Truck size={14} />} disabled={!!progress.startsWith('조회 중') || !pending.length} onClick={() => track(pending)}>
            배송완료 아닌 {pending.length}건 상태 조회
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {['', ...PARCEL_STATUSES].map(s => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-lg font-bold border ${status === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            {s || `전체 ${parcels.length}`}{s ? ` ${s === '정보없음' ? (counts['정보없음'] ?? 0) + (counts['조회 전'] ?? 0) : counts[s] ?? 0}` : ''}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="이름·주소·제품·송장번호"
            className="w-64 pl-8 pr-3 py-1.5 rounded-lg border border-slate-200" />
        </div>
      </div>
      {progress && <div className="text-sm text-blue-700">{progress}</div>}

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr>
            {['저장일', '택배사', '송장번호', '받는 사람', '주소', '제품', '상태'].map(h => <th key={h} className={th}>{h}</th>)}
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={7} className="p-8 text-center text-slate-400">불러오는 중…</td></tr>}
            {!loading && filtered.slice(0, SHOW).map(p => {
              const s = p.status ?? '정보없음';
              return (
                <React.Fragment key={p.tracking}>
                  <tr>
                    <td className={`${td} whitespace-nowrap`}>{p.date}</td>
                    <td className={`${td} whitespace-nowrap`}>{p.courier}</td>
                    <td className={`${td} font-mono whitespace-nowrap`}>{p.tracking}</td>
                    <td className={`${td} whitespace-nowrap`}>{p.receiver}</td>
                    <td className={`${td} min-w-[200px] break-keep`}>{p.address}</td>
                    <td className={`${td} min-w-[200px] break-keep`}>
                      {p.products.join(', ')}{p.orders > 1 && <span className="ml-1 text-amber-700">(합포장 {p.orders}건)</span>}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      <button onClick={() => { setOpen(open === p.tracking ? null : p.tracking); if (!p.events?.length && carrierOf(p.courier)) track([p]); }}
                        className={`px-2.5 py-1 rounded-full border font-bold ${TONE[s] ?? TONE['정보없음']}`} title="자세히 보기">
                        {p.status ?? '조회 전'}
                      </button>
                    </td>
                  </tr>
                  {open === p.tracking && (
                    <tr><td colSpan={7} className="bg-slate-50 px-4 py-3 border-b border-slate-200">
                      {!carrierOf(p.courier) && <div className="text-amber-700">"{p.courier || '택배사 없음'}"은(는) 조회할 수 없습니다 (CJ·롯데·로젠·우체국만).</div>}
                      {p.events?.length ? (
                        <table className="text-xs">
                          <thead className="text-slate-500"><tr>{['시간', '장소', '상태', '내용'].map(h => <th key={h} className="px-2 py-1 text-left font-bold">{h}</th>)}</tr></thead>
                          <tbody>
                            {p.events.map((e, i) => (
                              <tr key={i}><td className="px-2 py-1 whitespace-nowrap">{e.time}</td><td className="px-2 py-1 whitespace-nowrap">{e.location}</td>
                                <td className="px-2 py-1 whitespace-nowrap font-bold">{e.status}</td><td className="px-2 py-1 break-keep">{e.description}</td></tr>
                            ))}
                          </tbody>
                        </table>
                      ) : carrierOf(p.courier) && <div className="text-slate-500">배송 기록이 없습니다{p.checkedAt ? ` (마지막 조회 ${when(p.checkedAt)})` : ''}.</div>}
                      {p.checkedAt && p.events?.length ? <div className="text-slate-400 mt-1">마지막 조회 {when(p.checkedAt)}</div> : null}
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
            {!loading && !filtered.length && <tr><td colSpan={7} className="p-8 text-center text-slate-400">보낸 택배가 없습니다. 송장번호 되돌려 넣기를 하면 여기에 쌓입니다.</td></tr>}
          </tbody>
        </table>
        {filtered.length > SHOW && <div className="p-3 text-xs text-slate-500">앞의 {SHOW}건만 보입니다. 검색이나 상태로 좁혀 주세요. (상태 조회는 {pending.length}건 전부 합니다)</div>}
      </div>
    </div>
  );
};
