
import type { RoundDailyRow, RoundDailyTotal } from './roundHistory';
import { supabase } from './supabase';
import type { SupplierHistoryEntry } from './project';
import type { Party } from './hometax/types';
import { parcelGroups } from './parcel';
import { isKnownFile } from './trackingMatch';
import { Product, InvoiceTemplate, UserProfile, Tier, ActivityLog, SalesRecord, AppSettings, AnalyticsEvent, BlogPost, UserGuide, Supplier, ProductGroup } from '../types';

export type { AppSettings };

// Helper to handle Supabase "snake_case" to "camelCase" mapping
const mapProductFromDB = (data: any): Product => ({
  id: data.id,
  sku: data.sku,
  name: data.name,
  additionalName: data.additional_name,
  useAdditionalName: data.use_additional_name,
  supplierName: data.supplier_name,
  supplierId: data.supplier_id || undefined,
  templateId: data.template_id,
  groupId: data.group_id || undefined,
  user_id: data.user_id,
  // Financial Mapping
  purchaseCost: data.purchase_cost || 0,
  salesPrice: data.sales_price || 0,
  shippingCost: data.shipping_cost || 0,
  otherCost: data.other_cost || 0,
  marketFeeRate: data.market_fee_rate || 0,
  vatType: data.vat_type === 'exempt' ? 'exempt' : 'taxable',
  bundleShipping: data.bundle_shipping === true,
  spec: data.spec ?? undefined,
  category: data.category ?? undefined,
  counterpartSku: data.counterpart_sku ?? undefined,
  note: data.note ?? undefined,
  coopGroup: data.coop_group ?? undefined,
  ramenPacks: data.ramen_packs == null ? undefined : Number(data.ramen_packs),
  backMargin: data.back_margin == null ? undefined : Number(data.back_margin),
  vendorParts: Array.isArray(data.vendor_parts) ? data.vendor_parts : undefined,
  createdAt: data.created_at ?? undefined,
  quotedAt: data.quoted_at ?? undefined,
});

const mapSupplierFromDB = (data: any): Supplier => ({
  id: data.id,
  name: data.name,
  code: data.code || '',
  manager: data.manager || '',
  phone: data.phone || '',
  email: data.email || '',
  bizNo: data.biz_no || '',
  paymentTerms: data.payment_terms || '',
  vatIncluded: data.vat_included === false ? false : true,
  memo: data.memo || '',
  user_id: data.user_id,
});

const mapProductGroupFromDB = (data: any): ProductGroup => ({
  id: data.id,
  name: data.name,
  templateId: data.template_id,
  supplierId: data.supplier_id || undefined,
  supplierName: data.supplier_name || '',
  shippingCost: Number(data.shipping_cost) || 0,
  otherCost: Number(data.other_cost) || 0,
  marketFeeRate: Number(data.market_fee_rate) || 0,
  vatType: data.vat_type === 'exempt' ? 'exempt' : 'taxable',
  bundleShipping: data.bundle_shipping === true,
  memo: data.memo || '',
  user_id: data.user_id,
});

/* ------------------------------------------------------------------ *
 * 스키마 지원 여부 감지
 *
 * suppliers 테이블과 vat_type 컬럼은 마이그레이션 SQL을 실행해야 생긴다.
 * 아직 실행하지 않은 사용자의 앱이 깨지지 않도록, 새 필드는 지원이 확인된
 * 경우에만 읽고 쓴다. (supabase/migration.sql 참고)
 * ------------------------------------------------------------------ */
export interface SchemaSupport {
  suppliers: boolean;   // suppliers 테이블 + products.supplier_id
  productVat: boolean;  // products.vat_type
  salesVat: boolean;    // sales_records.total_vat_amount
  templateAliases: boolean; // invoice_templates.header_aliases
  productBundle: boolean;   // products.bundle_shipping
  productGroups: boolean;   // product_groups 테이블 + products.group_id
  productMeta: boolean;     // products.spec 등 단가표 항목 + product_supplier_history
  salesRound: boolean;      // sales_records.round_name 등 2단계 정산 열
}

/** 마이그레이션 실행 전 기본값. 새 필드는 전부 꺼진 상태로 시작한다. */
export const NO_SCHEMA_SUPPORT: SchemaSupport = {
  suppliers: false, productVat: false, salesVat: false,
  templateAliases: false, productBundle: false, productGroups: false, productMeta: false, salesRound: false,
};

let schemaCache: SchemaSupport | null = null;

export const getSchemaSupport = async (force = false): Promise<SchemaSupport> => {
  if (schemaCache && !force) return schemaCache;
  if (!supabase) {
    schemaCache = { ...NO_SCHEMA_SUPPORT };
    return schemaCache;
  }
  const probe = async (table: string, columns: string) => {
    try {
      const { error } = await supabase.from(table).select(columns).limit(1);
      return !error;
    } catch (e) { return false; }
  };
  const [suppliers, productVat, salesVat, templateAliases, productBundle, productGroups, productMeta, salesRound] = await Promise.all([
    (async () => (await probe('suppliers', 'id')) && (await probe('products', 'supplier_id')))(),
    probe('products', 'vat_type'),
    probe('sales_records', 'total_vat_amount'),
    probe('invoice_templates', 'header_aliases'),
    probe('products', 'bundle_shipping'),
    (async () => (await probe('product_groups', 'id')) && (await probe('products', 'group_id')))(),
    (async () => (await probe('products', 'spec')) && (await probe('product_supplier_history', 'id')))(),
    probe('sales_records', 'round_name'),
  ]);
  schemaCache = { suppliers, productVat, salesVat, templateAliases, productBundle, productGroups, productMeta, salesRound };
  return schemaCache;
};

/** 마이그레이션을 방금 실행한 경우 캐시를 비우기 위해 사용 */
export const resetSchemaCache = () => { schemaCache = null; };

/* ----------------------------- 발주처 ----------------------------- */

export const fetchSuppliers = async (): Promise<Supplier[]> => {
  const schema = await getSchemaSupport();
  if (!supabase || !schema.suppliers) return [];
  const { data, error } = await supabase.from('suppliers').select('*').order('name');
  if (error) return [];
  return (data || []).map(mapSupplierFromDB);
};

const supplierPayload = (s: Partial<Supplier>) => {
  const p: any = {};
  if (s.name !== undefined) p.name = String(s.name).trim();
  if (s.code !== undefined) p.code = s.code || null;
  if (s.manager !== undefined) p.manager = s.manager || null;
  if (s.phone !== undefined) p.phone = s.phone || null;
  if (s.email !== undefined) p.email = s.email || null;
  if (s.bizNo !== undefined) p.biz_no = s.bizNo || null;
  if (s.paymentTerms !== undefined) p.payment_terms = s.paymentTerms || null;
  if (s.vatIncluded !== undefined) p.vat_included = s.vatIncluded;
  if (s.memo !== undefined) p.memo = s.memo || null;
  return p;
};

