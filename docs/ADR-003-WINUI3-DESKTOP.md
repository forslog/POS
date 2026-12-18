# ADR-003 — Client Windows natif WinUI 3

- Statut : décision active sur `main`
- Date : 18 décembre 2026
- Remplace : le choix de technologie UI Windows de l'ADR-002.
- Ne remplace pas : les règles métier, la sécurité, les contrats fonctionnels ni les données existantes.

## Contexte

FORSLOG POS cible Windows uniquement. La priorité produit est une interface desktop/tactile visuellement riche et fluide, sans navigateur embarqué, WebView ni dépendance à un service cloud pour les opérations locales.

Toutes les modifications de ce chantier sont réalisées directement sur la branche `main`. Aucune branche de développement ni PR ne doit être utilisée pour ce projet.

## Décision UI

- Client Windows : WinUI 3, C#, .NET 10, XAML et MVVM.
- Animations : XAML et Windows Composition, courtes, fluides et non bloquantes.
- Cible : x64, Windows 10 2004 minimum, Windows 11 recommandé.
- Le projet utilise Windows App SDK 2.7.2 en déploiement self-contained.
- .NET est publié en self-contained.
- Aucun WebView, navigateur embarqué ou runtime JavaScript n'est embarqué dans le client natif.

## Architecture métier

- Interface : WinUI 3.
- API locale : serveur Rust existant, exposé sur loopback.
- Autorité métier : Rust pour les permissions, les calculs, les transactions et les identifiants.
- Persistance : PostgreSQL local, accessible exclusivement par le serveur Rust.
- Supabase/Internet : fonctions cloud facultatives ; la caisse locale et l'authentification locale doivent fonctionner hors ligne.
- Web/PWA : canal séparé, sans dépendance de l'application Windows.

## Exigence absolue de distribution autonome

L'installateur final doit être un unique package EXE hors ligne, autonome, et ne doit télécharger, appeler ou lancer aucun installateur tiers pendant l'installation. Aucun prérequis ne doit être demandé à l'utilisateur.

Le package de production devra contenir et installer silencieusement, selon les licences de redistribution applicables :

1. Le client WinUI 3 et toutes ses dépendances applicatives.
2. Le runtime .NET 10 nécessaire, publié en self-contained.
3. Les binaires locaux Windows App SDK nécessaires, via `WindowsAppSDKSelfContained=true`.
4. Le runtime Visual C++ x64 si un binaire livré en dépend, intégré comme payload hors ligne.
5. Le serveur Rust compilé en Release.
6. Le moteur PostgreSQL et les outils nécessaires à son initialisation, embarqués dans le package, avec version, licences, migrations, service local, sauvegarde et mise à niveau maîtrisés.
7. Les ressources, icônes, modèles et fichiers de configuration par défaut.

L'installation doit fonctionner sans Internet sur un Windows propre, sans Visual Studio, Node.js, Rust, .NET SDK, PostgreSQL, Windows App Runtime ou outil tiers préinstallé. Les seuls prérequis autorisés sont ceux du système d'exploitation Windows et du matériel pris en charge.

Le build peut utiliser NuGet, Cargo et les outils Microsoft en CI ; ces outils de développement ne doivent jamais être requis sur le poste client. Les dépendances redistribuées doivent être épinglées, auditées, accompagnées de leurs notices/licences et mises à jour avec FORSLOG POS. Aucun secret de développement ou jeton CI ne doit être inclus.

## Packaging

- Format : Inno Setup EXE unique, avec tous les payloads hors ligne.
- Installation : élévation administrative uniquement lorsque nécessaire pour installer le service local et les composants système.
- PostgreSQL : initialisation idempotente, compte de service dédié à privilèges minimaux, écoute loopback uniquement, secrets générés localement et stockage protégé.
- Rust Store Server : service Windows local, démarrage automatique, arrêt propre et journalisation.
- Données : conservées lors des mises à jour et désinstallations ; aucune suppression automatique des données métier.
- Mise à niveau : sauvegarde vérifiée, migrations réversibles ou procédure de restauration documentée, arrêt/redémarrage contrôlé des services.
- Désinstallation : demande explicite avant suppression éventuelle des données magasin.
- Pas de téléchargement, winget, Chocolatey, bootstrapper ou installation runtime depuis Internet.

## Invariants

1. Le client ne se connecte jamais directement à PostgreSQL.
2. Aucun calcul financier ni contrôle de permission ne fait autorité dans l'interface.
3. Une vente n'est validée visuellement qu'après confirmation durable par le serveur.
4. Le serveur reste lié à loopback tant que TLS, pairing et identité des appareils LAN ne sont pas implémentés.
5. Les secrets privilégiés ne sont jamais intégrés dans le client.
6. Les comptes locaux et les fonctions de caisse doivent rester utilisables sans connexion cloud.
7. Aucune suppression de l'ancien client avant la parité, les tests matériels et la validation de l'installateur autonome.

## Structure cible

```text
apps/desktop-winui/
  Api/
  Components/
  Themes/
  ViewModels/
  Views/
  Services/
  Assets/
apps/store-server/       # Rust
crates/pos-core/
crates/pos-infra/
crates/pos-signage/
installer/               # package EXE offline
```

## Critères de sortie

- Build Release reproductible sur runner Windows.
- Test d'installation sur Windows propre, hors ligne et sans runtimes préinstallés.
- Authentification locale, permissions et contexte magasin validés.
- Caisse, panier persistant, taxes, remises, paiements, clôture et reprise après crash testés.
- Scanner HID, imprimantes, tiroir et multi-écrans testés sur matériel réel.
- Sauvegarde/restauration et mise à niveau PostgreSQL testées.
- Inventaire logiciel et notices de licences livrés.
- Aucune connexion Internet nécessaire pour installer, démarrer et encaisser localement.
