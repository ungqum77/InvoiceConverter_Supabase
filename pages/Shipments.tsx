import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { ArrowDown, ArrowUp, ExternalLink, RefreshCw, Search, Truck, Upload } from 'lucide-react';
import { Button } from '../components/Button';
import { fetchShipments, trackParcels, saveParcelStatus, saveShipments, ShipmentFull, ParcelEvent } from '../services/dbService';
import { shipmentsFromSheet } from '../services/trackingMatch';
import { carrierOf, DIRECT_KINDS, PARCEL_STATUSES, parcelGroups } from '../services/parcel';

/**
 * 보낸 택배 (관리자 전용). 쌓이는 길: 송장 변환(발주서 만들 때 주문 등록) → 택배사, 송장번호 입력하기(송장 채움),
 * 또는 이 화면에서 송장이 찍힌 주문서를 바로 올린다. 같은 송장번호(합포장)는 한 줄이고, 받는 사람이 여럿이면 모두 적는다.
 * 직접배송(송장 칸에 '물류직접배송' 같은 글)은 사람마다 한 줄이고 조회하지 않는다.
 * 조회 못 하는 택배사는 네이버 검색으로 넘긴다.
 * 상태는 서버 함수 track-parcel 로 택배사 홈페이지에서 조회한다. 배송완료는 다시 조회하지 않는다.
 */
type Parcel = {
  id: string; tracking: string; courier: string; receiver: string; address: string; receivers: string[]; addresses: string[]; products: string[]; orders: number;
  date: string; status: string | null; events: ParcelEvent[] | null; checkedAt: string | null; direct: string | null;
};
const BATCH = 10;
const when = (iso: string) => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
const SHOW = 500;
const TONE: Record<string, string> = {
  집하: 'bg-amber-50 text-amber-700 border-amber-200', 배송중: 'bg-blue-50 text-blue-700 border-blue-200',
  배송완료: 'bg-green-50 text-green-700 border-green-200', 정보없음: 'bg-slate-50 text-slate-500 border-slate-200',
  '송장 대기': 'bg-white text-slate-400 border-dashed border-slate-300',
};
DIRECT_KINDS.forEach(k => { TONE[k] = 'bg-violet-50 text-violet-700 border-violet-200'; });
const STATUSES = ['송장 대기', ...PARCEL_STATUSES, ...DIRECT_KINDS];
/** 직접배송은 그 종류, 송장번호가 없으면 '송장 대기', 아직 조회 안 했으면 '정보없음' 으로 센다 */
const statusOf = (p: Parcel) => p.direct ?? (!p.tracking ? '송장 대기' : p.status ?? '정보없음');
const naver = (p: Parcel) => `https://search.naver.com/search.naver?query=${encodeURIComponent(`${p.courier} ${p.tracking}`)}`;
type SortKey = 'date' | 'courier' | 'tracking' | 'receiver' | 'address' | 'products' | 'status';
const COLS: [SortKey, string][] = [['date', '저장일'], ['courier', '택배사'], ['tracking', '송장번호'], ['receiver', '받는 사람'], ['address', '주소'], ['products', '제품'], ['status', '상태']];
const sortVal = (p: Parcel, k: SortKey) => (k === 'products' ? p.products.join(', ') : k === 'status' ? statusOf(p) : p[k]);

