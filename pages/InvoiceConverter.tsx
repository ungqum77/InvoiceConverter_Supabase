
import React, { useState, useRef, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { UploadCloud, FileSpreadsheet, ArrowRight, Download, AlertCircle, CheckCircle2, User, Users, Tag, Loader2, Lock, Youtube, X, ExternalLink, Search, ListFilter, TestTube, DollarSign, Calendar, FolderInput, HardDrive, FolderTree, ChevronRight, Check, FolderOpen } from 'lucide-react';
import { Button } from '../components/Button';
import { fetchProducts, fetchTemplates, fetchAppSettings, AppSettings, saveSalesRecords, deleteOldestSalesRecords, registerShipments, saveOrderFile, SalesSaveResult, fetchSuppliers, updateTemplate, getSchemaSupport, fetchSupplierHistory } from '../services/dbService';
import { InvoiceRow, MatchedOrder, Product, ColumnMapping, SalesRecord, Supplier, InvoiceTemplate } from '../types';
import { resolveHeaders, needsReview, toLookup, KIND_LABEL, HeaderResolution, normalizeHeader, normalizeAddress, normalizePhone } from '../services/headerMatch';
import { calcProductProfit, AmountBreakdown, emptyBreakdown } from '../services/calc';
import { summarizeProjects, PROJECT_LABEL, classifyProject, supplierOn, SupplierHistoryEntry } from '../services/project';
import { settleLine, parseRound, readOrderPrices, OrderPrice, SettleResult } from '../services/settlement';
import { isRemoteArea, REMOTE_EXTRA } from '../services/remoteArea';
import { paintCells, multiKeyCells } from '../services/xlsxPaint';
import { detailRows, supplierSubtotals, checkRows, SettleLineIn, SheetRow, isCoopAppliance, APPLIANCE } from '../services/report';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';

/** 단가 시트 찾기용: 모든 시트를 숫자 그대로(raw) 읽는다 */
const workbookSheets = (wb: XLSX.WorkBook) => wb.SheetNames.map(name => ({
  name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }) as unknown[][],
}));
/** 발주서 제품명 = 제품명 + 옵션. 한쪽이 다른 쪽을 이미 담고 있으면 긴 쪽 하나만 (예: 신라면 + 매운맛 → "신라면 매운맛") */
const withOption = (name: string, option: string) => {
  const squash = (s: string) => s.replace(/\s+/g, '');
  if (squash(name).includes(squash(option))) return name;
  if (squash(option).includes(squash(name))) return option;
  return `${name} ${option}`;
};
const wonText = (v: number) => `${Math.round(v).toLocaleString('ko-KR')}원`;

const QUANTITY_HEADERS = ['수량', '주문수량', '구매수량', '개수', 'qty', 'quantity'];

/**
 * 주문서는 raw:false 로 읽는다 — 그래야 전화번호 01012345678 이나 우편번호 00000 의
 * 앞자리 0 이 살아남는다. 대신 모든 셀이 문자열이 되어 수량·금액 열에서 SUM 이 안 된다.
 * 그래서 '숫자여야 하는 열' 만 골라 다시 숫자로 되돌린다.
 */
const NUMERIC_HEADERS = ['수량', '개수', '금액', '가격', '단가', '합계', '공급가', '부가세', '총액', 'qty', 'quantity', 'amount', 'price'];
/** 숫자처럼 보여도 문자열로 둬야 하는 열 (앞자리 0 이 의미를 가진다) */
const NEVER_NUMERIC = ['번호', '전화', '휴대폰', '핸드폰', '우편', '코드', 'id', '사업자', '운송장', '주소'];
const PRODUCT_NAME_HEADERS = ['상품명', '품목명', '내용물', '물품명', '상품이름', '제품명', '제품', 'Product Name', 'Item Name', 'Product', 'Item'];

/** 발주처별 정산 집계 */
interface SupplierSettlement extends AmountBreakdown {
  itemCount: number;
  quantity: number;
  paymentTerms: string;
}

const emptySettlement = (paymentTerms = ''): SupplierSettlement =>
  ({ ...emptyBreakdown(), itemCount: 0, quantity: 0, paymentTerms });

const SUMMARY_COLUMNS = ['발주처', '품목수', '총수량', '공급가액', '부가세', '지급액(부가세포함)', '결제조건'] as const;

type SettlementMap = Record<string, SupplierSettlement>;
const settlementEntries = (m: SettlementMap): [string, SupplierSettlement][] => Object.entries(m);
const settlementTotals = (m: SettlementMap): SupplierSettlement =>
  Object.keys(m).reduce<SupplierSettlement>((acc, k) => ({
    supply: acc.supply + m[k].supply,
    vat: acc.vat + m[k].vat,
    total: acc.total + m[k].total,
    quantity: acc.quantity + m[k].quantity,
    itemCount: acc.itemCount + m[k].itemCount,
    paymentTerms: '',
  }), emptySettlement());

/** 정산요약 시트 행 (엑셀 저장 및 기존 파일 병합에 공통으로 사용) */
const summaryRows = (summary: Record<string, SupplierSettlement>) =>
  Object.entries(summary).map(([name, s]) => ({
    '발주처': name,
    '품목수': s.itemCount,
    '총수량': s.quantity,
    '공급가액': s.supply,
    '부가세': s.vat,
    '지급액(부가세포함)': s.total,
    '결제조건': s.paymentTerms || '',
  }));

/** 정산요약 파일에 정산내역·공급처별 정산·단가 확인 필요 시트를 붙인다 */
const appendSettleSheets = (wb: XLSX.WorkBook, detail: SheetRow[], checks: SheetRow[]) => {
  if (detail.length === 0) return;
  const d = XLSX.utils.json_to_sheet(detail);
  d['!cols'] = [6, 8, 8, 14, 16, 36, 6, 10, 11, 10, 11, 9, 9, 10, 7, 20].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(wb, d, '정산내역');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(supplierSubtotals(detail)), '공급처별 정산');
  if (checks.length > 0) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(checks), '단가 확인 필요');
};

/**
 * 발주서 파일 하나 = 양식 + 공급처. 축협 가전제품은 같은 공급처라도 따로 낸다 (공급처_가전제품.xlsx).
 * 결과 대조 화면(fileReport)과 실제 파일 만들기(getProcessingData)가 같이 쓴다.
 */
