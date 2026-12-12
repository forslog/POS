# Worklog — POS

> Mise à jour : 12 décembre 2026. Branche de travail : `main` uniquement.
> Les éléments « intégrés » ne sont pas considérés comme « validés production » avant build natif, tests sur appareils et recette métier.

## Terminé dans le dépôt

- [x] Dépendances Vite 8/esbuild corrigées ; client Supabase déclaré et typé depuis le schéma distant.
- [x] AuthGate activé dans le point d'entrée ; Supabase Auth Google, contrôle des memberships actifs et bootstrap Owner via Edge Function JWT.
- [x] Variables frontend standardisées sur `VITE_SUPABASE_PUBLISHABLE_KEY`. L'ancienne variable `VITE_SUPABASE_ANON_KEY` n'est plus utilisée par le client.
- [x] Retrait de l'ancien fichier d'intégration local contenant des paramètres Firebase/Supabase obsolètes.
- [x] Suppression du serveur Express non déployable sur GitHub Pages et de ses routes API locales incomplètes.
- [x] Suppression des packages et fichiers de packaging Electron.
- [x] Windows : shell Tauri 2/Rust, NSIS, permissions et deep-link `pos://auth/callback` ajoutés.
- [x] Windows : OAuth Google PKCE via navigateur système et échange de code Supabase dans le callback natif.
- [x] Android : Capacitor 8 et `@capgo/capacitor-social-login` v8 ajoutés ; Google Sign-In natif, nonce SHA-256 et échange Supabase `signInWithIdToken`.
- [x] Script de préparation Android pour appliquer l'intégration native du plugin dans MainActivity.
- [x] CI étendue aux builds natifs Windows Tauri et Android APK ; les résultats de compilation sont en attente de validation.
- [x] Suppression des données métier d'exemple du bundle frontend et des lectures/écritures localStorage de l'App.
- [x] Les fixtures de tests sont isolées dans `src/domain/test-fixtures.ts`, non importées par l'application.
- [x] App : lectures initiales limitées et scopées à l'organisation pour magasins, produits, fournisseurs, membres, zones et mouvements de stock ; abonnement Realtime sur magasins, produits et fournisseurs.
- [x] Données d'exemple optionnelles : RPC SQL et Edge Function `seed-demo-data` déployés ; bouton Owner/Admin ; aucune vente, commande, client ou transaction fictive n'est créée.
- [x] Migrations distantes : 8 au total, dont `seed_demo_catalog`. Types TypeScript régénérés après cette migration.
- [x] Documentation README, décisions, cahier des charges, pipeline et Supabase mise à jour pour refléter la stack active.

## Décision architecture PostgreSQL local (12/12/2026)

- [x] Décision actée : SQLite interdit sur toutes les plateformes.
- [x] POS local monoposte/multiposte : PostgreSQL local, serveur hôte Windows et API LAN Rust.
- [x] Postes clients Windows/Android : API Rust uniquement ; aucun accès direct PostgreSQL ni secret SQL côté client.
- [x] Web/PWA/e-commerce : Supabase PostgreSQL obligatoire, même lorsque le POS local est actif.
- [x] Séparation des données locales et Web documentée ; synchronisation locale → Supabase définie comme chantier distinct, non activée.
- [ ] Provisionner PostgreSQL sur le poste hôte Windows (installation/version supportée, service Windows, port loopback/LAN fermé aux clients).
- [ ] Implémenter le superviseur Rust : health check, init, migrations, sauvegarde/restauration, rotation et upgrade PostgreSQL.
- [ ] Implémenter l'API Rust LAN : sessions/appareils, RBAC, TLS, validation, transactions SQL, audit et tests de concurrence.
- [ ] Définir le modèle d'identité local et son fonctionnement en cas de perte Internet sans contourner les autorisations.
- [ ] Implémenter repositories métier PostgreSQL locaux et repositories Web Supabase distincts.
- [ ] Concevoir et tester la réplication local → Supabase avant tout déploiement.

## État vérifié de Supabase

Projet connecté : `mevzxtxsctuxmogywwyw`, région `eu-west-1`.

