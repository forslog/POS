import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './auth/supabase';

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
  track_stock?: boolean;
  allow_negative_stock?: boolean;
  available_stock?: number;
  stock_by_store?: Record<string, number>;
  active_order_qty?: number;
  purchased_qty?: number;
  metadata?: { image_url?: string };
}
interface PublicDeliveryZone {
  id: string;
  name: string;
  country_code: string;
  regions: string[];
  price_minor: number;
}
interface StorefrontPayload {
  organization: { id: string; name: string; slug: string; currency: string; country_code: string };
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
  const [confirmation, setConfirmation] = useState<{ orderNumber: string; totalMinor: number; currency: string; trackingToken: string } | null>(null);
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

  const products = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return (storefront?.products || []).filter((product) =>
      !q || [product.name, product.sku, product.category || '', product.description || '']
        .some((value) => value.toLocaleLowerCase().includes(q)),
    );
  }, [storefront, search]);

  const cartItems = useMemo(() => cart.map((line) => ({
    ...line, product: storefront?.products.find((product) => product.id === line.productId),
  })).filter((line): line is CartLine & { product: PublicProduct } => Boolean(line.product)), [cart, storefront]);
  const subtotalMinor = cartItems.reduce((sum, line) => sum + Math.round(line.product.unit_price_minor * line.quantity), 0);
  const deliveryZone = storefront?.delivery_zones.find((zone) => zone.regions.includes(wilaya));
  const shippingMinor = deliveryZone?.price_minor ?? 0;
  const totalMinor = subtotalMinor + shippingMinor;

  function getProductStock(product: PublicProduct): number | null {
    if (selectedStore && product.stock_by_store && Object.prototype.hasOwnProperty.call(product.stock_by_store, selectedStore)) {
      const storeStock = Number(product.stock_by_store[selectedStore]);
      if (Number.isFinite(storeStock)) return Math.max(0, storeStock);
    }
    if (product.available_stock !== undefined && product.available_stock !== null) {
      const globalStock = Number(product.available_stock);
      if (Number.isFinite(globalStock)) return Math.max(0, globalStock);
    }
    return null;
  }

  function isProductOrderBlocked(product: PublicProduct, targetQuantity: number): boolean {
    if (product.track_stock === false || product.allow_negative_stock) return false;
    const stock = getProductStock(product);
    if (stock === null) return false;
    return stock <= 0 || targetQuantity > stock;
  }

  function addToCart(product: PublicProduct) {
    setCart((current) => {
      const existing = current.find((line) => line.productId === product.id);
      const nextQty = (existing?.quantity ?? 0) + 1;
      if (isProductOrderBlocked(product, nextQty)) return current;
      return existing
        ? current.map((line) => line.productId === product.id ? { ...line, quantity: nextQty } : line)
        : [...current, { productId: product.id, quantity: 1 }];
    });
    setConfirmation(null);
  }

  function updateQuantity(product: PublicProduct, quantity: number) {
    setCart((current) => {
      if (quantity <= 0) return current.filter((line) => line.productId !== product.id);
      if (isProductOrderBlocked(product, quantity)) return current;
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
      const { data, error: orderError } = await supabase.rpc('pos_create_web_order', {
        p_request: {
          organization_id: storefront?.organization.id,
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
          message.includes('public_product_unavailable') ? 'Un produit du panier n’est plus disponible.' : message);
      } else {
        const result = data as unknown as { order_number: string; total_minor: number; currency: string; tracking_token: string };
        if (result.tracking_token !== trackingTokenRef.current) {
          throw new Error('Le jeton de suivi sécurisé n’a pas été retourné. La commande peut avoir été enregistrée ; consultez votre espace client avant toute nouvelle tentative.');
        }
        setConfirmation({ orderNumber: result.order_number, totalMinor: result.total_minor, currency: result.currency, trackingToken: result.tracking_token });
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

  return (
    <main className="min-h-screen bg-[#F8F9FC] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <a href="#/" onClick={() => { window.location.hash = '#/'; }} className="text-lg font-bold tracking-tight text-[#1D3477]">Boutiques</a>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onOpenAccount} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-[#1D3477]">{email || 'Mon compte'}</button>
            <button type="button" onClick={onOpenStaff} className="rounded-xl bg-[#1D3477] px-4 py-2.5 text-sm font-semibold text-white">Espace établissement</button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {slug && storefront ? (
          <>
            <div className="rounded-2xl bg-[#1D3477] px-6 py-8 text-white sm:px-9">
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Boutique officielle</p>
              <h1 className="mt-2 text-3xl font-bold">{storefront.organization.name}</h1>
              <p className="mt-2 text-sm text-blue-100">Catalogue public · Paiement à la livraison</p>
            </div>
            {confirmation ? (
              <section className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                <h2 className="text-lg font-bold text-emerald-900">Commande enregistrée</h2>
                <p className="mt-2 text-sm text-emerald-800">Référence : <strong>{confirmation.orderNumber}</strong></p>
                <p className="mt-1 text-sm text-emerald-800">Total à régler à la livraison : <strong>{money(confirmation.totalMinor, confirmation.currency)}</strong></p>
                <div className="mt-3 rounded-xl border border-emerald-200 bg-white p-3">
                  <p className="text-xs font-semibold text-emerald-900">Jeton privé de suivi — conservez-le</p>
                  <code className="mt-1 block break-all text-xs text-emerald-950">{confirmation.trackingToken}</code>
                  <p className="mt-1 text-xs text-emerald-800">Ce jeton n’est affiché qu’à la confirmation. Le serveur ne conserve que son empreinte SHA-256.</p>
                </div>
                <button type="button" onClick={onOpenAccount} className="mt-4 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white">Suivre ma commande</button>
              </section>
            ) : null}
            <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
              <section>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h2 className="text-lg font-semibold">Catalogue ({products.length})</h2>
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher un produit…"
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm sm:max-w-sm" />
                </div>
                {storefront.stores.length > 1 ? (
                  <select value={selectedStore} onChange={(event) => setSelectedStore(event.target.value)} className="mt-4 rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm">
                    {storefront.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                  </select>
                ) : storefront.stores[0] ? <p className="mt-3 text-sm text-slate-500">{storefront.stores[0].name}</p> : null}
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                  {products.map((product) => {
                    const stock = getProductStock(product);
                    const inCartQty = cart.find((line) => line.productId === product.id)?.quantity ?? 0;
                    const outOfStock = isProductOrderBlocked(product, 1);
                    const cartAtLimit = isProductOrderBlocked(product, inCartQty + 1);
                    const activeOrdersQty = Number(product.active_order_qty ?? 0);
                    const purchasedQty = Number(product.purchased_qty ?? 0);
                    return (
                      <article key={product.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4">
                        <div>
                          <div className="flex h-28 items-center justify-center overflow-hidden rounded-xl bg-slate-50 text-3xl font-semibold text-[#1D3477]">
                            {product.metadata?.image_url ? (
                              <img src={product.metadata.image_url} alt={product.name} loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              product.name.slice(0, 1).toUpperCase()
                            )}
                          </div>
                          <p className="mt-3 line-clamp-2 min-h-10 text-sm font-semibold">{product.name}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {[product.category, product.sku].filter(Boolean).join(' · ')}
                          </p>
                          <dl className="mt-2.5 space-y-1 border-t border-slate-100 pt-2 text-[11px] tabular-nums text-slate-600">
                            <div className="flex items-center justify-between gap-2">
                              <dt>Stock dispo</dt>
                              <dd className={`font-semibold ${outOfStock ? 'text-red-700' : stock !== null && stock <= 5 ? 'text-amber-700' : 'text-emerald-800'}`}>
                                {stock === null ? 'Disponible' : outOfStock ? 'Rupture (0)' : `${stock} ${product.unit}`}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt>En cours · Acheté</dt>
                              <dd className="font-medium text-slate-800">{activeOrdersQty} · {purchasedQty}</dd>
                            </div>
                          </dl>
                        </div>
                        <div>
                          <p className="mt-3 text-base font-bold tabular-nums text-[#1D3477]">{money(product.unit_price_minor, storefront.organization.currency)}</p>
                          <button
                            type="button"
                            disabled={outOfStock || cartAtLimit}
                            onClick={() => addToCart(product)}
                            className="mt-3 w-full rounded-lg bg-[#1D3477] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {outOfStock ? 'Rupture de stock' : cartAtLimit ? 'Maximum en stock' : 'Ajouter au panier'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {!products.length ? <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">Aucun produit public disponible.</p> : null}
              </section>
              <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold">Votre panier ({cartItems.length})</h2>
                {cartItems.length ? (
                  <ul className="mt-4 space-y-3">
                    {cartItems.map((line) => {
                      const canIncrement = !isProductOrderBlocked(line.product, line.quantity + 1);
                      return (
                        <li key={line.product.id} className="border-b border-slate-100 pb-3">
                          <div className="flex justify-between gap-3 text-sm"><span className="font-medium">{line.product.name}</span><span className="tabular-nums">{money(line.product.unit_price_minor * line.quantity, storefront.organization.currency)}</span></div>
                          <div className="mt-2 flex items-center gap-2">
                            <button type="button" onClick={() => updateQuantity(line.product, line.quantity - 1)} className="h-8 w-8 rounded-lg border">−</button>
                            <span className="min-w-6 text-center text-sm tabular-nums">{line.quantity}</span>
                            <button type="button" disabled={!canIncrement} onClick={() => updateQuantity(line.product, line.quantity + 1)} className="h-8 w-8 rounded-lg border disabled:opacity-40">+</button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="mt-4 text-sm text-slate-500">Votre panier est vide.</p>}
                {cartItems.length ? (
                  <form onSubmit={(event) => void placeOrder(event)} className="mt-5 space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Livraison à domicile · paiement COD</p>
                    <input required value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Nom complet" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <input required value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="Téléphone" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <select required value={wilaya} onChange={(event) => setWilaya(event.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
                      <option value="">Wilaya</option>
                      {Array.from(new Set(storefront.delivery_zones.flatMap((zone) => zone.regions))).sort().map((region) => <option key={region} value={region}>{region}</option>)}
                    </select>
                    <input required value={commune} onChange={(event) => setCommune(event.target.value)} placeholder="Commune" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <textarea required value={addressLine} onChange={(event) => setAddressLine(event.target.value)} placeholder="Adresse complète" rows={2} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <input value={landmark} onChange={(event) => setLandmark(event.target.value)} placeholder="Repère (facultatif)" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
                    <div className="space-y-2 border-t border-slate-100 pt-3 text-sm">
                      <div className="flex justify-between"><span>Sous-total</span><span>{money(subtotalMinor, storefront.organization.currency)}</span></div>
                      <div className="flex justify-between"><span>Livraison {deliveryZone ? `· ${deliveryZone.name}` : ''}</span><span>{deliveryZone ? money(shippingMinor, storefront.organization.currency) : 'Indisponible'}</span></div>
                      <div className="flex justify-between border-t pt-2 text-base font-bold"><span>Total</span><span>{money(totalMinor, storefront.organization.currency)}</span></div>
                    </div>
                    {!email ? <p className="text-xs text-amber-700">Connexion client requise pour valider la commande.</p> : <p className="text-xs text-slate-500">Connecté : {email}</p>}
                    <button type="submit" disabled={checkoutBusy || !deliveryZone} className="w-full rounded-xl bg-[#1D3477] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                      {checkoutBusy ? 'Validation…' : email ? 'Confirmer la commande' : 'Se connecter pour commander'}
                    </button>
                  </form>
                ) : null}
              </aside>
            </div>
          </>
        ) : !slug ? (
          <>
            <div className="rounded-2xl bg-[#1D3477] px-6 py-10 text-white sm:px-10">
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Commerce en ligne</p>
              <h1 className="mt-2 text-3xl font-bold sm:text-4xl">Découvrez nos boutiques</h1>
              <p className="mt-3 max-w-2xl text-sm text-blue-100">Consultez les catalogues publics des établissements disponibles.</p>
            </div>
            <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {listings.map((listing) => (
                <article key={listing.organization_id} className="rounded-2xl border border-slate-200 bg-white p-5">
                  <h2 className="text-lg font-semibold">{listing.organization_name}</h2>
                  <p className="mt-1 text-xs text-slate-500">{listing.stores.length} magasin(s)</p>
                  <ul className="mt-3 space-y-2">{listing.stores.map((store) => <li key={store.id} className="text-sm text-slate-600">{store.name}</li>)}</ul>
                  <a href={`#/shop/${encodeURIComponent(listing.slug)}`} className="mt-4 inline-flex rounded-lg bg-[#1D3477] px-4 py-2 text-sm font-semibold text-white">Voir la boutique</a>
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
      <footer className="mt-12 border-t border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">Commandes enregistrées dans Supabase · Livraison à domicile · Paiement à la réception</footer>
    </main>
  );
}
