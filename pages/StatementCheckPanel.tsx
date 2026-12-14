import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { Product, SalesRecord } from '../types';
import { fetchProducts, readStatement, saveVendorParts } from '../services/dbService';
import { PROJECT_LABEL, Project } from '../services/project';
import { roundLabel } from '../services/report';
import { checkSupplier, norm, OrderedProduct, Part, parseParts, partsText, Statement } from '../services/statementCheck';

/**
 * 거래명세서 검수 (판매·수익 보고 탭). 업체가 보낸 명세서(엑셀·이미지·PDF)를 AI로 읽어
 * 그 회차 정산 기록의 발주 수량·업체공급가와 맞춘다. 금액은 부가세 포함으로 비교한다.
 */
type Doc = { id: number; name: string; status: 'reading' | 'done' | 'error'; error?: string; st?: Statement; supplier: string };

/** 판정 색: loss = 명세서가 더 비싸서 우리가 손해 (빨강), gain = 단가표가 더 비싸서 우리가 이익 (초록), check = 돈과 무관하게 확인 필요 (주황) */
type Tone = 'loss' | 'gain' | 'check';
type V = { t: string; k: Tone };
const TEXT: Record<Tone, string> = { loss: 'text-red-600', gain: 'text-green-700', check: 'text-amber-600' };
const CELL: Record<Tone, string> = { loss: 'bg-red-50 text-red-700 font-bold', gain: 'bg-green-50 text-green-700 font-bold', check: 'bg-amber-50 text-amber-700 font-bold' };
/** 단가표(우리가 아는 값)와 명세서(업체가 청구한 값) 비교: 명세서가 비싸면 손해 */
const price = (ours: number, theirs: number): Tone => (theirs > ours + 2 ? 'loss' : theirs < ours - 2 ? 'gain' : 'check');
const worst = (v: V[]): Tone => (v.some(x => x.k === 'loss') ? 'loss' : v.some(x => x.k === 'check') ? 'check' : 'gain');
const Verdict = ({ v }: { v: V[] }) => (v.length
  ? <>{v.map((x, i) => <span key={i} className={TEXT[x.k]}>{i ? ' · ' : ''}{x.t}</span>)}</>
  : <span className="text-green-700 font-normal">맞음</span>);

const won = (n: number | null | undefined) => (n == null ? '' : Math.round(n).toLocaleString('ko-KR'));
const supplierOf = (r: SalesRecord) => r.settle_supplier || r.supplier_name || '(공급처 없음)';

const fileBody = async (f: File) => {
  if (/\.(xlsx|xls|csv)$/i.test(f.name)) {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    return { text: wb.SheetNames.map(n => `## ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`).join('\n\n') };
  }
  const data = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });
  return { mediaType: f.type || 'application/pdf', data };
};

