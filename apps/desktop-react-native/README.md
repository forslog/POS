# POS Windows — React Native natif

Cette application est la cible de migration du client Windows. Elle utilise React Native for Windows (RNW) et les composants natifs Fabric/XAML. Aucun WebView, WebView2, navigateur embarqué, Tauri ou egui n'est utilisé pour afficher l'interface.

## Version alignée

- React Native 0.85.3
- React Native Windows 0.85.4
- Nouvelle architecture Fabric uniquement (RNW 0.82+).

Référence officielle : https://microsoft.github.io/react-native-windows/docs/getting-started/

## Initialisation Windows

Depuis ce dossier, sur une machine Windows configurée avec Visual Studio 2026, .NET 10 et Windows App SDK 1.8 :

```powershell
npm install
npx react-native init-windows --overwrite
npm run windows
```

Pour générer la configuration native Windows, la CLI doit être exécutée sur un environnement Windows avec la toolchain Microsoft. Le dépôt contient le shell JS/TS et la configuration de dépendances ; le projet natif `windows/` et sa solution Visual Studio doivent être générés et compilés dans cet environnement avant de déclarer l'application installable.

## Scripts

- `npm start` : Metro.
- `npm run windows` : build/debug Windows natif.
- `npm run windows:release` : build Windows Release.
- `npm run typecheck` : vérification TypeScript.

## Migration fonctionnelle

Le shell actuel ne simule aucune vente. Il fournit la navigation de base et le diagnostic du serveur Rust local (`GET http://127.0.0.1:8765/health`). Les écrans métier doivent être portés progressivement depuis `apps/desktop-native` en réutilisant les règles de `crates/pos-core` et les contrats du serveur magasin.

Ordre de portage : authentification/session locale, sélection organisation/magasin, ouverture caisse, scan et panier, paiement/receipt, catalogue, stock, commandes/livraisons, retours, achats, rapports/clôture, paramètres et périphériques.

L'ancienne application egui reste la version de production tant que la parité fonctionnelle, les tests de périphériques et le packaging RNW ne sont pas validés.
