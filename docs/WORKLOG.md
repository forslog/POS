# Worklog — POS

> Mise à jour : 12 décembre 2026 — audit du dépôt et de Supabase. Branche de travail : `main` uniquement.
> Les éléments « intégrés » ne sont pas considérés comme « validés production » avant build natif, tests sur appareils et recette métier.
> Le registre opérationnel exhaustif et actualisable des tâches ouvertes, dépendances, critères de sortie et consignes de reprise est `docs/REMAINING_WORK.md`. Toute IA qui reprend le projet doit le lire et le mettre à jour à chaque chantier.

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
- [x] CI complète validée sur `b0ef8cb` : typecheck/tests/build Web, installateur Windows NSIS et APK Android debug réussis. Cela ne remplace pas les tests d'installation réelle.
- [x] Suppression des données métier d'exemple du bundle frontend et des lectures/écritures localStorage de l'App.
- [x] Checkout storefront fail-closed : le handler local qui fabriquait une commande en mémoire est neutralisé ; aucune commande n'est confirmée tant que la RPC transactionnelle Supabase n'existe pas.
- [x] Suppression des valeurs d'adresse fictives du formulaire storefront ; la commune provient du magasin actif et l'adresse détaillée reste vide.
- [x] Les fixtures de tests sont isolées dans `tests/fixtures/domain.ts`, non importées par l'application.
- [x] App : lectures initiales limitées et scopées à l'organisation pour magasins, produits, fournisseurs, membres, zones et mouvements de stock ; abonnement Realtime sur magasins, produits et fournisseurs.
- [x] Données d'exemple optionnelles : RPC SQL et Edge Function `seed-demo-data` déployés ; bouton Owner/Admin ; aucune vente, commande, client ou transaction fictive n'est créée.
- [x] Migrations distantes : 15 au total. Le dépôt versionne 8 fichiers ; les 7 migrations historiques initiales ne sont pas encore reconstituées localement. Les migrations transactionnelles récentes sont présentes dans la base distante.
- [x] Documentation README, décisions, cahier des charges, pipeline et Supabase mise à jour pour refléter la stack active.

## Décision architecture PostgreSQL local (12/12/2026)

- [x] Décision actée : SQLite interdit sur toutes les plateformes.
- [x] POS local monoposte/multiposte : PostgreSQL local, serveur hôte Windows et API LAN Rust.
- [x] Postes clients Windows/Android : API Rust uniquement ; aucun accès direct PostgreSQL ni secret SQL côté client.
- [x] Web/PWA/e-commerce : Supabase PostgreSQL obligatoire, même lorsque le POS local est actif.
- [x] Séparation des données locales et Web documentée ; synchronisation locale → Supabase définie comme chantier distinct, non activée.
- [ ] Provisionner PostgreSQL sur le poste hôte Windows (installation/version supportée, service Windows, port loopback/LAN fermé aux clients).
- [ ] Implémenter le superviseur Rust : health check, init, migrations, sauvegarde/restauration, rotation et upgrade PostgreSQL.
- [x] Ajouter un premier modèle Rust pur d'évaluation des annonces de serveurs LAN : serveur unique, absence d'autorité vérifiée, autorités multiples dans un cluster et clusters distincts pour la même organisation. Tests unitaires ajoutés ; CI complète réussie sur `439ff78889340d42005ceb3e8785511c587ab4de` (Web/Rust, Android APK, Windows natif et Pages).
- [ ] Identité persistante par installation ajoutée dans `src-tauri/src/installation_identity.rs` : UUID d'installation + UUID serveur stables, cluster initialement non affecté, version de format, écriture temporaire puis renommage atomique. Une identité existante corrompue ou de version inconnue provoque un échec fermé ; aucune régénération silencieuse. Trois tests unitaires ajoutés. Intégrée au démarrage Rust ; CI du commit `b3dda09` à vérifier.
- [ ] Brancher ce modèle sur une identité persistante, la découverte mDNS/DNS-SD et l'alerte UI. Le modèle actuel n'effectue aucune découverte et n'autorise aucune écriture LAN.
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
- Détection des serveurs multiples sur un même LAN : chaque instance hôte doit publier une identité stable, l'organisation POS, l'identifiant du cluster local, le rôle et un état d'autorité vérifiable. Si un poste détecte deux serveurs candidats pour le même cluster/organisation, afficher une alerte persistante et explicite avec les deux identités, adresses, versions, états et dernière preuve d'autorité. Ne jamais choisir silencieusement un serveur ni répliquer automatiquement entre deux bases indépendantes.
- Résolution du conflit de serveurs : un administrateur autorisé doit pouvoir conserver le serveur courant et rétrograder l'autre en client, ou effectuer un transfert contrôlé du rôle hôte. La procédure doit vérifier la compatibilité et l'état des données, drainer les écritures, sauvegarder/valider, révoquer l'ancienne autorité puis promouvoir le nouveau serveur. Journaliser l'opération et permettre l'annulation avant le point de bascule.
- Sécurité anti split-brain : l'alerte seule ne suffit pas. Toute écriture exige une autorité exclusive vérifiée par lease/epoch ou mécanisme de fencing ; un serveur isolé ou ayant perdu son bail doit refuser les nouvelles écritures. Un simple timeout ou une détection mDNS ne prouve pas qu'un serveur est mort.
- Si les deux serveurs possèdent des données locales divergentes ou des identifiants de cluster différents, ne pas rétrograder/fusionner automatiquement : bloquer les écritures ambiguës, afficher un diagnostic et exiger une procédure d'import/réconciliation contrôlée après sauvegarde.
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