export const createSupplier = async (supplier: Omit<Supplier, 'id' | 'user_id'>): Promise<Supplier> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const { data, error } = await supabase.from('suppliers')
    .insert({ user_id: user.id, ...supplierPayload(supplier) }).select().single();
  if (error) {
    if (String(error.code) === '23505') throw new Error(`이미 등록된 발주처입니다: ${supplier.name}`);
    throw error;
  }
  await logActivity(user.id, 'CREATE_SUPPLIER', `발주처 '${supplier.name}' 등록`);
  return mapSupplierFromDB(data);
};

export const updateSupplier = async (id: string, updates: Partial<Supplier>): Promise<Supplier> => {
  const { data, error } = await supabase.from('suppliers')
    .update(supplierPayload(updates)).eq('id', id).select().single();
  if (error) {
    if (String(error.code) === '23505') throw new Error(`이미 등록된 발주처 이름입니다.`);
    throw error;
  }
  return mapSupplierFromDB(data);
};

export const deleteSupplier = async (id: string): Promise<void> => {
  const { count } = await supabase.from('products')
    .select('*', { count: 'exact', head: true }).eq('supplier_id', id);
  if ((count || 0) > 0) {
    throw new Error(`이 발주처에 연결된 제품이 ${count}개 있습니다. 제품의 발주처를 먼저 변경해주세요.`);
  }
  const { error } = await supabase.from('suppliers').delete().eq('id', id);
  if (error) throw error;
};

/**
 * 기존 제품들의 발주처명(자유 텍스트)을 읽어 발주처 마스터로 옮기고 연결한다.
 * 이미 등록된 이름은 건너뛰므로 여러 번 실행해도 안전하다.
 */
export const migrateSuppliersFromProducts = async (): Promise<{ created: number; linked: number }> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');

  const products = await fetchProducts();
  const existing = await fetchSuppliers();
  const byName = new Map(existing.map(s => [s.name.trim(), s]));

  const names = Array.from(new Set(
    products.map(p => String(p.supplierName || '').trim()).filter(Boolean),
  ));
  const toCreate = names.filter(n => !byName.has(n));

  if (toCreate.length > 0) {
    const { data, error } = await supabase.from('suppliers')
      .insert(toCreate.map(name => ({ user_id: user.id, name, vat_included: true })))
      .select();
    if (error) throw error;
    (data || []).map(mapSupplierFromDB).forEach(s => byName.set(s.name.trim(), s));
  }

  let linked = 0;
  for (const p of products) {
    const target = byName.get(String(p.supplierName || '').trim());
    if (target && p.supplierId !== target.id) {
      const { error } = await supabase.from('products').update({ supplier_id: target.id }).eq('id', p.id);
      if (!error) linked++;
    }
  }
  await logActivity(user.id, 'MIGRATE_SUPPLIERS', `발주처 ${toCreate.length}곳 생성, 제품 ${linked}건 연결`);
  return { created: toCreate.length, linked };
};

/* --------------------------- 제품 그룹 ---------------------------- *
 * 그룹은 제품 등록 폼의 '기본값 묶음'이다. 저장 시 값은 제품 행에 복사되므로
 * 송장 출력·정산 코드는 그룹의 존재를 몰라도 된다 (types.ts ProductGroup 참고).
 * ------------------------------------------------------------------ */

export const fetchProductGroups = async (): Promise<ProductGroup[]> => {
  const schema = await getSchemaSupport();
  if (!supabase || !schema.productGroups) return [];
  const { data, error } = await supabase.from('product_groups').select('*').order('name');
  if (error) return [];
  return (data || []).map(mapProductGroupFromDB);
};

const groupPayload = (g: Partial<ProductGroup>) => {
  const p: any = {};
  if (g.name !== undefined) p.name = String(g.name).trim();
  if (g.templateId !== undefined) p.template_id = g.templateId;
  if (g.supplierId !== undefined) p.supplier_id = g.supplierId || null;
  if (g.supplierName !== undefined) p.supplier_name = g.supplierName || '';
  if (g.shippingCost !== undefined) p.shipping_cost = g.shippingCost || 0;
  if (g.otherCost !== undefined) p.other_cost = g.otherCost || 0;
  if (g.marketFeeRate !== undefined) p.market_fee_rate = g.marketFeeRate || 0;
  if (g.vatType !== undefined) p.vat_type = g.vatType || 'taxable';
  if (g.bundleShipping !== undefined) p.bundle_shipping = g.bundleShipping === true;
  if (g.memo !== undefined) p.memo = g.memo || null;
  return p;
};

export const createProductGroup = async (group: Omit<ProductGroup, 'id' | 'user_id'>): Promise<ProductGroup> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const { data, error } = await supabase.from('product_groups')
    .insert({ user_id: user.id, ...groupPayload(group) }).select().single();
  if (error) {
    if (String(error.code) === '23505') throw new Error(`이미 등록된 그룹 이름입니다: ${group.name}`);
    throw error;
  }
  await logActivity(user.id, 'CREATE_PRODUCT_GROUP', `제품 그룹 '${group.name}' 등록`);
  return mapProductGroupFromDB(data);
};

export const updateProductGroup = async (id: string, updates: Partial<ProductGroup>): Promise<ProductGroup> => {
  const { data, error } = await supabase.from('product_groups')
    .update(groupPayload(updates)).eq('id', id).select().single();
  if (error) {
    if (String(error.code) === '23505') throw new Error('이미 등록된 그룹 이름입니다.');
    throw error;
  }
  return mapProductGroupFromDB(data);
};

/**
 * 그룹을 지워도 제품은 지워지지 않는다. 제품은 이미 값을 자기 행에 갖고 있고,
 * group_id 만 비워진다 (on delete set null).
 */
export const deleteProductGroup = async (id: string): Promise<void> => {
  const { error } = await supabase.from('product_groups').delete().eq('id', id);
  if (error) throw error;
};

/**
 * 그룹의 현재 설정을 소속 제품 전체에 다시 입힌다.
 * 제품마다 따로 정하는 값(SKU·제품명·판매가·매입가)은 건드리지 않는다.
 * @returns 실제로 바뀐 제품 수
 */
export const applyGroupToProducts = async (group: ProductGroup): Promise<number> => {
  const schema = await getSchemaSupport();
  if (!schema.productGroups) return 0;

  const updates: any = {
    template_id: group.templateId,
    supplier_name: group.supplierName,
    shipping_cost: group.shippingCost || 0,
    other_cost: group.otherCost || 0,
    market_fee_rate: group.marketFeeRate || 0,
  };
  if (schema.suppliers) updates.supplier_id = group.supplierId || null;
  if (schema.productVat) updates.vat_type = group.vatType || 'taxable';
  if (schema.productBundle) updates.bundle_shipping = group.bundleShipping === true;

  const { data, error } = await supabase.from('products')
    .update(updates).eq('group_id', group.id).select('id');
  if (error) throw error;

  const { data: { user } } = await supabase.auth.getUser();
  if (user) await logActivity(user.id, 'APPLY_PRODUCT_GROUP', `그룹 '${group.name}' 설정을 제품 ${(data || []).length}건에 적용`);
  return (data || []).length;
};

