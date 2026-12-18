import { useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, Search, ShoppingBag, Trash2, Truck, X } from 'lucide-react';
import { calculateDeliveryFee, formatMoneyDzd, isFounderBrandedShopName, resolveAssetUrl } from '../domain/rules';
import {
  MAX_CART_QUANTITY,
  computeStorefrontCartPricing,
  formatTaxRatePercent,
  parseBulkQuantityInput,
} from '../domain/cart';
import { computeStorefrontProductStats } from '../domain/reports';
import { DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import type { Translations } from '../domain/i18n';
import type { CustomerProfile, DeliveryZone, Product, Sale, ShopBrandConfig, StockMovement, Store, WebOrder } from '../domain/types';
import { ProductVisual } from './ProductVisual';
import { BrandLogo } from './BrandLogo';

interface CartItem {
  product: Product;
  quantity: number;
}

interface StorefrontViewProps {
  t: Translations;
  products: Product[];
  stockMovements: StockMovement[];
  sales?: Sale[];
  orders?: WebOrder[];
  activeStore: Store;
  zones: DeliveryZone[];
  customer: CustomerProfile;
  cart: CartItem[];
  isCartOpen: boolean;
  onSetCartOpen: (open: boolean) => void;
  onAddToCart: (product: Product, qty?: number) => void;
  onUpdateCartQty: (productId: string, qty: number) => void;
  onClearCart: () => void;
  onPlaceOrder: (payload: {
    customerName: string;
    customerPhone: string;
    wilaya: string;
    commune: string;
    addressLine: string;
    landmark?: string;
    fulfillmentMode: 'home_delivery';
    requiresInvoice?: boolean;
    idempotencyKey: string;
    trackingToken: string;
  }) => Promise<WebOrder>;
  onOpenTracking: (token: string) => void;
  shopConfig?: ShopBrandConfig;
}

export function StorefrontView({
  t,
  products,
  stockMovements,
  sales = [],
  orders = [],
  activeStore,
  zones,
  customer,
  cart,
  isCartOpen,
  onSetCartOpen,
  onAddToCart,
  onUpdateCartQty,
  onClearCart,
  onPlaceOrder,
  onOpenTracking,
  shopConfig,
}: StorefrontViewProps) {
  const brand = shopConfig ?? DEFAULT_SHOP_CONFIG;
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Tous');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>('all');
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);

  // Checkout state
  const [customerName, setCustomerName] = useState(customer.displayName);
  const [customerPhone, setCustomerPhone] = useState(customer.phone);
  const [fulfillmentMode, setFulfillmentMode] = useState<'home_delivery'>('home_delivery');
  const [wilaya, setWilaya] = useState(activeStore.wilaya);
  const [commune, setCommune] = useState(activeStore.commune);
  const [addressLine, setAddressLine] = useState('');
  const [landmark, setLandmark] = useState('');
  const [requiresInvoice, setRequiresInvoice] = useState(false);
  const [cardAddQtyDrafts, setCardAddQtyDrafts] = useState<Record<string, string>>({});
  const [detailQtyDraft, setDetailQtyDraft] = useState('1');
  const [cartQtyDrafts, setCartQtyDrafts] = useState<Record<string, string>>({});
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<WebOrder | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const checkoutAttemptRef = useRef<{ idempotencyKey: string; trackingToken: string } | null>(null);

  const categories = useMemo(() => {
    const cats = Array.from(new Set(products.filter((p) => p.isPublic).map((p) => p.category)));
    return ['Tous', ...cats];
  }, [products]);

  const productStats = useMemo(
    () => computeStorefrontProductStats(products, stockMovements, activeStore.warehouseId, sales, orders),
    [products, stockMovements, activeStore.warehouseId, sales, orders],
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isPublic) return false;
      if (selectedCategory !== 'Tous' && p.category !== selectedCategory) return false;
      const stock = productStats[p.id]?.availableStock ?? 0;
      const unavailable = stock <= 0;
      if (availabilityFilter === 'available' && unavailable) return false;
      if (availabilityFilter === 'unavailable' && !unavailable) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.barcode.includes(q)
      );
    });
  }, [products, search, selectedCategory, availabilityFilter, productStats]);

  const subtotalMinor = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.unitPriceMinor * item.quantity, 0),
    [cart],
  );

  const deliveryPreview = useMemo(() => {
    if (cart.length === 0) return { feeMinor: 0, error: null as string | null, delay: '' };
    try {
      const { feeMinor, zone } = calculateDeliveryFee(
        zones,
        activeStore.id,
        wilaya,
        subtotalMinor,
        fulfillmentMode,
        commune,
      );
      return {
        feeMinor,
        error: null,
        delay: zone?.estimatedDelayLabel || 'Retrait comptoir sous 2 h',
      };
    } catch (err) {
      return {
        feeMinor: 0,
        error: err instanceof Error ? err.message : 'Zone non disponible',
        delay: '',
      };
    }
  }, [cart.length, zones, activeStore.id, wilaya, commune, subtotalMinor, fulfillmentMode]);

  const pricing = useMemo(
    () =>
      computeStorefrontCartPricing({
        items: cart.map((item) => ({
          productId: item.product.id,
          unitPriceMinor: item.product.unitPriceMinor,
          quantity: item.quantity,
          taxBps: item.product.taxBps,
        })),
        shippingMinor: deliveryPreview.feeMinor,
        requiresInvoice,
      }),
    [cart, deliveryPreview.feeMinor, requiresInvoice],
  );
  const totalMinor = pricing.totalMinor;

  const availableWilayas = useMemo(() => {
    return [...new Set(zones.filter((z) => z.storeId === activeStore.id && z.isActive).map((z) => z.wilaya))];
  }, [zones, activeStore.id]);

  function handleCartQtyInputChange(productId: string, rawValue: string) {
    setCartQtyDrafts((prev) => ({ ...prev, [productId]: rawValue }));
    const parsed = parseBulkQuantityInput(rawValue);
    if (parsed !== null) {
      onUpdateCartQty(productId, parsed);
    }
  }

  function commitCartQtyInput(productId: string) {
    const rawValue = cartQtyDrafts[productId];
    if (rawValue === undefined) return;
    const trimmed = rawValue.trim();
    if (trimmed === '0') {
      onUpdateCartQty(productId, 0);
    } else {
      const parsed = parseBulkQuantityInput(trimmed);
      if (parsed !== null) {
        onUpdateCartQty(productId, parsed);
      }
    }
    setCartQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  }

  async function handleConfirmOrder(e: React.FormEvent) {
    e.preventDefault();
    if (checkoutBusy || cart.length === 0) return;
    setCheckoutError(null);
    setCheckoutBusy(true);
    try {
      if (!checkoutAttemptRef.current) {
        const bytes = new Uint8Array(32);
        crypto.getRandomValues(bytes);
        checkoutAttemptRef.current = {
          idempotencyKey: crypto.randomUUID(),
          trackingToken: `trk_${Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')}`,
        };
      }
      const created = await onPlaceOrder({
        customerName,
        customerPhone,
        wilaya,
        commune,
        addressLine,
        landmark,
        fulfillmentMode,
        requiresInvoice,
        ...checkoutAttemptRef.current,
      });
      setConfirmedOrder(created);
      checkoutAttemptRef.current = null;
      setCartQtyDrafts({});
      onClearCart();
    } catch (err) {
      // Keep the same idempotency key and token so a retry after a network timeout
      // cannot create a second order or invalidate the private tracking token.
      setCheckoutError(err instanceof Error ? err.message : 'Erreur lors de la validation.');
    } finally {
      setCheckoutBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-3.5 py-6 sm:px-6 sm:py-8 lg:px-8 space-y-8 sm:space-y-12">
      {/* Section 1: Artisanal Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-between rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F3EFE5] dark:bg-[#171D1A] p-5 sm:p-8 lg:p-10">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <BrandLogo
                logoUrl={brand.logoUrl}
                forceFounder={isFounderBrandedShopName(brand.shopName)}
                variant="icon"
                alt={`Logo ${brand.shopName}`}
                className="h-10 w-10 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white object-contain p-1 shrink-0"
              />
              <div>
                <p className="text-xs font-semibold text-[#1D2420] dark:text-[#EEF1EE]">
                  {brand.shopName}
                </p>
                <p className="text-xs font-medium tracking-wide text-[#082F56] dark:text-[#FFD29A]">
                  {activeStore.name} · {brand.wilaya || activeStore.wilaya} · Paiement à la livraison
                </p>
              </div>
            </div>
            <h1 className="font-display text-2xl sm:text-4xl font-semibold leading-tight text-[#1D2420] dark:text-[#EEF1EE] [text-wrap:balance]">
              {brand.headerTitle || t.heroTitle}
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-[#4E5A53] dark:text-[#A9B5AE] max-w-xl">
              {brand.headerSubtitle || brand.tagline || t.heroSubtitle}
            </p>
          </div>
          <div className="mt-6 sm:mt-8 flex flex-wrap items-center gap-3 sm:gap-4">
            <a
              href="#catalogue"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#082F56] px-5 py-3 text-sm font-semibold text-white hover:bg-[#061F3A] transition-colors whitespace-nowrap shrink-0"
            >
              {t.heroCta}
            </a>
            <span className="text-xs text-[#5B6760] dark:text-[#9AA7A0]">
              Livraison 24–48 h · Espèces à la réception (COD)
            </span>
          </div>
        </div>

        <div className="lg:col-span-6 overflow-hidden rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] min-h-[200px] sm:min-h-[260px]">
          <img
            src={resolveAssetUrl('/src/assets/images/hero_workshop_watercolor_1797010463302.jpg')}
            alt="Atelier de plomberie et quincaillerie"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </div>
      </section>

      {/* Section 2: Catalog Filter & Grid */}
      <section id="catalogue" className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 border-b border-[#E2DDD0] dark:border-[#26302B] pb-4">
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1" role="tablist" aria-label="Catégories produits">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[38px] px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-[#082F56] text-white'
                    : 'bg-[#EFECE4] dark:bg-[#1B221E] text-[#3F4B44] dark:text-[#C5CFC9] hover:bg-[#E4DFD3] dark:hover:bg-[#232B26]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 md:w-auto md:min-w-[420px]">
            <div className="relative min-w-0">
              <label htmlFor="storefront-search" className="sr-only">{t.searchPlaceholder}</label>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7870]" />
              <input id="storefront-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] py-2.5 pl-9 pr-3 text-sm text-[#1D2420] dark:text-[#EEF1EE] focus:outline-none focus:ring-2 focus:ring-[#082F56]" />
            </div>
            <select aria-label="Filtrer par disponibilité" value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value as typeof availabilityFilter)}
              className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] px-3 py-2 text-xs">
              <option value="all">Toutes les disponibilités</option>
              <option value="available">Disponibles</option>
              <option value="unavailable">Indisponibles / rupture</option>
            </select>
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F3EFE5] dark:bg-[#171D1A] p-6 sm:p-8">
            <div className="md:col-span-5 overflow-hidden rounded-xl aspect-[4/3]">
              <img
                src={resolveAssetUrl('/src/assets/images/empty_state_garden_workshop_1797010465450.jpg')}
                alt="Illustration d’atelier calme"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="md:col-span-7 space-y-3">
              <h2 className="font-display text-2xl font-semibold text-[#1D2420] dark:text-[#EEF1EE]">
                Aucune référence ne correspond à votre recherche
              </h2>
              <p className="text-sm text-[#4E5A53] dark:text-[#A9B5AE]">
                Essayez un autre mot-clé (ex. laiton, cuivre, siphon) ou réinitialisez le filtre de catégorie.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('Tous');
                }}
                className="rounded-xl bg-[#082F56] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#061F3A] transition-colors"
              >
                Afficher tout le catalogue
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredProducts.map((product) => {
              const stats = productStats[product.id] ?? {
                availableStock: 0,
                activeOrderUnits: 0,
                activeOrderCount: 0,
                purchasedUnits: 0,
              };
              const stock = stats.availableStock;
              return (
                <article
                  key={product.id}
                  className={`group flex flex-col justify-between rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] overflow-hidden transition-transform duration-200 ${stock <= 0 ? 'opacity-60 grayscale' : 'hover:-translate-y-0.5'}`}
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => setDetailProduct(product)}
                      className="block w-full text-left focus:outline-none"
                    >
                      <ProductVisual product={product} className="aspect-[4/3] w-full" />
                    </button>
                    <div className="p-5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <span>{product.category}{stock <= 0 ? ' · Indisponible' : ''}</span>
                        <span className="font-mono-tabular">{product.sku}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDetailProduct(product)}
                        className="text-left text-base font-semibold text-[#1D2420] dark:text-[#EEF1EE] hover:text-[#082F56] dark:hover:text-[#FFD29A] transition-colors"
                      >
                        {product.name}
                      </button>
                      <p className="text-xs text-[#5F6C64] dark:text-[#94A199] line-clamp-2">
                        {product.description}
                      </p>
                      <dl className="pt-2 border-t border-[#F0ECE2] dark:border-[#222B26] space-y-1 text-xs font-mono-tabular">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#5F6C64] dark:text-[#94A199]">Stock disponible</dt>
                          <dd className={stock <= 0 ? 'font-semibold text-red-700 dark:text-red-400' : stock <= 5 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'font-semibold text-[#082F56] dark:text-[#FFD29A]'}>
                            {stock > 0 ? `${stock} ${product.unit}` : t.outOfStock}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[#5F6C64] dark:text-[#94A199]">
                          <dt>En cours · Acheté</dt>
                          <dd className="text-[#1D2420] dark:text-[#EEF1EE]">
                            {stats.activeOrderUnits} · {stats.purchasedUnits}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>

                  <div className="px-5 pb-5 pt-2 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#F0ECE2] dark:border-[#222B26]">
                    <div>
                      <div className="font-mono-tabular text-base font-semibold text-[#1D2420] dark:text-[#EEF1EE]">
                        {formatMoneyDzd(product.unitPriceMinor)}
                      </div>
                      <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                        {product.isExactPhoto ? 'Photo réelle' : 'Schéma technique'} · {product.unit}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        min={1}
                        max={MAX_CART_QUANTITY}
                        step={1}
                        inputMode="numeric"
                        disabled={stock <= 0}
                        aria-label={`Quantité à ajouter pour ${product.name}`}
                        value={cardAddQtyDrafts[product.id] ?? '1'}
                        onChange={(e) => setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: e.target.value }))}
                        onBlur={() => {
                          const parsed = parseBulkQuantityInput(cardAddQtyDrafts[product.id] ?? '1');
                          setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: String(parsed ?? 1) }));
                        }}
                        className="min-h-[40px] w-16 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-2 text-center font-mono-tabular text-xs font-semibold text-[#1D2420] dark:text-[#EEF1EE] disabled:opacity-40"
                      />
                      <button
                        type="button"
                        disabled={stock <= 0}
                        onClick={() => {
                          const parsed = parseBulkQuantityInput(cardAddQtyDrafts[product.id] ?? '1') ?? 1;
                          onAddToCart(product, parsed);
                          setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: '1' }));
                        }}
                        className="min-h-[40px] rounded-xl bg-[#FF8500] px-3.5 py-2 text-xs font-semibold text-[#061F3A] hover:bg-[#E97800] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                      >
                        {stock <= 0 ? 'Indisponible' : t.addToCart}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Product Detail Modal */}
      {detailProduct && (() => {
        const detailStats = productStats[detailProduct.id] ?? {
          availableStock: 0,
          activeOrderUnits: 0,
          activeOrderCount: 0,
          purchasedUnits: 0,
        };
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={detailProduct.name}
          >
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#161C19] shadow-xl">
              <div className="grid grid-cols-1 md:grid-cols-2">
                <ProductVisual product={detailProduct} className="aspect-[4/3] md:h-full w-full" />
                <div className="p-5 sm:p-6 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                        {detailProduct.category} · {detailProduct.sku}
                      </span>
                      <button
                        type="button"
                        aria-label="Fermer la fiche produit"
                        onClick={() => setDetailProduct(null)}
                        className="rounded-lg p-1.5 text-[#5F6C64] hover:bg-[#F3EFE5] dark:hover:bg-[#232B26]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <h2 className="font-display text-2xl font-semibold text-[#1D2420] dark:text-[#EEF1EE]">
                      {detailProduct.name}
                    </h2>
                    <p className="font-mono-tabular text-xl font-semibold text-[#082F56] dark:text-[#FFD29A]">
                      {formatMoneyDzd(detailProduct.unitPriceMinor)}
                    </p>
                    <p className="text-sm leading-relaxed text-[#4E5A53] dark:text-[#A9B5AE]">
                      {detailProduct.description}
                    </p>
                    <dl className="border-t border-b border-[#F0ECE2] dark:border-[#222B26] py-3 space-y-1.5 text-xs font-mono-tabular">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[#5F6C64] dark:text-[#94A199]">Stock disponible</dt>
                        <dd className={detailStats.availableStock <= 0 ? 'font-semibold text-red-700 dark:text-red-400' : 'font-semibold text-[#082F56] dark:text-[#FFD29A]'}>
                          {detailStats.availableStock > 0 ? `${detailStats.availableStock} ${detailProduct.unit}` : t.outOfStock}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[#5F6C64] dark:text-[#94A199]">Commandes en cours</dt>
                        <dd className="text-[#1D2420] dark:text-[#EEF1EE]">
                          {detailStats.activeOrderUnits} {detailProduct.unit} ({detailStats.activeOrderCount} cmd)
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[#5F6C64] dark:text-[#94A199]">Total acheté</dt>
                        <dd className="text-[#1D2420] dark:text-[#EEF1EE]">
                          {detailStats.purchasedUnits} {detailProduct.unit}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-xs text-[#6B7870] dark:text-[#8F9D95]">
                      {detailProduct.isExactPhoto
                        ? 'Photographie fidèle à la référence vendue.'
                        : 'Schéma technique atelier — référence conforme à la fiche SKU.'}
                    </p>
                  </div>

                  <div className="flex items-stretch gap-2">
                    <input
                      type="number"
                      min={1}
                      max={MAX_CART_QUANTITY}
                      step={1}
                      inputMode="numeric"
                      disabled={detailStats.availableStock <= 0}
                      aria-label={`Quantité pour ${detailProduct.name}`}
                      value={detailQtyDraft}
                      onChange={(e) => setDetailQtyDraft(e.target.value)}
                      className="w-24 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 text-center font-mono-tabular text-sm font-semibold"
                    />
                    <button
                      type="button"
                      disabled={detailStats.availableStock <= 0}
                      onClick={() => {
                        const parsed = parseBulkQuantityInput(detailQtyDraft) ?? 1;
                        onAddToCart(detailProduct, parsed);
                        setDetailQtyDraft('1');
                        setDetailProduct(null);
                        onSetCartOpen(true);
                      }}
                      className="flex-1 rounded-xl bg-[#082F56] px-4 py-3 text-sm font-semibold text-white hover:bg-[#061F3A] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      {detailStats.availableStock <= 0 ? t.outOfStock : t.addToCart}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Slide-Over Cart & COD Checkout Drawer */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45"
          role="dialog"
          aria-modal="true"
          aria-label="Panier et commande COD"
        >
          <div className="flex h-full w-full max-w-lg flex-col bg-[#F9F7F2] dark:bg-[#131815] border-l border-[#E2DDD0] dark:border-[#26302B] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2DDD0] dark:border-[#26302B] px-6 py-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-[#082F56] dark:text-[#FFD29A]" />
                <h2 className="font-display text-lg font-semibold">{t.checkoutTitle}</h2>
              </div>
              <button
                type="button"
                aria-label="Fermer le panier"
                onClick={() => {
                  onSetCartOpen(false);
                  setConfirmedOrder(null);
                }}
                className="rounded-lg p-2 text-[#5F6C64] hover:bg-[#EFECE4] dark:hover:bg-[#1F2722]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {confirmedOrder ? (
                <div className="rounded-2xl border border-[#082F56]/30 bg-white dark:bg-[#18201C] p-6 space-y-4">
                  <div className="flex items-center gap-2 text-[#082F56] dark:text-[#FFD29A] font-semibold">
                    <Check className="h-5 w-5" />
                    <span>Commande enregistrée : {confirmedOrder.orderNumber}</span>
                  </div>
                  <p className="text-sm text-[#4E5A53] dark:text-[#A9B5AE]">
                    Statut paiement : <strong>À encaisser à la livraison (pending_collection)</strong>. Aucun montant
                    n’est marqué payé avant la remise effective par le livreur.
                  </p>
                  <div className="rounded-xl bg-[#F3EFE5] dark:bg-[#1F2722] p-4 space-y-1 text-xs">
                    <div>Jeton de suivi privé (non devinable) :</div>
                    <div className="font-mono-tabular font-semibold select-all break-all">
                      {confirmedOrder.trackingToken}
                    </div>
                    <div className="pt-1">
                      Code OTP de réception : <span className="font-mono-tabular font-semibold">{confirmedOrder.deliveryOtp}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const token = confirmedOrder.trackingToken;
                      setConfirmedOrder(null);
                      onSetCartOpen(false);
                      onOpenTracking(token);
                    }}
                    className="w-full rounded-xl bg-[#082F56] px-4 py-3 text-sm font-semibold text-white hover:bg-[#061F3A]"
                  >
                    Ouvrir la page de suivi
                  </button>
                </div>
              ) : cart.length === 0 ? (
                <div className="text-center py-12 space-y-3">
                  <p className="text-sm text-[#5F6C64] dark:text-[#94A199]">
                    Votre panier est actuellement vide.
                  </p>
                  <button
                    type="button"
                    onClick={() => onSetCartOpen(false)}
                    className="rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-4 py-2 text-sm font-medium"
                  >
                    Continuer vos achats
                  </button>
                </div>
              ) : (
                <>
                  {/* Items */}
                  <ul className="divide-y divide-[#E2DDD0] dark:divide-[#26302B] rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#18201C]">
                    {cart.map((item) => {
                      const linePricing = pricing.lines.find((l) => l.productId === item.product.id);
                      const lineSubtotalMinor = linePricing?.lineSubtotalMinor ?? Math.round(item.product.unitPriceMinor * item.quantity);
                      return (
                        <li key={item.product.id} className="space-y-2 p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">{item.product.name}</div>
                              <div className="font-mono-tabular text-xs text-[#5F6C64] dark:text-[#94A199]">
                                Prix unitaire : <span className="font-semibold text-[#1D2420] dark:text-[#EEF1EE]">{formatMoneyDzd(item.product.unitPriceMinor)}</span>
                                {item.product.unit ? ` / ${item.product.unit}` : ''}
                                {requiresInvoice && item.product.taxBps > 0 ? ` · TVA ${formatTaxRatePercent(item.product.taxBps)}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={`Retirer ${item.product.name}`}
                              onClick={() => onUpdateCartQty(item.product.id, 0)}
                              className="rounded-lg p-1.5 text-[#6B7870] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-label={`Diminuer ${item.product.name}`}
                                onClick={() => onUpdateCartQty(item.product.id, item.quantity - 1)}
                                className="h-9 w-9 flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731]"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={MAX_CART_QUANTITY}
                                step={1}
                                inputMode="numeric"
                                aria-label={`Quantité panier pour ${item.product.name}`}
                                value={cartQtyDrafts[item.product.id] ?? String(item.quantity)}
                                onChange={(e) => handleCartQtyInputChange(item.product.id, e.target.value)}
                                onBlur={() => commitCartQtyInput(item.product.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitCartQtyInput(item.product.id);
                                    (e.currentTarget as HTMLInputElement).blur();
                                  }
                                }}
                                className="h-9 w-16 rounded-lg border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-1 text-center font-mono-tabular text-sm font-semibold"
                              />
                              <button
                                type="button"
                                aria-label={`Augmenter ${item.product.name}`}
                                onClick={() => onUpdateCartQty(item.product.id, item.quantity + 1)}
                                className="h-9 w-9 flex items-center justify-center rounded-lg border border-[#D7D1C3] dark:border-[#2C3731]"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <span className="font-mono-tabular text-sm font-semibold text-[#082F56] dark:text-[#FFD29A]">
                              {formatMoneyDzd(lineSubtotalMinor)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {/* Checkout Form */}
                  <form id="cod-checkout-form" onSubmit={handleConfirmOrder} className="space-y-4">
                    <div className="grid grid-cols-1 gap-2 rounded-xl bg-[#EFECE4] dark:bg-[#1B221E] p-1">
                      <button
                        type="button"
                        onClick={() => setFulfillmentMode('home_delivery')}
                        className={`min-h-[38px] rounded-lg py-2 px-3 text-xs font-medium transition-colors ${
                          fulfillmentMode === 'home_delivery'
                            ? 'bg-white dark:bg-[#242E28] text-[#1D2420] dark:text-white shadow-sm'
                            : 'text-[#5F6C64] dark:text-[#94A199]'
                        }`}
                      >
                        Livraison à domicile
                      </button>

                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="chk-name" className="block text-xs font-medium mb-1">
                          Nom complet *
                        </label>
                        <input
                          id="chk-name"
                          required
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label htmlFor="chk-phone" className="block text-xs font-medium mb-1">
                          Téléphone *
                        </label>
                        <input
                          id="chk-phone"
                          required
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="0550 12 34 56"
                          className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    {fulfillmentMode === 'home_delivery' && (
                      <div className="space-y-3">
                        {customer.addresses.length > 0 && (
                          <div>
                            <label htmlFor="chk-saved-addr" className="block text-xs font-medium mb-1">
                              Carnet d’adresses
                            </label>
                            <select
                              id="chk-saved-addr"
                              defaultValue=""
                              onChange={(e) => {
                                const picked = customer.addresses.find((a) => a.id === e.target.value);
                                if (picked) {
                                  setWilaya(picked.wilaya);
                                  setCommune(picked.commune);
                                  setAddressLine(picked.addressLine);
                                  setLandmark(picked.landmark || '');
                                }
                              }}
                              className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-xs"
                            >
                              <option value="">Choisir une adresse enregistrée…</option>
                              {customer.addresses.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label} — {a.wilaya}, {a.commune}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label htmlFor="chk-wilaya" className="block text-xs font-medium mb-1">
                              Wilaya *
                            </label>
                            <select
                              id="chk-wilaya"
                              value={wilaya}
                              onChange={(e) => setWilaya(e.target.value)}
                              className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                            >
                              {availableWilayas.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor="chk-commune" className="block text-xs font-medium mb-1">
                              Commune *
                            </label>
                            <input
                              id="chk-commune"
                              required
                              value={commune}
                              onChange={(e) => setCommune(e.target.value)}
                              className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                            />
                          </div>
                        </div>
                        <div>
                          <label htmlFor="chk-address" className="block text-xs font-medium mb-1">
                            Adresse détaillée *
                          </label>
                          <input
                            id="chk-address"
                            required
                            value={addressLine}
                            onChange={(e) => setAddressLine(e.target.value)}
                            className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="chk-landmark" className="block text-xs font-medium mb-1">
                            Repère (optionnel)
                          </label>
                          <input
                            id="chk-landmark"
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            className="min-h-[42px] w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#18201C] px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                    )}

                    <label htmlFor="storefront-requires-invoice" className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#18201C] p-3.5">
                      <input
                        id="storefront-requires-invoice"
                        type="checkbox"
                        checked={requiresInvoice}
                        onChange={(e) => setRequiresInvoice(e.target.checked)}
                        className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#D7D1C3] text-[#082F56] focus:ring-[#082F56]"
                      />
                      <span className="text-xs leading-relaxed">
                        <span className="block text-sm font-semibold text-[#1D2420] dark:text-[#EEF1EE]">
                          Demander une facture <span className="font-normal text-[#5F6C64] dark:text-[#94A199]">(ajouter la TVA)</span>
                        </span>
                        <span className="block text-[#5F6C64] dark:text-[#94A199] font-mono-tabular">
                          {requiresInvoice
                            ? `TVA ajoutée : + ${formatMoneyDzd(pricing.taxMinor)}`
                            : `Facultatif — sans facture, pas de TVA (${formatMoneyDzd(pricing.estimatedTaxMinor)} si facturé)`}
                        </span>
                      </span>
                    </label>

                    <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-white dark:bg-[#18201C] p-4 space-y-2 text-sm">
                      <div className="flex items-center gap-2 font-medium text-[#082F56] dark:text-[#FFD29A]">
                        <Truck className="h-4 w-4" />
                        <span>{t.codLabel}</span>
                      </div>
                      <div className="flex justify-between text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <span>Sous-total articles{requiresInvoice ? ' HT' : ''}</span>
                        <span className="font-mono-tabular">{formatMoneyDzd(pricing.subtotalMinor)}</span>
                      </div>
                      {requiresInvoice ? (
                        pricing.vatBreakdown.length > 0 ? (
                          pricing.vatBreakdown.map((vat) => (
                            <div key={vat.taxBps} className="flex justify-between text-xs text-[#082F56] dark:text-[#FFD29A]">
                              <span>TVA ({vat.rateLabel})</span>
                              <span className="font-mono-tabular font-semibold">+ {formatMoneyDzd(vat.taxMinor)}</span>
                            </div>
                          ))
                        ) : (
                          <div className="flex justify-between text-xs text-[#5F6C64] dark:text-[#94A199]">
                            <span>TVA (Facture)</span>
                            <span className="font-mono-tabular">{formatMoneyDzd(pricing.taxMinor)}</span>
                          </div>
                        )
                      ) : null}
                      <div className="flex justify-between text-xs text-[#5F6C64] dark:text-[#94A199]">
                        <span>Frais de livraison ({deliveryPreview.delay || '—'})</span>
                        <span className="font-mono-tabular">{formatMoneyDzd(deliveryPreview.feeMinor)}</span>
                      </div>
                      <div className="flex justify-between border-t border-[#E2DDD0] dark:border-[#26302B] pt-2 font-semibold">
                        <span>Total{requiresInvoice ? ' TTC' : ''} à payer à la livraison</span>
                        <span className="font-mono-tabular">{formatMoneyDzd(totalMinor)}</span>
                      </div>
                    </div>

                    {(deliveryPreview.error || checkoutError) && (
                      <div role="alert" className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
                        {deliveryPreview.error || checkoutError}
                      </div>
                    )}
                  </form>
                </>
              )}
            </div>

            {cart.length > 0 && !confirmedOrder && (
              <div className="border-t border-[#E2DDD0] dark:border-[#26302B] p-4 sm:p-6 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-white dark:bg-[#18201C]">
                <button
                  type="submit"
                  form="cod-checkout-form"
                  disabled={Boolean(deliveryPreview.error) || checkoutBusy}
                  className="min-h-[46px] w-full rounded-xl bg-[#FF8500] px-5 py-3 text-sm font-semibold text-[#061F3A] hover:bg-[#E97800] disabled:opacity-40 transition-colors"
                >
                  {checkoutBusy ? 'Enregistrement sécurisé…' : `${t.placeOrder} · ${formatMoneyDzd(totalMinor)}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