### Constats techniques confirmés pendant la reprise

- Le runtime Rust actuel démarre PostgreSQL 18, mais configure `listen_addresses=127.0.0.1`, lie l'API Axum à `127.0.0.1:8765` et n'expose que `GET /health`. Il n'existe donc pas encore d'API LAN pour les clients Android/Windows ; le multipostes n'est pas opérationnel.
- Le schéma local métier et son mécanisme de migrations ne sont pas encore installés par ce runtime ; son propre message d'état l'indique explicitement.
- L'audit SQL a confirmé 198 policies publiques : 63 SELECT, 53 INSERT, 44 UPDATE, 37 DELETE et 1 ALL. Une policy `permissions_read_authenticated` utilise `USING (true)` ; sa portée au catalogue de permissions doit être confirmée, mais elle n'est pas anonyme.
- Les 10 fonctions publiques `SECURITY DEFINER` sont : `bootstrap_organization`, `pos_adjust_stock`, `pos_close_register_session`, `pos_create_product`, `pos_finalize_sale`, `pos_finalize_sale_v1_internal`, `pos_open_register_session`, `pos_update_product`, `rls_auto_enable`, `seed_demo_catalog`. Les privilèges `EXECUTE` à `anon` sont absents dans l'état inspecté. Six fonctions métier sont exécutables par `authenticated`; les fonctions internes et bootstrap/seed ne le sont pas.
- La recherche d'historique GitHub pour les sept chemins de migration attendus retourne zéro commit. La liste Supabase donne les versions/noms, pas les contenus SQL. Les fichiers sources ne peuvent donc pas être restaurés depuis le dépôt/historique Git consulté ; ne pas les reconstituer à partir du schéma courant en les présentant comme les originaux.
- Correctif poussé : les constructeurs de ventes POS, commandes Web et encaissements COD ne doivent plus convertir `isOnline=true` en `acked`/`synced`. Les événements restent `pending` et les documents `pending_server`/`pending_cloud` jusqu'à une confirmation transactionnelle réelle. Tests ajoutés pour les chemins en ligne et les replays ; exécution CI à vérifier.
### Alertes Supabase constatées

- 3 alertes de performance RLS (`auth_rls_initplan`) concernant `organization_members` et `web_orders`.
- 10 fonctions `SECURITY DEFINER` dans le schéma public (dont 6 RPC métier accessibles à `authenticated`, une fonction interne de finalisation vente, bootstrap, seed et `rls_auto_enable`). Aucun droit `EXECUTE` à `anon` n'a été observé. Les `search_path`, droits effectifs et corps SQL doivent être vérifiés fonction par fonction avant certification.
- 1 cas de policies permissives multiples sur `devices`.
- Protection des mots de passe compromis désactivée dans Supabase Auth.
- 4 tables techniques avec RLS sans policy : `cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`. Le refus par défaut est cohérent pour un accès serveur uniquement ; confirmer les grants et les chemins backend. `sync_conflicts` et `devices` ont des policies séparées à auditer.
- 133 index signalés inutilisés par le linter : ne pas les supprimer sans mesures de charge et analyse des requêtes.