// 양식의 빈 열 제목은 null 로 저장돼 있을 수 있다. 문자열 연산이 깨지지 않도록 '' 로 바꾼다.
const toHeaderList = (v: any): string[] => Array.isArray(v) ? v.map(h => String(h ?? '')) : v;

const mapTemplateFromDB = (data: any): InvoiceTemplate => ({
  id: data.id,
  name: data.name,
  headers: toHeaderList(data.headers),
  outputHeaders: toHeaderList(data.output_headers || data.headers),
  headerAliases: Array.isArray(data.header_aliases) ? data.header_aliases : undefined,
  user_id: data.user_id,
});

// Tier Definitions
export const DEFAULT_TIERS: Record<string, Tier> = {
  free: { id: 'free', name: '무료 회원', max_products: 2, max_templates: 1, max_crm_count: 20 },
  silver: { id: 'silver', name: '실버 회원', max_products: 8, max_templates: 3, max_crm_count: 300 },
  gold: { id: 'gold', name: '골드 회원', max_products: 1000, max_templates: 50, max_crm_count: 999999 },
  admin: { id: 'admin', name: '관리자', max_products: 9999, max_templates: 9999, max_crm_count: 999999 },
};

export const fetchAllTiers = async (): Promise<Tier[]> => {
    if (supabase) {
        try {
            const { data, error } = await supabase.from('tiers').select('*').order('max_products', { ascending: true });
            if (error) return Object.values(DEFAULT_TIERS);
            return (data || []).map((t: any) => ({
                ...DEFAULT_TIERS[t.id],
                ...t
            }));
        } catch (e) {
            return Object.values(DEFAULT_TIERS);
        }
    }
    return Object.values(DEFAULT_TIERS);
};

export const updateTier = async (id: string, updates: Partial<Tier>) => {
    if (supabase) {
        const { error } = await supabase.from('tiers').update(updates).eq('id', id);
        if (error) throw new Error(`등급 업데이트 실패: ${error.message}`);
    }
};

export const SETTING_KEYS: (keyof AppSettings)[] = [
    'silver_subscription_url', 'gold_subscription_url', 'youtube_tutorial_template', 
    'youtube_tutorial_product', 'youtube_tutorial_convert', 'price_silver_original', 
    'price_silver_sale', 'price_gold_original', 'price_gold_sale'
];

export const fetchAppSettings = async (): Promise<AppSettings> => {
    const defaults: AppSettings = {
        silver_subscription_url: '', gold_subscription_url: '', youtube_tutorial_template: '',
        youtube_tutorial_product: '', youtube_tutorial_convert: '',
        price_silver_original: '11000', price_silver_sale: '5500',
        price_gold_original: '15000', price_gold_sale: '8800'
    };
    if (!supabase) return JSON.parse(localStorage.getItem('demo_settings') || JSON.stringify(defaults));
    try {
        const { data, error } = await supabase.from('app_settings').select('key, value');
        if (error) return defaults;
        const settings: any = { ...defaults };
        if (data && data.length > 0) {
            data.forEach((row: any) => {
                if (SETTING_KEYS.includes(row.key as keyof AppSettings)) settings[row.key as keyof AppSettings] = row.value || '';
            });
        }
        return settings;
    } catch (e) { return defaults; }
};

export const updateAppSettings = async (settings: AppSettings) => {
    const payload = SETTING_KEYS.map(key => ({ key: key, value: settings[key] ? String(settings[key]).trim() : '' }));
    if (supabase) {
        const { error } = await supabase.from('app_settings').upsert(payload, { onConflict: 'key' });
        if (error) throw new Error(`저장 실패 (${error.code}): ${error.message}`);
    } else { localStorage.setItem('demo_settings', JSON.stringify(settings)); }
};

export const logActivity = async (userId: string, actionType: string, description: string) => {
  if (supabase) {
    try { await supabase.from('activity_logs').insert({ user_id: userId, action_type: actionType, description: description }); } catch (e) {}
  }
};
export const fetchActivityLogs = async (userId: string): Promise<ActivityLog[]> => {
  if (supabase) {
    const { data, error } = await supabase.from('activity_logs').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    return error ? [] : data || [];
  }
  return [];
};
export const fetchAllActivityLogs = async (): Promise<ActivityLog[]> => {
    if (supabase) {
        const { data, error } = await supabase.from('activity_logs').select('*').order('created_at', { ascending: false }).limit(100);
        return (data || []).map((log: any) => ({ ...log, user_email: log.user_email || log.user_id }));
    }
    return [];
};

export const getUserProfile = async (userId: string): Promise<UserProfile | null> => {
  if (supabase) {
    try {
        const { data, error } = await supabase.from('profiles').select('*, tier:tiers(*)').eq('id', userId).single();
        if (error) throw error;
        const dbTier = data.tier;
        const defaultTier = DEFAULT_TIERS[data.tier_id] || DEFAULT_TIERS['free'];
        const effectiveTier = dbTier ? { ...defaultTier, ...dbTier } : defaultTier;
        return { ...data, tier: effectiveTier };
    } catch (e) { return { id: userId, email: '', tier_id: 'free', role: 'user', tier: DEFAULT_TIERS['free'] }; }
  }
  return null;
};
export const fetchAllProfiles = async (): Promise<UserProfile[]> => {
  if (supabase) {
    const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((p: any) => ({ ...p, tier: DEFAULT_TIERS[p.tier_id] || DEFAULT_TIERS['free'] }));
  }
  return [];
};
export const updateUserProfile = async (userId: string, updates: any) => {
    if (supabase) { const { error } = await supabase.from('profiles').update(updates).eq('id', userId); if (error) throw error; }
};
export const getUsageStats = async (userId: string) => {
  if (supabase) {
    try {
      const { count: productCount } = await supabase.from('products').select('*', { count: 'exact', head: true }).eq('user_id', userId);
      const { count: templateCount } = await supabase.from('invoice_templates').select('*', { count: 'exact', head: true }).eq('user_id', userId);
      return { productCount: productCount || 0, templateCount: templateCount || 0 };
    } catch (e) { return { productCount: 0, templateCount: 0 }; }
  }
  return { productCount: 0, templateCount: 0 };
};

