# Décisions d'architecture — POS

## Décisions actées

- ADR-001 — Monnaie : DZD, montants stockés en unités mineures entières ; aucun calcul financier en virgule flottante.
- ADR-002 — Ventes finalisées : une vente finalisée est immuable. Toute correction passe par un retour/remboursement compensatoire.
- ADR-003 — E-commerce : les statuts commande, livraison et paiement sont indépendants.
- ADR-004 — Identité Web : Supabase Auth est l'unique fournisseur d'identité du site Web/PWA. Google OAuth via PKCE.
- ADR-005 — Données Web : le site Web utilise impérativement Supabase PostgreSQL, Auth, RLS, Storage et Realtime, y compris lorsque le POS local est activé. Le mode local POS ne doit jamais rediriger le site Web vers une base PostgreSQL LAN.
- ADR-006 — POS local : le mode POS local utilise un serveur PostgreSQL réel sur le réseau local. PostgreSQL est la base métier du POS local et du groupe de postes connectés à ce serveur.
- ADR-007 — Topologie multiposte locale : un poste hôte Windows exécute PostgreSQL et un service API local Rust. Les postes clients Windows/Android communiquent avec l'API Rust sur le LAN ; aucun client navigateur/mobile ne reçoit les identifiants PostgreSQL et le port PostgreSQL n'est pas exposé directement aux postes utilisateurs. Le service Rust applique authentification, autorisations, validation, transactions SQL et audit.
- ADR-008 — Séparation Web / Local : le site e-commerce et son back-office Web restent connectés à Supabase en permanence. Les ventes du POS local résident dans PostgreSQL local. Toute remontée vers Supabase est une réplication/synchronisation explicite, idempotente et traçable ; elle ne transforme jamais le backend du site Web en PostgreSQL local.
- ADR-009 — Windows : Tauri 2 + Rust. Le frontend React/Vite est embarqué dans le shell natif. Le service local et son cycle de vie sont gérés par Rust. Electron est supprimé.
- ADR-010 — Android : Capacitor 8 et @capgo/capacitor-social-login v8 pour Google Credential Manager, avec échange ID token vers Supabase via signInWithIdToken pour les parcours en ligne. Les postes Android POS locaux utilisent l'API Rust du serveur LAN pour les opérations locales ; le site Web reste Supabase.
- ADR-011 — Pas de SQLite : SQLite est exclu du projet. Aucun stockage métier SQLite, aucune réplication SQLite/PostgreSQL et aucun cache SQLite. PostgreSQL local est utilisé pour le POS local ; Supabase PostgreSQL pour le Web.
- ADR-012 — Données de démonstration : aucune donnée métier de démonstration n'est codée dans le bundle React. Les jeux de démonstration sont insérés dans PostgreSQL, avec une organisation isolée et un marqueur explicite ; ils ne doivent jamais être fusionnés silencieusement avec les données réelles.
- ADR-013 — Clés Supabase : VITE_SUPABASE_PUBLISHABLE_KEY côté frontend et SUPABASE_PUBLISHABLE_KEY côté environnement serveur peuvent contenir la même clé publique. Ce sont deux noms de variables, pas deux clés. La clé service-role reste exclusivement côté serveur/Edge Functions.
- ADR-014 — Livraison : chaque version distribuable (stable, alpha, beta ou RC) doit être une GitHub Release contenant les binaires Web, Windows et Android, avec SHA-256.

## Contraintes de sécurité et d'intégrité

- Les secrets ne sont jamais injectés dans une variable VITE_*.
- Le service Rust local écoute sur l'interface LAN nécessaire, avec authentification par appareil, autorisation par organisation/rôle, TLS lorsque le réseau n'est pas de confiance, limitation de débit et journalisation.
- Le port PostgreSQL n'est pas ouvert aux postes clients ; seul le service Rust hôte accède à la base.
- Chaque opération métier critique (vente, paiement, mouvement de stock, retour, réception) s'exécute dans une transaction PostgreSQL.
- Toute réplication local → Supabase utilise un identifiant stable, une clé d'idempotence, un hash de payload, un curseur/checkpoint et une stratégie de conflit documentée. Aucun ACK avant commit durable.
- RLS doit empêcher tout accès inter-organisation sur Supabase.
- Aucune migration destructive sans sauvegarde vérifiée et plan de retour arrière.
- Le site Web/PWA ne doit jamais tenter de joindre une IP privée, le serveur PostgreSQL local ou l'API LAN pour charger ses données métier.

## Topologie cible

```text
Site Web / PWA / E-commerce
  React + Vite
      |
      +---- Supabase Auth + PostgreSQL + RLS + Storage + Realtime
                  ^
                  | réplication explicite et contrôlée (si activée)
                  |
POS local multiposte
  Poste hôte Windows
    Tauri UI
    Service Rust LAN
    PostgreSQL local
      ^
      | API Rust authentifiée (HTTPS/LAN)
      +---- Poste Windows client
      +---- Poste Android client
```

## État de l'implémentation

- Web/PWA : React + Vite, backend Supabase.
- AuthGate Supabase : présent ; parcours Owner et memberships à revalider.
- Windows Tauri/Rust : shell et OAuth PKCE présents ; service local PostgreSQL/API LAN à implémenter.
- Android Capacitor/Google natif : intégration présente ; build natif CI et tests appareil à valider.
- PostgreSQL local : décision actée, provisionnement, migrations, sauvegarde/restauration, supervision et API Rust LAN non encore implémentés.
- Repositories métier Supabase : incomplets.
- Réplication local → Supabase : non implémentée ; ne pas l'activer avant contrat d'événements, idempotence et résolution des conflits.
- SQLite : interdit.

- ADR-015 — Hiérarchie Founder / compte acheteur / organisation unique / boutiques : le Founder est l'unique Owner système du logiciel. Chaque acheteur possède un compte commercial, un `account_owner` principal et exactement une organisation métier. Cette organisation contient plusieurs boutiques, serveurs locaux et caisses POS. L'Owner peut déléguer un `account_admin` principal et inviter plusieurs `admin`, `manager`, `cashier` et autres rôles opérationnels dans l'organisation unique, avec périmètres boutique. Les licences contrôlent boutiques, serveurs, caisses et terminaux. Le rôle système et les droits client sont séparés côté serveur. Cette décision remplace toute formulation antérieure autorisant plusieurs organisations par compte acheteur.
