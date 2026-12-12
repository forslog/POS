import { useEffect, useMemo, useState } from 'react';
import { supabase } from './auth/supabase';

interface PublicStore {
  id: string;
  name: string;
  code: string;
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
  barcode: string | null;
  category: string | null;
  unit: string;
  unit_price_minor: number;
  tax_bps: number;
  metadata?: { image_url?: string };
}
interface StorefrontPayload {
  organization: { id: string; name: string; slug: string; currency: string; country_code: string };
  stores: Array<PublicStore & { phone: string | null; email: string | null }>;
  products: PublicProduct[];
}

function money(amountMinor: number, currency: string) {
  return new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: currency || 'DZD', maximumFractionDigits: 2 }).format(amountMinor / 100);
}

export function PublicStorefrontPage({ slug, onOpenStaff, onOpenAccount }: { slug: string | null; onOpenStaff: () => void; onOpenAccount: () => void }) {
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [storefront, setStorefront] = useState<StorefrontPayload | null>(null);
  const [search, setSearch] = useState('');
  const [selectedStore, setSelectedStore] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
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
    return () => { active = false; };
  }, [slug]);

  const products = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return (storefront?.products || []).filter((product) =>
      !q || [product.name, product.sku, product.category || '', product.description || '']
        .some((value) => value.toLocaleLowerCase().includes(q)),
    );
  }, [storefront, search]);

  return (
    <main className="min-h-screen bg-[#F8F9FC] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <a href="#/" onClick={() => { window.location.hash = '#/'; }} className="text-lg font-bold tracking-tight text-[#1D3477]">Boutiques</a>
          <div className="flex items-center gap-2"><button type="button" onClick={onOpenAccount} className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-[#1D3477]">Mon compte</button><button type="button" onClick={onOpenStaff} className="rounded-xl bg-[#1D3477] px-4 py-2.5 text-sm font-semibold text-white">Espace établissement</button></div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {slug && storefront ? (
          <>
            <div className="rounded-2xl bg-[#1D3477] px-6 py-8 text-white sm:px-9">
              <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Boutique officielle</p>
              <h1 className="mt-2 text-3xl font-bold">{storefront.organization.name}</h1>
              <p className="mt-2 text-sm text-blue-100">Catalogue public · Commande en ligne prochainement disponible</p>
            </div>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="sr-only" htmlFor="public-product-search">Rechercher un produit</label>
              <input id="public-product-search" value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Rechercher dans le catalogue…" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm sm:max-w-md" />
              {storefront.stores.length > 1 ? (
                <select value={selectedStore} onChange={(event) => setSelectedStore(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm">
                  {storefront.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                </select>
              ) : storefront.stores[0] ? <span className="text-sm text-slate-500">{storefront.stores[0].name}</span> : null}
            </div>
            <section className="mt-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Catalogue</h2>
                <span className="text-xs text-slate-500">{products.length} produit(s)</span>
              </div>
              {products.length ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {products.map((product) => (
                    <article key={product.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="flex h-28 items-center justify-center rounded-xl bg-slate-50 text-3xl font-semibold text-[#1D3477]">{product.name.slice(0, 1).toUpperCase()}</div>
                      <p className="mt-3 line-clamp-2 min-h-10 text-sm font-semibold">{product.name}</p>
                      {product.category ? <p className="mt-1 text-xs text-slate-500">{product.category}</p> : null}
                      <p className="mt-3 text-base font-bold text-[#1D3477]">{money(product.unit_price_minor, storefront.organization.currency)}</p>
                    </article>
                  ))}
                </div>
              ) : <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">Aucun produit public disponible.</p>}
            </section>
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
                  <ul className="mt-3 space-y-2">
                    {listing.stores.map((store) => <li key={store.id} className="text-sm text-slate-600">{store.name}</li>)}
                  </ul>
                  <a href={`#/shop/${encodeURIComponent(listing.slug)}`} onClick={() => { window.location.hash = `#/shop/${encodeURIComponent(listing.slug)}`; }}
                    className="mt-4 inline-flex rounded-lg bg-[#1D3477] px-4 py-2 text-sm font-semibold text-white">Voir la boutique</a>
                </article>
              ))}
            </section>
            {!listings.length && !loading ? <p className="mt-8 text-center text-sm text-slate-500">Aucune boutique publique n'est actuellement disponible.</p> : null}
          </>
        ) : null}
        {loading ? <p className="py-12 text-center text-sm text-slate-500">Chargement du catalogue…</p> : null}
        {error ? <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : null}
      </div>
      <footer className="mt-12 border-t border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">Catalogue public · Les commandes en ligne seront activées après validation du paiement et de la livraison.</footer>
    </main>
  );
}