export const fetchTemplates = async (): Promise<InvoiceTemplate[]> => {
  if (supabase) {
    const { data, error } = await supabase.from('invoice_templates')
      .select('*').order('created_at', { ascending: true }).order('name', { ascending: true });
    if (error) throw error;
    return (data || []).map(mapTemplateFromDB);
  }
  return [];
};
export const createTemplate = async (template: Omit<InvoiceTemplate, 'id' | 'user_id'>): Promise<InvoiceTemplate> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const payload: any = { user_id: user.id, name: template.name, headers: template.headers };
  if (template.outputHeaders && template.outputHeaders.length > 0) { payload.output_headers = template.outputHeaders; }
  const tplSchema = await getSchemaSupport();
  if (tplSchema.templateAliases && template.headerAliases) payload.header_aliases = template.headerAliases;
  const { data, error } = await supabase.from('invoice_templates').insert(payload).select().single();
  if (error) throw error;
  await logActivity(user.id, 'CREATE_TEMPLATE', `송장 양식 '${template.name}' 생성`);
  return mapTemplateFromDB(data);
};
export const updateTemplate = async (id: string, template: Omit<InvoiceTemplate, 'id' | 'user_id'>): Promise<InvoiceTemplate> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const payload: any = { name: template.name, headers: template.headers };
  // 출력용 제목을 비워서 저장하면 1행을 그대로 쓰게 된다 (mapTemplateFromDB 참고)
  payload.output_headers = (template.outputHeaders && template.outputHeaders.length > 0) ? template.outputHeaders : null;
  const tplSchema = await getSchemaSupport();
  if (tplSchema.templateAliases) payload.header_aliases = template.headerAliases ?? null;
  const { data, error } = await supabase.from('invoice_templates').update(payload).eq('id', id).select().single();
  if (error) throw error;
  await logActivity(user.id, 'UPDATE_TEMPLATE', `송장 양식 '${template.name}' 수정`);
  return mapTemplateFromDB(data);
};
export const deleteTemplate = async (id: string): Promise<void> => {
  if (supabase) await supabase.from('invoice_templates').delete().eq('id', id);
};

export const fetchProducts = async (): Promise<Product[]> => {
  if (supabase) {
    // 대량 등록은 한 트랜잭션이라 created_at 이 전부 같다. 그러면 정렬이 불안정해져서
    // 제품을 하나 수정할 때마다 목록 순서가 뒤바뀐다. sku 를 2차 기준으로 고정한다.
    const { data, error } = await supabase.from('products')
      .select('*').order('created_at', { ascending: true }).order('sku', { ascending: true });
    if (error) throw error;
    return (data || []).map(mapProductFromDB);
  }
  return [];
};
// Fix errors by correctly mapping product properties from camelCase to snake_case for Supabase insert
/** 단가표 항목. 넘겨준 것만 담고, 빈 문자열은 null 로 저장한다. */
const META_COLUMNS: [keyof Product, string][] = [
  ['spec', 'spec'], ['category', 'category'], ['counterpartSku', 'counterpart_sku'],
  ['note', 'note'], ['coopGroup', 'coop_group'], ['ramenPacks', 'ramen_packs'],
  ['backMargin', 'back_margin'],
];
const metaPayload = (p: Partial<Product>) => {
  const out: any = {};
  META_COLUMNS.forEach(([k, col]) => {
    if (p[k] !== undefined) out[col] = p[k] === '' ? null : p[k];
  });
  return out;
};

/** 새 컬럼(supplier_id, vat_type)은 마이그레이션이 적용된 경우에만 payload에 포함한다. */
const productPayload = (p: Partial<Product>, schema: SchemaSupport) => {
  const payload: any = {
    sku: p.sku,
    name: p.name,
    additional_name: p.additionalName,
    use_additional_name: p.useAdditionalName,
    supplier_name: p.supplierName,
    template_id: p.templateId,
    purchase_cost: p.purchaseCost || 0,
    sales_price: p.salesPrice || 0,
    shipping_cost: p.shippingCost || 0,
    other_cost: p.otherCost || 0,
    market_fee_rate: p.marketFeeRate || 0,
  };
  if (schema.suppliers) payload.supplier_id = p.supplierId || null;
  if (schema.productVat) payload.vat_type = p.vatType || 'taxable';
  if (schema.productBundle) payload.bundle_shipping = p.bundleShipping === true;
  if (schema.productGroups) payload.group_id = p.groupId || null;
  if (schema.productMeta) Object.assign(payload, metaPayload(p));
  return payload;
};

export const createProduct = async (product: Omit<Product, 'id' | 'user_id'>): Promise<Product> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const schema = await getSchemaSupport();
  const { data, error } = await supabase.from('products')
    .insert({ user_id: user.id, ...productPayload(product, schema) }).select().single();
  if (error) throw error;
  await logActivity(user.id, 'CREATE_PRODUCT', `제품 '${product.sku}' 등록`);
  return mapProductFromDB(data);
};
// Fix errors by correctly mapping bulk product properties from camelCase to snake_case for Supabase insert
export const createProductsBulk = async (products: Omit<Product, 'id' | 'user_id'>[]) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    const schema = await getSchemaSupport();
    const payload = products.map(p => ({ user_id: user.id, ...productPayload(p, schema) }));
    const { error } = await supabase.from('products').insert(payload);
    if (error) throw error;
    await logActivity(user.id, 'CREATE_PRODUCT_BULK', `${products.length}개의 제품 대량 등록`);
};
export const updateProduct = async (id: string, product: Partial<Product>): Promise<Product> => {
    const updates: any = {};
    if (product.sku !== undefined) updates.sku = product.sku;
    if (product.name !== undefined) updates.name = product.name;
    if (product.additionalName !== undefined) updates.additional_name = product.additionalName;
    if (product.useAdditionalName !== undefined) updates.use_additional_name = product.useAdditionalName;
    if (product.supplierName !== undefined) updates.supplier_name = product.supplierName;
    if (product.templateId !== undefined) updates.template_id = product.templateId;
    if (product.purchaseCost !== undefined) updates.purchase_cost = product.purchaseCost;
    if (product.salesPrice !== undefined) updates.sales_price = product.salesPrice;
    if (product.shippingCost !== undefined) updates.shipping_cost = product.shippingCost;
    if (product.otherCost !== undefined) updates.other_cost = product.otherCost;
    if (product.marketFeeRate !== undefined) updates.market_fee_rate = product.marketFeeRate;
    const schema = await getSchemaSupport();
    if (schema.suppliers && product.supplierId !== undefined) updates.supplier_id = product.supplierId || null;
    if (schema.productVat && product.vatType !== undefined) updates.vat_type = product.vatType;
    if (schema.productBundle && product.bundleShipping !== undefined) updates.bundle_shipping = product.bundleShipping;
    if (schema.productGroups && product.groupId !== undefined) updates.group_id = product.groupId || null;
    if (schema.productMeta) Object.assign(updates, metaPayload(product));
    const { data, error } = await supabase.from('products').update(updates).eq('id', id).select().single();
    if (error) throw error;
    return mapProductFromDB(data);
};
/** 견적서를 만든 제품에 오늘 시각을 남긴다 */
export const markProductsQuoted = async (ids: string[]): Promise<string> => {
    const quotedAt = new Date().toISOString();
    const { error } = await supabase.from('products').update({ quoted_at: quotedAt }).in('id', ids);
    if (error) throw error;
    return quotedAt;
};
/** 거래명세서 검수에서 고친 제품 구성만 저장한다 (빈 배열이면 지움) */
export const saveVendorParts = async (id: string, parts: { item: string; count: number }[]) => {
    const { error } = await supabase.from('products').update({ vendor_parts: parts.length ? parts : null }).eq('id', id);
    if (error) throw error;
};