const fileKeyOf = (p: Product) => {
  const safe = p.supplierName.replace(/[\\/:*?"<>|]/g, '-');
  const fileName = isCoopAppliance(p) ? `${safe}_${APPLIANCE}` : safe;
  return { key: `${p.templateId}:::${fileName}`, fileName };
};

/** 발주서 제품명 끝의 주문자 표시를 뗀다: "곰탕 2팩_홍길동", "곰탕 2팩 보내는 사람_홍길동" → "곰탕 2팩" */
const stripSenderSuffix = (name: string) => name.replace(/(\s*보내는 사람)?_[^_]*$/, '').trim();

const trimAll = (arr: any[]) => arr.map(h => String(h ?? '').trim());
const sameHeaders = (a: any[], b: any[]) => {
  const x = trimAll(a), y = trimAll(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

const YouTubeEmbed = ({ url, title }: { url: string; title: string }) => {
    if (!url) return null;
    let videoId = '';
    try {
        const urlObj = new URL(url);
        if (urlObj.hostname === 'youtu.be') videoId = urlObj.pathname.slice(1);
        else if (urlObj.hostname.includes('youtube.com')) videoId = urlObj.searchParams.get('v') || urlObj.pathname.split('/').pop() || '';
    } catch (e) { videoId = ''; }
    if (!videoId) return null;
    return (
        <div className="mt-8 mb-4 max-w-xl mx-auto bg-slate-900 rounded-xl overflow-hidden shadow-lg border border-slate-700">
             <div className="flex items-center justify-between p-3 bg-slate-800 text-white border-b border-slate-700">
                 <div className="flex items-center gap-2"><Youtube className="text-red-500" size={16}/><span className="font-bold text-xs">도움말: {title}</span></div>
                 <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-[10px] font-bold transition-colors"><ExternalLink size={10} /> YouTube에서 보기</a>
             </div>
             <div className="relative pb-[56.25%] h-0 bg-black"><iframe className="absolute top-0 left-0 w-full h-full" src={`https://www.youtube.com/embed/${videoId}?rel=0`} title={title} frameBorder="0" allowFullScreen></iframe></div>
        </div>
    );
};

export const InvoiceConverter: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sheetInfo, setSheetInfo] = useState({ name: '', count: 1 });
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<InvoiceRow[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isFolderSaving, setIsFolderSaving] = useState(false);
  const [mapping, setMapping] = useState<ColumnMapping>({ sku: '', productName: '', orderer: '', receiver: '', option: '', quantity: '', orderId: '', address: '', receiverPhone: '' });
  const [matchedData, setMatchedData] = useState<MatchedOrder[]>([]);
  const [dbProducts, setDbProducts] = useState<Product[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    silver_subscription_url: '', gold_subscription_url: '', youtube_tutorial_template: '', youtube_tutorial_product: '', youtube_tutorial_convert: '',
    price_silver_original: '', price_silver_sale: '', price_gold_original: '', price_gold_sale: '',
  });
  /** 이 발주서의 프로젝트(키토/다온)와 미분류 SKU */
  const [projectInfo, setProjectInfo] = useState<ReturnType<typeof summarizeProjects> | null>(null);
  const [financialSummary, setFinancialSummary] = useState<Record<string, SupplierSettlement>>({});
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [saveToCrm, setSaveToCrm] = useState(true);

  // 2단계 정산: 회차·차수, 발주서·계산서에 적힌 판매단가, 정산 공급처 이력
  const [round, setRound] = useState({ roundName: '', roundSeq: '' });
  const [orderPrices, setOrderPrices] = useState<Map<string, OrderPrice>>(new Map());
  const [priceNotes, setPriceNotes] = useState<{ files: string[]; conflicts: { sku: string; values: number[] }[] }>({ files: [], conflicts: [] });
  const [history, setHistory] = useState<SupplierHistoryEntry[]>([]);
  const priceFileRef = useRef<HTMLInputElement>(null);

  // 양식 열 ↔ 주문서 열 연결
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [aliasSupported, setAliasSupported] = useState(false);
  /** 사용자가 직접 고른 연결. { 양식id: { 양식열이름: 주문서열제목 } } */
  const [manualLinks, setManualLinks] = useState<Record<string, Record<string, string>>>({});
  const [savingAlias, setSavingAlias] = useState(false);

  /** 묶음배송 적용 여부. 제품에 '묶음배송 가능' 표시가 된 것만 대상이다 */
  const [applyBundle, setApplyBundle] = useState(true);

  // Folder Save Success Modal State
  const [savedFolderInfo, setSavedFolderInfo] = useState<{ name: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { 
      if(user) {
          fetchAppSettings().then(setAppSettings);
          fetchProducts().then(setDbProducts);
          fetchSuppliers().then(setSuppliers).catch(() => setSuppliers([]));
          fetchTemplates().then(setTemplates).catch(() => setTemplates([]));
          getSchemaSupport().then(sc => {
            setAliasSupported(sc.templateAliases);
            if (sc.productMeta) fetchSupplierHistory().then(setHistory).catch(() => setHistory([]));
          }).catch(() => {});
      }
  }, [user]);

  const normalizeSku = (val: any) => String(val || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '').toLowerCase();

  /** \uC81C\uD488\uC774 \uC18D\uD55C \uBC1C\uC8FC\uCC98\uC758 \uC124\uC815(\uBD80\uAC00\uC138 \uD3EC\uD568\uAC00 \uC5EC\uBD80, \uACB0\uC81C\uC870\uAC74)\uC744 \uCC3E\uB294\uB2E4. */
  const supplierOf = (product?: Product): Supplier | undefined => {
    if (!product) return undefined;
    if (product.supplierId) {
      const byId = suppliers.find(s => s.id === product.supplierId);
      if (byId) return byId;
    }
    const name = String(product.supplierName || '').trim();
    return suppliers.find(s => s.name.trim() === name);
  };

  /** \uD55C \uC8FC\uBB38 \uC904\uC758 \uB9E4\uC785 \uAE08\uC561\uC744 \uACF5\uAE09\uAC00\uC561/\uBD80\uAC00\uC138/\uD569\uACC4\uB85C \uACC4\uC0B0 */
  const purchaseOf = (order: MatchedOrder) => {
    const sup = supplierOf(order.product);
    return calcProductProfit(order.product!, order.quantity, sup?.vatIncluded ?? true);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setSourceFile(file);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const bstr = evt.target?.result;
      const wb = XLSX.read(bstr, { type: 'binary' });
      // 다온 발주서의 '품목 합계'처럼 같은 파일 안에 판매단가 시트가 있으면 읽어 둔다
      const found = readOrderPrices(workbookSheets(wb));
      setOrderPrices(found.prices);
      setPriceNotes({ files: found.prices.size > 0 ? [file.name] : [], conflicts: found.conflicts });
      setRound(parseRound(file.name));
      setSheetInfo({ name: wb.SheetNames[0], count: wb.SheetNames.length });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }) as any[][];
      if (data.length > 0) {
        const headerRow = data[0];
        const uniqueHeaders: string[] = [];
        const counts: Record<string, number> = {};
        headerRow.forEach((h: any) => {
            let key = (h !== undefined && h !== null) ? String(h).trim() : '';
            if (key === '') key = 'UNKNOWN';
            if (Object.prototype.hasOwnProperty.call(counts, key)) { uniqueHeaders.push(`${key}_${counts[key]}`); counts[key]++; }
            else { uniqueHeaders.push(key); counts[key] = 1; }
        });
        const rows = data.slice(1).map((rowArray) => {
            const rowObj: InvoiceRow = {};
            uniqueHeaders.forEach((header, index) => { rowObj[header] = rowArray[index] !== undefined ? rowArray[index] : ''; });
            return rowObj;
        });
        const validRows = rows.filter(r => Object.values(r).some(v => String(v).trim() !== ''));

        // === 인공지능 기반 컬럼 자동 매칭 로직 ===
        // 유사어 리스트를 기반으로 가장 적합한 컬럼 헤더를 자동으로 찾아냅니다.
        /**
         * 주문서 열 중에서 원하는 항목을 찾는다.
         * 동의어 목록의 앞쪽을 우선한다 — 주문서 열 순서를 우선하면
         * '상품발주번호' 대신 앞에 있는 '주문번호' 가 잡혀 버린다.
         */
        const findMatch = (hdrs: string[], synonyms: string[]) => {
            const clean = (s: string) => String(s).replace(/[\s_]+/g, '').toLowerCase();
            const synClean = synonyms.map(clean);
            // 1. 정확히 일치
            for (const syn of synClean) {
                const hit = hdrs.find(h => clean(h) === syn);
                if (hit) return hit;
            }
            // 2. 부분 포함 (ex. "옵션id(필수)" -> "옵션id" 포함)
            for (const syn of synClean) {
                const hit = hdrs.find(h => { const c = clean(h); return c.includes(syn) || syn.includes(c); });
                if (hit) return hit;
            }
            return '';
        };

        /**
         * 수취인 전화번호 열. findMatch 의 부분 일치를 쓰면 '수취인' 열이 '수취인연락처' 에
         * 포함된다고 보고 이름 열이 잡혀 버리므로, 받는 쪽 단어와 전화 단어가 둘 다 있는 열만 고른다.
         * 주문자 연락처가 잡히지 않도록 받는 쪽 단어가 없는 '연락처' 만으로는 고르지 않는다.
         */
        const findReceiverPhone = (hdrs: string[]) => {
            const clean = (s: string) => String(s).replace(/[\s_]+/g, '').toLowerCase();
            const who = ['수취인', '수령인', '수령자', '받는', '받으시는', '수화인', '수하인', '배송지'];
            const tel = ['휴대폰', '핸드폰', '휴대전화', '연락처', '전화', '폰', 'phone', 'tel', 'mobile'];
            return hdrs.find(h => { const c = clean(h); return who.some(w => c.includes(w)) && tel.some(t => c.includes(t)); }) ?? '';
        };

        setMapping({
            sku: findMatch(uniqueHeaders, ['옵션id', '옵션번호', 'sku', '상품번호', '상품코드', '옵션코드', '품목코드', '자체상품코드', '판매자상품코드', '외부상품코드', '상품id', '아이디']),
            productName: findMatch(uniqueHeaders, ['등록상품명', '상품명', '제품명', '등록제품명', '옵션명', '품목명', '물품명', 'productname', 'itemname']),
            orderer: findMatch(uniqueHeaders, ['주문자', '구매자', '주문자명', '구매자명', '주문자이름', '구매자이름', '주문하시는분', '주문인', '보내는사람', '보내는분', '보내시는분', '발송인', '발송자', '송화인', '송하인']),
            receiver: findMatch(uniqueHeaders, ['수취인', '받는사람', '수취인명', '수취인성명', '수취인이름', '받으시는분', '받는분', '수령인', '수령자', '수화인', '수하인']),
            // 한 주문번호로 여러 명에게 보내는 주문(선물)이 흔하다.
            // 중복 판정에 쓰이므로 '행마다 고유한' 번호를 먼저 고른다.
            orderId: findMatch(uniqueHeaders, ['상품발주번호', '상품주문번호', '발주번호', '주문상세번호', '주문번호', '상품오더번호', '오더번호', '결제번호', 'orderno']),
            quantity: findMatch(uniqueHeaders, ['수량', '구매수', '구매수량', '구매량', '주문수량', 'qty', 'quantity', '주문건수']),
            option: findMatch(uniqueHeaders, ['옵션정보', '선택옵션', '상품옵션', '옵션', '옵션명', '옵션내용']),
            address: findMatch(uniqueHeaders, ['수령자주소', '수취인주소', '배송지주소', '수령인주소', '배송주소', '주소', '배송지', 'address']),
            receiverPhone: findReceiverPhone(uniqueHeaders),
        });

        setHeaders(uniqueHeaders);
        setRawRows(validRows);
        setStep(2);
      }
    };
    reader.readAsBinaryString(file);
    e.target.value = '';
  };

  /** 키토 세금계산서 집계처럼 판매단가가 따로 있는 파일을 더한다 (먼저 읽은 단가를 덮어쓴다) */
  const handlePriceFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const wb = XLSX.read(evt.target?.result, { type: 'binary' });
      const found = readOrderPrices(workbookSheets(wb));
      if (found.prices.size === 0) {
        alert(`${file.name} 에서 SKU 와 단가가 함께 있는 시트를 찾지 못했습니다.\n(SKU 칸이 없는 시트는 제품명으로 맞추지 않고 건너뜁니다: ${found.skipped.join(', ') || '없음'})`);
        return;
      }
      setOrderPrices(prev => new Map([...prev, ...found.prices]));
      setPriceNotes(prev => ({ files: [...prev.files, file.name], conflicts: [...prev.conflicts, ...found.conflicts] }));
      if (found.skipped.length > 0) alert(`${found.prices.size}개 SKU 단가를 읽었습니다.\nSKU 칸이 없어 건너뛴 시트: ${found.skipped.join(', ')}`);
    };
    reader.readAsBinaryString(file);
  };

  /** 주문 한 줄의 정산. 판매가는 발주서·계산서 단가가 있으면 그것, 없으면 단가표 값 */
  const today = new Date().toISOString().slice(0, 10);
  /** 주문서의 우편번호 열 (없으면 주소 안의 "(12345)" 로 판별) */
  const zipHeader = useMemo(() => headers.find(h => h.includes('우편')) ?? '', [headers]);
  const isRemoteOrder = (order: MatchedOrder) =>
    isRemoteArea(zipHeader ? order.originalData[zipHeader] : '', mapping.address ? order.originalData[mapping.address] : '');

  const settlementOf = (order: MatchedOrder) => {
    const p = order.product!;
    const op = orderPrices.get(p.sku.trim().toUpperCase());
    const salesPrice = op?.unit ?? (p.salesPrice || 0);
    const line: SettleResult = settleLine({
      qty: order.quantity, salesPrice, cost: p.purchaseCost, shippingUnit: p.shippingCost,
      // shortcut: 묶음배송으로 한 장이 된 주문도 줄마다 더한다. 묶음 도서산간 주문이 생기면 송장 단위로 바꾼다
      shippingExtra: isRemoteOrder(order) ? REMOTE_EXTRA : 0,
      vat: p.vatType === 'exempt' ? 'exempt' : 'taxable', marketFeeRate: p.marketFeeRate, otherCost: p.otherCost,
    });
    const checks: string[] = [];
    if (line.purchase === null) checks.push('업체공급가 없음');
    if (!salesPrice) checks.push('판매가 없음');
    if (!String(p.supplierName || '').trim()) checks.push('공급처 없음');
    if (classifyProject(p.sku) === 'UNKNOWN') checks.push('미분류 SKU');
    return {
      line, salesPrice, orderPrice: op?.unit, tablePrice: p.salesPrice || 0,
      priceSource: (op ? 'order' : 'table') as 'order' | 'table',
      settleSupplier: supplierOn(history, p.sku, today)?.supplierName ?? p.supplierName,
      checks,
    };
  };

  /** 정산요약 엑셀용 줄. 제품명은 단가표 이름 (옵션 이름이 아니라) */
  const settleLinesOf = (orders: MatchedOrder[]): SettleLineIn[] => orders
    .filter(o => o.status === 'matched' && o.product)
    .map(o => {
      const s = settlementOf(o);
      return {
        project: classifyProject(o.product!.sku), roundName: round.roundName.trim(), roundSeq: round.roundSeq.trim(),
        supplier: s.settleSupplier || '', sku: o.product!.sku, name: o.product!.name,
        salesPrice: s.salesPrice, line: s.line, checks: s.checks,
      };
    });

  const settlementView = useMemo(() => {
    const total = { sales: 0, salesVat: 0, purchase: 0, shipping: 0, fee: 0, other: 0, profit: 0, profitSales: 0, qty: 0 };
    const diffs = new Map<string, { sku: string; name: string; orderPrice: number; tablePrice: number; qty: number }>();
    const checks = new Map<string, { sku: string; name: string; reasons: string[]; qty: number }>();
    let fromOrder = 0, lines = 0, remote = 0;
    matchedData.forEach(o => {
      if (o.status !== 'matched' || !o.product) return;
      const s = settlementOf(o);
      lines++;
      if (s.priceSource === 'order') fromOrder++;
      if (isRemoteOrder(o)) remote++;
      total.qty += s.line.qty; total.sales += s.line.sales; total.salesVat += s.line.salesVat;
      total.shipping += s.line.shipping; total.fee += s.line.marketFee; total.other += s.line.other;
      if (s.line.profit !== null) { total.purchase += s.line.purchase!; total.profit += s.line.profit; total.profitSales += s.line.sales; }
      if (s.orderPrice !== undefined && s.orderPrice !== s.tablePrice) {
        const d = diffs.get(o.product.sku) ?? { sku: o.product.sku, name: o.product.name, orderPrice: s.orderPrice, tablePrice: s.tablePrice, qty: 0 };
        d.qty += s.line.qty; diffs.set(o.product.sku, d);
      }
      if (s.checks.length > 0) {
        const c = checks.get(o.product.sku) ?? { sku: o.product.sku, name: o.product.name, reasons: s.checks, qty: 0 };
        c.qty += s.line.qty; checks.set(o.product.sku, c);
      }
    });
    return { total, diffs: [...diffs.values()], checks: [...checks.values()], fromOrder, lines, remote };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedData, orderPrices, history, zipHeader, mapping.address]);

  const processMatching = async () => {
    if (!mapping.sku || !mapping.productName || !mapping.orderer || !mapping.receiver) return;
    // 한 파일에 키토와 다온이 섞이면 정산이 어느 쪽인지 정할 수 없다 → 처리하지 않는다
    const info = summarizeProjects(rawRows.map(r => r[mapping.sku]));
    if (info.mixed) {
      alert(`이 발주서에 키토 SKU ${info.kito}줄과 다온 SKU ${info.daon}줄이 섞여 있습니다.

` +
        `한 파일에는 한 프로젝트만 넣어 주세요. 처리하지 않았습니다.
(SKU 열: ${mapping.sku})`);
      return;
    }
    // 주문 KEY: 키토 = 상품발주번호, 다온 = 상품주문번호. 이 값이 발주서에 들어가야 송장번호를 원본 주문서에 되돌려 넣을 수 있다
    const expectedKey = info.kito > 0 ? '상품발주번호' : info.daon > 0 ? '상품주문번호' : '';
    if (expectedKey && mapping.orderId !== expectedKey && !window.confirm(
      `주문 KEY 열이 "${mapping.orderId || '(지정 안 됨)'}" 입니다.\n${info.kito > 0 ? '키토' : '다온'} 주문서의 KEY 는 "${expectedKey}" 입니다.\n\n` +
      `KEY 가 다르면 발주서의 송장번호를 원본 주문서에 맞춰 넣을 수 없습니다. 그래도 계속할까요?`)) return;
    setProjectInfo(info);
    setIsProcessing(true);
    try {
        const products = dbProducts.length > 0 ? dbProducts : await fetchProducts();
        const supplierList = suppliers.length > 0 ? suppliers : await fetchSuppliers().catch(() => [] as Supplier[]);
        if (supplierList !== suppliers) setSuppliers(supplierList);

        const findSupplier = (p: Product) =>
            (p.supplierId ? supplierList.find(s => s.id === p.supplierId) : undefined)
            || supplierList.find(s => s.name.trim() === String(p.supplierName || '').trim());

        const productMap = new Map<string, Product>(products.map(p => [normalizeSku(p.sku), p]));
        const summary: Record<string, SupplierSettlement> = {};
        const results: MatchedOrder[] = rawRows.map((row, idx) => {
            const cellValue = normalizeSku(row[mapping.sku]);
            const matchedProduct = productMap.get(cellValue);
            let qty = 1;
            if (mapping.quantity && row[mapping.quantity]) {
                const q = parseInt(String(row[mapping.quantity]).replace(/[^0-9]/g, ''));
                if (!isNaN(q) && q > 0) qty = q;
            }
            if (matchedProduct) {
                const supplier = findSupplier(matchedProduct);
                const name = matchedProduct.supplierName;
                const { purchase } = calcProductProfit(matchedProduct, qty, supplier?.vatIncluded ?? true);
                const acc = summary[name] || (summary[name] = emptySettlement(supplier?.paymentTerms || ''));
                acc.supply += purchase.supply;
                acc.vat += purchase.vat;
                acc.total += purchase.total;
                acc.quantity += qty;
                acc.itemCount += 1;
            }
            return { id: `ROW-${idx}`, originalData: row, product: matchedProduct, status: matchedProduct ? 'matched' : 'unmatched', templateId: matchedProduct?.templateId, quantity: qty };
        });
        setMatchedData(results);
        setFinancialSummary(summary);
        setStep(3);
    } catch (e) { alert("처리 오류"); } finally { setIsProcessing(false); }
  };

  /**
   * 매칭 실패 진단.
   * 지금까지는 한 건도 안 맞아도 '총 0건 변환 성공'만 뜨고 이유를 알 수 없었다.
   * 주문서에 있는데 제품으로 등록되지 않은 SKU 를 모아 화면에 보여준다.
   */
  const unmatchedInfo = useMemo(() => {
    const rows = matchedData.filter(o => o.status === 'unmatched');
    const bySku = new Map<string, number>();
    rows.forEach(o => {
      const raw = String(o.originalData[mapping.sku] ?? '').trim();
      const key = raw || '(SKU 칸이 비어 있음)';
      bySku.set(key, (bySku.get(key) ?? 0) + 1);
    });
    return {
      count: rows.length,
      skus: Array.from(bySku.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [matchedData, mapping.sku]);

  /**
   * 읽은 주문 줄이 모두 어디로 갔는지: 발주서 파일에 들어간 줄 + 빠진 줄(사유별) = 읽은 줄.
   * 파일 묶는 기준은 getProcessingData 와 같다 (양식 + 공급처).
   */
  const fileReport = useMemo(() => {
    const tplById = new Map<string, InvoiceTemplate>(templates.map(t => [t.id, t]));
    const files = new Map<string, { supplier: string; template: string; orders: number; qty: number }>();
    const out = { emptySku: 0, unregistered: 0, noTemplate: 0, missingTemplate: 0 };
    let inFiles = 0;
    matchedData.forEach(o => {
      if (o.status !== 'matched' || !o.product) {
        if (String(o.originalData[mapping.sku] ?? '').trim()) out.unregistered++; else out.emptySku++;
        return;
      }
      const p = o.product;
      if (!p.templateId) { out.noTemplate++; return; }
      const tpl = tplById.get(p.templateId);
      if (templates.length > 0 && !tpl) { out.missingTemplate++; return; }
      inFiles++;
      const { key, fileName } = fileKeyOf(p);
      const f = files.get(key) ?? { supplier: fileName, template: tpl?.name ?? '', orders: 0, qty: 0 };
      f.orders++; f.qty += o.quantity; files.set(key, f);
    });
    const left = out.emptySku + out.unregistered + out.noTemplate + out.missingTemplate;
    return { total: matchedData.length, inFiles, left, out, ok: inFiles + left === matchedData.length,
      files: [...files.values()].sort((a, b) => b.orders - a.orders) };
  }, [matchedData, templates, mapping.sku]);

  /** 제품은 찾았지만 송장 양식이 지정되지 않아 파일이 안 만들어지는 경우 */
  const noTemplateProducts = useMemo(() => {
    const names = new Set<string>();
    matchedData.forEach(o => {
      if (o.status === 'matched' && o.product && !o.product.templateId) {
        names.add(`${o.product.name} (${o.product.sku})`);
      }
    });
    return Array.from(names);
  }, [matchedData]);

  const getResolvedProductName = (order: MatchedOrder) => {
    if (order.status !== 'matched' || !order.product) return { name: '', source: 'none' };
    const product = order.product;
    const option = mapping.option ? String(order.originalData[mapping.option] ?? '').trim() : '';
    // 추가 제품명을 쓰는 제품도 옵션은 붙인다 (예: 템블렌더 + 색상: 민트)
    if (product.useAdditionalName === true && product.additionalName) {
      const alt = String(product.additionalName).trim();
      return { name: option ? withOption(alt, option) : alt, source: 'alt_name' };
    }
    if (option) return { name: withOption(product.name, option), source: 'option_col' };
    return { name: product.name, source: 'db_name' };
  };

  /** 이번 변환에서 실제로 쓰이는 양식만 추린다 */
  const usedTemplates = useMemo(() => {
    const ids = new Set(matchedData.filter(o => o.status === 'matched' && o.product?.templateId)
      .map(o => o.product!.templateId));
    return templates.filter(t => ids.has(t.id));
  }, [matchedData, templates]);

  /** 양식별 열 연결 결과 */
  const resolutions = useMemo<Record<string, HeaderResolution[]>>(() => {
    const map: Record<string, HeaderResolution[]> = {};
    usedTemplates.forEach(t => {
      map[t.id] = resolveHeaders(t.headers, headers, {
        aliases: t.headerAliases,
        manual: manualLinks[t.id],
      });
    });
    return map;
  }, [usedTemplates, headers, manualLinks]);

  const lookups = useMemo<Record<string, Record<string, string>>>(() => {
    const map: Record<string, Record<string, string>> = {};
    usedTemplates.forEach(t => { map[t.id] = toLookup(resolutions[t.id] ?? []); });
    return map;
  }, [resolutions, usedTemplates]);

  /** 확인이 필요한 연결이 있는 양식들 */
  const reviewNeeded = useMemo(
    () => usedTemplates
      .map(t => ({ tpl: t, items: (resolutions[t.id] ?? []).filter(needsReview) }))
      .filter(x => x.items.length > 0),
    [usedTemplates, resolutions]);

  /** 양식 열 이름으로 주문서 값을 꺼낸다. 연결이 없으면 예전처럼 이름 그대로 시도한다. */
  const cellValue = (order: MatchedOrder, templateId: string, header: string) => {
    const src = lookups[templateId]?.[header];
    if (src === '') return '';
    return order.originalData[src ?? header] ?? '';
  };

  /** 화면에서 고른 연결을 양식의 '다른 이름'으로 저장해 다음부터 자동 적용되게 한다 */
  const saveLinksAsAliases = async () => {
    setSavingAlias(true);
    try {
      let saved = 0;
      for (const tpl of usedTemplates) {
        const picks = manualLinks[tpl.id];
        if (!picks) continue;
        const aliases = tpl.headers.map((h, i) => {
          const list = [...(tpl.headerAliases?.[i] ?? [])];
          const picked = picks[h];
          if (picked && picked !== h && !list.includes(picked)) list.push(picked);
          return list;
        });
        await updateTemplate(tpl.id, {
          name: tpl.name, headers: tpl.headers,
          outputHeaders: tpl.outputHeaders ?? [], headerAliases: aliases,
        });
        saved++;
      }
      if (saved > 0) {
        setTemplates(await fetchTemplates());
        alert('연결을 양식에 저장했습니다. 다음부터는 자동으로 잡힙니다.');
      }
    } catch (e: any) {
      alert('저장 실패: ' + (e?.message || e));
    } finally { setSavingAlias(false); }
  };

  /* ── 묶음배송 ────────────────────────────────────────────────────────────
   * 같은 발주처 · 같은 수취인 · 같은 전화번호 · 같은 주소로 가는 주문 중, 제품에 '묶음배송 가능'이
   * 켜진 것끼리만 송장 한 장으로 합친다. 묶음불가 제품은 지금처럼 각각 한 장씩 나간다.
   * 전화번호는 구분자(-, ., 공백)를 빼고 숫자만 비교한다.
   * 정산요약과 CRM 저장은 합치지 않는다 — 매입가·마진은 제품별로 계산해야 맞다.
   */
  const bundleKeyOf = (o: MatchedOrder) => {
    const rev = normalizeHeader(o.originalData[mapping.receiver]);
    const phone = normalizePhone(o.originalData[mapping.receiverPhone]);
    const addr = normalizeAddress(o.originalData[mapping.address]);
    return rev && phone && addr ? `${rev}|${phone}|${addr}` : '';   // 하나라도 비면 묶지 않는다
  };

  /** 묶음배송에 필요한 열(주소 · 수취인 전화번호)이 모두 지정됐는지 */
  const bundleColumnsSet = !!mapping.address && !!mapping.receiverPhone;
  const bundleReady = applyBundle && bundleColumnsSet;

  /** 이번 변환에서 실제로 몇 건이 몇 장으로 합쳐지는지 */
  const bundlePreview = useMemo(() => {
    if (!bundleColumnsSet) return { orders: 0, invoices: 0 };
    const buckets = new Map<string, number>();
    matchedData.forEach(o => {
      if (o.status !== 'matched' || !o.product?.bundleShipping) return;
      const k = bundleKeyOf(o);
      if (!k) return;
      const full = `${o.product.templateId}:::${o.product.supplierName}:::${k}`;
      buckets.set(full, (buckets.get(full) ?? 0) + 1);
    });
    let orders = 0, invoices = 0;
    buckets.forEach(n => { if (n >= 2) { orders += n; invoices += 1; } });
    return { orders, invoices };
  }, [matchedData, mapping.address, mapping.receiver, mapping.receiverPhone]);

  /**
   * 한 발주처 파일에 들어갈 행들을 만든다.
   * 반환값의 orders 는 그 행에 합쳐진 주문들 (묶이지 않았으면 1건).
   */
  const buildGroupRows = (
    group: { templateId: string; orders: MatchedOrder[] },
    tpl: InvoiceTemplate,
  ): { rowData: any[]; orders: MatchedOrder[] }[] => {
    const isProductCol = (h: string) =>
      (mapping.productName && h === mapping.productName) || PRODUCT_NAME_HEADERS.some(ph => String(h ?? '').includes(ph));
    const isQtyCol = (h: string) => {
      const n = normalizeHeader(h);
      return !!n && QUANTITY_HEADERS.some(q => n === normalizeHeader(q));
    };
    const isNumericCol = (h: string) => {
      const n = normalizeHeader(h);
      if (!n || NEVER_NUMERIC.some(w => n.includes(normalizeHeader(w)))) return false;
      return NUMERIC_HEADERS.some(w => n.includes(normalizeHeader(w)));
    };
    /** 숫자 열이고 값이 순수한 숫자 문자열이면 숫자로 되돌린다 */
    const asCell = (h: string, v: any) => {
      if (!isNumericCol(h)) return v;
      const t = String(v ?? '').trim().replace(/,/g, '');
      return t !== '' && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : v;
    };

    // 묶을 수 있는 것만 골라 수취인+주소로 모은다. 나머지는 순서를 지켜 그대로 둔다.
    const buckets = new Map<string, MatchedOrder[]>();
    const plan: { key: string | null; order: MatchedOrder }[] = [];
    group.orders.forEach(o => {
      const key = bundleReady && o.product?.bundleShipping ? bundleKeyOf(o) : '';
      if (!key) { plan.push({ key: null, order: o }); return; }
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(o);
      plan.push({ key, order: o });
    });

    const emitted = new Set<string>();
    const rows: { rowData: any[]; orders: MatchedOrder[] }[] = [];

    const nameOf = (o: MatchedOrder) => getResolvedProductName(o).name;
    /** 수취인과 다른 주문자(보내는 사람)들 */
    const sendersOf = (orders: MatchedOrder[], rev: string) => Array.from(new Set(
      orders.map(o => String(o.originalData[mapping.orderer] || '').trim()).filter(v => v && v !== rev),
    ));
    const senderSuffix = (senders: string[]) =>
      senders.length > 0 ? `_${senders.join('/')}` : '';
    /** 양식에서 수취인 이름이 들어가는 열 — 보내는 사람이 다르면 이름 옆 괄호에 붙인다 */
    const isReceiverCol = (h: string) =>
      !!mapping.receiver && (lookups[group.templateId]?.[h] ?? h) === mapping.receiver;
    const isKeyCol = (h: string) => !!mapping.orderId && (lookups[group.templateId]?.[h] ?? h) === mapping.orderId;
    const withSenders = (v: any, senders: string[]) =>
      senders.length > 0 && String(v ?? '').trim() ? `${String(v).trim()}(${senders.join('/')})` : v;

    for (const step of plan) {
      const bucket = step.key ? buckets.get(step.key)! : null;

      // 한 건뿐인 묶음은 묶지 않은 것과 똑같이 낸다 (출력이 달라지지 않도록)
      if (!bucket || bucket.length < 2) {
        const o = step.order;
        const rev = String(o.originalData[mapping.receiver] || '').trim();
        let finalName = nameOf(o);
        if (o.quantity > 1) finalName += ` (${o.quantity}개)`;
        const senders = sendersOf([o], rev);
        finalName += senderSuffix(senders);
        const rowData = tpl.headers.map((h: string) => {
          if (isProductCol(h)) return finalName;
          if (isReceiverCol(h)) return withSenders(cellValue(o, group.templateId, h), senders);
          return asCell(h, cellValue(o, group.templateId, h));
        });
        rows.push({ rowData, orders: [o] });
        continue;
      }

      if (emitted.has(step.key!)) continue;   // 이미 합쳐서 내보낸 묶음
      emitted.add(step.key!);

      const head = bucket[0];
      const rev = String(head.originalData[mapping.receiver] || '').trim();
      // 같은 제품이 여러 줄로 들어오면 수량을 합친다
      const merged = new Map<string, number>();
      bucket.forEach(o => merged.set(nameOf(o), (merged.get(nameOf(o)) ?? 0) + o.quantity));
      let finalName = Array.from(merged.entries()).map(([n, q]) => `${n}(${q})`).join(', ');
      const senders = sendersOf(bucket, rev);
      finalName += senderSuffix(senders);

      const rowData = tpl.headers.map((h: string) => {
        if (isProductCol(h)) return finalName;
        if (isReceiverCol(h)) return withSenders(cellValue(head, group.templateId, h), senders);
        if (isQtyCol(h)) return 1;            // 송장 한 장 = 박스 하나
        // 주문 KEY 는 묶인 주문 모두를 적는다 → 송장번호를 각 주문에 되돌려 넣을 수 있다 (파일에서 노란색으로 칠함)
        if (isKeyCol(h)) return [...new Set(bucket.map(o => String(o.originalData[mapping.orderId] ?? '').trim()).filter(Boolean))].join(', ');
        return asCell(h, cellValue(head, group.templateId, h));
      });
      rows.push({ rowData, orders: bucket });
    }

    return rows;
  };

  /**
   * 묶음배송 내역 로그.
   * 어떤 발주처의 어떤 주문들이 한 장으로 합쳐졌는지, 원본 행까지 남긴다.
   * 발주처에 나가는 파일은 건드리지 않고 정산요약 파일에 시트로 붙인다.
   */
  const bundleLogRows = (
    group: { supplier: string; templateId: string; orders: MatchedOrder[] },
    tpl: InvoiceTemplate,
    built: { rowData: any[]; orders: MatchedOrder[] }[],
    startNo: number,
  ) => {
    const out: Record<string, any>[] = [];
    let no = startNo;
    const cell = (o: MatchedOrder, key: string) => String(o.originalData[key] ?? '').trim();

    built.forEach(r => {
      if (r.orders.length < 2) return;   // 합쳐진 것만 남긴다
      no++;
      const head = r.orders[0];
      const productColIndex = tpl.headers.findIndex(h =>
        (mapping.productName && h === mapping.productName) || PRODUCT_NAME_HEADERS.some(ph => String(h ?? '').includes(ph)));
      const mergedName = productColIndex >= 0 ? String(r.rowData[productColIndex] ?? '') : '';

      r.orders.forEach((o, i) => {
        out.push({
          '묶음번호': no,
          '합친건수': r.orders.length,
          '순번': i + 1,
          '발주처': group.supplier,
          '송장양식': tpl.name,
          '수취인': cell(head, mapping.receiver),
          '수취인전화': cell(head, mapping.receiverPhone),
          '주소': cell(head, mapping.address),
          '송장에찍힌품목': i === 0 ? mergedName : '',
          'SKU': o.product?.sku ?? '',
          '제품명': getResolvedProductName(o).name,
          '수량': o.quantity,
          '주문번호': mapping.orderId ? cell(o, mapping.orderId) : '',
          '주문자': cell(o, mapping.orderer),
          '원본수취인': cell(o, mapping.receiver),
          '원본전화': cell(o, mapping.receiverPhone),
          '원본주소': cell(o, mapping.address),
        });
      });
    });
    return { rows: out, nextNo: no };
  };

  /** 양식에서 주문 KEY(상품발주번호·상품주문번호)가 들어가는 열 번호들 */
  const keyColsOf = (tpl: InvoiceTemplate) => tpl.headers
    .map((h, i) => (mapping.orderId && (lookups[tpl.id]?.[h] ?? h) === mapping.orderId ? i : -1))
    .filter(i => i >= 0);
  /** 발주서 파일 바이트. KEY 가 여러 개 든 칸(묶음배송)은 노란색으로 칠한다 */
  const orderFileBytes = (aoa: any[][], tpl: InvoiceTemplate) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Sheet1");
    return paintCells(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }), multiKeyCells(aoa, keyColsOf(tpl)));
  };

  const getProcessingData = async () => {
      const tplList = templates.length > 0 ? templates : await fetchTemplates();
      const templateMap = new Map<string, InvoiceTemplate>(tplList.map(t => [t.id, t]));
      const salesRecordsToSave: Omit<SalesRecord, 'id' | 'created_at'>[] = [];
      const fileGroups = new Map<string, { fileName: string; templateId: string; orders: MatchedOrder[]; supplier: string; }>();

      matchedData.forEach(order => {
        const product = order.product;
        if (order.status === 'matched' && product && product.templateId) {
           if (saveToCrm) {
               const qty = order.quantity;
               // 정산 금액은 services/settlement.ts 한 곳에서만 계산한다. 그때의 단가를 그대로 저장한다.
               const s = settlementOf(order);
               const { name: resolvedName } = getResolvedProductName(order);
               const orderIdValue = mapping.orderId ? String(order.originalData[mapping.orderId] || '').trim() : undefined;

               salesRecordsToSave.push({
                   user_id: user!.id, product_id: product.id, product_name: resolvedName, product_sku: product.sku,
                   supplier_name: product.supplierName, supplier_id: product.supplierId,
                   order_id: orderIdValue, quantity: qty,
                   unit_sales_price: s.salesPrice, unit_purchase_cost: product.purchaseCost || 0,
                   total_sales_amount: s.line.sales,
                   total_purchase_amount: s.line.purchase ?? 0,
                   total_supply_amount: (s.line.purchase ?? 0) - (s.line.purchaseVat ?? 0),
                   total_vat_amount: s.line.purchaseVat ?? 0,
                   total_shipping_cost: s.line.shipping,
                   total_market_fee: s.line.marketFee,
                   net_profit: s.line.profit,
                   project: classifyProject(product.sku),
                   round_name: round.roundName.trim() || undefined,
                   round_seq: round.roundSeq.trim() || undefined,
                   sales_vat: s.line.salesVat,
                   unit_shipping: product.shippingCost || 0,
                   total_other_cost: s.line.other,
                   settle_supplier: s.settleSupplier,
                   price_source: s.priceSource,
                   needs_check: s.checks.join(', ') || null,
                   order_date: new Date().toISOString()
               });
           }
           const { key, fileName } = fileKeyOf(product);
           if (!fileGroups.has(key)) fileGroups.set(key, { fileName, templateId: product.templateId, orders: [], supplier: product.supplierName });
           fileGroups.get(key)?.orders.push(order);
        }
      });
      return { fileGroups, templateMap, salesRecordsToSave };
  };

  /** 보낸 택배 목록에 주문을 먼저 등록한다 (송장번호는 '택배사, 송장번호 입력하기' 때 채운다). 주문 KEY 열이 없으면 하지 않는다 */
  const registerOrders = async () => {
    if (!mapping.orderId) return;
    const cell = (o: MatchedOrder, h: string) => (h ? String(o.originalData[h] ?? '').trim() : '');
    const rows = matchedData.filter(o => o.status === 'matched' && o.product?.templateId).map(o => ({
      order_key: cell(o, mapping.orderId), tracking_no: '', courier: '', receiver: cell(o, mapping.receiver), address: cell(o, mapping.address),
      product: getResolvedProductName(o).name, qty: o.quantity || null,
    })).filter(r => r.order_key);
    try { await registerShipments(rows); } catch (e: any) { alert('보낸 택배 등록 실패 (발주서 파일은 그대로 만들어졌습니다): ' + e.message); }
    // 원본 주문서를 보관해 두면 배송 조회에서 송장을 채워 키토·다온 양식 그대로 다시 내려받을 수 있다
    const keys = matchedData.map(o => cell(o, mapping.orderId)).filter(Boolean);
    if (sourceFile && keys.length) {
      try { await saveOrderFile(sourceFile, sourceFile.name, mapping.orderId, keys); } catch (e: any) { alert('원본 주문서 보관 실패 (발주서 파일은 그대로 만들어졌습니다): ' + e.message); }
    }
  };

  const saveCrmDataOnly = async (records: any[]) => {
      if (saveToCrm && records.length > 0) {
          if (!round.roundName.trim() && !window.confirm('회차를 입력하지 않았습니다. 회차 없이 정산 기록을 저장할까요?\n(취소하면 파일만 만들고 기록은 저장하지 않습니다)')) return;
          try {
              const result = await saveSalesRecords(records);
              if (!result.success && result.error === 'LIMIT_REACHED' && result.countToDelete) {
                  if (window.confirm(`CRM 데이터 저장 한도를 초과했습니다.\n(초과량: ${result.countToDelete}개)\n오래된 데이터를 자동 삭제하고 저장하시겠습니까?`)) {
                      await deleteOldestSalesRecords(result.countToDelete);
                      const retryResult = await saveSalesRecords(records);
                      if (retryResult.success) alert(`데이터 삭제 후 ${retryResult.savedCount}건이 저장되었습니다.`);
                  }
                  return;
              }
              if (result.success && (result.mergedCount ?? 0) > 0) {
                  console.info(`[CRM] 주문번호가 겹쳐 ${result.mergedCount}건이 합쳐졌습니다.`);
              }
              if (result.success && result.skippedCount > 0) {
                  const preview = result.skippedItems.slice(0, 3).map((i: any) => `[${i.product_name}] 주문번호:${i.order_id}`).join('\n');
                  alert(`[CRM 저장 결과]\n✅ 저장 성공: ${result.savedCount}건\n⚠️ 중복 제외: ${result.skippedCount}건\n\n[중복 제외 항목 예시]\n${preview}\n\n* 주문번호, 발주처, 제품명이 동일한 주문입니다.`);
              }
          } catch (e: any) { alert("CRM 저장 중 오류: " + e.message); }
      }
  };

  const downloadExcel = async () => {
    setIsDownloading(true);
    try {
      const { fileGroups, templateMap, salesRecordsToSave } = await getProcessingData();
      const zip = new JSZip();
      const now = new Date();
      const datePath = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}_${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][now.getDay()]}`;

      const bundleLog: Record<string, any>[] = [];
      let bundleNo = 0;

      for (const group of fileGroups.values()) {
         const tpl = templateMap.get(group.templateId);
         if (!tpl) continue;
         const finalHeaders = (tpl.outputHeaders && tpl.outputHeaders.length > 0) ? tpl.outputHeaders : tpl.headers;
         const built = buildGroupRows(group, tpl);
         const log = bundleLogRows(group, tpl, built, bundleNo);
         bundleLog.push(...log.rows); bundleNo = log.nextNo;
         const dataRows = built.map(r => r.rowData);
         zip.file(`${datePath}/${group.supplier}/${group.fileName}.xlsx`, await orderFileBytes([finalHeaders, ...dataRows], tpl));
      }

      const summaryWb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(summaryWb, XLSX.utils.json_to_sheet(summaryRows(financialSummary)), "정산요약");
      const zipLines = settleLinesOf([...fileGroups.values()].flatMap(g => g.orders));
      appendSettleSheets(summaryWb, detailRows(zipLines), checkRows(zipLines));
      // 합쳐진 건이 있을 때만 붙인다. 없으면 빈 시트가 생겨 헷갈린다.
      if (bundleLog.length > 0) {
        const logWs = XLSX.utils.json_to_sheet(bundleLog);
        logWs['!cols'] = [{ wch: 8 }, { wch: 8 }, { wch: 6 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 14 },
                          { wch: 34 }, { wch: 30 }, { wch: 16 }, { wch: 22 }, { wch: 6 },
                          { wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 34 }];
        XLSX.utils.book_append_sheet(summaryWb, logWs, "묶음내역");
      }
      zip.file(`${datePath}/00_정산요약_${now.getDate()}.xlsx`, XLSX.write(summaryWb, { bookType: 'xlsx', type: 'array' }));

      await saveCrmDataOnly(salesRecordsToSave);
      await registerOrders();
      const content = await zip.generateAsync({ type: "blob" });
      const a = document.createElement('a'); a.href = URL.createObjectURL(content); a.download = `송장변환_${now.getFullYear()}${now.getMonth()+1}${now.getDate()}.zip`; a.click();
    } catch (e: any) { alert("다운로드 오류: " + e.message); } finally { setIsDownloading(false); }
  };

  const handleDirectFolderSave = async () => {
      if (!('showDirectoryPicker' in window)) { alert("지원되지 않는 브라우저입니다."); return; }
      setIsFolderSaving(true);
      try {
          const rootHandle = await (window as any).showDirectoryPicker();
          const folderName = rootHandle.name; // 저장된 폴더명 캡처
          const { fileGroups, templateMap, salesRecordsToSave } = await getProcessingData();
          const now = new Date();
          const yearDir = await rootHandle.getDirectoryHandle(String(now.getFullYear()), { create: true });
          const monthDir = await yearDir.getDirectoryHandle(String(now.getMonth() + 1).padStart(2, '0'), { create: true });
          const targetDir = await monthDir.getDirectoryHandle(`${String(now.getDate()).padStart(2, '0')}_${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][now.getDay()]}`, { create: true });
          const incremental: Record<string, SupplierSettlement> = {};
          const renamedFiles: string[] = [];
          const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

          const readExcelData = async (dirHandle: any, fileName: string) => {
              try {
                  const fh = await dirHandle.getFileHandle(fileName);
                  const file = await fh.getFile();
                  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
                  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 }) as any[][];
              } catch (e) { return null; }
          };

          /** 같은 날 정산요약 파일에 이미 있는 시트를 읽어 이어붙인다 */
          const readSheetRows = async (dirHandle: any, fileName: string, sheet: string): Promise<SheetRow[]> => {
              try {
                  const file = await (await dirHandle.getFileHandle(fileName)).getFile();
                  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
                  return wb.Sheets[sheet] ? XLSX.utils.sheet_to_json(wb.Sheets[sheet], { defval: '' }) as SheetRow[] : [];
              } catch (e) { return []; }
          };
          const accruedOrders: MatchedOrder[] = [];

          const folderBundleLog: Record<string, any>[] = [];
          let folderBundleNo = 0;

          for (const [, group] of fileGroups) {
              const tpl = templateMap.get(group.templateId);
              if (!tpl) continue;
              const supplierDir = await targetDir.getDirectoryHandle(group.supplier, { create: true });
              let fileName = `${group.fileName}.xlsx`;
              const finalHeaders = (tpl.outputHeaders && tpl.outputHeaders.length > 0) ? tpl.outputHeaders : tpl.headers;
              const existingData = await readExcelData(supplierDir, fileName);

              // rowData 는 tpl.headers 순서로 만들어지고, 파일에 기록되는 헤더 줄은 finalHeaders 다.
              // 두 배열은 같은 길이의 평행 배열이므로 i번째 값의 '출력 컬럼명'은 finalHeaders[i] 다.
              const newRows = buildGroupRows(group, tpl);
              {
                const bl = bundleLogRows(group, tpl, newRows, folderBundleNo);
                folderBundleLog.push(...bl.rows); folderBundleNo = bl.nextNo;
              }

              // [수정] 예전에는 기존 파일의 컬럼 인덱스를 새 행에 그대로 적용해서
              // 양식이 바뀌면 엉뚱한 컬럼끼리 비교되었다. 이제는 '컬럼 이름'으로만 비교한다.
              const tplTrimmed = trimAll(tpl.headers);
              const outputNameFor = (inputHeader?: string) => {
                  if (!inputHeader) return '';
                  const i = tplTrimmed.indexOf(String(inputHeader).trim());
                  return i >= 0 ? String(finalHeaders[i] ?? '').trim() : '';
              };
              const productOutName = (() => {
                  const i = tpl.headers.findIndex(h => (mapping.productName && h === mapping.productName) || PRODUCT_NAME_HEADERS.some(ph => String(h).includes(ph)));
                  return i >= 0 ? String(finalHeaders[i] ?? '').trim() : '';
              })();

              const identityCols = [outputNameFor(mapping.orderId), outputNameFor(mapping.orderer), outputNameFor(mapping.receiver)].filter(Boolean);
              // 주문을 구분할 컬럼이 양식에 하나도 없으면 제품명만으로 비교하게 되어
              // 같은 상품을 주문한 다른 고객이 중복으로 잘못 걸러진다. 이때는 행 전체를 키로 쓴다.
              const keyCols = identityCols.length > 0
                  ? [...identityCols, productOutName].filter(Boolean)
                  : trimAll(finalHeaders);

              const recordOf = (row: any[]) => {
                  const rec: Record<string, any> = {};
                  trimAll(finalHeaders).forEach((h, i) => { rec[h] = row[i]; });
                  return rec;
              };
              // 제품명 뒤의 주문자 표시(예전 " 보내는 사람_홍길동", 지금 "_홍길동")는 떼고 비교한다.
              // 안 떼면 형식이 바뀐 날 이미 저장된 주문이 다른 주문으로 보여 한 번 더 들어간다.
              const keyOf = (row: any[]) => keyCols.map(c => {
                  const v = String(recordOf(row)[c] ?? '').trim();
                  return c === productOutName ? stripSenderSuffix(v) : v;
              }).join('|');

              // 묶음 행이면 합쳐진 주문 전부를 정산에 반영해야 금액이 맞는다
              const accrue = (nr: { orders: MatchedOrder[] }) => {
                  nr.orders.forEach(order => {
                      if (!order.product) return;
                      accruedOrders.push(order);
                      const { purchase } = purchaseOf(order);
                      const sup = supplierOf(order.product);
                      const acc = incremental[group.supplier] || (incremental[group.supplier] = emptySettlement(sup?.paymentTerms || ''));
                      acc.supply += purchase.supply;
                      acc.vat += purchase.vat;
                      acc.total += purchase.total;
                      acc.quantity += order.quantity;
                      acc.itemCount += 1;
                  });
              };

              let finalAoA: any[][];

              if (existingData && existingData.length > 0 && !sameHeaders(existingData[0], finalHeaders)) {
                  // 기존 파일의 헤더가 현재 양식과 다르다 → 이어붙이면 컬럼이 어긋난다.
                  // 기존 파일은 건드리지 않고 새 파일로 저장한 뒤 사용자에게 알린다.
                  fileName = `${group.fileName}_${stamp}.xlsx`;
                  renamedFiles.push(`${group.supplier}/${group.fileName}.xlsx`);
                  finalAoA = [finalHeaders, ...newRows.map(r => r.rowData)];
                  newRows.forEach(accrue);
              } else if (existingData && existingData.length > 0) {
                  const seen = new Set(existingData.slice(1).map(r => keyOf(r as any[])));
                  finalAoA = [...existingData];
                  newRows.forEach(nr => {
                      const key = keyOf(nr.rowData);
                      if (seen.has(key)) return;
                      seen.add(key);           // 같은 배치 안의 중복도 걸러진다
                      finalAoA.push(nr.rowData);
                      accrue(nr);
                  });
              } else {
                  finalAoA = [finalHeaders, ...newRows.map(r => r.rowData)];
                  newRows.forEach(accrue);
              }

              const bytes = await orderFileBytes(finalAoA, tpl);   // 이어붙인 예전 줄의 묶음 KEY 칸도 다시 칠한다
              const fh = await supplierDir.getFileHandle(fileName, { create: true });
              const writable = await fh.createWritable();
              await writable.write(bytes);
              await writable.close(); // 여기서 닫아야 'State cached' 에러 방지됨
          }

          let summaryFileName = `00_정산요약_${now.getDate()}.xlsx`;
          const existingSummary = await readExcelData(targetDir, summaryFileName);
          let prevDetail: SheetRow[] = [], prevChecks: SheetRow[] = [];
          const merged: Record<string, SupplierSettlement> = {};
          Object.entries(incremental).forEach(([sup, s]) => { merged[sup] = { ...s }; });

          if (existingSummary && existingSummary.length > 0) {
              if (sameHeaders(existingSummary[0], SUMMARY_COLUMNS as unknown as any[])) {
                  prevDetail = await readSheetRows(targetDir, summaryFileName, '정산내역');
                  prevChecks = await readSheetRows(targetDir, summaryFileName, '단가 확인 필요');
                  existingSummary.slice(1).forEach(r => {
                      const name = String(r[0] ?? '').trim();
                      if (!name) return;
                      const acc = merged[name] || (merged[name] = emptySettlement(String(r[6] ?? '')));
                      acc.itemCount += Number(r[1]) || 0;
                      acc.quantity += Number(r[2]) || 0;
                      acc.supply += Number(r[3]) || 0;
                      acc.vat += Number(r[4]) || 0;
                      acc.total += Number(r[5]) || 0;
                      if (!acc.paymentTerms) acc.paymentTerms = String(r[6] ?? '');
                  });
              } else {
                  // 부가세 항목이 없던 예전 형식 → 기존 파일을 덮어쓰지 않고 새 이름으로 저장
                  summaryFileName = `00_정산요약_${now.getDate()}_${stamp}.xlsx`;
                  renamedFiles.push(`00_정산요약_${now.getDate()}.xlsx (예전 형식)`);
              }
          }

          const sWb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(sWb, XLSX.utils.json_to_sheet(summaryRows(merged)), "정산요약");
          const folderLines = settleLinesOf(accruedOrders);
          appendSettleSheets(sWb, [...prevDetail, ...detailRows(folderLines)], [...prevChecks, ...checkRows(folderLines)]);
          if (folderBundleLog.length > 0) {
            const logWs = XLSX.utils.json_to_sheet(folderBundleLog);
            logWs['!cols'] = [{ wch: 8 }, { wch: 8 }, { wch: 6 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 14 },
                              { wch: 34 }, { wch: 30 }, { wch: 16 }, { wch: 22 }, { wch: 6 },
                              { wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 34 }];
            XLSX.utils.book_append_sheet(sWb, logWs, "묶음내역");
          }
          const sfh = await targetDir.getFileHandle(summaryFileName, { create: true });
          const sw = await sfh.createWritable();
          await sw.write(XLSX.write(sWb, { bookType: 'xlsx', type: 'array' }));
          await sw.close();

          await saveCrmDataOnly(salesRecordsToSave);
          await registerOrders();

          if (renamedFiles.length > 0) {
              alert(
                  `양식이 바뀐 파일이 있어 기존 파일을 그대로 두고 새 파일로 저장했습니다.\n\n` +
                  renamedFiles.slice(0, 5).join('\n') +
                  (renamedFiles.length > 5 ? `\n...외 ${renamedFiles.length - 5}건` : '') +
                  `\n\n이어붙였다면 컬럼이 어긋났을 수 있어 안전하게 분리했습니다. 두 파일을 확인 후 정리해주세요.`
              );
          }

          // 모달 상태 업데이트 (alert 제거)
          setSavedFolderInfo({ name: folderName });
      } catch (e: any) { if (e.name !== 'AbortError') alert("폴더 저장 오류: " + e.message); } finally { setIsFolderSaving(false); }
  };

  if (!user) return <div className="p-20 text-center"><Lock className="mx-auto mb-4" /><Button onClick={() => navigate('/auth')}>로그인 필요</Button></div>;

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 min-h-screen">
      <div className="mb-8 flex justify-center gap-12 scale-90 sm:scale-100">
        {[1, 2, 3].map(s => <div key={s} className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${step >= s ? 'bg-primary text-white' : 'bg-slate-200 text-slate-400'}`}>{s}</div>)}
      </div>
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden max-w-2xl mx-auto">
        {step === 1 && (
          <div className="flex flex-col items-center justify-center text-center py-6 px-6">
            <UploadCloud size={24} className="text-primary mb-3" />
            <h2 className="text-lg font-bold text-slate-900 mb-1">주문 리스트 업로드</h2>
            <p className="text-slate-500 text-[11px] mb-4">마켓 엑셀 파일을 업로드하면 발주처별 송장을 자동 생성합니다.</p>
            <input type="file" accept=".xlsx, .xls" className="hidden" ref={fileInputRef} onChange={handleFileUpload}/>
            <Button size="sm" onClick={() => fileInputRef.current?.click()} className="px-8">파일 선택</Button>
          </div>
        )}
        {step === 2 && (
          <div className="p-6 space-y-5">
            <div className="p-3 bg-slate-50 rounded-lg border flex justify-between items-center">
                <div className="flex items-center gap-2"><FileSpreadsheet className="text-green-600" size={18} /><span className="text-xs font-medium truncate max-w-[200px]">{fileName} ({rawRows.length}건)</span></div>
                <button onClick={() => setStep(1)} className="text-slate-400 hover:text-red-500"><X size={18}/></button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div><label className="block text-[11px] font-bold mb-1">SKU 열 (필수)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.sku} onChange={e => setMapping({...mapping, sku: e.target.value})}><option value="">선택</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-primary">제품명 열 (필수)</label><select className="w-full rounded border-primary bg-blue-50/50 text-xs py-1.5" value={mapping.productName} onChange={e => setMapping({...mapping, productName: e.target.value})}><option value="">선택</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1">주문자 열 (필수)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.orderer} onChange={e => setMapping({...mapping, orderer: e.target.value})}><option value="">선택</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1">수취인 열 (필수)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.receiver} onChange={e => setMapping({...mapping, receiver: e.target.value})}><option value="">선택</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-slate-500" title="한 주문번호로 여러 명에게 보내는 경우가 있습니다. 행마다 다른 번호(상품발주번호 등)를 고르세요">주문번호 열 (선택-중복방지)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.orderId} onChange={e => setMapping({...mapping, orderId: e.target.value})}><option value="">안함</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-slate-500">수량 열 (선택)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.quantity} onChange={e => setMapping({...mapping, quantity: e.target.value})}><option value="">1개로 가정</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-slate-500">주소 열 (선택-묶음배송)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.address} onChange={e => setMapping({...mapping, address: e.target.value})}><option value="">안함</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-slate-500" title="묶음배송은 수취인 · 전화번호 · 주소가 모두 같을 때만 합칩니다. 010-1234-5678 과 01012345678 은 같은 번호로 봅니다">수취인 전화번호 열 (선택-묶음배송)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.receiverPhone} onChange={e => setMapping({...mapping, receiverPhone: e.target.value})}><option value="">안함</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
                <div><label className="block text-[11px] font-bold mb-1 text-slate-500">옵션 열 (선택)</label><select className="w-full rounded border-slate-300 text-xs py-1.5" value={mapping.option} onChange={e => setMapping({...mapping, option: e.target.value})}><option value="">안함</option>{headers.map(h => <option key={h} value={h}>{h}</option>)}</select></div>
            </div>
            <div className="flex justify-end pt-3 border-t"><Button size="sm" disabled={!mapping.sku || !mapping.productName || !mapping.orderer || !mapping.receiver} onClick={processMatching}>변환 시작</Button></div>
          </div>
        )}
        {step === 3 && (
          <div className="p-6 space-y-6">
            <div className="bg-slate-50 rounded-xl border p-6 border-slate-200">
                <div className="flex flex-col items-center text-center mb-6">
                    {matchedData.filter(d => d.status === 'matched').length > 0
                      ? <CheckCircle2 size={24} className="text-green-600 mb-2" />
                      : <AlertCircle size={24} className="text-red-500 mb-2" />}
                    <h3 className="text-lg font-bold">{matchedData.filter(d => d.status === 'matched').length > 0 ? '변환 완료' : '변환된 건이 없습니다'}</h3>
                    {projectInfo && (
                      <span className="mb-1 px-2 py-0.5 rounded-full bg-slate-900 text-white text-[11px] font-bold">
                        {PROJECT_LABEL[projectInfo.project]} 발주서
                      </span>
                    )}
                </div>
                <div className={`rounded-lg border p-4 mb-6 text-xs ${fileReport.left > 0 ? 'bg-red-50 border-red-200' : 'bg-green-50 border-green-200'}`}>
                  <p className="text-slate-600 mb-2">
                    <b>{fileName}</b> 의 첫 시트 <b>"{sheetInfo.name}"</b> 에서 주문 <b className="text-slate-900">{fileReport.total}줄</b>을 읽었습니다.
                    {sheetInfo.count > 1 && <span className="text-slate-400"> (다른 시트 {sheetInfo.count - 1}개는 주문으로 읽지 않습니다)</span>}
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <div className="bg-white rounded border p-2">
                      <div className="text-slate-500">발주서 파일에 들어간 주문</div>
                      <div className="text-lg font-bold text-green-700">{fileReport.inFiles}줄 <span className="text-xs text-slate-500">· 파일 {fileReport.files.length}개</span></div>
                    </div>
                    <div className="bg-white rounded border p-2">
                      <div className="text-slate-500">빠진 주문</div>
                      <div className={`text-lg font-bold ${fileReport.left > 0 ? 'text-red-600' : 'text-slate-400'}`}>{fileReport.left}줄</div>
                      {fileReport.left > 0 && (
                        <div className="text-[11px] text-red-700 space-y-0.5 mt-1">
                          {fileReport.out.emptySku > 0 && <div>SKU 칸이 비어 있음: {fileReport.out.emptySku}줄</div>}
                          {fileReport.out.unregistered > 0 && <div>제품으로 등록되지 않은 SKU: {fileReport.out.unregistered}줄</div>}
                          {fileReport.out.noTemplate > 0 && <div>제품에 송장 양식이 지정되지 않음: {fileReport.out.noTemplate}줄</div>}
                          {fileReport.out.missingTemplate > 0 && <div>지정된 송장 양식이 지워짐: {fileReport.out.missingTemplate}줄</div>}
                        </div>
                      )}
                    </div>
                  </div>
                  <p className={`mt-2 font-bold ${fileReport.ok ? 'text-green-700' : 'text-red-700'}`}>
                    {fileReport.ok
                      ? `확인: 들어간 ${fileReport.inFiles}줄 + 빠진 ${fileReport.left}줄 = 읽은 ${fileReport.total}줄`
                      : `합계가 맞지 않습니다: ${fileReport.inFiles} + ${fileReport.left} ≠ ${fileReport.total}. 이 화면을 캡처해 알려 주세요.`}
                  </p>
                  {fileReport.files.length > 0 && (
                    <table className="w-full mt-3 bg-white rounded border text-[11px]">
                      <thead className="bg-slate-50 text-slate-500"><tr>
                        <th className="text-left px-2 py-1">공급처 파일</th><th className="text-left px-2 py-1">송장 양식</th>
                        <th className="text-right px-2 py-1">주문 줄</th><th className="text-right px-2 py-1">수량</th>
                      </tr></thead>
                      <tbody>
                        {fileReport.files.map(f => (
                          <tr key={f.supplier + f.template} className="border-t">
                            <td className="px-2 py-1 font-bold">{f.supplier}</td><td className="px-2 py-1 text-slate-500">{f.template}</td>
                            <td className="px-2 py-1 text-right font-mono">{f.orders}</td><td className="px-2 py-1 text-right font-mono">{f.qty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <p className="mt-2 text-[11px] text-slate-500">묶음배송을 켜면 송장 장수는 줄지만, 주문 줄은 빠지지 않고 모두 파일에 들어갑니다.</p>
                </div>
                {unmatchedInfo.count > 0 && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6">
                    <h4 className="text-sm font-bold text-red-900 mb-1 flex items-center gap-2">
                      <AlertCircle size={16} /> 제품으로 등록되지 않은 SKU {unmatchedInfo.skus.length}종 · 주문 {unmatchedInfo.count}건
                    </h4>
                    <p className="text-[11px] text-red-800 leading-relaxed mb-3">
                      주문서의 <b>SKU 열</b>({mapping.sku || '지정 안 됨'})에 있는 값과 같은 SKU 의 제품이 등록되어 있어야 변환됩니다.
                      아래 값을 <b>제품 관리 → 제품 목록</b>에 등록하거나, 이전 단계에서 SKU 열을 다시 골라주세요.
                    </p>
                    <div className="bg-white rounded border border-red-100 p-2 max-h-40 overflow-y-auto">
                      {unmatchedInfo.skus.slice(0, 30).map(([sku, n]) => (
                        <div key={sku} className="flex justify-between text-[11px] py-0.5">
                          <span className="font-mono text-slate-700 truncate">{sku}</span>
                          <span className="text-slate-400 shrink-0 ml-2">{n}건</span>
                        </div>
                      ))}
                      {unmatchedInfo.skus.length > 30 && (
                        <div className="text-[10px] text-slate-400 pt-1">…외 {unmatchedInfo.skus.length - 30}종</div>
                      )}
                    </div>
                  </div>
                )}
                {projectInfo && projectInfo.unknown.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6 text-[11px] text-amber-900">
                    <b>키토·다온 어느 쪽도 아닌 SKU {projectInfo.unknown.length}종</b> (미분류 — 추측해서 넣지 않습니다)
                    <div className="mt-2 bg-white rounded border border-amber-100 p-2 max-h-32 overflow-y-auto font-mono">
                      {projectInfo.unknown.slice(0, 30).map(([sku, n]) => (
                        <div key={sku} className="flex justify-between py-0.5"><span className="truncate">{sku}</span><span className="text-slate-400 ml-2">{n}건</span></div>
                      ))}
                    </div>
                  </div>
                )}
                {settlementView.lines > 0 && (
                  <div className="bg-white border border-slate-200 rounded-lg p-4 mb-6 text-[11px] text-slate-700 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-sm text-slate-900 mr-2">정산</b>
                      <label className="flex items-center gap-1">회차
                        <input value={round.roundName} onChange={e => setRound({ ...round, roundName: e.target.value })}
                          placeholder="예: 17회" className="border rounded px-2 py-1 w-20" /></label>
                      <label className="flex items-center gap-1">차수
                        <input value={round.roundSeq} onChange={e => setRound({ ...round, roundSeq: e.target.value })}
                          placeholder="예: 1차" className="border rounded px-2 py-1 w-20" /></label>
                      <span className="text-slate-400">파일 이름에서 읽었습니다. 틀리면 고쳐 주세요.</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span>판매가: 발주서·계산서 단가 <b>{settlementView.fromOrder}</b>줄 / 단가표 <b>{settlementView.lines - settlementView.fromOrder}</b>줄</span>
                      {priceNotes.files.length > 0 && <span className="text-slate-400">({priceNotes.files.join(', ')})</span>}
                      <button onClick={() => priceFileRef.current?.click()} className="ml-auto px-2 py-1 rounded border border-slate-300 hover:bg-slate-50 font-bold">
                        계산서 집계 파일 더하기
                      </button>
                      <input ref={priceFileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handlePriceFile} />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        ['매출', settlementView.total.sales], ['매출 중 부가세', settlementView.total.salesVat],
                        ['구매비용', settlementView.total.purchase], ['택배비', settlementView.total.shipping],
                        ['수수료', settlementView.total.fee], ['기타비용', settlementView.total.other],
                        ['수익', settlementView.total.profit],
                      ].map(([label, v]) => (
                        <div key={label as string} className="bg-slate-50 rounded p-2">
                          <div className="text-slate-500">{label}</div>
                          <div className="font-mono font-bold text-slate-900">{wonText(v as number)}</div>
                        </div>
                      ))}
                      <div className="bg-slate-50 rounded p-2">
                        <div className="text-slate-500">수익률</div>
                        <div className="font-mono font-bold text-slate-900">
                          {settlementView.total.profitSales > 0 ? `${(settlementView.total.profit / settlementView.total.profitSales * 100).toFixed(1)}%` : '-'}
                        </div>
                      </div>
                    </div>
                    <p className="text-slate-500">
                      도서산간·제주 주문 <b>{settlementView.remote}</b>줄 — 택배비에 줄마다 {wonText(REMOTE_EXTRA)} 더했습니다
                      ({zipHeader ? `우편번호 열: ${zipHeader}` : mapping.address ? `주소 열: ${mapping.address}` : '주소 열이 없어 판별하지 못했습니다'}).
                    </p>
                    {settlementView.checks.length > 0 && (
                      <p className="text-slate-500">구매비용·수익·수익률은 업체공급가가 있는 줄만 더했습니다. 아래 "단가 확인 필요" 줄은 매출에만 들어갑니다.</p>
                    )}
                    {settlementView.diffs.length > 0 && (
                      <div className="bg-blue-50 border border-blue-100 rounded p-2">
                        <b className="text-blue-900">발주서 단가와 단가표가 다른 SKU {settlementView.diffs.length}종</b> — 발주서 단가로 정산합니다
                        <div className="mt-1 max-h-32 overflow-y-auto font-mono">
                          {settlementView.diffs.map(d => (
                            <div key={d.sku} className="flex justify-between gap-2 py-0.5">
                              <span className="truncate">{d.sku} {d.name}</span>
                              <span className="shrink-0">발주서 {d.orderPrice.toLocaleString()} / 단가표 {d.tablePrice.toLocaleString()} · {d.qty}개</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {priceNotes.conflicts.length > 0 && (
                      <div className="bg-amber-50 border border-amber-100 rounded p-2 text-amber-900">
                        <b>같은 SKU 에 단가가 여러 개</b> — 처음 값으로 정산합니다:{' '}
                        {priceNotes.conflicts.map(c => `${c.sku} (${c.values.map(v => v.toLocaleString()).join(' / ')})`).join(', ')}
                      </div>
                    )}
                    {settlementView.checks.length > 0 && (
                      <div className="bg-amber-50 border border-amber-100 rounded p-2 text-amber-900">
                        <b>단가 확인 필요 {settlementView.checks.length}종</b> — 정산은 저장되고 수익은 비워 둡니다. 단가표 화면에서 채워 주세요.
                        <div className="mt-1 max-h-32 overflow-y-auto font-mono">
                          {settlementView.checks.map(c => (
                            <div key={c.sku} className="flex justify-between gap-2 py-0.5">
                              <span className="truncate">{c.sku} {c.name}</span>
                              <span className="shrink-0">{c.reasons.join(', ')} · {c.qty}개</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {noTemplateProducts.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6 text-[11px] text-amber-900">
                    <b>송장 양식이 지정되지 않은 제품 {noTemplateProducts.length}종</b>이 있어 파일이 만들어지지 않습니다.<br />
                    {noTemplateProducts.slice(0, 5).join(', ')}{noTemplateProducts.length > 5 ? ' 외' : ''}
                  </div>
                )}

                {bundlePreview.orders > 0 && (
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={applyBundle} onChange={e => setApplyBundle(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300" />
                      <span className="text-[11px] leading-relaxed text-slate-700">
                        <b className="text-slate-900">묶음배송으로 합치기</b> —
                        같은 발주처 · 같은 수취인 · 같은 전화번호 · 같은 주소로 가는 주문
                        <b className="text-blue-700"> {bundlePreview.orders}건</b>을
                        송장 <b className="text-blue-700">{bundlePreview.invoices}장</b>으로 합칩니다.<br />
                        품목 칸에 <span className="font-mono bg-white px-1 rounded border">고추(1), 살코기(2)</span> 처럼 적히고 수량은 1로 나갑니다.
                        제품에 <b>묶음배송 가능</b>을 켜둔 것만 대상입니다.
                        정산 금액과 CRM 기록은 제품별로 따로 계산되니 합쳐도 달라지지 않습니다.
                      </span>
                    </label>
                  </div>
                )}
                {!bundleColumnsSet && matchedData.some(o => o.product?.bundleShipping) && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 mb-6 text-[11px] text-slate-500">
                    묶음배송 가능 제품이 있지만 <b>{[!mapping.address && '주소 열', !mapping.receiverPhone && '수취인 전화번호 열'].filter(Boolean).join(' · ')}</b>을 지정하지 않아 합치지 않았습니다.
                    합치시려면 이전 단계에서 골라주세요.
                  </div>
                )}

                {reviewNeeded.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6">
                    <h4 className="text-sm font-bold text-amber-900 mb-1 flex items-center gap-2">
                      <AlertCircle size={16} /> 확인이 필요한 열이 있습니다
                    </h4>
                    <p className="text-[11px] text-amber-800 leading-relaxed mb-3">
                      양식의 열 이름과 주문서의 열 제목이 정확히 같지 않습니다. 아래에서 확인하거나 직접 골라주세요.
                      그냥 두면 <b>추측</b>한 열로 채우고, <b>연결 안 됨</b>은 빈칸으로 나갑니다.
                    </p>
                    <div className="space-y-3 max-h-64 overflow-y-auto">
                      {reviewNeeded.map(({ tpl, items }) => (
                        <div key={tpl.id} className="bg-white rounded border border-amber-100 p-3">
                          <div className="text-[11px] font-bold text-slate-700 mb-2">{tpl.name}</div>
                          <div className="space-y-1.5">
                            {items.map(r => (
                              <div key={r.header} className="flex items-center gap-2 text-[11px]">
                                <span className="w-24 shrink-0 truncate text-slate-600" title={r.header}>{r.header}</span>
                                <span className="text-slate-300">&rarr;</span>
                                <select
                                  className="flex-1 rounded border-slate-300 text-[11px] py-1"
                                  value={r.orderHeader}
                                  onChange={e => setManualLinks(prev => ({
                                    ...prev,
                                    [tpl.id]: { ...(prev[tpl.id] ?? {}), [r.header]: e.target.value },
                                  }))}>
                                  <option value="">연결 안 함 (빈칸)</option>
                                  {headers.map(h => <option key={h} value={h}>{h}</option>)}
                                </select>
                                <span className={r.kind === 'none' ? 'shrink-0 w-20 text-right text-red-500' : 'shrink-0 w-20 text-right text-amber-600'}>
                                  {KIND_LABEL[r.kind]}{r.kind === 'similar' ? ` ${Math.round(r.score * 100)}%` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    {aliasSupported && Object.keys(manualLinks).length > 0 && (
                      <button onClick={saveLinksAsAliases} disabled={savingAlias}
                        className="mt-3 w-full py-2 bg-white border border-amber-300 text-amber-800 rounded-lg text-[11px] font-bold hover:bg-amber-100 disabled:opacity-50">
                        {savingAlias ? '저장 중…' : '이 연결을 양식에 기억시키기 (다음부터 자동)'}
                      </button>
                    )}
                  </div>
                )}

                <div className="bg-white rounded-lg border p-4 mb-6 shadow-sm">
                    <h4 className="text-sm font-bold mb-3 flex items-center gap-2"><DollarSign size={16}/> 금일 발주처 정산 요약</h4>
                    <div className="overflow-x-auto max-h-52 overflow-y-auto">
                        <table className="w-full text-xs">
                            <thead className="text-[10px] text-slate-400 uppercase tracking-wider border-b">
                                <tr>
                                    <th className="text-left font-bold py-1.5">발주처</th>
                                    <th className="text-right font-bold py-1.5">수량</th>
                                    <th className="text-right font-bold py-1.5">공급가액</th>
                                    <th className="text-right font-bold py-1.5">부가세</th>
                                    <th className="text-right font-bold py-1.5 text-red-500">지급액</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                                {settlementEntries(financialSummary).map(([sup, s]) => (
                                    <tr key={sup}>
                                        <td className="py-1.5 text-slate-600 pr-2">{sup}</td>
                                        <td className="py-1.5 text-right font-mono text-slate-400">{s.quantity.toLocaleString()}</td>
                                        <td className="py-1.5 text-right font-mono text-slate-500">{s.supply.toLocaleString()}</td>
                                        <td className="py-1.5 text-right font-mono text-slate-400">{s.vat.toLocaleString()}</td>
                                        <td className="py-1.5 text-right font-mono font-bold text-red-500">{s.total.toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="border-t-2 border-slate-200">
                                <tr>
                                    <td className="py-2 font-bold text-slate-700">합계</td>
                                    <td className="py-2 text-right font-mono text-slate-500">
                                        {settlementTotals(financialSummary).quantity.toLocaleString()}
                                    </td>
                                    <td className="py-2 text-right font-mono text-slate-600">
                                        {settlementTotals(financialSummary).supply.toLocaleString()}
                                    </td>
                                    <td className="py-2 text-right font-mono text-slate-500">
                                        {settlementTotals(financialSummary).vat.toLocaleString()}
                                    </td>
                                    <td className="py-2 text-right font-mono font-black text-red-600">
                                        {settlementTotals(financialSummary).total.toLocaleString()} 원
                                    </td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-2">
                        * 매입가가 부가세 포함가인지 여부는 발주처 설정을 따릅니다. 면세 품목은 부가세가 0원으로 계산됩니다.
                    </p>
                </div>
                <div className="flex items-center gap-2 bg-blue-50 p-3 rounded-lg mb-4">
                    <input type="checkbox" id="saveCrm" checked={saveToCrm} onChange={e => setSaveToCrm(e.target.checked)} className="rounded text-primary"/>
                    <label htmlFor="saveCrm" className="text-xs font-bold text-blue-800 cursor-pointer">매출 내역을 CRM(통계)에 저장하기</label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2">
                        <Button onClick={downloadExcel} icon={<Download size={16}/>} variant="secondary" isLoading={isDownloading} className="w-full">ZIP 다운로드</Button>
                        <p className="text-[10px] text-slate-400 text-center">다운로드 후 '폴더 열기' 가능</p>
                    </div>
                    <div className="space-y-2">
                        <Button onClick={handleDirectFolderSave} icon={<HardDrive size={16}/>} isLoading={isFolderSaving} className="w-full bg-indigo-600 text-white">폴더 자동 저장 (중복 방지)</Button>
                        <p className="text-[10px] text-slate-400 text-center">지정된 폴더에 즉시 저장 (폴더 열기 불가)</p>
                    </div>
                </div>
            </div>
            <div className="flex justify-center"><Button variant="ghost" size="sm" onClick={() => setStep(1)}>처음으로</Button></div>
          </div>
        )}
      </div>

      {/* 저장 완료 모달 (커스텀) */}
      {savedFolderInfo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl m-4 transform scale-100 transition-transform">
                <div className="flex flex-col items-center text-center mb-6">
                    <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mb-3">
                        <Check className="text-green-600 w-8 h-8" strokeWidth={3} />
                    </div>
                    <h3 className="text-xl font-bold text-slate-900">저장 완료!</h3>
                    <p className="text-xs text-slate-500 mt-1">파일이 안전하게 저장되었습니다.</p>
                </div>

                <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 mb-4">
                    <div className="flex items-center gap-2 mb-2 text-xs font-bold text-slate-500 uppercase tracking-wider">
                        <FolderOpen size={14} /> 저장된 폴더명
                    </div>
                    <div className="flex items-center gap-2">
                        <code className="flex-1 bg-white border border-slate-200 px-3 py-2.5 rounded-lg text-sm font-bold text-slate-800 break-all shadow-sm">
                            {savedFolderInfo.name}
                        </code>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
                        * 보안상 전체 경로는 표시되지 않습니다.<br/>
                        * 파일 탐색기에서 해당 폴더를 확인해주세요.
                    </p>
                </div>

                <Button className="w-full" onClick={() => setSavedFolderInfo(null)}>
                    확인
                </Button>
            </div>
        </div>
      )}

      <YouTubeEmbed url={appSettings.youtube_tutorial_convert} title="송장 변환 가이드" />
    </div>
  );
};
