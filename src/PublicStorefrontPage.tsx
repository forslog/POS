import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { supabase, supabaseConfigured } from './auth/supabase';
import { OnboardingTutorialModal } from './components/OnboardingTutorialModal';

interface PublicStore {
  id: string;
  name: string;
}
interface PublicListing {
  organization_id: string;
  organization_name: string;
  slug: string;
  currency: string;
  stores: PublicStore[];
}
interface PublicProduct {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string;
  unit_price_minor: number;
  tax_bps: number;
  is_available: boolean;
  availability_by_store?: Record<string, boolean>;
  is_demo?: boolean;
  demo_population_batch_id?: string | null;
  metadata?: { image_url?: string };
}
interface PublicDeliveryZone {
  id: string;
  name: string;
  country_code: string;
  regions: string[];
  price_minor: number;
  free_threshold_minor: number | null;
  min_order_minor: number;
  estimated_delay_label: string;
}
interface StorefrontPayload {
  organization: {
    id: string;
    name: string;
    slug: string;
    currency: string;
    country_code: string;
    demo_checkout_enabled?: boolean;
    shop_brand?: {
      shop_name?: string;
      tagline?: string;
      logo_url?: string;
      wilaya?: string;
      commune?: string;
      address?: string;
      phone?: string;
      email?: string;
    };
  };
  stores: PublicStore[];
  products: PublicProduct[];
  delivery_zones: PublicDeliveryZone[];
}
interface CartLine { productId: string; quantity: number; }

function money(amountMinor: number, currency: string) {
  return new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: currency || 'DZD', maximumFractionDigits: 2 }).format(amountMinor / 100);
}

function readCart(key: string): CartLine[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]') as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((line): line is CartLine =>
      typeof line === 'object' && line !== null &&
      typeof (line as CartLine).productId === 'string' &&
      Number.isFinite((line as CartLine).quantity) && (line as CartLine).quantity > 0,
    );
  } catch { return []; }
}