/** 거래명세서 한 장을 서버 함수(Claude)로 읽는다. 엑셀은 text(CSV), 이미지·PDF 는 base64 data */
export const readStatement = async (body: { mediaType?: string; data?: string; text?: string; suppliers: Record<string, string[]> }) => {
    const { data, error } = await supabase.functions.invoke('read-statement', { body });
    if (error) {
        const detail = await (error as any).context?.json?.().catch(() => null);
        throw new Error(detail?.error || error.message);
    }
    return data;
};

/* ── 업체 거래명세서 보관함 (migration-vendor-statements.sql) ───────────── */
export interface VendorStatementRow {
    id: string; supplier: string; doc_date: string | null; project: string | null; round_label: string | null; round_how: string | null;
    total: number; shipping: number; file_name: string; file_path: string; parsed: any; created_at: string;
}
export const fetchVendorStatements = async (): Promise<VendorStatementRow[]> => {
    const { data, error } = await supabase.from('vendor_statements').select('*').order('doc_date', { ascending: false, nullsFirst: false });
    if (error) throw error;
    return (data || []).map((r: any) => ({ ...r, total: Number(r.total), shipping: Number(r.shipping) }));
};
/** 원본 파일을 저장소에 올리고 읽은 결과를 저장한다. 저장소 경로는 영문 (한글 파일명은 file_name 에) */
export const saveVendorStatement = async (file: File, row: Omit<VendorStatementRow, 'id' | 'file_path' | 'created_at' | 'file_name'>) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from('statements').upload(path, file, { contentType: file.type || undefined });
    if (up.error) throw up.error;
    const { data, error } = await supabase.from('vendor_statements')
        .insert({ user_id: user.id, ...row, file_name: file.name, file_path: path }).select().single();
    if (error) { await supabase.storage.from('statements').remove([path]); throw error; }
    return data as VendorStatementRow;
};
export const updateVendorStatement = async (id: string, patch: Partial<Pick<VendorStatementRow, 'supplier' | 'project' | 'round_label' | 'round_how'>>) => {
    const { error } = await supabase.from('vendor_statements').update(patch).eq('id', id);
    if (error) throw error;
};
export const deleteVendorStatement = async (row: Pick<VendorStatementRow, 'id' | 'file_path'>) => {
    const { error } = await supabase.from('vendor_statements').delete().eq('id', row.id);
    if (error) throw error;
    await supabase.storage.from('statements').remove([row.file_path]);
};
/** 원본 파일 열기용 임시 주소 (10분) */
export const vendorStatementUrl = async (path: string) => {
    const { data, error } = await supabase.storage.from('statements').createSignedUrl(path, 600);
    if (error) throw error;
    return data.signedUrl;
};

export const deleteProduct = async (id: string): Promise<void> => {
  if (supabase) await supabase.from('products').delete().eq('id', id);
};

/* ----------------------------- 공급처 이력 ----------------------------- */

const mapHistoryFromDB = (d: any): SupplierHistoryEntry => ({
  id: d.id, sku: d.sku, supplierName: d.supplier_name,
  supplierId: d.supplier_id || undefined,
  effectiveFrom: d.effective_from,
});

export const fetchSupplierHistory = async (): Promise<SupplierHistoryEntry[]> => {
  if (!supabase) return [];
  const { data, error } = await supabase.from('product_supplier_history')
    .select('*').order('sku').order('effective_from');
  if (error) throw error;
  return (data || []).map(mapHistoryFromDB);
};

export const saveSupplierHistory = async (h: SupplierHistoryEntry): Promise<SupplierHistoryEntry> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('인증이 만료되었습니다.');
  const { data, error } = await supabase.from('product_supplier_history').upsert({
    user_id: user.id, sku: h.sku, supplier_name: h.supplierName, supplier_id: h.supplierId || null,
    effective_from: h.effectiveFrom,
  }, { onConflict: 'user_id,sku,effective_from' }).select().single();
  if (error) throw error;
  return mapHistoryFromDB(data);
};

export const deleteSupplierHistory = async (id: string): Promise<void> => {
  const { error } = await supabase.from('product_supplier_history').delete().eq('id', id);
  if (error) throw error;
};

export interface SalesSaveResult {
    success: boolean;
    savedCount: number;
    skippedCount: number;
    skippedItems: any[];
    error?: 'LIMIT_REACHED' | string;
    countToDelete?: number;
    /** 주문번호가 겹쳐 한 줄로 합쳐진 행 수 */
    mergedCount?: number;
}

/**
 * sales_records 에는 (user_id, order_id, supplier_name, product_name) 유니크 인덱스가 있다.
 * 매핑한 주문번호 열이 행마다 고유하지 않으면 (한 주문번호로 여러 명에게 보내는 주문 등)
 * 배치 안에서 키가 겹쳐 insert 가 통째로 실패한다.
 *
 * sales_records 는 수취인을 저장하지 않고 정산 집계가 목적이므로,
 * 키가 겹치는 행은 버리지 않고 수량·금액을 합쳐 한 줄로 만든다.
 * 주문번호가 없는 행은 부분 인덱스 대상이 아니라 그대로 둔다.
 */
const mergeDuplicateRecords = (records: Omit<SalesRecord, 'id' | 'created_at'>[]) => {
    const merged: Omit<SalesRecord, 'id' | 'created_at'>[] = [];
    const byKey = new Map<string, Omit<SalesRecord, 'id' | 'created_at'>>();
    let mergedCount = 0;

    for (const r of records) {
        const orderId = String(r.order_id ?? '').trim();
        if (!orderId) { merged.push(r); continue; }
        const key = `${orderId}|${r.supplier_name}|${r.product_name}`;
        const hit = byKey.get(key);
        if (!hit) {
            const copy = { ...r };
            byKey.set(key, copy);
            merged.push(copy);
            continue;
        }
        hit.quantity += r.quantity;
        hit.total_sales_amount += r.total_sales_amount;
        hit.total_purchase_amount += r.total_purchase_amount;
        hit.total_supply_amount = (hit.total_supply_amount ?? 0) + (r.total_supply_amount ?? 0);
        hit.total_vat_amount = (hit.total_vat_amount ?? 0) + (r.total_vat_amount ?? 0);
        hit.total_shipping_cost += r.total_shipping_cost;
        hit.total_market_fee += r.total_market_fee;
        hit.net_profit = hit.net_profit === null || r.net_profit === null ? null : hit.net_profit + r.net_profit;
        if (hit.sales_vat !== undefined) hit.sales_vat += r.sales_vat ?? 0;
        if (hit.total_other_cost !== undefined) hit.total_other_cost += r.total_other_cost ?? 0;
        mergedCount++;
    }
    return { merged, mergedCount };
};

