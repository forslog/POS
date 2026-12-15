import { useEffect, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';

export type TutorialTrackId = 'client' | 'team' | 'cashier' | 'manager' | 'courier';

interface TutorialStep {
  title: string;
  action: string;
  detail: string;
}

interface TutorialTrack {
  id: TutorialTrackId;
  label: string;
  audience: string;
  summary: string;
  steps: TutorialStep[];
  checklist: string[];
}

const TUTORIAL_TRACKS: TutorialTrack[] = [
  {
    id: 'client',
    label: 'Client e-commerce',
    audience: 'Acheteurs en ligne (Paiement à la livraison)',
    summary: 'Parcourir les boutiques publiées, vérifier la disponibilité réelle et suivre sa commande COD en toute sécurité.',
    steps: [
      {
        title: '01. Choisir une boutique et vérifier la disponibilité',
        action: 'Ouvrez la vitrine publique (#/ ou #/shop/nom-boutique) et sélectionnez votre magasin si l’enseigne en possède plusieurs.',
        detail: 'Les fiches indiquent si l’article est disponible pour le magasin sélectionné. La vitrine publique n’expose pas les quantités exactes de stock, les volumes de commandes en cours ni les ventes historiques. Un article indisponible ne peut pas être ajouté au panier.',
      },
      {
        title: '02. Remplir le panier et passer commande (COD)',
        action: 'Ajoutez les articles disponibles, vérifiez le sous-total, les frais et le total, puis renseignez votre nom, téléphone, wilaya, commune et adresse complète. Le repère est facultatif.',
        detail: 'La validation exige une connexion au compte client depuis « Mon compte ». Le parcours actuel utilise la livraison à domicile et le paiement à la réception ; aucun paiement en ligne n’est déclenché.',
      },
      {
        title: '03. Conserver le jeton privé de suivi',
        action: 'À l’écran de confirmation, conservez le numéro de commande, le jeton privé de suivi et le code OTP de livraison. Gardez le jeton privé confidentiel ; le code OTP sert à confirmer la remise au livreur.',
        detail: 'Pour votre confidentialité, ce jeton n’est affiché qu’une seule fois à la création : le serveur ne conserve que son empreinte SHA-256.',
      },
      {
        title: '04. Suivre ou annuler depuis Mon compte',
        action: 'Rendez-vous dans « Mon compte » pour consulter vos commandes et les informations de suivi disponibles.',
        detail: 'Une commande encore au stade initial (« placed ») peut être annulée directement depuis votre historique client. Le règlement s’effectue en espèces à la réception auprès du livreur.',
      },
    ],
    checklist: [
      'Un compte client e-commerce reste strictement séparé des espaces caisse et gestion interne.',
      'Vérifiez toujours votre wilaya et votre numéro de téléphone avant de valider.',
    ],
  },
  {
    id: 'team',
    label: 'Nouveau membre',
    audience: 'Première connexion personnel & accès organisation',
    summary: 'Comment rejoindre une organisation existante en toute sécurité sans création d’accès sauvage.',
    steps: [
      {
        title: '01. Ouvrir l’espace établissement',
        action: 'Cliquez sur « Espace établissement » (#/staff) puis sur « Continuer avec Google ».',
        detail: 'L’authentification utilise Google Sign-In relié à Supabase Auth. Aucun mot de passe local n’est stocké dans l’application.',
      },
      {
        title: '02. Envoyer une demande d’adhésion',
        action: 'Si votre compte n’est rattaché à aucun magasin, sélectionnez votre organisation dans la liste et envoyez votre demande d’accès.',
        detail: 'Votre écran affiche le statut « Accès en attente » jusqu’à ce qu’un Dirigeant (Owner) ou Administrateur valide votre profil et choisisse votre rôle.',
      },
      {
        title: '03. Approbation par un administrateur',
        action: 'Le responsable ouvre Back-office → Équipe & Demandes, sélectionne votre rôle (admin, manager, cashier ou courier) et approuve.',
        detail: 'Dès validation, cliquez sur « Rafraîchir » sur votre écran d’attente : votre interface dédiée (Caisse, Back-office ou Livreur) s’ouvre automatiquement.',
      },
      {
        title: '04. Cas d’une nouvelle organisation vide',
        action: 'Lors du démarrage initial d’une enseigne sans magasin actif, un administrateur peut charger les données d’exemple ou créer son premier magasin.',
        detail: 'Un magasin actif est nécessaire pour afficher la vitrine publique. La boutique peut rester publiée avec un catalogue vide ; les commandes ne seront possibles qu’avec des produits commandables et une zone de livraison valide.',
      },
    ],
    checklist: [
      'Aucun utilisateur ne peut s’auto-attribuer le rôle Owner ou Admin sans validation serveur.',
      'Chaque poste travaille dans le périmètre strict de son organisation et de son dépôt.',
    ],
  },
  {
    id: 'cashier',
    label: 'Caisse POS',
    audience: 'Vendeurs & Caissiers comptoir',
    summary: 'Encaisser vite au clavier ou au scanner, gérer plusieurs tickets en parallèle et clôturer la caisse.',
    steps: [
      {
        title: '01. Ouvrir une session de caisse',
        action: 'En début de journée, saisissez le fond de caisse initial (DZD) et cliquez sur « Ouvrir la session ».',
        detail: 'Aucune vente POS ne peut être finalisée sans session de caisse ouverte dans PostgreSQL pour le poste et le magasin actifs.',
      },
      {
        title: '02. Scanner (HID / Caméra) ou rechercher les articles',
        action: 'Gardez le curseur dans le champ scan : passez vos codes-barres au lecteur USB/Bluetooth (Enter/Tab) ou ouvrez la caméra.',
        detail: 'Un anti-rebond de 120 ms bloque les doubles déclenchements accidentels tout en permettant de scanner deux fois un même article volontairement. Les codes inconnus déclenchent une alerte claire sans ajout fantôme.',
      },
      {
        title: '03. Gérer le multi-panier et les remises',
        action: 'Utilisez « Suspendre / Nouveau ticket » si un client hésite, puis reprenez son brouillon sans perdre ses lignes.',
        detail: 'Les brouillons sont sauvegardés automatiquement dans Supabase. La remise ticket respecte votre plafond de rôle et recalcule en direct la ventilation TVA multi-taux et le total TTC.',
      },
      {
        title: '04. Encaisser et imprimer le Rapport Z',
        action: 'Choisissez Espèces, Carte ou Mixte, vérifiez le rendu monnaie, validez la vente, puis clôturez en fin de service avec le comptage tiroir.',
        detail: 'Toute vente finalisée est immuable et horodatée. Avant de fermer la session, terminez ou abandonnez tous les tickets en attente.',
      },
    ],
    checklist: [
      'En cas de coupure réseau, les ventes comptoir sont bloquées afin d’éviter toute désynchronisation de stock.',
      'Utilisez le bouton « Rapport Z » à tout moment pour contrôler espèces attendues, carte et TVA collectée.',
    ],
  },
  {
    id: 'manager',
    label: 'Back-office & Profit',
    audience: 'Gérants, Administrateurs & Dirigeants',
    summary: 'Piloter la rentabilité par produit, réapprovisionner selon les recommandations, régler la TVA et publier la boutique.',
    steps: [
      {
        title: '01. Analyser rentabilité & recommandations au Tableau de bord',
        action: 'Consultez l’onglet Tableau de bord : vérifiez le bénéfice brut estimé, la fréquence de commandes (POS + Web) et la table triable par article.',
        detail: 'La section « Recommandations d’augmentation » repère les articles très demandés et très rentables en rupture ou tension : cliquez sur « Réapprovisionner (+X) » pour pré-remplir la réception stock.',
      },
      {
        title: '02. Gérer Catalogue, Stock & Inventaire physique',
        action: 'Dans Catalogue & Stock, créez vos références et enregistrez les réceptions marchandises ; utilisez « Inventaire physique » pour vos comptages.',
        detail: 'Pendant un inventaire physique actif sur un dépôt, le verrouillage PostgreSQL empêche toute vente ou ajustement concurrent jusqu’à finalisation ou annulation.',
      },
      {
        title: '03. Configurer la TVA hiérarchique & l’équipe',
        action: 'Réglez le taux par défaut de l’organisation puis les exceptions par catégorie ou article dans « TVA & Fiscalité » ; validez vos recrues dans « Équipe & Demandes ».',
        detail: 'Les ventes déjà encaissées conservent leur taux historique figé ; seuls les nouveaux tickets héritent des nouveaux taux.',
      },
      {
        title: '04. Traiter les commandes web et activer la vitrine',
        action: 'Acceptez, préparez et assignez un livreur aux commandes dans « Commandes Web », puis publiez la vitrine depuis « Boutique publique ».',
        detail: 'La boutique peut être publiée même si son catalogue est vide. Pour qu’une commande soit possible, il faut toutefois un magasin sélectionnable, des produits commandables et une zone de livraison valide.',
      },
    ],
    checklist: [
      'Triez le tableau de bord par « Bénéfice ↓ » et « Fréquence ↓ » chaque matin pour sécuriser vos articles stars.',
      'Exportez les ventes, mouvements de stock ou sauvegardes JSON depuis « Rapports & Exports ».',
    ],
  },
  {
    id: 'courier',
    label: 'Livreur COD',
    audience: 'Coursiers & Tournée de livraison',
    summary: 'Prendre en charge les colis assignés, enregistrer la remise avec OTP client et encaisser le COD.',
    steps: [
      {
        title: '01. Consulter sa tournée assignée',
        action: 'Connectez-vous à l’espace Livreur : seules les commandes web qui vous sont explicitement assignées apparaissent dans votre file active.',
        detail: 'Vous voyez l’adresse complète (wilaya, commune, repère), le téléphone du client et le montant exact à encaisser à la livraison.',
      },
      {
        title: '02. Faire progresser le statut de livraison',
        action: 'Enchaînez les étapes : Colis pris en charge → En transit → En cours de livraison.',
        detail: 'Chaque transition est tracée dans Supabase et met à jour l’historique visible côté Back-office et client.',
      },
      {
        title: '03. Remettre au client (OTP) ou signaler un échec',
        action: 'À la remise effective, vérifiez le code OTP du client et validez la livraison ; en cas d’absence, enregistrez le motif d’échec ou le retour magasin.',
        detail: 'Une commande n’est comptabilisée comme livrée / encaissée qu’après validation de la remise.',
      },
    ],
    checklist: [
      'Un livreur n’a jamais accès aux statistiques financières internes ni au catalogue complet du magasin.',
      'Vérifiez toujours la correspondance entre montant collecté et fiche commande.',
    ],
  },
];

interface OnboardingTutorialModalProps {
  open: boolean;
  onClose: () => void;
  initialTrack?: TutorialTrackId;
  onPrimaryAction?: (track: TutorialTrackId) => void;
}

export function OnboardingTutorialModal({
  open,
  onClose,
  initialTrack = 'client',
  onPrimaryAction,
}: OnboardingTutorialModalProps) {
  const [activeTrackId, setActiveTrackId] = useState<TutorialTrackId>(initialTrack);

  useEffect(() => {
    if (open) {
      setActiveTrackId(initialTrack);
    }
  }, [open, initialTrack]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeIndex = TUTORIAL_TRACKS.findIndex((track) => track.id === activeTrackId);
  const track = TUTORIAL_TRACKS[activeIndex >= 0 ? activeIndex : 0];
  const prevTrack = activeIndex > 0 ? TUTORIAL_TRACKS[activeIndex - 1] : null;
  const nextTrack = activeIndex < TUTORIAL_TRACKS.length - 1 ? TUTORIAL_TRACKS[activeIndex + 1] : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-tutorial-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#D7D1C3] dark:border-slate-700 bg-[#F9F7F2] dark:bg-slate-950 text-[#172033] dark:text-[#F8FAFC] shadow-2xl shadow-slate-900/20">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E2DDD0] dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-[#082F56] dark:text-[#93C5FD]">
              <BookOpen className="h-4 w-4 shrink-0" />
              <span>Tutoriel nouveaux utilisateurs · Guide pratique</span>
            </div>
            <h2 id="onboarding-tutorial-title" className="mt-1 font-display text-xl font-semibold text-[#172033] dark:text-[#F8FAFC]">
              Démarrer sur la plateforme POS &amp; E-Commerce
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le tutoriel"
            className="rounded-lg p-2 text-[#64748B] dark:text-[#94A3B8] hover:bg-[#E8EEF4] dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Role Selector Tabs (segmented controls, zero decorative pills) */}
        <div className="border-b border-[#E2DDD0] dark:border-slate-700 bg-[#F1F5F9] dark:bg-slate-950 px-6 py-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]" role="tablist" aria-label="Parcours par profil utilisateur">
            {TUTORIAL_TRACKS.map((item) => {
              const selected = item.id === track.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTrackId(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-[#082F56] text-white'
                      : 'bg-white dark:bg-slate-800 text-[#475569] dark:text-[#E2E8F0] border border-[#D7D1C3] dark:border-[#334155] hover:bg-[#E8EEF4] dark:hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 space-y-6">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              {track.audience}
            </p>
            <p className="text-sm leading-relaxed text-[#334155] dark:text-[#E2E8F0]">
              {track.summary}
            </p>
          </div>

          <ol className="divide-y divide-[#E2DDD0] dark:divide-[#334155] rounded-xl border border-[#E2DDD0] dark:border-slate-700 bg-white dark:bg-slate-900 px-5">
            {track.steps.map((step) => (
              <li key={step.title} className="py-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
                  {step.title}
                </h3>
                <p className="text-xs font-medium text-[#082F56] dark:text-[#93C5FD]">
                  {step.action}
                </p>
                <p className="text-xs leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
                  {step.detail}
                </p>
              </li>
            ))}
          </ol>

          <div className="space-y-1.5 border-t border-[#E2DDD0] dark:border-slate-700 pt-4">
            <h3 className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
              Points clés à retenir
            </h3>
            <ul className="space-y-1 text-xs text-[#475569] dark:text-[#CBD5E1]">
              {track.checklist.map((item) => (
                <li key={item}>— {item}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3 border-t border-[#E2DDD0] dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!prevTrack}
              onClick={() => prevTrack && setActiveTrackId(prevTrack.id)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#334155] px-3 py-2 text-xs font-medium disabled:opacity-40 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{prevTrack ? prevTrack.label : 'Début'}</span>
            </button>
            <button
              type="button"
              disabled={!nextTrack}
              onClick={() => nextTrack && setActiveTrackId(nextTrack.id)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D7D1C3] dark:border-[#334155] px-3 py-2 text-xs font-medium disabled:opacity-40 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{nextTrack ? nextTrack.label : 'Fin du guide'}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {onPrimaryAction ? (
              <button
                type="button"
                onClick={() => {
                  onPrimaryAction(track.id);
                  onClose();
                }}
                className="rounded-xl border border-[#082F56] px-4 py-2 text-xs font-semibold text-[#082F56] dark:text-[#93C5FD] hover:bg-[#082F56]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Aller à cet espace
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-[#082F56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#061F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Compris
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
