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
- **Sécurisation serveur engagée** : les routes API (hors health) exigent désormais un jeton Firebase ID vérifié par Firebase Admin et une appartenance active retrouvée dans `organization_members` via la clé serveur Supabase. Les routes de configuration/test/migration et le statut sync exigent un rôle Owner/Admin issu de la base, jamais du body client. Le statut ne renvoie plus les identifiants internes du ledger.
- **Limite à traiter avant remise en service des écrans concernés** : le client React n'envoie pas encore de jeton Firebase dans ses appels API ; les routes protégées répondront donc 401 jusqu'à l'intégration complète de Firebase Auth côté client. Le backend échoue volontairement fermé si Firebase Admin ou le contrôle d'appartenance Supabase ne sont pas configurés.
- **Synchronisation volontairement bloquée** : `/api/sync/push` répond maintenant 501 au lieu d'acquitter des événements metadata-only. Le schéma SQL attend un payload métier JSON versionné ; l'ancien endpoint ciblait en outre `outbox_events`, table absente de la migration (qui définit `cloud_outbox`). Aucune donnée n'est annoncée comme répliquée tant que le contrat payload et son insertion transactionnelle ne sont pas implémentés.
- **État antérieur corrigé** : les routes API (hors health) vérifient désormais le jeton Firebase et l'appartenance active ; les privilèges Owner/Admin sont contrôlés par organisation. La couverture doit encore être renforcée par des tests d'intégration HTTP et l'audit de chaque route.
- **Non démontré** : réplication complète des données métier entre appareils. Le format Outbox actuellement transmis contient surtout des métadonnées et un hash, pas un payload métier complet ni un moteur de consommation/réconciliation.
- **Persistance actuelle limitée** : les données opérationnelles du client sont conservées dans `localStorage`, avec des valeurs de démonstration utilisées comme valeurs de repli. Ce n'est pas une base de données serveur multi-utilisateur et cela ne garantit pas une persistance multi-appareils.
- **Non implémenté dans le dépôt observé** : client natif Rust/SQLite, réplication P2P LAN sans coordinateur, synchronisation multi-maître, packaging Windows natif Rust.
- **Non publié/validé** : APK, EXE et Releases versionnées. Le déploiement Pages réussi ne prouve pas la génération ni la publication des applications natives.

## Exigence non négociable : données réelles uniquement

- Aucune organisation, boutique, personne, adresse, commande, vente, session de caisse, produit, fournisseur, stock, livraison ou mouvement prérempli ne doit être fourni en production.
- Les exports/imports de démonstration et les valeurs de repli ne peuvent pas servir de source métier. Une base vide doit rester réellement vide jusqu'à la création par un utilisateur authentifié.
- Le sélecteur de rôle, les identités `DEMO_MEMBERS`, l'organisation `org-selsebil`, les magasins `store-alger`/`store-blida` et les catalogues codés en dur doivent disparaître de l'application livrée.
- Les opérations métier doivent passer par une couche de données persistante, avec tenant_id/organization_id vérifié côté serveur ou RLS, transactions, contraintes, idempotence et journal d'audit.
- Ne pas activer une fonctionnalité tant que son stockage et ses tests de bout en bout ne sont pas réels.

## Bloquants avant production

1. Implémenter Firebase Auth côté client (inscription, connexion, récupération de mot de passe, persistance de session, déconnexion) et transmettre les ID tokens à toutes les routes.
2. Remplacer intégralement `src/domain/seed.ts`, les constantes DEMO_* et `localStorage` métier par des repositories Supabase/API réels ; aligner les migrations SQL avec tous les agrégats métier.
3. Concevoir et implémenter l'Outbox transactionnelle avec payloads métier versionnés, insertion dans `cloud_outbox`, déduplication idempotente, reprise, conflits et tests de perte réseau.
4. Provisionnement réel de la première organisation et de son Owner, invitation des membres, rattachement des magasins et droits réels.
5. Tests d'intégration, sauvegarde/restauration et validation multi-appareils.
6. Builds Web/APK/EXE et publication effective de chaque version dans GitHub Releases.

## Règles de maintenance

- Travailler uniquement sur `main`, sans créer de branche secondaire.
- Ne jamais supprimer ni écraser des données pour faire passer une migration.
- Ne déclarer un chantier terminé qu'après test reproductible et preuve CI/release.
- Conserver les décisions d'architecture et les preuves de validation dans ce fichier.
