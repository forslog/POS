# Audit de parité — POS Web vs Windows natif

Date : 2026-12-17  
Branche : `main`  
Commit audité : `52a3d3d1c36b17737feb7964dbed2371b6811bdd`

Cet audit décrit ce qui est prouvé dans le code à cette date. « Présent » signifie qu'un écran ou un flux existe, pas qu'il a été validé en recette. « Partiel » signifie que le module natif couvre un sous-ensemble ou repose sur un modèle métier différent. « Non démontré » ne signifie pas nécessairement absent du dépôt : il faut retrouver et tester l'équivalent.

## Architecture réellement observée

| Couche | Web/PWA | Windows natif |
|---|---|---|
| UI | React DOM + Vite dans `src/` | React Native 0.85 + React Native Windows dans `apps/desktop-react-native/` |
| Caisse | `src/components/PosView.tsx` | `src/pos/PosScreen.tsx` |
| Shell / rôles | `src/App.tsx`, `RoleBottomBar` | `apps/desktop-react-native/App.tsx`, navigation latérale |
| Métier | `src/domain/*`, `src/lib/posTransactions.ts`, Supabase | API HTTP `src/api/storeApi.ts` vers Store Server Rust |
| Signalétique | Administration dans Backoffice / composants dédiés | `src/signage/SignageScreen.tsx` natif + processus player séparé |
| Authentification | AuthGate / Google OAuth et contexte organisation | `LocalAuthPanel.tsx`, comptes locaux et appairage du terminal |

Le client Windows n'embarque pas le DOM Web. Le maintien de React Native Windows respecte l'exigence « natif sans navigateur ». En revanche, l'authentification et les contrats métier ne sont pas encore équivalents : le client Windows utilise une session locale et un Store Server, tandis que le Web utilise le contexte d'organisation Supabase.

## Matrice vérifiée

| Domaine | Web/PWA | Windows natif | Écart / preuve |
|---|---|---|---|
| Shell, navigation et permissions | Présent | Partiel | Le shell Windows expose Accueil, Caisse, Catalogue, Stock, Commandes, Rapports, Affichage, Contact et À propos. Le Web pilote plusieurs espaces et sous-onglets supplémentaires. |
| Identité, Google Sign-In, organisation | Présent | Non équivalent | Windows expose un panneau d'authentification locale, sélection d'organisation/magasin, comptes et appairage. Ne pas assimiler ce flux à Google Sign-In. |
| Licence, serveur et démo | Web orienté Supabase | Présent côté Windows | Le shell Windows affiche readiness PostgreSQL local, installation, licence et essai local. Parcours commerciaux à aligner. |
| Caisse / session | Présent | Présent | Ouverture/fermeture de session, caisse, Z-report et historique natifs. |
| Caisse / panier | Présent | Partiel | Le Web possède des brouillons de panier versionnés, statuts open/parked, plusieurs tickets, reprise et autosave. Le POS natif audité utilise un unique `cart` en mémoire ; pas de liste persistante de tickets identifiée dans PosScreen. |
| Scan code-barres | Présent | Partiel | Le natif expose un champ de scan et une action explicite. Le Web gère le focus via ref, scan HID et filtrage des rafales. Focus permanent et comportement équivalent non démontrés dans RNW. |
| Paiement et ticket | Présent | Partiel | Natif : espèces/carte/mixte, remise, montant reçu, rendu, preview/impression, tiroir et largeur papier. Vérifier par tests l'équivalence TVA, plafonds de remise et transactions atomiques. |
| Retours | Présent | Présent mais à tester | Le natif expose création de retour complet avec motif/état ; vérifier autorisations, limites, mouvements et historique. |
| Catalogue | Présent | Partiel | Natif : création produit basique, SKU, code-barres, catégorie, prix, coût, TVA, stock initial, modification prix et recherche. Le Web expose davantage de champs (description, unité, image/licence, visibilité publique, vente offline, variantes et cycle de vie). |
| Stock | Présent | Partiel | Natif : soldes, mouvements, ajustements, inventaires, fournisseurs, bons de commande et réception. Vérifier édition/annulation, validations multi-lignes, historique et droits identiques. |
| Achats | Présent | Partiel | Le natif couvre fournisseur, création PO et réception. Le Web expose édition, annulation avec motif, expectedUpdatedAt et réception multi-lignes. |
| Commandes e-commerce | Présent | Partiel | Natif : zones, création de commande simplifiée, transitions, affectation livreur, étapes de livraison, COD et rapprochement. Pas d'équivalence démontrée avec le cycle complet Web/client/publication. |
| Livreur / COD | Présent | Partiel | Web : tournée dédiée, collecte OTP, signature et idempotence. Natif : actions COD/OTP et rapprochement, mais signature et parcours livreur autonome non démontrés dans l'écran Orders. |
| Retours e-commerce | Présent | Non démontré | Aucun écran natif dédié de traitement/inspection des retours identifié dans la navigation et les écrans consultés. |
| Backoffice et configuration | Présent | Partiel | Web : équipe, invitations, taxes, intégrations, boutique, publication storefront, retours, fournisseurs, rapports et sync. Ces sous-modules ne sont pas tous exposés dans le shell natif. |
| Rapports et export | Présent | Partiel | Natif : sessions, rapports Z, outbox et événements. Équivalence des rapports marge/ventes/CSV/audit du Web non démontrée. |
| Signalétique — administration | Présent | Présent, à valider | Écran natif riche : playlists, campagnes, écrans, médias, cache, simulation, audit et libération. |
| Signalétique — player | Processus séparé | Processus séparé | Le player doit rester indépendant et facultatif. Le fait que l'écran d'administration soit dans POS ne prouve pas l'installation/activation du player. |
| Multi-organisation / magasins | Présent | Partiel | Windows sélectionne organisation et magasin, mais parité RLS, membres, invitations et accès inter-organisations à prouver. |
| Synchronisation et hors ligne | Web avec outbox/cache selon domaine | Serveur local + outbox | Le modèle et les garanties ne sont pas identiques. Ne pas annoncer le mode offline client autonome ni la synchronisation bidirectionnelle sans tests de panne/reprise et conflits. |