## Non validé / bloquant avant production

- [x] CI complète sur `b0ef8cb` : Web/typecheck/tests, Windows NSIS et Android debug APK terminés avec succès. Aucun test d'installation sur appareil/VM n'est couvert par cette compilation.
- [x] CI du modèle Rust LAN : workflow `48987823733` terminé avec `success` sur `439ff78889340d42005ceb3e8785511c587ab4de` ; build Web/Rust, APK Android et build Windows natif validés en CI. Tests d'installation sur appareils/VM toujours distincts.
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

1. CI du modèle Rust LAN validée sur `439ff78889340d42005ceb3e8785511c587ab4de` ; le modèle reste une évaluation pure, sans découverte ni autorisation d'écriture.
2. Identité d'installation et serveur persistée. Prochaine étape : enrôlement authentifié du cluster et association à l'organisation via un flux d'administration ; le cluster reste volontairement `None` et aucun droit d'autorité n'est déduit de l'identité locale. Les secrets d'authentification et certificats devront être protégés séparément (DPAPI/stockage sécurisé), pas ajoutés à ce fichier d'identité.
3. Implémenter la découverte LAN et les annonces authentifiées, puis l'autorité exclusive (lease/epoch/fencing) avant toute API LAN en écriture.
4. Construire l'alerte UI et le workflow administrateur de résolution/transfert, avec sauvegarde et journal d'audit.
5. Tester les scénarios double serveur, split-brain, panne réseau, redémarrage et transfert avant toute activation multiposte.
6. Poursuivre séparément les chantiers OAuth, baseline migrations, RPC métier et réplication durable.
7. Publier une Release uniquement après validation native et tests d'installation.

## Nouveau chantier UX et exploitation magasin — 12/12/2026

### Caisse POS et navigation
- [x] Le champ de recherche/scan reprend automatiquement le focus après l'ajout d'un article, afin de recevoir les lecteurs USB/Bluetooth en mode clavier.
- [x] Le montant à payer est désormais présenté dans un bloc à fort contraste avec typographie agrandie (desktop/tablette).
- [ ] Refaire la caisse en deux panneaux desktop/tablette : catalogue et lignes de ticket détaillées, ticket persistant à côté du catalogue ; conserver une mise en page mobile adaptée.
- [x] Résolution du scan clavier/caméra pour EAN, SKU, UUID produit, QR JSON et URL avec paramètres reconnus ; un code inconnu ou ambigu est refusé. Tests de domaine ajoutés (exécution CI en attente).
- [x] Le flux caméra est arrêté à la fermeture ; le callback d'ajout stable évite de redémarrer la caméra à chaque rendu et un code maintenu dans le viseur n'est ajouté qu'une fois jusqu'à sa sortie du champ. Compatibilité BarcodeDetector dépendante du navigateur et à valider sur appareils réels.
- [x] Navigation tablette/desktop via drawer latéral par rôle ; barre basse conservée uniquement sur mobile.
- [x] Entrée « À propos » accessible depuis le menu mobile et le drawer desktop/tablette, attribution « Ramzi · FORSLOG LTD » ; aucune coordonnée non fournie n'est inventée.

### Fiscalité et TVA configurable
- [ ] Clarification du modèle : la TVA doit être configurable globalement, par catégorie et par article, avec priorité article > catégorie > globale.
- [ ] Ajouter des valeurs explicites (taux, mode d'application, dates d'effet si nécessaires) et une validation des taux ; ne pas remplacer arbitrairement les taux existants.
- [ ] Résoudre le taux applicable au moment de la vente et figer taux, base taxable et montant TVA dans chaque ligne/ticket afin qu'une modification ultérieure de configuration ne réécrive jamais l'historique.
- [ ] Implémenter la résolution et le calcul dans le domaine puis dans la RPC transactionnelle de vente ; tester arrondis, remises, articles multi-taux et cas d'exonération.
- [ ] Vérifier les règles fiscales applicables avant d'activer un taux par défaut ou une règle réglementaire.

