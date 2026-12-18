import {
  Barcode, Building2, FileText, Github, Mail, MessageCircle, Package,
  Phone, QrCode, ShoppingCart, Store, Truck, Users, Warehouse, X,
} from 'lucide-react';
import forslogLogo from '../../assets/forslog-logo.svg';

interface ContactDialogProps {
  onClose: () => void;
}

const GOOGLE_PROFILE_SEARCH = 'https://www.google.com/search?q=FORSLOG+SARL+Oran';
const GOOGLE_PROFILE_QR = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=12&data='
  + encodeURIComponent(GOOGLE_PROFILE_SEARCH);

const productAreas = [
  {
    icon: ShoppingCart,
    title: 'Caisse & point de vente',
    description: 'Préparation des paniers, lecture de codes-barres et QR, encaissement, tickets de vente, retours et clôtures de caisse.',
  },
  {
    icon: Package,
    title: 'Gestion commerciale',
    description: 'Catalogue produits, catégories, références, tarifs, TVA, fiches clients et fournisseurs.',
  },
  {
    icon: Warehouse,
    title: 'Stocks & inventaire',
    description: 'Suivi des quantités, mouvements de stock, achats, réceptions, inventaires et seuils de réapprovisionnement.',
  },
  {
    icon: Store,
    title: 'Boutique e-commerce',
    description: 'Catalogue en ligne, comptes clients, commandes, disponibilité des articles et parcours de livraison.',
  },
  {
    icon: Truck,
    title: 'Commandes & livraisons',
    description: 'Traitement des commandes, préparation, expédition, suivi et gestion du paiement à la livraison (COD).',
  },
  {
    icon: Users,
    title: 'Organisation & équipes',
    description: 'Gestion multi-boutiques, comptes du personnel, rôles et accès adaptés aux responsabilités.',
  },
];

