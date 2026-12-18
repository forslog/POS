# ADR-003 — Client Windows natif WinUI 3

- Statut : proposition d'implémentation acceptée pour la branche `feature/winui3-desktop`
- Date : 18 décembre 2026
- Remplace : uniquement le choix de technologie UI Windows de l'ADR-002.
- Ne remplace pas : l'architecture Store Server Rust, PostgreSQL local, l'autorité transactionnelle ni les contrats de sécurité.

## Contexte

FORSLOG POS cible désormais exclusivement Windows pour son client de caisse. La priorité produit est une interface desktop/tactile visuellement riche, fluide, accessible au clavier et à la souris, sans navigateur embarqué ni WebView.

Le dépôt contient déjà un serveur magasin Rust, PostgreSQL local, des crates de domaine/infrastructure, une API utilisée par le client RNW et une application Web/PWA séparée. Ces éléments sont conservés.

## Décision

- Client Windows : WinUI 3, C# 10/.NET 10, XAML et architecture MVVM. Le projet est initialisé avec Windows App SDK 2.7.2 et compile contre le Windows SDK 10.0.26100.0, avec un minimum OS 10.0.19041.0.
- Animations et effets : animations XAML et Windows Composition, avec animations courtes et non bloquantes.
- Backend métier : Store Server Rust existant.
- Persistance locale : PostgreSQL, exclusivement accessible au serveur Rust.
- Communication UI : client HTTP C# typé, API versionnée, erreurs explicites, annulation et délais configurés.
- Installation : paquet desktop WinUI non empaqueté ou MSIX selon les essais de déploiement ; décision finale après validation des périphériques et du service Rust.
- Web/PWA : conservé comme canal distinct ; aucune dépendance de l'application Windows envers le DOM.
- React Native Windows : conservé temporairement comme référence fonctionnelle jusqu'à la parité et la recette du nouveau client.

## Invariants

1. Aucun WebView, navigateur embarqué, Tauri ou runtime web dans le client Windows.
2. Le client n'accède jamais directement à PostgreSQL.
3. Le client n'effectue aucune écriture métier directe dans Supabase.
4. Le serveur Rust reste l'autorité pour les permissions, les calculs, les transactions et les identifiants.
5. Une vente n'est affichée comme validée qu'après confirmation du commit durable par le serveur.
6. Aucun ancien client n'est retiré avant validation des parcours, périphériques, installation et récupération.
7. Les contrats API existants sont réutilisés ; les changements de contrat sont versionnés et testés.
8. Les secrets privilégiés ne sont jamais embarqués dans le client.

## Structure cible

```text
apps/desktop-winui/
  Api/                 # DTO et client HTTP typé
  Components/          # contrôles réutilisables
  Themes/              # ressources, styles et thèmes
  ViewModels/          # état de présentation
  Views/               # pages WinUI
  Services/            # orchestration UI et périphériques
  Assets/
```

## Stratégie de migration

Le portage se fait par domaines, en commençant par le shell et la caisse. Le client RNW sert de référence pour les parcours et les contrats, mais ses composants ne sont pas copiés tels quels. Les règles métier restent côté Rust.

L'ADR-002 reste applicable à toutes ses dispositions serveur, sécurité, synchronisation, pairing et données. Sa décision « interface Windows React Native » est remplacée par cette ADR pour la cible Windows. L'Android RN évoqué dans l'ADR-002 n'est pas un objectif de ce chantier Windows.

## Critères de sortie

- Build Release WinUI 3 reproductible en CI Windows.
- Authentification, rôles, sélection magasin et session validés.
- Caisse complète, panier multi-tickets persistant, taxes, remises, paiements et clôture testés.
- Scanner HID, imprimantes, tiroir et écrans testés sur matériel réel.
- Aucun accès SQL direct depuis le client.
- Installateur et mise à jour testés sur Windows propre.
- Matrice de parité et recette signées avant retrait de RNW.