### Inventaire, clôture et alertes
- [ ] Construire un inventaire physique par dépôt : session de comptage, gel logique du périmètre/instantané, saisie ou import, comparaison théorique/réel, écarts, justification, validation par rôle autorisé et mouvements d'ajustement transactionnels.
- [ ] Prévoir la clôture annuelle : date de coupure, inventaire validé, valorisation selon méthode définie, rapprochement des mouvements, export/rapport, sauvegarde et verrouillage de période ; aucun effacement ni remise à zéro du ledger.
- [ ] Ajouter seuil d'alerte configurable par article (et éventuellement seuil par dépôt), états rupture/stock bas et notifications persistantes dans l'administration.
- [ ] Configurer les notifications WhatsApp côté administration. Première étape possible : lien wa.me avec texte prérempli déclenché par un utilisateur ; l'envoi automatique nécessite WhatsApp Business Platform/Cloud API, secrets serveur et validation du numéro/modèle, jamais de secret dans le frontend.
- [ ] Ajouter déduplication, journal d'envoi, retry et acquittement si l'envoi automatique officiel est activé.

### Critères de validation bloquants
- Aucune TVA, clôture d'inventaire, notification ou modification de stock ne doit être validée uniquement dans l'état React.
- Toutes les écritures métier doivent être persistées transactionnellement, scopées organisation/dépôt, autorisées par RLS/RBAC et journalisées.
- Les ventes historiques gardent leurs taux et montants fiscaux d'origine ; les clôtures d'année sont immuables et auditables.
- Tests obligatoires : scanner clavier avec suffixe Enter/Tab, focus après ajout, code QR reconnu/inconnu, multi-taux et arrondis, inventaire avec écarts, double validation, interruption réseau, permissions et clôture annuelle sans perte de ledger.

### Vérifications de schéma complémentaires
- [x] Le schéma distant contient déjà `stock_counts` et `stock_count_lines`, avec RLS limité à l'organisation/dépôt et insert/update réservés aux rôles Owner/Admin/Manager ; ces tables n'ont pas encore de RPC métier de comptage/finalisation identifiée.
- [x] `organizations.settings` est un JSONB disponible pour la configuration globale ; `categories` possède `organization_id` et `products.category_id`, mais aucune colonne TVA de catégorie.
- [x] `products.tax_bps` est NOT NULL avec défaut 1900 ; `sale_lines.tax_rate_snapshot` et `tax_minor` existent déjà. La RPC actuelle calcule uniquement avec `products.tax_bps` et ignore la TVA globale/catégorie.
- [ ] Avant d'activer l'héritage fiscal, concevoir une migration rétrocompatible permettant de distinguer les articles en héritage de ceux avec taux explicitement forcé ; préserver les taux et montants de toutes les ventes historiques. Ne pas réinterpréter automatiquement les taux existants.
- [x] Diagnostic CI corrigé : le job Windows exécutait `cargo test` avant la génération de `src-tauri/icons/icon.ico`. Le workflow appelle maintenant `npm run tauri:icon` après installation des dépendances et avant les tests Rust.



## Nouveau chantier métier — caisse, TVA, inventaire et alertes (12/12/2026)

Spécification détaillée : `docs/POS_CAISSE_TVA_INVENTAIRE.md` (commit `e1ae0857a3478bfb6a173adfa69e4dee5026a354`).

