# Worklog — Maison Selsebil POS

Dernière revue : 11 décembre 2026. Branche de travail unique : `main`.

## Corrections validées

- **Corrigé — résolution npm** : Vite 8.4.x exige `esbuild ^0.27.0 || ^0.28.0`. La dépendance directe `esbuild ^0.25.0` provoquait un `ERESOLVE` bloquant l'installation sur CI et Pages. Passage à `^0.28.0`.
- **Corrigé — acquittement Outbox côté client** : le client traite uniquement les identifiants `ackedIds` renvoyés par le serveur et conserve les événements en attente en cas d'erreur.
- **Corrigé — acquittement serveur** : `/api/sync/push` ne confirme plus les événements lorsque Supabase n'est pas configuré, inaccessible ou refuse le lot.
- **Validé par GitHub Actions sur `e6ec12b04abcb3d63cfe898c9308d23cca718410`** : installation npm, TypeScript, tests métier, builds Vite racine et sous-chemin Pages, génération de l'artefact PWA et déploiement GitHub Pages. Runs CI `48862427927` et Pages `48862427932`, tous deux terminés avec `success`.
- **Corrigé — test de zone de livraison** : le test utilise Boumerdès, wilaya non préconfigurée, au lieu de Tipaza déjà présente dans les données de démonstration.

## État réel des modules

- **Implémenté, non validé en production** : domaine métier TypeScript, POS, commandes COD, catalogue, stock, fournisseurs, retours, rapports, rôles, PWA et interface d'administration des intégrations.
- **Présent mais non sécurisé pour la production** : API Express, configuration Firebase/Supabase et relais Outbox.
- **Risque sécurité confirmé par inspection du code** : les routes d'intégration et de synchronisation ne vérifient pas de jeton d'identité Firebase côté serveur. `PUT /api/integrations/config` accepte un `actorRole` fourni par le client et ne refuse pas son absence ; cette valeur n'est donc pas une autorisation fiable. Les endpoints de statut et de lecture du SQL de migration sont également exposés sans contrôle d'accès. Ne pas exposer cette API à Internet avant mise en place d'une authentification et d'une autorisation serveur.
- **Non démontré** : réplication complète des données métier entre appareils. Le format Outbox actuellement transmis contient surtout des métadonnées et un hash, pas un payload métier complet ni un moteur de consommation/réconciliation.
- **Persistance actuelle limitée** : les données opérationnelles du client sont conservées dans `localStorage`, avec des valeurs de démonstration utilisées comme valeurs de repli. Ce n'est pas une base de données serveur multi-utilisateur et cela ne garantit pas une persistance multi-appareils.
- **Non implémenté dans le dépôt observé** : client natif Rust/SQLite, réplication P2P LAN sans coordinateur, synchronisation multi-maître, packaging Windows natif Rust.
- **Non publié/validé** : APK, EXE et Releases versionnées. Le déploiement Pages réussi ne prouve pas la génération ni la publication des applications natives.

## Bloquants avant production

1. Authentification Firebase vérifiée côté serveur et contrôle RBAC/tenant sur chaque route sensible ; supprimer toute confiance dans `actorRole` transmis par le client.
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
