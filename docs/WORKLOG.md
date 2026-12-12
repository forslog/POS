# Worklog — Maison Selsebil POS

Dernière revue : 11 décembre 2026. Branche de travail unique : `main`.

## Corrections validées

- **Corrigé — résolution npm** : Vite 8.4.x exige `esbuild ^0.27.0 || ^0.28.0`. La dépendance directe `esbuild ^0.25.0` provoquait un `ERESOLVE` bloquant l'installation sur CI et Pages. Passage à `^0.28.0`.
- **Corrigé — acquittement Outbox côté client** : le client traite uniquement les identifiants `ackedIds` renvoyés par le serveur et conserve les événements en attente en cas d'erreur.
- **Corrigé — acquittement serveur** : `/api/sync/push` ne confirme plus les événements lorsque Supabase n'est pas configuré, inaccessible ou refuse le lot.
- **Validé par GitHub Actions sur `e6ec12b04abcb3d63cfe898c9308d23cca718410`** : installation npm, TypeScript, tests métier, builds Vite racine et sous-chemin Pages, génération de l'artefact PWA et déploiement GitHub Pages. Runs CI `48862427927` et Pages `48862427932`, tous deux terminés avec `success`.
- **Corrigé — test de zone de livraison** : le test utilise Boumerdès, wilaya non préconfigurée, au lieu de Tipaza déjà présente dans les données de démonstration.

- **Corrigé — configuration d'identité incomplète** (`c1fb7a2`) : l'absence de `SUPABASE_URL` ou `SUPABASE_SERVICE_ROLE_KEY` est désormais une indisponibilité de contrôle d'accès (HTTP 503), et non un faux refus « aucun accès actif » (403). Le nom du service health-check est générique (`pos-api`).

## État réel des modules

- **Implémenté, non validé en production** : domaine métier TypeScript, POS, commandes COD, catalogue, stock, fournisseurs, retours, rapports, rôles, PWA et interface d'administration des intégrations.
- **Sécurisation serveur engagée** : les routes API (hors health) exigent désormais un jeton Firebase ID vérifié par Firebase Admin et une appartenance active retrouvée dans `organization_members` via la clé serveur Supabase. Les routes de configuration/test/migration et le statut sync exigent un rôle Owner/Admin issu de la base, jamais du body client. Le statut ne renvoie plus les identifiants internes du ledger.
- **Limite à traiter avant remise en service des écrans concernés** : le client React n'envoie pas encore de jeton Firebase dans ses appels API ; les routes protégées répondront donc 401 jusqu'à l'intégration complète de Firebase Auth côté client. Le backend échoue volontairement fermé si Firebase Admin ou le contrôle d'appartenance Supabase ne sont pas configurés.
- **Synchronisation volontairement bloquée** : `/api/sync/push` répond maintenant 501 au lieu d'acquitter des événements metadata-only. Le schéma SQL attend un payload métier JSON versionné ; l'ancien endpoint ciblait en outre `outbox_events`, table absente de la migration (qui définit `cloud_outbox`). Aucune donnée n'est annoncée comme répliquée tant que le contrat payload et son insertion transactionnelle ne sont pas implémentés.
- **État antérieur corrigé** : les routes API (hors health) vérifient désormais le jeton Firebase et l'appartenance active ; les privilèges Owner/Admin sont contrôlés par organisation. La couverture doit encore être renforcée par des tests d'intégration HTTP et l'audit de chaque route.
- **Non démontré** : réplication complète des données métier entre appareils. Le format Outbox actuellement transmis contient surtout des métadonnées et un hash, pas un payload métier complet ni un moteur de consommation/réconciliation.
- **Persistance actuelle limitée — confirmé par lecture de `src/App.tsx`** : les produits, fournisseurs, commandes d'achat, mouvements de stock, sessions de caisse, ventes, commandes web, encaissements COD, retours et Outbox sont initialisés depuis `DEMO_*` et enregistrés dans `localStorage`. Une clé absente ou un champ absent réinjecte des fixtures. `storeId` pointe initialement sur `DEMO_STORES[0]`; `activeStore`, `activeStaffMember` et les livreurs proviennent des constantes de seed. Ce n'est pas une persistance serveur multi-utilisateur.
- **Authentification front absente — confirmée** : `src/App.tsx` initialise `roleKey` à `customer`, expose `handleRoleChange(nextRole)` et choisit un membre par rôle dans `DEMO_MEMBERS`. Le `package.json` ne contient pas le SDK client `firebase` ni `@supabase/supabase-js`. Les composants d'authentification client ne sont donc pas encore en place.
- **Écart schéma/API à vérifier** : la migration `0001_initial_schema.sql` définit bien `organization_members.firebase_uid`, `is_active`, `organization_id` et `role`, cohérents avec les colonnes interrogées par le middleware. En revanche, la migration ne suffit pas à démontrer la création atomique de la première organisation et de son Owner.
- **Non implémenté dans le dépôt observé** : client natif Rust/SQLite, réplication P2P LAN sans coordinateur, synchronisation multi-maître, packaging Windows natif Rust.
- **Non publié/validé** : APK, EXE et Releases versionnées. Le déploiement Pages réussi ne prouve pas la génération ni la publication des applications natives.

