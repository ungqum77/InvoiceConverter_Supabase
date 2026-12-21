
import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { Plus, Trash2, Search, Save, X, FileSpreadsheet, Upload, Settings2, Building2, Tag, CheckSquare, Pencil, Lock, Zap, UserCog, LogOut, AlertOctagon, Calendar, History, Clock, Download, ArrowUpCircle, CreditCard, Award, Youtube, AlertTriangle, RefreshCw, ExternalLink, Sparkles, ChevronRight, FileUp, Check, ArrowDownCircle, DollarSign, PackageCheck, Layers, Wand2, ArrowUp } from 'lucide-react';
import { Product, InvoiceTemplate, UserProfile, ActivityLog, Tier, Supplier, VatType, ProductGroup } from '../types';
import { fetchProducts, createProduct, updateProduct, deleteProduct, fetchTemplates, createTemplate, deleteTemplate, updateTemplate, getUserProfile, getUsageStats, createProductsBulk, fetchActivityLogs, fetchAppSettings, AppSettings, trackEvent, fetchSuppliers, createSupplier, updateSupplier, deleteSupplier, migrateSuppliersFromProducts, getSchemaSupport, resetSchemaCache, SchemaSupport, NO_SCHEMA_SUPPORT, fetchProductGroups, createProductGroup, updateProductGroup, deleteProductGroup, applyGroupToProducts, markProductsQuoted } from '../services/dbService';
import { calcProfit } from '../services/calc';
import { supabase } from '../services/supabase';
import { Button } from '../components/Button';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BulkProductImport } from '../components/BulkProductImport';
import { SupplierFormModal, SupplierForm, BLANK_SUPPLIER } from '../components/SupplierFormModal';
import { ProductGroupFormModal, ProductGroupForm, BLANK_PRODUCT_GROUP } from '../components/ProductGroupFormModal';
import { TemplateEditModal } from '../components/TemplateEditModal';
import { fillQuote, quoteFileName, QUOTE_TEMPLATES } from '../services/quoteSheet';
import { compareSortValues, SortValue } from '../services/priceTable';
import { downloadBlob } from '../services/bulkSample';

const YouTubeEmbed = ({ url, title }: { url: string; title: string }) => {
    if (!url) return null;
    let videoId = '';
    try {
        const urlObj = new URL(url);
        if (urlObj.hostname === 'youtu.be') videoId = urlObj.pathname.slice(1);
        else if (urlObj.hostname.includes('youtube.com')) videoId = urlObj.searchParams.get('v') || urlObj.pathname.split('/').pop() || '';
    } catch (e) {
        const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
        const match = url.match(regExp);
        videoId = (match && match[2].length === 11) ? match[2] : '';
    }
    if (!videoId) return null;
    return (
        <div className="mt-8 mb-4 max-w-xl mx-auto bg-slate-900 rounded-xl overflow-hidden shadow-lg border border-slate-700">
             <div className="flex items-center justify-between p-3 bg-slate-800 text-white border-b border-slate-700">
                 <div className="flex items-center gap-2"><Youtube className="text-red-500" size={16}/><span className="font-bold text-xs">도움말: {title}</span></div>
                 <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-[10px] font-bold transition-colors"><ExternalLink size={10} /> YouTube에서 보기</a>
             </div>
             <div className="relative pb-[56.25%] h-0 bg-black"><iframe className="absolute top-0 left-0 w-full h-full" src={`https://www.youtube.com/embed/${videoId}?rel=0`} title={title} frameBorder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen></iframe></div>
        </div>
    );
};