const group = (rows: ShipmentFull[]): Parcel[] => {
  const map = new Map<string, Parcel>();
  const groups = parcelGroups(rows);
  for (const r of rows) {
    const { id, direct } = groups.get(r.order_key)!;
    const p = map.get(id) ?? {
      id, tracking: r.tracking_no, courier: r.courier, receiver: '', address: '', receivers: [], addresses: [], products: [], orders: 0,
      date: r.created_at.slice(0, 10), status: r.status, events: r.status_detail, checkedAt: r.checked_at, direct,
    };
    if (r.receiver && !p.receivers.includes(r.receiver)) p.receivers.push(r.receiver);
    if (r.address && !p.addresses.includes(r.address)) p.addresses.push(r.address);
    p.receiver = p.receivers.join(', ');
    p.address = p.addresses.join(' / ');
    p.products.push(r.qty && r.qty > 1 ? `${r.product} ×${r.qty}` : r.product);
    p.orders++;
    map.set(id, p);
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
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try { setParcels(group(await fetchShipments())); } catch (e: any) { alert('불러오기 실패: ' + e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  /** 송장이 찍힌 주문서·발주서를 바로 올려 저장한다 (송장 변환·입력하기를 거치지 않았을 때) */
  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files ?? []);
    e.target.value = '';
    const rows = [], errors: string[] = [];
    for (const f of files) {
      try {
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
        // 송장번호는 화면에 보이는 글자 그대로 (앞자리 0, 긴 숫자 보존)
        const r = shipmentsFromSheet(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }) as unknown[][]);
        if (r.error) errors.push(`${f.name}: ${r.error}`); else rows.push(...r.rows);
      } catch (err: any) { errors.push(`${f.name}: ${err.message}`); }
    }
    try {
      if (rows.length) await saveShipments(rows);
      alert([`송장 ${rows.length}건을 저장했습니다.`, ...errors].join('\n'));
    } catch (err: any) { alert('저장 실패: ' + err.message); }
    load();
  };

  const filtered = useMemo(() => {
    const q = query.replace(/\s+/g, '').toLowerCase();
    return parcels.filter(p => (!status || statusOf(p) === status)
      && (!q || [p.tracking, p.receiver, p.address, p.courier, ...p.products].join('|').replace(/\s+/g, '').toLowerCase().includes(q)))
      .sort((a, b) => !sort ? 0 : (sort.desc ? -1 : 1) * sortVal(a, sort.key).localeCompare(sortVal(b, sort.key), 'ko', { numeric: true }));
  }, [parcels, query, status, sort]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    parcels.forEach(p => { const s = statusOf(p); c[s] = (c[s] ?? 0) + 1; });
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
    setProgress(targets.length < list.length ? `바로 조회 못 하는 택배사 ${list.length - targets.length}건은 건너뛰었습니다. 상태를 누르면 네이버에서 볼 수 있습니다.` : '');
  };

  const pending = filtered.filter(p => p.tracking && !p.direct && p.status !== '배송완료');
  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100 align-top';

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-8 min-h-screen space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Truck size={24} /> 보낸 택배</h1>
          <p className="text-sm text-slate-500 mt-1 break-keep">송장 변환에서 발주서를 만들면 주문이 등록되고, '택배사, 송장번호 입력하기'를 하면 송장이 채워집니다. 그 과정을 안 거쳤으면 송장이 찍힌 주문서를 바로 올리세요. 같은 송장번호(합포장)는 한 줄이고 받는 사람을 모두 적습니다. 직접배송은 사람마다 한 줄입니다. 상태를 누르면 자세한 기록을 보고, 제목을 누르면 정렬합니다.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={load}>새로고침</Button>
          <Button variant="secondary" size="sm" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()}>송장 찍힌 주문서 올리기</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" multiple className="hidden" onChange={onUpload} />
          <Button size="sm" icon={<Truck size={14} />} disabled={!!progress.startsWith('조회 중') || !pending.length} onClick={() => track(pending)}>
            배송완료 아닌 {pending.length}건 상태 조회
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {['', ...STATUSES].map(s => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-lg font-bold border ${status === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            {s || `전체 ${parcels.length}`}{s ? ` ${counts[s] ?? 0}` : ''}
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
            {COLS.map(([k, h]) => (
              <th key={k} className={th}>
                <button className="inline-flex items-center gap-0.5 hover:text-slate-900" title="눌러서 정렬"
                  onClick={() => setSort(s => (s?.key !== k ? { key: k, desc: false } : s.desc ? null : { key: k, desc: true }))}>
                  {h}{sort?.key === k && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                </button>
              </th>
            ))}
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={7} className="p-8 text-center text-slate-400">불러오는 중…</td></tr>}
            {!loading && filtered.slice(0, SHOW).map(p => {
              const s = statusOf(p);
              return (
                <React.Fragment key={p.id}>
                  <tr>
                    <td className={`${td} whitespace-nowrap`}>{p.date}</td>
                    <td className={`${td} whitespace-nowrap`}>{p.courier}</td>
                    <td className={`${td} font-mono whitespace-nowrap`}>{p.tracking}</td>
                    <td className={`${td} ${p.receivers.length > 1 ? 'min-w-[160px] break-keep' : 'whitespace-nowrap'}`}>
                      {p.receiver}{p.receivers.length > 1 && <span className="ml-1 text-amber-700">({p.receivers.length}명)</span>}
                    </td>
                    <td className={`${td} min-w-[200px] break-keep`}>{p.address}</td>
                    <td className={`${td} min-w-[200px] break-keep`}>
                      {p.products.join(', ')}{p.orders > 1 && <span className="ml-1 text-amber-700">(합포장 {p.orders}건)</span>}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      {p.direct ? <span className={`px-2.5 py-1 rounded-full border font-bold ${TONE[s]}`}>{s}</span>
                      : p.tracking ? (
                        <button onClick={() => { setOpen(open === p.id ? null : p.id); if (!p.events?.length && carrierOf(p.courier)) track([p]); }}
                          className={`px-2.5 py-1 rounded-full border font-bold ${TONE[s] ?? TONE['정보없음']}`} title="자세히 보기">
                          {p.status ?? '조회 전'}
                        </button>
                      ) : <span className={`px-2.5 py-1 rounded-full border font-bold ${TONE[s]}`}>{s}</span>}
                    </td>
                  </tr>
                  {open === p.id && (
                    <tr><td colSpan={7} className="bg-slate-50 px-4 py-3 border-b border-slate-200">
                      {!carrierOf(p.courier) && (
                        <div className="text-amber-700 break-keep">
                          "{p.courier || '택배사 없음'}"은(는) 여기서 바로 조회하지 못합니다 (CJ·롯데·로젠·우체국·한진만).{' '}
                          <a href={naver(p)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-bold text-blue-700 underline">
                            네이버에서 조회 <ExternalLink size={12} />
                          </a>
                        </div>
                      )}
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
            {!loading && !filtered.length && <tr><td colSpan={7} className="p-8 text-center text-slate-400">보낸 택배가 없습니다. 송장이 찍힌 주문서를 올리거나, 발주서를 만들면 여기에 쌓입니다.</td></tr>}
          </tbody>
        </table>
        {filtered.length > SHOW && <div className="p-3 text-xs text-slate-500">앞의 {SHOW}건만 보입니다. 검색이나 상태로 좁혀 주세요. (상태 조회는 {pending.length}건 전부 합니다)</div>}
      </div>
    </div>
  );
};