export const deleteOldestSalesRecords = async (count: number) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    const { data, error } = await supabase.from('sales_records').select('id').eq('user_id', user.id).order('created_at', { ascending: true }).limit(count);
    if (error) throw error;
    if (!data || data.length === 0) return;
    const idsToDelete = data.map(d => d.id);
    const { error: delError } = await supabase.from('sales_records').delete().in('id', idsToDelete);
    if (delError) throw delError;
    await logActivity(user.id, 'ROTATE_SALES', `저장 공간 확보를 위해 오래된 데이터 ${idsToDelete.length}건 자동 삭제`);
};

const SALES_ROUND_COLUMNS = ['project', 'round_name', 'round_seq', 'sales_vat', 'unit_shipping', 'total_other_cost',
  'settle_supplier', 'price_source', 'needs_check', 'source'];

export const saveSalesRecords = async (input: Omit<SalesRecord, 'id' | 'created_at'>[]): Promise<SalesSaveResult> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');

    // 배치 안의 키 충돌부터 없앤다. 안 하면 유니크 인덱스에 걸려 전부 실패한다.
    const { merged: records, mergedCount } = mergeDuplicateRecords(input);

    const inputOrderIds = Array.from(new Set(records.map(r => r.order_id).filter(Boolean) as string[]));
    let newRecords = records;
    const skipped: any[] = [];

    if (inputOrderIds.length > 0) {
        // 기존에 등록된 주문들 중 주문번호가 겹치는 것을 미리 가져옴.
        // 한 번에 조회하면 URL 이 너무 길어지고, 응답도 최대 1000행에서 잘려
        // 뒤쪽 중복을 놓친 채 insert 하다 유니크 인덱스에 걸린다. 나눠서 끝까지 가져온다.
        const existingKeys = new Set<string>();
        const CHUNK = 200, PAGE = 1000;
        for (let i = 0; i < inputOrderIds.length; i += CHUNK) {
            const ids = inputOrderIds.slice(i, i + CHUNK);
            for (let from = 0; ; from += PAGE) {
                const { data, error: fetchError } = await supabase.from('sales_records')
                    .select('order_id, supplier_name, product_name')
                    .in('order_id', ids).eq('user_id', user.id)
                    .order('id').range(from, from + PAGE - 1);
                if (fetchError) throw fetchError;
                (data || []).forEach((e: any) => existingKeys.add(`${e.order_id}|${e.supplier_name}|${e.product_name}`));
                if (!data || data.length < PAGE) break;
            }
        }

        if (existingKeys.size > 0) {
            newRecords = [];
            for (const rec of records) {
                // 중복 체크: 주문번호 + 발주처 + 제품명 세 가지가 모두 같으면 중복으로 간주
                if (existingKeys.has(`${rec.order_id}|${rec.supplier_name}|${rec.product_name}`)) skipped.push(rec);
                else newRecords.push(rec);
            }
        }
    }

    // 한도는 이미 저장된 중복을 뺀, 실제로 새로 들어갈 건수로 따진다.
    const profile = await getUserProfile(user.id);
    const tierLimit = profile?.tier?.max_crm_count ?? DEFAULT_TIERS[profile?.tier_id || 'free'].max_crm_count ?? 20;
    const effectiveLimit = tierLimit > 100000 ? 999999 : tierLimit;

    const { count: currentCount, error: countError } = await supabase.from('sales_records').select('*', { count: 'exact', head: true }).eq('user_id', user.id);
    if (countError) throw countError;

    const projectedCount = (currentCount || 0) + newRecords.length;

    if (projectedCount > effectiveLimit) {
        return { success: false, savedCount: 0, skippedCount: 0, skippedItems: [], error: 'LIMIT_REACHED', countToDelete: projectedCount - effectiveLimit };
    }

    if (newRecords.length > 0) {
        // 마이그레이션 전이라면 부가세/발주처 컬럼을 제거하고 저장한다.
        const schema = await getSchemaSupport();
        const rows = newRecords.map(r => {
            const row: any = { ...r };
            if (!schema.salesVat) { delete row.total_supply_amount; delete row.total_vat_amount; }
            if (!schema.suppliers) delete row.supplier_id;
            if (!schema.salesRound) SALES_ROUND_COLUMNS.forEach(c => delete row[c]);
            return row;
        });
        const { error } = await supabase.from('sales_records').insert(rows);
        if (error) throw error;
        await logActivity(user.id, 'SAVE_SALES', `${newRecords.length}건의 매출 기록 저장 (중복 ${skipped.length}건 제외)`);
    }

    return { success: true, savedCount: newRecords.length, skippedCount: skipped.length, skippedItems: skipped, mergedCount };
};

export const fetchSalesRecords = async (startDate: string, endDate: string): Promise<SalesRecord[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];
    const { data, error } = await supabase.from('sales_records').select('*').eq('user_id', user.id).gte('order_date', startDate).lte('order_date', endDate).order('order_date', { ascending: false });
    if (error) throw error;
    return data || [];
};

/** 회차가 있는 정산 기록 전부 (누적 화면·축협 보고서). 응답이 1000행에서 잘리므로 나눠 받는다. */
export const fetchRoundSalesRecords = async (): Promise<SalesRecord[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];
    const out: SalesRecord[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('sales_records').select('*').eq('user_id', user.id)
            .not('round_name', 'is', null).order('order_date').order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < PAGE) break;
    }
    return out;
};

/* ── 회차 데일리 기록 (migration-round-daily.sql) ───────────── */
/** 키토 DB 의 지금 판매량을 오늘 기록으로 저장한다 */
export const syncRounds = async () => {
    const { error } = await supabase.functions.invoke('sync-rounds');
    if (error) {
        const detail = await (error as any).context?.json?.().catch(() => null);
        throw new Error(detail?.error || error.message);
    }
};
export const fetchRoundDailyTotals = async (): Promise<RoundDailyTotal[]> => {
    // shortcut: 한 번에 1000일치까지. 그보다 쌓이면 나눠 읽는다
    const { data, error } = await supabase.from('round_daily_total').select('*').order('snap_date', { ascending: false }).order('round_no', { ascending: false }).limit(1000);
    if (error) throw error;
    return data || [];
};
export const fetchRoundDaily = async (roundNo: number, date: string): Promise<RoundDailyRow[]> => {
    const { data, error } = await supabase.from('round_daily').select('*').eq('round_no', roundNo).eq('snap_date', date).order('sku');
    if (error) throw error;
    return data || [];
};