export function ContactDialog({ onClose }: ContactDialogProps) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-3 sm:p-6"
      role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}>
      <section role="dialog" aria-modal="true" aria-labelledby="forslog-contact-title"
        className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E2DDD0] bg-[#F9F7F2] p-5 text-[#1D2420] shadow-2xl dark:border-[#344039] dark:bg-[#151C18] dark:text-[#EEF1EE] sm:p-7">
        <button type="button" onClick={onClose} aria-label="Fermer"
          className="absolute right-3 top-3 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-28 w-28 items-center justify-center rounded-2xl border border-[#D7D1C3] bg-white p-2 shadow-sm">
            <img src={forslogLogo} alt="Logo officiel FORSLOG" className="h-full w-full object-contain" />
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#64746A] dark:text-[#A9B5AE]">Éditeur de la plateforme</p>
          <h2 id="forslog-contact-title" className="mt-1 text-2xl font-bold">Ramzi · FORSLOG LTD</h2>
          <p className="mt-1 text-sm font-medium text-[#64746A] dark:text-[#B4BFB8]">POS — Caisse & gestion commerciale</p>
          <p className="mt-1 max-w-xl text-sm leading-6 text-[#64746A] dark:text-[#B4BFB8]">
            Conception et édition d’une plateforme de point de vente et de gestion destinée aux commerces,
            avec un périmètre évolutif allant de la caisse au catalogue e-commerce.
          </p>
        </div>

        <div className="mt-6">
          <div className="flex items-center gap-2">
            <span className="h-5 w-1 rounded-full bg-[#1769AA]" />
            <h3 className="text-base font-bold">Une plateforme de gestion unifiée</h3>
          </div>
          <p className="mt-2 text-sm leading-6 text-[#4E5A53] dark:text-[#C5CEC8]">
            Le POS est conçu pour relier les opérations quotidiennes du magasin à la gestion commerciale
            et à la vente en ligne. Son périmètre fonctionnel s’articule autour des modules suivants :
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {productAreas.map(({ icon: Icon, title, description }) => (
              <article key={title} className="rounded-xl border border-[#D7D1C3] bg-white/60 p-3 dark:border-[#344039] dark:bg-white/[0.03]">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E8EEF2] text-[#1769AA] dark:bg-[#243746] dark:text-[#83BDF0]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <h4 className="text-sm font-bold">{title}</h4>
                </div>
                <p className="mt-2 text-xs leading-5 text-[#59665E] dark:text-[#B8C3BC]">{description}</p>
              </article>
            ))}
          </div>
          <p className="mt-3 text-xs leading-5 text-[#64746A] dark:text-[#A9B5AE]">
            Les modules et leurs flux sont déployés progressivement selon les versions et la configuration
            de chaque établissement.
          </p>
        </div>

        <div className="mt-6 rounded-xl border border-[#D7D1C3] p-4 dark:border-[#344039]">
          <p className="text-xs font-bold uppercase tracking-wider text-[#64746A] dark:text-[#A9B5AE]">Fondateur &amp; gérant</p>
          <h3 className="mt-1 text-lg font-bold">S.M. Ramzi Guedouar</h3>
          <p className="mt-1 text-sm leading-6 text-[#4E5A53] dark:text-[#C5CEC8]">
            Fondateur et gérant de FORSLOG SARL depuis avril 2013. Ingénieur d’application en informatique
            de gestion, diplômé de l’Université d’Oran IGMO.
          </p>
        </div>

        <div className="mt-3 space-y-2 text-sm leading-6 text-[#4E5A53] dark:text-[#C5CEC8]">
          <p>
            FORSLOG intervient dans l’ingénierie logicielle et les solutions informatiques, la sécurité
            électronique et le contrôle d’accès, les serrures hôtelières RFID, la vidéosurveillance CCTV,
            les systèmes PABX/IPBX, les réseaux et les télécommunications.
          </p>
          <p>
            L’entreprise est agréée par le Ministère de l’Intérieur (Type 1) pour l’importation,
            l’installation et la maintenance des équipements de sécurité concernés. Elle conçoit également
            des logiciels métier pour les activités commerciales, hôtelières, le transport et la gestion.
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

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <a href="https://connacri.github.io/CV/" target="_blank" rel="noreferrer"
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] px-3 py-2.5 text-sm font-semibold hover:bg-black/5 dark:border-[#344039] dark:hover:bg-white/5">
            <FileText className="h-4 w-4" /> CV professionnel
          </a>
          <a href="https://github.com/Connacri" target="_blank" rel="noreferrer"
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#D7D1C3] px-3 py-2.5 text-sm font-semibold hover:bg-black/5 dark:border-[#344039] dark:hover:bg-white/5">
            <Github className="h-4 w-4" /> GitHub · Projets
          </a>
        </div>

        <div className="mt-6 rounded-xl border border-dashed border-[#B8B09F] p-4 text-center dark:border-[#536158]">
          <div className="flex items-center justify-center gap-2 text-sm font-semibold">
            <QrCode className="h-4 w-4" /> Coordonnées de l’entreprise
          </div>
          <img src={GOOGLE_PROFILE_QR} alt="QR code pour rechercher FORSLOG SARL Oran sur Google"
            className="mx-auto mt-3 h-40 w-40 rounded-lg bg-white p-2" loading="lazy" />
          <a href={GOOGLE_PROFILE_SEARCH} target="_blank" rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#1769AA] underline dark:text-[#83BDF0]">
            <Building2 className="h-4 w-4" /> Rechercher FORSLOG SARL Oran sur Google
          </a>
          <p className="mt-2 text-xs text-[#64746A] dark:text-[#A9B5AE]">
            Le QR code ouvre une recherche Google et ne dépend pas d’une adresse ou d’un numéro figé.
          </p>
        </div>
        <p className="mt-4 text-center text-xs text-[#64746A] dark:text-[#A9B5AE]">FORSLOG SARL · Oran, Algérie · forslog@gmail.com</p>
      </section>
    </div>
  );
}
