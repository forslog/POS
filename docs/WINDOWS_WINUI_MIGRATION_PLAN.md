# Migration Windows — WinUI 3

Branche de travail : `feature/winui3-desktop`  
Architecture : [ADR-003](ADR-003-WINUI3-DESKTOP.md)

## Objectif

Remplacer progressivement la couche UI Windows React Native for Windows par un client WinUI 3 natif, sans réécrire le serveur Rust, PostgreSQL, les règles métier ou les intégrations existantes.

## État initial vérifié

- `apps/store-server/` : serveur métier Rust indépendant.
- `crates/pos-core/` et `crates/pos-infra/` : logique et infrastructure partagées.
- `apps/desktop-react-native/` : client Windows RNW et référence de parcours/API.
- `src/` : application Web/PWA, maintenue séparément.
- `installer/windows-pos.iss` : installateur actuel lié au binaire RNW.
- Les audits précédents signalent des écarts de parité et des validations matérielles encore nécessaires.

## Phases

### W0 — Fondation (branche actuelle)

- [x] Créer une branche isolée depuis le HEAD de main.
- [x] Documenter la décision WinUI 3 et les invariants backend.
- [x] Ajouter un squelette de projet WinUI 3.
- [x] Ajouter un premier shell natif et un client HTTP de santé typé.
- [ ] Vérifier le build sur Windows avec le SDK/Visual Studio installés.
- [ ] Ajouter le projet au pipeline CI sans bloquer les workflows existants.

### W1 — Shell et design system

- Navigation desktop adaptée aux rôles.
- Thèmes clair/sombre, tokens, typographie et icônes.
- Composants communs : boutons, cartes, champs, dialogues, tableaux, notifications.
- Mise à l'échelle DPI, clavier/souris, tactile, focus visible et RTL.
- Animations sobres, mesurées et désactivables si nécessaire.

### W2 — Authentification et contexte magasin

- Reprendre le contrat d'authentification et de pairing du Store Server.
- Afficher readiness, licence, session, utilisateur, organisation et magasin.
- Gérer expiration, révocation, permissions et erreurs réseau.
- Ne pas assimiler une session locale à une identité cloud sans mapping serveur explicite.

### W3 — Caisse prioritaire

- Recherche catalogue et scan HID toujours disponible.
- Panier multi-tickets persistant côté serveur.
- Quantités, remises, TVA et plafonds de remise.
- Paiements espèces/carte/mixte et rendu monnaie.
- Confirmation uniquement après transaction serveur.
- Aperçu ticket, impression ESC/POS et tiroir.
- Retours autorisés, historique et clôture Z.

### W4 — Modules métier

- Catalogue, variantes, images et codes-barres.
- Stock, inventaires, fournisseurs, achats et réceptions.
- Commandes, livraison, COD, OTP et retours.
- Rapports, exports, audit et backoffice.
- Administration du Signage Player indépendant.

### W5 — Matériel, packaging et performances

- Scanner HID et focus clavier.
- Imprimantes réseau et spooler Windows RAW.
- Tiroir-caisse et multi-écrans.
- Virtualisation des collections, pagination et recherche serveur.
- Profilage du démarrage, mémoire, rendu et latence des interactions.
- Setup, mise à jour, désinstallation, sauvegarde et restauration.

### W6 — Bascule

- Comparer chaque parcours à la matrice de parité.
- Recette sur Windows propre et matériel réel.
- Conserver RNW jusqu'à satisfaction de tous les critères de sortie.
- Retirer RNW, ses dépendances et ses jobs CI dans un changement séparé, après validation explicite.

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
apps/store-server/       # conservé
crates/pos-core/         # conservé
crates/pos-infra/        # conservé
crates/pos-signage/      # conservé
apps/desktop-react-native/ # temporaire durant la migration
src/                     # Web/PWA conservé
```

## Règles de qualité

- Aucun appel HTTP synchrone sur le thread UI.
- Annulation des requêtes lors de la fermeture ou du changement de vue.
- Délais et messages d'erreur explicites ; pas de succès optimiste pour les opérations financières.
- DTO distincts des modèles de vue.
- Tests de contrat sur les endpoints et tests unitaires des ViewModels.
- Les calculs financiers et permissions sont autoritaires côté serveur.
- Chaque écran doit couvrir les états chargement, vide, erreur, hors ligne et accès refusé.

## Limite de cette première livraison

Le squelette W0 n'est pas encore un POS fonctionnel ni une release installable. Il doit d'abord être compilé sur Windows, puis connecté progressivement aux endpoints métier existants. Le build local Windows et la recette matérielle ne peuvent pas être prouvés par la seule création des sources dans GitHub.
