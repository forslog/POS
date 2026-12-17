# POS Windows — React Native for Windows natif

## Objectif et règles

Client Windows rendu par React Native for Windows (Fabric) et contrôles natifs. Aucun navigateur embarqué, WebView/WebView2, Tauri ou egui dans cette cible. Aucune dépendance TPM. Le serveur Rust local reste l'unique API métier ; le client n'accède ni à PostgreSQL ni directement aux tables métier Supabase.

## Versions

- React Native : 0.85.3 (peer dependency React 19.2.3)
- React Native Windows : 0.85.4
- TypeScript strict, Babel et Metro.
- Dépendances RN et presets épinglés sur la même ligne 0.85.

## Prérequis Windows

- Windows 11.
- Visual Studio 2026 avec le workload Desktop development with C++ et les composants Windows App SDK requis.
- .NET 10 SDK.
- Node.js 22 et npm.
- Toolchain Windows RNW correspondant à la version installée. Voir la documentation officielle : https://microsoft.github.io/react-native-windows/docs/getting-started/

## Initialiser et lancer

Depuis PowerShell, dans ce dossier :

```powershell
npm install
npm run windows:init
npm run windows
```

Build Release :

```powershell
npm run windows:release
```

Le script `windows:init` génère le dossier `windows/` et la solution native Visual Studio à partir de `app.json` et `react-native.config.js`. Le projet généré doit être compilé et vérifié en CI Windows. La cible livrable est le binaire RNW natif et son paquet de déploiement ; la simple présence du shell TypeScript ne constitue pas un exécutable installable.

## API Rust actuellement consommée

Base locale par défaut : `http://127.0.0.1:8765`.

Le client typé (`src/api/storeApi.ts`) et les écrans RNW (`src/auth/`, `src/pos/`, `src/catalog/`, `src/stock/`, `src/orders/`, `src/reports/`, `src/signage/`) consomment notamment :

| Domaine | Routes principales | Usage |
|---|---|---|
| Système & licence | `/health`, `/ready`, `/api/v1/installation/status`, `/api/v1/demo/*`, `/api/v1/license/*`, `/api/v1/devices*` | Santé, PostgreSQL, essai Démo, activation Ed25519 QR/PIN, appairage poste |
| Auth & sauvegarde | `/api/v1/auth/*`, `/api/v1/recovery/{export,verify,restore}` | Sessions locales Argon2id, RBAC, import/export de récupération |
| Caisse & impression | `/api/v1/stores/{store_id}/register*`, `/sales*`, `/returns`, `/printers/{print-sale,print-z-report,test}` | Ouverture/clôture Z, ventes, retours, aperçu et impression ESC/POS + tiroir RJ11 |
| Catalogue & stock | `/api/v1/stores/{store_id}/products*`, `/stock*`, `/stock-counts*`, `/suppliers`, `/purchase-orders*` | Scan QR/code-barres, catalogue, mouvements, inventaires, fournisseurs et achats |
| Commandes & sync | `/api/v1/stores/{store_id}/{delivery-zones,orders,cod}/*`, `/api/v1/sync/outbox*` | Livraisons, COD, outbox et acquittement durable |
| Affichage dynamique | `/api/v1/signage/{config,audit,monitors,media/*}` | Multi-écrans, campagnes planifiées et audit |

Les réponses d'erreur HTTP sont remontées à l'interface ; aucune vente ou mutation fictive n'est effectuée.

## État fonctionnel

- [x] Shell React Native, navigation par rôles et compte à rebours Démo.
- [x] Configuration app, Metro, Babel, TypeScript strict et RNW CLI.
- [x] Client API typé complet (`src/api/storeApi.ts`) + analyseur QR/code-barres & anti-rebond HID (`src/utils/scanner.ts`).
- [x] Santé, readiness PostgreSQL, consultation/démarrage Démo, activation Ed25519 QR/PIN et sauvegarde/restauration locale.
- [x] Appairage des postes, authentification locale Argon2id et permissions RBAC.
- [x] Parcours Caisse (`PosScreen`), Catalogue (`CatalogScreen`), Stock/Achats/Inventaires (`StockScreen`), Commandes/COD (`OrdersScreen`), Rapports/Outbox (`ReportsScreen`) et Affichage (`SignageScreen`).
- [x] Impression thermique ESC/POS (TCP réseau & spooler Windows RAW) + impulsion tiroir-caisse.
- [x] Projet natif `windows/` généré et compilé en Release sur Windows CI.
- [x] Cible de déploiement RNW non empaquetée auto-contenue ajoutée au pipeline, avec installateur EXE et archive portable soumis aux tests CI.
- [ ] Recette matérielle réelle (imprimantes, tiroir RJ11, douchettes HID, multi-écrans) — `BLOCKED_EXTERNAL`.
- [ ] API LAN TLS multiposte et migration Android vers React Native (`docs/PERIPHERALS_AND_ANDROID_RN_PLAN.md`).
- [ ] Signature Authenticode MSIX/EXE et recette d'installation/mise à jour sur machine Windows vierge.

## Limite importante

Le serveur Rust écoute volontairement sur loopback (`127.0.0.1`) tant que le TLS LAN et le transport chiffré multiposte ne sont pas livrés. L'ancien client egui est abandonné et supprimé des pipelines. React Native Windows est la seule cible graphique Windows ; aucune interface WebView n'est admise.

## Validation de livraison Windows

La CI vise deux modes de déploiement RNW :

- `POS-Setup-vX.exe` : installateur Inno Setup de l'application Windows native non empaquetée, avec runtime Windows App SDK auto-contenu ; le pipeline vérifie l'installation et la désinstallation silencieuses sur le runner Windows.
- `pos-windows-rnw-portable-vX-win-x64.zip` : dossier portable complet ; ne pas extraire uniquement `ForslogPOSWindows.exe`, ses DLL et ressources doivent rester à côté.
- `pos-windows-rnw-vX-win-x64.zip` : paquet MSIX construit depuis le projet `.wapproj` généré par RNW.

L'installateur EXE et le MSIX restent non signés Authenticode/Appx tant que les certificats de signature correspondants ne sont pas configurés. Windows peut donc afficher un avertissement SmartScreen ; ne pas présenter ces artefacts comme signés. Le test install/uninstall de CI ne remplace pas la recette fonctionnelle du POS, du serveur local, des imprimantes, tiroirs RJ11, douchettes HID et multi-écrans sur une machine Windows propre. L'exécutable `pos-store-server.exe` et ses scripts d'installation restent distribués séparément (`apps/store-server/install-windows.ps1`).

