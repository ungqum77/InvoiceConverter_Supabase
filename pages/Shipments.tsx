import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { ArrowDown, ArrowUp, Download, ExternalLink, Pencil, RefreshCw, Search, Truck, Upload } from 'lucide-react';
import { Button } from '../components/Button';
import { BusyOverlay } from '../components/BusyOverlay';
import {
  fetchShipments, trackParcels, saveParcelStatus, saveShipments, clearParcelStatus, updateShipmentTracking, fetchOrderRounds,
  fetchOrderFiles, saveOrderFile, downloadOrderFile, OrderFileRow, ShipmentFull, ShipmentRow, ParcelEvent,
} from '../services/dbService';
import { mergeWithSaved, shipmentsFromSheet, trackingWrites } from '../services/trackingMatch';
import { cellRef } from '../services/xlsxPaint';
import { carrierOf, DIRECT_KINDS, PARCEL_STATUSES, parcelGroups } from '../services/parcel';

/**
 * 보낸 택배 (관리자 전용). 쌓이는 길: 송장 변환(발주서 만들 때 주문 등록) → 택배사, 송장번호 입력하기(송장 채움),
 * 또는 이 화면에서 송장이 찍힌 주문서를 바로 올린다. 같은 송장번호(합포장)는 한 줄이고, 받는 사람이 여럿이면 모두 적는다.
 * 직접배송(송장 칸에 '물류직접배송' 같은 글)은 사람마다 한 줄이고 조회하지 않는다.
 * 조회 못 하는 택배사는 네이버 검색으로 넘긴다.
 * 상태는 서버 함수 track-parcel 로 택배사 홈페이지에서 조회한다. 배송완료는 다시 조회하지 않는다.
 * 송장·택배사를 고쳐 저장하면, 보관한 키토·다온 원본 주문서에 채워 양식 그대로 다시 내려받을 수 있다.
 */
type Parcel = {
  id: string; tracking: string; courier: string; receiver: string; address: string; receivers: string[]; addresses: string[]; products: string[]; orders: number;
  date: string; status: string | null; events: ParcelEvent[] | null; checkedAt: string | null; direct: string | null;
  keys: string[]; project: string; round: string;
};
type Rounds = Map<string, { project: string; round: string }>;
type Edit = { courier: string; tracking: string };
const PROJECT_NAME: Record<string, string> = { KITO: '키토', DAON: '다온' };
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