export const StatementCheckPanel: React.FC<{ records: SalesRecord[]; project: 'ALL' | Project }> = ({ records, project }) => {
  const [products, setProducts] = useState(new Map<string, Product>());
  const [round, setRound] = useState('');
  const [docs, setDocs] = useState<Doc[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});

  useEffect(() => { fetchProducts().then(ps => setProducts(new Map(ps.map(p => [p.id, p])))).catch(e => alert('제품 불러오기 실패: ' + e.message)); }, []);

  const scoped = useMemo(() => records.filter(r => project === 'ALL' || r.project === project), [records, project]);
  const rounds = useMemo(() => {
    const last = new Map<string, string>();
    scoped.forEach(r => { const k = `${r.project}|${roundLabel(r)}`; if (String(r.order_date) > (last.get(k) ?? '')) last.set(k, String(r.order_date)); });
    return [...last].sort((a, b) => b[1].localeCompare(a[1])).map(([k]) => k);
  }, [scoped]);
  useEffect(() => { if (!rounds.includes(round)) setRound(rounds[0] ?? ''); }, [rounds]);

  /** 회차의 공급처 → 제품별 발주 수량·구매비용·택배비 */
  const ordered = useMemo(() => {
    const out = new Map<string, Map<string, OrderedProduct>>();
    scoped.filter(r => `${r.project}|${roundLabel(r)}` === round).forEach(r => {
      const sup = supplierOf(r);
      const byP = out.get(sup) ?? new Map<string, OrderedProduct>();
      const id = r.product_id || r.product_sku || r.product_name;
      const p = byP.get(id) ?? { id, name: r.product_name, qty: 0, purchase: 0, shipping: 0 };
      p.qty += Number(r.quantity) || 0;
      p.purchase += Number(r.total_purchase_amount) || 0;
      p.shipping += Number(r.total_shipping_cost) || 0;
      byP.set(id, p);
      out.set(sup, byP);
    });
    return out;
  }, [scoped, round]);
  const supplierNames = [...ordered.keys()].sort();

  const addFiles = async (list: FileList | File[] | null) => {
    if (!list?.length || !round) return;
    const catalog = Object.fromEntries(supplierNames.map(s => [s, [...ordered.get(s)!.values()].map(p => p.name)]));
    const added = Array.from(list).map((f, i) => ({ f, doc: { id: Date.now() + i, name: f.name, status: 'reading', supplier: '' } as Doc }));
    setDocs(d => [...d, ...added.map(a => a.doc)]);
    await Promise.all(added.map(async ({ f, doc }) => {
      const next: Partial<Doc> = await readStatement({ ...(await fileBody(f)), suppliers: catalog })
        .then((st: Statement) => ({ status: 'done' as const, st, supplier: supplierNames.includes(st.supplier) ? st.supplier : '' }))
        .catch((e: any) => ({ status: 'error' as const, error: e.message }));
      setDocs(d => d.map(x => (x.id === doc.id ? { ...x, ...next } : x)));
    }));
  };

  // 캡처한 화면을 Ctrl+V 로 붙여넣으면 이미지 명세서로 올린다 (글자 붙여넣기는 그대로 둔다)
  const addRef = useRef(addFiles);
  addRef.current = addFiles;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const time = new Date().toTimeString().slice(0, 8);
      const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'))
        .map((f, i) => new File([f], `붙여넣은 캡처 ${time}${i ? `-${i + 1}` : ''}.${f.type.split('/')[1] || 'png'}`, { type: f.type }));
      if (!images.length) return;
      e.preventDefault();
      addRef.current(images);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  /** 구성: 화면에서 고친 것 → 저장된 것 → AI 제안 */
  const partsFor = (p: OrderedProduct, sts: Statement[]): { parts: Part[]; source: string } => {
    if (edits[p.id] !== undefined) return { parts: parseParts(edits[p.id]), source: '고침' };
    const saved = products.get(p.id)?.vendorParts;
    if (saved?.length) return { parts: saved, source: '저장됨' };
    const ai = sts.flatMap(s => s.mapping).find(m => norm(m.product) === norm(p.name));
    return { parts: ai?.parts ?? [], source: ai?.parts.length ? 'AI 제안' : '' };
  };

  const save = async (id: string, parts: Part[]) => {
    try {
      await saveVendorParts(id, parts);
      setProducts(m => { const n = new Map<string, Product>(m); const cur = n.get(id); if (cur) n.set(id, { ...cur, vendorParts: parts }); return n; });
      setEdits(e => { const n = { ...e }; delete n[id]; return n; });
    } catch (e: any) { alert('구성 저장 실패: ' + e.message); }
  };

  const bySupplier = supplierNames.map(s => ({ s, sts: docs.filter(d => d.supplier === s && d.st).map(d => d.st!) })).filter(x => x.sts.length);
  const missing = supplierNames.filter(s => !bySupplier.some(x => x.s === s));

  const th = 'px-2 py-1.5 text-left font-bold whitespace-nowrap';
  const td = 'px-2 py-1 border-b border-slate-100 whitespace-nowrap';
  const num = `${td} text-right tabular-nums`;
  // 긴 판정 문구는 줄을 바꿔 카드 밖으로 나가지 않게 한다 (td 의 whitespace-nowrap 과 같이 쓰면 nowrap 이 이긴다)
  const tdWrap = 'px-2 py-1 border-b border-slate-100 whitespace-normal break-keep';

  return (
    <div className="space-y-4" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
      <div className="flex flex-wrap items-center gap-3 text-sm bg-white rounded-xl border border-slate-200 p-3">
        <label className="flex items-center gap-1.5">회차
          <select value={round} onChange={e => { setRound(e.target.value); setDocs([]); setEdits({}); }} className="border rounded px-2 py-1">
            {rounds.map(r => <option key={r} value={r}>{r.split('|').map((v, i) => (i === 0 ? PROJECT_LABEL[v as Project] ?? v : v)).join(' ')}</option>)}
          </select></label>
        <label className="flex items-center gap-1.5">거래명세서 (엑셀·이미지·PDF, 여러 개)
          <input type="file" multiple accept=".xlsx,.xls,.csv,.pdf,image/png,image/jpeg,image/webp" disabled={!round}
            onChange={e => { addFiles(e.target.files); e.target.value = ''; }} className="text-xs" /></label>
        <span className="text-xs text-slate-500">캡처한 화면은 이 화면에서 <b>Ctrl+V</b>로 붙여넣거나, 파일을 끌어다 놓아도 됩니다. AI(Claude)가 읽고, 한 장에 수십 초 걸립니다.</span>
      </div>

      {docs.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-sm space-y-1">
          {docs.map(d => (
            <div key={d.id} className="flex flex-wrap items-center gap-2">
              {d.status === 'reading' && <Loader2 size={14} className="animate-spin text-slate-400" />}
              {d.status === 'done' && <CheckCircle2 size={14} className="text-green-600" />}
              {d.status === 'error' && <AlertTriangle size={14} className="text-red-600" />}
              <span className="font-medium">{d.name}</span>
              {d.st && <span className="text-slate-500">명세서 공급자: {d.st.supplierAsWritten} {d.st.date}</span>}
              {d.status === 'done' && (
                <select value={d.supplier} onChange={e => setDocs(ds => ds.map(x => (x.id === d.id ? { ...x, supplier: e.target.value } : x)))}
                  className={`border rounded px-2 py-0.5 ${d.supplier ? '' : 'border-red-400'}`}>
                  <option value="">우리 공급처 고르기</option>{supplierNames.map(s => <option key={s}>{s}</option>)}
                </select>
              )}
              {d.st?.notes && <span className="text-amber-700 text-xs">{d.st.notes}</span>}
              {d.error && <span className="text-red-600 text-xs">{d.error}</span>}
              <button onClick={() => setDocs(ds => ds.filter(x => x.id !== d.id))} className="text-slate-400 hover:text-red-600"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}

      {bySupplier.map(({ s, sts }) => {
        const ps = [...ordered.get(s)!.values()];
        const parts = new Map(ps.map(p => [p.id, partsFor(p, sts)]));
        const r = checkSupplier(ps, p => parts.get(p.id)!.parts, sts);
        const totalDiff = r.printedTotal ?? r.stLinesTotal;

        // 택배비: 박스당 단가로 비교하고, 단가표 택배비 0원 제품은 따로 알린다 (합계만 비교하면 0원 때문에 '더 쌈'으로 잘못 보인다)
        const shipUnits = [...new Set(r.products.map(p => Math.round(p.shipUnit)))].sort((a, b) => b - a);
        const stShipUnit = r.shipping.stQty ? r.shipping.stTotal / r.shipping.stQty : null;
        const zero = r.shipping.stTotal > 0 ? r.products.filter(p => Math.round(p.shipUnit) === 0) : [];
        const shipV: V[] = [
          ...(stShipUnit == null ? (r.shipping.ours > 0 ? [{ t: '명세서에 택배비 없음', k: 'check' as Tone }] : [])
            : shipUnits.filter(u => u > 0 && Math.abs(u - stShipUnit) > 1).map(u => ({
              t: `${u > stShipUnit ? '단가표가 더 비쌈' : '명세서가 더 비쌈'} (박스당 단가표 ${won(u)} / 명세서 ${won(stShipUnit)}, ${r.shipping.stQty}박스면 ${won(u * r.shipping.stQty)} / ${won(r.shipping.stTotal)})`,
              k: price(u, stShipUnit),
            }))),
          ...(zero.length ? [{ t: `단가표 택배비 0원: ${zero.map(p => p.name).join(', ')}`, k: 'loss' as Tone }] : []),
        ];
        const problems = r.problems + shipV.length;
        return (
          <div key={s} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <h3 className="text-lg font-bold">{s}</h3>
              <span className={`text-sm font-bold ${problems ? 'text-red-600' : 'text-green-700'}`}>{problems ? `확인할 곳 ${problems}곳` : '문제 없음'}</span>
              <span className="text-base">명세서 청구 <b className="text-xl text-slate-900">{won(totalDiff)}</b>원</span>
              <span className="text-sm">우리 기록(구매+택배) <b>{won(r.ours)}</b>원</span>
              <span className={`text-sm font-bold ${Math.abs(totalDiff - r.ours) > 2 ? TEXT[price(r.ours, totalDiff)] : 'text-slate-500 font-normal'}`}>
                차이 {won(totalDiff - r.ours)}원{totalDiff > r.ours + 2 ? ' (명세서가 더 비쌈)' : totalDiff < r.ours - 2 ? ' (명세서가 더 쌈)' : ''}</span>
              {r.printedTotal != null && Math.abs(r.printedTotal - r.stLinesTotal) > 2 &&
                <span className="text-sm text-red-600 font-bold">명세서 합계({won(r.printedTotal)})가 줄 합계({won(r.stLinesTotal)})와 다름</span>}
            </div>

            <div className="overflow-x-auto"><table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['명세서 품목', '명세서 수량', '우리 발주 (환산)', '단가표 금액', '명세서 단가 (VAT 포함)', '명세서 청구 금액 (VAT 포함)', '판정'].map(h => <th key={h} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {r.items.map(i => {
                  const diffUnits = i.unitIncl == null ? [] : i.ourUnits.filter(u => Math.abs(u - i.unitIncl!) > 1);
                  const priceK: Tone | null = !diffUnits.length ? null : diffUnits.some(u => u < i.unitIncl!) ? 'loss' : 'gain';
                  const qtyK: Tone | null = i.stQty == null || i.orderQty === 0 || i.stQty === i.orderQty ? null : i.stQty > i.orderQty ? 'loss' : 'check';
                  const v: V[] = [
                    ...(i.stQty == null ? [{ t: '명세서에 없음', k: 'check' as Tone }] : i.orderQty === 0 ? [{ t: '발주에 없음', k: 'loss' as Tone }] : []),
                    ...(qtyK ? [{ t: `${i.stQty! > i.orderQty ? '명세서가 더 많음' : '명세서가 더 적음'} (발주 ${i.orderQty} / 명세서 ${i.stQty})`, k: qtyK }] : []),
                    ...(priceK ? [{ t: `${priceK === 'loss' ? '명세서가 더 비쌈' : '단가표가 더 비쌈'} (단가표 ${diffUnits.map(won).join('·')} / 명세서 ${won(i.unitIncl)})`, k: priceK }] : []),
                    ...(i.mathOk === false ? [{ t: '단가×수량 ≠ 금액', k: 'check' as Tone }] : []),
                  ];
                  return (
                    <tr key={i.item}>
                      <td className={td}>{i.item}</td>
                      <td className={`${num} ${qtyK ? CELL[qtyK] : ''}`}>{i.stQty ?? '-'}</td>
                      <td className={num}>{i.orderQty}</td>
                      <td className={`${num} ${priceK ? CELL[priceK] : ''}`}>{i.ourUnits.length ? i.ourUnits.map(won).join(' · ') : '-'}</td>
                      <td className={`${num} ${priceK ? CELL[priceK] : ''}`}>{won(i.unitIncl)}</td>
                      <td className={`${num} font-bold text-sm text-slate-900`}>{won(i.total)}</td>
                      <td className={`${tdWrap} font-bold min-w-[220px]`}><Verdict v={v} /></td>
                    </tr>
                  );
                })}
                <tr className="text-slate-600">
                  <td className={td}>택배비</td><td className={num}>{r.shipping.stQty || '-'}</td><td className={num} />
                  <td className={`${num} ${shipV.length ? CELL[worst(shipV)] : ''}`}>{shipUnits.map(won).join(' · ')}</td>
                  <td className={`${num} ${shipV.length ? CELL[worst(shipV)] : ''}`}>{won(stShipUnit)}</td>
                  <td className={`${num} font-bold text-sm text-slate-900`}>{won(r.shipping.stTotal)}</td>
                  <td className={`${tdWrap} font-bold min-w-[220px]`}><Verdict v={shipV} />
                    <span className="font-normal text-slate-500"> (합계: 기록 {won(r.shipping.ours)} / 명세서 {won(r.shipping.stTotal)})</span></td>
                </tr>
              </tbody>
            </table></div>

            <div className="overflow-x-auto"><table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['우리 제품', '발주 수량', '구성 (업체 품목*개수, 쉼표로 구분)', '', '단가표 금액', '명세서 단가', '단가표 합계', '명세서 청구 금액', '단가표 택배비', '차이 합계', '판정'].map((h, k) => <th key={k} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {r.products.map(p => {
                  const { source } = parts.get(p.id)!;
                  const k: Tone | null = p.stUnit == null ? 'check' : Math.abs(p.ourUnit - p.stUnit) > 1 ? price(p.ourUnit, p.stUnit) : null;
                  const canSave = products.has(p.id) && (source === '고침' || source === 'AI 제안');
                  const v: V[] = p.stUnit == null ? [{ t: p.parts.length ? '명세서에서 품목 못 찾음' : '명세서에 없음', k: 'check' }]
                    : k ? [{ t: `${k === 'loss' ? '명세서가 더 비쌈' : '단가표가 더 비쌈'} (단가표 ${won(p.ourUnit)} / 명세서 ${won(p.stUnit)})`, k }] : [];
                  return (
                    <tr key={p.id}>
                      <td className={`${tdWrap} min-w-[180px]`}>{p.name}</td>
                      <td className={num}>{p.qty}</td>
                      <td className={`${td} min-w-[260px]`}>
                        <input value={edits[p.id] ?? partsText(p.parts)} onChange={e => setEdits(x => ({ ...x, [p.id]: e.target.value }))}
                          className="border rounded px-1.5 py-0.5 w-full" placeholder="명세서에 없음" />
                      </td>
                      <td className={td}>
                        <span className="text-slate-400 mr-1">{source}</span>
                        {canSave && <button onClick={() => save(p.id, p.parts)} className="text-blue-600 underline">저장</button>}
                      </td>
                      <td className={`${num} ${k ? CELL[k] : ''}`}>{won(p.ourUnit)}</td>
                      <td className={`${num} ${k ? CELL[k] : ''}`}>{won(p.stUnit) || '-'}</td>
                      <td className={num}>{won(p.ourUnit * p.qty)}</td>
                      <td className={`${num} font-bold text-sm text-slate-900`}>{p.stUnit == null ? '-' : won(p.stUnit * p.qty)}</td>
                      <td className={num}>{won(p.shipUnit)}</td>
                      <td className={`${num} ${p.diff ? CELL[k ?? 'check'] : ''}`}>{won(p.diff)}</td>
                      <td className={`${tdWrap} font-bold min-w-[220px]`}><Verdict v={v} /></td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 font-bold">
                  <td className={td} colSpan={6}>상품 합계 (택배비 빼고)</td>
                  <td className={num}>{won(r.products.reduce((a, p) => a + p.ourUnit * p.qty, 0))}</td>
                  <td className={`${num} text-sm text-slate-900`}>{won(r.products.reduce((a, p) => a + (p.stUnit ?? 0) * p.qty, 0))}</td>
                  <td className={num} /><td className={num} /><td className={td} />
                </tr>
              </tbody>
            </table></div>
          </div>
        );
      })}

      {round && bySupplier.length > 0 && missing.length > 0 && (
        <div className="text-xs text-slate-500">명세서를 아직 안 올린 공급처: {missing.join(', ')}</div>
      )}
    </div>
  );
};