- [ ] TVA multi-niveau : article > catégorie > globale organisation. Schéma actuel : `products.tax_bps` est NOT NULL avec défaut 1900 ; `categories` n'a pas de taux ; aucune table de configuration TVA globale identifiée. `sale_lines.tax_rate_snapshot` et `tax_minor` existent. La RPC `pos_finalize_sale_v1_internal` lit actuellement uniquement `products.tax_bps`, calcule une taxe incluse dans le prix, et fige le taux dans la ligne. Le taux global/catégorie ne doit pas être simulé côté client ; migration et remplacement transactionnel de la RPC requis.
- [x] Caisse desktop : le catalogue et le ticket sont déjà côte à côte ; le total a été agrandi (commit `554dad7`). Le ticket conserve ses lignes, quantités, remise et paiement.
- [ ] Détail TVA multi-niveaux : un aperçu de TVA incluse utilisant le taux article actuel est affiché dans la caisse (commit `554dad7`), calculé selon la même formule que la RPC actuelle. Il ne remplace pas encore la configuration globale/catégorie, ni la validation de ces taux dans la RPC.
- [x] Scanner HID : le champ de recherche reçoit les codes et le code actuel restaure déjà le focus lorsque la caisse est ouverte, après les mises à jour du panier. À compléter : garantir focus après tous les dialogues/actions, vérifier Enter/Tab et tests sur matériel.
- [x] QR : la caméra supporte `qr_code` et `resolveProductFromScan` accepte un code brut, un JSON d'identifiant ou une URL avec paramètre reconnu (`barcode`, `sku`, `productId`, `product_id`, `gtin`, `id`). La résolution exige un seul produit ; aucun contenu n'est exécuté. Tests anti-doublon matériel restant.
- [x] Navigation : un bouton Menu ouvre déjà un drawer latéral desktop/tablette ; la barre basse reste mobile. Vérifier les breakpoints/tablettes et le parcours RBAC en recette.
- [x] À propos : l'écran existant affiche « Ramzi · FORSLOG LTD ». Coordonnées non fournies et donc non inventées.
- [ ] Inventaire : sessions, snapshot, comptage, écarts, validation atomique, mouvements immuables, reprise et clôture annuelle/valorisation.
- [ ] Ruptures : seuils par article/dépôt, alertes in-app dédupliquées, intégration WhatsApp facultative côté serveur avec outbox et accusé d'envoi.
- [ ] Tests métier et recette matérielle scanner HID/caméra Android et desktop.

La CI du commit `6c0555706119dc665cf8a0234d26805465981c5e` est verte : Web typecheck/tests/build, APK Android, tests Rust, formatage Rust et installateur Windows NSIS. Pages également verte. Ce résultat valide le pipeline uniquement ; aucun test matériel, OAuth réel ou inventaire métier n'est certifié.


## 2026-12-12 — Frontière de sécurité Owner système

- Migration `20261212193000_system_owner_security_boundary.sql` appliquée sur Supabase.
- `private.is_system_owner()` vérifie le claim JWT email exact, le lien `sub = auth.uid()`, l'identité `auth.users` et `email_confirmed_at`.
- `private.has_org_role()` accorde le scope global au seul Owner système validé côté serveur, sans membership synthétique.
- Triggers empêchent les non-Owner système d'insérer, modifier ou supprimer un membership `owner`, de modifier `organizations.owner_uid` ou de supprimer une organisation.
- L'ancien `bootstrap_organization` est désactivé. `pos_create_organization()` crée une organisation depuis le compte Owner système sans créer de membership conventionnel.
- AuthGate vérifie la RPC `pos_is_system_owner()` avant le chargement des memberships ; écran Owner séparé, création organisationnelle Owner-only. Les comptes ordinaires sans membership voient un état d'accès en attente au lieu de devenir Owner automatiquement.
- L'Edge Function de création conserve le JWT utilisateur et n'utilise plus service_role pour l'appel de création.
- Tests rollback exécutés sur le projet cible : spoof JWT/user_metadata refusé ; modifications/insertions/suppressions Owner refusées à un propriétaire d'organisation ordinaire ; protection owner_uid ; ancien bootstrap et création plateforme refusés aux non-Owner. Les deux memberships Owner existants sont toujours présents.
- Le compte `forslog@gmail.com` n'existait pas encore dans `auth.users` au dernier contrôle : le test positif et la recette cross-organisation avec son JWT restent bloqués jusqu'au premier login/confirmation.
- CI a détecté une erreur TypeScript `PromiseLike.finally` dans l'écran plateforme ; corrigée dans `94db60f`. CI de cette révision à recontrôler.
- Détails, critères de sortie et tâches ouvertes : `docs/REMAINING_WORK.md`.


## 2026-12-12 — TVA hiérarchique et calcul après remise