export function PublicStorefrontPage({ slug, onOpenStaff, onOpenAccount }: {
  slug: string | null;
  onOpenStaff: () => void;
  onOpenAccount: () => void;
}) {
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [storefront, setStorefront] = useState<StorefrontPayload | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Tous');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>('all');
  const [selectedStore, setSelectedStore] = useState('');
  const cartKey = `pos.public-cart:${slug || 'directory'}`;
  const [cart, setCart] = useState<CartLine[]>(() => readCart(cartKey));
  const [email, setEmail] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [wilaya, setWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [landmark, setLandmark] = useState('');
  const [loading, setLoading] = useState(true);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [error, setError] = useState('');
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [confirmation, setConfirmation] = useState<{ orderNumber: string; totalMinor: number; currency: string; trackingToken: string; deliveryOtp: string } | null>(null);
  const idempotencyKeyRef = useRef(crypto.randomUUID());
  const trackingTokenRef = useRef(`trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`);
  const idempotencySignatureRef = useRef('');

  useEffect(() => {
    let active = true;
    if (!supabaseConfigured) {
      setListings([]);
      setStorefront(null);
      setLoading(false);
      setError('');
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    if (slug) {
      void supabase.rpc('pos_get_public_storefront', { p_slug: slug }).then(({ data, error: rpcError }) => {
        if (!active) return;
        if (rpcError) setError(rpcError.message);
        else if (!data) setError('Cette boutique est introuvable ou indisponible.');
        else {
          const result = data as unknown as StorefrontPayload;
          setStorefront(result);
          setSelectedStore(result.stores[0]?.id || '');
          setWilaya(result.delivery_zones[0]?.regions[0] || '');
        }
        setLoading(false);
      });
    } else {
      void supabase.rpc('pos_list_public_storefronts').then(({ data, error: rpcError }) => {
        if (!active) return;
        if (rpcError) setError(rpcError.message);
        else setListings((data || []) as unknown as PublicListing[]);
        setLoading(false);
      });
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setEmail(data.session?.user.email || '');
      setCustomerName(typeof data.session?.user.user_metadata?.full_name === 'string' ? data.session.user.user_metadata.full_name : '');
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setEmail(session?.user.email || '');
      setCustomerName(typeof session?.user.user_metadata?.full_name === 'string' ? session?.user.user_metadata.full_name : '');
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, [slug]);

  useEffect(() => {
    if (slug) localStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey, slug]);

  const categories = useMemo(() => ['Tous', ...Array.from(new Set(
    (storefront?.products || []).map((product) => product.category || 'Sans catégorie'),
  )).sort((a, b) => a.localeCompare(b, 'fr'))], [storefront]);

  const products = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return (storefront?.products || []).filter((product) => {
      const matchesSearch = !q || [product.name, product.sku, product.category || '', product.description || '']
        .some((value) => value.toLocaleLowerCase().includes(q));
      const matchesCategory = selectedCategory === 'Tous' || (product.category || 'Sans catégorie') === selectedCategory;
      const unavailable = isProductOrderBlocked(product);
      const matchesAvailability = availabilityFilter === 'all' ||
        (availabilityFilter === 'available' && !unavailable) ||
        (availabilityFilter === 'unavailable' && unavailable);
      return matchesSearch && matchesCategory && matchesAvailability;
    });
  }, [storefront, search, selectedCategory, availabilityFilter, selectedStore]);

  const cartItems = useMemo(() => cart.map((line) => ({
    ...line, product: storefront?.products.find((product) => product.id === line.productId),
  })).filter((line): line is CartLine & { product: PublicProduct } => Boolean(line.product)), [cart, storefront]);
  const subtotalMinor = cartItems.reduce((sum, line) => sum + Math.round(line.product.unit_price_minor * line.quantity), 0);
  const deliveryZone = storefront?.delivery_zones
    .filter((zone) =>
      zone.regions[0]?.toLocaleLowerCase() === wilaya.trim().toLocaleLowerCase()
      && (!zone.regions[1] || zone.regions[1].toLocaleLowerCase() === commune.trim().toLocaleLowerCase()),
    )
    .sort((left, right) => right.regions.length - left.regions.length)[0] ?? null;
  const minimumOrderNotMet = Boolean(deliveryZone && subtotalMinor < deliveryZone.min_order_minor);
  const shippingMinor = deliveryZone
    ? deliveryZone.free_threshold_minor !== null && subtotalMinor >= deliveryZone.free_threshold_minor
      ? 0
      : deliveryZone.price_minor
    : 0;
  const totalMinor = subtotalMinor + shippingMinor;

  function isProductAvailable(product: PublicProduct): boolean {
    if (selectedStore && product.availability_by_store) {
      return product.availability_by_store[selectedStore] === true;
    }
    return product.is_available === true;
  }

  function isProductOrderBlocked(product: PublicProduct): boolean {
    return !isProductAvailable(product);
  }

  function addToCart(product: PublicProduct) {
    setCart((current) => {
      const existing = current.find((line) => line.productId === product.id);
      const nextQty = (existing?.quantity ?? 0) + 1;
      if (isProductOrderBlocked(product)) return current;
      return existing
        ? current.map((line) => line.productId === product.id ? { ...line, quantity: nextQty } : line)
        : [...current, { productId: product.id, quantity: 1 }];
    });
    setConfirmation(null);
  }

  function updateQuantity(product: PublicProduct, quantity: number) {
    setCart((current) => {
      if (quantity <= 0) return current.filter((line) => line.productId !== product.id);
      if (isProductOrderBlocked(product)) return current;
      return current.map((line) => line.productId === product.id ? { ...line, quantity } : line);
    });
  }

  async function placeOrder(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (!supabaseConfigured) {
      setError('Connexion Supabase non configurée dans cet environnement.');
      return;
    }
    if (!email) {
      setError('Connectez-vous à votre compte client avant de confirmer la commande.');
      onOpenAccount();
      return;
    }
    if (!cartItems.length || !selectedStore || !deliveryZone) {
      setError('Panier vide, magasin ou zone de livraison invalide.');
      return;
    }
    const demoLines = cartItems.filter((line) => line.product.is_demo === true);
    const hasRealLines = cartItems.some((line) => line.product.is_demo !== true);
    if (demoLines.length > 0 && hasRealLines) {
      setError('Une commande ne peut pas mélanger des produits réels et des produits de démonstration.');
      return;
    }
    const demoBatchIds = new Set(demoLines.map((line) => line.product.demo_population_batch_id).filter((value): value is string => Boolean(value)));
    const isDemoCheckout = demoLines.length === cartItems.length;
    const demoBatchId = isDemoCheckout ? [...demoBatchIds][0] : undefined;
    if (isDemoCheckout && (!storefront?.organization.demo_checkout_enabled || demoBatchIds.size !== 1 || !demoBatchId)) {
      setError('Le checkout de démonstration est désactivé ou le panier contient plusieurs lots. Demandez à l’administrateur d’activer le mode test dans le Backoffice.');
      return;
    }
    const requestSignature = JSON.stringify({
      organizationId: storefront?.organization.id,
      storeId: selectedStore,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      wilaya,
      commune: commune.trim(),
      addressLine: addressLine.trim(),
      landmark: landmark.trim(),
      items: cartItems.map((line) => [line.product.id, line.quantity]),
    });
    if (idempotencySignatureRef.current !== requestSignature) {
      idempotencyKeyRef.current = crypto.randomUUID();
      trackingTokenRef.current = `trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`;
      idempotencySignatureRef.current = requestSignature;
    }

    setCheckoutBusy(true);
    try {
      const { data, error: orderError } = await supabase.rpc(
        isDemoCheckout ? 'pos_create_demo_web_order' : 'pos_create_web_order',
        {
        p_request: {
          organization_id: storefront?.organization.id,
          ...(isDemoCheckout && demoBatchId ? { demo_batch_id: demoBatchId } : {}),
          store_id: selectedStore,
          idempotency_key: idempotencyKeyRef.current,
          tracking_token: trackingTokenRef.current,
          customer_name: customerName,
          customer_phone: customerPhone,
          wilaya,
          commune,
          address_line: addressLine,
          landmark: landmark || null,
          fulfillment_mode: 'home_delivery',
          items: cartItems.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
        },
      });
      if (orderError) {
        const message = orderError.message;
        setError(message.includes('insufficient_stock') ? 'Stock insuffisant pour un ou plusieurs articles.' :
          message.includes('delivery_zone_unavailable') ? 'Cette zone de livraison n’est plus disponible.' :
          message.includes('store_warehouse_unavailable') ? 'Ce magasin ne dispose pas encore d’un dépôt actif.' :
          message.includes('public_product_unavailable') ? 'Un produit du panier n’est plus disponible.' :
          message.includes('demo_checkout_not_enabled') ? 'Le mode de commande démo est désactivé par l’établissement.' :
          message.includes('demo_population_batch_unavailable') ? 'Ce lot de démonstration n’est plus actif. Actualisez le catalogue.' :
          message.includes('demo_products_must_belong_to_one_active_batch') ? 'Le panier doit contenir des produits d’un seul lot Populate.' : message);
      } else {
        const result = data as unknown as { order_number: string; total_minor: number; currency: string; tracking_token: string; delivery_otp: string };
        if (result.tracking_token !== trackingTokenRef.current || !/^\d{4}$/.test(result.delivery_otp || '')) {
          throw new Error('Le jeton de suivi sécurisé n’a pas été retourné. La commande peut avoir été enregistrée ; consultez votre espace client avant toute nouvelle tentative.');
        }
        setConfirmation({ orderNumber: result.order_number, totalMinor: result.total_minor, currency: result.currency, trackingToken: result.tracking_token, deliveryOtp: result.delivery_otp });
        setCart([]);
        idempotencyKeyRef.current = crypto.randomUUID();
        trackingTokenRef.current = `trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`;
        idempotencySignatureRef.current = '';
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La commande n’a pas pu être confirmée. Vérifiez votre espace client avant de réessayer.');
    } finally {
      setCheckoutBusy(false);
    }
  }

  const totalCartUnits = cartItems.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <main className="min-h-screen bg-[#F8F9FC] text-slate-900 pb-20 lg:pb-0">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-4 px-3.5 py-2.5 sm:px-6 sm:py-3.5">
          <a href="#/" onClick={() => { window.location.hash = '#/'; }} className="inline-flex items-center gap-2 min-w-0 shrink-0">
            <img
              src={`${import.meta.env.BASE_URL}brand-logo.png`}
              alt="Brico Yaïci"
              onError={(event) => {
                if (event.currentTarget.dataset.fallbackApplied === 'true') {
                  event.currentTarget.hidden = true;
                  return;
                }
                event.currentTarget.dataset.fallbackApplied = 'true';
                event.currentTarget.src = `${import.meta.env.BASE_URL}brand-logo.png`;
              }}
              className="h-9 w-auto max-w-[150px] object-contain"
            />
            <span className="sr-only">Accueil boutiques</span>
          </a>
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setTutorialOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-4 w-4 text-[#082F56]" />
              <span className="hidden min-[380px]:inline">Guide</span>
            </button>
            <button
              type="button"
              onClick={onOpenAccount}
              title={email || 'Mon compte'}
              className="min-h-[40px] max-w-[115px] sm:max-w-[200px] truncate rounded-xl border border-slate-200 px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-semibold text-[#082F56] shrink-0"
            >
              {email || 'Mon compte'}
            </button>
            <button
              type="button"
              onClick={onOpenStaff}
              className="min-h-[40px] rounded-xl bg-[#FF8500] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-[#061F3A] hover:bg-[#E97800] whitespace-nowrap shrink-0"
            >
              <span className="hidden sm:inline">Espace établissement</span>
              <span className="sm:hidden">Équipe</span>
            </button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-3.5 py-6 sm:px-6 sm:py-8">
        {slug && storefront ? (
          <>
            <div className="rounded-2xl bg-[#082F56] px-5 py-6 text-white sm:px-9 sm:py-8">
              <div className="flex flex-wrap items-center gap-4">
                {storefront.organization.shop_brand?.logo_url ? (
                  <img
                    src={storefront.organization.shop_brand.logo_url}
                    alt=""
                    className="h-16 w-16 rounded-xl bg-white object-contain p-1.5"
                    onError={(event) => {
                      if (event.currentTarget.dataset.fallbackApplied === 'true') {
                        event.currentTarget.hidden = true;
                        return;
                      }
                      event.currentTarget.dataset.fallbackApplied = 'true';
                      event.currentTarget.src = `${import.meta.env.BASE_URL}brand-logo.png`;
                    }}
                    loading="lazy"
                    decoding="async"
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Boutique officielle</p>
                  <h1 className="mt-2 text-2xl sm:text-3xl font-bold">
                    {storefront.organization.shop_brand?.shop_name || storefront.organization.name}
                  </h1>
                  {storefront.organization.shop_brand?.tagline ? (
                    <p className="mt-1 text-sm text-blue-100">{storefront.organization.shop_brand.tagline}</p>
                  ) : null}
                </div>
              </div>
              <p className="mt-3 text-sm text-blue-100">Catalogue public · Paiement à la livraison</p>
              {storefront.organization.shop_brand?.phone || storefront.organization.shop_brand?.email ? (
                <p className="mt-2 text-xs text-blue-100">
                  {[storefront.organization.shop_brand.phone, storefront.organization.shop_brand.email].filter(Boolean).join(' · ')}
                </p>
              ) : null}
              {storefront.organization.demo_checkout_enabled ? (
                <p className="mt-2 inline-flex rounded-full bg-amber-300/15 px-3 py-1 text-xs font-semibold text-amber-100">Mode test activé · commandes démo isolées</p>
              ) : null}
            </div>
            {confirmation ? (
              <section className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:p-6">
                <h2 className="text-lg font-bold text-emerald-900">Commande enregistrée</h2>
                <p className="mt-2 text-sm text-emerald-800">Référence : <strong>{confirmation.orderNumber}</strong></p>
                <p className="mt-1 text-sm text-emerald-800">Total à régler à la livraison : <strong className="tabular-nums">{money(confirmation.totalMinor, confirmation.currency)}</strong></p>
                <div className="mt-3 rounded-xl border border-emerald-200 bg-white p-3">
                  <p className="text-xs font-semibold text-emerald-900">Jeton privé de suivi — conservez-le</p>
                  <code className="mt-1 block break-all text-xs text-emerald-950">{confirmation.trackingToken}</code>
                  <p className="mt-1 text-xs text-emerald-800">Ce jeton n’est affiché qu’à la confirmation. Le serveur ne conserve que son empreinte SHA-256.</p>
                  <div className="mt-3 border-t border-emerald-100 pt-3">
                    <p className="text-xs font-semibold text-emerald-900">Code OTP à communiquer au livreur à la remise</p>
                    <code className="mt-1 block text-2xl font-bold tracking-[0.3em] text-emerald-950">{confirmation.deliveryOtp}</code>
                    <p className="mt-1 text-xs text-emerald-800">Gardez ce code confidentiel jusqu’à la livraison. Il sera vérifié par le serveur.</p>
                  </div>
                </div>
                <button type="button" onClick={onOpenAccount} className="mt-4 min-h-[44px] rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white">Suivre ma commande</button>
              </section>
            ) : null}
            {storefront.products.some((product) => product.is_demo) && !storefront.organization.demo_checkout_enabled ? (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                Catalogue de démonstration : les produits sont visibles, mais la validation des commandes de test est désactivée par l’établissement.
              </p>
            ) : null}
            <div className="mt-6 grid gap-6 lg:gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
              <section className="min-w-0">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <h2 className="text-lg font-semibold">Catalogue ({products.length})</h2>
                    <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher un produit…"
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm sm:max-w-sm" />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select aria-label="Filtrer par catégorie" value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                      {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                    </select>
                    <select aria-label="Filtrer par disponibilité" value={availabilityFilter} onChange={(event) => setAvailabilityFilter(event.target.value as typeof availabilityFilter)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                      <option value="all">Toutes les disponibilités</option>
                      <option value="available">Disponibles</option>
                      <option value="unavailable">Indisponibles / rupture</option>
                    </select>
                  </div>
                </div>
                {storefront.stores.length > 1 ? (
                  <select value={selectedStore} onChange={(event) => setSelectedStore(event.target.value)} className="mt-4 min-h-[44px] w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
                    {storefront.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                  </select>
                ) : storefront.stores[0] ? <p className="mt-3 text-sm text-slate-500">{storefront.stores[0].name}</p> : null}
                <div className="mt-5 grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
                  {products.map((product) => {
                    const inCartQty = cart.find((line) => line.productId === product.id)?.quantity ?? 0;
                    const outOfStock = isProductOrderBlocked(product);
                    const hasImage = Boolean(product.metadata?.image_url) && !brokenImages[product.id];
                    return (
                      <article key={product.id} className={`flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 transition-opacity ${outOfStock ? 'opacity-60 grayscale' : ''}`}>
                        <div>
                          <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl bg-slate-50 text-3xl font-semibold text-[#082F56]">
                            {hasImage ? (
                              <img
                                src={product.metadata?.image_url}
                                alt={product.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={() => setBrokenImages((prev) => ({ ...prev, [product.id]: true }))}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              product.name.slice(0, 1).toUpperCase()
                            )}
                          </div>
                          {outOfStock ? <span className="mt-2 inline-flex rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600">Indisponible</span> : null}
                          <p className="mt-3 line-clamp-2 min-h-10 text-sm font-semibold">{product.name}</p>
                          <p className="mt-1 truncate text-xs text-slate-500">
                            {[product.category, product.sku].filter(Boolean).join(' · ')}
                          </p>
                          <dl className="mt-2.5 space-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                            <div className="flex items-center justify-between gap-2">
                              <dt>Disponibilité</dt>
                              <dd className={`font-semibold ${outOfStock ? 'text-red-700' : 'text-emerald-800'}`}>
                                {outOfStock ? 'Indisponible' : 'En stock'}
                              </dd>
                            </div>
                          </dl>
                        </div>
                        <div>
                          <p className="mt-3 text-base font-bold tabular-nums text-[#082F56]">{money(product.unit_price_minor, storefront.organization.currency)}</p>
                          <button
                            type="button"
                            disabled={outOfStock}
                            onClick={() => addToCart(product)}
                            className="mt-3 min-h-[42px] w-full rounded-lg bg-[#082F56] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {outOfStock ? 'Rupture de stock' : inCartQty > 0 ? `Ajouter (${inCartQty})` : 'Ajouter au panier'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {!products.length ? <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">{(storefront?.products || []).length === 0 ? 'Cette boutique est active. Son catalogue sera bientôt disponible.' : 'Aucun produit ne correspond aux filtres sélectionnés.'}</p> : null}
              </section>
              <aside id="public-checkout-panel" className="h-fit rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 lg:sticky lg:top-20">
                <h2 className="text-lg font-bold">Votre panier ({cartItems.length})</h2>
                {cartItems.length ? (
                  <ul className="mt-4 space-y-3">
                    {cartItems.map((line) => {
                      const canIncrement = !isProductOrderBlocked(line.product);
                      return (
                        <li key={line.product.id} className="border-b border-slate-100 pb-3">
                          <div className="flex justify-between gap-3 text-sm"><span className="min-w-0 font-medium">{line.product.name}</span><span className="shrink-0 tabular-nums">{money(line.product.unit_price_minor * line.quantity, storefront.organization.currency)}</span></div>
                          <div className="mt-2 flex items-center gap-2">
                            <button type="button" aria-label={`Diminuer ${line.product.name}`} onClick={() => updateQuantity(line.product, line.quantity - 1)} className="h-10 w-10 sm:h-9 sm:w-9 rounded-lg border border-slate-200 font-semibold">−</button>
                            <span className="min-w-7 text-center text-sm tabular-nums">{line.quantity}</span>
                            <button type="button" aria-label={`Augmenter ${line.product.name}`} disabled={!canIncrement} onClick={() => updateQuantity(line.product, line.quantity + 1)} className="h-10 w-10 sm:h-9 sm:w-9 rounded-lg border border-slate-200 font-semibold disabled:opacity-40">+</button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="mt-4 text-sm text-slate-500">Votre panier est vide.</p>}
                {cartItems.length ? (
                  <form onSubmit={(event) => void placeOrder(event)} className="mt-5 space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Livraison à domicile · paiement COD</p>
                    <input required value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Nom complet" className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <input required value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="Téléphone" className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <select required value={wilaya} onChange={(event) => setWilaya(event.target.value)} className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
                      <option value="">Wilaya</option>
                      {Array.from(new Set(storefront.delivery_zones.map((zone) => zone.regions[0]).filter(Boolean))).sort().map((region) => <option key={region} value={region}>{region}</option>)}
                    </select>
                    <input required value={commune} onChange={(event) => setCommune(event.target.value)} placeholder="Commune" className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <textarea required value={addressLine} onChange={(event) => setAddressLine(event.target.value)} placeholder="Adresse complète" rows={2} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <input value={landmark} onChange={(event) => setLandmark(event.target.value)} placeholder="Repère (facultatif)" className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <div className="space-y-2 border-t border-slate-100 pt-3 text-sm tabular-nums">
                      <div className="flex justify-between"><span>Sous-total</span><span>{money(subtotalMinor, storefront.organization.currency)}</span></div>
                      <div className="flex justify-between"><span>Livraison {deliveryZone ? `· ${deliveryZone.name}` : ''}</span><span>{deliveryZone ? money(shippingMinor, storefront.organization.currency) : 'Indisponible'}</span></div>
                      {deliveryZone?.estimated_delay_label ? <p className="text-xs text-slate-500">Délai estimé : {deliveryZone.estimated_delay_label}</p> : null}
                      {deliveryZone?.free_threshold_minor !== null && deliveryZone?.free_threshold_minor !== undefined && shippingMinor > 0 ? (
                        <p className="text-xs text-slate-500">Livraison gratuite dès {money(deliveryZone.free_threshold_minor, storefront.organization.currency)}.</p>
                      ) : null}
                      {minimumOrderNotMet && deliveryZone ? (
                        <p role="alert" className="text-xs font-medium text-red-700">Commande minimum pour cette zone : {money(deliveryZone.min_order_minor, storefront.organization.currency)}.</p>
                      ) : null}
                      <div className="flex justify-between border-t pt-2 text-base font-bold"><span>Total</span><span>{money(totalMinor, storefront.organization.currency)}</span></div>
                    </div>
                    {!email ? <p className="text-xs text-amber-700">Connexion client requise pour valider la commande.</p> : <p className="break-words text-xs text-slate-500">Connecté : {email}</p>}
                    <button type="submit" disabled={checkoutBusy || !deliveryZone || minimumOrderNotMet} className="min-h-[44px] w-full rounded-xl bg-[#082F56] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                      {checkoutBusy ? 'Validation…' : email ? 'Confirmer la commande' : 'Se connecter pour commander'}
                    </button>
                  </form>
                ) : null}
              </aside>
            </div>
          </>
        ) : !slug ? (
          <>
            <div className="rounded-2xl bg-[#082F56] px-5 py-8 text-white sm:px-10 sm:py-10">
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Commerce en ligne</p>
              <h1 className="mt-2 text-2xl font-bold sm:text-4xl">Découvrez nos boutiques</h1>
              <p className="mt-3 max-w-2xl text-sm text-blue-100">Consultez les catalogues publics des établissements disponibles.</p>
            </div>
            <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {listings.map((listing) => (
                <article key={listing.organization_id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5">
                  <div>
                    <h2 className="text-lg font-semibold">{listing.organization_name}</h2>
                    <p className="mt-1 text-xs text-slate-500 tabular-nums">{listing.stores.length} magasin(s)</p>
                    <ul className="mt-3 space-y-2">{listing.stores.map((store) => <li key={store.id} className="text-sm text-slate-600">{store.name}</li>)}</ul>
                  </div>
                  <a href={`#/shop/${encodeURIComponent(listing.slug)}`} className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#082F56] px-4 py-2 text-sm font-semibold text-white">Voir la boutique</a>
                </article>
              ))}
            </section>
            {!listings.length && !loading && supabaseConfigured ? <p className="mt-8 text-center text-sm text-slate-500">Aucune boutique publique n'est actuellement disponible.</p> : null}
          </>
        ) : null}
        {!supabaseConfigured ? (
          <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
            <h2 className="font-semibold">Configuration Supabase requise</h2>
            <p className="mt-1">
              Définissez <code className="font-mono">VITE_SUPABASE_URL</code> et{' '}
              <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> pour charger les boutiques publiées et passer commande.
            </p>
          </section>
        ) : null}
        {loading ? <p className="py-12 text-center text-sm text-slate-500">Chargement du catalogue…</p> : null}
        {error ? <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : null}
      </div>
      {slug && storefront && cartItems.length > 0 ? (
        <div className="fixed bottom-3 inset-x-3.5 z-30 mx-auto max-w-md lg:hidden">
          <button
            type="button"
            onClick={() => document.getElementById('public-checkout-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-2xl bg-[#082F56] px-4 py-3 text-sm font-semibold text-white shadow-xl"
          >
            <span className="tabular-nums">{totalCartUnits} article(s) · {money(totalMinor, storefront.organization.currency)}</span>
            <span className="whitespace-nowrap shrink-0">Voir panier →</span>
          </button>
        </div>
      ) : null}
      <footer className="mt-12 border-t border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">Commandes enregistrées dans Supabase · Livraison à domicile · Paiement à la réception</footer>
      <OnboardingTutorialModal
        open={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        initialTrack="client"
        onPrimaryAction={(track) => {
          if (track === 'team') onOpenStaff();
        }}
      />
    </main>
  );
}
