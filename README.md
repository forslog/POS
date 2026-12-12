# Maison Selsebil — Plateforme Unifiée POS Multi-Postes, E-Commerce COD & Gestion

Plateforme commerciale complète dédiée à la plomberie et quincaillerie (DZD, montants stockés en centimes entiers) avec domaine métier partagé, mode hors ligne (PWA + Outbox durable), intégration **Firebase Authentication** + **Supabase** via panneau administrateur dédié, et pipeline CI/CD GitHub Actions multi-cibles (**GitHub Pages**, **Windows `.exe`**, **Android `.apk`**, **GitHub Releases**).

---

## 1. Interfaces dédiées par rôle

Chaque rôle accède exclusivement à son espace métier dédié :

| Rôle | Interface(s) dédiée(s) | Capacités principales |
|---|---|---|
| **Visiteur (`guest`)** | Boutique publique & Suivi par jeton | Catalogue public, panier COD, suivi privé par `tracking_token` |
| **Client (`customer`)** | Boutique publique & Espace Client | Commandes COD / Click & Collect, suivi timeline, adresses, demandes de retour |
| **Vendeur (`cashier`)** | Caisse POS | Ouverture/clôture caisse (Ticket Z 80 mm + contrôle écart), scan code-barres caméra/USB (`/`), raccourci `F2`, remise plafonnée, impression ticket 80 mm |
| **Livreur (`courier`)** | Tournée Livreur | Colis strictement affectés, progression ordonnée, OTP + signature tactile `<canvas>`, encaissement COD idempotent hors ligne |
| **Gérant (`manager`)** | Back-Office Magasin & POS | Catalogue, stock, fournisseurs & achats, commandes COD, rapprochement caisse livreur, retours, rapports CSV/Z & sauvegarde JSON |
| **Admin (`admin`)** | Back-Office Administration | Gestion équipe & quotas, rapports financiers, **onglet dédié Firebase Auth & Supabase** |
| **Owner (`owner`)** | Back-Office Dirigeant, POS & Boutique | Supervision complète multi-magasins avec respect absolu de l’immutabilité des ventes |

---

## 2. Fonctionnalités principales

- **Barre inférieure dédiée par rôle (`RoleBottomBar`)** : barre responsive (barre fixe mobile/tablette, dock flottant centré desktop) affichant exclusivement les actions métier autorisées au rôle actif (`Boutique`/`Suivi`/`Panier` pour client/visiteur, `Caisse`/`Scanner`/`Tickets`/`Clôture Z` pour vendeur POS, `Tournée`/`Livrées`/`Échecs`/`Récap COD` pour livreur, et raccourcis + tiroir `Plus` filtré pour Gérant, Admin et Owner).
- **Panel dédié Boutique & Ticket 80 mm avec Logo (`ShopSettingsPanel`)** : onglet Back-Office dédié (`Boutique & Logo`, permissions `store.manage`) permettant de configurer le nom, slogan, coordonnées, NIF/RC, import de logo (upload local ou URL HTTPS) et l’affichage du logo sur la vitrine, les tickets de caisse POS 80 mm et les Tickets Z.
- **Caisse POS, Scanner Caméra & Ticket Z 80 mm** : lecteur code-barres caméra (`BarcodeDetector`) avec saisie manuelle EAN/SKU, vente POS verrouillée (aucune modification ni suppression, même par l’Owner), clôture de caisse avec calcul en direct du tiroir attendu et génération du **Ticket Z 80 mm imprimable**.
- **E-Commerce, Carnet d’adresses & COD** : 3 statuts indépendants (`order_status`, `delivery_status`, `payment_status`), carnet d’adresses client dynamique réutilisable au checkout, gestion dynamique des zones/tarifs par wilaya (`deliveries.manage_zones`), preuve de remise par code OTP et signature manuscrite `<canvas>`.
- **Gestion Équipe, Rapprochement Multi-Livreurs & Retours POS** : création/édition des membres et plafonds remise/remboursement (`users.manage` avec protection du dernier Owner), rapprochement caisse livreur multi-livreurs avec historique des écarts, et création de dossiers de retour compensatoires directement depuis le Back-Office ou la caisse POS.
- **Catalogue, Fournisseurs & Bons d’achat** : création/édition de produits (upload local ou URL + traçabilité média), création de fournisseurs et bons de commande avec réception directe en stock (`purchase_receipt`).
- **Rapports financiers, Exports CSV & Sauvegarde JSON** : calcul exact du CA TTC/HT, TVA 19%, COGS, marge brute, téléchargement CSV (UTF-8 BOM compatible Excel), réimpression Ticket Z des sessions, et export/restauration de sauvegarde complète JSON.
- **PWA Offline-First & Outbox Serveur** : `vite-plugin-pwa`, Web App Manifest (`standalone`), Service Worker Workbox, notification automatique de mise à jour (`Mettre à jour`), bouton d’installation intégré (`PWAInstallButton`), file Outbox durable et relais serveur idempotent (`/api/sync/push`).
- **Panneau Admin Firebase & Supabase** : onglet Back-Office dédié (`Firebase & Supabase`) relié aux routes serveur `/api/integrations/*` avec protection anti-SSRF, contrôle RBAC, clé publique `SUPABASE_PUBLISHABLE_KEY` (`VITE_SUPABASE_PUBLISHABLE_KEY`) et séparation stricte des clés secrètes (`service_role`, Firebase Admin) côté serveur.
- **Multilingue & Thèmes** : Français (défaut), Arabe (RTL) et Anglais, mode clair/sombre, responsive multi-écrans (mobile `390×844`, tablette `768×1024`, desktop `1440×900`).

