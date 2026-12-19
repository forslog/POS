# Migration Windows — WinUI 3 et installateur autonome

Toutes les modifications de ce chantier sont réalisées directement sur `main`. Ne pas créer de branche de développement ou de PR.

Architecture : [ADR-003](ADR-003-WINUI3-DESKTOP.md)

## Objectif

Remplacer progressivement la couche UI Windows React Native Windows par un client WinUI 3 natif, tout en conservant les contrats métier Rust. La version finale doit être distribuée par un seul installateur EXE autonome et fonctionner hors ligne sur un Windows propre.

## État du dépôt

- `apps/store-server/` : serveur métier Rust.
- `crates/pos-core/` et `crates/pos-infra/` : logique et infrastructure partagées.
- `apps/desktop-react-native/` : ancien client Windows, référence de parcours jusqu'à la bascule.
- `src/` : Web/PWA distincte.
- `installer/windows-pos.iss` : Inno Setup actuellement lié à l'ancien exécutable ; il doit être adapté au nouveau client et aux services locaux.
- `apps/desktop-winui/` : nouveau squelette WinUI 3, .NET 10 et Windows App SDK self-contained.

## Phases

### W0 — Fondation

- [x] Ajouter le projet WinUI 3 natif.
- [x] Ajouter le shell de navigation initial.
- [x] Ajouter le client HTTP typé de santé.
- [x] Documenter l'architecture et l'exigence d'installation hors ligne.
- [x] Configurer .NET self-contained et Windows App SDK self-contained.
- [x] Vérifier le build réel sur Windows (GitHub Actions run 50412992071 : Debug et Release x64 PASS).
- [ ] Vérifier l'exécution sur un poste propre sans runtime préinstallé.
- [x] Ajouter le contrôle UI de `/health` et `/ready` (PostgreSQL + état migrations).
- [x] First-run, bootstrap Owner, login local, validation `/auth/me`, changement obligatoire de mot de passe et logout dans WinUI.
- [x] Approbation explicite du terminal via le jeton administrateur local et route pairing Rust.
- [x] Protection du jeton terminal par Windows Credential Manager ; aucun fichier texte.
- [x] Liste des boutiques autorisées par les memberships et contrôle final `/stores/{id}/access` par Rust.
- [ ] Persistance sûre de la session utilisateur (le token de session reste actuellement en mémoire et l'utilisateur se reconnecte au redémarrage).
- [ ] Vérifier sur Windows réel le pairing, lecture/écriture Credential Manager, révocation et sélection magasin.

### W1 — Design system et shell

- [x] Navigation adaptée aux permissions reçues du serveur (affichage masqué selon le magasin actif).
- [ ] Thèmes clair/sombre, tokens, typographie et icônes.
- Composants réutilisables, tableaux, cartes, notifications et dialogues.
- DPI, tactile, clavier/souris, focus visible et RTL.
- Animations XAML/Composition sobres, profilées et désactivables.

### W2 — Serveur local et identité

- Implémenter le service Windows Rust avec démarrage automatique et arrêt propre.
- Implémenter le cycle de vie PostgreSQL local : initialisation, compte de service dédié, migrations versionnées, sauvegarde et restauration.
- Écoute loopback uniquement jusqu'à livraison de TLS, pairing et identité des appareils LAN.
- Authentification locale, sessions, rôles et scopes vérifiés côté Rust.
- First-run et connexion WinUI implémentés ; le terminal doit être approuvé, son secret protégé dans Credential Manager et le magasin choisi via le contrôle Rust.
- Le cloud reste facultatif pour les opérations locales.

### W3 — Caisse prioritaire

- [x] Ouverture/clôture session, lecture de caisse, catalogue/scan API, panier multi-lignes, tickets suspendus, paiement, reçu aperçu, rapport Z et validation idempotente (première version UI).
- [ ] Recette réelle de tous les scénarios de caisse, imprimantes et erreurs.
- Catalogue, recherche et scan HID.
- Panier multi-tickets persistant.
- Quantités, TVA, remises et règles métier côté serveur.
- Paiements espèces/carte/mixte et rendu.
- Validation uniquement après commit serveur.
- Impression ESC/POS, tiroir, historique et clôture Z.
- Tests d'idempotence, double-clic, panne serveur et reprise après crash.

### W4 — Modules métier

- [x] Première vue catalogue WinUI : rechercher, créer, sélectionner et modifier article avec contrôle de version (build CI en cours).
- [x] Première vue stock/inventaire : soldes, ajustements idempotents, démarrage et comptage, finalisation atomique, annulation (build CI en cours).
- [ ] Catalogue complet : variantes, images et gestion étendue des codes-barres.
- Fournisseurs, achats et réceptions partielles.
- Commandes, livraison, COD, OTP et retours.
- [x] Première vue Rapports : sessions, rapport Z, marges, analyse rentabilité et export CSV (compilation/test fonctionnel à confirmer).
- [ ] Rapports avancés, filtres complets, exports audit et backoffice.
- Administration du Signage Player.

### W5 — Matériel et performances

- Scanner HID et focus clavier permanent.
- Imprimantes USB/réseau et spooler Windows.
- Tiroir-caisse et multi-écrans.
- Virtualisation, pagination, recherche asynchrone et cache d'images.
- Profilage du démarrage, mémoire, rendu et latence des interactions.

### W6 — Installateur EXE totalement autonome

- Publier WinUI avec .NET self-contained.
- Inclure le Windows App SDK app-local.
- Inclure le runtime VC++ x64 si nécessaire.
- Compiler le serveur Rust en Release et l'installer comme service.
- Embarquer les binaires PostgreSQL et outils nécessaires, sans téléchargement.
- Inclure migrations, scripts de sauvegarde/restauration et ressources.
- Construire un seul EXE Inno Setup contenant tous les payloads.
- Tester l'installation hors ligne sur une VM Windows propre sans Visual Studio, Node, Rust, .NET, PostgreSQL ni Windows App Runtime.
- Vérifier installation, redémarrage, mise à niveau, réparation, désinstallation et conservation des données.

### W7 — Bascule

- Compléter la matrice de parité.
- Recette complète sur Windows propre et matériel réel.
- Conserver l'ancien client jusqu'à validation.
- Retirer RNW et ses workflows dans un changement sur `main`, après recette.

## Organisation cible

```text
apps/desktop-winui/
  Api/
  Components/
  Themes/
  ViewModels/
  Views/
  Services/
  Assets/
apps/store-server/
crates/pos-core/
crates/pos-infra/
crates/pos-signage/
installer/
src/                         # Web/PWA distincte
```

## Règles de qualité

- Aucun appel HTTP synchrone sur le thread UI.
- Annulation des requêtes lors de la fermeture ou du changement de vue.
- Pas de succès optimiste pour les opérations financières.
- DTO distincts des modèles de vue.
- Permissions et calculs métier autoritaires côté Rust.
- États chargement, vide, erreur, hors ligne et accès refusé couverts.
- Versions des runtimes et composants embarqués épinglées et mises à jour par FORSLOG POS.
- Notices de licences et inventaire SBOM conservés avec chaque release.

## Audit fonctionnel de référence

- Audit détaillé Web, POS, boutique e-commerce, règles métier, rôles/permissions, API Rust, sécurité et matrice de parité : [WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md](WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md).
- L'audit distingue les fonctions réellement exposées dans le Web, les modules désactivés et les contrats disponibles dans le Store Server. Il sert de référence pour les tests de parité WinUI.

## État réel

Le dépôt contient le shell WinUI, les parcours de bootstrap/authentification, l'approbation terminal, le périmètre magasin, le garde licence/démo et les premières vues POS, catalogue et inventaire. Le run Windows 50416102189 compile ces vues et est encore en cours de vérification. Les vues métier restantes et l'installateur final ne sont pas livrés. Il ne contient pas encore un installateur autonome final. Le projet n'a pas encore été compilé et testé sur une machine Windows propre. PostgreSQL n'est pas encore provisionné automatiquement par l'installateur, et le service Windows Rust doit être implémenté. Ne pas annoncer la migration comme terminée avant les tests hors ligne.