## Exigence non négociable : données réelles uniquement

- Aucune organisation, boutique, personne, adresse, commande, vente, session de caisse, produit, fournisseur, stock, livraison ou mouvement prérempli ne doit être fourni en production.
- Les exports/imports de démonstration et les valeurs de repli ne peuvent pas servir de source métier. Une base vide doit rester réellement vide jusqu'à la création par un utilisateur authentifié.
- Le sélecteur de rôle, les identités `DEMO_MEMBERS`, l'organisation `org-selsebil`, les magasins `store-alger`/`store-blida` et les catalogues codés en dur doivent disparaître de l'application livrée.
- Les opérations métier doivent passer par une couche de données persistante, avec tenant_id/organization_id vérifié côté serveur ou RLS, transactions, contraintes, idempotence et journal d'audit.
- Ne pas activer une fonctionnalité tant que son stockage et ses tests de bout en bout ne sont pas réels.

## Chantier en cours — audit des données réelles

- `src/domain/seed.ts` contient 772 lignes de fixtures métier et de configuration de marque préremplie. Ne pas simplement supprimer le fichier : plusieurs écrans et calculs le consomment directement, ce qui casserait le rendu ou les workflows.
- `src/components/BackofficeView.tsx` utilise encore `DEMO_MEMBERS` pour les livreurs, le tableau des membres et les quotas (magasins/membres). Ces vues doivent recevoir les membres, magasins et limites réellement chargés depuis le tenant courant.
- L'écran de configuration de marque (`DEFAULT_SHOP_CONFIG`) a aussi des valeurs d'une boutique fictive et est persisté séparément sous `selsebil_shop_config_v1`.
- Plan de migration sans perte : ajouter d'abord une couche d'identité et de repositories typés; migrer l'ancien état local vers un export explicite et vérifiable (jamais importer automatiquement les fixtures); basculer les écrans sur les données serveur; puis supprimer les seeds et le stockage métier local. Tant que cette séquence n'est pas terminée, l'application ne doit pas être annoncée comme production-ready.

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


