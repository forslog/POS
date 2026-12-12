# Worklog — POS

> Mise à jour : 12 décembre 2026 — audit du dépôt et de Supabase. Branche de travail : `main` uniquement.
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
- [x] CI étendue aux builds natifs Windows Tauri et Android APK ; le build Web/typecheck/tests et Pages sont validés sur `ec14075`, les builds natifs restent en cours.
- [x] Suppression des données métier d'exemple du bundle frontend et des lectures/écritures localStorage de l'App.
- [x] Checkout storefront fail-closed : le handler local qui fabriquait une commande en mémoire est neutralisé ; aucune commande n'est confirmée tant que la RPC transactionnelle Supabase n'existe pas.
- [x] Suppression des valeurs d'adresse fictives du formulaire storefront ; la commune provient du magasin actif et l'adresse détaillée reste vide.
- [x] Les fixtures de tests sont isolées dans `tests/fixtures/domain.ts`, non importées par l'application.
- [x] App : lectures initiales limitées et scopées à l'organisation pour magasins, produits, fournisseurs, membres, zones et mouvements de stock ; abonnement Realtime sur magasins, produits et fournisseurs.
- [x] Données d'exemple optionnelles : RPC SQL et Edge Function `seed-demo-data` déployés ; bouton Owner/Admin ; aucune vente, commande, client ou transaction fictive n'est créée.
- [x] Migrations distantes : 15 au total. Le dépôt ne versionne actuellement que 7 fichiers de migration ; les 8 migrations historiques initiales ne sont pas encore reconstituées localement. Les migrations transactionnelles récentes sont présentes dans la base distante.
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

### Exigences obligatoires : multipostes, offline et réplication Supabase

Ces exigences sont transversales à tous les modules métier et bloquantes pour la production.

- Le POS doit rester opérationnel sans Internet : le PostgreSQL local de l'établissement est la base transactionnelle du POS local ; Supabase n'est jamais requis pour valider une vente locale, un mouvement de stock ou une clôture de caisse.
- En multipostes, les clients Windows et Android passent par l'API Rust du serveur hôte sur le LAN. Les écritures sont transactionnelles côté hôte et visibles sur les autres postes après commit local, sans attendre Supabase.
- Une perte d'Internet ne doit ni bloquer le LAN ni empêcher la file locale → Supabase de continuer à accumuler les changements.
- La reprise Internet déclenche une réplication durable et idempotente vers Supabase : outbox persistante, identifiant d'événement stable, curseurs, reçus d'idempotence, retry avec backoff, tombstones et ACK uniquement après commit distant confirmé. Les doublons et reprises doivent être sans effet métier supplémentaire.
- Supabase Realtime notifie les changements distants ; il ne remplace ni le journal transactionnel ni le protocole de réplication. Les événements distants doivent être appliqués de manière idempotente et scopée à l'organisation/au magasin.
- L'état de synchronisation doit distinguer au minimum : local validé, en attente de réplication, synchronisé, conflit, erreur à reprendre. « En ligne » ne signifie jamais « synchronisé ».
- Le poste hôte constitue actuellement un point de disponibilité unique : si le LAN ou l'hôte est indisponible, les clients ne peuvent pas effectuer de transactions partagées. Avant de promettre un offline autonome sur chaque client, il faut concevoir un journal local durable par appareil et un protocole de réconciliation/conflits. Tant que ce protocole n'est pas implémenté et testé, les opérations métier partagées sur un client isolé doivent être bloquées explicitement ou enregistrées comme brouillons non comptabilisés ; jamais présentées comme ventes validées.
- Les tests de recette doivent couvrir : Internet coupé/LAN actif, Internet rétabli, redémarrage du serveur hôte avec outbox en attente, redémarrage d'un client, LAN coupé, double livraison d'événement, événement hors ordre, suppression/tombstone, deux clients modifiant la même ressource et panne pendant un commit.
- Les ventes, stocks, paiements, remboursements et clôtures exigent une cohérence transactionnelle stricte. Pas de résolution automatique « last write wins » sur ces agrégats financiers ou de stock.

## État vérifié de Supabase — audit du 12/12/2026

Projet connecté : `mevzxtxsctuxmogywwyw`, région `eu-west-1`, PostgreSQL 17.12, statut `ACTIVE_HEALTHY`.

- 62 tables publiques, 198 policies RLS et 5 buckets Storage.
- 15 migrations enregistrées côté distant ; 8 fichiers de migration sont versionnés dans le dépôt. Les 7 migrations initiales (versions 20261211212100 à 20261211212831) doivent être récupérées/reconstituées avant de prétendre disposer d'une baseline reproductible.
- Edge Functions `bootstrap-organization` et `seed-demo-data` actives, toutes deux avec `verify_jwt=true`.
- Comptages globaux vérifiés : 2 organisations actives, 2 memberships actifs, 2 magasins actifs, 6 produits actifs, 2 caisses actives et 2 dépôts actifs. Ces agrégats ne prouvent pas que chaque utilisateur connecté voit chaque organisation : les lectures applicatives restent soumises à RLS.
- La colonne historique `organization_members.firebase_uid text` reste le stockage de l'UUID Supabase Auth ; le code métier l'expose comme `authUserId`. Aucun renommage SQL sans migration contrôlée.

### Alertes Supabase constatées