export const ProductManagement: React.FC = () => {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
  const [activeTab, setActiveTab] = useState<'templates' | 'suppliers' | 'groups' | 'products' | 'account'>('templates');
  const [products, setProducts] = useState<Product[]>([]);
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [groups, setGroups] = useState<ProductGroup[]>([]);
  const [schema, setSchema] = useState<SchemaSupport>(NO_SCHEMA_SUPPORT);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [stats, setStats] = useState({ productCount: 0, templateCount: 0 });
  // Fix: Initial state for appSettings was missing price properties required by AppSettings type
  const [appSettings, setAppSettings] = useState<AppSettings>({
    silver_subscription_url: '',
    gold_subscription_url: '',
    youtube_tutorial_template: '',
    youtube_tutorial_product: '',
    youtube_tutorial_convert: '',
    price_silver_original: '',
    price_silver_sale: '',
    price_gold_original: '',
    price_gold_sale: ''
  });
  const [loading, setLoading] = useState(true);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [quoteIds, setQuoteIds] = useState<Set<string>>(new Set()); // 견적서에 넣을 제품
  const [sortNewest, setSortNewest] = useState(true);                 // 등록일 최신순
  const [colSort, setColSort] = useState<{ col: string; desc: boolean } | null>(null); // 열 제목을 눌러 고른 정렬
  const [fromDate, setFromDate] = useState('');                       // 이 날짜 이후 등록한 제품만
  const [quoteFilter, setQuoteFilter] = useState<'all' | 'none' | 'done'>('all');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  
  // Product Fields
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newSupplier, setNewSupplier] = useState('');
  const [newSupplierId, setNewSupplierId] = useState('');
  const [newGroupId, setNewGroupId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [newAdditionalName, setNewAdditionalName] = useState('');
  const [newUseAdditionalName, setNewUseAdditionalName] = useState(false);

  // Financial Fields
  const [salesPrice, setSalesPrice] = useState(0);
  const [purchaseCost, setPurchaseCost] = useState(0);
  const [shippingCost, setShippingCost] = useState(0);
  const [otherCost, setOtherCost] = useState(0);
  const [marketFeeRate, setMarketFeeRate] = useState(0);
  const [vatType, setVatType] = useState<VatType>('taxable');
  const [bundleShipping, setBundleShipping] = useState(false);

  // Supplier modal
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);
  const [supplierInitial, setSupplierInitial] = useState<SupplierForm>(BLANK_SUPPLIER);

  // 제품 그룹 modal
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupInitial, setGroupInitial] = useState<ProductGroupForm>(BLANK_PRODUCT_GROUP);
  const [applyingGroupId, setApplyingGroupId] = useState<string | null>(null);

  const templateFileRef = useRef<HTMLInputElement>(null);
  const [isTemplateUploading, setIsTemplateUploading] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<InvoiceTemplate | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'account' || tabParam === 'products' || tabParam === 'templates' || tabParam === 'suppliers' || tabParam === 'groups') setActiveTab(tabParam);
  }, [searchParams]);

  useEffect(() => {
    if (!user) return;
    loadData();
  }, [user]);

  const loadData = async () => {
    setLoading(true);
    try {
      if (user) {
          // 마이그레이션 SQL 을 앱 열어둔 채 실행하는 경우가 있다. 캐시된 감지 결과를
          // 그대로 쓰면 새 컬럼이 있는데도 없는 줄 알고 값을 버린다. 목록을 새로 불러올 때는 다시 확인한다.
          const schemaData = await getSchemaSupport(true);
          setSchema(schemaData);
          const [prodData, tplData, userData, usageData, logData, settingsData, supData, groupData] = await Promise.all([
            fetchProducts(),
            fetchTemplates(),
            getUserProfile(user.id),
            getUsageStats(user.id),
            fetchActivityLogs(user.id),
            fetchAppSettings(),
            fetchSuppliers(),
            fetchProductGroups()
          ]);
          setProducts(prodData);
          setTemplates(tplData);
          setGroups(groupData);
          if (userData) setProfile(userData);
          if (usageData) setStats(usageData);
          setLogs(logData);
          setAppSettings(settingsData);
          setSuppliers(supData);
      }
    } catch (error) { console.error(error); } finally { setLoading(false); }
  };

  const handleSoftDeleteAccount = async () => {
      if (!window.confirm("정말로 탈퇴하시겠습니까?")) return;
      const confirmEmail = prompt("이메일 주소를 다시 입력해주세요.");
      if (confirmEmail !== user?.email) { alert("일치하지 않습니다."); return; }
      try {
          if (supabase) await supabase.auth.updateUser({ data: { status: 'deleted', deleted_at: new Date().toISOString() } });
          trackEvent('delete_account', { reason: 'user_request' });
          alert("탈퇴 처리되었습니다.");
          await signOut();
          navigate('/');
      } catch (e: any) { alert("탈퇴 처리 중 오류: " + e.message); }
  };

  const handleOpenProductModal = (productToEdit?: Product) => {
    if (productToEdit) {
      setEditingProductId(productToEdit.id);
      setNewSku(productToEdit.sku);
      setNewName(productToEdit.name);
      setNewSupplier(productToEdit.supplierName);
      setNewSupplierId(
        productToEdit.supplierId
        || suppliers.find(s => s.name.trim() === String(productToEdit.supplierName || '').trim())?.id
        || ''
      );
      setSelectedTemplateId(productToEdit.templateId);
      setNewGroupId(productToEdit.groupId || '');
      setNewAdditionalName(productToEdit.additionalName || '');
      setNewUseAdditionalName(productToEdit.useAdditionalName || false);
      // Financials
      setSalesPrice(productToEdit.salesPrice || 0);
      setPurchaseCost(productToEdit.purchaseCost || 0);
      setShippingCost(productToEdit.shippingCost || 0);
      setOtherCost(productToEdit.otherCost || 0);
      setMarketFeeRate(productToEdit.marketFeeRate || 0);
      setVatType(productToEdit.vatType || 'taxable');
      setBundleShipping(productToEdit.bundleShipping === true);
    } else {
      setEditingProductId(null);
      setNewSku('');
      setNewName('');
      setNewSupplier('');
      setNewSupplierId('');
      setNewGroupId('');
      setSelectedTemplateId('');
      setNewAdditionalName('');
      setNewUseAdditionalName(false);
      // Reset Financials
      setSalesPrice(0);
      setPurchaseCost(0);
      setShippingCost(0);
      setOtherCost(0);
      setMarketFeeRate(0);
      setVatType('taxable');
      setBundleShipping(false);
    }
    setIsProductModalOpen(true);
  };

  /**
   * 제품 등록 폼에서 그룹을 고르면 그룹의 공통값을 폼에 채운다.
   * 채워 넣기만 할 뿐 잠그지는 않는다 — 제품 하나만 값이 다른 경우가 흔하다.
   * 제품별로만 정하는 값(SKU·제품명·판매가·매입가)은 건드리지 않는다.
   */
  const handleGroupPick = (groupId: string) => {
    setNewGroupId(groupId);
    const g = groups.find(x => x.id === groupId);
    if (!g) return;
    setSelectedTemplateId(g.templateId);
    setNewSupplierId(g.supplierId || '');
    setNewSupplier(g.supplierName || '');
    setShippingCost(g.shippingCost || 0);
    setOtherCost(g.otherCost || 0);
    setMarketFeeRate(g.marketFeeRate || 0);
    setVatType(g.vatType || 'taxable');
    setBundleShipping(g.bundleShipping === true);
  };

  /** 발주처 마스터를 쓰는 경우 선택된 id에서 이름을 가져온다(오타로 업체가 갈라지는 것을 방지). */
  const resolvedSupplierName = schema.suppliers
    ? (suppliers.find(s => s.id === newSupplierId)?.name || '')
    : newSupplier;

  const handleProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSku || !newName || !resolvedSupplierName || !selectedTemplateId) return;

    // [중복 체크] SKU 중복 확인
    const normalizedSku = newSku.trim();
    const isDuplicateSku = products.some(p => 
        p.sku === normalizedSku && p.id !== editingProductId
    );

    if (isDuplicateSku) {
        alert(`이미 존재하는 SKU입니다: ${normalizedSku}\n다른 SKU를 입력해주세요.`);
        return;
    }

    try {
      const payload = {
        sku: normalizedSku,
        name: newName,
        supplierName: resolvedSupplierName,
        supplierId: schema.suppliers ? (newSupplierId || undefined) : undefined,
        templateId: selectedTemplateId,
        // 그룹을 '선택 안 함'으로 바꾼 수정도 반영되도록 빈 문자열을 그대로 넘긴다
        groupId: schema.productGroups ? newGroupId : undefined,
        additionalName: newAdditionalName,
        useAdditionalName: newUseAdditionalName,
        // Financials
        salesPrice,
        purchaseCost,
        shippingCost,
        otherCost,
        marketFeeRate,
        vatType,
        bundleShipping
      };
      if (editingProductId) await updateProduct(editingProductId, payload);
      else await createProduct(payload);
      setIsProductModalOpen(false);
      loadData();
    } catch (error: any) { alert(error.message); }
  };

  const handleProductDelete = async (id: string) => { if (window.confirm('삭제하시겠습니까?')) { await deleteProduct(id); loadData(); } };

  /* ------------------------- 발주처 관리 ------------------------- */

  const openSupplierModal = (s?: Supplier) => {
    setEditingSupplierId(s?.id ?? null);
    setSupplierInitial(s ? {
      name: s.name, code: s.code || '', manager: s.manager || '', phone: s.phone || '',
      email: s.email || '', bizNo: s.bizNo || '', paymentTerms: s.paymentTerms || '',
      vatIncluded: s.vatIncluded, memo: s.memo || '',
    } : BLANK_SUPPLIER);
    setIsSupplierModalOpen(true);
  };

  const handleSupplierSave = async (form: SupplierForm) => {
    if (editingSupplierId) await updateSupplier(editingSupplierId, form);
    else await createSupplier(form);
    setIsSupplierModalOpen(false);
    await loadData();
  };

  const handleSupplierDelete = async (s: Supplier) => {
    if (!window.confirm(`'${s.name}' 발주처를 삭제하시겠습니까?`)) return;
    try { await deleteSupplier(s.id); loadData(); }
    catch (err: any) { alert(err.message); }
  };

  /* ------------------------- 제품 그룹 ------------------------- */

  const openGroupModal = (g?: ProductGroup) => {
    setEditingGroupId(g?.id ?? null);
    setGroupInitial(g ? {
      name: g.name, templateId: g.templateId, supplierId: g.supplierId || '', supplierName: g.supplierName || '',
      shippingCost: g.shippingCost || 0, otherCost: g.otherCost || 0, marketFeeRate: g.marketFeeRate || 0,
      vatType: g.vatType || 'taxable', bundleShipping: g.bundleShipping === true, memo: g.memo || '',
    } : BLANK_PRODUCT_GROUP);
    setIsGroupModalOpen(true);
  };

  const handleGroupSave = async (form: ProductGroupForm) => {
    if (editingGroupId) await updateProductGroup(editingGroupId, form);
    else await createProductGroup(form);
    setIsGroupModalOpen(false);
    await loadData();
  };

  const handleGroupDelete = async (g: ProductGroup) => {
    const linked = productCountByGroup(g);
    if (!window.confirm(
      `'${g.name}' 그룹을 삭제하시겠습니까?\n\n` +
      (linked > 0
        ? `이 그룹의 제품 ${linked}개는 삭제되지 않습니다. 이미 각자 값을 갖고 있어 송장 출력도 그대로 됩니다.\n그룹 연결만 끊어집니다.`
        : '연결된 제품이 없습니다.')
    )) return;
    try { await deleteProductGroup(g.id); await loadData(); }
    catch (err: any) { alert('삭제 중 오류: ' + err.message); }
  };

  /** 그룹 설정을 소속 제품 전체에 다시 입힌다. 판매가·매입가는 건드리지 않는다. */
  const handleGroupApply = async (g: ProductGroup) => {
    const linked = productCountByGroup(g);
    if (linked === 0) { alert('이 그룹에 연결된 제품이 없습니다.'); return; }
    if (!window.confirm(
      `'${g.name}' 그룹의 설정을 소속 제품 ${linked}개에 덮어씁니다.\n\n` +
      '송장 양식 · 발주처 · 택배비용 · 기타비용 · 수수료율 · 과세 구분 · 묶음배송이 그룹 값으로 바뀝니다.\n' +
      '제품별 판매가 · 매입가는 그대로 둡니다.\n\n진행할까요?'
    )) return;
    setApplyingGroupId(g.id);
    try {
      const changed = await applyGroupToProducts(g);
      await loadData();
      alert(`제품 ${changed}개에 적용했습니다.`);
    } catch (err: any) { alert('적용 중 오류: ' + err.message); }
    finally { setApplyingGroupId(null); }
  };

  /** 그룹별 제품 수 */
  const productCountByGroup = (g: ProductGroup) => products.filter(p => p.groupId === g.id).length;

  const handleMigrateSuppliers = async () => {
    if (!window.confirm(
      '제품에 입력된 발주처명을 읽어 발주처 목록을 자동으로 만들고 연결합니다.\n' +
      '기존 데이터는 지워지지 않으며, 여러 번 실행해도 안전합니다.\n\n진행할까요?'
    )) return;
    setIsMigrating(true);
    try {
      const { created, linked } = await migrateSuppliersFromProducts();
      alert(`발주처 ${created}곳을 새로 만들고, 제품 ${linked}건을 연결했습니다.`);
      loadData();
    } catch (err: any) { alert('이관 중 오류: ' + err.message); }
    finally { setIsMigrating(false); }
  };

  /** 발주처별 제품 수 */
  const productCountBySupplier = (s: Supplier) =>
    products.filter(p => p.supplierId === s.id || (!p.supplierId && p.supplierName?.trim() === s.name.trim())).length;

  /** 발주처 마스터에 없는 발주처명(오타 의심) */
  const orphanSupplierNames = Array.from(new Set(
    products.filter(p => !p.supplierId).map(p => String(p.supplierName || '').trim()).filter(Boolean)
  )).filter(n => !suppliers.some(s => s.name.trim() === n));
  
  const handleTemplateDelete = async (id: string) => {
    // 양식을 지우면 그 양식을 쓰는 제품 그룹도 함께 사라진다 (DB 외래키 cascade).
    const usingGroups = groups.filter(g => g.templateId === id);
    const groupWarning = usingGroups.length > 0
      ? `\n\n이 양식을 쓰는 제품 그룹 ${usingGroups.length}개(${usingGroups.map(g => g.name).join(', ')})도 함께 삭제됩니다.\n(그룹의 제품 자체는 지워지지 않습니다)`
      : '';
    if (window.confirm('양식을 삭제하시겠습니까? 관련 제품의 송장 출력이 불가능해질 수 있습니다.' + groupWarning)) {
      try {
        await deleteTemplate(id);
        loadData();
      } catch (error: any) {
        alert("삭제 중 오류가 발생했습니다: " + error.message);
      }
    }
  };

  const readAsBinary = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = evt => {
      const r = evt.target?.result;
      typeof r === 'string' ? resolve(r) : reject(new Error('파일을 읽지 못했습니다.'));
    };
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.readAsBinaryString(file);
  });

  /**
   * 송장 양식 업로드. 발주처마다 양식이 따로라 한 번에 여러 개를 올리는 일이 잦아
   * 파일을 여러 개 받는다. 한 파일이 실패해도 나머지는 계속 등록하고, 끝에 한 번만 알린다.
   */
  const handleTemplateUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setIsTemplateUploading(true);
    const room = currentTier.max_templates - templates.length;   // 등급 한도까지 남은 개수
    const taken = new Set(templates.map(t => t.name));           // 이번 배치에서 생긴 이름까지 누적
    const done: string[] = [];
    const failed: string[] = [];

    for (const file of files) {
      const name = file.name.replace(/\.[^/.]+$/, '').trim();
      try {
        if (done.length >= room) { failed.push(`${name}: 등급 한도(${currentTier.max_templates}개) 초과`); continue; }
        if (taken.has(name)) { failed.push(`${name}: 이미 있는 양식 이름`); continue; }

        const wb = XLSX.read(await readAsBinary(file), { type: 'binary' });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) throw new Error('시트가 없습니다');
        const data = XLSX.utils.sheet_to_json(wb.Sheets[String(sheetName)] as any, { header: 1 }) as any[][];
        if (data.length === 0 || !data[0]?.length) throw new Error('1행에 열 제목이 없습니다');

        const inputHeaders = data[0].map(h => String(h ?? ''));
        const outputHeaders = (data.length > 1 && data[1].length > 0)
          ? data[1].map(h => (h ? String(h) : ''))
          : inputHeaders;

        await createTemplate({ name, headers: inputHeaders, outputHeaders });
        taken.add(name);
        done.push(`${name} (${inputHeaders.length}개 열)`);
      } catch (err: any) {
        failed.push(`${name}: ${err?.message || '등록 실패'}`);
      }
    }

    setIsTemplateUploading(false);
    if (done.length > 0) await loadData();

    const lines: string[] = [];
    if (done.length > 0) lines.push(`✅ ${done.length}개 등록 완료\n${done.join('\n')}`);
    if (failed.length > 0) lines.push(`⛔ ${failed.length}개 실패\n${failed.join('\n')}`);
    alert(lines.join('\n\n'));
  };

  const handleTemplateSave = async (name: string, headers: string[], outputHeaders: string[], headerAliases: string[][]) => {
    if (!editingTemplate) return;
    await updateTemplate(editingTemplate.id, { name, headers, outputHeaders, headerAliases });
    setEditingTemplate(null);
    await loadData();
  };

  /** 등록해둔 양식을 다시 엑셀로 받는다. 1행=매칭용 제목, 2행=출력용 제목. */
  const handleTemplateDownload = (tpl: InvoiceTemplate) => {
    const rows: string[][] = [tpl.headers.map(h => String(h))];
    if (tpl.outputHeaders && tpl.outputHeaders.length > 0) rows.push(tpl.outputHeaders.map(h => String(h ?? '')));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
    XLSX.writeFile(wb, `${tpl.name}.xlsx`);
  };

  // 대량 등록 화면에서 검증까지 끝난 데이터만 넘어온다.
  const handleBulkSubmit = async (payload: Omit<Product, 'id' | 'user_id'>[]) => {
    await createProductsBulk(payload);
    await loadData();
    alert(`${payload.length}건 등록 완료!`);
  };

  const handleBulkModalOpen = () => {
    if (currentTier.id !== 'gold' && currentTier.id !== 'admin') {
      alert("대량 등록은 골드 회원 전용입니다.");
      setActiveTab('account');
      return;
    }
    setIsBulkModalOpen(true);
  };

  const toggleQuote = (id: string) => setQuoteIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  /** 체크한 제품으로 키토·다온 견적서를 둘 다 내려받는다 (공급가 = 판매가). 신규 제품이라 SKU 로 나누지 않는다 */
  const handleMakeQuotes = async () => {
    const picked = products.filter(p => quoteIds.has(p.id));
    const problems = picked.filter(p => !p.salesPrice).map(p => `${p.sku} ${p.name}: 판매가가 비어 있습니다`);
    if (problems.length) { alert(`견적서를 만들 수 없습니다.\n\n${problems.join('\n')}`); return; }
    try {
      const today = new Date();
      for (const project of ['KITO', 'DAON'] as const) {
        const t = QUOTE_TEMPLATES[project];
        const res = await fetch(t.url);
        if (!res.ok) throw new Error(`견적서 양식 파일을 못 읽었습니다 (${t.url})`);
        const bytes = await fillQuote(await res.arrayBuffer(), picked, t.lastRow, today);
        downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), quoteFileName(project, today));
      }
      const quotedAt = await markProductsQuoted(picked.map(p => p.id))
        .catch(() => { alert('견적서는 받았지만 "견적서 만듬" 표시를 저장하지 못했습니다.\n(DB에 quoted_at 칸이 있는지 확인하세요)'); return undefined; });
      if (quotedAt) {
        setProducts(prev => prev.map(p => quoteIds.has(p.id) ? { ...p, quotedAt } : p));
        setQuoteIds(new Set());
      }
    } catch (e: any) {
      alert(e?.message || String(e));
    }
  };

  // 개당 예상 순수익. 계산식은 services/calc.ts 한 곳에만 존재한다.
  const estProfit = (product: Partial<Product>) => {
      const supplier = product.supplierId
          ? suppliers.find(s => s.id === product.supplierId)
          : suppliers.find(s => s.name.trim() === String(product.supplierName || '').trim());
      return calcProfit({
          salesPrice: product.salesPrice,
          purchaseCost: product.purchaseCost,
          shippingCost: product.shippingCost,
          otherCost: product.otherCost,
          marketFeeRate: product.marketFeeRate,
          vatType: product.vatType,
          costIncludesVat: supplier?.vatIncluded ?? true,
          qty: 1,
      }).netProfit;
  };

  const bundleCount = products.filter(p => p.bundleShipping).length;
  const fromTime = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
  const matched = products.filter(p =>
    (p.sku.toLowerCase().includes(searchTerm.toLowerCase()) || p.name.toLowerCase().includes(searchTerm.toLowerCase()) || p.supplierName.toLowerCase().includes(searchTerm.toLowerCase()))
    && (!fromTime || (p.createdAt != null && new Date(p.createdAt).getTime() >= fromTime))
    && (quoteFilter === 'all' || (quoteFilter === 'done') === !!p.quotedAt));
  // 서버가 등록일 오래된 순으로 준다 (fetchProducts)
  const filteredProducts = sortNewest ? matched.reverse() : matched;
  // 열 제목 정렬. 같은 값끼리는 위 등록일 순서를 그대로 둔다 (sort 는 안정 정렬)
  const sortGetters: Record<string, (p: Product) => SortValue> = {
    SKU: p => p.sku, 제품명: p => p.name, 발주처: p => p.supplierName,
    그룹: p => groups.find(g => g.id === p.groupId)?.name, 매입가: p => p.purchaseCost, 판매가: p => p.salesPrice, 예상마진: p => estProfit(p),
  };
  if (colSort) filteredProducts.sort((a, b) => compareSortValues(sortGetters[colSort.col](a), sortGetters[colSort.col](b), colSort.desc));
  const sortHeader = (col: string, align = '') => (
    <th className={`px-6 py-3 ${align}`} aria-sort={colSort?.col === col ? (colSort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" className={`uppercase font-bold tracking-wider hover:text-primary ${colSort?.col === col ? 'text-primary' : ''}`} title="눌러서 정렬"
        onClick={() => setColSort(s => ({ col, desc: s?.col === col && !s.desc }))}>
        {col}{colSort?.col === col ? (colSort.desc ? ' ▼' : ' ▲') : ''}
      </button>
    </th>
  );
  const shortDate = (iso?: string) => iso ? new Date(iso).toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' }) : '';
  const currentTier = profile?.tier || { id: 'free', name: '무료 회원', max_products: 2, max_templates: 1 };
  
  const statsBar = (current: number, max: number, label: string) => (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex justify-between items-center text-xs text-slate-600"><span className="font-bold">{label}</span><span className="text-slate-400 font-medium">{current} / {max}</span></div>
      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/30"><div className={`h-full rounded-full transition-all duration-700 ease-out ${current >= max ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${Math.min((current/max)*100, 100)}%` }} /></div>
    </div>
  );

  const handleSubscriptionLink = (url: string) => { if (url) window.open(url, '_blank'); else alert("준비 중입니다."); };


  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 min-h-screen">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6 pb-6 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-2xl font-bold text-slate-900">제품 및 송장 관리</h1>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${currentTier.id === 'gold' ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'} border border-opacity-20`}>{currentTier.name}</span>
          </div>
          <p className="text-slate-500 text-xs">{profile?.subscription_end_date ? `만료일: ${new Date(profile.subscription_end_date).toLocaleDateString()}` : '무료 멤버십 이용 중'}</p>
        </div>
      </div>

      <div className="mb-6">
        <nav className="flex space-x-8 border-b border-slate-200">
          {['templates', 'suppliers', 'groups', 'products', 'account'].map(t => (
            <button key={t} onClick={() => setActiveTab(t as any)} className={`${activeTab === t ? 'border-primary text-primary' : 'border-transparent text-slate-500'} whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm flex items-center gap-2 capitalize transition-all`}>
              {t === 'templates' ? <FileSpreadsheet size={16} /> : t === 'suppliers' ? <Building2 size={16} /> : t === 'groups' ? <Layers size={16} /> : t === 'products' ? <Search size={16} /> : <UserCog size={16} />}
              {t === 'templates' ? '송장 양식' : t === 'suppliers' ? '발주처' : t === 'groups' ? '제품 그룹' : t === 'products' ? '제품 목록 (CRM)' : '계정 정보'}
              {t === 'suppliers' && orphanSupplierNames.length > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-bold">{orphanSupplierNames.length}</span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {loading ? (
        <div className="py-20 text-center"><RefreshCw className="animate-spin h-10 w-10 text-primary mx-auto mb-4" /><p className="text-slate-500">불러오는 중...</p></div>
      ) : (
        <>
            {/* Templates Tab (No Changes) */}
            {activeTab === 'templates' && (
              <>
                <div className="bg-indigo-50 border border-indigo-100 rounded-lg p-6 mb-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="text-center sm:text-left">
                    <h3 className="text-indigo-900 font-bold text-lg mb-1">새 송장 양식 등록</h3>
                    <p className="text-indigo-700 text-sm mb-2">엑셀 파일을 업로드하면 열 제목을 자동으로 인식합니다.</p>
                    <p className="text-indigo-500 text-xs">파일을 <b>여러 개 한꺼번에</b> 고르셔도 됩니다. 파일 이름이 곧 양식 이름이 됩니다.</p>
                  </div>
                  <input type="file" accept=".xlsx, .xls" multiple ref={templateFileRef} className="hidden" onChange={handleTemplateUpload}/>
                  <Button onClick={() => templateFileRef.current?.click()} disabled={isTemplateUploading} icon={<Upload size={18} />}>
                    {isTemplateUploading ? '등록 중…' : '엑셀 업로드'}
                  </Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {templates.map(tpl => (
                    <div key={tpl.id} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm hover:shadow-md transition-shadow relative group">
                      <div className="flex justify-between items-start mb-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-green-50 rounded-lg flex items-center justify-center text-green-600"><FileSpreadsheet size={20} /></div>
                          <div><h4 className="font-bold text-slate-900">{tpl.name}</h4><p className="text-[10px] text-slate-500">{tpl.headers.length}개 열</p></div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button onClick={() => setEditingTemplate(tpl)} title="열 이름·순서 편집"
                            className="text-slate-400 hover:text-primary p-1"><Pencil size={16} /></button>
                          <button onClick={() => handleTemplateDownload(tpl)} title="이 양식을 엑셀로 내려받기"
                            className="text-slate-400 hover:text-primary p-1"><Download size={16} /></button>
                          <button onClick={() => handleTemplateDelete(tpl.id)} title="삭제"
                            className="text-slate-400 hover:text-red-500 p-1"><Trash2 size={16} /></button>
                        </div>
                      </div>
                      <div className="bg-slate-50 rounded-lg p-3 border border-slate-100 h-20 overflow-y-auto"><div className="flex flex-wrap gap-1">{tpl.headers.map((h, i) => <span key={i} className="text-[9px] bg-white border px-1.5 rounded text-slate-500">{h}</span>)}</div></div>
                    </div>
                  ))}
                </div>
                <YouTubeEmbed url={appSettings.youtube_tutorial_template} title="송장 양식 등록 가이드" />
              </>
            )}

            {/* Suppliers Tab (New) */}
            {activeTab === 'suppliers' && (
              <>
                {!schema.suppliers ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-6">
                    <h3 className="font-bold text-amber-900 flex items-center gap-2 mb-2"><AlertTriangle size={18}/> 발주처 기능을 아직 쓸 수 없습니다</h3>
                    <p className="text-sm text-amber-800 leading-relaxed">
                      데이터베이스에 <code className="bg-white px-1.5 py-0.5 rounded border text-xs">suppliers</code> 테이블이 없습니다.
                      프로젝트의 <code className="bg-white px-1.5 py-0.5 rounded border text-xs">supabase/migration.sql</code> 내용을
                      Supabase 대시보드의 SQL Editor에 붙여넣고 실행한 뒤 아래 버튼을 눌러주세요.
                      <br />기존 기능은 그대로 동작하며, 실행 전까지 발주처는 제품에 입력한 이름으로만 처리됩니다.
                    </p>
                    <Button size="sm" className="mt-4" icon={<RefreshCw size={14}/>} onClick={() => { resetSchemaCache(); loadData(); }}>
                      적용 여부 다시 확인
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
                      <p className="text-xs text-slate-500">
                        발주처를 여기에 등록해두면 제품 등록 시 <b>목록에서 선택</b>하게 되어, 오타로 같은 업체가 둘로 갈라지는 일이 없어집니다.
                      </p>
                      <div className="flex gap-2 shrink-0">
                        <Button size="sm" variant="secondary" isLoading={isMigrating} onClick={handleMigrateSuppliers} icon={<ArrowDownCircle size={16} />}>기존 제품에서 가져오기</Button>
                        <Button size="sm" onClick={() => openSupplierModal()} icon={<Plus size={16} />}>발주처 등록</Button>
                      </div>
                    </div>

                    {orphanSupplierNames.length > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4">
                        <div className="font-bold text-amber-900 text-xs mb-2 flex items-center gap-1.5">
                          <AlertTriangle size={14}/> 발주처 목록에 없는 이름이 제품에 {orphanSupplierNames.length}개 남아 있습니다
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {orphanSupplierNames.map(n => (
                            <span key={n} className="text-[11px] bg-white border border-amber-200 px-2 py-0.5 rounded text-amber-800">{n}</span>
                          ))}
                        </div>
                        <p className="text-[10px] text-amber-700 mt-2">'기존 제품에서 가져오기'를 누르면 자동으로 등록·연결됩니다.</p>
                      </div>
                    )}

                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b text-slate-500 font-bold uppercase tracking-wider">
                            <tr>
                              <th className="px-6 py-3">발주처명</th>
                              <th className="px-6 py-3">담당자</th>
                              <th className="px-6 py-3">연락처</th>
                              <th className="px-6 py-3">결제조건</th>
                              <th className="px-6 py-3 text-center">매입가 기준</th>
                              <th className="px-6 py-3 text-right">연결 제품</th>
                              <th className="px-6 py-3 text-right">관리</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {suppliers.length === 0 && (
                              <tr><td colSpan={7} className="px-6 py-10 text-center text-slate-400">
                                등록된 발주처가 없습니다. '기존 제품에서 가져오기'로 한 번에 만들 수 있습니다.
                              </td></tr>
                            )}
                            {suppliers.map(s => (
                              <tr key={s.id} className="hover:bg-slate-50">
                                <td className="px-6 py-4 font-bold text-slate-800">
                                  {s.name}
                                  {s.code && <span className="ml-2 text-[10px] font-mono text-slate-400">{s.code}</span>}
                                </td>
                                <td className="px-6 py-4">{s.manager || '-'}</td>
                                <td className="px-6 py-4 font-mono text-slate-500">{s.phone || '-'}</td>
                                <td className="px-6 py-4">{s.paymentTerms || '-'}</td>
                                <td className="px-6 py-4 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${s.vatIncluded ? 'bg-slate-100 text-slate-600' : 'bg-blue-50 text-blue-600'}`}>
                                    {s.vatIncluded ? '부가세 포함' : '부가세 별도'}
                                  </span>
                                </td>
                                <td className="px-6 py-4 text-right font-mono">{productCountBySupplier(s)}</td>
                                <td className="px-6 py-4 text-right">
                                  <div className="flex justify-end gap-2">
                                    <button onClick={() => openSupplierModal(s)} className="p-1.5 text-slate-400 hover:text-blue-600"><Pencil size={16} /></button>
                                    <button onClick={() => handleSupplierDelete(s)} className="p-1.5 text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {/* Product Groups Tab */}
            {activeTab === 'groups' && (
              <>
                {!schema.productGroups ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-6">
                    <h3 className="font-bold text-amber-900 flex items-center gap-2 mb-2"><AlertTriangle size={18}/> 제품 그룹 기능을 아직 쓸 수 없습니다</h3>
                    <p className="text-sm text-amber-800 leading-relaxed">
                      데이터베이스에 <code className="bg-white px-1.5 py-0.5 rounded border text-xs">product_groups</code> 테이블이 없습니다.
                      프로젝트의 <code className="bg-white px-1.5 py-0.5 rounded border text-xs">supabase/migration.sql</code> 내용을
                      Supabase 대시보드의 SQL Editor에 붙여넣고 실행한 뒤 아래 버튼을 눌러주세요.
                      <br />기존 기능은 그대로 동작하며, 실행 전까지는 제품마다 송장 양식을 직접 고르면 됩니다.
                    </p>
                    <Button size="sm" className="mt-4" icon={<RefreshCw size={14}/>} onClick={() => { resetSchemaCache(); loadData(); }}>
                      적용 여부 다시 확인
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
                      <p className="text-xs text-slate-500 leading-relaxed">
                        같은 발주처·같은 송장 양식으로 나가는 제품들을 한 그룹으로 묶어두면,
                        제품을 새로 등록할 때 <b>그룹만 고르고 판매가·매입가만 입력</b>하면 됩니다.
                        송장 양식은 그룹이 쓰는 것을 그대로 쓰므로 <b>엑셀을 다시 등록할 필요가 없습니다.</b>
                      </p>
                      <div className="shrink-0">
                        <Button size="sm" onClick={() => openGroupModal()} icon={<Plus size={16} />} disabled={templates.length === 0}>그룹 등록</Button>
                      </div>
                    </div>

                    {templates.length === 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4 text-xs text-amber-800">
                        먼저 <b>송장 양식</b> 탭에서 양식을 하나 이상 등록해주세요. 그룹은 양식 하나를 골라 묶는 방식입니다.
                      </div>
                    )}

                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b text-slate-500 font-bold uppercase tracking-wider">
                            <tr>
                              <th className="px-6 py-3">그룹명</th>
                              <th className="px-6 py-3">발주처</th>
                              <th className="px-6 py-3">송장 양식</th>
                              <th className="px-6 py-3 text-right">택배비</th>
                              <th className="px-6 py-3 text-right">기타비</th>
                              <th className="px-6 py-3 text-right">수수료</th>
                              <th className="px-6 py-3 text-center">과세</th>
                              <th className="px-6 py-3 text-right">소속 제품</th>
                              <th className="px-6 py-3 text-right">관리</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {groups.length === 0 && (
                              <tr><td colSpan={9} className="px-6 py-10 text-center text-slate-400">
                                등록된 그룹이 없습니다. '그룹 등록'으로 공통 설정을 한 번만 저장해두세요.
                              </td></tr>
                            )}
                            {groups.map(g => (
                              <tr key={g.id} className="hover:bg-slate-50">
                                <td className="px-6 py-4 font-bold text-slate-800">
                                  {g.name}
                                  {g.bundleShipping && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 text-[10px] font-bold align-middle">묶음</span>
                                  )}
                                  {g.memo && <div className="text-[10px] font-normal text-slate-400 mt-0.5">{g.memo}</div>}
                                </td>
                                <td className="px-6 py-4">{g.supplierName || '-'}</td>
                                <td className="px-6 py-4">
                                  {templates.find(t => t.id === g.templateId)?.name
                                    || <span className="text-red-500">삭제된 양식</span>}
                                </td>
                                <td className="px-6 py-4 text-right font-mono text-slate-500">{(g.shippingCost || 0).toLocaleString()}</td>
                                <td className="px-6 py-4 text-right font-mono text-slate-500">{(g.otherCost || 0).toLocaleString()}</td>
                                <td className="px-6 py-4 text-right font-mono text-slate-500">{g.marketFeeRate || 0}%</td>
                                <td className="px-6 py-4 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${g.vatType === 'exempt' ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-600'}`}>
                                    {g.vatType === 'exempt' ? '면세' : '과세'}
                                  </span>
                                </td>
                                <td className="px-6 py-4 text-right font-mono">{productCountByGroup(g)}</td>
                                <td className="px-6 py-4 text-right">
                                  <div className="flex justify-end gap-2">
                                    <button onClick={() => handleGroupApply(g)} disabled={applyingGroupId === g.id}
                                      title="이 그룹 설정을 소속 제품 전체에 다시 적용"
                                      className="p-1.5 text-slate-400 hover:text-indigo-600 disabled:opacity-40">
                                      {applyingGroupId === g.id ? <RefreshCw size={16} className="animate-spin" /> : <Wand2 size={16} />}
                                    </button>
                                    <button onClick={() => openGroupModal(g)} className="p-1.5 text-slate-400 hover:text-blue-600"><Pencil size={16} /></button>
                                    <button onClick={() => handleGroupDelete(g)} className="p-1.5 text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-400 mt-3 leading-relaxed">
                      그룹은 <b>제품 등록 폼의 기본값</b>입니다. 저장되는 순간 값은 제품에 복사되므로,
                      제품 하나만 택배비가 다르면 그 제품에서 고쳐도 그룹은 영향을 받지 않습니다.
                      반대로 그룹 설정을 바꾼 뒤 소속 제품에 다시 입히려면 <Wand2 size={11} className="inline align-text-top" /> 버튼을 누르세요.
                    </p>
                  </>
                )}
              </>
            )}

            {/* Products Tab (Financials Added) */}
            {activeTab === 'products' && (
              <>
                <div className="flex items-center justify-between mb-4 gap-2">
                  <p className="text-[11px] text-slate-500">
                    제품 {products.length}개 중 <b className={bundleCount > 0 ? 'text-blue-600' : 'text-slate-400'}>묶음배송 가능 {bundleCount}개</b>
                    {bundleCount === 0 && products.length > 0 && (
                      <span className="text-amber-600"> — 묶음배송을 쓰시려면 제품을 수정해 켜거나 대량 등록에서 일괄 지정하세요</span>
                    )}
                  </p>
                  <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={handleMakeQuotes} disabled={quoteIds.size === 0} icon={<FileSpreadsheet size={16} />}>견적서 만들기{quoteIds.size > 0 && ` (${quoteIds.size})`}</Button>
                  <Button size="sm" variant="secondary" onClick={handleBulkModalOpen} icon={<FileUp size={16} />}>대량 등록</Button>
                  <Button size="sm" onClick={() => handleOpenProductModal()} icon={<Plus size={16} />}>개별 등록</Button>
                  </div>
                </div>
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex items-center gap-3">
                    <Search className="text-slate-400" size={18} />
                    <input type="text" placeholder="SKU 또는 제품명 검색..." className="bg-transparent border-none focus:ring-0 w-full text-sm outline-none" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                  </div>
                  <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
                    <label className="flex items-center gap-1.5">정렬
                      <select className="rounded border border-slate-200 px-2 py-1 bg-white" value={colSort ? 'col' : sortNewest ? 'new' : 'old'} onChange={e => { setSortNewest(e.target.value === 'new'); setColSort(null); }}>
                        <option value="new">등록일 최신순</option>
                        <option value="old">등록일 오래된순</option>
                        {colSort && <option value="col" disabled>{colSort.col} {colSort.desc ? '내림차순' : '오름차순'} (열 제목)</option>}
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5">등록일
                      <input type="date" className="rounded border border-slate-200 px-2 py-1 bg-white" value={fromDate} onChange={e => setFromDate(e.target.value)} />
                      이후
                      {fromDate && <button type="button" className="text-slate-400 hover:text-slate-600" onClick={() => setFromDate('')} aria-label="등록일 조건 지우기"><X size={14} /></button>}
                    </label>
                    <label className="flex items-center gap-1.5">견적서
                      <select className="rounded border border-slate-200 px-2 py-1 bg-white" value={quoteFilter} onChange={e => setQuoteFilter(e.target.value as 'all' | 'none' | 'done')}>
                        <option value="all">전체</option>
                        <option value="none">아직 안 만든 것</option>
                        <option value="done">만든 것</option>
                      </select>
                    </label>
                    <span className="ml-auto text-slate-400">{filteredProducts.length}개</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b text-slate-500 font-bold uppercase tracking-wider">
                        <tr>
                            <th className="pl-4 py-3 w-8" title="견적서에 넣을 제품">견적</th>
                            {sortHeader('SKU')}
                            {sortHeader('제품명')}
                            {sortHeader('발주처')}
                            {schema.productGroups && sortHeader('그룹')}
                            {sortHeader('매입가', 'text-right')}
                            {sortHeader('판매가', 'text-right')}
                            {sortHeader('예상마진', 'text-right text-indigo-600')}
                            <th className="px-6 py-3 text-right">관리</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredProducts.map((p) => (
                            <tr key={p.id} className="hover:bg-slate-50">
                              <td className="pl-4 py-4">
                                <input type="checkbox" aria-label={`${p.name} 견적서에 넣기`} checked={quoteIds.has(p.id)} onChange={() => toggleQuote(p.id)} />
                              </td>
                              <td className="px-6 py-4 font-mono">
                                {p.sku}
                                {p.createdAt && <div className="text-[10px] text-slate-400 font-sans">{shortDate(p.createdAt)} 등록</div>}
                              </td>
                              <td className="px-6 py-4 font-medium">
                                {p.name}
                                {p.quotedAt && (
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold align-middle"
                                    title="이 날짜에 키토·다온 견적서를 만들었습니다">견적서 만듬 {shortDate(p.quotedAt)}</span>
                                )}
                                {p.bundleShipping && (
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 text-[10px] font-bold align-middle"
                                    title="같은 수취인·전화번호·주소면 송장 한 장으로 묶습니다">묶음</span>
                                )}
                              </td>
                              <td className="px-6 py-4">{p.supplierName}</td>
                              {schema.productGroups && (
                                <td className="px-6 py-4">
                                  {p.groupId
                                    ? <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-600 text-[10px] font-bold">{groups.find(g => g.id === p.groupId)?.name || '삭제된 그룹'}</span>
                                    : <span className="text-slate-300">-</span>}
                                </td>
                              )}
                              <td className="px-6 py-4 text-right font-mono text-slate-500">{p.purchaseCost?.toLocaleString()}</td>
                              <td className="px-6 py-4 text-right font-mono font-bold">{p.salesPrice?.toLocaleString()}</td>
                              <td className="px-6 py-4 text-right font-mono text-indigo-600 font-bold">
                                  {estProfit(p).toLocaleString()}
                              </td>
                              <td className="px-6 py-4 text-right">
                                <div className="flex justify-end gap-2">
                                  <button onClick={() => handleOpenProductModal(p)} className="p-1.5 text-slate-400 hover:text-blue-600"><Pencil size={16} /></button>
                                  <button onClick={() => handleProductDelete(p.id)} className="p-1.5 text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
                                </div>
                              </td>
                            </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <YouTubeEmbed url={appSettings.youtube_tutorial_product} title="제품 등록 가이드" />
                {/* 오른쪽 아래 떠 있는 메뉴: 긴 목록 중간에서도 견적서 만들기·맨 위로 */}
                <div className="fixed right-4 bottom-6 z-40 flex flex-col items-end gap-2">
                  {quoteIds.size > 0 && (
                    <div className="bg-white rounded-xl shadow-lg border border-slate-200 p-3 flex flex-col gap-2 w-44">
                      <div className="text-xs text-slate-600"><b className="text-slate-900">{quoteIds.size}개</b> 선택</div>
                      <Button size="sm" onClick={handleMakeQuotes} icon={<FileSpreadsheet size={16} />}>견적서 만들기</Button>
                      <button type="button" className="text-[11px] text-slate-400 hover:text-slate-600" onClick={() => setQuoteIds(new Set())}>선택 해제</button>
                    </div>
                  )}
                  <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                    className="w-11 h-11 rounded-full bg-slate-800 text-white shadow-lg flex items-center justify-center hover:bg-slate-700" aria-label="맨 위로" title="맨 위로">
                    <ArrowUp size={20} />
                  </button>
                </div>
              </>
            )}

            {/* Account Tab (No Changes) */}
            {activeTab === 'account' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
                  <div className="lg:col-span-2 space-y-6">
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8">
                        <div className="flex justify-between items-start mb-8">
                            <div><h3 className="text-xl font-bold text-slate-900 flex items-center gap-2 mb-1"><UserCog size={22} className="text-primary" /> 내 정보 및 멤버십</h3></div>
                            <span className={`px-4 py-1.5 rounded-full text-xs font-bold ${currentTier.id === 'gold' ? 'bg-amber-50 text-amber-600' : 'bg-blue-50 text-blue-600'}`}>{currentTier.name}</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                            <div className="space-y-6">
                                <div><div className="text-[10px] uppercase font-bold text-slate-400">이메일</div><div className="text-base font-bold">{user?.email}</div></div>
                                <div className="pt-4 border-t border-slate-100"><button onClick={handleSoftDeleteAccount} className="text-xs text-red-400 hover:underline">서비스 탈퇴</button></div>
                            </div>
                            <div className="bg-slate-50 p-6 rounded-2xl border border-slate-200/60 space-y-6">
                                <div className="flex items-center gap-2 text-sm font-bold text-slate-700 mb-2"><Sparkles size={16} className="text-primary"/> 현재 등급 사용량</div>
                                <div className="space-y-5">{statsBar(stats.templateCount, currentTier.max_templates, "송장 양식")}{statsBar(stats.productCount, currentTier.max_products, "제품 등록")}</div>
                            </div>
                        </div>
                    </div>
                  </div>
              </div>
            )}
        </>
      )}

      {isProductModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden animate-fade-in my-8">
            <div className="px-6 py-4 border-b flex justify-between items-center bg-slate-50">
                <h3 className="font-bold text-slate-800">{editingProductId ? '제품 수정 (CRM)' : '제품 등록 (CRM)'}</h3>
                <button onClick={() => setIsProductModalOpen(false)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            <form onSubmit={handleProductSubmit} className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              
              {/* 기본 정보 */}
              <div className="space-y-4 md:col-span-2">
                <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2 pb-2 border-b"><PackageCheck size={16}/> 기본 제품 정보</h4>
              </div>

              {schema.productGroups && (
                <div className="md:col-span-2 bg-indigo-50 border border-indigo-100 rounded-lg p-3">
                  <label className="text-[11px] font-bold text-indigo-800 mb-1.5 block flex items-center gap-1.5">
                    <Layers size={13} /> 제품 그룹
                  </label>
                  <select className="w-full rounded-lg border border-indigo-200 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-primary/20"
                    value={newGroupId} onChange={e => handleGroupPick(e.target.value)}>
                    <option value="">그룹 없음 (직접 입력)</option>
                    {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                  <p className="text-[10px] text-indigo-500 mt-1.5 leading-relaxed">
                    {groups.length === 0
                      ? "'제품 그룹' 탭에서 그룹을 먼저 만들면, 여기서 고르는 것만으로 송장 양식·발주처·비용이 자동으로 채워집니다."
                      : '고르면 송장 양식 · 발주처 · 택배비 · 기타비용 · 수수료율 · 과세 · 묶음배송이 자동으로 채워집니다. 이 제품만 다르면 아래에서 고치세요.'}
                  </p>
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">SKU (필수)</label>
                <input required placeholder="예: PROD-101" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none" value={newSku} onChange={e => setNewSku(e.target.value)} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">제품명 (필수)</label>
                <input required placeholder="예: 대왕 치즈 스틱" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none" value={newName} onChange={e => setNewName(e.target.value)} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">발주처 (필수)</label>
                {schema.suppliers ? (
                  <>
                    <select required className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:ring-2 focus:ring-primary/20 outline-none" value={newSupplierId} onChange={e => setNewSupplierId(e.target.value)}>
                        <option value="">발주처 선택 *</option>
                        {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    <button type="button" onClick={() => { setIsProductModalOpen(false); setActiveTab('suppliers'); openSupplierModal(); }} className="text-[10px] text-primary hover:underline mt-1">+ 새 발주처 등록하기</button>
                  </>
                ) : (
                  <input required placeholder="예: (주)에이비씨" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm focus:ring-2 focus:ring-primary/20 outline-none" value={newSupplier} onChange={e => setNewSupplier(e.target.value)} />
                )}
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">송장 양식 (필수)</label>
                <select required className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:ring-2 focus:ring-primary/20 outline-none" value={selectedTemplateId} onChange={e => setSelectedTemplateId(e.target.value)}>
                    <option value="">송장 양식 선택 *</option>
                    {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>

              {/* 대체 제품명 */}
              <div className="md:col-span-2 bg-slate-50 p-3 rounded-lg border border-slate-100">
                  <div className="flex items-center gap-3 mb-2">
                     <span className="text-xs font-bold text-slate-600">대체 제품명 사용</span>
                     <button type="button" onClick={() => setNewUseAdditionalName(!newUseAdditionalName)} className={`w-9 h-5 rounded-full relative transition-colors ${newUseAdditionalName ? 'bg-primary' : 'bg-slate-300'}`}>
                        <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${newUseAdditionalName ? 'left-5' : 'left-1'}`} />
                     </button>
                  </div>
                  {newUseAdditionalName && (
                      <input placeholder="송장에 출력될 대체 이름" className="w-full rounded border border-slate-200 px-3 py-2 text-sm bg-white" value={newAdditionalName} onChange={e => setNewAdditionalName(e.target.value)} />
                  )}
              </div>

              {/* CRM Financial Info */}
              <div className="space-y-4 md:col-span-2 pt-4">
                <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2 pb-2 border-b"><DollarSign size={16}/> 재무/정산 정보 (CRM)</h4>
              </div>

              <div>
                <label className="text-[11px] font-bold text-blue-600 mb-1.5 block">판매가 (매출액)</label>
                <input type="number" className="w-full rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm font-bold text-blue-900 focus:ring-2 focus:ring-blue-500/20 outline-none" value={salesPrice} onChange={e => setSalesPrice(Number(e.target.value))} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-red-500 mb-1.5 block">매입가 (발주처 지급액)</label>
                <input type="number" className="w-full rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-bold text-red-900 focus:ring-2 focus:ring-red-500/20 outline-none" value={purchaseCost} onChange={e => setPurchaseCost(Number(e.target.value))} />
                <p className="text-[10px] text-slate-400 mt-1">
                  {(suppliers.find(s => s.id === newSupplierId)?.vatIncluded ?? true)
                    ? '이 발주처는 매입가를 부가세 포함으로 봅니다.'
                    : '이 발주처는 매입가를 부가세 별도로 봅니다 (지급 시 10% 추가).'}
                </p>
              </div>
              <div className="md:col-span-2">
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">과세 구분</label>
                <div className="flex gap-2">
                  {([['taxable', '과세 (부가세 10%)'], ['exempt', '면세 (부가세 없음)']] as [VatType, string][]).map(([v, label]) => (
                    <button key={v} type="button" onClick={() => setVatType(v)}
                      className={`flex-1 py-2.5 rounded-lg text-xs font-bold border transition-colors ${vatType === v ? 'bg-primary text-white border-primary' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {!schema.productVat && (
                  <p className="text-[10px] text-amber-600 mt-1">* 마이그레이션 SQL 실행 전이라 과세 구분은 아직 저장되지 않습니다.</p>
                )}
              </div>
              <div className="md:col-span-2">
                <label className="flex items-start gap-2.5 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <input type="checkbox" checked={bundleShipping} onChange={e => setBundleShipping(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300" />
                  <span className="text-[11px] leading-relaxed text-slate-600">
                    <b className="text-slate-800">묶음배송 가능</b><br />
                    같은 발주처의 다른 묶음배송 가능 제품과 <b>수취인·전화번호·주소가 같으면</b> 송장 한 장으로 합칩니다.
                    냉동·생선처럼 따로 보내야 하는 제품은 꺼두세요.
                  </span>
                </label>
                {!schema.productBundle && (
                  <p className="text-[10px] text-amber-600 mt-1">* 마이그레이션 SQL 실행 전이라 묶음배송 설정은 아직 저장되지 않습니다.</p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">택배비용</label>
                    <input type="number" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" value={shippingCost} onChange={e => setShippingCost(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">기타비용</label>
                    <input type="number" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" value={otherCost} onChange={e => setOtherCost(Number(e.target.value))} />
                  </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500 mb-1.5 block">마켓 수수료율 (%)</label>
                <div className="relative">
                    <input type="number" step="0.1" className="w-full rounded-lg border border-slate-200 pl-3 pr-8 py-2.5 text-sm" value={marketFeeRate} onChange={e => setMarketFeeRate(Number(e.target.value))} />
                    <span className="absolute right-3 top-2.5 text-sm text-slate-400">%</span>
                </div>
              </div>

              {/* Profit Preview */}
              <div className="md:col-span-2 bg-indigo-50 border border-indigo-100 rounded-lg p-4 flex justify-between items-center">
                  <span className="text-xs font-bold text-indigo-800">예상 개당 순수익</span>
                  <span className="text-lg font-black text-indigo-600">
                      {estProfit({ salesPrice, purchaseCost, shippingCost, otherCost, marketFeeRate, vatType, supplierId: newSupplierId, supplierName: resolvedSupplierName }).toLocaleString()} 원
                  </span>
              </div>

              <div className="md:col-span-2 flex justify-end gap-2 pt-4 border-t border-slate-100">
                  <button type="button" onClick={() => setIsProductModalOpen(false)} className="px-5 py-2.5 text-sm font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors">취소</button>
                  <button type="submit" className="px-6 py-2.5 text-sm font-bold text-white bg-primary rounded-lg hover:bg-primary-hover transition-all shadow-lg shadow-primary/20">저장</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <TemplateEditModal
        open={!!editingTemplate}
        template={editingTemplate}
        takenNames={templates.filter(t => t.id !== editingTemplate?.id).map(t => t.name)}
        aliasSupported={schema.templateAliases}
        onClose={() => setEditingTemplate(null)}
        onSave={handleTemplateSave}
      />

      <SupplierFormModal
        key={editingSupplierId ?? 'new'}
        open={isSupplierModalOpen}
        editing={!!editingSupplierId}
        initial={supplierInitial}
        takenNames={suppliers.filter(s => s.id !== editingSupplierId).map(s => s.name)}
        onClose={() => setIsSupplierModalOpen(false)}
        onSave={handleSupplierSave}
      />

      <ProductGroupFormModal
        key={editingGroupId ?? 'new-group'}
        open={isGroupModalOpen}
        editing={!!editingGroupId}
        initial={groupInitial}
        takenNames={groups.filter(g => g.id !== editingGroupId).map(g => g.name)}
        templates={templates}
        suppliers={suppliers}
        useSupplierMaster={schema.suppliers}
        vatSupported={schema.productVat}
        bundleSupported={schema.productBundle}
        onClose={() => setIsGroupModalOpen(false)}
        onSave={handleGroupSave}
      />

      <BulkProductImport
        open={isBulkModalOpen}
        onClose={() => setIsBulkModalOpen(false)}
        templates={templates}
        suppliers={suppliers}
        groups={groups}
        existingProducts={products}
        useSupplierMaster={schema.suppliers}
        bundleSupported={schema.productBundle}
        remainingSlots={Math.max(0, currentTier.max_products - products.length)}
        onSubmit={handleBulkSubmit}
      />
    </div>
  );
};