## Décision stack et authentification Google — 11 décembre 2026
- Décision utilisateur : conserver React + Vite + Rust ; aucune migration Flutter.
- Architecture cible : React/Vite Web + PWA ; hôte Android avec intégration Google native ; hôte Windows Rust ; Firebase Auth comme identité commune ; backend Firebase Admin et membership Supabase pour autoriser les API.
- Flux Google retenus : Firebase JS SDK popup/redirect pour Web/PWA ; fournisseur Google natif de l'hôte Android pour APK ; OAuth 2.0 Authorization Code + PKCE via navigateur système et redirect loopback pour Windows/Rust, puis échange d'une Google credential contre une session Firebase.
- Sécurité : un compte Google authentifié n'obtient aucun rôle métier par défaut. L'accès POS exige une appartenance active ; aucun rôle ne doit être choisi dans l'interface. Aucun secret OAuth confidentiel, Firebase Admin ou Supabase service role dans les bundles clients.
- Audit du dépôt main : aucune dépendance firebase côté client ; aucune configuration Firebase publique VITE_FIREBASE_* ; aucun dossier Android/Capacitor, aucune source Rust/Cargo et aucun hôte Windows Rust. packaging/desktop/main.cjs et electron-builder.json montrent encore un wrapper Electron. Le README annonce un APK Capacitor mais les sources de l'hôte Android ne sont pas présentes dans l'arbre Git observé.
- État : décision d'architecture documentée, authentification Google non implémentée. Ne pas annoncer Android natif ou Windows Rust comme fonctionnels avant création des hôtes, intégration OAuth et tests réels.
- Prochaine séquence : (1) introduire Firebase JS SDK + configuration publique validée et AuthProvider React ; (2) créer un écran de connexion et gérer les états sans organisation ; (3) implémenter provisionnement/adhésion tenant sans données fictives ; (4) créer l'hôte Android et son pont Google ; (5) créer le shell Rust Windows et son flux OAuth PKCE ; (6) injecter les ID tokens dans toutes les API ; (7) tests CI et tests de connexion réels sur chaque cible.

## Vérification CI après décision React/Vite/Rust — 11 décembre 2026

- **Validé** : les deux commits documentaires `fd9bd385` et `baffa8dd` ont chacun leur workflow CI et Pages terminés avec `success`. Pour `baffa8dd` : CI run `48865080748`, Pages run `48865080789`. Cela valide la documentation et le pipeline Web existant, pas l'authentification ni les applications natives.
- **Bloquant d'architecture confirmé pour l'onboarding** : le middleware global `/api` exige actuellement une membership active et retourne HTTP 403 avant d'atteindre les routes métier. Un utilisateur Firebase nouvellement inscrit ne peut donc pas appeler un futur endpoint de création de première organisation. Il faut un endpoint de bootstrap distinct, qui vérifie le Firebase ID token mais n'exige pas de membership préexistante, puis crée organisation + Owner dans une transaction SQL atomique. Il doit refuser toute tentative de second bootstrap non autorisé et être protégé contre les doubles soumissions.
- **Ordre d'implémentation obligatoire** :
  1. Ajouter Firebase Web SDK, variables publiques validées au démarrage et AuthProvider React (états explicites : configuration absente, session chargée, non authentifié, authentifié, memberships chargées, aucune membership, erreur).
  2. Ajouter un endpoint `GET /api/session` authentifié sans supposer de membership, qui retourne uniquement UID et memberships actives minimales ; ne jamais retourner de rôle client fourni par le navigateur.
  3. Implémenter bootstrap organisation + Owner avec transaction PostgreSQL et contrainte d'idempotence, puis invitations et adhésions.
  4. Construire les repositories et contrats de données avant de réactiver POS/backoffice : tant que les vues consomment `DEMO_*`, ne pas les afficher aux comptes réels.
  5. Transmettre Firebase ID token + `x-organization-id` à chaque API ; chaque opération doit revalider membership, rôle et périmètre organisation côté serveur.
  6. Ajouter tests unitaires et tests HTTP d'auth (401, 403, 503), isolation inter-tenant, bootstrap concurrent, révocation de membership et session expirée.
