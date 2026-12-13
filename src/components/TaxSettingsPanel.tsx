import { useEffect, useMemo, useState } from 'react';
import { Check, LoaderCircle, RefreshCw } from 'lucide-react';
import { supabase } from '../auth/supabase';
import type { StaffRole } from '../domain/types';

interface TaxSettingsPanelProps {
  organizationId: string;
  role: StaffRole;
}

interface TaxCategory {
  id: string;
  name: string;
  tax_bps: number | null;
}

interface TaxProduct {
  id: string;
  name: string;
  sku: string;
  category_id: string | null;
  tax_bps: number;
  tax_bps_override: number | null;
  category_rate: { tax_bps: number | null; deleted_at: string | null } | null;
}

const PAGE_SIZE = 30;

function formatRate(bps: number | null): string {
  if (bps === null) return '';
  return (bps / 100).toFixed(2).replace(/\.0+$|(?<=\.[0-9])0$/, '');
}

function parseRate(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Saisissez un taux entre 0 et 100 %, avec deux décimales maximum.');
  }
  const percent = Number(normalized);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error('Le taux doit être compris entre 0 et 100 %.');
  }
  return Math.round(percent * 100);
}

export function TaxSettingsPanel({ organizationId, role }: TaxSettingsPanelProps) {
  const canManage = role === 'owner' || role === 'admin';
  const [globalRate, setGlobalRate] = useState('19');
  const [categories, setCategories] = useState<TaxCategory[]>([]);
  const [products, setProducts] = useState<TaxProduct[]>([]);
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({});
  const [productDrafts, setProductDrafts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [productOffset, setProductOffset] = useState(0);
  const [productCount, setProductCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      supabase.from('organizations').select('default_tax_bps').eq('id', organizationId).single(),
      supabase.from('categories').select('id, name, tax_bps')
        .eq('organization_id', organizationId).is('deleted_at', null).order('name').range(0, 499),
      supabase.from('products').select('id, name, sku, category_id, tax_bps, tax_bps_override, category_rate:categories!products_category_fk(tax_bps,deleted_at)', { count: 'exact' })
        .eq('organization_id', organizationId).is('deleted_at', null).order('name')
        .range(productOffset, productOffset + PAGE_SIZE - 1),
    ]).then(([organizationResult, categoriesResult, productsResult]) => {
      if (!active) return;
      const failure = organizationResult.error || categoriesResult.error || productsResult.error;
      if (failure) {
        setError(failure.message);
        setLoading(false);
        return;
      }
      setGlobalRate(formatRate(organizationResult.data.default_tax_bps));
      const nextCategories = categoriesResult.data || [];
      setCategories(nextCategories);
      setCategoryDrafts(Object.fromEntries(nextCategories.map((category) => [category.id, formatRate(category.tax_bps)])));
      const nextProducts = productsResult.data || [];
      setProducts(nextProducts);
      setProductCount(productsResult.count || 0);
      setProductDrafts(Object.fromEntries(nextProducts.map((product) => [
        product.id,
        formatRate(product.tax_bps_override),
      ])));
      setLoading(false);
    }, (cause: unknown) => {
      if (!active) return;
      setError(cause instanceof Error ? cause.message : 'Chargement de la TVA impossible.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [organizationId, productOffset, refreshKey]);

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return products;
    return products.filter((product) =>
      product.name.toLocaleLowerCase().includes(term) ||
      product.sku.toLocaleLowerCase().includes(term),
    );
  }, [products, search]);

  async function save(scope: 'global' | 'category' | 'product', targetId: string | null, value: string) {
    if (!canManage) return;
    const key = scope === 'global' ? 'global' : `${scope}:${targetId}`;
    setSavingKey(key);
    setFeedback('');
    setError('');
    try {
      const taxBps = parseRate(value);
      const { error: saveError } = await supabase.rpc('pos_set_tax_configuration', {
        p_request: {
          organization_id: organizationId,
          scope,
          ...(targetId ? { target_id: targetId } : {}),
          tax_bps: taxBps,
        },
      });
      if (saveError) throw new Error(saveError.message);
      setFeedback('Configuration TVA enregistrée et auditée.');
      setRefreshKey((current) => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement TVA impossible.');
    } finally {
      setSavingKey(null);
    }
  }

  if (!canManage) {
    return <section className="rounded-2xl border p-5">
      <h2 className="text-lg font-semibold">Configuration TVA</h2>
      <p className="mt-2 text-sm text-red-700">Seuls le propriétaire et l’administrateur de l’organisation peuvent modifier les taux.</p>
    </section>;
  }

  return (
    <section className="space-y-5">
      <header>
        <h2 className="text-xl font-semibold">Configuration de la TVA</h2>
        <p className="mt-1 text-sm text-[#5F6C64] dark:text-[#B6C1B9]">
          Héritage : article → catégorie → organisation. Un taux de 0 % représente une exonération ; un champ vide hérite du niveau supérieur.
        </p>
      </header>

      {error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">{feedback}</p> : null}

      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Taux global de l’organisation</h3>
            <p className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Valeur appliquée lorsqu’aucun taux article ou catégorie n’est défini.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <label className="sr-only" htmlFor="pos-global-tax">Taux global en pourcentage</label>
            <div className="flex items-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3 min-h-[40px]">
              <input id="pos-global-tax" type="number" min="0" max="100" step="0.01" value={globalRate}
                onChange={(event) => setGlobalRate(event.target.value)} className="w-20 sm:w-24 bg-transparent py-2 text-right font-mono-tabular outline-none" />
              <span className="ml-2 text-sm">%</span>
            </div>
            <button type="button" disabled={savingKey === 'global' || loading}
              onClick={() => void save('global', null, globalRate)}
              className="min-h-[40px] rounded-lg bg-[#2F684E] px-4 py-2 text-sm font-medium text-white disabled:opacity-50 whitespace-nowrap">
              {savingKey === 'global' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : 'Enregistrer'}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Taux par catégorie</h3>
            <p className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Vide = héritage du taux global.</p>
          </div>
          <span className="text-xs text-[#5F6C64]">{categories.length} chargée(s)</span>
        </div>
        {loading ? <p className="mt-4 text-sm">Chargement…</p> : (
          <div className="mt-3 divide-y divide-[#E8E3D8] dark:divide-[#2C3731]">
            {categories.map((category) => (
              <div key={category.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{category.name}</div>
                  <div className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
                    {category.tax_bps === null ? `Hérite du global (${globalRate} %)` : `Taux catégorie : ${formatRate(category.tax_bps)} %`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`category-tax-${category.id}`}>Taux TVA {category.name}</label>
                  <input id={`category-tax-${category.id}`} type="number" min="0" max="100" step="0.01"
                    value={categoryDrafts[category.id] ?? ''} placeholder="Global"
                    onChange={(event) => setCategoryDrafts((current) => ({ ...current, [category.id]: event.target.value }))}
                    className="w-24 rounded-lg border bg-transparent px-2 py-2 text-right text-sm font-mono-tabular" />
                  <span className="text-sm">%</span>
                  <button type="button" aria-label={`Enregistrer TVA ${category.name}`}
                    disabled={savingKey === `category:${category.id}`}
                    onClick={() => void save('category', category.id, categoryDrafts[category.id] ?? '')}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] p-2 disabled:opacity-50 hover:border-[#2F684E]">
                    {savingKey === `category:${category.id}` ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            ))}
            {!categories.length ? <p className="py-4 text-sm text-[#5F6C64]">Aucune catégorie active.</p> : null}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Taux par article</h3>
            <p className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">Vide = héritage de la catégorie, puis du taux global.</p>
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Rechercher dans cette page…" aria-label="Rechercher un article dans la page"
            className="w-full sm:w-64 min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-3 py-2 text-sm" />
        </div>
        {loading ? <p className="mt-4 text-sm">Chargement…</p> : (
          <>
            <div className="mt-3 divide-y divide-[#E8E3D8] dark:divide-[#2C3731]">
              {filteredProducts.map((product) => {
                const source = product.tax_bps_override !== null
                  ? 'Article'
                  : product.category_rate?.deleted_at === null && product.category_rate.tax_bps !== null
                    ? 'Catégorie'
                    : 'Global';
                return (
                  <div key={product.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{product.name}</div>
                      <div className="text-xs text-[#5F6C64] dark:text-[#B6C1B9]">
                        {product.sku} · Effectif : {formatRate(product.tax_bps)} % · Source : {source}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <label className="sr-only" htmlFor={`product-tax-${product.id}`}>Taux TVA {product.name}</label>
                      <input id={`product-tax-${product.id}`} type="number" min="0" max="100" step="0.01"
                        value={productDrafts[product.id] ?? ''} placeholder="Hériter"
                        onChange={(event) => setProductDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                        className="w-24 min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-transparent px-2 py-2 text-right text-sm font-mono-tabular" />
                      <span className="text-sm">%</span>
                      <button type="button" aria-label={`Enregistrer TVA ${product.name}`}
                        disabled={savingKey === `product:${product.id}`}
                        onClick={() => void save('product', product.id, productDrafts[product.id] ?? '')}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] p-2 disabled:opacity-50 hover:border-[#2F684E]">
                        {savingKey === `product:${product.id}` ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                );
              })}
              {!filteredProducts.length ? <p className="py-4 text-sm text-[#5F6C64]">Aucun article dans cette page.</p> : null}
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-xs text-[#5F6C64] font-mono-tabular">
                {productCount ? `${productOffset + 1}–${Math.min(productOffset + PAGE_SIZE, productCount)} sur ${productCount}` : 'Aucun article'}
              </span>
              <div className="flex gap-2">
                <button type="button" disabled={productOffset === 0 || loading}
                  onClick={() => setProductOffset((offset) => Math.max(0, offset - PAGE_SIZE))}
                  className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs disabled:opacity-40">Précédent</button>
                <button type="button" disabled={productOffset + PAGE_SIZE >= productCount || loading}
                  onClick={() => setProductOffset((offset) => offset + PAGE_SIZE)}
                  className="min-h-[40px] rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 text-xs disabled:opacity-40">Suivant</button>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="flex justify-end">
        <button type="button" onClick={() => setRefreshKey((current) => current + 1)}
          disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] px-3.5 py-2 min-h-[40px] text-xs disabled:opacity-50">
          <RefreshCw className="h-3.5 w-3.5" /> Actualiser
        </button>
      </div>
    </section>
  );
}