- 3 alertes de performance RLS (`auth_rls_initplan`) concernant `organization_members` et `web_orders`.
- 6 fonctions transactionnelles `SECURITY DEFINER` accessibles au rôle `authenticated`. Elles contrôlent actuellement l'identité, le membership et les rôles dans leur corps ; une revue de sécurité dédiée reste requise avant de modifier leurs privilèges.
- 1 cas de policies permissives multiples sur `devices`.
- Protection des mots de passe compromis désactivée dans Supabase Auth.
- 4 tables techniques avec RLS sans policy : `cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`. Vérifier que l'accès attendu est exclusivement serveur avant toute ouverture.
- 133 index signalés inutilisés par le linter : ne pas les supprimer sans mesures de charge et analyse des requêtes.

## Non validé / bloquant avant production

- [ ] CI sur `d1ec9f1` : Android APK construit et artefact `android-debug-apk` conservé (SHA-256 `85d07a8b1ff42439b0f7b25ce4b4120699674739de2e5a7ec9694961e187be47`); Windows NSIS est encore en compilation au dernier relevé. La validation doit être répétée sur le dernier commit après les correctifs Outbox.
- [ ] Google Cloud : client OAuth Web, client Android pour `dz.selsebil.pos`, SHA-1 debug/release, fournisseur Google Supabase et redirections autorisées. Les identifiants sont spécifiques au compte et doivent être renseignés dans GitHub Variables.
- [ ] Test OAuth réel sur Windows avec navigateur système, association du schéma `pos://` après installation et retour à l'application.
- [ ] Test Google Sign-In natif sur appareil Android avec Google Play Services et APK signé.
- [ ] Le contrôle AuthGate actuel ouvre l'application dès qu'un magasin actif est trouvé. Ce critère est insuffisant : plusieurs modules visibles ne disposent pas encore d'écritures durables. Ne pas assimiler « magasin présent » à « workspace métier certifié ».
- [ ] Les RPC transactionnelles existantes sont raccordées pour ouverture/clôture de caisse, finalisation de vente, création/mise à jour de produit et ajustement de stock.
- [ ] Les commandes Web sont bloquées côté checkout jusqu'à création d'une RPC transactionnelle Supabase. Les autres mutations fournisseurs, commandes d'achat/réceptions, retours/remboursements, transitions commande/livraison, affectation livreur, encaissements COD, rapprochements, zones, membres, adresses client et paramètres boutique restent encore en mémoire React dans `App.tsx` : elles ne doivent pas être considérées comme persistées et doivent être raccordées ou masquées/bloquées avant production.
- [x] Suppression du faux acquittement Outbox : `flushOutboxBatch` ne transforme plus les événements en `acked` sur la seule base de `navigator.onLine`; test métier ajouté. L'action de synchronisation inactive a été retirée de l'interface et l'état réel est explicitement indiqué.
- [x] Désactivation de la restauration JSON côté client : l'ancien import remplaçait uniquement les états React sans écrire dans PostgreSQL, puis affichait une confirmation trompeuse. Le flux de restauration est retiré ; l'export est explicitement qualifié d'instantané partiel de l'interface.
- [x] Module Fournisseurs & Achats masqué tant que ses mutations (fournisseurs, bons de commande et réceptions) ne sont pas raccordées à des RPC transactionnelles ; les écritures locales React ne sont plus accessibles depuis la navigation.
- [ ] Le transport Outbox transactionnel et son acquittement après commit serveur restent à implémenter. Aucun mécanisme réel de synchronisation n'est actif.
- [ ] L'écran d'administration doit être entièrement alimenté par les memberships, rôles et permissions réels ; aucun changement de rôle local ne doit accorder un accès serveur.
- [ ] Outbox transactionnelle, idempotence, reprise, résolution des conflits et synchronisation multi-postes : non implémentées. Aucun ACK de synchronisation simulé.
- [ ] Le mode offline durable n'est pas encore activé. SQLite reste interdit ; l'offline POS repose sur PostgreSQL local hôte, et la tolérance à la perte du LAN nécessite un journal durable par client + protocole de réconciliation avant d'autoriser des transactions partagées isolées.
- [ ] Revue exhaustive des 198 policies RLS et des policies Storage ; traiter les 3 alertes RLS, le cas `devices` et vérifier les 6 fonctions `SECURITY DEFINER` sans affaiblir les contrôles d'accès.
- [ ] Reconstituer les 8 migrations distantes absentes du dépôt avec une baseline reproductible. L'ancien schéma Firebase `0001_initial_schema.sql` reste archivé et ne doit pas être appliqué.
- [ ] Aucune GitHub Release de cette chaîne Tauri/Android n'a encore été publiée. Le dépôt ne contient aucune release à ce jour.
- [ ] Les commits `1f2c3c8` et `fd73b3c` ajoutent des contrôles bloquants de présence des variables Supabase dans CI et Release, et injectent explicitement `VITE_AUTH_REDIRECT_URL=https://forslog.github.io/POS/` pour les builds Web. Les workflows déclenchés par ces commits sont à valider ; leur lancement ne constitue pas une preuve de réussite.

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

1. Vérifier la CI du dernier commit `27d2c26`, conserver les binaires Android/Windows et effectuer une Release seulement après contrôle des fichiers.
2. Corriger les erreurs de compilation natives jusqu'à obtenir un installateur Tauri et un APK debug reproductibles.
3. Configurer et tester Google OAuth réel sur les trois plateformes (Web, Windows, Android).
4. Reconstituer la baseline des migrations distantes et tester les policies RLS.
5. Implémenter les repositories CRUD et RPC transactionnelles, puis seulement déverrouiller les écrans métier.
6. Implémenter d'abord les transactions locales PostgreSQL + API LAN Rust, puis l'outbox durable locale → Supabase, les curseurs/ACK idempotents et Realtime ; tester les scénarios Internet/LAN/hôte dégradés et les conflits avant ouverture des modules.
7. Publier une première Release versionnée avec Web, EXE Windows et APK Android.

