# Windows Native POS — plan de parité avec Web/PWA

Date: 2026-12-17  
Branche cible: `main`  
Base auditée: `09288c9aa9f1774819320177a7bfaa8d9a949bb3`

## Décision produit

Le client Windows doit être une application de bureau réellement native, sans navigateur, WebView/WebView2, Tauri ni page Web embarquée. Il doit offrir les mêmes capacités métier et les mêmes parcours principaux que le POS Web/PWA, avec une ergonomie adaptée au bureau (densité, clavier, souris, douchette HID, imprimante et tiroir-caisse).

La parité signifie une équivalence fonctionnelle et une cohérence visuelle/design-system. Elle ne signifie pas réutiliser directement les composants DOM de Vite/React dans React Native Windows : les composants d'interface doivent être portés vers des contrôles React Native Windows natifs. Les règles métier, contrats, permissions et transactions doivent être partagés ou exposés par une API métier unique, jamais recodés différemment dans chaque écran.

## Constat de l'audit

- Le frontend Web/PWA principal est dans `src/` (React + Vite), notamment `src/App.tsx`, `src/components/PosView.tsx`, `BackofficeView.tsx`, `CourierView.tsx`, `StorefrontView.tsx` et les vues de suivi client.
- Le client Windows séparé est dans `apps/desktop-react-native/` (React Native 0.85 + React Native for Windows 0.85). Il utilise des contrôles natifs et ne contient pas de WebView.
- Le shell Windows actuel expose Accueil, Caisse, Catalogue, Stock, Commandes, Rapports, Contact, À propos et Affichage. Il possède déjà une API cliente Rust locale et plusieurs écrans métier, mais ce client est une implémentation séparée et incomplète par rapport à la surface fonctionnelle Web.
- L'installateur `installer/windows-pos.iss` installe actuellement le client RNW. Le binaire Store Server et le Signage Player restent des livrables séparés selon les scripts et workflows existants.
- L'ADR-002 décrit la cible RNW native mais son statut indique explicitement que la parité métier n'est pas terminée. La release installable ne doit donc pas être considérée comme une preuve de parité.

## Règles d'architecture non négociables

1. UI Windows : React Native for Windows et contrôles natifs. Aucun WebView, navigateur embarqué, runtime web ou lancement du POS Web dans une fenêtre.
2. Une seule autorité métier locale : Store Server Rust + PostgreSQL local pour les transactions LAN. Les postes clients n'accèdent jamais directement à PostgreSQL ni à Supabase pour les écritures métier.
3. Les appels UI passent par un client API versionné et typé. Les erreurs serveur et états de synchronisation restent visibles ; aucun succès optimiste avant commit durable.
4. Partager les types, règles métier et tests de domaine autant que possible via `crates/pos-core` et contrats générés/validés. Ne pas maintenir deux implémentations contradictoires de TVA, remises, permissions, ventes, COD, retours ou stock.
5. Réutiliser les tokens visuels, la hiérarchie, les libellés, les états, les rôles et les parcours du Web ; adapter les primitives aux contrôles natifs RNW. Français, anglais, arabe et RTL doivent être cohérents.
6. Le Signage Player reste un processus natif indépendant et facultatif. L'administration des playlists et écrans appartient au client POS natif ; le player ne doit pas être confondu avec l'écran d'administration.
7. Le Store Server est un service distinct. Il doit être installable/configurable depuis le même setup, mais ne doit pas démarrer comme serveur LAN actif sans rôle/configuration explicite. Une seule autorité serveur par magasin.
8. Ne pas annoncer le mode multiposte LAN tant que TLS, pairing, autorisation d'appareil, API réseau, fencing et tests de concurrence ne sont pas opérationnels.

## Matrice de parité fonctionnelle

La matrice doit être tenue à jour en comparant les capacités réelles du frontend Web avec les écrans RNW et les routes Store Server.

