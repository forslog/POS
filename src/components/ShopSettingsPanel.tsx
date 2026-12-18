import { useEffect, useState } from 'react';
import { Printer, RotateCcw, Save, Store as StoreIcon } from 'lucide-react';
import { formatMoneyDzd, sanitizeShopConfig } from '../domain/rules';
import type { OrganizationMember, ShopBrandConfig } from '../domain/types';
import { BrandLogo } from './BrandLogo';

interface ShopSettingsPanelProps {
  actor: OrganizationMember;
  shopConfig: ShopBrandConfig;
  onSaveShopConfig: (next: ShopBrandConfig) => Promise<void>;
  onResetShopConfig: () => Promise<void>;
}

export function ShopSettingsPanel({
  actor,
  shopConfig,
  onSaveShopConfig,
  onResetShopConfig,
}: ShopSettingsPanelProps) {
  const [draft, setDraft] = useState<ShopBrandConfig>(shopConfig);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(shopConfig);
  }, [shopConfig]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const sanitized = sanitizeShopConfig(draft, shopConfig, actor, new Date().toISOString());
      await onSaveShopConfig(sanitized);
      setStatusMsg({      setStatusMsg({
        type: 'ok',
        text: 'Configuration boutique enregistrée sur le serveur.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur de validation.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    if (saving) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onResetShopConfig();
      setStatusMsg({      setStatusMsg({
        type: 'ok',
        text: 'Configuration boutique réinitialisée sur le serveur.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Réinitialisation refusée.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Form Panel */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DDD0] dark:border-[#26302B] pb-4">
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-[#082F56]/10 p-2 text-[#082F56] dark:text-[#FFD29A]">
                <StoreIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold">Configuration Boutique &amp; Ticket 80 mm</h2>
                <p className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                  Identité commerciale, coordonnées fiscales et logo imprimé sur la vitrine et les tickets POS / Z.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleReset()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] px-3 py-1.5 text-xs font-medium hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Réinitialiser
            </button>
          </div>

          {statusMsg && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 text-xs font-medium ${
                statusMsg.type === 'ok'
                  ? 'border-[#082F56]/40 bg-[#082F56]/10 text-[#1D2420] dark:text-[#EEF1EE]'
                  : 'border-red-300 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {/* Identité visuelle verrouillée au logo du fondateur FORSLOG */}
          <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-4 space-y-3">
            <div className="flex items-center gap-3">
              <BrandLogo
                variant="icon"
                alt="Logo FORSLOG"
                className="h-14 w-14 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white object-contain p-1.5"
              />
              <div>
                <div className="text-sm font-semibold">Identité visuelle FORSLOG</div>
                <div className="text-xs text-[#5F6C64] dark:text-[#94A199]">
                  Le logiciel, le site, l’application et les tickets utilisent le logo officiel du fondateur. Le logo de boutique personnalisé est désactivé.
                </div>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={draft.showLogoOnReceipt}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, showLogoOnReceipt: e.target.checked }))
                }
                className="h-4 w-4 accent-[#082F56]"
              />
              <span>Afficher le logo FORSLOG sur les tickets 80 mm (POS &amp; Z)</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="shop-name" className="block text-xs font-medium mb-1">
                Nom commercial de la boutique *
              </label>
              <input
                id="shop-name"
                required
                value={draft.shopName}
                onChange={(e) => setDraft((prev) => ({ ...prev, shopName: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm font-medium"
              />
            </div>
            <div>
              <label htmlFor="shop-phone" className="block text-xs font-medium mb-1">
                Téléphone boutique
              </label>
              <input
                id="shop-phone"
                value={draft.phone}
                onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="shop-tagline" className="block text-xs font-medium mb-1">
              Slogan / description courte
            </label>
            <input
              id="shop-tagline"
              value={draft.tagline}
              onChange={(e) => setDraft((prev) => ({ ...prev, tagline: e.target.value }))}
              className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="shop-header-title" className="block text-xs font-medium mb-1">Titre de l’en-tête public</label>
              <input
                id="shop-header-title"
                maxLength={100}
                value={draft.headerTitle}
                onChange={(e) => setDraft((prev) => ({ ...prev, headerTitle: e.target.value }))}
                placeholder={draft.shopName || 'Nom affiché en grand'}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="shop-header-subtitle" className="block text-xs font-medium mb-1">Sous-titre de l’en-tête public</label>
              <input
                id="shop-header-subtitle"
                maxLength={180}
                value={draft.headerSubtitle}
                onChange={(e) => setDraft((prev) => ({ ...prev, headerSubtitle: e.target.value }))}
                placeholder={draft.tagline || 'Présentation de l’établissement'}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="shop-wilaya" className="block text-xs font-medium mb-1">
                Wilaya
              </label>
              <input
                id="shop-wilaya"
                value={draft.wilaya}
                onChange={(e) => setDraft((prev) => ({ ...prev, wilaya: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="shop-commune" className="block text-xs font-medium mb-1">
                Commune
              </label>
              <input
                id="shop-commune"
                value={draft.commune}
                onChange={(e) => setDraft((prev) => ({ ...prev, commune: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="shop-email" className="block text-xs font-medium mb-1">
                Email contact
              </label>
              <input
                id="shop-email"
                type="email"
                value={draft.email}
                onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label htmlFor="shop-address" className="block text-xs font-medium mb-1">
              Adresse complète du comptoir
            </label>
            <input
              id="shop-address"
              value={draft.address}
              onChange={(e) => setDraft((prev) => ({ ...prev, address: e.target.value }))}
              className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="shop-nif" className="block text-xs font-medium mb-1">
                NIF (affiché sur ticket)
              </label>
              <input
                id="shop-nif"
                value={draft.nif}
                onChange={(e) => setDraft((prev) => ({ ...prev, nif: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>
            <div>
              <label htmlFor="shop-rc" className="block text-xs font-medium mb-1">
                Registre du Commerce (RC)
              </label>
              <input
                id="shop-rc"
                value={draft.rc}
                onChange={(e) => setDraft((prev) => ({ ...prev, rc: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="shop-receipt-head" className="block text-xs font-medium mb-1">
                En-tête du ticket 80 mm
              </label>
              <input
                id="shop-receipt-head"
                value={draft.receiptHeaderNote}
                onChange={(e) => setDraft((prev) => ({ ...prev, receiptHeaderNote: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="shop-receipt-foot" className="block text-xs font-medium mb-1">
                Pied de page du ticket 80 mm
              </label>
              <input
                id="shop-receipt-foot"
                value={draft.receiptFooterNote}
                onChange={(e) => setDraft((prev) => ({ ...prev, receiptFooterNote: e.target.value }))}
                className="w-full rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#082F56] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#061F3A] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'Enregistrement…' : 'Enregistrer la configuration boutique'}</span>
            </button>
          </div>
        </form>

        {/* Live 80mm Ticket & Storefront Brand Preview */}
        <aside className="xl:col-span-5 rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Printer className="h-4 w-4 text-[#082F56]" />
            <span>Aperçu en direct · En-tête &amp; Ticket 80 mm</span>
          </div>

          {/* Storefront header preview */}
          <div className="rounded-xl border border-[#E2DDD0] dark:border-[#26302B] bg-[#F9F7F2] dark:bg-[#121714] p-3.5 flex items-center gap-3">
            <BrandLogo
              logoUrl={draft.logoUrl}
              variant="icon"
              alt={`Aperçu logo ${draft.shopName}`}
              className="h-9 w-9 rounded-lg object-contain bg-white p-0.5 border border-[#D7D1C3]"
            />
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold truncate">
                {draft.headerTitle || draft.shopName || 'Nom de l’établissement'}
              </div>
              <div className="text-[11px] text-[#5F6C64] dark:text-[#94A199] truncate">
                {draft.headerSubtitle || draft.tagline || 'Présentation de l’établissement'}
              </div>
            </div>
          </div>

          {/* 80mm Thermal Receipt Preview */}
          <div className="mx-auto max-w-[320px] rounded-xl border border-dashed border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] p-4 font-mono-tabular text-xs space-y-2">
            <div className="text-center border-b border-dashed border-[#D7D1C3] dark:border-[#2C3731] pb-2.5 space-y-1">
              {draft.showLogoOnReceipt && (
                <BrandLogo
                  logoUrl={draft.logoUrl}
                  variant="icon"
                  alt={`Logo ticket ${draft.shopName}`}
                  className="mx-auto h-12 w-12 rounded-lg object-contain bg-white p-1 border border-[#E2DDD0]"
                />
              )}
              <div className="font-bold text-sm uppercase">{draft.shopName || 'BOUTIQUE'}</div>
              {draft.receiptHeaderNote && <div className="text-[11px]">{draft.receiptHeaderNote}</div>}
              <div>
                {draft.address ? `${draft.address} · ` : ''}
                {draft.commune}, {draft.wilaya}
              </div>
              {draft.phone && <div>Tél : {draft.phone}</div>}
              {(draft.nif || draft.rc) && (
                <div className="text-[10px] opacity-80">
                  {draft.nif ? `NIF ${draft.nif}` : ''}
                  {draft.nif && draft.rc ? ' · ' : ''}
                  {draft.rc ? `RC ${draft.rc}` : ''}
                </div>
              )}
            </div>

            <div className="flex justify-between">
              <span>Ticket</span>
              <span>TK-2026-1002</span>
            </div>
            <div className="flex justify-between">
              <span>Caissier</span>
              <span>Lina Haddad</span>
            </div>

            <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 space-y-1">
              <div className="flex justify-between gap-2">
                <span className="truncate">1× Mitigeur Lavabo Laiton</span>
                <span>{formatMoneyDzd(1_250_000)}</span>
              </div>
              <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731]">
                <span>TOTAL TTC</span>
                <span>{formatMoneyDzd(1_250_000)}</span>
              </div>
            </div>

            <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 text-center text-[10px] opacity-80">
              {draft.receiptFooterNote || 'Merci de votre visite'}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