const group = (rows: ShipmentFull[], rounds: Rounds): Parcel[] => {
  const map = new Map<string, Parcel>();
  const groups = parcelGroups(rows);
  for (const r of rows) {
    const { id, direct } = groups.get(r.order_key)!;
    const p = map.get(id) ?? {
      id, tracking: r.tracking_no, courier: r.courier, receiver: '', address: '', receivers: [], addresses: [], products: [], orders: 0,
      date: r.created_at.slice(0, 10), status: r.status, events: r.status_detail, checkedAt: r.checked_at, direct,
      keys: [], project: rounds.get(r.order_key)?.project ?? '', round: rounds.get(r.order_key)?.round ?? '',
    };
    p.keys.push(r.order_key);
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
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const [show, setShow] = useState(SHOW);
  const [project, setProject] = useState('');
  const [round, setRound] = useState('');
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [editing, setEditing] = useState<{ id: string } & Edit | null>(null);
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState<OrderFileRow[]>([]);
  const [showFiles, setShowFiles] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState<string | null>(null);
  /** 일하는 동안 로딩을 띄우고, 끝나면 로딩을 내린 뒤에 알림을 보여 준다 */
  const working = async (label: string, job: () => Promise<string | void>) => {
    setBusy(label);
    await new Promise(r => setTimeout(r, 30)); // 무거운 일 전에 로딩부터 그려지게
    let msg: string | void;
    try { msg = await job(); } catch (e: any) { msg = '실패: ' + e.message; }
    setBusy(null);
    if (msg) setTimeout(() => alert(msg), 30);
  };

  /** DB 에 저장된 목록만 다시 읽는다 (택배사 조회는 하지 않음) */
  const load = async () => {
    setLoading(true);
    try {
      const [rows, rounds, list] = await Promise.all([fetchShipments(), fetchOrderRounds(), fetchOrderFiles()]);
      setParcels(group(rows, rounds));
      setFiles(list);
    } finally { setLoading(false); }
  };
  const reload = () => working('불러오는 중…', load);
  useEffect(() => { reload(); }, []);

  /**
   * 키토·다온 주문서 올리기: 새 주문이 있으면 원본으로 보관하고(예전 원본은 지우지 않음), 송장이 있는 줄은 KEY 로 저장한다.
   * 파일에 송장이 없는 줄은 저장된 송장을 지키고, 저장된 송장이 바뀌면 먼저 묻는다.
   */
  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list: File[] = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length) working(`주문서 ${list.length}개 읽는 중…`, () => uploadFiles(list));
  };
  const uploadFiles = async (list: File[]) => {
    const saved = new Map<string, Edit>();
    parcels.forEach(p => p.keys.forEach(k => saved.set(k, { courier: p.courier, tracking: p.tracking })));
    const read: { f: File; keyHeader: string; rows: ShipmentRow[] }[] = [], msgs: string[] = [];
    for (const f of list) {
      try {
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
        // 송장번호는 화면에 보이는 글자 그대로 (앞자리 0, 긴 숫자 보존)
        const r = shipmentsFromSheet(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }) as unknown[][]);
        if (r.error) msgs.push(`${f.name}: ${r.error}`); else read.push({ f, keyHeader: r.keyHeader, rows: r.rows });
      } catch (err: any) { msgs.push(`${f.name}: ${err.message}`); }
    }
    const merged = read.map(x => ({ ...x, ...mergeWithSaved(x.rows, saved) }));
    const changed = merged.flatMap(x => x.changed);
    if (changed.length && !window.confirm(`이미 저장된 송장 ${changed.length}건이 파일 내용으로 바뀝니다.\n(화면에서 고친 송장이면 예전 값으로 돌아갈 수 있습니다)\n\n계속할까요?`)) return;
    for (const [i, x] of merged.entries()) {
      setBusy(`저장 중 ${i + 1} / ${merged.length}: ${x.f.name}`);
      try {
        await saveShipments(x.rows);
        if (x.changed.length) await clearParcelStatus(x.changed);
        const kept = await saveOrderFile(x.f, x.f.name, x.keyHeader, x.rows.map(r => r.order_key));
        msgs.push(`${x.f.name}: 주문 ${x.rows.length}건 (송장 있음 ${x.rows.filter(r => r.tracking_no).length}건) 저장, ${kept === 'known' ? '이미 보관된 원본의 주문이라 송장만 업데이트' : '새 원본으로 보관'}`);
      } catch (err: any) { msgs.push(`${x.f.name}: 저장 실패 ${err.message}`); }
    }
    setBusy('불러오는 중…');
    await load();
    return msgs.join('\n');
  };

  const editCount = Object.keys(edits).length;
  const saveEdits = () => working(`수정한 ${editCount}줄 저장 중…`, async () => {
    setSaving(true);
    try {
      for (const [id, ed] of Object.entries(edits) as [string, Edit][]) {
        const p = parcels.find(x => x.id === id);
        if (p) await updateShipmentTracking(p.keys, ed.courier.trim(), ed.tracking.trim());
      }
      setEdits({});
      await load();
      return '저장했습니다.';
    } finally { setSaving(false); }
  });

  /** 보관한 원본 파일에 지금 저장된 송장·택배사를 채워 같은 이름으로 내려받는다 */
  const fillAndDownload = async (f: OrderFileRow) => {
    {
      const wb = XLSX.read(await downloadOrderFile(f.file_path), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }) as unknown[][];
      const byKey = new Map<string, Edit>();
      parcels.forEach(p => p.keys.forEach(k => byKey.set(k, { courier: p.courier, tracking: p.tracking })));
      const { writes, filled, error } = trackingWrites(aoa, f.key_header, k => byKey.get(k));
      if (error) return error;
      const range = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
      for (const w of writes) {
        ws[cellRef(w.c, w.r)] = { t: 's', v: w.v };
        range.e.c = Math.max(range.e.c, w.c);
      }
      ws['!ref'] = XLSX.utils.encode_range(range);
      XLSX.writeFile(wb, f.file_name);
      return `${f.file_name}: 주문 ${aoa.length - 1}줄 중 ${filled}줄에 송장을 채웠습니다.`;
    }
  };
  const downloadOriginal = (f: OrderFileRow) => working('파일 만드는 중…', () => fillAndDownload(f));
  const downloadAll = () => working('파일 만드는 중…', async () => {
    const msgs: string[] = [];
    for (const [i, f] of scopedFiles.entries()) {
      setBusy(`파일 만드는 중 ${i + 1} / ${scopedFiles.length}`);
      msgs.push(await fillAndDownload(f).catch((e: any) => `${f.file_name}: 실패 ${e.message}`));
    }
    return msgs.join('\n');
  });

  const projects = useMemo(() => [...new Set(parcels.map(p => p.project).filter(Boolean))].sort(), [parcels]);
  const roundsOf = useMemo(() => [...new Set<string>(parcels.filter(p => !project || p.project === project).map(p => p.round).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a, 'ko', { numeric: true })), [parcels, project]);
  const scoped = useMemo(() => parcels.filter(p => (!project || p.project === project) && (!round || p.round === round)), [parcels, project, round]);
  const scopedFiles = useMemo(() => {
    const keys = new Set(scoped.flatMap(p => p.keys));
    return files.filter(f => f.order_keys.some(k => keys.has(k)));
  }, [files, scoped]);

  const filtered = useMemo(() => {
    const q = query.replace(/\s+/g, '').toLowerCase();
    return scoped.filter(p => (!status || statusOf(p) === status)
      && (!q || [p.tracking, p.receiver, p.address, p.courier, ...p.products].join('|').replace(/\s+/g, '').toLowerCase().includes(q)))
      .sort((a, b) => !sort ? 0 : (sort.desc ? -1 : 1) * sortVal(a, sort.key).localeCompare(sortVal(b, sort.key), 'ko', { numeric: true }));
  }, [scoped, query, status, sort]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    scoped.forEach(p => { const s = statusOf(p); c[s] = (c[s] ?? 0) + 1; });
    return c;
  }, [scoped]);

  /** 조회해서 화면과 DB 에 적는다 */
  const track = (list: Parcel[]) => working('배송 상태 조회 중…', async () => {
    const targets = list.filter(p => carrierOf(p.courier));
    let failedCount = 0;
    for (let i = 0; i < targets.length; i += BATCH) {
      if (targets.length > BATCH) setBusy(`배송 상태 조회 중 ${i} / ${targets.length}`);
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
        failedCount += failed.length;
      } catch (e: any) { return `조회 실패 (${i}건까지 했습니다): ${e.message}`; }
    }
    if (list.length === 1) return; // 한 줄 조회는 펼친 기록으로 충분
    return [`${targets.length}건 조회를 마쳤습니다.`,
      failedCount ? `${failedCount}건은 택배사 사이트에서 답이 없어 예전 상태로 두었습니다.` : '',
      targets.length < list.length ? `바로 조회 못 하는 택배사 ${list.length - targets.length}건은 건너뛰었습니다. 상태를 누르면 네이버에서 볼 수 있습니다.` : ''].filter(Boolean).join('\n');
  });

  const pending = filtered.filter(p => p.tracking && !p.direct && p.status !== '배송완료');
  const th = 'px-2 py-2 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1.5 border-b border-slate-100 align-top';

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-8 min-h-screen space-y-4">
      <BusyOverlay text={busy} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><Truck size={24} /> 보낸 택배</h1>
          <p className="text-sm text-slate-500 mt-1 break-keep">송장 변환에서 발주서를 만들면 주문이 등록되고, '택배사, 송장번호 입력하기'를 하면 송장이 채워집니다. 그 과정을 안 거쳤으면 키토·다온 주문서(송장이 찍혀 있어도, 없어도 됨)를 바로 올리세요. 처음 올린 원본은 계속 보관되고, 나중에 올린 파일은 주문 KEY 로 송장·택배사만 업데이트합니다. 같은 송장번호(합포장)는 한 줄이고 받는 사람을 모두 적습니다. 직접배송은 사람마다 한 줄입니다. 상태를 누르면 자세한 기록을 보고, 제목을 누르면 정렬합니다. 연필을 눌러 송장·택배사를 고치고 저장하면, 보관한 키토·다온 원본 주문서에 채워 양식 그대로 내려받을 수 있습니다.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={reload}>새로고침</Button>
          <Button variant="secondary" size="sm" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()} title="여러 파일을 한꺼번에 고를 수 있습니다">키토·다온 주문서 올리기</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" multiple className="hidden" onChange={onUpload} />
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => setShowFiles(v => !v)}>원본 양식으로 내려받기 ({scopedFiles.length})</Button>
          <Button size="sm" icon={<Truck size={14} />} disabled={!!busy || !pending.length} onClick={() => track(pending)}>
            배송완료 아닌 {pending.length}건 상태 조회
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={project} onChange={e => { setProject(e.target.value); setRound(''); }} className="px-2 py-1.5 rounded-lg border border-slate-200 font-bold">
          <option value="">프로젝트 전체</option>
          {projects.map(x => <option key={x} value={x}>{PROJECT_NAME[x] ?? x}</option>)}
        </select>
        <select value={round} onChange={e => setRound(e.target.value)} className="px-2 py-1.5 rounded-lg border border-slate-200 font-bold">
          <option value="">회차 전체</option>
          {roundsOf.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
        {parcels.some(p => !p.project) && <span className="text-xs text-slate-400 break-keep">판매 기록과 이어지지 않은 택배는 '전체'에서만 보입니다.</span>}
      </div>

      {editCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-amber-300 bg-amber-50 text-sm">
          <span className="font-bold text-amber-800">수정한 {editCount}줄이 아직 저장되지 않았습니다.</span>
          <Button size="sm" disabled={saving} onClick={saveEdits}>{saving ? '저장 중…' : '저장'}</Button>
          <Button variant="secondary" size="sm" disabled={saving} onClick={() => setEdits({})}>모두 취소</Button>
        </div>
      )}

      {showFiles && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
          {scopedFiles.length > 1 && <Button size="sm" icon={<Download size={14} />} disabled={editCount > 0} onClick={downloadAll}>{scopedFiles.length}개 모두 내려받기</Button>}
          <div className="font-bold text-slate-800 order-first">보관한 원본 주문서 {project || round ? `(${[PROJECT_NAME[project] ?? project, round].filter(Boolean).join(' ')})` : ''}</div>
          </div>
          <p className="text-xs text-slate-500 break-keep">지금 저장된 송장번호·택배사를 채워 원래 파일 이름과 양식 그대로 내려받습니다. 택배사·운송장번호 열이 없으면 맨 뒤에 붙입니다. 칸 색·글꼴 같은 서식은 빠질 수 있습니다.</p>
          {editCount > 0 && <div className="text-amber-700 font-bold">고친 내용을 먼저 저장해야 파일에 들어갑니다.</div>}
          {!scopedFiles.length && <div className="text-slate-400 break-keep">보관한 원본이 없습니다. '키토·다온 주문서 올리기'로 올리거나, 송장 변환·'택배사, 송장번호 입력하기'를 하면 자동으로 보관됩니다.</div>}
          {scopedFiles.map(f => (
            <div key={f.id} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
              <span className="font-bold break-all">{f.file_name}</span>
              <span className="text-xs text-slate-400">주문 {f.order_keys.length}건 · {when(f.created_at)} 보관</span>
              <Button size="sm" icon={<Download size={14} />} disabled={editCount > 0} className="ml-auto" onClick={() => downloadOriginal(f)}>내려받기</Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {['', ...STATUSES].map(s => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-lg font-bold border ${status === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>
            {s || `전체 ${scoped.length}`}{s ? ` ${counts[s] ?? 0}` : ''}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="이름·주소·제품·송장번호"
            className="w-64 pl-8 pr-3 py-1.5 rounded-lg border border-slate-200" />
        </div>
      </div>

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
            {!loading && filtered.slice(0, show).map(p => {
              const s = statusOf(p);
              const ed = edits[p.id];
              const inp = 'px-1.5 py-1 rounded border border-slate-300 text-xs';
              return (
                <React.Fragment key={p.id}>
                  <tr className={ed ? 'bg-amber-50' : ''}>
                    <td className={`${td} whitespace-nowrap`}>{p.date}</td>
                    {editing?.id === p.id ? (
                      <td colSpan={2} className={td}>
                        <div className="flex flex-wrap items-center gap-1">
                          <input className={`${inp} w-24`} value={editing.courier} placeholder="택배사" onChange={e => setEditing({ ...editing, courier: e.target.value })} />
                          <input className={`${inp} w-36 font-mono`} value={editing.tracking} placeholder="송장번호" onChange={e => setEditing({ ...editing, tracking: e.target.value })} />
                          <Button size="sm" onClick={() => {
                            const same = editing.courier.trim() === p.courier && editing.tracking.trim() === p.tracking;
                            setEdits(({ [p.id]: _, ...rest }) => (same ? rest : { ...rest, [p.id]: { courier: editing.courier.trim(), tracking: editing.tracking.trim() } }));
                            setEditing(null);
                          }}>확인</Button>
                          <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>취소</Button>
                        </div>
                        {p.orders > 1 && <div className="text-amber-700 mt-1 break-keep">이 줄에 묶인 주문 {p.orders}건이 함께 바뀝니다.</div>}
                      </td>
                    ) : (
                      <>
                        <td className={`${td} whitespace-nowrap`}>{ed ? ed.courier : p.courier}</td>
                        <td className={`${td} font-mono`}>
                          <div className="flex items-center gap-1 whitespace-nowrap">
                            {ed ? ed.tracking : p.tracking}
                            <button title="송장·택배사 고치기" className="text-slate-400 hover:text-blue-700"
                              onClick={() => setEditing({ id: p.id, ...(ed ?? { courier: p.courier, tracking: p.tracking }) })}><Pencil size={12} /></button>
                          </div>
                          {ed && <div className="font-sans text-amber-800 font-bold break-keep">수정함: {p.courier || '(없음)'} {p.tracking || '(없음)'} → {ed.courier || '(없음)'} {ed.tracking || '(없음)'}</div>}
                        </td>
                      </>
                    )}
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
        {filtered.length > show && (
          <div className="p-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{filtered.length}건 중 {show}건이 보입니다. (상태 조회는 {pending.length}건 전부 합니다)</span>
            <Button variant="secondary" size="sm" onClick={() => setShow(s => s + SHOW)}>{Math.min(SHOW, filtered.length - show)}건 더 보기</Button>
            <Button variant="secondary" size="sm" onClick={() => setShow(filtered.length)}>전체 보기</Button>
          </div>
        )}
      </div>
    </div>
  );
};