- [ ] Authentification, Google Sign-In, sélection organisation/magasin, changement de rôle, session et révocation.
- [ ] Accueil/tableau de bord selon rôle et permissions.
- [ ] Caisse : session, recherche catalogue, douchette toujours prête, panier, tickets suspendus/multipaniers, remises et plafonds, TVA, paiements espèces/carte/mixte, rendu monnaie, ticket, historique, annulation/retour autorisé, clôture Z.
- [ ] Catalogue : catégories, variantes, images, SKU/EAN/QR, création/édition, prix, TVA, archivage et recherche paginée/virtualisée.
- [ ] Stock : niveaux, mouvements, ajustements, inventaires et clôtures d'exercice.
- [ ] Achats : fournisseurs, bons de commande, réceptions transactionnelles et historique.
- [ ] Commandes e-commerce : séparation stricte comptes clients/personnel, états, préparation, livraison, suivi et historique.
- [ ] Livraisons/COD : tournées, livreurs, preuve, OTP, encaissement, rapprochement et retours.
- [ ] Backoffice : paramètres boutique, magasins, dépôts, caisses, membres, invitations, permissions, fiscalité/TVA, zones de livraison et publication storefront.
- [ ] Rapports : ventes, marges, activité, rapport Z, export CSV et audit.
- [ ] Affichage dynamique : playlists, médias, campagnes, écrans, cache, état runtime, audit et affectation du player.
- [ ] Paramètres appareil : imprimantes, tiroir, scanner, langue, thème, préférences et diagnostic.
- [ ] États transverses : chargement, vide, erreur récupérable, hors ligne, synchronisation en attente, permissions insuffisantes et confirmation des actions destructrices.

## Ordre d'exécution

### P0 — Baseline et inventaire vérifiable
- Geler la liste des parcours Web existants et leurs permissions.
- Relier chaque parcours aux composants RNW, routes Rust et tests.
- Identifier les routes métier absentes et les appels cloud directs interdits.
- Ajouter des tests de contrat et un tableau de couverture ; ne pas maquiller les éléments manquants.

### P1 — Shell Windows et ergonomie caisse
- Navigation par rôle, magasin et permissions cohérente avec Web.
- Caisse en disposition desktop : catalogue/recherche d'un côté, ticket et total visibles en permanence, actions de paiement clairement prioritaires.
- Multi-tickets persistants, scan clavier/HID sans perte de focus, raccourcis clavier et impression.
- Listes longues paginées/virtualisées ; ne pas charger tout le catalogue en mémoire.

### P2 — Parité métier par domaine
- Catalogue/stock/achats.
- Commandes, livraison, COD et retours.
- Rapports, administration, fiscalité et paramètres.
- Authentification, membres, multi-organisation et séparation client/personnel.
- Signage administration et player indépendant.

### P3 — LAN et packaging unifiés
- Service Store Server, PostgreSQL et Signage Player inclus dans un même installateur, chacun comme composant sélectionnable/configurable.
- Mode autonome : serveur local loopback si l'architecture locale le requiert, sans exposer le port LAN.
- Mode serveur principal : service LAN explicitement activé, TLS, pairing et contrôle d'autorité.
- Mode client : connexion à un serveur appairé, aucune écriture locale autonome non répliquée.
- Signage Player installé mais désactivé par défaut, activable sur les postes écran.
- Désinstallation propre avec protection des données et sauvegardes.

### P4 — Validation et release
- Typecheck, tests domaine, tests API/contrats, tests UI et build RNW Release.
- Smoke tests install/uninstall des trois composants et vérification des services démarrés selon le rôle choisi.
- Tests fonctionnels sur Windows propre : Google Sign-In, caisse, douchette, imprimante, tiroir, stock, commandes, réseau LAN et écran signage.
- Comparaison de la matrice de parité avant publication. Aucun tag stable si un parcours critique est absent ou si le setup n'installe pas les composants annoncés.

## Critères d'acceptation

- L'application Windows démarre sans navigateur ni WebView et affiche le POS FORSLOG réel, pas un shell technique.
- Un utilisateur peut effectuer les mêmes opérations métier autorisées que sur le Web, sous réserve des capacités de périphériques Windows.
- Une vente, ses paiements, son mouvement de stock, son audit et son outbox sont atomiques côté Store Server.
- Deux postes appairés partagent l'état transactionnel ; un poste non appairé/révoqué est refusé.
- L'installation standard prépare POS Desktop, Store Server et Signage Player ; seul le POS Desktop est lancé automatiquement. Les services et player sont activés par configuration.
- Chaque exigence est prouvée par un test, un workflow vert et/ou une recette Windows documentée.

## Politique de release

Les versions Windows actuelles restent des builds techniques du shell RNW tant que les critères ci-dessus ne sont pas atteints. Ne pas les présenter comme une version Windows complète équivalente au POS Web.