---

## 3. Démarrage local & Scripts

```bash
# 1. Installer les dépendances
npm install

# 2. Copier les variables d'environnement serveur (optionnel en mode démo)
cp .env.example .env

# 3. Lancer le serveur unifié (Express + Vite sur port 3000)
npm run dev

# 4. Vérifier TypeScript et exécuter les tests domaine
npm run lint
npx tsx --test src/domain/*.test.ts

# 5. Build de production (racine ou sous-chemin GitHub Pages)
npm run build
VITE_BASE_PATH=/votre-depot/ npm run build
```

---

## 4. Pipeline CI/CD GitHub Actions & Publication GitHub Pages

- **Validation CI (`.github/workflows/ci.yml`)** : contrôle TypeScript (`npm run lint`), tests domaine (`src/domain/*.test.ts`), build Web racine et build sous-chemin GitHub Pages sur chaque PR / push (`main` ou `master`).
- **GitHub Pages sur GitHub Actions (`.github/workflows/pages.yml`)** : à chaque push sur `main` ou `master` (ou manuellement via `workflow_dispatch`), `actions/configure-pages@v5` résout le `base_path` GitHub Pages (`VITE_BASE_PATH`), génère le bundle PWA + `.nojekyll` + `404.html`, puis déploie via `actions/deploy-pages@v4`. Compatibilité `npm ci` / `npm install` automatique même sans `package-lock.json`.
  > **Étapes pour publier sur GitHub Pages** :
  > 1. Pousser le code sur votre dépôt GitHub (`main` ou `master`).
  > 2. Dans GitHub : **Settings → Pages → Build and deployment → Source = `GitHub Actions`**.
  > 3. Lancer (ou laisser s’exécuter automatiquement) le workflow **Pages — Déploiement GitHub Pages (Actions)**.
- **Releases Multiplateformes (`.github/workflows/release.yml`)** : sur tout tag `v*.*.*`, génère et publie dans **GitHub Releases** :
  - `maison-selsebil-web-<version>.zip` & `.tar.gz` (+ mise à jour GitHub Pages)
  - `maison-selsebil-win-<version>-setup.exe` (Electron + NSIS x64 avec `VITE_BASE_PATH=./`)
  - `maison-selsebil-<version>.apk` (Capacitor + Gradle Android SDK)
  - `SHA256SUMS.txt`

---

## 5. Documentation complémentaire

- [Cahier des Charges Final](docs/CAHIER_DES_CHARGES_FINAL.md)
- [Architecture & Décisions](docs/DECISIONS.md)
- [Guide Pipeline Releases](docs/RELEASE_PIPELINE.md)
- [Migration PostgreSQL / Supabase RLS](supabase/migrations/0001_initial_schema.sql)