- Panneau `TaxSettingsPanel` ajouté et intégré au Backoffice pour les rôles Owner/Admin ; navigation desktop/tablette et bottom bar mobile mises à jour.
- Taux organisation, catégorie et article modifiables ; vide = héritage, 0 = exonération ; affichage du taux effectif et de sa source.
- Produits chargés par pages de 30 ; catégories chargées en limite bornée.
- Types DB mis à jour pour `default_tax_bps`, `categories.tax_bps`, `products.tax_bps_override` et RPC TVA.
- `private.recompute_org_product_tax` incrémente désormais `version` et `updated_at` uniquement lorsque le taux effectif hérité change. L'archivage d'une catégorie déclenche aussi le recalcul.
- RPC TVA autorise l'Owner système vérifié sans membership ; les administrateurs/owners d'organisation restent limités à leur organisation.
- Correction de la remise ticket : allocation déterministe au prorata des lignes, centimes restants distribués de façon stable, TVA calculée sur le montant TTC net remisé, `sale_lines.discount_minor` et `line_total_minor` cohérents, TVA entête pré-calculée avant insertion de la vente immuable.
- Test SQL rollback exécuté : variation globale/catégorie, archivage, version cache, vente multi-taux avec remise, total net et somme des taxes lignes/entête. Tous les changements de test sont annulés ; aucune vente de test ni membership de test n'est conservé.
- Migrations TVA appliquées : `20261212194500_tax_recompute_product_version`, `20261212195000_tax_category_lifecycle_recompute`, `20261212195500_system_owner_tax_configuration_scope`, `20261212200000_pos_sale_discount_vat_allocation`, `20261212200500_pos_sale_tax_snapshot_after_discount`, `20261212201000_pos_sale_discount_vat_precompute`.
- CI du nouveau panneau et de ces migrations à confirmer sur le HEAD ; voir `docs/REMAINING_WORK.md`.


## 2026-12-12 — Durcissement des privilèges des tables d'inventaire

- Audit des privilèges a révélé des grants client superflus : `anon` détenait notamment INSERT/UPDATE/DELETE/TRUNCATE sur certaines tables de stock ; `authenticated` détenait TRUNCATE et TRIGGER. RLS ne constitue pas une protection contre TRUNCATE.
- Migration `20261212205500_stock_ledger_client_privilege_hardening.sql` appliquée à Supabase : retrait de tous les privilèges client sur les tables critiques, puis SELECT uniquement à `authenticated`. Les écritures sont réservées aux RPC SECURITY DEFINER ; les quatre RPC de comptage restent exécutables.
- Vérification SQL réussie : privilèges SELECT présents, aucune écriture/TRUNCATE/trigger client, EXECUTE des RPC conservé. Données existantes inchangées : aucune session/ligne d'inventaire, 7 mouvements au moment du contrôle.
- Test de régression ajouté : `supabase/tests/stock_ledger_privileges.sql`.
- Le workflow inventaire reste partiellement validé : compléter tests intégration/concurrence et recette UI. CI complète du commit de durcissement à confirmer.


## 2026-12-12 — Tests de non-régression inventaire

- Exécution de `supabase/tests/stock_count_workflow.sql` sur Supabase sans exception. Le test rollback a trouvé un dépôt actif, produits trackés et utilisateur confirmé non membre ; il vérifie démarrage, blocage des mouvements concurrents, saisie de toutes les lignes, finalisation, idempotence, rapprochement ledger/balance et annulation. Après rollback : 0 comptage, 0 ligne et 7 mouvements existants, donc aucune donnée métier conservée.
- `supabase/tests/stock_ledger_privileges.sql` renforcé : vérifie l'absence de tout privilège d'écriture/trigger/référence pour anon/authenticated sur les quatre tables de stock, absence de SELECT anon, SELECT authenticated et EXECUTE des RPC. Test exécuté sur Supabase sans exception.
- Dernier commit de test : `4fb3550ae8ad72b2b62770d31b6d965a7b9b4d80`. CI/Pages à confirmer.


## 2026-12-12 — Extension des tests du workflow inventaire