/** 한 회차의 모든 날짜 기록 (하루 판매량 계산용) */
export const fetchRoundDailyAll = async (roundNo: number): Promise<(RoundDailyRow & { snap_date: string })[]> => {
    const out: (RoundDailyRow & { snap_date: string })[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('round_daily').select('*').eq('round_no', roundNo).order('snap_date').order('sku').range(from, from + PAGE - 1);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < PAGE) break;
    }
    return out;
};

/** 홈택스 일괄발급용 사업자 정보 (SUPPLIER = 미성상회, KITO·DAON = 공급받는자). migration-hometax-parties.sql */
export const fetchHometaxParties = async (): Promise<Record<string, Party>> => {
    const { data, error } = await supabase.from('hometax_parties').select('*');
    if (error) throw error;
    const out: Record<string, Party> = {};
    (data || []).forEach((r: any) => {
        out[r.role] = { bizNo: r.biz_no, subNo: r.sub_no ?? '', name: r.name, ceo: r.ceo, address: r.address ?? '',
            bizType: r.biz_type ?? '', bizItem: r.biz_item ?? '', email1: r.email1 ?? '', email2: r.email2 ?? '' };
    });
    return out;
};

export const deleteSalesRecords = async (ids: string[]) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    // id 는 URL 에 실린다: 수백 건을 한 번에 보내면 주소가 너무 길어져 실패하므로 나눠 지운다
    for (let i = 0; i < ids.length; i += 200) {
        const { error } = await supabase.from('sales_records').delete().in('id', ids.slice(i, i + 200)).eq('user_id', user.id);
        if (error) throw error;
    }
    await logActivity(user.id, 'DELETE_SALES', `${ids.length}건의 매출 기록 삭제`);
};

// --- Analytics Service (New) ---

export const trackEvent = async (eventType: AnalyticsEvent['event_type'], metadata: any = {}) => {
    if (!supabase) return;
    try {
        const { data: { user } } = await supabase.auth.getUser();
        await supabase.from('analytics_events').insert({
            event_type: eventType,
            user_id: user?.id || null, // 비회원도 가능
            metadata: metadata
        });
    } catch (e) {
        // Analytics should not block main flow
        console.warn("Tracking failed:", e);
    }
};

export const fetchAnalyticsStats = async (startDate: string, endDate: string) => {
    if (!supabase) return [];
    // 날짜 범위 필터링을 위해 시간까지 포함 (00:00:00 ~ 23:59:59)
    const start = `${startDate}T00:00:00`;
    const end = `${endDate}T23:59:59`;
    
    try {
        const { data, error } = await supabase
            .from('analytics_events')
            .select('*')
            .gte('created_at', start)
            .lte('created_at', end);
            
        if (error) throw error;
        return data as AnalyticsEvent[];
    } catch (e) {
        console.error("Analytics fetch error:", e);
        return [];
    }
};

// --- Storage Service (New for Direct Image Upload) ---

/**
 * 이미지를 Supabase Storage에 업로드하고 공용 URL을 반환합니다.
 */
export const uploadContentImage = async (file: File): Promise<string> => {
    if (!supabase) throw new Error("Supabase is not configured.");
    
    // 파일명 중복 방지를 위해 타임스탬프와 랜덤값 추가
    const fileExt = file.name.split('.').pop();
    const fileName = `${Math.random().toString(36).substring(2)}-${Date.now()}.${fileExt}`;
    const filePath = `uploads/${fileName}`;

    const { data, error } = await supabase.storage
        .from('content-images')
        .upload(filePath, file);

    if (error) throw error;

    const { data: { publicUrl } } = supabase.storage
        .from('content-images')
        .getPublicUrl(filePath);

    return publicUrl;
};

// --- Blog Service ---

export const fetchBlogPosts = async (includeUnpublished = false): Promise<BlogPost[]> => {
    if (!supabase) return [];
    let query = supabase.from('blog_posts').select('*').order('created_at', { ascending: false });
    if (!includeUnpublished) {
        query = query.eq('is_published', true);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
};

export const fetchBlogPostBySlug = async (slug: string): Promise<BlogPost | null> => {
    if (!supabase) return null;
    const { data, error } = await supabase.from('blog_posts').select('*').eq('slug', slug).single();
    if (error) return null;
    return data;
};

export const createBlogPost = async (post: Omit<BlogPost, 'id' | 'created_at' | 'updated_at' | 'view_count'>) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('blog_posts').insert({
        ...post,
        author_id: user?.id
    });
    if (error) throw error;
};

export const updateBlogPost = async (id: string, updates: Partial<BlogPost>) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { error } = await supabase.from('blog_posts').update({
        ...updates,
        updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) throw error;
};

export const deleteBlogPost = async (id: string) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { error } = await supabase.from('blog_posts').delete().eq('id', id);
    if (error) throw error;
};

// --- User Guide Service ---

export const fetchUserGuides = async (includeUnpublished = false): Promise<UserGuide[]> => {
    if (!supabase) return [];
    let query = supabase.from('user_guides').select('*').order('sort_order', { ascending: true });
    if (!includeUnpublished) {
        query = query.eq('is_published', true);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
};

export const fetchUserGuideBySlug = async (slug: string): Promise<UserGuide | null> => {
    if (!supabase) return null;
    const { data, error } = await supabase.from('user_guides').select('*').eq('slug', slug).single();
    if (error) return null;
    return data;
};

export const createUserGuide = async (guide: Omit<UserGuide, 'id' | 'created_at' | 'updated_at' | 'view_count'>) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('user_guides').insert({
        ...guide,
        author_id: user?.id
    });
    if (error) throw error;
};

export const updateUserGuide = async (id: string, updates: Partial<UserGuide>) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { error } = await supabase.from('user_guides').update({
        ...updates,
        updated_at: new Date().toISOString()
    }).eq('id', id);
    if (error) throw error;
};

export const deleteUserGuide = async (id: string) => {
    if (!supabase) throw new Error("Supabase not connected");
    const { error } = await supabase.from('user_guides').delete().eq('id', id);
    if (error) throw error;
};