## P0 — Bloquants fonctionnels avant une release Windows « parité POS »

1. **Contrat d'identité** : décider et implémenter le flux d'identité Windows autorisé (Google Sign-In ou authentification locale explicitement assumée), avec mapping sûr vers utilisateur, organisation, magasin et rôles. Aucun contournement des permissions serveur.
2. **Caisse multi-tickets** : porter le modèle Web des brouillons (version, idempotency key, statut, propriétaire, autosave, reprise) dans l'API serveur et l'UI native. Le panier local unique actuel n'est pas équivalent.
3. **Caisse desktop** : disposition à deux panneaux avec catalogue/recherche et ticket persistant toujours visible, total et paiement dominants, focus scanner HID résilient, raccourcis et listes virtualisées.
4. **Transactions** : prouver vente + paiements + stock + audit + outbox atomiques côté Store Server ; vérifier remises, TVA, mixte, rendu monnaie, retours et clôture.
5. **Parité admin** : équipe/invitations/permissions, fiscalité, paramètres boutique, publication storefront, achats complets, retours e-commerce, rapports et exports.
6. **E-commerce/COD** : séparation des identités clients et personnel, cycle complet des commandes, livraison, OTP, signature, collecte et rapprochement.
7. **Packaging** : même setup avec composants POS, Store Server et Signage Player sélectionnables/configurables ; aucun démarrage LAN implicite ; seul POS Desktop lancé après installation standard.
8. **Recette native** : test Windows réel clavier/souris/scanner HID, imprimante spooler/TCP, tiroir, double écran, mise à l'échelle, RTL, réseau interrompu et récupération.

## P1 — UX native et cohérence visuelle

- Construire une bibliothèque de composants RNW et tokens partagés (couleurs sémantiques, typographie, espacements, états, densité, icônes) ; ne pas copier les styles DOM.
- Reproduire les parcours et la hiérarchie Web dans des contrôles natifs : navigation selon rôle, caisse prioritaire, tableaux/listes denses, formulaires complets, confirmations et retours d'état.
- Adapter les vues à clavier/souris et écrans larges, sans perdre les modes tactiles.
- Virtualiser toutes les collections longues et rechercher côté serveur.
- Garantir les états loading/empty/error/offline/pending et un focus clavier visible.

## Tests à exiger

- Contrats communs de permissions et règles de domaine, tests unitaires de calcul panier/TVA/remise/rendu.
- Tests API d'intégration sur idempotence, concurrence, transaction rollback et outbox.
- Tests UI RNW des parcours critiques et tests de navigation par rôle.
- Smoke test installateur sur Windows propre, puis tests réels de services et périphériques.
- Une matrice de recette signée avant tag stable.

## Références de code consultées

- Web : `src/App.tsx`, `src/components/PosView.tsx`, `src/components/BackofficeView.tsx`, `src/components/CourierView.tsx`.
- Windows : `apps/desktop-react-native/App.tsx`, `src/pos/PosScreen.tsx`, `src/catalog/CatalogScreen.tsx`, `src/stock/StockScreen.tsx`, `src/orders/OrdersScreen.tsx`, `src/reports/ReportsScreen.tsx`, `src/signage/SignageScreen.tsx`, `src/auth/LocalAuthPanel.tsx`, `src/api/storeApi.ts`.
- Packaging : `installer/windows-pos.iss`, `.github/workflows/release.yml`.
