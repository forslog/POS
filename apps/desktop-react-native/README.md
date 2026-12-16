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

| Méthode | Route | Usage |
|---|---|---|
| GET | `/health` | Santé du service |
| GET | `/ready` | Disponibilité PostgreSQL |
| GET | `/api/v1/demo/status` | État de la Démo |
| POST | `/api/v1/demo/start` | Démarrage persistant de la Démo |

Le client typé se trouve dans `src/api/storeApi.ts`. Les réponses d'erreur HTTP sont remontées à l'interface ; aucune vente ou mutation fictive n'est effectuée. Le module `apps/store-server/src/license.rs` vérifie des paquets signés, mais il n'est pas encore raccordé aux routes serveur : il ne constitue pas une activation utilisable.

## État fonctionnel

- [x] Shell React Native et navigation initiale.
- [x] Configuration app, Metro, Babel, TypeScript et RNW CLI.
- [x] Client API typé pour les routes existantes.
- [x] Santé, readiness et consultation/démarrage Démo.
- [x] Compte à rebours Démo dans l'en-tête, actualisé chaque seconde.
- [x] Projet natif `windows/` généré et compilé en Release sur Windows CI.
- [ ] Pairing, authentification et permissions.
- [ ] Écran QR/PIN et activation commerciale (backend d'émission/vérification non livré).
- [x] Accueil de première installation, Contact et À propos (coordonnées de support à configurer).
- [x] Contrôle automatique du serveur local au premier lancement et démarrage de l'essai depuis l'accueil.
- [ ] Import/export de récupération des données (y compris après expiration).
- [ ] Ouverture/reprise/clôture de caisse.
- [ ] Scan, panier, ventes, paiements et tickets.
- [ ] Catalogue, stock et inventaires.
- [ ] Commandes, livraisons, retours et remboursements.
- [ ] Achats, rapports et exports.
- [ ] Périphériques : imprimantes, scanners, tiroir-caisse.
- [ ] API LAN TLS, sessions multipostes et synchronisation.
- [ ] Migration Android vers React Native et partage des écrans.
- [ ] Recette métier, sécurité, accessibilité et release Windows.

## Limite importante

Le serveur Rust actuel expose seulement les routes listées ci-dessus et écoute sur loopback. Il n'expose pas encore d'API transactionnelle de caisse/stock. Les rubriques de navigation sont donc des espaces de migration, pas des écrans métier terminés. L'ancien client egui est abandonné et supprimé des pipelines. React Native Windows est la seule cible graphique Windows ; aucune interface WebView n'est admise.


## Validation de livraison Windows

La CI valide la compilation Release et publie l'exécutable RNW ainsi qu'un paquet MSIX **non signé** construit depuis le projet `.wapproj` généré par RNW. Le paquet non signé valide la chaîne de packaging, mais n'est pas une release distribuable : il faut encore signer avec le certificat éditeur de production, vérifier l'identité Publisher du manifeste, tester l'installation/mise à jour/désinstallation sur une machine Windows propre et publier les dépendances nécessaires. Ne jamais distribuer le certificat temporaire ou un paquet non signé.

Le vérificateur Ed25519 présent dans le serveur n'est pas encore appelé par la gate métier. L'activation commerciale QR/PIN reste indisponible tant que le challenge à usage unique, l'émission distante, la persistance sûre, la révocation/grâce hors ligne et les routes client ne sont pas raccordés.