/* ── 백마진 (migration-back-margin.sql): 회차·제품마다 돌려준 갯수 ───────────── */
export interface BackMarginRow { id?: string; project: string; round_label: string; sku: string; qty: number; unit_amount: number }
export const fetchBackMargins = async (): Promise<BackMarginRow[]> => {
    const { data, error } = await supabase.from('back_margins').select('*');
    if (error) throw error;
    return (data || []).map((r: any) => ({ ...r, qty: Number(r.qty), unit_amount: Number(r.unit_amount) }));
};
/** 갯수가 0 이면 지운다 */
export const saveBackMargin = async (row: BackMarginRow) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    const key = { user_id: user.id, project: row.project, round_label: row.round_label, sku: row.sku };
    const { error } = row.qty > 0
        ? await supabase.from('back_margins').upsert({ ...key, qty: row.qty, unit_amount: row.unit_amount }, { onConflict: 'user_id,project,round_label,sku' })
        : await supabase.from('back_margins').delete().match(key);
    if (error) throw error;
};

/* ── 보낸 택배 (migration-shipments.sql) ───────────── */
export interface ShipmentRow { order_key: string; courier: string; tracking_no: string; receiver: string; address: string; product: string; qty: number | null }
/** 같은 주문 KEY 는 새 송장으로 덮어쓴다 (한 번에 같은 KEY 가 두 번 오면 DB 가 거절하므로 뒤의 것만 남긴다) */
export const saveShipments = async (all: ShipmentRow[]) => {
    const rows = [...new Map(all.map(r => [r.order_key, r])).values()];
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase.from('shipments')
            .upsert(rows.slice(i, i + 500).map(r => ({ ...r, user_id: user.id })), { onConflict: 'user_id,order_key' });
        if (error) throw error;
    }
};
/** 발주서를 만들 때 주문을 먼저 등록한다 (송장번호 ''). 이미 있는 주문은 건드리지 않아 저장된 송장번호가 지워지지 않는다 */
export const registerShipments = async (rows: ShipmentRow[]) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase.from('shipments')
            .upsert(rows.slice(i, i + 500).map(r => ({ ...r, user_id: user.id })), { onConflict: 'user_id,order_key', ignoreDuplicates: true });
        if (error) throw error;
    }
};
/** 주문 KEY → 박스 묶음 (박스 수 세기용). 합포장은 같은 묶음, 직접배송은 받는 사람마다 한 묶음 */
export const fetchTrackingByKey = async (): Promise<Map<string, string>> => {
    const rows: any[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('shipments').select('order_key,courier,tracking_no,receiver,address').order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data || []).filter((r: any) => r.tracking_no));
        if (!data || data.length < PAGE) break;
    }
    return new Map([...parcelGroups(rows)].map(([k, g]) => [k, g.id]));
};
export interface ParcelEvent { time: string; location: string; status: string; description: string }
export interface ShipmentFull extends ShipmentRow { id: string; status: string | null; status_detail: ParcelEvent[] | null; checked_at: string | null; created_at: string }
export const fetchShipments = async (): Promise<ShipmentFull[]> => {
    const out: ShipmentFull[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('shipments').select('*').order('created_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < PAGE) break;
    }
    return out;
};
/** 서버 함수로 배송 상태 조회 (한 번에 20건까지) */
export const trackParcels = async (items: { carrier: string; tracking: string }[]): Promise<{ tracking: string; status: string; events: ParcelEvent[]; error?: string }[]> => {
    const { data, error } = await supabase.functions.invoke('track-parcel', { body: { items } });
    if (error) {
        const detail = await (error as any).context?.json?.().catch(() => null);
        throw new Error(detail?.error || error.message);
    }
    return data.results;
};
/** 같은 송장번호(합포장) 주문 모두에 상태를 적는다 */
export const saveParcelStatus = async (tracking: string, status: string, events: ParcelEvent[]) => {
    const { error } = await supabase.from('shipments').update({ status, status_detail: events, checked_at: new Date().toISOString() }).eq('tracking_no', tracking);
    if (error) throw error;
};

/** 송장·택배사를 고친다. 합포장으로 묶인 주문 KEY 전체를 함께 바꾸고, 예전 조회 결과는 지운다 */
export const updateShipmentTracking = async (orderKeys: string[], courier: string, tracking: string) => {
    for (let i = 0; i < orderKeys.length; i += 200) {
        const { error } = await supabase.from('shipments')
            .update({ courier, tracking_no: tracking, status: null, status_detail: null, checked_at: null })
            .in('order_key', orderKeys.slice(i, i + 200));
        if (error) throw error;
    }
};
/** 송장이 바뀐 주문의 예전 조회 결과를 지운다 */
export const clearParcelStatus = async (orderKeys: string[]) => {
    for (let i = 0; i < orderKeys.length; i += 200) {
        const { error } = await supabase.from('shipments').update({ status: null, status_detail: null, checked_at: null }).in('order_key', orderKeys.slice(i, i + 200));
        if (error) throw error;
    }
};
/** 주문 KEY → 프로젝트·회차 (판매 기록에서) */
export const fetchOrderRounds = async (): Promise<Map<string, { project: string; round: string }>> => {
    const out = new Map<string, { project: string; round: string }>();
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from('sales_records').select('order_id,project,round_name,round_seq')
            .not('order_id', 'is', null).order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        (data || []).forEach((r: any) => out.set(r.order_id, { project: r.project || '', round: [r.round_name, r.round_seq].filter(Boolean).join(' ') }));
        if (!data || data.length < PAGE) break;
    }
    return out;
};

/** 키토·다온 원본 주문서 (송장 채워 다시 내려받기용) */
export interface OrderFileRow { id: string; file_name: string; file_path: string; key_header: string; order_keys: string[]; created_at: string }
export const fetchOrderFiles = async (): Promise<OrderFileRow[]> => {
    const { data, error } = await supabase.from('order_files').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
};
/** 원본을 저장소에 올린다. 주문이 모두 이미 보관된 파일이면 보관하지 않는다. 예전 원본은 지우지 않는다 */
export const saveOrderFile = async (file: Blob, fileName: string, keyHeader: string, keys: string[]): Promise<'known' | 'stored'> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('인증이 만료되었습니다.');
    const keySet = new Set(keys);
    if (isKnownFile([...keySet], await fetchOrderFiles())) return 'known';
    const ext = (fileName.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    // shortcut: 거래명세서용 'statements' 버킷(관리자 전용)을 같이 쓴다. 용량이 커지면 버킷을 나눈다
    const path = `${user.id}/orders/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from('statements').upload(path, file);
    if (up.error) throw up.error;
    const { error } = await supabase.from('order_files').insert({ user_id: user.id, file_name: fileName, file_path: path, key_header: keyHeader, order_keys: [...keySet] });
    if (error) { await supabase.storage.from('statements').remove([path]); throw error; }
    return 'stored';
};
export const downloadOrderFile = async (path: string) => {
    const { data, error } = await supabase.storage.from('statements').download(path);
    if (error) throw error;
    return data.arrayBuffer();
};
