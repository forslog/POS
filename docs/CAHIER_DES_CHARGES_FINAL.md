# Cahier des Charges Final — Maison Selsebil (POS Multi-Postes, E-Commerce, COD & Gestion Commerciale)

**Version :** 2.0 (Consolidée) — 11 décembre 2026  
**Statut :** Spécification finale unifiée et implémentation de référence  
**Langues prises en charge :** Français (par défaut), Arabe (RTL), Anglais  
**Devise :** Dinar Algérien (DZD), stockée exclusivement en unités mineures entières (centimes)

---

## 1. Vision & Périmètre du Produit

Maison Selsebil est une plateforme commerciale unifiée dédiée au commerce de quincaillerie et plomberie, partageant un domaine métier unique entre cinq espaces sécurisés :

1. **Boutique publique (E-Commerce)** : catalogue, recherche instantanée, filtres par catégorie, fiches produits, panier persistant, retrait magasin (`click_and_collect`) et livraison à domicile avec **paiement en espèces à la livraison (COD)**.
2. **Espace Client & Suivi de Commande** : suivi public protégé par jeton aléatoire non devinable (`tracking_token`), historique des commandes, adresses de livraison et demandes de retour.
3. **Caisse POS Web / Desktop** : ouverture et clôture de session de caisse avec comptage et justification d’écart, scan code-barres, raccourcis clavier (`/` recherche, `F2` encaissement), remises plafonnées par rôle, tickets de caisse et **immutabilité absolue des ventes finalisées**.
4. **Back-Office de Gestion** : tableau de bord, catalogue & journal de stock append-only, traitement des commandes web, zones tarifaires par wilaya, rapprochement caisse livreur, pipeline des retours, matrice RBAC/quotas, console Outbox/Sync et **Panneau d’Administration Firebase Auth & Supabase**.
5. **Application Livreur** : tournée strictement limitée aux livraisons affectées, progression ordonnée des étapes, preuve de remise avec code OTP, encaissement COD idempotent et fonctionnement hors ligne via Outbox.

---

## 2. Direction Artistique & Ergonomie

- **Identité visuelle (Ghibli-inspired & Artisanale)** : atmosphère chaleureuse et rassurante pour la boutique, l’accueil et les états vides (palette naturelle crème `#F9F7F2`, vert forêt/sauge `#2F684E`, terracotta `#B85D3B`, typographie éditoriale `Fraunces` + `Plus Jakarta Sans` + `IBM Plex Sans Arabic`).
- **Interface POS & Back-Office** : sobre, épurée, à fort contraste, chiffres tabulaires (`JetBrains Mono`), sans illustrations décoratives dans les zones critiques d’encaissement.
- **Intégrité des médias** : distinction explicite entre photographie réelle du produit vendu et schéma technique atelier ; fallback sans image cassée garanti.
- **Accessibilité & Thèmes** : prise en charge du mode clair/sombre (`@custom-variant dark`), navigation clavier, cibles tactiles adaptées au mobile et bascule dynamique LTR / RTL pour l’arabe.

---

## 3. Modèle de Données & Invariants Non Négociables

### 3.1 Immutabilité absolue des ventes finalisées
- Une vente POS finalisée (`status = 'completed'`) et ses lignes (`sale_lines`) sont **strictement immuables** pour tous les rôles (`Owner`, `Admin`, `Gérant`, `Vendeur`), tant dans le domaine applicatif que par triggers PostgreSQL (`prevent_finalized_sale_mutation`).
- Toute correction après finalisation passe exclusivement par un document compensatoire séparé (**retour / remboursement / avoir**) référençant la vente d’origine.

### 3.2 Journal de stock append-only
- Les soldes par dépôt (`warehouse_id`) sont calculés par somme des mouvements traçables (`purchase_receipt`, `pos_sale`, `web_reservation`, `web_release`, `return_restock`, `adjustment`, `transfer`).
- Un article retourné ne réintègre le stock disponible qu’après réception et inspection confirmée (`resellable`).

### 3.3 Séparation des statuts E-Commerce & Règles COD
- Chaque commande web maintient trois dimensions indépendantes :
  - `order_status` (`draft`, `placed`, `accepted`, `preparing`, `ready_for_dispatch`, `completed`, `cancelled`, `rejected`)
  - `delivery_status` (`not_scheduled`, `scheduled`, `assigned`, `picked_up`, `in_transit`, `out_for_delivery`, `delivered`, `delivery_failed`, `return_in_progress`, `returned_to_store`)
  - `payment_status` (`pending_collection`, `partially_collected`, `collected`, `collection_failed`, `refunded`, `cancelled`)
