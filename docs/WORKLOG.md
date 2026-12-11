# Worklog — Maison Selsebil POS

Dernière revue : 11 décembre 2026. Branche de travail unique : `main`.

## Corrections en cours

- **Corrigé — résolution npm** : Vite 8.4.x exige `esbuild ^0.27.0 || ^0.28.0`. La dépendance directe `esbuild ^0.25.0` provoquait un `ERESOLVE` bloquant l'installation sur CI et Pages. Passage à `^0.28.0`.
- **Corrigé — acquittement Outbox côté client** : le client ne marque plus tous les événements comme synchronisés après une simple tentative HTTP. Il traite uniquement les identifiants `ackedIds` renvoyés par le serveur et conserve les événements en attente en cas d'erreur.
- **Corrigé — acquittement serveur** : `/api/sync/push` ne confirme plus les événements lorsque Supabase n'est pas configuré, inaccessible ou refuse le lot. Le journal local ne sert plus de faux accusé de réplication cloud.
- **En validation** : typecheck TypeScript, tests métier, build Vite racine et sous-chemin GitHub Pages, déploiement Pages.

## État réel des modules

- **Implémenté, non validé en production** : domaine métier TypeScript, POS, commandes COD, catalogue, stock, fournisseurs, retours, rapports, rôles, PWA et interface d'administration des intégrations.
- **Présent mais à sécuriser** : API Express, configuration Firebase/Supabase et relais Outbox. Les routes sensibles doivent encore appliquer une authentification serveur vérifiée et une autorisation issue de claims fiables ; un rôle transmis dans le corps HTTP n'est pas une preuve d'identité.
- **Non démontré** : réplication complète des données métier entre appareils. Le format Outbox actuellement transmis contient surtout des métadonnées et un hash, pas un payload métier complet ni un moteur de consommation/réconciliation.
- **Non implémenté dans le dépôt observé** : client natif Rust/SQLite, réplication P2P LAN sans coordinateur, synchronisation multi-maître, packaging Windows natif Rust.
- **Non publié/validé** : APK, EXE et Releases versionnées. La présence d'un workflow ne constitue pas une preuve de build réussi.

## Bloquants avant production

1. Authentification Firebase vérifiée côté serveur et contrôle RBAC/tenant sur chaque route sensible.
2. Persistance réelle des données métier et migrations SQL cohérentes avec les modèles TypeScript.
3. Outbox transactionnelle contenant les payloads, déduplication idempotente, reprise, conflits et tests de perte réseau.
4. Remplacement des données de démonstration et du sélecteur de rôle par une identité authentifiée et des données d'organisation.
5. Tests d'intégration, sauvegarde/restauration et validation multi-appareils.
6. Builds Web/APK/EXE et publication effective de chaque version dans GitHub Releases.

## Règles de maintenance

- Travailler uniquement sur `main`, sans créer de branche secondaire.
- Ne jamais supprimer ni écraser des données pour faire passer une migration.
- Ne déclarer un chantier terminé qu'après test reproductible et preuve CI/release.
- Conserver les décisions d'architecture et les preuves de validation dans ce fichier.
