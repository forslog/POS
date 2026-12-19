import { Printer, X } from 'lucide-react';
import { formatMoneyDzd, isFounderBrandedShopName } from '../domain/rules';
import { DEFAULT_SHOP_CONFIG } from '../domain/defaults';
import type { SessionZReport } from '../domain/reports';
import type { ShopBrandConfig } from '../domain/types';
import { BrandLogo } from './BrandLogo';

interface ZReportModalProps {
  report: SessionZReport;
  storeName: string;
  shopConfig?: ShopBrandConfig;
  onClose: () => void;
}

export function ZReportModal({ report, storeName, shopConfig, onClose }: ZReportModalProps) {
  const brand = shopConfig ?? DEFAULT_SHOP_CONFIG;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Ticket Z ${report.registerId}`}
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 font-semibold min-w-0">
            <Printer className="h-4 w-4 text-[#2F684E] shrink-0" />
            <span className="truncate">Clôture Z · {report.registerId}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#25543E] whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Imprimer Z 80 mm</span>
            </button>
            <button
              type="button"
              aria-label="Fermer le ticket Z"
              onClick={onClose}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg p-1.5 hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="printable-receipt-80mm rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 font-mono-tabular text-xs space-y-2">
          <div className="text-center border-b border-dashed border-[#D7D1C3] dark:border-[#2C3731] pb-2 space-y-1">
            {brand.showLogoOnReceipt && (
              <BrandLogo
                logoUrl={brand.logoUrl}
                forceFounder={isFounderBrandedShopName(brand.shopName)}
                variant="icon"
                alt={`Logo ${brand.shopName}`}
                className="mx-auto h-11 w-11 rounded-lg object-contain bg-white p-0.5 border border-[#E2DDD0]"
              />
            )}
            <div className="font-bold text-sm uppercase">{brand.shopName} · TICKET Z</div>
            <div>{storeName}</div>
            <div>Caisse : {report.registerId}</div>
            {(brand.nif || brand.rc) && (
              <div className="text-[10px] opacity-80">
                {brand.nif ? `NIF ${brand.nif}` : ''}
                {brand.nif && brand.rc ? ' · ' : ''}
                {brand.rc ? `RC ${brand.rc}` : ''}
              </div>
            )}
          </div>

          <div className="flex justify-between">
            <span>Caissier</span>
            <span>{report.openedByName}</span>
          </div>
          <div className="flex justify-between">
            <span>Ouverture</span>
            <span>{new Date(report.openedAt).toLocaleString('fr-FR')}</span>
          </div>
          <div className="flex justify-between">
            <span>Clôture</span>
            <span>{report.closedAt ? new Date(report.closedAt).toLocaleString('fr-FR') : 'En cours'}</span>
          </div>
          <div className="flex justify-between">
            <span>Tickets émis</span>
            <span>{report.ticketCount}</span>
          </div>

          <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 space-y-1">
            <div className="flex justify-between">
              <span>CA Net HT</span>
              <span>{formatMoneyDzd(report.netHtMinor)}</span>
            </div>
            <div className="flex justify-between">
              <span>TVA collectée (taux effectifs)</span>
              <span>{formatMoneyDzd(report.vatMinor)}</span>
            </div>
            <div className="flex justify-between">
              <span>Remises accordées</span>
              <span>-{formatMoneyDzd(report.discountMinor)}</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>TOTAL VENTES TTC</span>
              <span>{formatMoneyDzd(report.grossTtcMinor)}</span>
            </div>
          </div>

          <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 space-y-1">
            <div className="flex justify-between">
              <span>Espèces encaissées</span>
              <span>{formatMoneyDzd(report.cashSalesMinor)}</span>
            </div>
            {report.mixedCashPartMinor > 0 && (
              <div className="flex justify-between text-[11px] opacity-80 pl-2">
                <span>— dont part espèces (mixte)</span>
                <span>{formatMoneyDzd(report.mixedCashPartMinor)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Carte bancaire</span>
              <span>{formatMoneyDzd(report.cardSalesMinor)}</span>
            </div>
            {report.mixedCardPartMinor > 0 && (
              <div className="flex justify-between text-[11px] opacity-80 pl-2">
                <span>— dont part carte (mixte)</span>
                <span>{formatMoneyDzd(report.mixedCardPartMinor)}</span>
              </div>
            )}
            {report.mixedSalesMinor > 0 && (
              <div className="flex justify-between text-amber-700 dark:text-amber-300">
                <span>Mixte non ventilé ({report.unreconciledMixedCount})</span>
                <span>{formatMoneyDzd(report.mixedSalesMinor)}</span>
              </div>
            )}
          </div>

          <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 space-y-1">
            <div className="flex justify-between">
              <span>Fond initial</span>
              <span>{formatMoneyDzd(report.openingCashMinor)}</span>
            </div>
            <div className="flex justify-between">
              <span>Espèces attendues</span>
              <span>{formatMoneyDzd(report.expectedCashMinor)}</span>
            </div>
            <div className="flex justify-between">
              <span>Espèces comptées</span>
              <span>
                {report.countedCashMinor !== undefined ? formatMoneyDzd(report.countedCashMinor) : '—'}
              </span>
            </div>
            <div
              className={`flex justify-between font-bold ${
                report.varianceMinor === 0 ? 'text-[#2F684E]' : 'text-red-600'
              }`}
            >
              <span>ÉCART CAISSE</span>
              <span>
                {report.varianceMinor > 0 ? '+' : ''}
                {formatMoneyDzd(report.varianceMinor)}
              </span>
            </div>
          </div>

          <div className="border-t border-dashed border-[#D7D1C3] dark:border-[#2C3731] pt-2 text-center text-[10px] opacity-75">
            Récapitulatif Z horodaté · {brand.shopName}
          </div>
        </div>
      </div>
    </div>
  );
}