- Le test rollback couvre désormais le replay idempotent du démarrage, l'unicité du comptage actif par dépôt, le refus de finaliser tant que des lignes restent non comptées, le refus de modifier une ligne après finalisation et l'idempotence de l'annulation.
- Exécution SQL sur Supabase sans exception ; après rollback : 0 comptage, 0 ligne, 7 mouvements et aucun membership de test résiduel.
- Commit : `17699c92f32b27fbb2b174baba895beae9ed1e13`. CI/Pages à confirmer.


## 2026-12-12 — Audit ACL des fonctions SECURITY DEFINER

- Inventaire Supabase : 24 fonctions SECURITY DEFINER public/private. Audit des ACL effectives a révélé huit fonctions internes de trigger/propagation TVA exécutables par défaut via PUBLIC, bien qu'elles ne soient pas des RPC.
- Migration `20261212211000_security_definer_internal_function_acl.sql` appliquée : retrait EXECUTE PUBLIC/anon/authenticated sur 8 fonctions trigger/interne ; les déclencheurs restent installés et exécutés par PostgreSQL, sans droit client.
- Test `supabase/tests/security_definer_internal_acl.sql` exécuté sans exception ; vérification indépendante ACL : anon=false/authenticated=false sur les 8 fonctions ; helpers d'autorisation requis restent accessibles.
- Deux memberships Owner organisationnels préservés. Compte système confirmé absent, test Owner positif impossible sans provisionnement réel.
- Commits : `3f09aa34` migration, `eb594e03` test corrigé. CI/Pages du HEAD à confirmer.


## 2026-12-12 — Premier tri des policies RLS et onboarding

- Audit des 199 policies public : 166 référencent `has_org_role`, 42 `has_store_access` ou `has_warehouse_access` (chevauchement), 14 n'ont pas de référence textuelle à ces helpers. Parmi ces dernières, la plupart sont des catalogues publics filtrés, ou des SELECT stock qui appellent `has_warehouse_access`.
- Policies membership Owner utilisent `has_org_role` ; trigger Owner UID et membership protège les changements directs. Pas de CREATE public pour anon/authenticated ; schema private non exposé à anon.
- Risque à examiner : `keepalive_anon_all` autorise ALL=true aux rôles anon/authenticated, grants larges et trois pings existants. Appelant externe non trouvé dans le code ; pas de changement sans identifier le contrat pour éviter de casser un keepalive externe.
- Aucune table DB notifications, demandes d'accès, invitations ou serial n'est présente. L'onboarding pending reste à implémenter ; la sémantique du serial doit être déterminée à partir de la décision produit antérieure, sans supposer s'il est global ou par organisation.


## 2026-12-12 — Mise à jour de la reprise continue

- HEAD documentation `1ff98198ed6645cd07e9ca9780b971d513a46e96` sur `main`. CI `49013266471` pending et Pages `49013266549` queued au contrôle.
- Le tri RLS a identifié une exception keepalive à fort privilège dont le consommateur externe n'est pas identifié ; pas de changement risqué avant compréhension du contrat.
- Onboarding pending non présent en DB : pas de tables requests/notifications/serial. Reprendre la décision serial dans l'historique projet avant conception pour ne pas choisir arbitrairement global ou par organisation.
- Priorité suivante : CI finale, audit des policies restantes, puis onboarding et notifications.


## 2026-12-12 — Audit initial Supabase Storage

- Cinq buckets inspectés : documents, imports-exports, organization-assets, product-images, receipts. Quatre buckets privés ; product-images public pour le storefront. Limites de taille et MIME autorisés configurés.
- Policies Storage : chemins préfixés par UUID organisation et vérification `private.has_org_role`; droits upload/update/delete séparés selon rôle. Pas de policy Storage anon trouvée.
- Zéro objet stocké dans les cinq buckets au moment du contrôle. Aucun changement effectué.
- Tests d'isolation cross-org, URLs signées et MIME réels restent à réaliser.


## 2026-12-12 — Workflow d'onboarding pending et notifications

