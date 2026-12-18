import { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, BookOpen, Check, ChevronLeft, ChevronRight, Copy, Mail, MapPin, Minus, PackageX, Phone, Plus, Search, ShieldCheck, ShoppingBag, Store, Trash2, Truck, UserRound, X } from 'lucide-react';
import { supabase, supabaseConfigured } from './auth/supabase';
import { OnboardingTutorialModal } from './components/OnboardingTutorialModal';
import { BrandLogo } from './components/BrandLogo';
import { isFounderBrandedShopName, resolveAssetUrl } from './domain/rules';
import {
  MAX_CART_QUANTITY,
  addQuantityToCart,
  computeStorefrontCartPricing,
  formatTaxRatePercent,
  parseBulkQuantityInput,
  setCartLineQuantity,
} from './domain/cart';
import {
  fetchWithSwr,
  invalidateCacheKey,
  prefetchImageAsset,
  shouldPrefetchOnNetwork,
} from './lib/storefrontCache';
import coastalBackdrop from './assets/images/pos-coastal-watercolor.svg';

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
  preview_images?: string[];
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
      header_title?: string;
      header_subtitle?: string;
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

function getGuestCartScope(): string {
  try {
    let guestId = sessionStorage.getItem('pos.public-cart-guest-id');
    if (!guestId) {
      guestId = crypto.randomUUID();
      sessionStorage.setItem('pos.public-cart-guest-id', guestId);
    }
    return `guest:${guestId}`;
  } catch {
    return `guest:${crypto.randomUUID()}`;
  }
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


function prefetchStorefrontPayload(slug: string, previewImages?: string[]) {
  if (!supabaseConfigured || !shouldPrefetchOnNetwork()) return;
  for (const url of (previewImages || []).slice(0, 2)) {
    prefetchImageAsset(url);
  }
  void fetchWithSwr<StorefrontPayload | null>(
    `storefront:${slug}`,
    async () => {
      const { data, error: rpcError } = await supabase.rpc('pos_get_public_storefront', { p_slug: slug });
      if (rpcError) throw new Error(rpcError.message);
      return (data || null) as unknown as StorefrontPayload | null;
    },
    undefined,
    { freshTtlMs: 30_000 },
  ).catch(() => undefined);
}

function PublicStoreCard({ listing }: { listing: PublicListing }) {
  const images = (listing.preview_images || []).filter((url): url is string => typeof url === 'string' && /^https:\/\//i.test(url));
  const [activeImage, setActiveImage] = useState(0);
  const hasImages = images.length > 0;
  const moveImage = (direction: -1 | 1) => {
    if (images.length < 2) return;
    setActiveImage((current) => (current + direction + images.length) % images.length);
  };

  return (
    <article
      onMouseEnter={() => prefetchStorefrontPayload(listing.slug, images)}
      onFocus={() => prefetchStorefrontPayload(listing.slug, images)}
      className="pos-directory-store-card group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#D8CBB8] bg-[#FFFCF6]/95 shadow-sm backdrop-blur-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-[#24485A]/10"
    >
      <div className="relative aspect-[5/3] overflow-hidden bg-[#E8E0D2]">
        {hasImages ? (
          <img src={images[activeImage]} alt={`Aperçu des produits de ${listing.organization_name}`} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-end justify-between bg-cover bg-center p-5" style={{ backgroundImage: `linear-gradient(0deg, rgba(8,47,86,.76), rgba(8,47,86,.04)), url(${coastalBackdrop})` }}>
            <span className="font-display text-5xl font-semibold text-white drop-shadow">{listing.organization_name.slice(0, 1).toUpperCase()}</span>
            <span className="rounded-full bg-[#FFF8EB]/90 px-3 py-1 text-xs font-semibold text-[#082F56]">Boutique publiée</span>
          </div>
        )}
        {images.length > 1 ? (
          <>
            <button type="button" aria-label={`Photo précédente de ${listing.organization_name}`} onClick={() => moveImage(-1)} className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#082F56] shadow-sm backdrop-blur hover:bg-white"><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
            <button type="button" aria-label={`Photo suivante de ${listing.organization_name}`} onClick={() => moveImage(1)} className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#082F56] shadow-sm backdrop-blur hover:bg-white"><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
            <div className="absolute bottom-3 left-0 right-0 flex justify-center gap-1.5">
              {images.map((_, index) => <button key={index} type="button" aria-label={`Afficher la photo ${index + 1}`} aria-current={activeImage === index ? 'true' : undefined} onClick={() => setActiveImage(index)} className={`h-2 rounded-full shadow-sm transition-all ${activeImage === index ? 'w-5 bg-white' : 'w-2 bg-white/65'}`} />)}
            </div>
          </>
        ) : null}
        <span className="absolute left-3 top-3 rounded-full bg-[#FFF8EB]/95 px-2.5 py-1 text-[11px] font-semibold text-[#24485A] shadow-sm">{listing.stores.length} magasin{listing.stores.length > 1 ? 's' : ''}</span>
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h2 className="truncate font-display text-xl font-semibold text-[#1D2D32]">{listing.organization_name}</h2>
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {listing.stores.slice(0, 3).map((store) => <li key={store.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[#E9E4D9] px-2.5 py-1 text-xs text-[#455A5E]"><MapPin className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="truncate">{store.name}</span></li>)}
          {listing.stores.length > 3 ? <li className="rounded-full bg-[#E9E4D9] px-2.5 py-1 text-xs text-[#455A5E]">+{listing.stores.length - 3}</li> : null}
        </ul>
        <a href={`#/shop/${encodeURIComponent(listing.slug)}`} className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#082F56] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#061F3A]">Découvrir la boutique <ChevronRight className="h-4 w-4" aria-hidden="true" /></a>
      </div>
    </article>
  );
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
  const [cartIdentity, setCartIdentity] = useState('');
  const cartIdentityRef = useRef('');
  const [loadedCartKey, setLoadedCartKey] = useState('');
  const cartKey = `pos.public-cart:${slug || 'directory'}:${cartIdentity || 'unresolved'}`;
  const invoiceKey = `pos.public-invoice:${slug || 'directory'}:${cartIdentity || 'unresolved'}`;
  const [cart, setCart] = useState<CartLine[]>([]);
  const [requiresInvoice, setRequiresInvoice] = useState(false);
  const [cardAddQtyDrafts, setCardAddQtyDrafts] = useState<Record<string, string>>({});
  const [cartQtyDrafts, setCartQtyDrafts] = useState<Record<string, string>>({});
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
  const [cartOpen, setCartOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sort, setSort] = useState<'default' | 'price-asc' | 'price-desc' | 'name'>('default');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [confirmation, setConfirmation] = useState<{ orderNumber: string; totalMinor: number; taxMinor: number; requiresInvoice: boolean; currency: string; trackingToken: string; deliveryOtp: string } | null>(null);
  const idempotencyKeyRef = useRef(crypto.randomUUID());
  const trackingTokenRef = useRef(`trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`);
  const idempotencySignatureRef = useRef('');

  useEffect(() => {
    let active = true;
    const applyCartIdentity = (userId?: string) => {
      const nextIdentity = userId ? `user:${userId}` : getGuestCartScope();
      if (cartIdentityRef.current !== nextIdentity) {
        cartIdentityRef.current = nextIdentity;
        setCartIdentity(nextIdentity);
        setLoadedCartKey('');
        setCart([]);
        setRequiresInvoice(false);
        idempotencyKeyRef.current = crypto.randomUUID();
        trackingTokenRef.current = `trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`;
        idempotencySignatureRef.current = '';
        setCartQtyDrafts({});
        setCustomerPhone('');
        setWilaya('');
        setCommune('');
        setAddressLine('');
        setLandmark('');
        setConfirmation(null);
        setError('');
        setCartOpen(false);
      }
    };
    if (!supabaseConfigured) {
      applyCartIdentity();
      setListings([]);
      setStorefront(null);
      setLoading(false);
      setError('');
      return () => { active = false; };
    }
    setLoading(true);
    setError('');

    const applyStorefrontPayload = (result: StorefrontPayload | null) => {
      if (!active) return;
      if (!result) {
        setError('Cette boutique est introuvable ou indisponible.');
      } else {
        setStorefront(result);
        setSelectedStore((current) =>
          current && result.stores.some((store) => store.id === current)
            ? current
            : (result.stores[0]?.id || ''),
        );
        setWilaya((current) => current || result.delivery_zones[0]?.regions[0] || '');
        if (
          result.organization.shop_brand?.logo_url &&
          !isFounderBrandedShopName(result.organization.shop_brand.shop_name || result.organization.name)
        ) {
          prefetchImageAsset(resolveAssetUrl(result.organization.shop_brand.logo_url));
        }
      }
      setLoading(false);
    };

    if (slug) {
      void fetchWithSwr<StorefrontPayload | null>(
        `storefront:${slug}`,
        async () => {
          const { data, error: rpcError } = await supabase.rpc('pos_get_public_storefront', { p_slug: slug });
          if (rpcError) throw new Error(rpcError.message);
          return (data || null) as unknown as StorefrontPayload | null;
        },
        {
          onCached: (cachedResult) => applyStorefrontPayload(cachedResult),
          onFresh: (freshResult) => applyStorefrontPayload(freshResult),
        },
        { freshTtlMs: 30_000 },
      ).catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Chargement de la boutique impossible.');
        setLoading(false);
      });
    } else {
      void fetchWithSwr<PublicListing[]>(
        'directory',
        async () => {
          const { data, error: rpcError } = await supabase.rpc('pos_list_public_storefronts');
          if (rpcError) throw new Error(rpcError.message);
          return (data || []) as unknown as PublicListing[];
        },
        {
          onCached: (cachedListings) => {
            if (!active) return;
            setListings(cachedListings);
            setLoading(false);
          },
          onFresh: (freshListings) => {
            if (!active) return;
            setListings(freshListings);
            setLoading(false);
          },
        },
        { freshTtlMs: 30_000 },
      ).catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Chargement des boutiques impossible.');
        setLoading(false);
      });
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      applyCartIdentity(data.session?.user.id);
      setEmail(data.session?.user.email || '');
      setCustomerName(typeof data.session?.user.user_metadata?.full_name === 'string' ? data.session.user.user_metadata.full_name : '');
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      applyCartIdentity(session?.user.id);
      setEmail(session?.user.email || '');
      setCustomerName(typeof session?.user.user_metadata?.full_name === 'string' ? session?.user.user_metadata.full_name : '');
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, [slug]);

  useEffect(() => {
    if (!cartIdentity) return;
    if (slug) {
      setCart(readCart(cartKey));
      try {
        setRequiresInvoice(localStorage.getItem(invoiceKey) === 'true');
      } catch {
        setRequiresInvoice(false);
      }
    } else {
      setCart([]);
      setRequiresInvoice(false);
    }
    setLoadedCartKey(cartKey);
  }, [cartIdentity, cartKey, invoiceKey, slug]);

  useEffect(() => {
    if (slug && loadedCartKey === cartKey) localStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey, loadedCartKey, slug]);

  useEffect(() => {
    if (slug && loadedCartKey === cartKey) localStorage.setItem(invoiceKey, requiresInvoice ? 'true' : 'false');
  }, [requiresInvoice, invoiceKey, loadedCartKey, slug]);

  useEffect(() => {
    if (!cartOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setCartOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onKeyDown); };
  }, [cartOpen]);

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
    }).sort((left, right) =>
      sort === 'price-asc' ? left.unit_price_minor - right.unit_price_minor
      : sort === 'price-desc' ? right.unit_price_minor - left.unit_price_minor
      : sort === 'name' ? left.name.localeCompare(right.name, 'fr')
      : 0);
  }, [storefront, search, selectedCategory, availabilityFilter, selectedStore, sort]);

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
  const pricing = useMemo(
    () =>
      computeStorefrontCartPricing({
        items: cartItems.map((line) => ({
          productId: line.product.id,
          unitPriceMinor: line.product.unit_price_minor,
          quantity: line.quantity,
          taxBps: line.product.tax_bps,
        })),
        shippingMinor,
        requiresInvoice,
      }),
    [cartItems, shippingMinor, requiresInvoice],
  );
  const totalMinor = pricing.totalMinor;

  function isProductAvailable(product: PublicProduct): boolean {
    if (selectedStore && product.availability_by_store) {
      return product.availability_by_store[selectedStore] === true;
    }
    return product.is_available === true;
  }

  function isProductOrderBlocked(product: PublicProduct): boolean {
    return !isProductAvailable(product);
  }

  function addToCart(product: PublicProduct, qtyToAdd = 1) {
    if (loadedCartKey !== cartKey || isProductOrderBlocked(product)) return;
    setCart((current) => addQuantityToCart(current, product.id, qtyToAdd));
    setCartQtyDrafts((prev) => {
      if (!(product.id in prev)) return prev;
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    setConfirmation(null);
  }

  function updateQuantity(product: PublicProduct, quantity: number) {
    if (loadedCartKey !== cartKey || (quantity > 0 && isProductOrderBlocked(product))) return;
    setCart((current) => setCartLineQuantity(current, product.id, quantity));
    setCartQtyDrafts((prev) => {
      if (!(product.id in prev)) return prev;
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
  }

  function handleCartQtyDraftChange(product: PublicProduct, rawValue: string) {
    if (loadedCartKey !== cartKey) return;
    setCartQtyDrafts((prev) => ({ ...prev, [product.id]: rawValue }));
    const parsed = parseBulkQuantityInput(rawValue);
    if (parsed !== null && !isProductOrderBlocked(product)) {
      setCart((current) => setCartLineQuantity(current, product.id, parsed));
    }
  }

  function commitCartQtyDraft(product: PublicProduct, currentQty: number) {
    const rawValue = cartQtyDrafts[product.id];
    if (rawValue === undefined) return;
    const trimmed = rawValue.trim();
    if (trimmed === '0') {
      updateQuantity(product, 0);
      return;
    }
    const parsed = parseBulkQuantityInput(trimmed);
    if (parsed !== null) {
      updateQuantity(product, parsed);
      return;
    }
    setCartQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    if (currentQty <= 0) updateQuantity(product, 0);
  }

  async function placeOrder(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (loadedCartKey !== cartKey || !cartIdentity) {
      setError('Chargement du panier de ce compte en cours. Réessayez dans un instant.');
      return;
    }
    const checkoutIdentity = cartIdentity;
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
      requiresInvoice,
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
          requires_invoice: requiresInvoice,
          items: cartItems.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
        },
      });
      if (cartIdentityRef.current !== checkoutIdentity) return;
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
        const result = data as unknown as { order_number: string; total_minor: number; tax_minor?: number; requires_invoice?: boolean; currency: string; tracking_token: string; delivery_otp: string };
        if (result.tracking_token !== trackingTokenRef.current || !/^\d{4}$/.test(result.delivery_otp || '')) {
          throw new Error('Le jeton de suivi sécurisé n’a pas été retourné. La commande peut avoir été enregistrée ; consultez votre espace client avant toute nouvelle tentative.');
        }
        setConfirmation({
          orderNumber: result.order_number,
          totalMinor: result.total_minor,
          taxMinor: Number(result.tax_minor ?? 0),
          requiresInvoice: Boolean(result.requires_invoice ?? requiresInvoice),
          currency: result.currency,
          trackingToken: result.tracking_token,
          deliveryOtp: result.delivery_otp,
        });
        if (slug) invalidateCacheKey(`storefront:${slug}`);
        invalidateCacheKey('directory');
        setCart([]);
        setCartQtyDrafts({});
        setCartOpen(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        idempotencyKeyRef.current = crypto.randomUUID();
        trackingTokenRef.current = `trk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`;
        idempotencySignatureRef.current = '';
      }
    } catch (cause) {
      if (cartIdentityRef.current === checkoutIdentity) {
        setError(cause instanceof Error ? cause.message : 'La commande n’a pas pu être confirmée. Vérifiez votre espace client avant de réessayer.');
      }
    } finally {
      setCheckoutBusy(false);
    }
  }

  const totalCartUnits = cartItems.reduce((sum, line) => sum + line.quantity, 0);
  const brand = storefront?.organization.shop_brand;
  const shopTitle = brand?.header_title || brand?.shop_name || storefront?.organization.name || '';
  const currency = storefront?.organization.currency || 'DZD';
  const freeThreshold = deliveryZone?.free_threshold_minor ?? null;
  const freeShippingProgress = freeThreshold && freeThreshold > 0 ? Math.min(100, Math.round((subtotalMinor / freeThreshold) * 100)) : 0;
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const product of storefront?.products || []) {
      const key = product.category || 'Sans catégorie';
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [storefront]);
  const inputClass = 'min-h-[46px] w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-[#1D2420] placeholder:text-stone-400 transition-colors focus:border-[#082F56] focus:outline-none focus:ring-2 focus:ring-[#082F56]/20';

  function openCart() {
    setCartOpen(true);
    requestAnimationFrame(() => document.getElementById('public-checkout-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async function copyToken(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch { /* Clipboard may be unavailable; the token stays visible and selectable. */ }
  }

  return (
    <main className={`pos-storefront-shell ${slug ? "pos-shop-page" : "pos-directory-page"} min-h-screen bg-[#F9F7F2] pb-24 text-[#1D2420] lg:pb-0`} style={{ backgroundImage: `linear-gradient(rgba(249,247,242,.66), rgba(249,247,242,.78)), url(${coastalBackdrop})`, backgroundSize: "cover", backgroundPosition: "center top", backgroundAttachment: "fixed" }}>
      <a href="#catalogue" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:shadow-lg">Aller au catalogue</a>
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
          <a href="#/" className="inline-flex min-w-0 shrink-0 items-center gap-2" aria-label="Accueil boutiques">
            <BrandLogo alt="Brico Yaïci" className="h-9 w-auto max-w-[150px] object-contain" />
          </a>
          <nav aria-label="Navigation principale" className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={() => setTutorialOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-100 sm:px-3">
              <BookOpen className="h-[18px] w-[18px] text-[#082F56]" aria-hidden="true" />
              <span className="hidden min-[420px]:inline">Guide</span>
            </button>
            <button type="button" onClick={onOpenAccount} title={email || 'Mon compte'}
              className="inline-flex min-h-[44px] max-w-[130px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold text-[#082F56] transition-colors hover:bg-stone-100 sm:max-w-[220px] sm:px-3">
              <UserRound className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="truncate">{email || 'Mon compte'}</span>
            </button>
            {slug && storefront ? (
              <button type="button" onClick={openCart} aria-label={`Panier, ${totalCartUnits} article${totalCartUnits > 1 ? 's' : ''}`}
                className="relative inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#082F56] text-white transition-colors hover:bg-[#061F3A]">
                <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                {totalCartUnits > 0 ? (
                  <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF8500] px-1 text-[11px] font-bold tabular-nums text-[#061F3A] ring-2 ring-white">{totalCartUnits}</span>
                ) : null}
              </button>
            ) : null}
            <button type="button" onClick={onOpenStaff}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-stone-300 px-2.5 sm:px-3.5 text-xs sm:text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-100 whitespace-nowrap">
              <span className="sm:hidden">Établissement</span>
              <span className="hidden sm:inline">Espace établissement</span>
            </button>
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-3.5 py-5 sm:px-6 sm:py-8">
        {slug && storefront ? (
          <>
            <section className="pos-shop-hero grid grid-cols-1 items-stretch gap-6 sm:gap-8 lg:grid-cols-12">
              <div className="flex flex-col justify-between rounded-2xl border border-[#E2DDD0] bg-[#F3EFE5] p-5 sm:p-8 lg:col-span-6 lg:p-10">
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <BrandLogo
                      logoUrl={brand?.logo_url}
                      forceFounder={isFounderBrandedShopName(brand?.shop_name || storefront.organization.name)}
                      variant="icon"
                      alt={`Logo ${brand?.shop_name || storefront.organization.name}`}
                      className="h-10 w-10 shrink-0 rounded-xl border border-[#D7D1C3] bg-white object-contain p-1"
                    />
                    <div>
                      <p className="text-xs font-semibold text-[#1D2420]">{brand?.shop_name || storefront.organization.name}</p>
                      <p className="text-xs font-medium tracking-wide text-[#082F56]">
                        {storefront.stores.find((store) => store.id === selectedStore)?.name || storefront.stores[0]?.name || storefront.organization.name}
                        {brand?.wilaya || brand?.commune ? ` · ${[brand.wilaya, brand.commune].filter(Boolean).join(' · ')}` : ''}
                        {' · Paiement à la livraison'}
                      </p>
                    </div>
                  </div>
                  <h1 className="font-display text-2xl font-semibold leading-tight text-[#1D2420] [text-wrap:balance] sm:text-4xl">
                    {brand?.header_title || shopTitle}
                  </h1>
                  <p className="max-w-xl text-sm leading-relaxed text-[#4E5A53] sm:text-base">
                    {brand?.header_subtitle || brand?.tagline || 'Découvrez notre catalogue et commandez en ligne avec paiement à la livraison ou retrait selon les services disponibles.'}
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center gap-3 sm:mt-8 sm:gap-4">
                  <a href="#catalogue" className="inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl bg-[#082F56] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#061F3A]">
                    Parcourir le catalogue
                  </a>
                  <span className="text-xs text-[#5B6760]">Livraison 24–48 h · Espèces à la réception (COD)</span>
                </div>
              </div>
              <div className="min-h-[200px] overflow-hidden rounded-2xl border border-[#E2DDD0] sm:min-h-[260px] lg:col-span-6">
                <img
                  src={resolveAssetUrl('/src/assets/images/hero_workshop_watercolor_1797010463302.jpg') || ''}
                  alt="Illustration de la boutique et de son atelier"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
            </section>

            {confirmation ? (
              <section role="status" className="mt-6 overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
                <div className="flex items-center gap-3 bg-emerald-50 px-5 py-4 sm:px-6">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" aria-hidden="true" /></span>
                  <div>
                    <h2 className="font-display text-xl font-semibold text-emerald-950">Commande enregistrée</h2>
                    <p className="text-sm text-emerald-800">Référence <strong className="tabular-nums">{confirmation.orderNumber}</strong></p>
                  </div>
                </div>
                <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                  <div className="rounded-xl border border-stone-200 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">À régler à la livraison</p>
                    <p className="font-display mt-1 text-3xl font-semibold tabular-nums text-[#082F56]">{money(confirmation.totalMinor, confirmation.currency)}</p>
                    {confirmation.requiresInvoice ? (
                      <p className="mt-1 text-xs text-stone-600 tabular-nums">
                        Facture demandée · TVA incluse : {money(confirmation.taxMinor, confirmation.currency)}
                      </p>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-[#FF8500]/40 bg-[#FFF6EA] p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#B85D00]">Code OTP pour le livreur</p>
                    <code className="mt-1 block text-3xl font-bold tracking-[0.3em] text-[#061F3A]">{confirmation.deliveryOtp}</code>
                    <p className="mt-1 text-xs text-stone-600">Gardez ce code confidentiel jusqu’à la remise de la commande.</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 p-4 sm:col-span-2">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-semibold text-stone-700">Jeton privé de suivi — conservez-le</p>
                      <button type="button" onClick={() => void copyToken(confirmation.trackingToken)} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-stone-300 px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50">
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                        {copied ? 'Copié' : 'Copier'}
                      </button>
                    </div>
                    <code className="mt-2 block select-all break-all rounded-lg bg-stone-50 p-2.5 text-xs text-stone-800">{confirmation.trackingToken}</code>
                    <p className="mt-2 text-xs text-stone-500">Ce jeton n’est affiché qu’à la confirmation. Le serveur ne conserve que son empreinte SHA-256.</p>
                  </div>
                </div>
                <div className="border-t border-stone-100 px-5 py-4 sm:px-6">
                  <button type="button" onClick={onOpenAccount} className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#082F56] px-5 text-sm font-semibold text-white hover:bg-[#061F3A]">Suivre ma commande <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
                </div>
              </section>
            ) : null}

            {storefront.products.some((product) => product.is_demo) && !storefront.organization.demo_checkout_enabled ? (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                Catalogue de démonstration : les produits sont visibles, mais la validation des commandes de test est désactivée par l’établissement.
              </p>
            ) : null}

            <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8">
              <section id="catalogue" className="min-w-0 scroll-mt-24" aria-labelledby="catalogue-title">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 id="catalogue-title" className="font-display text-2xl font-semibold">Catalogue</h2>
                    <p className="text-sm text-stone-500" aria-live="polite">{products.length} produit{products.length > 1 ? 's' : ''}{storefront.stores.length === 1 && storefront.stores[0] ? ` · ${storefront.stores[0].name}` : ''}</p>
                  </div>
                  <div className="relative w-full sm:max-w-sm">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" aria-hidden="true" />
                    <input type="search" aria-label="Rechercher un produit" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher un produit, une référence…"
                      className={`${inputClass} pl-10`} />
                  </div>
                </div>

                <div role="group" aria-label="Filtrer par catégorie" className="no-scrollbar -mx-3.5 mt-4 flex gap-2 overflow-x-auto px-3.5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
                  {categories.map((category) => {
                    const active = selectedCategory === category;
                    return (
                      <button key={category} type="button" aria-pressed={active} onClick={() => setSelectedCategory(category)}
                        className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors ${active ? 'border-[#082F56] bg-[#082F56] text-white' : 'border-stone-300 bg-white text-stone-700 hover:border-[#082F56]/50'}`}>
                        {category}
                        {category !== 'Tous' ? <span className={`text-xs tabular-nums ${active ? 'text-blue-200' : 'text-stone-400'}`}>{categoryCounts[category]}</span> : null}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <select aria-label="Filtrer par disponibilité" value={availabilityFilter} onChange={(event) => setAvailabilityFilter(event.target.value as typeof availabilityFilter)} className={inputClass}>
                    <option value="all">Toutes les disponibilités</option>
                    <option value="available">Disponibles</option>
                    <option value="unavailable">Indisponibles / rupture</option>
                  </select>
                  <select aria-label="Trier les produits" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className={inputClass}>
                    <option value="default">Tri par défaut</option>
                    <option value="price-asc">Prix croissant</option>
                    <option value="price-desc">Prix décroissant</option>
                    <option value="name">Nom (A → Z)</option>
                  </select>
                  {storefront.stores.length > 1 ? (
                    <label className="relative block">
                      <span className="sr-only">Magasin de retrait et de stock</span>
                      <Store className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" aria-hidden="true" />
                      <select value={selectedStore} onChange={(event) => setSelectedStore(event.target.value)} className={`${inputClass} pl-10`}>
                        {storefront.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
                  {products.map((product) => {
                    const inCartQty = cart.find((line) => line.productId === product.id)?.quantity ?? 0;
                    const outOfStock = isProductOrderBlocked(product);
                    const hasImage = Boolean(product.metadata?.image_url) && !brokenImages[product.id];
                    return (
                      <article key={product.id} className="pos-shop-product-card group flex min-w-0 flex-col overflow-hidden rounded-lg border border-stone-200 bg-white transition-shadow hover:shadow-md hover:shadow-stone-900/10">
                        <div className="relative aspect-square w-full overflow-hidden bg-gradient-to-br from-[#EFECE4] to-[#E4DFD2]">
                          {hasImage ? (
                            <img src={product.metadata?.image_url} alt={product.name} loading="lazy" decoding="async" referrerPolicy="no-referrer"
                              onError={() => setBrokenImages((prev) => ({ ...prev, [product.id]: true }))}
                              className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${outOfStock ? 'opacity-50 grayscale' : ''}`} />
                          ) : (
                            <div aria-hidden="true" className="font-display flex h-full w-full items-center justify-center text-5xl font-semibold text-[#082F56]/30">{product.name.slice(0, 1).toUpperCase()}</div>
                          )}
                          {outOfStock ? (
                            <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-stone-900/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm"><PackageX className="h-3 w-3" aria-hidden="true" />Rupture</span>
                          ) : inCartQty > 0 ? (
                            <span className="absolute left-2.5 top-2.5 inline-flex rounded-full bg-[#FF8500] px-2.5 py-1 text-[11px] font-bold tabular-nums text-[#061F3A]">{inCartQty} dans le panier</span>
                          ) : null}
                        </div>
                        <div className="flex flex-1 flex-col p-2.5 sm:p-3">
                          {product.category ? <p className="truncate text-[11px] font-semibold uppercase tracking-wide text-[#B85D00]">{product.category}</p> : null}
                          <h3 className="mt-1 line-clamp-2 min-h-[2.4rem] text-[13px] font-medium leading-snug sm:text-sm">{product.name}</h3>
                          <p className="mt-0.5 truncate text-xs text-stone-400">Réf. {product.sku}</p>
                          <p className="font-display mt-2 text-lg font-bold tabular-nums text-[#082F56] sm:text-xl">{money(product.unit_price_minor, currency)}</p>
                          <div className="mt-2">
                            {inCartQty > 0 && !outOfStock ? (
                              <div className="flex min-h-[44px] items-center justify-between rounded-xl border border-[#082F56] bg-white">
                                <button type="button" aria-label={`Diminuer ${product.name}`} onClick={() => updateQuantity(product, inCartQty - 1)} className="flex h-11 w-10 shrink-0 items-center justify-center rounded-l-xl text-[#082F56] hover:bg-stone-100"><Minus className="h-4 w-4" aria-hidden="true" /></button>
                                <input
                                  type="number"
                                  min={0}
                                  max={MAX_CART_QUANTITY}
                                  step={1}
                                  inputMode="numeric"
                                  aria-label={`Quantité dans le panier pour ${product.name}`}
                                  value={cartQtyDrafts[product.id] ?? String(inCartQty)}
                                  onChange={(event) => handleCartQtyDraftChange(product, event.target.value)}
                                  onBlur={() => commitCartQtyDraft(product, inCartQty)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault();
                                      commitCartQtyDraft(product, inCartQty);
                                      (event.currentTarget as HTMLInputElement).blur();
                                    }
                                  }}
                                  className="h-10 w-full min-w-0 bg-transparent px-1 text-center text-sm font-bold tabular-nums text-[#1D2420] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                />
                                <button type="button" aria-label={`Ajouter un ${product.name}`} onClick={() => addToCart(product, 1)} className="flex h-11 w-10 shrink-0 items-center justify-center rounded-r-xl text-[#082F56] hover:bg-stone-100"><Plus className="h-4 w-4" aria-hidden="true" /></button>
                              </div>
                            ) : outOfStock ? (
                              <button type="button" disabled
                                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-stone-200 px-2 text-xs font-bold text-stone-500 cursor-not-allowed sm:text-sm">
                                Indisponible
                              </button>
                            ) : (
                              <div className="flex items-stretch gap-1.5">
                                <input
                                  type="number"
                                  min={1}
                                  max={MAX_CART_QUANTITY}
                                  step={1}
                                  inputMode="numeric"
                                  aria-label={`Quantité à ajouter pour ${product.name}`}
                                  value={cardAddQtyDrafts[product.id] ?? '1'}
                                  onChange={(event) => setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: event.target.value }))}
                                  onBlur={() => {
                                    const parsed = parseBulkQuantityInput(cardAddQtyDrafts[product.id] ?? '1');
                                    setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: String(parsed ?? 1) }));
                                  }}
                                  className="min-h-[40px] w-16 shrink-0 rounded-lg border border-stone-300 bg-white px-1.5 text-center text-xs font-semibold tabular-nums text-[#1D2420] focus:border-[#082F56] focus:outline-none focus:ring-2 focus:ring-[#082F56]/20 sm:w-[70px] sm:text-sm"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const parsed = parseBulkQuantityInput(cardAddQtyDrafts[product.id] ?? '1') ?? 1;
                                    addToCart(product, parsed);
                                    setCardAddQtyDrafts((prev) => ({ ...prev, [product.id]: '1' }));
                                  }}
                                  className="inline-flex min-h-[40px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#FF8500] px-2 text-xs font-bold text-[#061F3A] transition-colors hover:bg-[#E97800] sm:text-sm"
                                >
                                  <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span className="truncate">Ajouter</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                  {loading ? Array.from({ length: 8 }, (_, index) => (
                    <div key={`skeleton-${index}`} aria-hidden="true" className="animate-pulse overflow-hidden rounded-2xl border border-stone-200 bg-white">
                      <div className="aspect-square bg-stone-200" /><div className="space-y-2 p-4"><div className="h-3 w-1/3 rounded bg-stone-200" /><div className="h-4 w-4/5 rounded bg-stone-200" /><div className="h-6 w-1/2 rounded bg-stone-200" /><div className="h-11 rounded-xl bg-stone-200" /></div>
                    </div>
                  )) : null}
                </div>
                {!products.length && !loading ? (
                  <div className="mt-6 rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center">
                    <PackageX className="mx-auto h-9 w-9 text-stone-300" aria-hidden="true" />
                    <p className="mt-3 text-sm text-stone-600">{(storefront?.products || []).length === 0 ? 'Cette boutique est active. Son catalogue sera bientôt disponible.' : 'Aucun produit ne correspond aux filtres sélectionnés.'}</p>
                    {(storefront?.products || []).length > 0 ? (
                      <button type="button" onClick={() => { setSearch(''); setSelectedCategory('Tous'); setAvailabilityFilter('all'); }} className="mt-3 text-sm font-semibold text-[#082F56] underline underline-offset-4">Réinitialiser les filtres</button>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {cartOpen ? <div aria-hidden="true" onClick={() => setCartOpen(false)} className="fixed inset-0 z-40 bg-stone-900/50 lg:hidden" /> : null}
              <aside id="public-checkout-panel" aria-label="Panier et commande"
                className={`${cartOpen ? 'fixed inset-x-0 bottom-0 top-10 z-50 flex flex-col overflow-y-auto rounded-t-3xl bg-white shadow-2xl' : 'hidden'} lg:sticky lg:top-24 lg:z-auto lg:flex lg:h-fit lg:max-h-[calc(100vh-7rem)] lg:flex-col lg:overflow-y-auto lg:rounded-2xl lg:border lg:border-stone-200 lg:shadow-sm`}>
                <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-100 bg-white px-4 py-3.5 sm:px-5">
                  <h2 className="font-display text-xl font-semibold">Votre panier <span className="text-base font-normal text-stone-400">({totalCartUnits})</span></h2>
                  <button type="button" onClick={() => setCartOpen(false)} aria-label="Fermer le panier" className="flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 lg:hidden"><X className="h-5 w-5" aria-hidden="true" /></button>
                </div>
                <div className="p-4 sm:p-5">
                  {cartItems.length ? (
                    <ul className="divide-y divide-stone-100">
                      {cartItems.map((line) => {
                        const canIncrement = !isProductOrderBlocked(line.product);
                        const thumb = line.product.metadata?.image_url && !brokenImages[line.product.id] ? line.product.metadata.image_url : '';
                        const linePricing = pricing.lines.find((item) => item.productId === line.product.id);
                        const lineSubtotalMinor = linePricing?.lineSubtotalMinor ?? Math.round(line.product.unit_price_minor * line.quantity);
                        const lineTaxMinor = linePricing?.lineTaxMinor ?? 0;
                        return (
                          <li key={line.product.id} className="flex gap-3 py-3 first:pt-0">
                            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-[#EFECE4]">
                              {thumb ? <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <div aria-hidden="true" className="font-display flex h-full items-center justify-center text-xl font-semibold text-[#082F56]/40">{line.product.name.slice(0, 1).toUpperCase()}</div>}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="line-clamp-2 text-sm font-semibold leading-snug">{line.product.name}</p>
                                  <p className="mt-0.5 text-xs text-stone-600 tabular-nums">
                                    Prix unitaire : <span className="font-semibold text-[#1D2420]">{money(line.product.unit_price_minor, currency)}</span>
                                    {line.product.unit ? ` / ${line.product.unit}` : ''}
                                    {requiresInvoice && line.product.tax_bps > 0 ? ` · TVA ${formatTaxRatePercent(line.product.tax_bps)}` : ''}
                                  </p>
                                </div>
                                <button type="button" aria-label={`Retirer ${line.product.name}`} onClick={() => updateQuantity(line.product, 0)} className="-mr-1.5 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-2">
                                <div className="inline-flex items-center rounded-lg border border-stone-300 bg-white">
                                  <button type="button" aria-label={`Diminuer ${line.product.name}`} onClick={() => updateQuantity(line.product, line.quantity - 1)} className="flex h-9 w-8 items-center justify-center hover:bg-stone-100"><Minus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                                  <input
                                    type="number"
                                    min={0}
                                    max={MAX_CART_QUANTITY}
                                    step={1}
                                    inputMode="numeric"
                                    aria-label={`Quantité panier pour ${line.product.name}`}
                                    value={cartQtyDrafts[line.product.id] ?? String(line.quantity)}
                                    onChange={(event) => handleCartQtyDraftChange(line.product, event.target.value)}
                                    onBlur={() => commitCartQtyDraft(line.product, line.quantity)}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        commitCartQtyDraft(line.product, line.quantity);
                                        (event.currentTarget as HTMLInputElement).blur();
                                      }
                                    }}
                                    className="h-9 w-16 border-x border-stone-200 bg-transparent px-1 text-center text-sm font-semibold tabular-nums text-[#1D2420] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                  />
                                  <button type="button" aria-label={`Augmenter ${line.product.name}`} disabled={!canIncrement} onClick={() => updateQuantity(line.product, line.quantity + 1)} className="flex h-9 w-8 items-center justify-center hover:bg-stone-100 disabled:opacity-40"><Plus className="h-3.5 w-3.5" aria-hidden="true" /></button>
                                </div>
                                <div className="text-right tabular-nums">
                                  <span className="block text-sm font-bold text-[#082F56]">{money(lineSubtotalMinor, currency)}</span>
                                  {requiresInvoice && lineTaxMinor > 0 ? (
                                    <span className="block text-[11px] text-stone-500">+ TVA {money(lineTaxMinor, currency)}</span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="py-8 text-center">
                      <ShoppingBag className="mx-auto h-10 w-10 text-stone-300" aria-hidden="true" />
                      <p className="mt-3 text-sm text-stone-500">Votre panier est vide.</p>
                      <button type="button" onClick={() => setCartOpen(false)} className="mt-3 text-sm font-semibold text-[#082F56] underline underline-offset-4 lg:hidden">Continuer mes achats</button>
                    </div>
                  )}

                  {cartItems.length ? (
                    <form onSubmit={(event) => void placeOrder(event)} className="mt-5 space-y-3.5 border-t border-stone-100 pt-5">
                      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-500"><Truck className="h-4 w-4" aria-hidden="true" />Livraison à domicile · paiement à la livraison</p>
                      <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Nom complet</span>
                        <input required autoComplete="name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Prénom et nom" className={inputClass} /></label>
                      <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Téléphone</span>
                        <input required type="tel" inputMode="tel" autoComplete="tel" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="05 55 12 34 56" className={inputClass} /></label>
                      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                        <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Wilaya</span>
                          <select required autoComplete="address-level1" value={wilaya} onChange={(event) => setWilaya(event.target.value)} className={inputClass}>
                            <option value="">Choisir…</option>
                            {Array.from(new Set(storefront.delivery_zones.map((zone) => zone.regions[0]).filter(Boolean))).sort().map((region) => <option key={region} value={region}>{region}</option>)}
                          </select></label>
                        <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Commune</span>
                          <input required autoComplete="address-level2" value={commune} onChange={(event) => setCommune(event.target.value)} placeholder="Commune" className={inputClass} /></label>
                      </div>
                      <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Adresse complète</span>
                        <textarea required autoComplete="street-address" value={addressLine} onChange={(event) => setAddressLine(event.target.value)} placeholder="N°, rue, quartier…" rows={2} className={inputClass} /></label>
                      <label className="block"><span className="mb-1 block text-xs font-semibold text-stone-600">Repère <span className="font-normal text-stone-400">(facultatif)</span></span>
                        <input value={landmark} onChange={(event) => setLandmark(event.target.value)} placeholder="Près de la pharmacie…" className={inputClass} /></label>

                      <label htmlFor="public-requires-invoice" className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 bg-[#F9F7F2] p-3.5 transition-colors hover:border-[#082F56]/40">
                        <input
                          id="public-requires-invoice"
                          type="checkbox"
                          checked={requiresInvoice}
                          onChange={(event) => setRequiresInvoice(event.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded border-stone-300 text-[#082F56] focus:ring-[#082F56]"
                        />
                        <span className="min-w-0 flex-1 text-xs leading-relaxed">
                          <span className="block text-sm font-semibold text-[#1D2420]">
                            Demander une facture <span className="font-normal text-stone-500">(ajouter la TVA)</span>
                          </span>
                          <span className="mt-0.5 block text-stone-600 tabular-nums">
                            {requiresInvoice
                              ? `TVA ajoutée au total : + ${money(pricing.taxMinor, currency)}`
                              : `Facultatif — sans facture, aucune TVA n’est ajoutée (${money(pricing.estimatedTaxMinor, currency)} si facturé)`}
                          </span>
                        </span>
                      </label>

                      <div className="space-y-2 rounded-2xl bg-[#F9F7F2] p-4 text-sm tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-stone-600">Sous-total{requiresInvoice ? ' HT' : ''}</span>
                          <span className="font-medium">{money(pricing.subtotalMinor, currency)}</span>
                        </div>
                        {requiresInvoice ? (
                          pricing.vatBreakdown.length > 0 ? (
                            pricing.vatBreakdown.map((vat) => (
                              <div key={vat.taxBps} className="flex justify-between text-[#082F56]">
                                <span>TVA ({vat.rateLabel})</span>
                                <span className="font-semibold">+ {money(vat.taxMinor, currency)}</span>
                              </div>
                            ))
                          ) : (
                            <div className="flex justify-between text-stone-600">
                              <span>TVA (Facture)</span>
                              <span className="font-medium">{money(pricing.taxMinor, currency)}</span>
                            </div>
                          )
                        ) : null}
                        <div className="flex justify-between"><span className="text-stone-600">Livraison{deliveryZone ? ` · ${deliveryZone.name}` : ''}</span><span className="font-medium">{deliveryZone ? (shippingMinor === 0 ? 'Gratuite' : money(shippingMinor, currency)) : 'Indisponible'}</span></div>
                        {deliveryZone?.estimated_delay_label ? <p className="text-xs text-stone-500">Délai estimé : {deliveryZone.estimated_delay_label}</p> : null}
                        {freeThreshold !== null && shippingMinor > 0 ? (
                          <div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-stone-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={freeShippingProgress} aria-label="Progression vers la livraison gratuite"><div className="h-full rounded-full bg-[#FF8500] transition-all" style={{ width: `${freeShippingProgress}%` }} /></div>
                            <p className="mt-1.5 text-xs text-stone-500">Plus que {money(Math.max(0, freeThreshold - subtotalMinor), currency)} pour la livraison gratuite.</p>
                          </div>
                        ) : null}
                        {minimumOrderNotMet && deliveryZone ? (
                          <p role="alert" className="text-xs font-medium text-red-700">Commande minimum pour cette zone : {money(deliveryZone.min_order_minor, currency)}.</p>
                        ) : null}
                        <div className="flex items-baseline justify-between border-t border-stone-200 pt-3"><span className="font-semibold">Total{requiresInvoice ? ' TTC' : ''} à payer</span><span className="font-display text-2xl font-semibold text-[#082F56]">{money(pricing.totalMinor, currency)}</span></div>
                      </div>
                      {!email ? <p className="text-xs text-amber-800">Connexion client requise pour valider la commande.</p> : <p className="break-words text-xs text-stone-500">Connecté : {email}</p>}
                      <button type="submit" disabled={checkoutBusy || !deliveryZone || minimumOrderNotMet}
                        className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#FF8500] px-4 py-3 text-base font-bold text-[#061F3A] shadow-sm transition-colors hover:bg-[#E97800] disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-500">
                        {checkoutBusy ? 'Validation…' : email ? 'Confirmer la commande' : 'Se connecter pour commander'}
                      </button>
                      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-stone-500"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Aucun paiement en ligne : vous réglez à la réception.</p>
                    </form>
                  ) : null}
                </div>
              </aside>
            </div>
          </>
        ) : !slug ? (
          <>
            <section className="pos-directory-hero relative isolate overflow-hidden rounded-[2rem] bg-white px-6 py-10 shadow-sm sm:px-10 sm:py-14 lg:grid lg:grid-cols-[1.02fr_.98fr] lg:items-center lg:gap-10 lg:px-14 lg:py-16">
              <div className="pos-directory-hero-copy relative z-10 max-w-2xl">
                <p className="inline-flex items-center gap-2 rounded-full bg-[#EAF2FF] px-3.5 py-2 text-xs font-bold uppercase tracking-[0.14em] text-[#0758D7]">
                  <span className="h-2 w-2 rounded-full bg-[#0758D7]" aria-hidden="true" />
                  Le commerce local, en ligne
                </p>
                <h1 className="mt-6 max-w-xl text-4xl font-bold leading-[1.08] tracking-tight text-[#101828] text-balance sm:text-5xl lg:text-6xl">
                  Découvrez les boutiques. Trouvez ce qu’il vous faut.
                </h1>
                <p className="mt-5 max-w-lg text-base leading-7 text-[#667085] sm:text-lg">
                  Explorez les catalogues publiés près de chez vous, vérifiez la disponibilité et commandez simplement avec paiement à la livraison.
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <a href="#boutiques" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#101828] px-6 text-sm font-semibold text-white shadow-lg shadow-[#101828]/15 transition duration-200 hover:-translate-y-0.5 hover:bg-[#0758D7]">
                    Explorer les boutiques <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                  <button type="button" onClick={onOpenAccount} className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#D0D5DD] bg-white px-6 text-sm font-semibold text-[#344054] transition-colors hover:border-[#0758D7] hover:text-[#0758D7]">
                    Mon espace client
                  </button>
                </div>
                <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-[#667085]">
                  <span className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#0758D7]" aria-hidden="true" />Commande sécurisée</span>
                  <span className="inline-flex items-center gap-2"><Truck className="h-4 w-4 text-[#0758D7]" aria-hidden="true" />Paiement à réception</span>
                </div>
              </div>

              <div className="pos-directory-visual relative mx-auto mt-10 w-full max-w-[32rem] lg:mt-0" aria-label="Aperçu des boutiques publiées">
                <div className="pos-directory-orbit pos-directory-orbit-one" aria-hidden="true" />
                <div className="pos-directory-orbit pos-directory-orbit-two" aria-hidden="true" />
                <div className="pos-directory-phone">
                  <div className="pos-directory-phone-notch" aria-hidden="true" />
                  <div className="flex items-center justify-between px-5 pt-7">
                    <span className="text-sm font-extrabold tracking-tight text-[#101828]">FORSLOG</span>
                    <span className="rounded-full bg-[#EAF2FF] px-2.5 py-1 text-[10px] font-bold text-[#0758D7]">BOUTIQUES</span>
                  </div>
                  <div className="px-5 pt-5">
                    <p className="text-xs font-semibold text-[#667085]">À découvrir</p>
                    <p className="mt-1 text-xl font-bold leading-tight text-[#101828]">Les commerces près de vous</p>
                  </div>
                  <div className="mt-4 space-y-3 px-4 pb-5">
                    {listings.slice(0, 2).map((listing) => {
                      const preview = (listing.preview_images || []).find((url) => /^https:\/\//i.test(url));
                      return (
                        <div key={listing.organization_id} className="flex items-center gap-3 rounded-2xl border border-[#EAECF0] bg-white p-2.5 shadow-sm">
                          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#EAF2FF]">
                            {preview ? <img src={preview} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-xl font-bold text-[#0758D7]">{listing.organization_name.slice(0, 1).toUpperCase()}</span>}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-[#101828]">{listing.organization_name}</p>
                            <p className="mt-1 text-[10px] text-[#667085]">{listing.stores.length} point{listing.stores.length > 1 ? 's' : ''} de vente</p>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-[#0758D7]" aria-hidden="true" />
                        </div>
                      );
                    })}
                    {!listings.length ? (
                      <div className="rounded-2xl border border-dashed border-[#D0D5DD] bg-white p-4 text-center">
                        <Store className="mx-auto h-6 w-6 text-[#0758D7]" aria-hidden="true" />
                        <p className="mt-2 text-xs font-semibold text-[#344054]">{loading ? 'Chargement des boutiques…' : 'Les boutiques publiées apparaîtront ici'}</p>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between rounded-xl bg-[#0758D7] px-3.5 py-3 text-white">
                      <span className="text-[11px] font-semibold">Paiement à la livraison</span>
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                </div>
                <div className="pos-directory-float-card pos-directory-float-card-top"><Store className="h-4 w-4" aria-hidden="true" /><span>Boutiques publiées</span></div>
                <div className="pos-directory-float-card pos-directory-float-card-bottom"><Truck className="h-4 w-4" aria-hidden="true" /><span>Livraison selon la boutique</span></div>
              </div>
            </section>

            <section className="pos-directory-stats pos-reveal" aria-label="Le réseau de boutiques">
              <div><strong>{listings.length}</strong><span>Boutiques publiées</span></div>
              <div><strong>{listings.reduce((total, listing) => total + listing.stores.length, 0)}</strong><span>Points de vente</span></div>
              <div><strong>COD</strong><span>Paiement à la livraison</span></div>
            </section>

            <section className="pos-directory-how pos-reveal" aria-labelledby="pos-how-title">
              <div className="mx-auto max-w-2xl text-center">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0758D7]">Simple du début à la fin</p>
                <h2 id="pos-how-title" className="mt-3 text-3xl font-bold tracking-tight text-[#101828] text-balance sm:text-4xl">Comment ça marche ?</h2>
                <p className="mt-3 text-sm leading-6 text-[#667085] sm:text-base">Du catalogue à la réception, les étapes essentielles restent claires.</p>
              </div>
              <div className="mt-9 grid gap-4 md:grid-cols-3">
                <article className="pos-directory-step">
                  <span className="pos-directory-step-icon"><Store className="h-6 w-6" aria-hidden="true" /></span>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0758D7]">01 · Découvrir</p>
                  <h3 className="mt-2 text-lg font-bold text-[#101828]">Choisissez une boutique</h3>
                  <p className="mt-2 text-sm leading-6 text-[#667085]">Consultez les commerces publiés et ouvrez leur catalogue.</p>
                </article>
                <article className="pos-directory-step">
                  <span className="pos-directory-step-icon"><ShoppingBag className="h-6 w-6" aria-hidden="true" /></span>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0758D7]">02 · Commander</p>
                  <h3 className="mt-2 text-lg font-bold text-[#101828]">Composez votre panier</h3>
                  <p className="mt-2 text-sm leading-6 text-[#667085]">Vérifiez les articles, les quantités et les options de livraison disponibles.</p>
                </article>
                <article className="pos-directory-step">
                  <span className="pos-directory-step-icon"><Truck className="h-6 w-6" aria-hidden="true" /></span>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0758D7]">03 · Recevoir</p>
                  <h3 className="mt-2 text-lg font-bold text-[#101828]">Réglez à la réception</h3>
                  <p className="mt-2 text-sm leading-6 text-[#667085]">Validez votre commande et payez selon les modalités de la boutique.</p>
                </article>
              </div>
            </section>

            <section id="boutiques" className="pos-directory-shops pos-reveal scroll-mt-24" aria-label="Boutiques disponibles">
              <div className="mb-7 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0758D7]">Catalogue public</p>
                  <h2 className="mt-2 text-3xl font-bold tracking-tight text-[#101828] text-balance sm:text-4xl">Les boutiques à découvrir</h2>
                  <p className="mt-2 text-sm text-[#667085]" aria-live="polite">{listings.length} boutique{listings.length > 1 ? 's' : ''} publiée{listings.length > 1 ? 's' : ''}</p>
                </div>
                <span className="inline-flex items-center gap-2 text-sm font-medium text-[#667085]"><ShieldCheck className="h-4 w-4 text-[#0758D7]" aria-hidden="true" />Commandes avec paiement à la livraison</span>
              </div>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3">
                {listings.map((listing) => <PublicStoreCard key={listing.organization_id} listing={listing} />)}
                {loading ? Array.from({ length: 3 }, (_, index) => <div key={`dir-skeleton-${index}`} aria-hidden="true" className="h-72 animate-pulse rounded-3xl border border-[#EAECF0] bg-white" />) : null}
              </div>
              {!listings.length && !loading && supabaseConfigured ? (
                <div className="mt-8 rounded-3xl border border-dashed border-[#D0D5DD] bg-white px-6 py-12 text-center">
                  <Store className="mx-auto h-9 w-9 text-[#98A2B3]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-semibold text-[#344054]">Aucune boutique publique n'est actuellement disponible.</p>
                  <p className="mt-1 text-sm text-[#667085]">Les boutiques apparaîtront ici dès leur publication.</p>
                </div>
              ) : null}
            </section>

            <section className="pos-directory-faq pos-reveal" aria-labelledby="pos-faq-title">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0758D7]">Besoin d'aide ?</p>
                <h2 id="pos-faq-title" className="mt-2 text-3xl font-bold tracking-tight text-[#101828] sm:text-4xl">Questions fréquentes</h2>
              </div>
              <div className="mt-6 grid gap-3 md:grid-cols-2">
                <details className="pos-directory-faq-item">
                  <summary>Comment passer une commande ?</summary>
                  <p>Ouvrez une boutique, ajoutez les articles souhaités au panier, puis renseignez les informations demandées pour la livraison.</p>
                </details>
                <details className="pos-directory-faq-item">
                  <summary>Comment régler ma commande ?</summary>
                  <p>Le règlement s'effectue à la réception, selon les modalités proposées par la boutique.</p>
                </details>
                <details className="pos-directory-faq-item">
                  <summary>Dois-je créer un compte ?</summary>
                  <p>La connexion à l'espace client est nécessaire pour valider une commande et retrouver son suivi.</p>
                </details>
                <details className="pos-directory-faq-item">
                  <summary>La livraison est-elle disponible partout ?</summary>
                  <p>Les zones couvertes, les frais et les délais dépendent des paramètres de livraison de chaque boutique.</p>
                </details>
              </div>
            </section>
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
        {loading && !slug ? <span className="sr-only" role="status">Chargement…</span> : null}
        {error ? <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : null}
      </div>

      {slug && storefront && cartItems.length > 0 && !cartOpen ? (
        <div className="fixed inset-x-3.5 bottom-3 z-30 mx-auto max-w-md pb-[env(safe-area-inset-bottom)] lg:hidden">
          <button type="button" onClick={openCart}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl bg-[#082F56] px-4 py-3 text-sm font-semibold text-white shadow-xl shadow-[#082F56]/30">
            <span className="inline-flex items-center gap-2.5"><span className="flex h-7 min-w-7 items-center justify-center rounded-full bg-[#FF8500] px-1.5 text-xs font-bold tabular-nums text-[#061F3A]">{totalCartUnits}</span><span className="tabular-nums">{money(totalMinor, currency)}</span></span>
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">Voir le panier <ChevronRight className="h-4 w-4" aria-hidden="true" /></span>
          </button>
        </div>
      ) : null}

      <footer className="mt-14 border-t border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-8 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="space-y-1">
            <p className="font-semibold text-stone-700">{shopTitle || 'Brico Yaïci'}</p>
            {brand?.address || brand?.commune || brand?.wilaya ? <p className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" aria-hidden="true" />{[brand.address, brand.commune, brand.wilaya].filter(Boolean).join(', ')}</p> : null}
          </div>
          <p className="text-xs">Livraison à domicile · Paiement à la réception · Suivi sécurisé</p>
        </div>
      </footer>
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