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
  - Vérifie l’état des variables serveur (`FIREBASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), valide strictement les hôtes HTTPS (protection anti-SSRF) et le rôle acteur, et exécute des tests de joignabilité côté serveur sans jamais exposer de clé privée dans le navigateur.
  - Le relais serveur `POST /api/sync/push` reçoit les lots Outbox de manière idempotente et les transmet à Supabase (`outbox_events`) ou au journal local serveur (`.data/sync-ledger.json`).

---

## 5. Matrice des Rôles & Interfaces Dédiées (RBAC)

Chaque interface est dédiée à son rôle spécifique afin d’éviter toute fuite fonctionnelle :

| Espace / Capacité | Owner | Admin | Gérant | Vendeur | Livreur | Client | Visiteur |
|---|---|---|---|---|---|---|---|
| Boutique publique | Oui | Non | Non | Non | Non | Oui | Oui |
| Suivi par jeton & Compte client | Non | Non | Non | Non | Non | Oui | Jeton uniquement |
| Caisse POS, Scanner & Ticket Z 80 mm | Oui | Non | Oui | Oui (plafonné) | Non | Non | Non |
| Back-Office Gestion & Fournisseurs | Oui | Oui | Magasin | Non | Non | Non | Non |
| Rapports financiers, CSV & Backup JSON | Oui | Oui | Oui | Non | Non | Non | Non |
| Panel Firebase & Supabase | Oui | Oui | Non | Non | Non | Non | Non |
| Espace Livreur (colis affectés + signature) | Non | Non | Non | Non | Oui | Non | Non |
| Modifier/Supprimer vente finalisée | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** |

---

## 6. Protocole Offline-First, PWA & Outbox Durable

- **PWA Installable & Mises à jour** : `vite-plugin-pwa`, Web App Manifest (`standalone`), icônes 192×192, 512×512 (`any` & `maskable`), `apple-touch-icon.png`, cache Workbox, bouton d’installation in-app (`PWAInstallButton`) et alerte de mise à jour (`Mettre à jour`).
- **Sauvegarde portable JSON** : export et restauration validée (`schemaVersion=1`) directement depuis le Back-Office.
- En mode connecté, les ventes POS, réceptions fournisseur et encaissements COD sont persistés et marqués `acked`.
- En cas de coupure réseau, chaque opération autorisée est enregistrée dans la file **Outbox** avec UUID, `idempotency_key` et empreinte `payload_hash` (`status = 'pending'`), puis synchronisée vers `/api/sync/push` à la reconnexion.

---

## 7. Pipeline CI/CD, GitHub Pages (Actions) & GitHub Releases

- **CI (`.github/workflows/ci.yml`)** : validation automatique sur chaque PR et push `main` (`npm run lint`, tests unitaires domaine `npx tsx --test src/domain/*.test.ts`, builds racine et sous-chemin GitHub Pages).
- **GitHub Pages sur GitHub Actions (`.github/workflows/pages.yml`)** : déclenché sur push `main`, configure `VITE_BASE_PATH` via `actions/configure-pages@v5`, génère `.nojekyll` et `404.html`, puis déploie via `actions/deploy-pages@v4`.
- **CD & Releases (`.github/workflows/release.yml`)** : déclenché sur tag `v*.*.*` ou `workflow_dispatch` :
  - **Web** : build `dist/`, archivage `.zip`/`.tar.gz` et déploiement vers **GitHub Pages (GitHub Actions)**.
  - **Windows (`.exe`)** : packaging NSIS x64 sur `windows-latest` via `packaging/desktop/` (`VITE_BASE_PATH=./`).
  - **Android (`.apk`)** : build Gradle sur `ubuntu-latest` avec Java 17 et Android SDK.
  - **GitHub Releases** : génération de `SHA256SUMS.txt` et publication versionnée automatique incluant Web, `.exe`, `.apk` et notes de version.

---

## 8. Critères d'Acceptation Vérifiés

1. Suite de tests unitaires domaine (`src/domain/rules.test.ts`) : calculs entiers DZD, immutabilité absolue des ventes pour tous les rôles, plafonds de retour, inspection avant remise en stock, idempotence COD, création/édition produit, réception bon d’achat, Ticket Z / écart caisse, validation backup JSON, marge/TVA/CSV, et isolation stricte par rôle.
2. Vérification navigateur multi-écrans sur **Desktop (`1440×900`)**, **Tablette (`768×1024`)** et **Mobile (`390×844`)** : commande COD + suivi par jeton, vente POS + scanner code-barres + ticket 80 mm + Ticket Z, création produit & réception fournisseur + rapports CSV/JSON, panneau Admin Firebase & Supabase (`/api/integrations/*`), tournée livreur + signature `<canvas>`.
3. Validation TypeScript (`tsc --noEmit`) et build de production (`vite build`) sans erreur.