- Implémentation Supabase : `membership_requests`, `admin_notifications`, RLS/grants, Realtime, RPC liste organisations/demandes/notifications, création idempotente de demande, approbation/rejet avec attribution serveur de rôle, audit et marquage lu.
- Correction multi-organisation : un utilisateur déjà membre d'une organisation peut demander à rejoindre une seconde ; les contrôles d'existence sont scoped à l'organisation cible.
- Sécurité : seul Owner/Admin de l'organisation peut approuver ; le demandeur ne peut pas approuver sa demande ; rôle Owner est refusé ; aucun accès métier avant membership actif.
- UI : formulaire AuthGate pour demandes pending, panneau Équipe pour admins (demandes + notifications Realtime). Le formulaire ancien d'ajout/modification membre, qui ne persistait qu'en React, a été supprimé.
- Création d'organisation : RPC Owner-only pour attribuer un premier Admin à un compte Auth existant et confirmé, sans créer de membership Owner pour le Owner système.
- Tests SQL rollback passés : workflow multi-org, idempotence, notifications admin/demandeur, filtrage, approbation, rôle interdit, marquage lu, refus d'attribution Admin initial par un Owner client. Après rollback : 0 demande, 0 notification, 2 memberships et 1 audit row préservés.
- Blocages : compte Owner système absent de `auth.users`, donc test positif Owner et recette réelle indisponibles ; serial stocké Supabase mais périmètre global/organisation et finalité pas confirmés.
- CI `49014065903` : Web/typecheck/tests domaine/build verts ; Android/Windows en cours. Pages `49014065894` réussie.


## 2026-12-12 — Spécification UX caisse multi-paniers

- Références utilisateur : deux captures montrant une caisse tactile avec panneau ticket/encaissement et interface catalogue + ticket + total à payer très visible.
- Exigence : trois zones desktop/tablette paysage — liste des paniers à gauche, catalogue/recherche/scan au centre, ticket actif et paiement à droite.
- La liste sépare paniers ouverts, suspendus et tickets payés. Le caissier bascule entre clients et reprend un panier sans mélanger les états.
- Chaque draft isole articles/quantités/client/remise/paiement. Suspension n'est pas vente ; payé n'est affiché qu'après confirmation serveur ; ticket payé immuable et consultable comme reçu.
- Exigence d'intégrité : drafts persistés serveur avec scope caisse/appareil, RLS, version/concurrence, audit et RPC transactionnelles/idempotentes. localStorage ne doit pas devenir source de vérité.
- Responsive : 3 zones en desktop/tablette paysage ; drawer/onglet en portrait/mobile, sans écraser les colonnes. Focus scanner conservé après switch/ajout/reprise.
- Spécification détaillée et critères de sortie consignés dans `docs/REMAINING_WORK.md`, chantier explicitement « SPECIFIED — développement non commencé ».


## 2026-12-12 — Drawer desktop et scanner caisse

- Refonte du drawer desktop : rail vertical d'icônes et grille de cartes, alimentés exclusivement par les items de navigation déjà calculés selon le rôle ; aucune permission métier n'est accordée côté UI.
- Caisse : saisie scanner/recherche normalisée en majuscules, auto-capitalisation, autocorrection et spellcheck désactivés.
- Focus : restauration du champ scanner lors du montage/changement de panier et au retour de focus de fenêtre. Le focus n'est volontairement pas volé lorsqu'un autre champ de formulaire est actif, pour ne pas rendre les champs client/remise/paiement inutilisables.
- Tests physiques HID et validation Windows EXE restent à effectuer ; ne pas déclarer ces points validés avant recette.


## 2026-12-12 — Drawer desktop et scanner caisse

- Refonte du drawer desktop : rail vertical d'icônes et grille de cartes, alimentés exclusivement par les items de navigation déjà calculés selon le rôle ; aucune permission métier n'est accordée côté UI.
- Caisse : saisie scanner/recherche normalisée en majuscules, auto-capitalisation, autocorrection et spellcheck désactivés.
- Focus : restauration du champ scanner au montage, après les changements de panier et au retour de focus de fenêtre. Le focus n'est volontairement pas volé lorsqu'un autre champ de formulaire est actif, pour ne pas rendre les champs client/remise/paiement inutilisables.
- Tests physiques HID et validation Windows EXE restent à effectuer ; ne pas déclarer ces points validés avant recette.
