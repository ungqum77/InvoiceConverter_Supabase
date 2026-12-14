import React, { useEffect, useMemo, useState } from 'react';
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

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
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
  const bad = 'bg-red-50 text-red-700 font-bold';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm bg-white rounded-xl border border-slate-200 p-3">
        <label className="flex items-center gap-1.5">회차
          <select value={round} onChange={e => { setRound(e.target.value); setDocs([]); setEdits({}); }} className="border rounded px-2 py-1">
            {rounds.map(r => <option key={r} value={r}>{r.split('|').map((v, i) => (i === 0 ? PROJECT_LABEL[v as Project] ?? v : v)).join(' ')}</option>)}
          </select></label>
        <label className="flex items-center gap-1.5">거래명세서 (엑셀·이미지·PDF, 여러 개)
          <input type="file" multiple accept=".xlsx,.xls,.csv,.pdf,image/png,image/jpeg,image/webp" disabled={!round}
            onChange={e => { addFiles(e.target.files); e.target.value = ''; }} className="text-xs" /></label>
        <span className="text-xs text-slate-500">AI(Claude)가 읽습니다. 한 장에 수십 초 걸립니다.</span>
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
        return (
          <div key={s} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <h3 className="text-lg font-bold">{s}</h3>
              <span className={`text-sm font-bold ${r.problems ? 'text-red-600' : 'text-green-700'}`}>{r.problems ? `확인할 곳 ${r.problems}곳` : '문제 없음'}</span>
              <span className="text-sm">명세서 청구 <b>{won(totalDiff)}</b>원</span>
              <span className="text-sm">우리 기록(구매+택배) <b>{won(r.ours)}</b>원</span>
              <span className={`text-sm ${Math.abs(totalDiff - r.ours) > 2 ? 'text-red-600 font-bold' : 'text-slate-500'}`}>차이 {won(totalDiff - r.ours)}원</span>
              {r.printedTotal != null && Math.abs(r.printedTotal - r.stLinesTotal) > 2 &&
                <span className="text-sm text-red-600 font-bold">명세서 합계({won(r.printedTotal)})가 줄 합계({won(r.stLinesTotal)})와 다름</span>}
            </div>

            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['명세서 품목', '명세서 수량', '우리 발주 (환산)', '단가표 금액', '명세서 단가 (VAT 포함)', '금액 (VAT 포함)', '판정'].map(h => <th key={h} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {r.items.map(i => {
                  const priceBad = i.unitIncl != null && i.ourUnits.some(u => Math.abs(u - i.unitIncl!) > 1);
                  const verdict = [
                    i.stQty == null ? '명세서에 없음' : i.orderQty === 0 ? '발주에 없음' : i.stQty !== i.orderQty ? `수량 다름 (발주 ${i.orderQty} / 명세서 ${i.stQty})` : '',
                    priceBad ? `${i.ourUnits.every(u => u > i.unitIncl!) ? '단가표가 더 비쌈' : i.ourUnits.every(u => u < i.unitIncl!) ? '단가표가 더 쌈' : '단가 다름'} (단가표 ${i.ourUnits.map(won).join('·')} / 명세서 ${won(i.unitIncl)})` : '',
                    i.mathOk === false ? '단가×수량 ≠ 금액' : '',
                  ].filter(Boolean).join(' · ');
                  return (
                    <tr key={i.item}>
                      <td className={td}>{i.item}</td>
                      <td className={`${num} ${i.stQty !== i.orderQty ? bad : ''}`}>{i.stQty ?? '-'}</td>
                      <td className={num}>{i.orderQty}</td>
                      <td className={`${num} ${priceBad ? bad : ''}`}>{i.ourUnits.length ? i.ourUnits.map(won).join(' · ') : '-'}</td>
                      <td className={`${num} ${priceBad ? bad : ''}`}>{won(i.unitIncl)}</td>
                      <td className={num}>{won(i.total)}</td>
                      <td className={`${td} ${verdict ? 'text-red-600 font-bold' : 'text-green-700'}`}>{verdict || '맞음'}</td>
                    </tr>
                  );
                })}
                {(() => {
                  const shipUnits = [...new Set(r.products.map(p => Math.round(p.shipUnit)))].sort((a, b) => b - a);
                  const stShipUnit = r.shipping.stQty ? r.shipping.stTotal / r.shipping.stQty : null;
                  // 박스당 단가로 비교한다. 단가표 택배비가 0원인 제품은 따로 알린다 (합계만 비교하면 0원 때문에 '더 쌈'으로 잘못 보인다)
                  const paid = shipUnits.filter(u => u > 0);
                  const zero = r.shipping.stTotal > 0 ? r.products.filter(p => Math.round(p.shipUnit) === 0) : [];
                  const unitMsg = stShipUnit == null ? (r.shipping.ours > 0 ? '명세서에 택배비 없음' : '')
                    : paid.filter(u => Math.abs(u - stShipUnit) > 1).map(u =>
                      `${u > stShipUnit ? '단가표가 더 비쌈' : '단가표가 더 쌈'} (박스당 단가표 ${won(u)} / 명세서 ${won(stShipUnit)}, ${r.shipping.stQty}박스면 ${won(u * r.shipping.stQty)} / ${won(r.shipping.stTotal)})`).join(' · ');
                  const zeroMsg = zero.length ? `단가표 택배비 0원: ${zero.map(p => p.name).join(', ')}` : '';
                  const shipBad = !!(unitMsg || zeroMsg);
                  return (
                    <tr className="text-slate-600">
                      <td className={td}>택배비</td><td className={num}>{r.shipping.stQty || '-'}</td><td className={num} />
                      <td className={`${num} ${shipBad ? bad : ''}`}>{shipUnits.map(won).join(' · ')}</td>
                      <td className={`${num} ${shipBad ? bad : ''}`}>{won(stShipUnit)}</td>
                      <td className={num}>{won(r.shipping.stTotal)}</td>
                      <td className={`${td} whitespace-normal ${shipBad ? 'text-red-600 font-bold' : 'text-green-700'}`}>
                        {shipBad ? [unitMsg, zeroMsg].filter(Boolean).join(' · ') : '맞음'}
                        <span className="font-normal text-slate-500"> (합계: 기록 {won(r.shipping.ours)} / 명세서 {won(r.shipping.stTotal)})</span></td>
                    </tr>
                  );
                })()}
              </tbody>
            </table>

            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr>
                {['우리 제품', '발주 수량', '구성 (업체 품목*개수, 쉼표로 구분)', '', '단가표 금액', '명세서 단가', '단가표 택배비', '차이 합계', '판정'].map((h, k) => <th key={k} className={th}>{h}</th>)}
              </tr></thead>
              <tbody>
                {r.products.map(p => {
                  const { source } = parts.get(p.id)!;
                  const unitBad = p.stUnit == null || Math.abs(p.ourUnit - p.stUnit) > 1;
                  const canSave = products.has(p.id) && (source === '고침' || source === 'AI 제안');
                  return (
                    <tr key={p.id}>
                      <td className={`${td} whitespace-normal min-w-[180px]`}>{p.name}</td>
                      <td className={num}>{p.qty}</td>
                      <td className={`${td} min-w-[260px]`}>
                        <input value={edits[p.id] ?? partsText(p.parts)} onChange={e => setEdits(x => ({ ...x, [p.id]: e.target.value }))}
                          className="border rounded px-1.5 py-0.5 w-full" placeholder="명세서에 없음" />
                      </td>
                      <td className={td}>
                        <span className="text-slate-400 mr-1">{source}</span>
                        {canSave && <button onClick={() => save(p.id, p.parts)} className="text-blue-600 underline">저장</button>}
                      </td>
                      <td className={`${num} ${unitBad ? bad : ''}`}>{won(p.ourUnit)}</td>
                      <td className={`${num} ${unitBad ? bad : ''}`}>{won(p.stUnit) || '-'}</td>
                      <td className={num}>{won(p.shipUnit)}</td>
                      <td className={`${num} ${p.diff ? bad : ''}`}>{won(p.diff)}</td>
                      <td className={`${td} ${unitBad ? 'text-red-600 font-bold' : 'text-green-700'}`}>
                        {p.stUnit == null ? (p.parts.length ? '명세서에서 품목 못 찾음' : '명세서에 없음') : unitBad ? `${p.ourUnit < p.stUnit ? '단가표가 더 쌈' : '단가표가 더 비쌈'} (단가표 ${won(p.ourUnit)} / 명세서 ${won(p.stUnit)})` : '맞음'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}

      {round && bySupplier.length > 0 && missing.length > 0 && (
        <div className="text-xs text-slate-500">명세서를 아직 안 올린 공급처: {missing.join(', ')}</div>
      )}
    </div>
  );
};
