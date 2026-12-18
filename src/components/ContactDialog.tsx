import { Building2, Mail, MessageCircle, Phone, QrCode, X } from 'lucide-react';
import forslogLogo from '../../assets/forslog-logo.svg';

interface ContactDialogProps {
  onClose: () => void;
}

const GOOGLE_PROFILE_SEARCH = 'https://www.google.com/search?q=FORSLOG+SARL+Oran';
const GOOGLE_PROFILE_QR = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=12&data='
  + encodeURIComponent(GOOGLE_PROFILE_SEARCH);

export function ContactDialog({ onClose }: ContactDialogProps) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-3 sm:p-6"
      role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}>
      <section role="dialog" aria-modal="true" aria-labelledby="forslog-contact-title"
        className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E2DDD0] bg-[#F9F7F2] p-5 text-[#1D2420] shadow-2xl dark:border-[#344039] dark:bg-[#151C18] dark:text-[#EEF1EE] sm:p-7">
        <button type="button" onClick={onClose} aria-label="Fermer"
          className="absolute right-3 top-3 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-24 w-24 items-center justify-center rounded-2xl border border-[#D7D1C3] bg-white p-2">
            <img src={forslogLogo} alt="Logo FORSLOG" className="h-full w-full object-contain" />
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#64746A] dark:text-[#A9B5AE]">À propos de l’éditeur</p>
          <h2 id="forslog-contact-title" className="mt-1 text-2xl font-bold">FORSLOG SARL</h2>
          <p className="mt-1 text-sm text-[#64746A] dark:text-[#B4BFB8]">Ingénierie Cybernétique et Technologies Avancées · Oran, Algérie</p>
        </div>

        <div className="mt-5 rounded-xl border border-[#D7D1C3] p-4 dark:border-[#344039]">
          <p className="text-xs font-bold uppercase tracking-wider text-[#64746A] dark:text-[#A9B5AE]">Fondateur &amp; gérant</p>
          <h3 className="mt-1 text-lg font-bold">S.M. Ramzi Guedouar</h3>
          <p className="mt-1 text-sm leading-6 text-[#4E5A53] dark:text-[#C5CEC8]">
            Fondateur et gérant de FORSLOG SARL depuis avril 2013. Ingénieur d’application en informatique de gestion, diplômé de l’Université d’Oran IGMO.
          </p>
        </div>

        <div className="mt-3 space-y-2 text-sm leading-6 text-[#4E5A53] dark:text-[#C5CEC8]">
          <p>
            FORSLOG intervient dans l’ingénierie logicielle et les solutions informatiques, la sécurité électronique et le contrôle d’accès, les serrures hôtelières RFID, la vidéosurveillance CCTV, les systèmes PABX/IPBX, les réseaux et les télécommunications.
          </p>
          <p>
            L’entreprise est agréée par le Ministère de l’Intérieur (Type 1) pour l’importation, l’installation et la maintenance d’équipements de sécurité concernés. Elle développe également des applications et logiciels métier multiplateformes, notamment pour le commerce, l’hôtellerie, le transport et la gestion.
          </p>
        </div>

        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <a href="mailto:forslog@gmail.com"
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#082F56] px-3 py-3 text-sm font-semibold text-white hover:bg-[#061F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1769AA]">
            <Mail className="h-4 w-4" /> E-mail
          </a>
          <a href="https://wa.me/213696410953" target="_blank" rel="noreferrer"
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#167C55] px-3 py-3 text-sm font-semibold text-white hover:bg-[#116543] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1769AA]">
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </a>
        </div>
        <a href="tel:+213696410953"
          className="mt-2 flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] px-3 py-2.5 text-sm font-semibold dark:border-[#344039]">
          <Phone className="h-4 w-4" /> +213 696 41 09 53
        </a>

        <div className="mt-6 rounded-xl border border-dashed border-[#B8B09F] p-4 text-center dark:border-[#536158]">
          <div className="flex items-center justify-center gap-2 text-sm font-semibold">
            <QrCode className="h-4 w-4" /> Coordonnées actualisées
          </div>
          <img src={GOOGLE_PROFILE_QR} alt="QR code pour rechercher FORSLOG SARL Oran sur Google"
            className="mx-auto mt-3 h-44 w-44 rounded-lg bg-white p-2" loading="lazy" />
          <a href={GOOGLE_PROFILE_SEARCH} target="_blank" rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#1769AA] underline dark:text-[#83BDF0]">
            <Building2 className="h-4 w-4" /> Rechercher FORSLOG SARL Oran sur Google
          </a>
          <p className="mt-2 text-xs text-[#64746A] dark:text-[#A9B5AE]">
            Le QR code ouvre une recherche Google ; il ne dépend pas d’un numéro ou d’une adresse e-mail figés.
          </p>
        </div>
        <p className="mt-4 text-center text-xs text-[#64746A] dark:text-[#A9B5AE]">forslog@gmail.com</p>
      </section>
    </div>
  );
}