- **Décision de sécurité** : ne pas ajouter un écran Google Login isolé qui laisse ensuite entrer dans l'interface alimentée par les fixtures. Une authentification réussie ne doit jamais être présentée comme un POS opérationnel. Le client reste en état « configuration / authentification / création organisation » jusqu'à ce que les repositories réels et les autorisations soient terminés.
- **Non réalisé dans cette passe** : aucun code d'authentification, aucune migration SQL, aucun hôte Android/Rust, aucun binaire et aucune Release créés. Les workflows verts ne constituent pas une validation fonctionnelle de ces éléments.
## Implémentation Firebase Web — 11 décembre 2026

- **Ajouté** : dépendance Firebase Web SDK ; configuration publique via `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` et `VITE_API_BASE_URL`.
- **Ajouté** : écran Google Sign-In React avec état de configuration, chargement de session, session non authentifiée, compte sans organisation, membership confirmée et erreur. Le rôle n'est jamais choisi dans l'interface.
- **Ajouté** : `GET /api/session`, vérifiant le Firebase ID token avec Firebase Admin et renvoyant seulement UID + memberships actives.
- **Ajouté** : `POST /api/bootstrap` protégé par ID token, qui appelle une fonction SQL via Supabase service_role exclusivement côté serveur.
- **Ajouté** : migration `0002_auth_bootstrap.sql`. La fonction SQL utilise un verrou transactionnel par UID, vérifie l'absence de membership active, puis crée organisation + Owner dans la même transaction. L'exécution est réservée au rôle `service_role`.
- **Garde-fou** : même si une membership est présente, les écrans métier ne sont pas affichés : `App.tsx` dépend encore des fixtures DEMO_* et du stockage local. Le compte autorisé voit un état de blocage explicite plutôt que des données fictives.
- **Important** : la migration SQL doit être appliquée dans le projet Supabase avant le bootstrap. Configurer Firebase Web Google provider, domaines autorisés, variables VITE_* au build, Firebase Admin et Supabase service_role côté serveur. Ne jamais placer service_role dans VITE_*.
- **Limites connues** : Google popup seulement (pas encore redirect fallback PWA), pas encore création/connexion email-password, récupération mot de passe, invitation de membres, sélection multi-organisation, intégration du token sur les autres API, repositories métier réels, hôtes Android/Rust. L'authentification Web/PWA n'est pas encore validée avec un vrai projet Firebase.
- **Lockfile** : le dépôt possède `bun.lock`, mais le pipeline actuel installe via npm sans lockfile npm. Le lock Bun doit être régénéré avec Bun avant de considérer l'installation reproductible sous Bun ; ne pas utiliser `--frozen-lockfile` tant qu'il n'est pas synchronisé.
- **Tests requis avant activation** : build CI, test réel Google Sign-In, vérification ID token, compte sans membership, bootstrap réussi, deuxième bootstrap rejeté, concurrence de deux requêtes, panne Supabase et session expirée.
- **État de livraison** : implémentation initiale committée sur `main), en attente CI et configuration des services externes. Pas de Release créée.
- **CI vérifiée sur `a2de60a`** : installation npm, TypeScript `tsc --noEmit`, tests domaine et builds Web (racine + sous-chemin Pages) terminés avec succès dans le run `48866828996`.
- **Pages** : le run `48866829000` a été annulé pendant la succession de commits ; le déploiement du dernier état doit être relancé et confirmé séparément.
- **Correction sécurité SQL** : la fonction `bootstrap_organization` utilise désormais `SECURITY INVOKER`, un `search_path` vide et des noms de tables qualifiés. Les privilèges EXECUTE sont révoqués pour `PUBLIC`, `anon` et `authenticated`, puis accordés uniquement à `service_role`. Le backend n'appelle le RPC qu'avec la clé serveur. Cette approche évite un `SECURITY DEFINER` dans le schéma exposé.
- **Contrôle des connexions Supabase disponibles** : les deux projets connectés contiennent respectivement des tables de cartes/profils et des tables KidTok ; aucun ne correspond au schéma POS. Aucune migration n'a été appliquée à ces projets. Il faut rattacher explicitement le projet Supabase POS avant tout déploiement de schéma.
- **Limite de validation** : le build CI prouve le typage et le bundling, pas l'exécution réelle du RPC ni la connexion Google. Les tests sur un projet Firebase et un projet Supabase POS sont toujours requis.
- **Durcissement API ajouté** : toutes les routes protégées après `/api/session` et `/api/bootstrap` exigent désormais `x-organization-id` et vérifient que l'UID possède une membership active dans cet identifiant précis. Le contexte transmis aux handlers est réduit à cette membership. Les routes de bootstrap restent séparées et n'exigent pas d'organisation préalable.
- **CORS ajouté** : allow-list d'origines exacte via `CORS_ALLOWED_ORIGINS` (ou `APP_URL`), avec préflight et en-têtes Authorization/Content-Type/X-Organization-Id. Les requêtes frontend utilisent un Bearer token sans cookies cross-origin.
- **Risque restant identifié** : `integrations.json` est actuellement un fichier global du serveur et non une configuration isolée par organisation. Ne pas l'utiliser comme configuration multi-tenant tant que son modèle de stockage et ses autorisations ne sont pas refondus.

## Isolation multi-tenant — garde-fou intégrations — 11 décembre 2026

- **Correction de sécurité sur `main`** : les routes `/api/integrations/*` et `GET /api/sync/status` répondent désormais HTTP 501 tant que leur stockage reste global au serveur. Cela évite qu'un Owner/Admin d'une organisation lise ou modifie une configuration commune à toutes les organisations, ou consulte un ledger partagé.
- **Conséquence fonctionnelle assumée** : l'écran de configuration des intégrations ne peut pas être considéré comme opérationnel multi-tenant. Il doit rester indisponible jusqu'à l'ajout d'un stockage durable par organisation, d'une politique de chiffrement pour les secrets et de tests d'isolation. Les secrets Firebase Admin et Supabase service_role ne doivent jamais être saisis ou renvoyés au navigateur.
- **À implémenter ensuite** : table de configuration référencée par `organization_id`, séparation stricte des paramètres publics et secrets serveur, chiffrement/enveloppe ou gestionnaire de secrets, audit des changements et tests inter-tenant. Le ledger de synchronisation doit lui aussi être tenant-scoped avant d'exposer son statut.
- **Validation en attente** : CI et Pages déclenchées par le commit de correction ; aucune validation d'exécution ou de configuration externe revendiquée à ce stade.

## Décision produit — mode Démo isolé et Production — 11 décembre 2026

- Décision utilisateur : autoriser le remplissage de la base avec des données fictives via un bouton explicite de démonstration ; pouvoir utiliser ensuite le POS en conditions réelles sans ces données.
- **ADR-009 ajouté** : mode Démo dans un tenant séparé marqué `is_demo`, seed atomique et idempotent, badge persistant, aucune fixture injectée silencieusement en production.
- Le bouton de réinitialisation, s'il est conservé, sera limité au tenant Démo et contrôlé côté serveur. Aucun bouton générique « Clear DB » dans une organisation réelle. Les données de production ne sont jamais effacées pour basculer de mode.
- Les données Démo doivent exercer les vrais workflows et contraintes métier, mais ne jamais déclencher de paiements, messages, livraisons ou intégrations externes réelles.
- **Non implémenté dans ce commit** : création du tenant Démo, endpoints de seed/reset, migration SQL `is_demo`, interface de sélection du mode. Ne pas présenter cette fonctionnalité comme disponible avant leur implémentation et leurs tests.
- Prochaine séquence : concevoir migration tenant + contraintes, RPC transactionnel de seed idempotent, garde-fous d'effets externes, puis UI Démo/Production. Vérifier qu'aucun compte existant ni aucune donnée locale n'est écrasé.


## Tenant de démonstration — première tranche backend — 11 décembre 2026

- **Ajouté sur main** : migration `0003_demo_tenant.sql`. Les organisations portent désormais `is_demo` et `demo_owner_uid`, avec contrainte de cohérence et index unique partiel garantissant au plus un tenant Démo par UID Firebase.
- **Ajouté** : fonction SQL `activate_demo_organization`, transactionnelle et sérialisée par verrou consultatif UID. Elle crée un tenant indépendant, son Owner, une boutique, un dépôt, trois produits synthétiques privés et les mouvements d'ajustement initiaux. Une nouvelle activation du même compte renvoie le tenant existant sans dupliquer les enregistrements.
- **Ajouté sur main** : `POST /api/demo/activate`. La route vérifie un Firebase ID token révoqué/expiré compris, n'exige pas de membership préalable, puis appelle la fonction SQL avec `SUPABASE_SERVICE_ROLE_KEY` côté serveur. Elle renvoie l'identifiant du tenant et le statut de création ; aucun secret n'est transmis au client.
- **Isolation** : une organisation réelle existante n'est ni modifiée ni convertie. Le tenant Démo est distinct et peut coexister avec les memberships réelles du même compte. Les articles de démonstration sont marqués `is_public=false`.
- **Limites explicites** : cette tranche ne génère pas de ventes, commandes web, encaissements, retours, sessions de caisse ou utilisateurs fictifs, car le schéma courant ne fournit pas les agrégats et contraintes nécessaires. Elle ne propose aucun reset/suppression. Le bouton d'activation est présent dans AuthGate pour les comptes sans membership et ceux déjà autorisés ; le badge permanent dans l'application métier et la sélection explicite du tenant restent à implémenter.
- **Validation restante** : appliquer 0003 uniquement sur le projet Supabase POS dédié ; exécuter deux activations séquentielles et concurrentes ; vérifier les lignes, contraintes, droits RPC et isolation ; lancer CI/Pages. Les projets Supabase connectés déjà inspectés ne sont pas des bases POS et ne doivent pas recevoir cette migration.
- **État** : backend préparé dans le dépôt, non activable tant que la migration n'est pas appliquée et que les secrets Firebase Admin/Supabase POS ne sont pas configurés. Aucun test PostgreSQL réel n'a été exécuté dans cette session.


## Vérification PostgreSQL des migrations — 11 décembre 2026

- Ajout du workflow `.github/workflows/database.yml` : PostgreSQL 16 jetable, création des rôles Supabase minimaux et du stub `auth.jwt()`, application séquentielle de toutes les migrations.
- Ajout de `supabase/tests/migrations.integration.sql` : contrôle des privilèges RPC (anon/authenticated interdits, service_role autorisé), bootstrap de la première organisation, refus du second bootstrap, activation Démo idempotente, présence des trois produits et mouvements attendus, absence de fuite du seed vers l'organisation réelle.
- **Validé** : run PostgreSQL `48873422348`, toutes les étapes terminées avec `success` sur le commit `318abc9`. Ce test exécute les RPC en tant que `service_role` avec les privilèges de tables attendus ; il ne contacte pas le projet Supabase de production et n'applique aucune migration distante.
- **En cours de vérification** : CI TypeScript/tests/build et déploiement Pages sur le commit courant `a763cc6`.
- **Limite persistante** : cette validation démontre la compatibilité SQL sur PostgreSQL 16 et les invariants couverts, pas le comportement d'un projet Supabase réel, ses paramètres Auth/RLS, ni l'activation via Firebase réel.


## Revue des chantiers — 12 décembre 2026 (état constaté sur main)

### Décision d'authentification corrigée

- **Décision utilisateur définitive** : Google Sign-In uniquement, sans Firebase. ADR-011 remplace les ADR Firebase précédents.
- **Code déjà présent** : src/auth/AuthGate.tsx utilise supabase.auth.signInWithOAuth avec provider google, et src/auth/supabase.ts initialise Supabase JS en PKCE avec persistance et renouvellement automatique. server.ts valide les access tokens avec l'endpoint Supabase Auth /auth/v1/user, puis recherche les memberships.
- **Validation non acquise** : aucune preuve de connexion Google réelle dans un navigateur ni de callback Android/Windows. La configuration du provider Google et des URL autorisées reste à vérifier dans le Dashboard Supabase.
- **Dette de nettoyage** : FirebaseIntegrationSettings, les paramètres Firebase de CloudIntegrationConfig, les composants Firebase de IntegrationsAdminPanel, les variables et les commentaires historiques subsistent. Les colonnes SQL firebase_uid/demo_owner_uid sont historiques et ne doivent pas être renommées sans migration rétrocompatible.

### Vérification réelle du projet Supabase connecté

- Projet actif : mevzxtxsctuxmogywwyw, PostgreSQL 17.12.
- 62 tables métier dans public ; RLS activée sur toutes les tables listées. Les tables métier sont à zéro ligne, sauf permissions qui contient 25 entrées de référentiel système.
- L'historique supabase_migrations.schema_migrations contient sept migrations datées 20261211212100 à 20261211212831 : pos_core_schema_and_storage, pos_integrity_bootstrap_and_privileges, pos_compat_returns_expenses_and_bootstrap, lock_down_admin_rpc_and_helpers, pos_store_scoped_rls_storefront_and_realtime, pos_public_catalog_and_scoped_access, pos_updated_at_and_ledger_immutability.
- **Écart bloquant** : ces sept migrations ne correspondent pas aux fichiers versionnés 0001_initial_schema.sql, 0002_auth_bootstrap.sql, 0003_demo_tenant.sql. La fonction live public.bootstrap_organization(text,text,text) est une fonction SECURITY DEFINER, retourne jsonb, vérifie le claim service_role ou la correspondance du sub, et son ACL observée autorise service_role (ainsi que le propriétaire postgres). Elle n'est pas identique à la fonction SECURITY INVOKER du fichier local 0002. La fonction activate_demo_organization n'a pas été trouvée dans le projet connecté.
- **Interdiction opérationnelle** : ne pas lancer db push, rejouer les migrations 0001 à 0003, ni appliquer le snapshot sur cette base. Faire d'abord un diff complet catalogue/live, reconstruire une baseline versionnée et une chaîne de migrations incrémentales non destructives.
- Aucune migration SQL n'a été exécutée pendant cette revue. Aucune donnée métier n'a été créée, supprimée ou modifiée.

### Contrôles CI, release et sécurité

- Commit main observé : 3f4e1d857e585f9c6278829fc2a91198c03388de (docs(auth): flag Firebase and Supabase token mismatch).
- CI GitHub Actions run 48879802002 : success sur ce commit.
- Aucune GitHub Release n'est publiée à la date de cette revue. Les workflows présents (ci.yml, database.yml, pages.yml, release.yml) ne prouvent pas à eux seuls qu'un APK/EXE natif existe.
- Le test PostgreSQL jetable 48873422348 avait validé les migrations locales sur PostgreSQL 16 ; il ne valide pas la dérive avec le projet Supabase connecté ni le parcours OAuth réel.
- Advisor sécurité : quatre tables internes (cloud_outbox, mutation_receipts, schema_versions, sync_cursors) ont RLS sans politique. Contrôle des GRANTs effectué : SELECT refusé à anon et authenticated, autorisé à service_role sur les quatre tables. Le verrouillage backend-only est donc confirmé pour la lecture ; contrôler les autres privilèges lors de la revue complète des écritures.
- Advisor performance : trois politiques signalées (members_select_self_or_admin, web_orders_select_scoped, web_orders_update_scoped), une double politique permissive SELECT sur devices, et 147 index non utilisés. Ne pas supprimer les index sur une base sans charge réelle ; auditer les politiques puis optimiser avec tests RLS avant modification.

### Registre des chantiers non terminés

| Priorité | Chantier | État réel / condition de clôture |
|---|---|---|
| P0 | Google OAuth Supabase | Implémentation Web existante ; provider/redirects et test E2E réel à valider. Nettoyer les restes Firebase sans renommer les colonnes historiques prématurément. |
| P0 | Alignement migrations | Bloqué par dérive entre sept migrations live et trois fichiers locaux. Établir baseline + diff, sans reset ni replay destructif. |
| P0 | AuthGate et accès métier | L'état ready de AuthGate affiche actuellement un panneau de verrouillage au lieu de rendre children. C'est volontaire tant que les écrans consomment les fixtures ; remplacer par un workspace réellement chargé avant d'ouvrir l'accès. |
| P0 | Données réelles | App.tsx initialise encore produits, ventes, commandes, sessions, stock, retours et Outbox depuis DEMO_*/localStorage. Repositories Supabase/API typés, organisation active et magasins réels manquants. |
| P0 | Bootstrap Owner | RPC présente dans le projet live, mais définition différente du fichier local. Réconcilier la migration et tester avec vrai compte Google, concurrence, second bootstrap et refus d'accès. |
| P1 | Mode Démo | Migration 0003 et endpoint sont dans le dépôt, mais la RPC n'est pas présente dans la base connectée. Pas de seed/reset déclaré disponible. Garder tenant Démo isolé, sans toucher à la production. |
| P1 | API multi-tenant | /api/integrations/* et /api/sync/status sont volontairement bloqués en 501 tant que stockage et ledger ne sont pas isolés par organisation. Concevoir stockage tenant-scoped, chiffrement des secrets et audit. |
| P1 | Transactions métier | Implémenter ventes, lignes, paiements, stock et mouvements en transactions atomiques, immutabilité des ventes, idempotence et audit. Aucun écran de caisse réel avant tests d'intégration. |
| P1 | Outbox cloud | Endpoint actuel refuse volontairement l'acquittement metadata-only. Définir payloads métier versionnés, cloud_outbox, receipts idempotents, retries, conflits et reprise réseau. |
| P2 | P2P LAN | Non implémenté. Pas de réplication métier avant authentification des pairs, atomicité locale, résolution de conflits et tests de convergence/perte réseau. |
| P2 | Rust/SQLite et hôtes natifs | Aucun crate/hôte Rust/SQLite, hôte Android ou EXE Rust observé. Conserver React/Vite ; développer le cœur Rust et hôtes natifs avant d'annoncer Android/Windows natifs. |
| P2 | Releases multiplateformes | Aucun asset Release actuellement. Construire et publier Web/PWA, APK et EXE seulement après existence des hôtes, builds reproductibles, signature/configuration et tests sur cibles. |

### Prochaine séquence technique obligatoire

1. Réconcilier le schéma Supabase live avec une baseline/migrations versionnées sans perte de données.
2. Finaliser Google OAuth Supabase sur Web/PWA et tester session, expiration, révocation, bootstrap et isolation de deux organisations.
3. Retirer la configuration Firebase obsolète du code et des écrans ; conserver les colonnes historiques firebase_uid comme alias jusqu'à migration sûre.
4. Créer les repositories et remplacer progressivement les fixtures/localStorage par des lectures/écritures réelles tenant-scoped. Garder AuthGate fermé tant que les repositories ne sont pas opérationnels.
5. Construire les transactions POS/stock, Outbox, reprise et conflits ; ensuite seulement étudier P2P.
6. Ajouter le cœur Rust/SQLite et les hôtes Android/Windows, puis CI et GitHub Releases avec binaires réels.

Aucun chantier ci-dessus n'est déclaré terminé sur la seule base de cette revue. Clôture uniquement avec code versionné, tests reproductibles, CI verte et, pour les livrables, Release publiée.


- **CI après mise à jour du registre** : run 48953229573 terminé avec success sur db18eed. Le déploiement Pages correspondant est encore en cours de finalisation ; ne pas le déclarer publié avant son statut final.