- Une commande COD confirmée porte `payment_status = 'pending_collection'` jusqu’à l’encaissement effectif.
- Chaque encaissement COD porte une clé d’idempotence unique ; une répétition avec un payload différent est rejetée (`ERR_IDEMPOTENCY_CONFLICT`).
- Le rapprochement de caisse livreur détecte tout écart et exige une justification écrite.

---

## 4. Architecture Sécurité, Firebase Auth & Supabase

- **Firebase Authentication (Identité uniquement)** : UID stocké en `text` (claim `sub`), claim `role = "authenticated"` requis pour l’intégration Supabase Third-Party Auth. Aucune utilisation de Firestore ou Firebase Storage pour les données métier.
- **Supabase (PostgreSQL, Realtime, Storage)** : isolation multi-tenant stricte par `organization_id` et politiques RLS (`supabase/migrations/0001_initial_schema.sql`).
- **Panneau Admin Firebase & Supabase (`/api/integrations/*`)** :
  - Permet aux rôles `Owner` et `Admin` de configurer les identifiants projet non secrets (Firebase `projectId`, `authDomain`, `appId`, fournisseurs Auth ; Supabase `projectUrl`, `projectRef`, région, buckets Storage public/privé, Realtime, taille de lot Outbox).
  - Vérifie l’état des variables serveur (`FIREBASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) et exécute des tests de joignabilité côté serveur sans jamais exposer ni saisir de clé `service_role` ou clé privée Admin SDK dans le navigateur.

---

## 5. Matrice des Rôles & Permissions (RBAC)

| Espace / Capacité | Owner | Admin | Gérant | Vendeur | Livreur | Client |
|---|---|---|---|---|---|---|
| Boutique publique & suivi | Oui | Oui | Oui | Oui | Oui | Oui |
| Espace client personnel | Aperçu | Aperçu | Non | Non | Non | Oui |
| Caisse POS | Oui | Oui | Oui | Oui (plafonné) | Non | Non |
| Back-Office Gestion | Complet | Délégué | Magasin | Non | Non | Non |
| Espace Livreur (colis affectés) | Aperçu | Non | Aperçu | Non | Oui | Non |
| Panel Firebase & Supabase | Oui | Oui | Non | Non | Non | Non |
| Modifier/Supprimer vente finalisée | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** |

---

## 6. Protocole Offline-First & Outbox Durable

- En mode connecté, les ventes POS et opérations de livraison sont persistées et marquées `acked`.
- En cas de coupure réseau, chaque opération autorisée est enregistrée dans la file **Outbox** avec UUID, `idempotency_key` et empreinte `payload_hash` (`status = 'pending'`).
- À la reconnexion, le moteur de synchronisation rejoue les événements de manière idempotente sans créer de doublon et met à jour l’état UI vers `Synchronisé`.

---

## 7. Pipeline CI/CD & Publication GitHub Releases

- **CI (`.github/workflows/ci.yml`)** : validation automatique sur chaque PR et push `main` (`npm run lint`, tests unitaires domaine `npx tsx --test src/domain/rules.test.ts`, build `npm run build`).
- **CD & Releases (`.github/workflows/release.yml`)** : déclenché sur tag `v*.*.*` ou `workflow_dispatch` :
  - **Web** : build `dist/`, archivage `.zip`/`.tar.gz` et déploiement vers **GitHub Pages**.
  - **Windows (`.exe`)** : packaging NSIS x64 sur `windows-latest` via `packaging/desktop/`.
  - **Android (`.apk`)** : build Gradle sur `ubuntu-latest` avec Java 17 et Android SDK.
  - **GitHub Releases** : génération de `SHA256SUMS.txt` et publication versionnée automatique incluant Web, `.exe`, `.apk` et notes de version.

---

## 8. Critères d'Acceptation Vérifiés

1. Suite de tests unitaires domaine (`src/domain/rules.test.ts`) : calculs entiers DZD, immutabilité absolue des ventes pour tous les rôles, plafonds de retour, inspection avant remise en stock, idempotence COD et détection d’écarts, isolation d’accès par rôle.
2. Vérification navigateur de bout en bout sur desktop (`1440×900`) et mobile (`390×844`) : commande COD + suivi par jeton, vente POS + verrou d’immutabilité, panneau Admin Firebase & Supabase (`/api/integrations/*`), tournée livreur hors ligne + reprise Outbox.
3. Validation TypeScript (`tsc --noEmit`) et build de production (`vite build`) sans erreur.
