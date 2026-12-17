# Recettes Périphériques Terrain & Migration Android React Native (P2)

Dernière mise à jour : 17 décembre 2026 — Branche `main`.

## 1. Recette terrain des périphériques matériels (Windows / LAN)

| Périphérique | Implémentation actuelle | Test unitaire / contrat | Recette terrain requise (`BLOCKED_EXTERNAL`) |
|---|---|---|---|
| **Douchette USB-HID / QR** | `apps/desktop-react-native/src/utils/scanner.ts` (`extractScanIdentifiers`, `resolveScannedProduct`, anti-rebond `< 120 ms`) câblé dans `PosScreen`, `CatalogScreen`, `StockScreen` | `npm test` (`src/domain/rnw-integration.test.ts` + `src/domain/rules.test.ts`) | Tester 100 scans rapides continus EAN-13, Code-128 et QR JSON/URL sur lecteur physique configuré en clavier FR/EN (`Suffixe Entrée`). |
| **Imprimante thermique ESC/POS réseau (TCP:9100)** | `apps/store-server/src/printer.rs` (`PrinterTarget::Tcp`, largeur 32/42/48 col., `ESC @`, `GS V` coupe partielle, timeout 5 s) | `cargo test --manifest-path apps/store-server/Cargo.toml` | Imprimer un ticket test, une vente complète et un rapport Z sur Epson TM-T20III / Xprinter 80 mm et 58 mm ; vérifier accents (`fold_accents`), alignement et coupe. |
| **Imprimante USB Windows (Spooler RAW)** | `apps/store-server/src/printer.rs` (`#[cfg(windows)]` `winspool.drv` `OpenPrinterW` / `StartDocPrinterW` RAW) | Compilation Win32 via CI `windows-latest` | Imprimer sur pilote Generic/Text-Only ou spooler constructeur sans blocage UAC ni spool bloqué après coupure papier. |
| **Tiroir-caisse RJ11** | Impulsion `ESC p 0x00 0x19 0xFA` conditionnée à `open_drawer = true` sur `/printers/test` et `/printers/print-sale` | Assertion binaire ESC/POS dans `printer.rs` | Vérifier l'ouverture mécanique du tiroir connecté à l'imprimante thermique uniquement lors des paiements espèces/mixtes ou test explicite. |
| **Affichage dynamique multi-écrans** | `apps/signage-player` (WPF Windows) + `signage_access_gate` (`x-pos-admin-token` ou session appairée `signage.view`/`signage.manage` avec périmètre organisation/magasin) | Router test `signage_admin_routes_fail_closed_and_accept_valid_admin_token` | Valider la détection multi-moniteurs (`x`, `y`, `device_path`), la lecture média locale hors ligne et le changement de campagne horaire. |

## 2. Préparation de la migration Android : Capacitor -> React Native

### État actuel
- **Android distribué actuellement** : conteneur Capacitor (`capacitor.config.ts`, `.github/workflows/ci.yml` job `build-android`), embarquant le bundle Web/PWA (`VITE_SUPABASE_*`). Il ne se connecte pas au `store-server` local et reste séparé de `apps/desktop-react-native`.
- **Cible ADR-002** : partager les écrans métier et le client API (`apps/desktop-react-native/src/`) entre React Native for Windows et React Native Android.

### Inventaire de portabilité de `apps/desktop-react-native/src/`
Tous les modules suivants n'importent **aucune API spécifique à Windows** (uniquement `react`, `react-native` cœur — `View`, `Text`, `TextInput`, `Pressable`, `ScrollView`, `StyleSheet` — et `fetch`) :
- `src/api/storeApi.ts` — client REST typé v1 + génération d'erreurs structurées
- `src/utils/scanner.ts` — analyse codes-barres / QR JSON / URLs + anti-rebond HID
- `src/auth/LocalAuthPanel.tsx` — connexion hors ligne, changement de mot de passe, comptes & permissions
- `src/pos/PosScreen.tsx` — session caisse, scan, remises, encaissement, retours, impression ESC/POS
- `src/catalog/CatalogScreen.tsx` — catalogue & prix versionnés
- `src/stock/StockScreen.tsx` — balances, mouvements, inventaires, fournisseurs & bons d'achat
- `src/orders/OrdersScreen.tsx` — zones de livraison, commandes, COD & rapprochement
- `src/reports/ReportsScreen.tsx` — rapports Z & console d'outbox
- `src/signage/SignageScreen.tsx` & `src/signage/BannerEditor.tsx` — campagnes & écrans

### Prérequis bloquants avant de basculer Android sur React Native
1. **TLS LAN authentifié sur `store-server`** : `store-server` écoute actuellement sur `127.0.0.1` uniquement (`config_refuses_plaintext_lan_binding`). Un terminal Android sur le réseau du magasin exige HTTPS/TLS LAN (certificat local épinglé ou CA locale) avant d'ouvrir l'écoute hors loopback.
2. **Stockage sécurisé Android** : adapter la conservation des jetons de poste/session vers Android Keystore (sans contourner `device_gate` ni exposer `admin_token` sur le réseau).
3. **Bootstrap natif Android RN** : ajouter le projet Gradle React Native (`android/` RN ou workspace partagé) et vérifier le build APK release signé en CI avant de décommissionner le pipeline Capacitor actuel.
