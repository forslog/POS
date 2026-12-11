import { Printer, X } from 'lucide-react';
import { formatMoneyDzd } from '../domain/rules';
import type { SessionZReport } from '../domain/reports';

interface ZReportModalProps {
  report: SessionZReport;
  storeName: string;
  onClose: () => void;
}

export function ZReportModal({ report, storeName, onClose }: ZReportModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Ticket Z ${report.registerId}`}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-6 space-y-4">
        <div className="flex items-center justify-between no-print">
          <div className="flex items-center gap-2 font-semibold">
            <Printer className="h-4 w-4 text-[#2F684E]" />
            <span>Clôture Z · {report.registerId}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2F684E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#25543E]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Imprimer Z 80 mm</span>
            </button>
            <button
              type="button"
              aria-label="Fermer le ticket Z"
              onClick={onClose}
              className="rounded-lg p-1.5 hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="printable-receipt-80mm rounded-xl bg-[#F9F7F2] dark:bg-[#121714] p-4 font-mono-tabular text-xs space-y-2">
          <div className="text-center border-b border-dashed border-[#D7D1C3] dark:border-[#2C3731] pb-2">
            <div className="font-bold text-sm">MAISON SELSEBIL · TICKET Z</div>
            <div>{storeName}</div>
            <div>Caisse : {report.registerId}</div>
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
              <span>TVA collectée (19%)</span>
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
            <div className="flex justify-between">
              <span>Carte bancaire</span>
              <span>{formatMoneyDzd(report.cardSalesMinor)}</span>
            </div>
            <div className="flex justify-between">
              <span>Mixte</span>
              <span>{formatMoneyDzd(report.mixedSalesMinor)}</span>
            </div>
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
            Récapitulatif Z horodaté · Maison Selsebil
          </div>
        </div>
      </div>
    </div>
  );
}