- 62 tables publiques.
- 198 policies RLS (audit précédent).
- 5 buckets Storage.
- 8 migrations distantes.
- Edge Functions `bootstrap-organization` et `seed-demo-data` actives avec vérification JWT.
- Dernière vérification : 0 organisation, 0 membership, 0 produit `DEMO-*`. Aucun seed de démonstration n'a été lancé automatiquement.
- Le schéma conserve la colonne historique `organization_members.firebase_uid text`, mais le code métier utilise maintenant `authUserId`. Le nom SQL sera migré uniquement après analyse de toutes les policies et contraintes.

## Non validé / bloquant avant production

- [ ] Résultats CI natifs Tauri Windows et Capacitor Android ; aucun EXE/APK natif n'est encore certifié par un build réussi dans cette session.
- [ ] Google Cloud : client OAuth Web, client Android pour `dz.selsebil.pos`, SHA-1 debug/release, fournisseur Google Supabase et redirections autorisées. Les identifiants sont spécifiques au compte et doivent être renseignés dans GitHub Variables.
- [ ] Test OAuth réel sur Windows avec navigateur système, association du schéma `pos://` après installation et retour à l'application.
- [ ] Test Google Sign-In natif sur appareil Android avec Google Play Services et APK signé.
- [ ] Le shell métier reste verrouillé dans AuthGate. Les lectures Supabase sont en place pour les principales entités, mais les écritures CRUD métier ne sont pas encore raccordées aux RPC transactionnelles.
- [ ] Les commandes, ventes, paiements, retours, stock, achats, sessions de caisse, membres et paramètres boutique doivent être reliés aux repositories Supabase et aux fonctions atomiques adaptées.
- [ ] L'écran d'administration doit être entièrement alimenté par les memberships, rôles et permissions réels ; aucun changement de rôle local ne doit accorder un accès serveur.
- [ ] Outbox transactionnelle, idempotence, reprise, résolution des conflits et synchronisation multi-postes : non implémentées. Aucun ACK de synchronisation simulé.
- [ ] Le mode hors ligne durable n'est pas activé. SQLite n'est pas utilisé et n'est pas requis pour le shell Rust tant qu'une spécification offline-first n'est pas validée.
- [ ] Audit complet des 198 policies RLS et des 20 policies Storage ; 3 avertissements de performance RLS et 1 cas de policies permissives multiples à examiner.
- [ ] Récupération des 7 migrations historiques via `supabase db pull` afin de reconstituer une baseline versionnée locale. L'ancien schéma Firebase `0001_initial_schema.sql` reste archivé et ne doit pas être appliqué.
- [ ] Aucune GitHub Release de cette nouvelle chaîne Tauri/Android n'a encore été publiée.

## Décisions à respecter

- `main` uniquement ; pas de branche secondaire.
- React + Vite pour Web/PWA et interface partagée.
- Tauri 2 + Rust pour l'application Windows ; aucun Electron.
- Capacitor 8 + Google Sign-In natif pour Android.
- Supabase Auth/PostgreSQL/RLS/Storage/Realtime comme backend central.
- `VITE_SUPABASE_PUBLISHABLE_KEY` et `SUPABASE_PUBLISHABLE_KEY` sont deux noms d'environnement pour la même clé publique. `SUPABASE_SERVICE_ROLE_KEY` reste serveur uniquement.
- SQLite est interdit. PostgreSQL local sert au POS local ; Supabase PostgreSQL reste obligatoire pour le Web.
- Aucune donnée métier de démonstration dans le bundle. Les exemples sont insérés explicitement dans Supabase, identifiés `DEMO-*` et isolés dans l'organisation de l'utilisateur.
- Une synchronisation n'est acquittée qu'après commit durable.
- Toute version distribuable doit être publiée dans GitHub Releases avec binaires versionnés et checksums.

## Prochaine séquence

1. Faire passer le typecheck, les tests et les builds natifs Windows/Android sur le dernier commit.
2. Corriger les erreurs de compilation natives jusqu'à obtenir un installateur Tauri et un APK debug reproductibles.
3. Configurer et tester Google OAuth réel sur les trois plateformes (Web, Windows, Android).
4. Reconstituer la baseline des migrations distantes et tester les policies RLS.
5. Implémenter les repositories CRUD et RPC transactionnelles, puis seulement déverrouiller les écrans métier.
6. Implémenter Outbox durable et synchronisation multi-postes sans perte de données.
7. Publier une première Release versionnée avec Web, EXE Windows et APK Android.

