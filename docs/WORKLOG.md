## WinUI — fournisseurs, achats et rapports — 19/12/2026

- Ajout des contrats API typés pour fournisseurs, bons d'achat et réceptions partielles.
- Ajout du premier volet fournisseur/achat dans Stock : lecture fournisseurs, création et modification, création de bon, réception partielle d'une ligne avec clé d'idempotence et option de mise à jour du coût, annulation seulement si le bon n'a pas reçu de quantité.
- Ajout des API rapports : sessions de caisse, marge, analyse demande/profit et export CSV ; la vue WinUI affiche aussi les coûts manquants et signale explicitement une marge incomplète.
- Les permissions `suppliers.manage`, `stock.adjust` et `sales.view_all` sont vérifiées avant les actions ; le Store Server applique les contrôles définitifs.
- La compilation Windows doit encore être vérifiée sur le dernier commit et les parcours doivent être testés contre une base PostgreSQL de test.
- La première version d'écran Achat ne couvre pas encore un brouillon multi-lignes avancé ni la facturation fournisseur ; les écrans commandes/livraison/COD et retours ne sont pas encore portés.
 
---

## WinUI — premières vues catalogue et inventaire — 19/12/2026

- Ajout de la vue Catalogue : liste/recherche, fiche sélectionnée, création et modification produit via API Rust avec contrôle `expected_version`; champs prix/coût en centimes, TVA en points de base, visibilité boutique, article actif et indicateur `allow_offline_sale` (qui ne vaut pas vente hors ligne).
- Ajout de la vue Stock : soldes physique/réservé/disponible, ajustement de stock avec idempotency key et motif, démarrage d'inventaire, enregistrement des lignes comptées, garde locale contre finalisation incomplète et appel serveur de finalisation/annulation.
- Les contrôles de permissions sont basés sur le magasin sélectionné ; l'API Rust conserve le dernier mot.
- Le premier build après ces vues a échoué uniquement sur un contrôle XAML `Divider` absent de WinUI 3. Remplacement par un `Border` natif sur le commit `83f2f79e9a8eebe148ba50489632959680afd420`. Nouveau run Windows [50416102189](https://github.com/forslog/POS/actions/runs/50416102189) en cours au dernier contrôle.
- Le workflow PostgreSQL avait aussi un bloc `DO $` invalide ; correction des délimiteurs SQL en `DO $$ ... $$;` sur le commit `3321db44ea98284f97ed461d597b6fc7d9140a3e`. Le test runtime/grants doit être rejoué.
- API typed methods for catalogue and inventory were added; C# payload/response contracts are still subject to runtime integration tests.
- No suppliers/purchasing, orders/delivery/COD, returns, margin/analytics reports, user administration, full tax profile, physical printer, signboard or offline installer in WinUI yet.

---

## WinUI — identité locale, terminal et périmètre magasin — 19/12/2026

- Premier démarrage : appel à `/api/v1/auth/bootstrap-status`, affichage du bootstrap Owner uniquement si la base locale n'a aucun utilisateur.
- Authentification : login local, validation de l'acteur par `/api/v1/auth/me`, contrôle du statut actif, changement de mot de passe requis et logout.
- Terminal : lecture de l'identité d'installation, demande puis approbation via les routes locales `/api/v1/devices/request` et `/api/v1/devices/approve`. Le jeton admin n'est utilisé que pendant l'approbation.
- Sécurité du terminal : nouveau `DeviceCredentialStore` qui conserve le justificatif dans Windows Credential Manager, pas dans un fichier texte.
- Périmètre : liste des organisations/boutiques autorisées par les memberships, filtrage des scopes, puis appel à `/api/v1/stores/{id}/access` avec session et identité terminal. Les permissions de navigation sont calculées depuis le résultat du serveur pour le magasin actif.
- Le token de session utilisateur reste en mémoire uniquement ; reconnexion nécessaire après redémarrage. Ne pas le confondre avec le token terminal protégé.
- Compilation du premier écran d'authentification (bootstrap/login/password-change) : **PASS** sur le run [50413970228](https://github.com/forslog/POS/actions/runs/50413970228), Debug + Release x64.
- Pairing, Credential Manager et sélection magasin ajoutés sur `main`; validation du dernier commit `ab234a8229276f8804ea98133b264a3f442962fc` encore en cours au moment de cette entrée.
- Toujours aucun écran de vente, aucune API de caisse invoquée par WinUI et aucun installateur autonome final. Le backend Rust reste l'autorité métier et PostgreSQL reste conservé.

Audit fonctionnel : [WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md](WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md).

---

## Audit fonctionnel Web POS et démarrage de la migration WinUI — 19/12/2026

- Audit complet du canal Web/PWA, des pages storefront publiques, du compte client, des espaces staff, des permissions, des règles TypeScript, des routes Store Server Rust, des contrats du client Windows RNW et des spécifications métier.
- Rapport de référence : [docs/WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md](docs/WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md).
- Écarts documentés : espace de suivi client inaccessible par la règle `canAccessSpace`, onglets Back-office Retours/Sync/Intégrations masqués, retour POS non activé dans l'UI Web, séparation stricte Web/Supabase et POS local/Rust/PostgreSQL, listener local loopback-only et synchronisation Cloud complète encore absente.
- Aucun calcul de stock, de TVA, de remise, de paiement ou de permission ne doit être réimplémenté comme autorité dans WinUI ; le client doit appeler les transactions Rust déjà protégées.
- WinUI : la compilation Debug et Release x64 est désormais validée par GitHub Actions sur le commit `d4f66892615d87aedfe41b35fd98f99c68c20778` (run [50412992071](https://github.com/forslog/POS/actions/runs/50412992071)).
- Étape native démarrée : contrôles `/health` et `/ready` affichant l'état du serveur, de PostgreSQL et des migrations. Authentification locale WinUI en cours d'intégration ; les modules métier ne sont pas encore portés.
- PostgreSQL conservé. Aucun changement sur l'architecture de stockage ou les données métier ; aucune bascule/suppression du client RNW.
- Les livraisons Web et la boutique publique restent maintenues comme canal séparé, sans WebView ni dépendance à `127.0.0.1`.

---

## Release candidate RC5 et audit LAN/Cloud — 18/12/2026

- Publication GitHub Release : [v1.0.22-rc.5](https://github.com/forslog/POS/releases/tag/v1.0.22-rc.5), avec APK Android signé, installateur Windows unifié, MSIX, portable, Store Server, bundle Web/PWA et SHA256SUMS.
- CI RC5 PASS : lint, tests TypeScript/domain, build Web, tests Rust, Android et Windows.
- Windows release PASS : génération assets AppX FORSLOG, MSIX, portable, Inno Setup, smoke install/uninstall ; l'installateur déploie POS, Store Server et migrations, puis désinstalle proprement.
- APK et bundle Web contrôlés : aucun ancien `iconbrico.png` / `logoBrico` embarqué.
- Branding corrigé : plateforme et Brico Yaïci utilisent le logo fondateur FORSLOG ; les autres boutiques conservent le logo personnalisé et l'éditeur de logo. La règle est accent-insensitive et testée.
- Le bundle Web RC5 ne contient plus les anciens assets publics Brico. Les icônes générées sont désormais ignorées par Git et recréées avant dev/build depuis `assets/forslog-logo.svg`.
- Audit détaillé : `docs/POSTGRES_LAN_CLOUD_SYNC_STATUS_2026-12-18.md`.
- Matrice de recette physique : `docs/RELEASE_TEST_MATRIX_2026-12-18.md`.

### Statut des trois chantiers

1. PostgreSQL local Store Server : replay PG17 vierge et readiness validés ; historique Supabase Cloud toujours non reproductible (168 distantes, 154 sources locales, 144 correspondances exactes, 10 écarts de nom/timestamp, 14 versions sans source locale de même nom).
2. Pairing/LAN : jetons hashés/révocables et routes admin protégées ; listener toujours loopback. TLS/mTLS, découverte authentifiée et identité réseau durable restent absents.
3. Synchronisation : Outbox locale avec lease/token/ACK réel validée ; aucun worker/RPC Supabase Cloud push/pull complet n'a été identifié. Tombstones, cursors Cloud, mapping métier et résolution des conflits bout-en-bout restent à implémenter.

**RC5 est une candidate de test physique, pas une release commerciale. Ne pas ouvrir le port 8765 au LAN et ne pas considérer le Cloud sync comme opérationnel.**

---

## PostgreSQL local, pairing LAN et Outbox — 18/12/2026

### PostgreSQL local — validation de reproductibilité

- Le runner SQLx valide désormais que les URLs migrateur/runtime ciblent le même hôte, port et base, mais utilisent deux logins distincts.
- Le rôle applicatif `pos_app` est forcé en `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`.
- Le login runtime est vérifié (LOGIN sans superuser, CREATEDB, CREATEROLE ni BYPASSRLS), puis reçoit automatiquement l'appartenance à `pos_app`.
- Le registre `_sqlx_migrations` est lisible en SELECT par le rôle applicatif pour la readiness. Une version distante inconnue ou une version attendue manquante bloque `/ready`.
- L'installateur Windows valide la cible DB, exige deux rôles distincts, ne persiste pas l'URL migrateur et la retire de l'environnement du processus après migration.
- **CI Store Server PASS** sur PostgreSQL 17 vierge : format, tests Rust, build release, création du login runtime, replay complet de toutes les migrations, démarrage avec login runtime, et vérification de `/ready`.

### Synchronisation locale — Outbox

- Le claim utilise un lease de 120 secondes et un jeton UUID par réservation.
- Un lease expiré peut être repris ; un lease actif ne peut pas être volé.
- Toute transition nécessite le claim token courant et un lease encore valide.
- Les événements `conflict` ne sont plus repris automatiquement.
- Le reçu distant et `acked_at` sont persistés lors de l'acquittement.
- `apps/store-server/tests/outbox_claim_leases.sql` **PASS** sur PostgreSQL 17, transaction rollback-only : réservation pending/expired, conflit non réexpédié, lease actif protégé, rejet du jeton expiré/obsolète, persistance du reçu.
- Le replay intégral a détecté une FK composite manquante sur les mouvements de caisse ; index unique ajouté avant la FK dans `20261217140000_close_pos_business_workflows.sql`, puis replay complet **PASS**.

### Pairing et accès LAN

- Test unitaire ajouté : le Store Server refuse tout bind non-loopback (0.0.0.0 et IP LAN) tant que TLS LAN n'est pas disponible.
- La registry locale conserve les jetons sous forme de hash et permet révocation ; ce n'est pas encore une identité réseau durable multi-serveur.
- **Non terminé :** TLS/mTLS LAN, découverte réseau authentifiée, challenge pairing réseau et rotation des identités ne sont pas implémentés. Le port 8765 reste loopback uniquement.

### Synchronisation Cloud

- **Non terminée :** aucun worker Supabase Cloud push/pull complet n'est livré. Le mapping des événements locaux vers les tables métier Cloud, la déduplication côté Cloud, les tombstones, les cursors, la reprise Cloud → LAN et la résolution de conflits métier ne sont pas encore intégrés/validés bout-en-bout.
- Les primitives Outbox ne doivent pas être présentées comme une synchronisation Cloud opérationnelle.

### Supabase Cloud — baseline

- Le relevé exact version + nom est consigné dans `docs/MIGRATION_RECONCILIATION.md` : 168 entrées distantes, 154 fichiers locaux, 144 correspondances exactes, 10 écarts timestamp/nom et 14 versions distantes sans source locale de même suffixe.
- Aucun `db reset`, `db push`, `migration repair` ou reconstruction inventée de migration historique n'a été effectué.

### Validation et release

- Store Server — Rust validation : **PASS** sur le commit `e864da8222f317401dd694f4f288cde914d9dffc`.
- GitHub Pages : **PASS** sur ce commit.
- CI globale : en attente au moment de cette entrée.
- Release candidate physique : à générer après CI globale. Elle permettra de tester l'installation Windows/Android et les migrations locales, mais pas encore le pairing LAN ni la réplication Cloud.

Dossier de recette : `docs/RELEASE_TEST_MATRIX_2026-12-18.md`.
## Sécurité storefront et garde des RPC — 18/12/2026

- `supabase/tests/public_storefront_privacy.sql` **PASS** : le storefront public ne révèle pas les quantités exactes ni les métriques commerciales.
- `supabase/tests/security_surface_regression.sql` : faux positif du test statique, qui ne reconnaissait pas les helpers d'autorisation de compte acheteur. Les définitions live de `private.has_customer_account_role` et `private.has_customer_account_organization_role` vérifient toutes deux `auth.uid()`, l'appartenance active et le statut actif du compte.
- Test corrigé : ajout des deux helpers dans la liste des gardes reconnues et assertions explicites sur leur contrôle `auth.uid()`. Résultat après correction : **PASS**.
- Aucune fonction RPC ni permission SQL n'a été modifiée pour ce point : aucune faille d'autorisation n'a été confirmée.

## E-commerce checkout — facture et TVA optionnelle — 18/12/2026

- **Écart corrigé** : l'UI envoyait `requires_invoice`, mais la base distante ne stockait pas le flag et le RPC ignorait le paramètre.
- **Migration appliquée** : `20261218120523_web_order_optional_invoice_vat`. La colonne `web_orders.requires_invoice` est présente ; `pos_create_web_order` calcule et ajoute la TVA uniquement si la facture est demandée ; `pos_list_my_web_orders` retourne le flag.
- **Source locale synchronisée** : `supabase/migrations/20261218120523_web_order_optional_invoice_vat.sql`. L'ancien fichier local non appliqué `20261217180000_web_order_optional_invoice_vat.sql` a été supprimé pour éviter un pending migration ancien et divergent.
- **Test dédié** : `supabase/tests/web_order_invoice_vat.sql` **PASS** sur Supabase, rollback-only : facture oui/non, taxes ligne/commande, total, persistance, replay idempotent et historique client.
- **Tracking checkout** : `supabase/tests/web_order_private_tracking_token.sql` **PASS** après correction du fixture : la commune réelle de la zone de livraison est utilisée au lieu de la chaîne fixe « Test rollback ».
- **Tests complémentaires PASS** : `customer_account_tenancy.sql`, `customer_account_license_lifecycle.sql`, `organization_invitations.sql`, `security_definer_negative_acl.sql`, `security_definer_internal_acl.sql`, `system_owner_security.sql`.
- **Migration inventory après correction** : 154 fichiers locaux / 168 entrées distantes ; 154 correspondances exactes de nom ; 10 versions avec timestamps différents ; 14 entrées distantes sans source locale de même nom ; 0 fichier local-only.
- **Limite restante** : les 14 migrations historiques sans source locale de même nom sont toujours à réconcilier. Les deux dernières migrations d'affectation par email ont un effet de fonction représenté par le fichier local correspondant, mais les autres éventuels effets de ces migrations doivent encore être audités.
- **Aucune remise à zéro** et aucune réparation de l'historique Supabase.

Détails : [`docs/SUPABASE_BASELINE_RECONCILIATION_2026-12-18.md`](SUPABASE_BASELINE_RECONCILIATION_2026-12-18.md).

## Revalidation ACL SECURITY DEFINER et état migration Supabase — 18/12/2026

- **Test de sécurité corrigé** : `supabase/tests/security_definer_negative_acl.sql` appelait une ancienne signature de `bootstrap_organization`, d'anciens paramètres positionnels Populate et attendait à tort la révocation de quatre helpers privés utilisés par des wrappers publics `SECURITY INVOKER`. Le test utilise désormais les signatures actuelles, conserve les grants `authenticated` nécessaires, vérifie le rejet d'une identité Auth absente (`28000`) et garde les contrôles anon/Founder.
- **Tests Supabase distants** : `security_definer_negative_acl.sql` **PASS**, `security_definer_internal_acl.sql` **PASS**, `system_owner_security.sql` **PASS**. Exécution rollback-only ; aucune donnée métier persistante ni privilège SQL n'a été modifié.
- **Clarification ACL** : les quatre helpers privés Populate gardent intentionnellement `EXECUTE` pour `authenticated`, car les wrappers publics invoker les appellent et les helpers appliquent leurs propres contrôles Auth/tenant. Ne pas les révoquer sans revoir le modèle d'exécution des wrappers.
- **Rapprochement migration** : 154 fichiers locaux / 167 entrées distantes ; 153 noms correspondent, 10 versions portent des timestamps différents, 14 entrées distantes n'ont pas de source locale de même nom et un fichier local est absent de l'historique distant. Aucun `migration repair`, reset ou DDL n'a été lancé. Sept migrations fondatrices restent sans source : ne pas les inventer.
- **Audit détaillé** : [`docs/SUPABASE_BASELINE_RECONCILIATION_2026-12-18.md`](SUPABASE_BASELINE_RECONCILIATION_2026-12-18.md).
- **CI** : le run du commit test-fix était encore pending lors de la vérification ; attendre le run correspondant au dernier commit documentaire avant de déclarer la chaîne verte.

## Alignement du compte acheteur, organisation unique et boutiques — 17/12/2026

- **Modèle métier** : un acheteur = un compte commercial = un `account_owner` = une seule organisation. Les unités multiples sont les boutiques, les serveurs locaux, les caisses et les terminaux. Le mode historique `per_organization` est retiré ; l'administration déléguée est globale à l'organisation unique.
- **Migrations Supabase appliquées** au projet `mevzxtxsctuxmogywwyw` : quotas `max_stores`, `max_servers`, `max_registers`, `max_terminals` ; `max_organizations=1` ; index unique par compte acheteur ; RPC Founder v2 ; création de boutiques et caisses avec quotas ; bootstrap idempotent de l'organisation ; membership `owner` attribué à l'Owner acheteur ; backfill des memberships manquants ; garde triggers bornée à l'Owner authentifié ; mode Admin unique ; blocage des baisses de quota de caisses sous l'usage actif.
- **Frontend** : AuthGate affiche les quotas boutique/serveur/caisse/terminal, supprime le mode Admin par organisation, et laisse l'Owner entrer dans le workspace après création de l'organisation. AccountPanel permet à l'Owner de déléguer/révoquer l'Admin principal du compte, créer des boutiques et créer des caisses POS. Les invitations organisationnelles existantes permettent plusieurs Admins, Managers, Caissiers et Livreurs avec scopes boutique.
- **Licence locale** : `LicenseClaims.max_stores` et `max_registers` ajoutés avec valeurs par défaut rétrocompatibles ; le serveur Rust applique hors ligne les quotas de boutiques et caisses dans les RPC locales de création. Le champ historique `max_organizations` reste présent mais le snapshot expose désormais 1 organisation. Les quotas multi-serveurs et terminaux restent en attente du registre Cloud de pairing.
- **Documentation et tests** : `ARCHITECTURE_MULTI_CLIENTS.md`, `LOCAL_LICENSE_ACTIVATION.md`, `CLIENT_ACCOUNT_ORGANIZATION_MODEL.md`, `SUPABASE_AUTH_SETUP.md`, `supabase/README.md` et README alignés. Tests rollback-only exécutés contre Supabase : `customer_account_tenancy.sql`, `customer_account_license_lifecycle.sql`, `organization_invitations.sql` et `system_owner_security.sql` : **PASS** (Owner, organisation unique, membership Owner, boutiques, caisses, quotas, Admin/Manager et isolation acheteurs).
- **CI observée** : le workflow Rust (formatage `pos-signage` et `store-server`, tests et build `store-server`) est **PASS** sur le commit contenant les changements de quotas locaux. Les runs Web/TypeScript ont été annulés pendant les commits successifs et restent à obtenir sur le SHA final ; aucun succès CI global n'est revendiqué.
- **Edge Function** : `bootstrap-organization` redéployée en version 2, JWT obligatoire, vérifie l'Owner acheteur et appelle `pos_create_account_organization` sous le JWT appelant ; plus d'appel au bootstrap historique system_owner ni de clé service-role.
- **Sécurité locale** : l'ancien endpoint `link_cloud_identity` qui acceptait une simple chaîne de preuve a été fermé en mode fail-closed (`501 cloud_link_verification_not_configured`) ; il ne lie plus d'identité non vérifiée.
- **Chantier encore ouvert** : QR pairing Owner ↔ serveur local ↔ boutique avec preuve Ed25519 liée à l'installation, registre Cloud des serveurs/terminaux et quotas `max_servers`/`max_terminals`, session Owner locale et autorisation des caisses via API Rust LAN, puis synchronisation cloud idempotente Online/Offline. Le document de licence précise explicitement que ce parcours n'est pas encore livré. La recette Windows/Android/LAN réel reste également ouverte.

## Clôture des parcours métier du Store Server Rust — 17/12/2026

- **Migration SQL (`apps/store-server/migrations/20261217140000_close_pos_business_workflows.sql`)** : ajout des colonnes manquantes sur les retours (`requires_approval`, `approved_by_uid`, `refund_idempotency_key`, `refunded_at`, `restocked_at`, `create_idempotency_key`, `updated_at`), bons de commande (`updated_at`, `cancellation_reason`, `cancelled_at`), inventaires (`cancelled_at`), mouvements de petite caisse (`pos_local_register_cash_movements`), paramètres d'impression/fiscalité magasin (`pos_local_store_settings`), et octroi des privilèges `SELECT`/`INSERT` et `UPDATE` strictement limités au rôle `pos_app`.
- **Rapports, export CSV, audit & paramètres magasin (`apps/store-server/src/reports.rs`)** : implémentation de `GET/PUT /api/v1/stores/{store_id}/settings`, `GET /reports/margins`, `GET /reports/analytics`, `GET /reports/sales.csv`, et `GET /audit`, en réutilisant les agrégations et générateurs CSV de `pos_core`.
- **Caisse, petite caisse & retours (`apps/store-server/src/{pos.rs,printer.rs}`)** : ajout de `GET/POST /registers`, `POST /register/cash-movements` (pay-in/pay-out idempotent avec verrouillage `FOR UPDATE`), `GET /register/sessions/{session_id}/cash-movements`, intégration des mouvements de caisse dans la clôture et le rapport Z (API + ticket ESC/POS), paramètres magasin/fiscaux sur les tickets thermiques, garde `ERR_RETURN_ALREADY_*` et machine à états complète sur `POST /returns/{return_id}/transition`, plus propagation stricte des erreurs et alias `AS` sur `SaleDbRow`/`ReturnDbRow`.
- **Catalogue, inventaires, achats, commandes & sauvegarde (`apps/store-server/src/{catalog.rs,orders.rs,recovery.rs,main.rs}`)** : correction de l'alias `ProductStockRow`, `scan_product`, `list_stock`/`adjust_stock`, `start_stock_count`, `record_stock_count_line`/`cancel_stock_count` transactionnels avec audit, `PATCH /suppliers/{supplier_id}`, `POST /purchase-orders/{po_id}/cancel`, réception partielle et idempotente avec mise à jour optionnelle du prix d'achat (`POST /purchase-orders/{po_id}/receive`), `GET /orders/{order_id}` (avec portée livreur `ERR_COURIER_SCOPE`), `POST /orders/{order_id}/delivery-attempt`, `GET /cod/reconciliations`, format `{ replayed, order }` sur `POST /orders`, extension rétrocompatible v1 de la sauvegarde/restauration sur les 24 tables (`recovery.rs`), câblage complet des routes dans `main.rs` et couverture fail-closed sans authentification.
- **Client RNW & tests (`apps/desktop-react-native/src/api/storeApi.ts`, `src/domain/rnw-integration.test.ts`)** : alignement des DTO (`ZReportDto`, `RegisterDto`, `CashMovementDto`, `MarginReportDto`, `AnalyticsReportDto`, `StoreAuditEventDto`, `StoreSettingsDto`, `BackupEnvelope`/`BackupVerifySummary`) et méthodes `StoreApi`, plus tests de contrat HTTP et vérification statique routeur/SQLx.
- **État de vérification** : `npm run lint`, `npm test` (58/58) et vérification TypeScript stricte sur `storeApi.ts` / `rnw-integration.test.ts` passés localement ; `cargo check` / `cargo test` sur `apps/store-server` restent à exécuter en CI faute d'outillage `cargo`/`rustc` dans le conteneur (`CARGO_CI_PENDING`).

## Finalisation bout-en-bout du module Digital Signage — 17/12/2026

- **Domaine & cache (`crates/pos-signage/src/{lib.rs,cache.rs}`)** : suppression du doublon `purge_unreferenced`, ajout de `MediaCache::cache_stats` et `enforce_lru_quota`, ajout des champs `CampaignStatus` (`draft`/`published`/`archived`), `CampaignException`, `WindowMode`, `clone_from_display_id`, `pinned`, `max_cache_bytes`, `autostart_with_pos`, `prevent_sleep`, `reduced_motion`, `performance_mode`, validation anti-cycle de clonage, `auto_purgeable_media_ids` protégeant les médias épinglés, et tests unitaires Rust.
- **Serveur (`apps/store-server/src/{main.rs,signage_media.rs}`, `.github/workflows/store-server.yml`)** : inventaire moniteur enrichi (EDID/DPI/orientation/Hz), télémétrie enrichie (PID, uptime, relances, cache), ingestion d'événements player (`POST /api/v1/signage/player/events`), statistiques cache (`GET /api/v1/signage/cache/stats`), épinglage (`POST /api/v1/signage/media/{id}/pin`), filtrage d'audit (`?action=&limit=`), extraction dimensions/codec et préflight MP4 `ftyp`/`moov` + LRU serveur, et déclenchement CI élargi à `crates/pos-signage/**`.
- **Player Windows natif (`apps/signage-player/{DisplayConfig.cs,Program.cs,install.ps1,README.md}`)** : remontée EDID/DPI/orientation/technologie via `DisplayConfig` + `shcore.dll`, anti-veille `SetThreadExecutionState`, écoute `SystemEvents.DisplaySettingsChanged` avec anti-rebond, préflight ISO BMFF + quarantaine par SHA + écran de repli neutre, préchargement en arrière-plan + LRU local, modes fenêtre (`borderless_fullscreen`, `maximized`, `windowed`), respect `reduced_motion`/`performance_mode`, émission des événements d'audit et superviseur `--supervisor` avec backoff exponentiel.
- **Console RNW (`apps/desktop-react-native/src/{api/storeApi.ts,utils/signage.ts,signage/*}`)** : architecture modulaire en 7 onglets (`SignageDisplaysPanel`, `SignageMediaPanel`, `SignageCampaignsPanel`, `SignageCachePanel`, `SignageSettingsPanel`, `SignageShared`, `BannerEditor`, `SignageScreen`), duplication de playlist, correctif lecture aperçu et saisie dates/priorités, validation clonage et tests unitaires dans `src/domain/rnw-integration.test.ts`.
- **État de vérification** : tests TypeScript/domaine (`npm test`) et vérification syntaxique TSX (`esbuild`) exécutés localement ; `cargo test` (`pos-signage`, `store-server`), build `.NET 8` (`apps/signage-player`) et recette matérielle multi-écrans restent en attente des runners CI / matériel cible (`CARGO_AND_MSBUILD_CI_PENDING / HARDWARE_E2E_BLOCKED_EXTERNAL`).

## Complétion du module Digital Signage multi-écrans — 17/12/2026

- **Domaine & cache (`crates/pos-signage/src/{lib.rs,cache.rs}`)** : ajout de `SignageConfig::simulate_at` (sélection gagnante + campagnes concurrentes de priorité inférieure par écran), `SignageConfig::unreferenced_media_ids` et `MediaCache::purge_unreferenced` avec tests unitaires.
- **Serveur & player (`apps/store-server/src/{main.rs,signage_media.rs}`, `apps/signage-player/Program.cs`)** : ajout de la télémétrie d'état temps réel par écran (`POST /api/v1/signage/player/status`, `GET /api/v1/signage/status`), simulation du planning (`POST /api/v1/signage/simulate`), arrêt d'urgence (`POST /api/v1/signage/release`), téléversement HTTP base64 avec vérification de signature binaire et SHA-256 (`POST /api/v1/signage/media/upload`), suppression protégée (`DELETE /api/v1/signage/media/{sha}`) et purge du cache orphelin (`POST /api/v1/signage/media/purge`), avec tests routeur/sécurité.
- **Console RNW (`apps/desktop-react-native/src/{api/storeApi.ts,signage/SignageScreen.tsx,utils/signage.ts}`)** : badges d'état runtime par écran, bouton « Libérer les écrans » à confirmation double, éditeur complet de campagnes (nom, priorité, dates, ciblage multi-écrans, multi-fenêtres hebdomadaires), simulateur avant publication, téléversement base64 HTTP, suppression des médias orphelins et purge du cache ; `docs/SIGNAGE_SPEC.md` mis à jour.
- **État de vérification** : tests Web/domaine/RNW (`npm test`), compilation/lint TypeScript strict RNW & Web et audit statique SQLx vérifiés localement ; `cargo test` (`pos-signage`, `pos-store-server`), compilation `.NET` WPF / MSBuild RNW et recette matérielle multi-écrans restent à exécuter sur les runners CI et postes cibles (`CARGO_AND_MSBUILD_CI_PENDING / HARDWARE_E2E_BLOCKED_EXTERNAL`).

## Durcissement sécurité, scanner RNW/HID et préparation P2 périphériques & Android RN — 17/12/2026

- **Scanner codes-barres / QR & anti-rebond HID (`apps/desktop-react-native/src/utils/scanner.ts`)** : extraction des identifiants QR JSON/URL (`barcode`, `sku`, `productId`, `product_id`, `gtin`, `id`), résolution locale sans ambiguïté et filtrage des doubles scans matériels `< 120 ms` câblés dans `PosScreen.tsx`, `CatalogScreen.tsx` et `StockScreen.tsx`. Tests ajoutés dans `src/domain/rnw-integration.test.ts`.
- **Tests SQL négatifs `SECURITY DEFINER` (`supabase/tests/security_definer_negative_acl.sql`)** : suite rollback-only vérifiant à l'exécution le rejet `SQLSTATE 42501` (`insufficient_privilege`) pour `anon` et `authenticated` sur `private.system_owners`, `private.web_order_delivery_secrets`, `public.bootstrap_organization` et les helpers internes `private.*` (suivi de l'item P0 nº4 de `docs/SECURITY_DEFINER_REVIEW.md`).
- **Tests de sécurité routeur & imprimante (`apps/store-server/src/{main.rs,printer.rs}`)** : vérification du refus `401` sur `/printers/*`, `/sales/*/receipt`, `/sync/outbox*` et `/orders` sans appareil appairé ni session même après démarrage de la Démo, et rejet des caractères de contrôle sur `PrinterTarget::WindowsSpooler`.
- **Documentation P2 & README RNW** : ajout de `docs/PERIPHERALS_AND_ANDROID_RN_PLAN.md` (matrice de recette terrain et inventaire de portabilité Android RN / prérequis TLS LAN) et mise à jour de `apps/desktop-react-native/README.md`.
- **État de vérification** : tests Web/domaine/RNW (`npm test`), lint TypeScript strict RNW & Web, et audit statique SQLx passés localement ; `cargo test` (`apps/store-server`), exécution distante de `security_definer_negative_acl.sql` sur staging/Supabase, build MSBuild RNW/.NET et recettes matérielles restent à exécuter sur runners CI / postes cibles (`CARGO_MSBUILD_AND_REMOTE_SQL_CI_PENDING / HARDWARE_E2E_BLOCKED_EXTERNAL`).

## Poursuite implémentation serveur local, RNW, signage, impression ESC/POS et packaging — 17/12/2026

- **Backend `apps/store-server`** : ajout de la pile métier locale complète (`auth.rs`, `db.rs`, `recovery.rs`, `context.rs`, `pos.rs`, `catalog.rs`, `orders.rs`, `sync.rs`, `printer.rs`) et raccordement de la licence commerciale Ed25519 (`license.rs`) dans `entitlement_business_gate`. Migration SQL locale `20261217130000_local_pos_business_core.sql` et séparation stricte des rôles migration / exécution (`pos_app`).
- **Impression thermique ESC/POS (`apps/store-server/src/printer.rs`)** : formatage des tickets de caisse et rapports Z, impulsion tiroir-caisse (`ESC p`), envoi TCP réseau (`host:port`) et spooler Windows RAW (`winspool.drv`), routes `GET /api/v1/stores/{store_id}/sales/{sale_id}/receipt` et `POST /api/v1/stores/{store_id}/printers/{print-sale,print-z-report,test}`.
- **Affichage dynamique multi-écrans** : accès unifié par jeton admin local OU session appairée avec permission `store.manage` (`signage_access_gate`), journal d'audit nominal (`actor_id`), UI RNW enrichie (campagnes planifiées, réglages multi-écrans, transitions, fuseau horaire, audit) dans `SignageScreen.tsx` / `BannerEditor.tsx`, et support `POS_SIGNAGE_SERVER_URL` loopback-only dans `apps/signage-player/Program.cs`.
- **Déploiement & release** : ajout de `install-windows.ps1` / `uninstall-windows.ps1` pour `store-server`, correction de `scripts/set-release-version.mjs` (suppression de la référence obsolète à `src-tauri/`), et ajout des jobs Windows Store Server + RNW MSIX (signature Authenticode optionnelle via secrets) dans `.github/workflows/release.yml`.
- **État de vérification** : tests Web/domaine et typecheck strict RNW passés localement ; `cargo test` (`store-server` / `pos-core`), compilation MSBuild RNW/.NET et recettes matérielles/PostgreSQL réelles restent à exécuter sur les runners CI Windows/Linux et postes cibles (`CARGO_AND_MSBUILD_CI_PENDING / HARDWARE_E2E_BLOCKED_EXTERNAL`).

## Démo 15 jours — cumul du temps de fonctionnement effectif — 17/12/2026

- Correction du moteur `DemoRuntime` dans `apps/store-server/src/main.rs` : la durée consommée est désormais le cumul des secondes pendant lesquelles le processus serveur POS fonctionne, mesuré par `Instant` monotone. L'arrêt du service ou du PC suspend le compteur ; au redémarrage, le cumul sauvegardé reprend.
- Le checkpoint périodique persiste le cumul de manière atomique via fichier temporaire, `sync_all` et renommage. La fenêtre de perte maximale après arrêt brutal reste bornée par la fréquence de checkpoint (10 secondes), hors défaillance du stockage.
- Compatibilité : les anciens champs calendaires JSON inconnus sont ignorés à la lecture ; le champ historique `accumulated_runtime_seconds` est conservé. Comme les anciennes versions pouvaient y avoir enregistré du temps calendaire, les essais déjà commencés peuvent être consommés plus rapidement que leur temps réel d'utilisation. Aucun temps n'est ajouté ni aucun essai prolongé par cette migration.
- Tests ajoutés : cumul monotone en fonctionnement, checkpoint durable, et pause du compteur entre deux processus. Validation dédiée sur SHA `98591edc8d7104bd9a412c0f441645e171e29e44`, workflow Rust `50001140959` : formatage, tests serveur et compilation terminés `success`.
- Limite de sécurité maintenue explicitement : le fichier d'état reste un JSON local non protégé cryptographiquement et n'est pas lié à une clé matérielle non exportable. Cette correction règle la sémantique de durée, mais ne constitue pas une protection anti-clonage, anti-rollback ou une activation commerciale sécurisée.
- **Statut : ACTIVE_RUNTIME_IMPLEMENTED / RUST_VALIDATION_PASS / LOCAL_STATE_TAMPER_RESISTANCE_OPEN.** La CI intégrée complète et les recettes terrain restent à valider sur le SHA de livraison.
## Revue sémantique des fonctions SECURITY DEFINER — 16/12/2026

- **Chantier** : item P0 nº4 du handoff (`md/AI_HANDOFF_POS.md`) — revue sémantique complète des fonctions `SECURITY DEFINER`, suite à l'audit Supabase du projet `mevzxtxsctuxmogywwyw` (73 RPC authenticated restées à relire fonction par fonction).
- **Méthode** : parseur statique Python v2 sur les 143+ migrations (`supabase/migrations/`), dernière définition par fonction, extraction du `search_path` et du corps, détection de gardes par motifs (`auth.uid()`, `has_org_role`, `has_store_access`, `is_system_owner`/`system_owners`, `has_customer_account_role`), puis `grep` des `grant`/`revoke` et inspection ligne à ligne des 5 cas sans garde détectée par motif. Parseur v1 abandonné (faux positifs sur délimiteurs `$function$` personnalisés).
- **Fichiers modifiés** : `docs/SECURITY_DEFINER_REVIEW.md` (nouveau — méthodologie, conclusions, matrice complète des 96 fonctions, recommandations, limites) ; `docs/WORKLOG.md` (cette entrée).
- **Commit** : `9990a9bd` (`docs(security): complete semantic review of SECURITY DEFINER functions`), committé directement sur `main` selon §2 du handoff (sans signature SSH : service de signature en 502, conforme aux commits récents non signés de `main`).
- **Commandes/tests exacts** : parseur Python sur `supabase/migrations/*.sql` → `/tmp/sd_final.json` (96 fonctions) ; `grep -rn "grant\|revoke" supabase/migrations --include="*.sql"` sur les 9 helpers catégorie C + 2 cas E ; lecture des corps de `bootstrap_organization`, `keepalive_cap`, `pos_list_customer_account_admins`, `pos_set_customer_account_admin_mode`, `seed_demo_catalog`, `pos_get_public_storefront`, `pos_list_public_storefronts`. Aucune migration ni fonction modifiée — revue en lecture seule.
- **Résultats clés** : 96 fonctions SECURITY DEFINER au total (78 `public`, 18 `private` sur les définitions finales) ; **0 fonction sans `search_path` explicite** (78 en `''`, 18 en path non vide `public, private, pg_temp`) ; classification A=70 (`search_path=''` + garde), B=13 (path non vide + garde, conversion différée justifiée : `public` recherché avant `pg_temp` et CREATE révoqué aux rôles API), C=9 (helpers privés/triggers sans garde directe, tous couverts par `revoke all … from public, anon, authenticated` — migration `20261212185659_security_definer_internal_function_acl.sql` + revokes dédiés), D=2 (RPC anon storefront, gating `public_storefront_enabled` + projection publique stricte), E=2 (`bootstrap_organization` = tombstone `raise exception` avec `revoke all` y compris `service_role` ; `keepalive_cap` = fonction de trigger de rétention, DDL trigger hors migrations locales — dérive baseline connue, assertions dans `supabase/tests/keepalive_insert_only.sql`).
- **État Supabase** : aucun changement (aucune permission, fonction, policy ou donnée modifiée) ; projet `mevzxtxsctuxmogywwyw` inchangé ; leaked-password protection toujours désactivée (décision documentée conservée).
- **CI** : run `50001860973` sur `d33e27cdde70d9db99edb52e98c4998b994dbed7` (les deux commits de cette entrée) : **complété `success` en 14m14s** — jobs « Lint, Tests Domaine & Build Web », « Build React Native for Windows (native) », « Build Android native APK », « Validate Rust domain, infrastructure and store server » tous `success` ; Pages `50001860889` `success`. Vérifié non annulé malgré la concurrence push de l'agent parallèle.
- **Critères clos** : item P0 nº4 du handoff — revue sémantique fonction par fonction produite, verdicts SAFE/non-SAFE documentés, matrice exhaustive versionnée dans `docs/`.
- **Limites** : revue statique — ne remplace pas des tests SQL négatifs exécutés sur l'environnement distant (droits réels, RLS en profondeur) ; snapshot basé sur `main` @ `98591ed`, migrations postérieures non couvertes.
- **Prochaine action unique** : ajouter des tests SQL négatifs automatisés (tentatives anon/authenticated sur `private.*` et fonctions revoke-ées → `42501` attendu) intégrés au harnais `tests/e2e/` ou à `supabase/tests/`.

## Reprise production — état CI, audit Supabase et écarts de livraison — 16/12/2026

- HEAD contrôlé sur `main` au début de cette reprise : `f4464ac8b72171e08771e38555d91cd90133fbab`.
- CI `49895310634` sur ce SHA : Web/TypeScript/tests domaine `success`, Android debug `success`, validation Rust/store-server/signage `success`. Le job React Native Windows est resté `in_progress` sur « Build native Windows Release » lors du dernier contrôle ; MSIX et upload exécutable n'ont donc pas de preuve de réussite. L'unique artefact publié dans ce run était l'APK debug (10 916 455 octets, SHA-256 `2faa2050911b5a4a2cfb5071c2476b0bc7fbcdc5d6c3d23654a84e1bd45f0cb0`), non distribuable comme APK de production.
- Le workflow du player Digital Signage sur ce SHA est documenté séparément : build ZIP WPF self-contained validé, mais non signé, non intégré à l'installateur POS et sans recette matérielle multi-écrans.
- Audit Supabase en lecture seule du projet `mevzxtxsctuxmogywwyw` : projet `ACTIVE_HEALTHY`, PostgreSQL 17.12. L'Advisor Security retourne 4 catégories : 10 tables avec RLS sans policy (INFO), 2 fonctions SECURITY DEFINER exécutables par anon (storefront public), 73 exécutables par authenticated, et protection contre les mots de passe compromis désactivée (WARN). Le contrôle pg_proc retrouve 78 fonctions SECURITY DEFINER publiques au total ; 77 ont `search_path='' `, une fonction trigger utilise `pg_catalog`. Les 73 RPC authenticated ne sont pas assimilées à 73 vulnérabilités : l'échantillon relu montre des contrôles d'identité/tenant/permission dans les corps, mais une revue sémantique complète fonction par fonction reste requise. Les deux RPC storefront anon sont des surfaces publiques intentionnelles à vérifier contre le contrat de données publiques. Aucune permission ni fonction n'a été modifiée.
- La préférence projet existante de ne pas activer Leaked Password Protection est conservée ; cette alerte reste donc explicitement documentée, sans changement de configuration.
- Advisor Performance : 78 index signalés inutilisés (INFO). Aucun index n'est supprimé sur cette seule base ; l'usage réel, les plans et les contraintes doivent être vérifiés avant toute optimisation. Advisor Health : aucune alerte.
- Les espaces publics sans policy incluent des tables de service/synchronisation ; vérifier les grants effectifs et l'exposition Data API avant de conclure à un défaut. Aucun reset, migration, écriture de données ou modification de compte n'a été exécuté pendant cet audit.
- Les écarts de production restent majeurs et non masqués : licence locale Ed25519 présente mais non raccordée à un flux d'activation durable ; serveur Rust toujours loopback, pas de TLS LAN ni pairing complet ; écrans métier RNW non équivalents aux parcours transactionnels ; PostgreSQL local, API ventes/stock/achats/retours, outbox durable et synchronisation bidirectionnelle non clôturés ; recette Windows/Android/OAuth et multi-postes réels manquante ; pipeline de release actuel publie encore l'application Windows historique et ne prouve pas la livraison RNW/MSIX.
- **Statut : AUDIT_UPDATED / PRODUCTION_NOT_READY / WINDOWS_CI_PENDING.** Ne pas publier de nouvelle release POS sur la base de ce run. Prochaine action : résoudre le job Windows natif sur le SHA courant, puis attaquer le protocole d'activation et la parité des parcours métier du serveur magasin, sans contourner les prérequis de stockage sécurisé ni de validation terrain.

## Validation Windows RNW et audit activation — 16/12/2026

- HEAD vérifié sur `main` : `a6dd2760a9758db07673b48017db96a36e117c51`.
- CI intégrée `49884635607` : jobs Web/TypeScript/tests domaine, Android debug, validation Rust et React Native Windows natif terminés `success`.
- Le job Windows a passé l'installation, le typecheck, la génération RNW, le retarget du SDK installé, la compilation Release, la vérification de l'exécutable et l'upload.
- Artefacts non expirés : `windows-react-native-release` (130 166 octets) et `android-debug-apk` (10 915 886 octets). Le premier est un artefact d'exécutable, **pas un paquet MSIX installable ni une release publiée**.
- Audit activation : `apps/store-server/src/license.rs` contient un vérificateur Ed25519 avec contrôles installation, empreinte de clé, nonce, quotas et validité temporelle, ainsi que des tests unitaires. Mais `main.rs` ne l'appelle pas : la gate métier est encore fondée uniquement sur l'état Démo. Aucun endpoint de challenge/import de licence, stockage durable d'entitlement, empreinte issue d'un fournisseur matériel, ni raccordement UI QR/PIN n'est livré.
- Il est interdit de contourner cette lacune en acceptant une licence non vérifiée ou en affichant un QR/PIN statique. La clé privée de signature doit rester hors du client et du dépôt ; la validation de l'activation exige un protocole de challenge à usage unique, un stockage protégé, une politique anti-rejeu/limitation d'essais et une stratégie de révocation/grâce hors ligne.
- Les rubriques Caisse, Catalogue, Stock, Commandes et Rapports restent des espaces de navigation, pas des parcours transactionnels. Les API métier locales, pairing/session, import/export de récupération, PostgreSQL local provisionné, sauvegarde/restauration et synchronisation ne sont pas terminés.
- **Statut : RNW_NATIVE_RELEASE_BUILD_VERIFIED / MSIX_PACKAGING_OPEN / LICENSE_VERIFIER_PRESENT_BUT_NOT_WIRED / BUSINESS_PARITY_OPEN.**
- Prochaine tranche Windows : concevoir et tester le protocole d'activation complet et son stockage sûr ; produire puis installer/mettre à jour/désinstaller un MSIX sur runner Windows ; ensuite construire les API métier et leurs écrans RNW. Digital Signage reste un chantier distinct et ne doit pas retarder cette clôture.



## Compte à rebours Démo dans l'en-tête Windows RN — 16/12/2026

- `apps/desktop-react-native/App.tsx` : affichage d'un badge Démo dans la barre supérieure lorsque l'essai est actif ; compte à rebours local mis à jour chaque seconde, passage à l'état expiré à zéro et affichage jours/heures/minutes.
- Le serveur demeure la source d'autorité : le client recharge `GET /api/v1/demo/status` lors de l'actualisation de connexion ; le compte à rebours local ne crée aucune licence et ne contourne pas la gate serveur.
- Aucun écran QR/PIN, import/export ou API métier supplémentaire n'a été simulé.
- Commit : `457c465a4b9ca110951c83c33e603c56be45788d`. CI et Pages du SHA exact en attente au moment de l'inscription.
- **Statut : WINDOWS_HEADER_COUNTDOWN_IMPLEMENTED / CI_PENDING.**

## Mode Démo local — correction du compteur calendaire — 16/12/2026

- Audit du code réel : le serveur avait déjà `GET /api/v1/demo/status` et `POST /api/v1/demo/start`, mais son compteur utilisait `Instant` + runtime cumulé ; les périodes d'arrêt n'étaient pas décomptées. La gate ne couvrait que `/api/v1/sync/status`.
- Correction sur `main` : le compteur est maintenant fondé sur l'heure de début persistée et le temps calendaire ; le checkpoint conserve un plancher du dernier temps observé et un ancrage monotone pendant l'exécution pour limiter l'effet d'un recul simple de l'horloge. Les anciens fichiers sont migrés une seule fois en préservant le runtime déjà consommé ; leur ancien downtime est irrécupérable.
- Tests ajoutés : arrêt du serveur n'interrompt plus le décompte calendaire ; un dernier temps observé supérieur à l'heure courante empêche de rallonger l'essai par recul d'horloge.
- La politique de droits distingue désormais `DataRecovery` de `Business` : l'import/export de récupération doit rester autorisé après expiration. **Aucun endpoint d'import/export n'existe encore**, donc cette règle de politique n'est pas encore un parcours utilisateur livré.
- Toujours non raccordés : écran initial complet avec activation QR/PIN, import/export réel, verrouillage exhaustif des futures routes métier et licence commerciale signée. Le compte à rebours est maintenant affiché dans l'en-tête Windows RN et décrémente chaque seconde ; l'état serveur reste la source de vérité au rafraîchissement. Le JSON local reste modifiable par un utilisateur ayant accès au disque ; aucune garantie anti-clonage/anti-rollback forte n'est revendiquée.
- Aucun changement de données Supabase, aucune mutation de données métier, aucune action Populate et aucun changement de protection payante.
- **Statut : CALENDAR_TRIAL_IMPLEMENTED / WINDOWS_HEADER_COUNTDOWN_CONNECTED / POLICY_RECOVERY_DEFINED / RECOVERY_ENDPOINTS_AND_ACTIVATION_UI_PENDING / CI_PENDING_FOR_LATEST_UI_COMMIT.**

## Mode Démo première ouverture et récupération des données — 16/12/2026

- Décision utilisateur : au premier lancement sans licence, présenter activation QR/PIN et un bouton « Commencer à tester ».
- Le bouton ouvre un mode Démo local de 15 jours (durée déjà définie dans la spécification de licence), sans dépendance réseau.
- Pendant la Démo : permettre les fonctions locales de test ainsi que l'import et l'export des données.
- Après expiration : bloquer les opérations métier de Démo, mais maintenir l'activation et l'import/export de récupération. Aucune donnée ne doit être supprimée ni prise en otage par l'état de licence.
- Les onglets Livraisons et Site e-commerce restent visibles mais grisés tant que leurs intégrations cloud ne sont pas activées.
- Mise à jour de `docs/LOCAL_LICENSE_ACTIVATION.md` et ADR-002 §10. Aucun écran, endpoint ou comportement d'exécution n'est encore raccordé à ce stade.
- **Statut : PRODUCT_REQUIREMENT_RECORDED / IMPLEMENTATION_PENDING.**
# POS — Registre central consolidé des travaux

> **Source unique de vérité pour l'état des chantiers : ce fichier.**
> Dernière consolidation : 14 décembre 2026.
> Dépôt : https://github.com/forslog/POS
> Branche autorisée : main uniquement.
> HEAD `main` revalidé avant la reprise Populate du 14/12/2026 : `353534f80a43b770cc6b798cca996e6324c23364`.
> Le journal historique est conservé ci-dessous à partir de « Mise à jour sécurité inventaire ». Les anciens états du journal sont des instantanés datés, pas l'état courant.

## Simplification sécurité et RLS — 16/12/2026

- Préférence enregistrée dans ADR-002 §8 : réduire au minimum les mécanismes et contrôles redondants ; le serveur Rust sera l'unique frontière métier, avec session d'appareil appairé et permissions centralisées.
- Pas de MFA imposée aux postes magasin, pas de contrôle Leaked Password Protection (maintenu désactivé conformément à la contrainte de coût), pas de captcha/device fingerprinting/contrôles supplémentaires par défaut.
- Simplification RLS cible : les clients ne font plus de CRUD direct sur les tables métier ; RLS reste activé sur toutes les tables des schémas exposés (notamment public), avec uniquement les politiques minimales pour les flux publics et les RPC encore nécessaires. Les tables internes ne sont pas exposées aux rôles anon/authenticated.
- Audit Supabase du projet connecté `mevzxtxsctuxmogywwyw` : les tables publiques listées ont RLS activé ; `private.web_order_delivery_secrets` a RLS désactivé. L'advisor relève 2 fonctions SECURITY DEFINER appelables par anon et 73 fonctions signalées appelables par authenticated. Ces RPC ne sont pas supprimées en bloc : leurs usages doivent être classifiés avant changement.
- Aucune modification SQL, de droits ou de politique RLS n'a été appliquée. En particulier, l'activation RLS sur `private.web_order_delivery_secrets` est signalée pour revue ; l'advisor propose `ALTER TABLE private.web_order_delivery_secrets ENABLE ROW LEVEL SECURITY;`, à exécuter seulement après vérification des grants/accès attendus.
- **Statut : POLICY_RECORDED / AUDIT_PARTIAL.** Aucun contrôle payant n'a été activé et aucune protection n'a été supprimée en production.

## Décision structurante — serveur magasin Rust et interface React Native — 16/12/2026

- HEAD de départ revalidé sur `main` : `6b9cd7200ebb2df59a682e95c500967aa0b2dc95`. Travail documentaire réalisé exclusivement sur `main`.
- Décision utilisateur enregistrée dans [ADR-002](ADR-002-STORE-SERVER-REACT-NATIVE.md) : service Rust magasin indépendant + PostgreSQL local, API LAN sécurisée, appairage explicite des postes, toutes les écritures caisse/vente/stock/clôture via ce service, outbox et synchronisation cloud opérées uniquement par le serveur.
- Décision UI : une seule interface métier React Native partagée ; Windows via React Native for Windows, rendu natif sans WebView ; Android migre depuis Capacitor vers React Native. egui reste en place durant la migration puis sera retiré après parité et validation. Le Web/PWA reste un canal distinct sans deuxième caisse métier.
- Audit code sur le HEAD de départ : `src-tauri/src/local_runtime.rs` provisionne PostgreSQL 18 et Axum, mais reste embarqué au shell Tauri, écoute seulement sur loopback et expose `GET /health`. `local_session.rs` fournit une première session utilisateur sans identité de terminal appairé ni autorisations métier complètes. `server_role.rs` évalue des annonces LAN mais ne réalise pas d'élection/fencing.
- Audit UI : `apps/desktop-native` est encore egui/eframe et ses clients Rust utilisent Supabase pour les parcours caisse/stock ; Android reste Capacitor. Aucun projet React Native Windows ni serveur magasin indépendant n'est livré à ce stade.
- Modifications effectuées : ajout de l'ADR-002, alignement du README et marquage de `docs/RUST_DESKTOP_MIGRATION.md` comme historique/supersédé. Aucun code métier, schéma SQL, compte, donnée magasin ou secret n'a été modifié.
- **Statut : DECISION_RECORDED / IMPLEMENTATION_NOT_STARTED.** Ne pas déclarer les quatre chantiers livrés sur la seule base de cette décision documentaire.
- Ordre obligatoire : (1) contrat sécurité/API et pairing, (2) extraire le runtime PostgreSQL/Axum dans un service Windows indépendant et ajouter TLS LAN, (3) implémenter les routes transactionnelles métier, (4) centraliser outbox/worker et écran des échecs, (5) créer le client React Native Windows/Android, (6) valider périphériques, migrations, backup/restore et tests multipostes, (7) basculer releases puis retirer egui/Tauri/Capacitor selon la parité.
- Critères de clôture : aucun accès SQL depuis les clients ; aucune écriture métier ou synchronisation Supabase depuis les clients ; pairing/révocation testés ; toutes les opérations magasin restent locales sans Internet ; tests concurrence/idempotence/crash/reprise/backup-restore ; binaire Windows RN natif sans WebView ; CI verte et recette terrain.

## Validation CI du chantier authentification native Windows — 15/12/2026

- HEAD contrôlé : `26208af241a3178ec1f5c7d99933fc0ab68350a3` sur `main`.
- Workflows du SHA exact : CI #1720 et Pages #1697 terminés avec `success`.
- Jobs Windows confirmés `success` : format Rust, tests `pos-core`, tests `pos-infra` (client Supabase et serveur mock), tests `desktop-native`, tests du backend historique `src-tauri`, build de l'exécutable natif Windows et upload de l'artefact.
- Jobs Web et Android également `success`. Cela valide la compilation et les tests automatisés, pas la recette Google OAuth réelle sur un poste Windows.
- Revue complémentaire du code : le flux PKCE utilise 32 octets aléatoires distincts pour verifier et state, S256, écoute loopback IPv4 éphémère, chemin exact `/auth/callback`, comparaison du state et expiration du listener. Le client HTTP refuse les redirections.
- Le refresh token est conservé via le keyring Windows et la rotation automatique tente de réécrire le token renouvelé. Limite observée : les fonctions de lecture/écriture keyring absorbent les erreurs ; aucune preuve de recette sur un profil Windows réel n'est disponible.
- **Statut : BUILD_AND_AUTOMATED_TESTS_PASS / WINDOWS_OAUTH_E2E_BLOCKED_EXTERNAL.** Le chantier reste ouvert : il manque la validation sur Windows avec le vrai fournisseur Google/Supabase et les tests de durée de vie/révocation de session. Ne pas considérer le build CI comme une authentification réelle validée.
- Prochaine action : recette Windows réelle (connexion email, Google OAuth, redémarrage/restauration, rotation, déconnexion, révocation/expiration), puis traiter les échecs observés. Aucun secret ni compte n'a été créé ou modifié.

## Reprise authentification du véritable exécutable Windows — 15/12/2026

- Le binaire Windows distribué est apps/desktop-native (Rust/egui), pas src-tauri ; src-tauri est conservé pour tests backend et n’est pas inclus dans la release Windows. L’authentification réellement livrée est donc celle de crates/pos-infra et apps/desktop-native.
- Audit : l’auth e-mail/mot de passe et Google OAuth PKCE sont présents ; le refresh token est conservé dans le gestionnaire d’identifiants Windows. Le verifier PKCE et state étaient dérivés d’un identifiant pseudo-aléatoire déterministe (PID/heure), et la validation de configuration acceptait HTTP vers des hôtes distants.
- Correctifs sur main : génération indépendante de 256 bits via le RNG cryptographique système pour verifier et state OAuth ; callback limité au chemin exact /auth/callback ; configuration distante HTTPS obligatoire (HTTP loopback uniquement pour développement/tests) ; redirections HTTP désactivées ; rejet des clés sb_secret_ et des anciens JWT dont le claim role vaut service_role ; refresh token renouvelé réécrit dans le gestionnaire d’identifiants.
- Tests ajoutés pour génération/forme des valeurs OAuth, chemin callback, URL non sûres, clés serveur modernes et JWT service_role historiques. OAuth réel Windows et configuration Google/Supabase restent externes.
- Critère de clôture : CI verte sur le SHA final, tests Rust natifs et recette OAuth réelle Windows. Ne pas confondre cette authentification cloud avec les sessions PostgreSQL locales src-tauri, qui restent un sous-système non publié.
- Statut avant CI : OAUTH_PKCE_ENTROPY_HARDENED / HTTPS_CONFIG_HARDENED / WINDOWS_OAUTH_E2E_BLOCKED_EXTERNAL.

## Revalidation Populate et CI — 15/12/2026

- HEAD code vérifié sur `main` : `418ddfe17ed289d38aa7e75521f6383a750a22b4`. Les workflows CI #1701 et Pages #1678 sont terminés avec `success` sur ce SHA.
- Tests exécutés depuis les sources exactes de `main` contre Supabase `mevzxtxsctuxmogywwyw`, chacun dans sa transaction avec `ROLLBACK` : `supabase/tests/populate_demo_data.sql` et `supabase/tests/populate_demo_checkout.sql`. Les deux exécutions se sont terminées sans erreur SQL.
- Les migrations Populate, lineage, ledger et checkout attendues sont présentes dans `supabase_migrations.schema_migrations`, y compris `20261213184935_populate_cleanup_count_reason_accuracy`. Les RPC de génération, listing, cleanup, activation checkout et création de commande démo existent.
- État de la boutique de recette observé : une organisation active avec storefront public actif ; `demo_checkout_enabled=false`. Deux lots Populate préexistants : un lot actif (24 produits, 12 clients, 16 commandes, 3 fournisseurs) et un lot nettoyé. Aucun lot n'a été nettoyé ou créé pendant cette revalidation ; les tests rollback n'ont laissé aucune mutation persistante.
- **Statut : TESTED / recette UI persistante BLOCKED_EXTERNAL.** Le scénario de bout en bout SQL est validé, mais il n'existe pas de cible de staging dédiée : ne pas activer le checkout de démonstration, créer un lot persistant ou nettoyer le lot actif sur la boutique publique actuelle. La recette navigateur Owner/Admin/client et la validation visuelle du catalogue restent externes.
- Prochaine action : obtenir une organisation/boutique de staging non publiée, puis exécuter la recette UI Populate → catalogue → checkout COD → cleanup ; désactiver le checkout à la fin et vérifier l'absence de résidus métier.

## 0. Règles de reprise obligatoires

1. Re-fetch main, relever le SHA exact, les commits récents, les fichiers modifiés et les workflows avant toute intervention. Le HEAD inscrit ici est un repère historique.
2. Lire ce registre, md/AI_HANDOFF_POS.md, md/AI_CONTINUATION_MASTER_PLAN.md (architecture/décisions historiques), README et les migrations/code/tests concernés.
3. Travailler directement sur main. Pas de branche, pas de workspace fictif, pas de données de production inventées.
4. Pour chaque chantier : audit du code réel → cause racine → correction complète → tests ciblés → tests complets/build → vérification Supabase si concerné → documentation → commit → vérification CI du SHA.
5. Mettre à jour ce registre dans le même commit que chaque changement significatif. Ne pas attendre une demande de l'utilisateur.
6. Ne jamais cocher une tâche sur la seule présence d'un écran, d'une RPC, d'un test rollback ou d'un build.
7. Ne jamais masquer une erreur avec || true, tests désactivés, assertions affaiblies ou faux ACK.
8. Aucune opération destructive, reset, repair de migration ou écrasement de données sans preuve, sauvegarde, plan de compatibilité et validation explicite.
9. Les opérations métier sont côté serveur, scoped organisation/magasin/dépôt, autorisées RLS/RBAC, transactionnelles, auditées et idempotentes si rejouables.
10. Une synchronisation n'est acquittée qu'après commit durable du destinataire. Pas de last-write-wins pour ventes, paiements ou stock.
11. Les tests physiques/OAuth/compte réel doivent être marqués BLOCKED_EXTERNAL tant qu'ils ne sont pas réalisés ; ne jamais prétendre les avoir exécutés.
12. Une release n'est terminée qu'après publication d'une GitHub Release avec binaires, notes et checksums. Un artefact CI seul n'est pas une release.


## Chantier actif — Authentification native Windows vers Supabase Auth — 14/12/2026

- Audit : le backend Rust Tauri exposait uniquement `GET /health`; le frontend chargeait les autorisations après l'authentification Supabase JS, sans vérification d'identité complémentaire dans le processus natif.
- Implémentation sur `main` : nouveau module `src-tauri/src/supabase_auth.rs`. Il valide le format de l'URL HTTPS, refuse les clés `sb_secret_` et `service_role`, limite les tailles des entrées, désactive les redirections HTTP, limite la cible au domaine HTTPS `*.supabase.co` sans identifiants/port personnalisé, et interroge `/auth/v1/user` avec le bearer token. Il ne renvoie que l'UUID et l'e-mail de l'identité vérifiée, jamais le jeton.
- Raccordement Tauri : commande IPC `verify_supabase_session`; le `AuthGate` Windows appelle cette commande et compare l'UUID renvoyé à l'utilisateur de la session Supabase avant `pos_is_system_owner`, les memberships et les permissions. Web et Android conservent leur parcours actuel.
- Tests unitaires ajoutés pour les URLs HTTP non sûres, les chemins d'URL inattendus et l'absence de jeton dans le résultat sérialisé.
- Dépendance native ajoutée : `reqwest 0.12` avec TLS Rustls. Aucun secret serveur n'est ajouté au client ou au dépôt. Aucun changement de données Supabase.
- Commits sur `main` : `afb58f5`, `f58419c`, `e40fe98`, `6a2f073`, `647508f`, `94dd95a`, `571468f`, `005407c`, `57a8669`, `667315f`.
- **Statut : EN COURS / validation CI en attente.** La commande vérifie l'identité à chaque rafraîchissement de session, mais il n'existe pas encore de session locale Rust persistante, de révocation locale/expiration indépendante, ni de preuve de possession pour les requêtes métier. Aucune route métier locale ne doit être activée avant la conception et les tests de ces contrôles.
- Recette réelle Windows/OAuth et tests d'expiration/révocation restent `BLOCKED_EXTERNAL`. Ne pas déclarer l'auth native complète sur la seule présence de la commande IPC.


## Chantier 2 — System Owner, sessions Auth et isolation inter-organisations — 14/12/2026

- HEAD de départ revalidé sur `main` : `6f3aece6f1dfe5810c1d701b6b4ff2ddb493fa3a`. Aucun changement de code applicatif ni mutation persistante de compte n'a été effectué pendant cet audit.
- Snapshot Auth/Supabase (agrégé, sans exposer d'identifiants) : 9 utilisateurs Auth confirmés, 6 organisations, 7 memberships, 1 entrée dans `private.system_owners` liée à un utilisateur confirmé, 2 sessions Auth non expirées et 6 demandes de membership en attente.
- Contrôle de l'identité fondatrice : le compte attendu `forslog@gmail.com` n'existe pas dans `auth.users` et n'est pas inscrit dans `private.system_owners`. L'unique Owner global actuellement enregistré est un autre compte confirmé. **Aucune substitution ni promotion automatique** : le rattachement du fondateur exact reste BLOCKED_EXTERNAL.
- Classification des sessions actives : 1 session a un membership organisationnel actif ; 1 session n'a ni membership actif, ni rôle Owner, ni membership de compte acheteur, et possède une demande d'accès en attente. Elle doit rester bloquée au portail `no_membership`. Aucune session active du compte Owner enregistré n'a été observée pendant ce snapshot. Les sessions Auth présentes en base ne prouvent pas à elles seules un parcours OAuth navigateur réussi ; cette recette reste externe.
- Tests rollback-only récupérés de `main`, exécutés contre `mevzxtxsctuxmogywwyw` sans exception SQL : `system_owner_security.sql`, `tenant_isolation.sql`, `security_surface_regression.sql`, `security_definer_internal_acl.sql`, `organization_member_management.sql`. Le test System Owner a maintenant exécuté sa voie positive puisque le registre contient un Owner confirmé ; les tests A/B ont vérifié les lectures propres, l'absence de lignes étrangères et le refus de valider les demandes de l'autre organisation.
- Revue des RPC : `pos_list_membership_requests` filtre côté serveur avec `private.has_org_role(organization_id, ['owner','admin'])` ; `pos_list_org_role_change_requests` exige l'admin de l'organisation demandée ; les RPC de décision autorisent avant verrouillage `FOR UPDATE`, revérifient le tenant après verrouillage et journalisent les décisions. `pos_list_admin_notifications` limite la lecture au destinataire ou aux administrateurs de l'organisation concernée.
- Revue frontend : `AuthGate` appelle `pos_is_system_owner` avant le chargement des memberships, puis charge uniquement les memberships actifs et utilise les états `account_admin_no_organization` / `no_membership` pour les comptes sans accès métier. `supabase.ts` utilise PKCE, persistance et refresh de session ; aucune clé `service_role`/secrète n'est acceptée dans la configuration locale.
- **Conclusion :** les garde-fous SQL testés et la séparation inter-organisations sont PASS sur les scénarios couverts. L'attribution du fondateur exact et la recette de deux sessions navigateur réelles restent BLOCKED_EXTERNAL. Ne pas déclarer le chantier sécurité entièrement DONE avant ces deux validations et les tests Storage/Realtime navigateur déjà listés dans la matrice.

## Revalidation fournisseurs et cycle des bons de commande — 14/12/2026

- HEAD `main` refetché : `b37674621e4cffd9557101b2effe42eb184618da`. Aucun autre branch n'est présent ; le travail reste exclusivement sur `main`.
- Les migrations distantes `20261214001334_supplier_update_and_soft_deactivation`, `20261214002458_purchase_order_edit_and_cancellation`, `20261214002808_purchase_order_edit_preserve_inactive_supplier` et `20261214002931_purchase_order_update_array_validation` sont présentes dans l'historique Supabase.
- Exécution sur le projet `mevzxtxsctuxmogywwyw` des tests rollback-only récupérés de `main` :
  - `supabase/tests/persistent_supplier_purchase_receipts.sql` : aucune erreur SQL ; scénario fournisseur create/update/deactivate/reactivate, idempotence, version optimiste, réception partielle/finale, projection stock et ledger.
  - `supabase/tests/purchase_order_lifecycle.sql` : aucune erreur SQL ; scénario édition avant réception, fournisseur désactivé conservé lors d'une édition du bon existant, replay idempotent, conflit de payload, version obsolète, interdiction d'édition après réception, annulation après réception partielle, conservation historique/ledger et refus d'un acteur non autorisé.
- Les deux scripts terminent par `ROLLBACK` ; aucune donnée métier de test ne doit persister.
- Les deux workflows déclenchés sur le SHA `b376746` (CI #1419 et Pages #1396) se sont terminés avec `cancelled`, pas avec succès. La tentative de relance GitHub a été refusée (403 : workflow run non réessayable). **La tranche fournisseurs/achats n'est donc pas certifiée DONE** tant qu'une CI verte sur un SHA unique et une recette navigateur Owner/Admin n'ont pas été obtenues.
- Prochaine action : obtenir une exécution CI complète sur un SHA stable, puis recette navigateur Owner/Admin du CRUD fournisseur, édition/annulation de PO et réception partielle. Ne pas écrire de données persistantes de test dans les organisations réelles.

## Revalidation des modules boutique, livraison, COD et achats — 14/12/2026

- HEAD `main` : `33895ccc2f4bf8eb6244f7963971baaa3f0202d2` (commit documentaire de consolidation après le HEAD code `b376746`).
- Le constat historique selon lequel `ShopSettingsPanel.tsx` était orphelin est supersédé : `BackofficeView.tsx` l'importe, `App.tsx` lit `pos_get_shop_brand_settings` et enregistre/réinitialise via `pos_update_shop_brand_settings`. Les migrations `20261213231916`, `20261213232100` et `20261213232208` sont appliquées. Le test rollback-only `supabase/tests/shop_brand_settings.sql` a été exécuté sans erreur : RPC privée, audit, projection publique et exclusion des champs NIF/RC/notes ticket vérifiés.
- Tests rollback-only exécutés sans erreur sur le projet `mevzxtxsctuxmogywwyw` : `delivery_zone_persistence.sql`, `cod_collection_and_reconciliation.sql`, `populate_demo_checkout.sql`, `purchase_receipt_rpc_hardening.sql`, `purchase_receipt_rpc_workflow.sql` et `checkout_storefront_disabled_replay.sql`, en plus des deux tests achats/fournisseurs consignés ci-dessus.
- Les migrations de livraison/COD et les migrations de cycle PO sont présentes dans l'historique distant. Les scripts concernés terminent par `ROLLBACK` ; aucun résultat SQL n'a signalé d'erreur.
- **Populate persistant non exécuté** : le projet contient deux organisations actives, mais une seule a un magasin actif et une vitrine publique ; elle possède déjà deux lots Populate. Aucune organisation de recette dédiée n'a été identifiée. Ne pas exécuter le scénario persistant ou nettoyer un lot existant tant qu'une cible de recette explicitement autorisée n'est pas disponible. Le test rollback checkout a, lui, réussi.
- **System Owner toujours bloqué externe** : le compte Auth exact attendu n'est pas lié au registre Owner ; aucune promotion ni substitution de compte n'a été faite.
- CI/Pages : les runs code sur `b376746` sont annulés ; le commit documentaire `33895cc` n'a déclenché aucun workflow (filtres de chemins). Aucun statut vert n'est donc revendiqué pour le HEAD. Les recettes navigateur Owner/Admin, client, livreur et les tests physiques restent à faire.
- Statut global de ces modules : backend/RPC et tests SQL ciblés largement implémentés/testés ; **pas DONE** avant CI verte, recette UI réelle et validation des parcours externes.

## Revalidation sécurité, TVA et inventaire — 14/12/2026

- Tests rollback-only exécutés sans erreur sur le projet Supabase actif : `tax_configuration.sql`, `stock_count_workflow.sql`, `membership_request_workflow.sql`, `tenant_isolation.sql`, `customer_account_tenancy.sql`, `security_surface_regression.sql`, `system_owner_security.sql`, `security_definer_internal_acl.sql`, `stock_ledger_privileges.sql`, `public_storefront_privacy.sql`, `demo_checkout_rpc_boundary.sql` et `keepalive_insert_only.sql`.
- Les résultats `set_config`/NOTICE de certains scripts sont des sorties de contrôle ; aucune exception SQL n'a été retournée. Les tests sont transactionnels et leurs scripts annulent leurs mutations.
- Contrôle Supabase `get_issues(type=all,severity=critical)` : 0 finding critique ; couverture security/performance/health indiquée complète. Des warnings de fonctions SECURITY DEFINER intentionnellement accessibles aux utilisateurs authentifiés persistent : ils ne sont pas révoqués en bloc ; la revue sémantique fonction par fonction et les recettes multi-sessions restent ouvertes.
- Le test Owner négatif passe, mais la voie positive Owner réelle n'est pas certifiée : le compte attendu n'est pas disponible/lié au registre. Les tests JWT simulés ne remplacent pas la session navigateur réelle.
- Les tests de TVA et d'inventaire valident les invariants SQL rollback-only, pas le scanner physique, la concurrence multi-caissiers, les crash/reprises de l'interface ni les installations Windows/Android.

## Raccordement Backoffice fournisseurs — 14/12/2026

- Audit du HEAD précédent : la RPC `pos_update_supplier(jsonb)` et ses tests étaient présents, mais aucune interface ne l'appelait. Le chargement du référentiel devait inclure les fournisseurs inactifs pour permettre leur réactivation ; la sélection des bons de commande doit, elle, rester limitée aux fournisseurs actifs.
- Le Backoffice affiche maintenant les fournisseurs actifs et désactivés, expose la modification des coordonnées et du NIF, et permet la désactivation/réactivation sans suppression de l'historique.
- `App.tsx` appelle la RPC `pos_update_supplier` avec une clé d'idempotence stable par fournisseur et un `expected_updated_at` pour détecter les éditions concurrentes. Le state local est actualisé uniquement après succès RPC.
- Le sélecteur de création de bons de commande ne propose que les fournisseurs actifs.
- Commits sur `main` : `718aed1` (handler RPC), `e415603` (interface), `e698fdf` (raccordement props), `f961bef` (correction structure formulaire).
- Validation CI sur le SHA final et recette navigateur restent en attente. Le test SQL `persistent_supplier_purchase_receipts.sql` couvre la RPC, pas le nouveau parcours React. Ne pas déclarer le chantier fournisseurs terminé avant CI verte et recette Owner/Admin.

## Finalisation du formulaire fournisseur — 14/12/2026

- Correction de la structure JSX du formulaire d'édition et distinction explicite du message de succès création/modification.
- Le bouton « Nouveau fournisseur » réinitialise désormais le mode édition et l'état actif pour éviter de réutiliser accidentellement l'identifiant d'un fournisseur précédent.
- Le chargement de toutes les lignes fournisseurs et la limitation du sélecteur PO aux seuls fournisseurs actifs sont conservés.
- Correctifs complémentaires présents dans les commits intermédiaires de la même séquence : hydratation de `updated_at` après création, désactivation du formulaire de nouveau PO lorsqu'aucun fournisseur actif n'existe, consolidation du handler RPC.
- Test Supabase `supabase/tests/persistent_supplier_purchase_receipts.sql` exécuté sur le projet `mevzxtxsctuxmogywwyw` : aucune erreur retournée ; script rollback-only, aucun résidu métier attendu.
- CI du commit `b6d22ec` en cours au dernier contrôle. La recette navigateur reste nécessaire ; le chantier n'est pas encore DONE.

## État P0/P1 revalidé — 14/12/2026

- **System Owner / Founder : BLOCKED_EXTERNAL.** Introspection Auth/Supabase : 1 ligne existe dans `private.system_owners`, mais 0 compte Auth correspond à `forslog@gmail.com` et 0 compte confirmé correspond à cette adresse. Aucun utilisateur n'a été créé ni promu automatiquement. L'affectation Founder attend l'inscription/confirmation du compte exact, puis une liaison explicite et vérifiée ; ne pas substituer un autre compte.
- **Populate / catalogue public :** RPC et page publique retournent les produits démo de la boutique de test ; 12 produits étaient visibles lors du contrôle direct. Les images de remplacement restent identifiées comme limite ; aucune photographie fournisseur non autorisée n'a été importée. Idempotence des mutations et rafraîchissement Backoffice renforcés ; recette navigateur Owner/Admin encore requise.
- **Zones de livraison :** CRUD persistant, commune ou wilaya entière, seuil gratuit, minimum, délai et calcul transactionnel checkout. Tests Supabase rollback-only PASS ; recette commande navigateur réelle encore requise.
- **COD / livreur :** collecte partielle, OTP, signature privée, attribution du livreur, rapprochement avec écart justifié et idempotence. Les preuves Storage sont append-only : aucune policy UPDATE sur `delivery-proofs`. Tests Supabase COD/checkout/populate/zones/privacy/security PASS en rollback-only ; les essais physiques et la simulation réseau post-commit restent externes.
- **Migrations :** 120 sources locales pour 132 entrées distantes ; 0 source locale non appliquée et 0 mismatch version/nom. 12 sources historiques distantes restent absentes du dépôt ; aucune baseline complète reproductible ne peut être déclarée.
- **PostgreSQL local Windows / LAN :** PostgreSQL 18 persistant et API Rust `GET /health` seulement. Auth locale, routes métier, pairing LAN, service Windows indépendant, sauvegarde/restauration et réplication durable restent non livrés. Android APK CI n'embarque pas ce runtime.
- **Builds / release :** le pipeline du HEAD doit terminer sans annulation sur un SHA unique. Aucune GitHub Release finale avec APK/NSIS, notes et checksums n'est attestée par cette reprise.

## Audit de câblage fonctionnel — 14/12/2026

- HEAD de départ vérifié sur `main` : `5bb2a1fe18db24092b1fc9ec07d034e5f04ac360`.
- Défaut corrigé dans `src/App.tsx` : les callbacks de navigation Backoffice appliquaient des listes blanches divergentes, dont l'une rejetait notamment l'onglet `populate` et plusieurs valeurs valides de `BackofficeTab`, puis renvoyait silencieusement vers le tableau de bord. Les deux callbacks transmettent maintenant directement l'onglet typé à l'état parent. Commit : `28b25e5f198fb2f0c75f5e45b1c5672ab399fdba`.
- Audit du flux fournisseurs : l'interface de réception partielle par ligne est déjà présente dans `BackofficeView.tsx` (quantité bornée au reliquat, validation positive, appel de `onReceivePurchaseOrder`). La case documentaire qui la présentait comme absente était obsolète ; la recette navigateur réelle reste à faire.
- Fonctionnalité encore non raccordée identifiée : `ShopSettingsPanel.tsx` est orphelin (aucune importation dans le parcours Backoffice). L'onglet `store_config` affiche un bloc en lecture seule ; le texte indique explicitement qu'aucune RPC de configuration boutique n'est raccordée. Les callbacks `onSaveShopConfig` / `onResetShopConfig` ne font que modifier l'état React dans `App.tsx`, sans persistance durable. La table `organizations` possède bien `settings jsonb`, mais les mutations directes des tables publiques sont révoquées et aucune RPC dédiée de sauvegarde de marque n'existe. Le storefront public ne reçoit pas ces réglages. Ce chantier nécessite une RPC additive autorisée Owner/Admin, une validation stricte des champs publics, un audit log, la lecture sécurisée de la configuration et son raccordement au storefront ; aucune écriture directe ou modification de production n'a été tentée.
- Les tests, builds et recettes physiques/navigateur restent à vérifier sur le nouveau SHA ; ce commit de navigation ne constitue pas une preuve de CI complète.

## Annuaire des administrateurs de comptes acheteurs — 13/12/2026

- Ajout de la RPC `pos_list_my_customer_account_admins()`, migration `20261213212355_list_customer_account_admins.sql`, appliquée au projet Supabase. Elle ne retourne que les administrateurs des comptes où l'appelant possède un membership `account_admin` actif ; elle ne prend aucun identifiant de compte fourni par le client.
- `AccountPanel` affiche maintenant la liste des administrateurs du compte sélectionné, et recharge cette liste après l'ajout d'un administrateur.
- Types Supabase TypeScript synchronisés pour la RPC.
- Test `supabase/tests/customer_account_tenancy.sql` exécuté après ajout du scénario de listing : succès en transaction rollback-only ; vérifie notamment que les deux account_admin du compte sont visibles dans l'annuaire.
- CI du commit applicatif le plus récent `1d121d96025f0c2c437bbf42b2ed2019f95abf3e` : en cours au dernier contrôle ; typecheck/build non encore déclarés verts.

## Verrouillage des demandes de membership après autorisation — 13/12/2026

- L'audit de `supabase/tests/tenant_isolation.sql` a révélé un défaut de séquencement dans les deux RPC de revue : elles verrouillaient la demande (`FOR UPDATE`) avant de vérifier que l'appelant était Owner/Admin de l'organisation. Un utilisateur non autorisé connaissant un identifiant de demande pouvait donc provoquer une contention de verrou sans obtenir d'accès aux données.
- Migration additive `20261213212132_authorize_membership_reviews_before_row_locks.sql` appliquée au projet Supabase et commitée sur `main` : lecture initiale du tenant sans verrou, vérification du rôle, verrouillage de la demande, puis revalidation du tenant et du rôle après verrouillage pour couvrir une modification concurrente.
- Tests live en transaction rollback-only : `tenant_isolation.sql` PASS ; `membership_request_workflow.sql` PASS ; `security_surface_regression.sql` PASS. Le test tenant confirme aussi l'ordre autorisation/verrouillage.
- Contrôle post-rollback : 0 demande membership de test, 0 demande de changement de rôle de test et 0 membership de test résiduel.
- CI du commit `f086a77eb96867e51c60e4dafc055cfc4a2c6dca` encore en cours au dernier contrôle ; validation complète non présumée.

## Durcissement des rôles Founder / account_admin — 13/12/2026

- Audit du code et de la base Supabase active `mevzxtxsctuxmogywwyw` : le RPC `pos_add_customer_account_admin_by_email` pouvait réécrire en `admin` un membership organisationnel existant dont le rôle était `owner`.
- Correction appliquée et versionnée : `20261213211806_protect_founder_owner_memberships.sql` protège les changements vers et depuis le rôle `owner` par le Founder ; `20261213211815_preserve_organization_owner_when_granting_account_admin.sql` laisse intact un membership `owner` lors de l'ajout d'un account_admin. Les migrations sont présentes dans l'historique distant.
- Une migration complémentaire `20261213211908_provision_all_account_admins_on_new_organization` garantit également que tous les account_admin actifs du compte reçoivent leur membership local lors de la création d'un établissement.
- Test complet `supabase/tests/customer_account_tenancy.sql` exécuté sur le projet réel en transaction rollback-only, version actuelle `0caffa4d914ebc3a8fda053c80b35432e9e75a2e` : succès sans exception. Couvre Founder, compte acheteur, deuxième account_admin, memberships locaux, préservation du rôle Owner, quota, organisation archivée et isolation.
- Contrôle après rollback : 0 compte acheteur, 0 membership de compte, 0 organisation de test et 0 membership de test résiduel.
- Privilèges SQL vérifiés : les rôles applicatifs ne disposent que de SELECT direct sur les tables de compte et `organization_members`; les mutations passent par RPC. L'absence de privilèges UPDATE sur `organizations` a également été vérifiée ; la policy de portée account_admin ne donne pas à elle seule de droit DML.
- Security Issues Supabase : contrôle critique exécuté, aucun finding critique retourné. Cela ne remplace pas la revue complète des avertissements et de chaque RPC.
- CI du HEAD `7f6652fc9d5af74434316dd3a5eb7f0c3276e3b7` : encore en cours au dernier contrôle ; ne pas déclarer le pipeline vert avant la conclusion des jobs.

## Correctif compte acheteur — chargement des memberships dans AccountPanel (13/12/2026)

- HEAD de départ refetché sur `main` : `14258a66897b2d2fd399952c799895415b7f15b6`.
- Défaut constaté dans `src/components/AccountPanel.tsx` : la requête `customer_account_members` était exécutée, mais son résultat n'alimentait jamais `customerAccountIds`. Les sections d'ajout d'administrateur et de création d'organisation restaient donc invisibles même pour un account_admin valide.
- Le callback `load` omettait aussi `userId` de ses dépendances, ce qui pouvait conserver un identifiant utilisateur périmé si le composant était réutilisé avec une autre session.
- Correction commitée sur `main` : dédupliquer les identifiants de compte renvoyés par Supabase, les stocker dans l'état, sélectionner le compte courant s'il reste autorisé ou le premier compte disponible, remonter les erreurs de chargement et inclure `userId` dans les dépendances du callback.
- Commit correctif : `4ae8fe14fd8a4214102d202b76b84beb654518a5`.
- Validation CI de ce commit : à vérifier ; aucun test n'est déclaré vert à ce stade.

## 0.1 Correctifs SQL achats/réceptions et checkout — 13 décembre 2026

- HEAD applicatif audité avant cette consolidation : `aed37cac055bbad208f7a6b857352e6717c2fe8b`.
- Nouvelle migration additive préparée : `supabase/migrations/20261213210000_harden_purchase_receipt_and_storefront_replay.sql`.
- Nouveau test : `supabase/tests/purchase_receipt_rpc_hardening.sql`.
- La migration corrige : contrôle storefront avant replay ; contrôle organisation active à la création PO et à la réception ; revalidation magasin/dépôt à la réception ; rejet strict des éléments invalides, inconnus, dupliqués ou excédant le reliquat ; devise prise depuis l'organisation à la création du PO puis conservée depuis le PO dans le ledger ; prise en charge du variant sur le PO et les lignes de réception ; lineage `is_demo` / `demo_population_batch_id` sur les lignes de réception.
- Validation Supabase effectuée en transaction globale rollback-only : application temporaire de la migration, test checkout replay, puis tests achats/réceptions. Tous les scénarios se sont exécutés sans erreur : organisation inactive à la création, organisation inactive au replay de réception, dépôt désactivé, ligne inconnue, doublon, quantité malformée, sur-réception, variante, devise EUR, réception partielle, replay idempotent et réception finale.
- Vérification après rollback : 0 fournisseur de test, 0 variante de test, 0 reçu de test ; colonne `goods_receipt_lines.variant_id` absente ; fonctions SQL revenues à leur définition pré-correctif. Aucune DDL ni donnée métier n'a été conservée sur la base de production.
- **Statut de déploiement : BLOCKED_BASELINE.** La migration est validée dans une transaction de test mais n'est pas déployée. La baseline historique demeure non reproductible ; ne pas appliquer cette migration de façon persistante avant sa réconciliation. Ne pas cocher le correctif comme livré en production.
- CI/Pages sur le SHA applicatif `aed37cac` : runs déclenchés mais encore en attente au dernier relevé. Les runs intermédiaires ont été annulés par les commits successifs de correction ; valider le dernier SHA après cette consolidation documentaire.

## 1. État vérifié du dépôt et du pipeline

- Dépôt : forslog/POS, branche par défaut main.
- Dernier commit applicatif vérifié : 450b790e0bff7bd060fe0ceed79dfb035090b8d4. Les commits documentaires peuvent suivre sans relancer la CI filtrée.
- Le commit précédent 725c2c5adca759a23b1bfd2e541866ebab5630f3 était le HEAD applicatif mentionné dans le dossier de passation.
- Les workflows rapportés verts sur ce HEAD applicatif : Web, Android debug, Windows NSIS et GitHub Pages. Recontrôler leurs conclusions sur le HEAD actuel ; le commit documentaire ne prouve pas une nouvelle CI complète.
- Aucune GitHub Release finale n'a été vérifiée.
- Aucune recette navigateur authentifiée Populate, installation Windows vierge, recette Android physique ou OAuth réel n'est attestée par les builds CI.

## 2. Architecture et invariants non négociables

- Web/PWA/e-commerce : React + TypeScript + Vite, Supabase Auth/PostgreSQL/RLS/Storage/Realtime.
- Windows : Tauri 2 + Rust.
- Android : Capacitor 8 et intégration Google Sign-In native.
- POS local cible : PostgreSQL local Windows. SQLite interdit dans l'architecture cible.
- Clients Windows/Android : API Rust LAN authentifiée ; aucun accès SQL direct depuis les clients.
- Le storefront Web reste connecté à Supabase, jamais directement au PostgreSQL LAN.
- Realtime est un mécanisme de notification, pas un protocole de réplication.
- Aucun secret service-role/SQL dans le frontend, VITE_* ou bundle.
- Aucune donnée métier simulée dans le bundle comme substitut à une persistance.
- Ledger de stock et historiques financiers append-only ; correction par opérations compensatoires.
- Une mutation critique ne doit pas afficher un succès avant confirmation durable du serveur.
- Préférer pagination/lazy loading, requêtes limitées, filtres serveur et mises à jour React ciblées.

## 3. Tableau de bord consolidé des chantiers

Les statuts sont des états de suivi, pas une certification nouvelle. Les éléments notés « à revalider » doivent être confrontés au HEAD courant avant modification.

| Priorité | Chantier | État consolidé | Prochaine preuve exigée |
|---|---|---|---|
| P0 | Owner système, RLS, SECURITY DEFINER | Registre Owner manuel ajouté ; aucun compte sélectionné à ce stade ; tests négatifs SQL passés | Sélection manuelle d'un UUID Auth dans `private.system_owners`, session Owner réelle, test navigateur A/B, protection mots de passe compromis et revue sémantique finale |
| P1 | Populate et catalogue e-commerce | Implémentation SQL/UI avancée ; recette persistante réelle non attestée | Génération persistante, storefront, commandes, cleanup réel |
| P1 | Caisse multi-paniers | Backend draft/vente atomique et UI intégrés ; autosave complet/concurrence/recette restant | Tests crash, concurrence, scanner physique, calculs |
| P1 | TVA hiérarchique | Backend/RPC/UI et tests rollback rapportés ; recette exhaustive restante | Tests historiques, rôles, décimales, arrondis et UI |
| P1 | Inventaire et ledger | RPC atomiques, UI et durcissement privilèges rapportés ; recette concurrence restante | Reconciliation ledger/balance, sessions et concurrence |
| P1 | Fournisseurs/achats/réceptions | Présents dans Populate ; CRUD métier complet à vérifier | Flux métier persistant et autorisations |
| P1 | Commandes Web/livraison/COD | Checkout et tracking intégrés en partie ; recette commerciale réelle incomplète | Boutique éligible, commande réelle de test, transitions et rapprochement |
| P1 | Modules métier et persistance | Plusieurs écrans ; couverture end-to-end non démontrée | Matrice UI→RPC→DB→RLS→tests par module |
| P1 | PostgreSQL local Windows + Rust API LAN | Architecture/runtime partiels ; service métier opérationnel non prouvé | Installation, migrations locales, API authentifiée, clients |
| P1 | Multipostes LAN et réplication Supabase | Non implémenté comme protocole complet | Autorité exclusive, Outbox/Inbox, ACK durable, tests panne/split-brain |
| P1 | Baseline migrations Supabase | Non reproductible au dernier audit | Baseline complète avec sources/checksums sans reset/repair |
| P2 | OAuth Google et appareils | Code présent en partie ; recette réelle externe | Tests Windows/Android physiques, refresh et redirect |
| P2 | Notifications/WhatsApp | Non implémenté ou partiel selon sous-module | Notifications persistantes et API officielle avec ACK |
| P2 | Fusion organisations | Prévisualisation seulement ; fusion réelle non implémentée | Mapping complet, transaction et tests de conservation |
| P2 | CI, packaging et Release | Builds CI rapportés ; release non vérifiée | CI complète sur SHA unique, installation et GitHub Release |
| P3 | Performance, RTL, responsive | Fondations présentes ; audit/mesures restant | Profilage, lazy lists, RTL et appareils |



## 3.3. Fournisseurs, achats et réceptions — première tranche livrée (13/12/2026)

- Migration appliquée à Supabase : `20261213200000_persistent_supplier_purchase_receipts`.
- Ajouts schéma : `suppliers.contact_name`, `suppliers.wilaya`, `purchase_orders.notes`, table `goods_receipt_lines` avec clés étrangères et index, RLS SELECT limité au dépôt accessible. Aucun droit d'écriture directe n'est donné à authenticated/anon sur les lignes de réception.
- RPC SECURITY DEFINER exposées uniquement à authenticated : `pos_create_supplier(jsonb)`, `pos_create_purchase_order(jsonb)`, `pos_receive_purchase_order(jsonb)`. Chaque fonction fixe `search_path=''`, valide l'identité/les rôles, l'organisation, le magasin/dépôt et l'état métier, puis journalise l'opération. Les trois RPC utilisent `mutation_receipts` + advisory lock pour l'idempotence.
- Fournisseur : code généré serveur, contact, téléphone, e-mail, wilaya et NIF conservés dans PostgreSQL.
- Bon de commande : numéro serveur unique, fournisseur, magasin, dépôt, article snapshot, quantité, coût, TVA issue de l'article, total et note. Création et ligne sont atomiques.
- Réception : support des réceptions partielles ou complètes, verrouillage du bon et des lignes, création d'un reçu et de ses lignes, incrément de `quantity_received`, mise à jour de la projection de stock et écriture append-only dans `stock_movements` dans la même transaction. Un mouvement est lié au bon et reçoit sa propre clé d'idempotence. Le garde-fou `stock_count_in_progress` reste actif et n'est pas contourné.
- Frontend raccordé : les fournisseurs et bons sont maintenant relus depuis Supabase au chargement ; les formulaires attendent la réponse RPC et n'affichent plus de succès sur simple `setState`. La réception rafraîchit également les mouvements de stock. Le type `partially_received` et les signatures RPC sont ajoutés aux types applicatifs.
- Test SQL rollback-only : `supabase/tests/persistent_supplier_purchase_receipts.sql`. Il vérifie les droits anon/authenticated, la création/relecture idempotente d'un fournisseur et d'un bon, une réception partielle, son replay, la réception finale, les lignes de reçu, le delta de stock et le ledger. Exécuté sur Supabase sans erreur ; la transaction est annulée à la fin. Aucun enregistrement de test ne doit persister.
- CI du commit `d1a2657e503b6a0f01e291b91d980b64bf509baf` : en attente au moment de cette note. Le premier run a échoué uniquement parce que les trois nouvelles RPC manquaient dans `src/lib/database.types.ts` ; les types ont été ajoutés ensuite. Le nouveau run doit être vérifié avant validation de la tranche.

### Points encore ouverts sur cette tranche
- [ ] CI TypeScript, tests domaine, build Web, APK Android, build Windows et Pages verte sur le dernier commit.
- [ ] Vérifier l'affichage et le rechargement réel via navigateur avec un compte admin, sans écrire de fournisseur/achat de test persistant dans les données de production.
- [x] Interface de réception partielle par ligne déjà présente dans `BackofficeView.tsx` : saisie bornée au reliquat et appel de la RPC ; recette navigateur réelle encore ouverte.
- [ ] CRUD fournisseur (modification/désactivation) et édition/annulation contrôlée des bons restent à développer.
- [ ] Tests négatifs cross-tenant, rôle cashier, magasin hors scope, dépôt hors scope, quantité invalide, double réception concurrente et comptage actif.

## 3.1. Audit critique P0 — état vérifié le 13/12/2026

### Périmètre et état de la base distante

- Base Supabase POS contrôlée en lecture et via migrations ciblées ; aucune réinitialisation, aucun repair de migration, aucune suppression de donnée métier.
- 69/69 tables physiques du schéma public ont RLS activé.
- 200 policies RLS publiques après suppression de quatre policies anon de catalogue devenues inutiles.
- 6 tables publiques RLS sans policy : cloud_outbox, demo_population_batches, mutation_receipts, pos_cart_drafts, schema_versions et sync_cursors. Elles ne disposent d'aucun grant direct anon/authenticated.
- 48 fonctions SECURITY DEFINER publiques ; 0 sans configuration search_path.
- 10 fonctions sensibles converties vers search_path vide.
- Les deux seules fonctions publiques exécutables par anon sont pos_get_public_storefront(text) et pos_list_public_storefronts().
- Les 43 RPC SECURITY DEFINER accessibles à authenticated présentent un contrôle d'identité ou de rôle repérable dans leur corps SQL. Ce contrôle statique n'est pas une validation sémantique complète de chaque fonction.
- Les seules policies publiques sans helper de rôle/tenant restantes sont keepalive_anon_insert et permissions_read_authenticated ; cette dernière ne lit que le référentiel global des permissions.
- Les avertissements Supabase « authenticated_security_definer_function_executable » correspondent aux RPC métier intentionnelles. Ils ne doivent pas être supprimés en bloc.

### System Owner : affectation manuelle

Aucun e-mail, nom de compte ou UUID n'est une constante applicative. La source d'autorité effective est `private.system_owners(user_id)`, alimentée exclusivement par un opérateur Supabase. `private.is_system_owner()` compare `auth.uid()` à cette table et exige un compte Auth confirmé/non supprimé. Le registre est inaccessible aux rôles applicatifs. Migration effective : `20261213193000_system_owner_registry`. La migration `20261213190000_correct_system_owner_email.sql` est un correctif intermédiaire historique immédiatement supersédé ; ne pas la réutiliser ni modifier rétroactivement son historique. Le registre contient actuellement 0 compte : aucun Owner n'a été affecté automatiquement. Le test `system_owner_security.sql` passe sur les contrôles négatifs ; le test Owner positif est ignoré tant qu'un opérateur n'a pas sélectionné un compte.

### Vulnérabilités corrigées

1. **Fuite de métriques commerciales storefront.** Le RPC public renvoyait stock exact par magasin, quantités commandées en cours et quantités achetées. Le payload ne renvoie plus que is_available et availability_by_store (booléens). Le prix, les informations publiques du produit et le marqueur de lot démo restent disponibles. Le frontend affiche « En stock / Indisponible » et ne révèle plus les volumes.
2. **Heartbeat trop permissif.** keepalive_pings n'autorise plus qu'un INSERT anon avec format ISO, timestamp récent et champs bornés par policy. Aucun SELECT/UPDATE/DELETE/TRUNCATE n'est autorisé. Le trigger de rétention s'exécute en SECURITY DEFINER avec search_path vide. Le droit authenticated d'insérer a été retiré.
3. **Grants directs dangereux sur les tables publiques.** Les anciens grants anon incluaient INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER sur des tables métier. Ils ont été révoqués. authenticated n'a plus de DML direct sur les tables public ; les clients sont en lecture seule et les mutations passent par RPC. Les privilèges TRUNCATE/TRIGGER/REFERENCES/MAINTAIN sont également révoqués.
4. **Privilèges par défaut.** Les default privileges du rôle postgres dans public n'accordent plus de tables aux anon, ni de DML aux authenticated, ni EXECUTE aux anon/authenticated sur les nouvelles fonctions. Les nouvelles migrations doivent accorder explicitement les droits nécessaires.
5. **Surface anon.** Les policies brands_public_catalog, categories_public_catalog, product_prices_public_catalog et products_public_catalog ont été supprimées : le catalogue public passe exclusivement par les deux RPC storefront.
6. **Contournement checkout démo.** Le RPC standard pos_create_web_order acceptait auparavant des produits is_demo sans vérifier le contexte du checkout démo. Il exige maintenant un contexte transactionnel app.demo_checkout_batch_id/app.populate_org_id, un lot actif du même magasin et demo_checkout_enabled=true. Les produits réels sont refusés dans ce contexte ; les produits démo sont refusés hors du wrapper pos_create_demo_web_order.

### Migrations appliquées sur Supabase et présentes localement

- 20261213170721_public_storefront_inventory_privacy.sql
- 20261213170809_critical_security_boundary_hardening.sql
- 20261213170828_keepalive_policy_timestamp_compat.sql
- 20261213171051_public_api_table_privilege_hardening.sql
- 20261213171224_authenticated_rpc_only_table_writes.sql
- 20261213171338_remove_dead_public_catalog_policies.sql
- 20261213172216_web_order_demo_checkout_enforcement.sql
- 20261213190000_correct_system_owner_email.sql (intermédiaire historique, supersédé)
- 20261213193000_system_owner_registry.sql

Les versions distantes correspondantes ont été contrôlées via list_migrations. Les versions de migration ne doivent pas être réordonnées ni renommées.

### Résultats SQL vérifiés

- anon : aucun privilège direct sur les tables public, à l'exception de INSERT sur keepalive_pings.
- authenticated : aucun INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER/REFERENCES/MAINTAIN direct sur les tables public ; SELECT reste filtré par RLS.
- anon : uniquement les deux RPC publiques storefront exécutables.
- SECURITY DEFINER publiques sans search_path : 0.
- Policies permissives USING true / WITH CHECK true : seule permissions_read_authenticated reste, limitée à SELECT du référentiel global.
- Tests exécutés sans exception :
  - supabase/tests/public_storefront_privacy.sql
  - supabase/tests/demo_checkout_rpc_boundary.sql — PASS (appel standard refusé, wrapper démo valide en transaction rollbackée, feature flag restauré à false)
  - supabase/tests/populate_demo_checkout.sql — PASS (garde du checkout démo et isolation des lots)
  - supabase/tests/keepalive_insert_only.sql
  - supabase/tests/security_surface_regression.sql
  - supabase/tests/system_owner_security.sql
  - supabase/tests/tenant_isolation.sql
  - supabase/tests/security_definer_internal_acl.sql
  - supabase/tests/stock_ledger_privileges.sql
- Les insertions de test heartbeat et les tests d'isolation sont rollbackés ; aucune donnée de test n'est conservée.
- Le RPC pos_create_web_order valide l'identité, le stock disponible et les réservations côté serveur ; il refuse aussi les produits Populate hors du contexte du wrapper démo. Le frontend ne constitue pas l'autorité de stock.

### Blocages qui empêchent de déclarer P0 entièrement terminé

- Historique supersédé : l'ancien test de compte par e-mail fixe n'est plus applicable. L'affectation se fait maintenant uniquement dans `private.system_owners`.
- L'avertissement auth_leaked_password_protection reste ouvert. Le connecteur disponible ne permet pas de modifier les réglages Auth ; activer la protection contre les mots de passe compromis dans Supabase Dashboard > Authentication > Settings > Password Security.
- Le test inter-tenant SQL utilise des claims simulés dans une transaction rollbackée. Une recette navigateur avec deux sessions réelles non-Owner reste requise.
- La présence de contrôles dans les 43 RPC est vérifiée statiquement, mais la revue sémantique fonction par fonction (tenant, rôle, transitions, champs mutables, idempotence et effets) reste à terminer.
- Les default privileges du rôle plateforme supabase_admin ne sont pas modifiables par le rôle postgres connecté. Les migrations applicatives sont exécutées par postgres et leurs default privileges sont désormais durcis ; ne pas créer de tables applicatives sous supabase_admin.
- Audit schéma Storage/Realtime réalisé : 5 buckets, seul product-images public ; documents, imports-exports, organization-assets et receipts privés. Les policies storage.objects sont authenticated-only, scoping par UUID d'organisation et private.has_org_role ; aucune policy anon.
- Publication supabase_realtime : 11 tables public, toutes RLS=true, anon SELECT=false et authenticated SELECT soumis aux policies RLS. Aucune policy realtime.messages ; ne pas utiliser les Broadcast privés sans définir leurs ACL.
- La recette navigateur des uploads/downloads, la validation du contenu du bucket product-images public et le test de non-fuite des subscriptions entre organisations restent ouverts. La baseline historique des migrations reste à suivre séparément.

**Statut P0 : durcissement critique appliqué et vérifié en SQL ; non DONE tant que les blocages externes et la revue sémantique ne sont pas levés.**

---

## 4. Populate — état et exigences exactes

### Décision produit
Populate est le mécanisme officiel de génération de données de démonstration. Il remplace le chantier de scraping. Il ne dépend pas de CAD, Energical, MBB, d'un site tiers ou d'une API externe. L'ancien scraper n'est pas à réintroduire dans le parcours normal.

Les produits Populate sont des articles synthétiques utilisables pour tester le storefront et les opérations comme des produits réels de test. Chaque donnée doit être rattachée à un lot identifiable (marqueur demo/batch). Les boutiques doivent être en environnement de recette contrôlé ; ne jamais activer le checkout démo sur une boutique qui reçoit des commandes réelles.

### Implémentation rapportée
- Bouton Backoffice Populate, réservé Owner/Admin et chargé en lazy loading.
- Presets Petit (12 produits, 6 clients, 8 commandes), Standard (24, 12, 16), Complet (24, 20, 24).
- Catégories, marques, produits, clients, commandes Web actives/livrées, stock, fournisseurs, achats, réceptions.
- RPC transactionnelles, scope organisation/magasin/dépôt, idempotence, historique des lots.
- Checkout de démonstration isolé, désactivé par défaut, réservé Owner/Admin et protégé contre paniers mixtes/multi-lots.
- Cleanup conservant le ledger append-only : compensation de stock, archivage/dépublication des produits, protection des clients/fournisseurs/commandes référencés par opérations hors lot.
- Tests SQL rollback-only couvrant presets, idempotence, RBAC, ACL anon, cohérence stock/ledger/réservations, achats/réceptions, checkout et nettoyage.

### Migrations/versions connues à revalider
Les fichiers et versions cités dans l'historique incluent :
- 20261213130000_populate_demo_data.sql
- 20261213131500_populate_cleanup_preserve_ledger.sql
- 20261213132000_populate_cleanup_retry_status.sql
- 20261213133000, 20261213134000, 20261213135000 (protections/alignements)
- 20261213143000, 20261213144000, 20261213144500, 20261213145500 (fournisseurs/achats/compteurs/alignements)
- 20261213150000, 20261213151500 (protections cleanup)
- migration checkout démo version distante 20261213144313 selon l'audit précédent.
Ne pas supposer que les timestamps distants sont identiques aux noms locaux ; vérifier supabase_migrations.schema_migrations et le contenu réel avant toute migration.

### Recette encore ouverte
- [ ] Vérifier le HEAD courant et les fichiers/migrations/RPC réellement présents.
- [ ] Exécuter Populate persistant sur une organisation de recette déjà existante et autorisée ; ne pas créer d'organisation fictive.
- [ ] Vérifier produits, prix, catégories, images, publication, disponibilité et stock dans Backoffice et storefront.
- [ ] Vérifier commandes actives/livrées, réservations, sorties et mouvements.
- [ ] Vérifier fournisseurs, bons d'achat, réceptions, coûts et soldes.
- [ ] Tester checkout démo uniquement sur boutique de recette non annoncée, puis vérifier commande, tracking, stock et audit.
- [ ] Nettoyer le lot et vérifier qu'aucun ledger immuable n'a été supprimé/modifié.
- [ ] Vérifier qu'une référence opérationnelle hors lot bloque le cleanup.
- [ ] Exécuter le même parcours sur navigateur, Windows Tauri et Android physique.
- [ ] Désactiver le checkout démo après recette.
- [ ] Traiter séparément les anciens lots DEMO-SCRAPE-* et les anciens seeds ; ne pas les confondre avec Populate.
- [ ] Ne pas ajouter ventes POS/retours/achats financiers par insertion directe ; réutiliser exclusivement les RPC métier atomiques.

**Règle de preuve :** un test rollback prouve le comportement dans la transaction, pas la persistance durable. Une CI verte ne prouve pas la recette UI ou physique.

## 5. Sécurité Owner et Supabase

### Éléments déjà implémentés et revalidés
- Helper `private.is_system_owner()` : validation JWT `sub`/`auth.uid()` + registre privé `private.system_owners` + compte Auth confirmé ; aucune adresse fixe.
- Ancien bootstrap désactivé ; RPC Owner-only ; AuthGate sans membership synthétique.
- Durcissement global des grants anon/authenticated et des default privileges du rôle postgres.
- 69/69 tables publiques avec RLS ; policies, fonctions SECURITY DEFINER et RPC storefront réauditées au niveau de la surface d'accès.
- Tests SQL négatifs, isolation A/B simulée, privilèges du ledger, surface anon et storefront exécutés sans exception.

### Actions restantes — ne pas les déclarer terminées sans preuve
- [ ] Sélectionner manuellement l'utilisateur Auth souhaité dans `private.system_owners`, puis valider une session Owner réelle.
- [ ] Tester accès multi-organisation Owner et attribution du premier Admin avec le vrai JWT.
- [ ] Exécuter une recette navigateur avec deux sessions réelles non-Owner, chacune sur son organisation, et vérifier les accès croisés.
- [ ] Revue sémantique des 43 RPC SECURITY DEFINER accessibles à authenticated : rôle, tenant, magasin/dépôt, transitions, champs mutables, idempotence, verrous et effets secondaires.
- [x] Revue SQL Storage/Realtime : policies de storage.objects scoping UUID + private.has_org_role ; 4 buckets privés, product-images public ; 11 tables de la publication Realtime avec RLS et aucun SELECT anon.
- [ ] Tester les téléchargements publics product-images, les URLs signées, les uploads et les subscriptions cross-tenant sur deux sessions réelles.
- [ ] Ne pas modifier les memberships propriétaires existants sans nécessité démontrée.

Les avertissements advisor sur l'exécution de SECURITY DEFINER par authenticated ne sont pas, à eux seuls, des vulnérabilités : ces RPC sont le canal d'écriture intentionnel. Leur sécurité dépend de la validation interne et des tests métier. Les deux fonctions SECURITY DEFINER exécutables par anon sont strictement les RPC de storefront publiques.

## 6. Migrations, données et sauvegardes

- [ ] Réconcilier versions/noms locaux et distants ; audit du 13/12 : 87 fichiers locaux contre 97 versions distantes, 81 timestamps locaux uniques, 6 timestamps dupliqués localement, 10 migrations distantes historiques sans source locale et 1 nom local sans correspondance distante exacte.
- [ ] **Ne pas exécuter supabase db push ni migration repair** avant la baseline : les six timestamps dupliqués sont 20261212193000, 20261212194500, 20261212195000, 20261212195500, 20261212200000 et 20261213150000. Certains noms distants incluent l'ancien timestamp dans le champ name ; le mapping contenu/version n'est pas encore certifié.
- [x] Les sept migrations de durcissement sécurité 20261213170721 à 20261213172216 sont présentes localement et leurs sept versions correspondantes sont enregistrées à distance.
- [ ] Reconstituer une baseline reproductible depuis une source autorisée (db pull/dump), avec checksums et documentation.
- [ ] Ne jamais fabriquer des migrations historiques vides, reset la production, lancer repair à l'aveugle ou renommer automatiquement des versions appliquées.
- [ ] Construire une base de test vierge et vérifier l'application complète.
- [ ] Définir rétention, chiffrement, RPO/RTO et accès sauvegardes.
- [ ] Tester restauration réelle dans un environnement isolé et vérifier contraintes, séquences, fonctions, policies et volumes.

## 7. Caisse, ventes, TVA et inventaire

### Caisse
- [ ] Vérifier disposition multi-paniers : liste paniers, catalogue/scanner, ticket et total clairement visibles.
- [ ] Vérifier suspension/reprise, isolation des paniers, autosave de chaque mutation et reprise après crash.
- [ ] Tester concurrence multi-caissiers, versioning, idempotence et finalisation atomique.
- [ ] Tester scanner HID Enter/Tab, buffer, caractères, double scan et focus après toutes les actions.
- [ ] Tester produits inconnus/inactifs/hors scope et états d'erreur.

### TVA et reporting
- [ ] Vérifier héritage organisation→catégorie→article, NULL=héritage, 0=exonération.
- [ ] Tester snapshots historiques, rôles, taux limites, décimales, remises et arrondis.
- [ ] Ne pas revendiquer de conformité fiscale algérienne sans validation compétente.
- [ ] Bénéfice uniquement si coût d'achat réel connu ; aucun fallback arbitraire.
- [ ] Distinguer stock disponible, commandes en cours et quantités achetées.
- [ ] Les commandes annulées/rejetées sont exclues des ventes ; commandes Web comptabilisées comme ventes uniquement après l'état métier approprié ; éviter double comptage POS/Web.

### Inventaire
- [ ] Vérifier transitions brouillon/en cours/soumis/validé/annulé et unicité session active selon règle métier.
- [ ] Tester concurrence vente/réception/comptage et verrous.
- [ ] Reconstituer les projections depuis le ledger sans modifier celui-ci.
- [ ] Finaliser rapport auditable, valorisation et clôture annuelle.

## 8. Modules métier et fonctionnalités restantes

Pour chaque module, établir et valider la chaîne : UI → domaine → repository → RPC/API transactionnelle → DB → RLS/RBAC → audit → tests.

- [ ] Fournisseurs : CRUD complet, contacts, permissions.
- [ ] Achats : création, validation, annulation contrôlée, historique.
- [ ] Réceptions : partielles/complètes, écarts et mouvements stock.
- [ ] Retours fournisseurs/avoirs.
- [ ] Clients : adresses, historique et confidentialité.
- [ ] Commandes Web : transitions, annulation, préparation et livraison.
- [ ] Livraison : zones, frais, affectation et preuve.
- [ ] COD : collecte, rapprochement, écarts et audit.
- [ ] Membres : invitations, rôles, suspension/révocation.
- [ ] Paramètres boutique et publication.
- [ ] Fusion d'organisations : prévisualisation seulement ; fusion atomique non implémentée.
- [ ] Notifications stock bas/rupture persistantes et temps réel.
- [ ] WhatsApp via API officielle uniquement, consentement, file d'envoi, retry et ACK fournisseur.

Masquer ou désactiver les actions non persistées. Ne jamais présenter un succès local React comme une opération terminée.

## 9. Runtime Windows, Android et LAN multipostes

### PostgreSQL local / Rust
- [ ] Service PostgreSQL Windows installé/supervisé, init/migrations et récupération.
- [ ] Superviseur Rust : health, sauvegarde/restauration, rotation, upgrade et crash recovery.
- [ ] API Axum LAN authentifiée, TLS ou sécurité équivalente documentée, RBAC, audit, rate limit.
- [ ] Identité appareil et secrets DPAPI/stockage OS ; aucun secret dans fichier d'identité.
- [ ] Clients Windows/Android reliés à l'API ; aucun SQL direct.
- [ ] Installation propre, upgrade, restauration, disque plein et perte Internet.

### Multipostes / synchronisation
- [ ] Identité stable cluster/poste et enrôlement.
- [ ] PIN de 10 chiffres demandé par l'utilisateur pour joindre un nouveau poste, avec expiration, rate limit, usage contrôlé et audit.
- [ ] Découverte mDNS/DNS-SD sans déduire l'autorité de la seule découverte.
- [ ] Autorité exclusive lease/epoch/fencing, split-brain et transfert contrôlé.
- [ ] Outbox transactionnelle + Inbox idempotente, curseurs, retry/backoff, tombstones.
- [ ] ACK uniquement après commit durable Supabase ou pair.
- [ ] Reprise après coupure LAN/Internet, crash, doublons, événements hors ordre et changement d'autorité.
- [ ] Aucun LWW pour finance/stock ; tests prouvant absence de double vente/mouvement/perte.

Le protocole complet n'est pas démontré comme livré au point de passation.

## 10. OAuth, distribution, performance et recette

- [ ] Google OAuth réel Windows/Android, PKCE/redirect, SHA-1, refresh, expiration, logout.
- [ ] Installation Windows vierge, upgrade, désinstallation sans perte de données.
- [ ] APK sur appareils Android physiques, caméra/scanner/réseau/permissions.
- [ ] CI complète Web, TypeScript/tests, Rust fmt/test, NSIS, Android et Pages sur un SHA unique.
- [ ] GitHub Release avec binaires, notes, limites connues et SHA-256.
- [ ] Profilage listes volumineuses, lazy loading, pagination, re-renders et subscriptions.
- [ ] RTL arabe, responsive desktop/tablette/mobile, focus/accessibilité et cleanup listeners/caméra.

## 11. Critères de clôture

Statuts autorisés :
- OPEN : non commencé ou backlog.
- IN_PROGRESS : travail actif, preuve partielle.
- BLOCKED_EXTERNAL : action externe indispensable identifiée ; automatisable déjà terminé.
- IMPLEMENTED_UNVERIFIED : code présent, recette/test manquant.
- TESTED : tests automatisés pertinents passés, recette externe éventuellement restante.
- DONE : critères complets prouvés, CI verte sur SHA, sécurité et persistance validées.

Pour chaque chantier, consigner : périmètre/fichiers/migrations, cause racine, changements, commandes de tests exactes, résultats, statut base distante, URL CI/SHA, recette externe, commit, risques et prochaine action unique.

## 12. Prochaine séquence d'exécution

1. Re-fetch main et contrôler CI/Pages sur le HEAD actuel.
2. Revalider le chantier Populate sur le code et la base, puis effectuer la recette persistante UI/storefront contrôlée.
3. Sélectionner manuellement l'Owner système dans `private.system_owners`, puis valider son JWT en session réelle.
4. Fermer les flux métier de vente, achats, réception, stock et commandes.
5. Terminer caisse/inventaire et tests de concurrence.
6. Construire PostgreSQL local/Rust puis LAN/synchronisation.
7. Recette physique OAuth/Windows/Android, sauvegarde/restauration et release.
8. Terminer fusion, notifications et WhatsApp.

## 13. Format du rapport de session

En français, fournir à chaque reprise :
1. changements réels et fichiers ;
2. commit SHA sur main ;
3. tests exacts et résultats ;
4. état CI/Pages sur ce SHA ;
5. tâches réellement terminées avec preuves ;
6. tâches ouvertes et blocages externes ;
7. prochaine action.

---

## Journal historique (instantanés datés — ne pas interpréter comme l'état courant)

### Mise à jour sécurité inventaire — 12/12/2026

- Audit Supabase : les clients ne disposaient pas d'INSERT/UPDATE/DELETE sur le ledger, mais des privilèges dangereux subsistaient, notamment TRUNCATE et TRIGGER sur plusieurs tables ; anon avait également DELETE/UPDATE/INSERT sur certaines tables. RLS ne protège pas contre TRUNCATE.
- Correction : migration `20261212205500_stock_ledger_client_privilege_hardening.sql` appliquée. Les rôles `anon` et `authenticated` n'ont plus que SELECT pour authenticated sur `stock_counts`, `stock_count_lines`, `stock_balances`, `stock_movements`; aucune écriture directe ou TRUNCATE/trigger client.
- Vérification SQL : assertions privilèges client et EXECUTE des quatre RPC passées ; données inchangées (0 sessions de comptage, 0 lignes, 7 mouvements lors du contrôle).
- Test de non-régression ajouté : `supabase/tests/stock_ledger_privileges.sql`.
- CI : run `49012364622` sur `59f9332` — typecheck/tests domaine/build web verts ; jobs Windows et Android encore en cours au dernier contrôle.
- Restent : exécuter tests métier stock-count sur fixture autorisé, couvrir concurrence/retry/variantes, valider UI sur données de test et vérifier CI complète après commits de migration/tests/docs.


### Preuve complémentaire inventaire — 12/12/2026

- Le test rollback `supabase/tests/stock_count_workflow.sql` a été exécuté sur Supabase sans exception. Les prérequis de fixture étaient présents (2 dépôts actifs, 6 produits trackés, 3 comptes confirmés dont 2 non membres pour chaque organisation testée). Après rollback : 0 comptage, 0 ligne, 7 mouvements ; aucun changement métier conservé.
- Le test `supabase/tests/stock_ledger_privileges.sql` a été renforcé pour contrôler les quatre tables contre INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER/REFERENCES pour anon/authenticated, interdire SELECT anon, conserver SELECT authenticated et EXECUTE sur les 4 RPC. Exécution Supabase sans exception.
- Dernier commit code/test : `4fb3550ae8ad72b2b62770d31b6d965a7b9b4d80`. CI/Pages déclenchées, en attente au dernier contrôle.
- Le code `pos_create_product` insère le mouvement initial via le ledger ; le trigger de verrouillage partagé bloque donc cette création pendant un comptage actif. Les mutations produit et vente qui écrivent dans le ledger sont couvertes par le même garde.


### Extension du test de workflow inventaire — 12/12/2026

- Le test rollback `supabase/tests/stock_count_workflow.sql` couvre maintenant aussi le replay idempotent du démarrage, le refus d'un second comptage actif, le refus de finaliser avec des lignes non comptées, le refus de modifier une ligne après finalisation et l'idempotence de l'annulation.
- Exécution sur Supabase : sans exception. Vérification post-rollback : 0 comptage, 0 ligne, 7 mouvements et 0 membership de test résiduel.
- Commit test : `17699c92f32b27fbb2b174baba895beae9ed1e13`. CI/Pages de ce commit en cours au dernier contrôle.


### Audit ACL SECURITY DEFINER — 12/12/2026

- Audit Supabase : 24 fonctions SECURITY DEFINER dans les schémas `public` et `private`. Les fonctions internes de trigger/propagation TVA avaient hérité de EXECUTE via PUBLIC.
- Correction appliquée : migration `20261212211000_security_definer_internal_function_acl.sql` ; retrait EXECUTE de PUBLIC, anon et authenticated pour 8 fonctions internes : guards Owner membership/owner_uid, guard stock pendant comptage, initialise balance, triggers TVA catégorie/organisation/produit et recompute TVA.
- Test `supabase/tests/security_definer_internal_acl.sql` exécuté sans exception. Vérification ACL : anon=false et authenticated=false pour les 8 fonctions. Les helpers `private.has_org_role` et `private.is_system_owner` restent exécutables par authenticated.
- Données vérifiées historiquement : memberships Owner organisationnels inchangés. L'affectation globale System Owner est maintenant distincte et manuelle via `private.system_owners` ; registre vide au dernier contrôle.
- Commits : migration `3f09aa34`, test corrigé `eb594e03`. CI et Pages du HEAD `eb594e03` déclenchées, encore pending au contrôle.


### Audit des policies RLS directes — 12/12/2026

- 199 policies RLS actives dans le schéma public. 166 expressions référencent `private.has_org_role`; 42 utilisent `has_store_access` ou `has_warehouse_access` (les catégories se recouvrent). 14 ne contiennent pas ces chaînes : la plupart sont des catalogues publics filtrés par produits actifs/publics ou des SELECT de stock utilisant `has_warehouse_access`.
- Policies Owner : les quatre policies `organization_members` passent par `has_org_role`, donc bénéficient du bypass Owner système tout en restant protégées par le trigger membership. `organizations.owner_uid` est protégé par trigger BEFORE UPDATE/DELETE ; seul le système Owner peut modifier owner_uid ou supprimer une organisation.
- Schémas : anon/authenticated n'ont pas CREATE sur public ; anon n'a pas USAGE sur private. Authenticated a USAGE sur private pour les helpers de policy mais ne peut pas exécuter les huit fonctions internes durcies.
- Exception non close : `keepalive_anon_all` autorise ALL avec qual/with_check true pour anon/authenticated et les grants sont larges ; trois lignes heartbeat présentes. L'appelant externe n'est pas dans le repo. Ne pas révoquer sans identifier ce contrat, mais maintenir comme risque à examiner.
- Tables onboarding/notifications/serial : aucune table publique correspondante n'existe actuellement (seulement `organization_members` et `member_store_scopes`). Le parcours demande d'accès n'est donc pas encore implémenté côté DB.


| 2026-12-12 | 3f09aa34 / eb594e03 / 2704ebeb / c342107 / 1ff98198 | Révocation ACL de 8 fonctions SECURITY DEFINER internes, test SQL, audit initial des policies RLS et registre onboarding | test ACL Supabase passé ; 199 policies triées ; CI du HEAD en attente |


### Audit Storage Supabase — 12/12/2026

- Buckets vérifiés : `documents`, `imports-exports`, `organization-assets`, `product-images`, `receipts`. Quatre privés ; `product-images` public pour l'affichage catalogue. Limites de taille et MIME configurées pour chaque bucket.
- Policies Storage consultées : accès privé organisé par UUID d'organisation dans le premier segment du chemin et helper `private.has_org_role`; suppression admin/manager selon bucket ; bucket images produit autorise upload manager/admin/owner. Aucune policy Storage anon trouvée.
- Aucun objet existant dans les cinq buckets lors du contrôle. Pas de changement de données.
- Reste : tests négatifs/positifs Storage avec JWT de deux organisations, validation du chemin traversant et du MIME réel ; audit des accès public produit-images et des URLs signées. Pas de défaut immédiat démontré par la lecture des policies.


### Onboarding pending et attribution du premier Admin — 12/12/2026

- Migrations appliquées : `20261212213000_membership_requests_multi_org_scope.sql`, `20261212214000_membership_request_and_notification_read_apis.sql`, `20261212215000_system_owner_initial_organization_admin_assignment.sql` (versions effectives consignées dans `supabase_migrations.schema_migrations`).
- Tests rollback passés : `supabase/tests/membership_request_workflow.sql` et extension de `supabase/tests/system_owner_security.sql`. Après rollback, 0 request, 0 notification, 2 memberships Owner clients inchangés, 1 audit row existante inchangée.
- UI : `MembershipRequestPanel` dans AuthGate ; `MembershipAdminPanel` dans l'onglet Équipe ; Owner système peut attribuer le premier Admin après création d'organisation.
- Le formulaire d'ajout/modification membre local React a été retiré : il n'était pas persistant et pouvait annoncer une réussite trompeuse. La gestion s'effectue désormais par demande approuvée ou par attribution Owner-only du premier Admin.
- La vérification globale Owner ne repose sur aucun e-mail. L'ancien helper basé sur un compte fixe a été supersédé par `20261213193000_system_owner_registry`.
- CI HEAD `e82e742` : Web/typecheck/tests domaine/build réussis ; Windows et Android en cours. Pages du même SHA déployées avec succès.
- Serial Supabase non implémenté : la décision antérieure confirme stockage serveur, mais pas le périmètre global/organisation ni le rôle exact (licence vs demande d'accès vs enrôlement appareil). Aucune hypothèse codée.


### P1 — Caisse multi-paniers et disposition de référence (12/12/2026)

**État : SPECIFIED — développement non commencé.** Les deux captures fournies le 12/12/2026 sont les références UX. Ne pas déclarer ce chantier livré avant implémentation et tests.

#### Disposition attendue
- [ ] Desktop/tablette paysage : colonne gauche dédiée à la liste des paniers et tickets, zone centrale catalogue/recherche/scan, colonne droite ticket actif et encaissement. Le total à payer doit rester très visible et le bouton payer immédiatement identifiable.
- [ ] Liste gauche avec sections/filtre « En cours », « Suspendus » et « Payés ». Chaque entrée affiche identifiant court, client, nombre d'articles, total et statut. Le panier sélectionné est clairement surligné.
- [ ] Sélectionner un panier ouvert/suspendu restaure intégralement son état et permet de poursuivre le client sans toucher aux autres paniers.
- [ ] Action « Nouveau panier » crée un ticket distinct ; changement de panier ne mélange pas articles, quantités, client, remise, moyen de paiement ou montant reçu.
- [ ] « Suspendre » conserve le ticket sans créer de vente ni mouvement de stock ; « Reprendre » le restaure ; « Abandonner » exige confirmation et audit si panier non vide.
- [ ] Après encaissement confirmé par le serveur, le panier quitte les paniers actifs et le ticket apparaît dans « Payés » à partir de la vente persistée. Ne jamais afficher un panier comme payé sur la seule base d'un état client.
- [ ] Les tickets payés sont immuables ; ouvrir un ticket payé affiche le reçu et les actions autorisées, jamais un panier modifiable.
- [ ] Conserver le focus du scanner HID après ajout d'article, changement de panier, suspension/reprise et suppression d'article, sans empêcher la saisie dans les champs client/remise.
- [ ] Responsive : desktop/tablette paysage en 3 zones ; tablette portrait/mobile avec liste des paniers via drawer/onglet dédié et ticket accessible sans perdre le catalogue. Éviter trois colonnes illisibles.

#### Persistance et intégrité (obligatoire)
- [ ] Concevoir des tickets brouillons persistés côté Supabase/PostgreSQL, scopés organisation + magasin + caisse/register + appareil/utilisateur selon le modèle existant. Ne pas utiliser localStorage/React comme source de vérité ; cache local éventuel uniquement après définition du protocole de sync.
- [ ] Statuts serveur explicites (au minimum open/parked/paid/cancelled), version optimiste, updated_at, created_by, device/register scope, audit et idempotency key. Les ventes payées restent dans le ledger des ventes et ne sont pas dupliquées comme drafts.
- [ ] RPC transactionnelles pour créer, modifier, suspendre, reprendre, abandonner et convertir un draft en vente ; validation serveur des articles/prix/remises/permissions/stock et verrouillage concurrent.
- [ ] Encaissement atomique et idempotent : une seule vente par draft, aucune perte de draft sur timeout/rejeu, aucun faux état « payé » avant confirmation. Préserver les ventes existantes.
- [ ] Définir le comportement si deux postes ouvrent le même draft : verrou/lease ou version conflict explicite, jamais écrasement silencieux.

#### Tests et critères de sortie
- [ ] Tests domaine : création multi-paniers, switch sans fuite d'état, remise/client/mode paiement isolés, suspension/reprise, annulation, ticket vide.
- [ ] Tests SQL/RLS : isolation inter-organisations, magasin/caisse/appareil, droits cashier/manager/admin, idempotence et concurrence.
- [ ] Tests intégration : encaissement réussi, timeout après commit, retry, double clic, perte réseau, redémarrage/reconnexion, stock insuffisant, suppression d'un draft.
- [ ] Tests UI desktop/tablette/mobile, clavier, scanner HID physique et caméra Android ; vérifier focus et navigation clavier.
- [ ] Vérifier accessibilité, virtualisation/lazy rendering si les listes grossissent, absence de re-render global coûteux lors d'un changement de panier.
- [ ] CI complète verte et preuve de recette. Mettre à jour registre et WORKLOG avec commits, migrations et résultats reproductibles.

Dépendances : auditer `PosView.tsx`, `finalizeSaleTransaction`, schéma register/sales et permissions avant de concevoir les drafts ; ne pas supposer que le panier React actuel est persistant.


### P1 — Drawer desktop par rôle + focus scanner HID (12/12/2026)

**État : INTÉGRÉ PARTIELLEMENT — tests CI requis.**
- [ ] Vérifier le drawer desktop avec les rôles guest/customer/cashier/courier/manager/admin/owner : rail latéral d'icônes et grille de cartes avec les seuls items déjà autorisés par le rôle. Aucun accès ne doit être ajouté par la seule UI.
- [ ] Vérifier les icônes par destination, les badges, états actifs, fermeture après navigation, clavier et responsive.
- [ ] Caisse desktop Web et EXE : champ scanner/recherche en majuscules, autoCapitalize=characters, autocorrect/spellcheck désactivés ; normalisation uppercase à la saisie.
- [ ] Le champ scanner reprend le focus au chargement, après les changements de panier et au retour de focus de la fenêtre. Ne pas voler le focus quand le caissier édite volontairement un autre champ de formulaire (client, remise, paiement).
- [ ] Tester un scanner HID physique en mode clavier (suffixe Enter), caractères alphanumériques, SKU sensibles à la casse, recherche manuelle, raccourcis et focus après clic sur boutons.
- [ ] Recette sur navigateur desktop et binaire Windows EXE/Tauri ; le comportement visuel du curseur souris n'est pas une preuve de focus clavier HID.


## 2026-12-12 — TVA : cohérence des versions et libellés de reporting

- Correction Supabase : la propagation du taux global/catégorie incrémente désormais `products.version` et actualise `updated_at` uniquement si le taux effectif hérité change.
- La suppression/restauration logique d'une catégorie déclenche également le recalcul des produits héritiers.
- Test SQL transactionnel : taux catégorie 500→700 bps, suppression logique puis héritage global, modification globale à 1800 bps ; versions attendues 1→2→3→4. Transaction annulée, aucun article de test conservé.
- Audit de `pos_finalize_sale_v1_internal` : la remise est allouée au prorata des lignes et la TVA est calculée sur le net après remise ; le taux est snapshoté par ligne. Aucun changement nécessaire sur ce calcul.
- Correction des libellés d'export/reporting pour ne plus afficher un taux fixe de 19 % dans un système de TVA hiérarchique.


## 2026-12-12 — Prévisualisation TVA de la caisse alignée sur le serveur

- Correction de `PosView` : la TVA affichée ne reste plus calculée sur le montant brut lorsque la vente comporte une remise.
- Répartition de la remise proportionnelle et déterministe par ID produit, avec répartition du reliquat identique au calcul SQL ; extraction de TVA incluse par taux article sur le montant net.
- Validation automatisée du commit en attente ; scénarios UI multi-taux et remise à tester.


## 2026-12-12 — Optimisation des index et policies RLS

- Suppression de l'index unique strictement redondant sur `stock_balances`, conservation de l'index d'identité NULLS NOT DISTINCT historique.
- Décomposition de la policy devices ALL en policies INSERT/UPDATE/DELETE admin ; SELECT reste géré par la policy scoped. Le finding Advisor « multiple permissive policies » a disparu.
- Ajout d'index de couverture des clés étrangères des paniers persistants (store, register, sale, session) et d'un index composite de recherche des paniers actifs par caisse/session.
- Advisors performance : plus de finding « unindexed foreign keys » sur ces relations, plus de duplicate index, plus de multiple permissive policies. Restent 5 findings auth_rls_initplan hors de ce lot et 135 index marqués inutilisés à analyser sans suppression aveugle.
- Les tables internes sans policy RLS restent sans accès direct client en raison des grants révoqués ; ne pas ouvrir ces tables pour faire disparaître un finding informatif.


## 2026-12-12 — Durcissement du trigger keepalive

- `public.keepalive_cap()` : search_path fixé à vide, objets entièrement qualifiés, EXECUTE retiré de PUBLIC/anon/authenticated.
- Vérification SQL : trigger toujours attaché à sa table ; les rôles anon/authenticated ne peuvent pas exécuter directement la fonction.


## 2026-12-12 — Espace personnel et demandes de changement de rôle

- Ajout du workflow SQL dédié `membership_role_change_requests` : demande par un membre actif, rôle Owner non attribuable, contrôle de rôle actuel à l'approbation, interdiction de l'auto-approbation, audit et notifications.
- UI « Mon compte » : memberships, rôle actuel, demande avec motif, historique, actualisation et déconnexion.
- UI équipe : validation/refus des changements de rôle par Owner/Admin.
- Vérifications SQL : fonctions SECURITY DEFINER, search_path vide, ACL anon refusée/authenticated accordée, RLS SELECT limitée demandeur/Admin/Owner ; aucune demande de test ni donnée métier créée.
- Limite de recette : seulement deux memberships Owner actifs dans la base, aucun membre staff non-Owner pour exécuter un scénario positif complet.

## 2026-12-12 — Audit du parcours e-commerce public

- La policy anon existe uniquement pour lire les produits publics actifs d'organisations actives. Les magasins et zones de livraison restent protégés des visiteurs.
- Le handler frontend de commande en ligne échoue volontairement en fail-closed et aucune RPC transactionnelle de création de commande n'est déployée.
- Le suivi actuel est un composant UI basé sur les données passées en props ; aucune timeline d'événements transporteur persistée n'a été identifiée dans le schéma audité.
- Le chantier e-commerce public est donc bloqué sur le backend d'exposition multi-boutique, création transactionnelle, compte client et événements de suivi. Aucun faux checkout ni tracking simulé ne doit être activé.


## 2026-12-12 — Storefront public, checkout COD et suivi interne

- Séparation des routes : répertoire public par défaut, catalogue `#/shop/:slug`, compte client `#/account`, espace professionnel `#/staff`. Le callback OAuth professionnel conserve sa destination.
- Ajout de RPC publiques limitées : liste des boutiques et lecture d'un storefront par slug, avec uniquement magasins actifs, produits explicitement publics et zones de livraison actives.
- Compte client sans membership d'organisation : lien e-mail Supabase ou Google OAuth ; historique accessible via RPC filtrée par l'UID authentifié.
- Checkout COD transactionnel : le serveur recalcule prix, TVA incluse, zone/frais de livraison, verrouille le stock, crée la commande/lignes/snapshots et écrit le mouvement de stock et la balance dans une transaction ; idempotence par mutation receipt.
- Annulation client avant prise en charge : restauration ledger/balance atomique, état et événement de suivi ; deuxième appel idempotent.
- Timeline persistée via `web_order_tracking_events` et trigger sur création/changement de statut ; publication Realtime.
- Backoffice : chargement des commandes Supabase, lignes et événements ; transitions serveur acceptée/préparation/prête expédition.
- Livraison : affectation contrôlée à un membre courier actif, transitions serveur de prise en charge à livraison/échec/retour. RLS limite les lignes et événements d'un courier aux commandes qui lui sont affectées ; AuthGate laisse entrer le courier sans exiger un accès global à un magasin.
- Tests SQL exécutés en transactions annulées : création/idempotence/stock insuffisant, annulation et restitution, transitions staff, cycle courier complet, et vérification que le courier ne voit qu'une commande affectée sur deux.
- Vérification ACL : toutes les RPC checkout/cancellation/transition/assign/delivery sont SECURITY DEFINER, search_path vide, anon refusé, authenticated autorisé. Public read RPC anon autorisées et limitées aux champs du catalogue.
- Limites restantes : recette OAuth et checkout avec vrais comptes, collecte COD persistante, retour/remboursement après dispatch, API DHL/UPS. Aucun tracking transporteur externe n'est revendiqué.

## 2026-12-12 — Validation CI e-commerce

- Web TypeScript/lint, tests domaine et build production : réussite sur HEAD `1cab0392a64ca399f426968fd3229f44b3f305c6`.
- GitHub Pages : déploiement réussi sur ce HEAD.
- Build Android : échec infrastructure Maven Central HTTP 429 (Too Many Requests) sur téléchargements de dépendances ; pas d'erreur TypeScript ou de compilation applicative observée dans ce job. Relancer le job après fin du workflow.
- Build Windows Rust : tests unitaires encore en cours lors de la mise à jour du journal.


## 2026-12-12 — Architecture commerciale multi-clients

- Ajout de `docs/ARCHITECTURE_MULTI_CLIENTS.md` : cible hybride avec serveur local indépendant par client, Control Plane éditeur, isolation cloud, licences/abonnements, personnalisations séparées, migration sans perte et roadmap.
- Décision proposée : projet Supabase métier dédié par client au démarrage ; aucune mutualisation avant audit RLS/API/Storage/Realtime et tests d'isolation A/B.
- Ce document est une cible d'évolution, pas une preuve d'implémentation. Aucun changement de schéma métier ni migration de données de production n'a été effectué par ce commit.
- Prochaine action : auditer les schémas distants et locaux réels, établir la matrice table/ressource → propriétaire → tenant scope → droits, puis ajouter des tests d'isolation inter-organisations.
- Commit du document : `b5bc6a624173cf70d684290e8347aa302ac67367`.


## 2026-12-12 — Audit de sécurité multi-tenant et grants

- État public : 68 tables physiques, RLS actif partout, 205 policies, 0 table sans RLS.
- 4 tables sans organization_id classées comme racine ou système ; 5 tables RLS sans policy identifiées comme infrastructure/RPC, sans grants directs actifs.
- Aucun SECURITY DEFINER public sans configuration search_path ; CREATE sur public/private refusé à anon/authenticated.
- Durcissement des commandes web : anon supprimé ; authenticated SELECT seulement pour web_orders, web_order_lines, web_order_tracking_events ; toutes les écritures via RPC.
- Durcissement du storefront : anon ne lit plus stores, delivery_zones, customers, customer_addresses ; les RPC publiques n'exposent plus téléphone/e-mail internes ni barcode.
- Vérification post-durcissement : RPC checkout fonctionne encore sous authenticated ; les privilèges directs INSERT/UPDATE sont refusés.
- Exception conservée : keepalive_pings possède une policy ALL anon/authenticated et trois pings actifs ; ne pas casser le caller sans l'identifier.
- Test courier inter-scope : le courier sans store scope ne lit que la commande explicitement affectée, sa ligne et son événement.


## 2026-12-12 — Réconciliation de l'historique Supabase

- `mcp__Supabase__list_migrations` confirme 51 migrations distantes ; le dépôt contient 41 fichiers SQL locaux.
- Les versions/noms distants ne correspondent pas systématiquement aux préfixes/identifiants locaux ; les migrations historiques de base sont partiellement absentes ou sous des libellés différents.
- Les migrations storefront, checkout, suivi, courier et durcissement des grants apparaissent bien dans la liste distante.
- Aucun insert/repair manuel de `supabase_migrations.schema_migrations` n'a été effectué. `db push`, `migration repair` et `db reset` restent interdits jusqu'à réconciliation complète de la baseline.


## 2026-12-12 — Test RLS inter-tenant A/B

- Test SQL avec deux UUID Owner distincts déjà présents dans deux organisations : chaque compte ne voit que ses magasins, mouvements de stock et memberships ; accès croisé nul.
- Test complémentaire avec commande, ligne et événement synthétiques dans le tenant B : Owner A voit 0/0/0, Owner B voit 1/1/1.
- Toutes les insertions de test et requêtes ont été exécutées dans des transactions rollbackées ; aucune donnée durable créée.
- Limite : claims `sub` simulés en SQL, pas deux sessions navigateur réelles ni deux comptes non-Owner.


## 2026-12-12 — Garde de clôture caisse avec paniers non terminés

- Défaut identifié : pos_close_register_session fermait une session même si des drafts open ou parked y étaient attachés ; ces paniers devenaient impossibles à reprendre puisque pos_save_cart_draft exige une session ouverte.
- Migration 20261212223000_prevent_closing_register_with_unfinished_carts.sql appliquée : la clôture refuse toute session contenant des drafts actifs/suspendus ; l'erreur indique de les reprendre/encaisser ou annuler.
- La fonction de transition refuse maintenant de réouvrir un draft si la session correspondante est fermée.
- Le verrou FOR UPDATE sur la session est partagé par la sauvegarde draft et la clôture : la vérification ne peut pas être contournée par une course save/close.
- Test supabase/tests/register_unfinished_cart_guard.sql : deux drafts synthétiques (open + parked), fermeture refusée, annulation, fermeture autorisée ; exécution SQL sans exception, rollback intégral.
- Le frontend multi-paniers reste à intégrer ; les RPC backend de base existent déjà (pos_list_cart_drafts, pos_save_cart_draft, pos_transition_cart_draft).


## 2026-12-12 — Audit d'opérabilité e-commerce publique

- Inspection du routeur React : la racine publique et `#/shop/{slug}` ne passent pas par AuthGate ; compte client dédié ; espace staff protégé.
- Inspection du code et des RPC : catalogue public filtré, publication explicite Owner/Admin, checkout authentifié COD, annulation transactionnelle, timeline et workflow courier.
- Vérification Supabase active : `pos_list_public_storefronts()` retourne un tableau vide. Deux organisations actives ont `public_storefront_enabled=false`, un magasin et une zone chacune, mais zéro produit public/actif/non-démo.
- Conclusion : le site est accessible en tant qu'application, mais aucun client public ne peut actuellement trouver une boutique ni passer une commande. Ne pas publier artificiellement ni créer des produits de démonstration pour faire apparaître une boutique.
- Limites commerciales : COD et suivi interne uniquement ; collecte/rapprochement COD et intégration transporteur DHL/UPS non réalisés.
- CI : Web et Windows ont réussi sur le HEAD examiné. Android a échoué à cause de HTTP 429 Maven Central (dépendances externes), pas d'une erreur de compilation démontrée ; job Android relancé seul.


## 2026-12-12 — Vérification de reprise HEAD et CI complète

- HEAD vérifié sur `main` : `7e94dfc5d4e7f75a6eb2b582ffe7de8aadb100d5`.
- CI `49026740875` : succès. Web : typecheck, tests domaine, build production ; Android : APK debug ; Windows : cargo fmt, tests Rust, build NSIS. Tous les jobs sont terminés avec succès.
- Pages `49026740893` : succès sur le même SHA.
- Audit e-commerce : route publique accessible, mais aucun storefront public publié et aucun produit public actif non-démo éligible ; pas de commande client publique réalisable dans l'état actuel. COD/suivi interne seulement ; intégration transporteur DHL/UPS et rapprochement COD restent absents.
- Audit caisse : la protection backend empêche la clôture avec des drafts open/parked, mais le frontend multi-paniers n'est pas livré. Le panier e-commerce en état React ne doit pas être confondu avec des drafts caisse persistants.
- Suite : intégrer les RPC cart drafts dans l'interface caisse, tester sauvegarde/reprise/transition/fermeture, sans fusionner avec le panier storefront ; poursuivre ensuite la matrice de persistance des modules et l'audit de sécurité restant.


### Reprise vérifiée — 12/12/2026 : identité client e-commerce vs personnel

HEAD vérifié : `af9fd898d55ae66adfc10bc404875c3bb7ef1c29` sur `main`. CI `49036024518` = success ; GitHub Pages `49036024600` = success. Ces résultats valident le pipeline, pas les recettes métier externes.

**Règle métier P0 explicitement confirmée par le propriétaire du produit : deux catégories d'identité, deux surfaces d'accès.**

1. **Client e-commerce (customer)** : personne externe qui utilise uniquement le site public pour consulter les boutiques/produits publiés, créer son compte, commander, payer, consulter son historique et suivre ses livraisons. Aucun accès au POS, backoffice, gestion de stock, administration ou données d'une organisation.
2. **Personnel d'établissement (organization member / staff)** : employé d'une organisation, rattaché à un ou plusieurs magasins/dépôts selon le modèle. Ses rôles (cashier, stock, manager, admin, owner, courier, etc.) et permissions gouvernent l'accès aux modules internes POS.
3. Supabase Auth peut fournir une identité technique commune si nécessaire, mais les profils, relations métier, guards, APIs et policies restent distincts. Un utilisateur peut cumuler les deux contextes, sans héritage automatique de privilèges entre eux.
4. Ne jamais créer le rôle `customer` dans `organization_members`. L'identité customer ne crée aucun membership et ne peut pas s'auto-attribuer un rôle interne.
5. Les autorisations sont vérifiées côté serveur/RLS ; les guards frontend ne sont qu'une protection UX. Les commandes client sont isolées par identité et n'exposent que les données autorisées.

**Travaux P0 à exécuter après audit du schéma (aucune migration prématurée) :**
- [ ] Cartographier les tables et relations existantes : `auth.users`, profils, customers, `organization_members`, commandes, storefronts, adresses, sessions et toutes les policies/RPC associées.
- [ ] Choisir/réutiliser le profil client existant ou ajouter un profil customer sans dupliquer inutilement les identités Auth.
- [ ] Séparer les guards/routes publiques e-commerce et routes staff POS ; une personne sans membership doit pouvoir utiliser le storefront public sans pouvoir entrer dans l'app interne.
- [ ] Séparer les requêtes et mutations customer/staff, y compris les contextes de session et les contrôles d'accès.
- [ ] Tester les matrices customer seul, staff seul, customer + staff, utilisateur non authentifié, membership suspendu, rôle insuffisant et accès cross-tenant.
- [ ] Prouver par tests RLS qu'un customer ne peut lire/modifier que ses propres commandes/adresses et ne peut accéder à aucune donnée interne ; prouver qu'un staff ne voit que les organisations/magasins autorisés.
- [ ] Vérifier qu'aucune route ou action frontend ne permet l'élévation de privilèges ; auditer les RPC SECURITY DEFINER correspondantes.

**Autres constats ouverts confirmés par le registre et l'audit du code :**
- Le checkout e-commerce reste fail-closed : `handlePlaceWebOrder` signale que la RPC transactionnelle n'est pas déployée ; aucune commande ne doit être annoncée comme créée.
- Le storefront public n'a actuellement aucune boutique publiée éligible (audit précédent : RPC storefront vide, boutiques désactivées et aucun produit public actif non-démo).
- `src/App.tsx` conserve un panier React pour le storefront ; il ne prouve pas une persistance serveur du panier ni une commande transactionnelle.
- Les RPC de drafts caisse existent, mais leur intégration UI multi-paniers et les tests de bout en bout restent ouverts.
- Le registre conserve également des tâches ouvertes pour Owner système, scanner/focus, TVA, inventaire, onboarding, PostgreSQL local/API Rust, multipostes LAN/réplication, OAuth/installateurs, sécurité/RLS/migrations, notifications, releases et performance.

Ne pas cocher ces tâches comme terminées avant preuve par code, tests et CI. La recette Owner réel et les essais matériels/comptes restent des dépendances externes ; poursuivre tous les tests automatisables.

### P1 — Import autonome de produits de démonstration depuis Internet (13/12/2026)

**État : EN COURS — audit GitHub/Supabase effectué ; six produits démo préexistants (3 dans Plomberie, 3 dans POS) étaient publics malgré leur marqueur `is_demo=true`. Les six ont été dépubliés et la vérification confirme zéro produit démo public. Aucun nouvel import Internet exécuté.**

- [ ] Implémenter le module optionnel `src/dev/demo-product-import/`, activé uniquement par flag explicite en développement/staging et absent du build production par défaut.
- [ ] Ajouter un bouton d'import avec aperçu, progression, limite de volume, lot unique et bouton de nettoyage ciblant exclusivement les produits portant `metadata.demo_import=true` et le `demo_batch_id` courant.
- [ ] Fournisseurs : plomberie uniquement. Source candidate prioritaire : catalogue public CAD Algérie (23 fiches plomberie ; marques BORSAN, CONFORT, TDM BRASS). MBB Algérie et Energical sont des sources complémentaires à auditer. Aucun scraping alimentaire/généraliste. Les droits de réutilisation des images et les conditions d'extraction en masse doivent être confirmés avant téléchargement/républication.
- [ ] Utiliser uniquement `products.is_demo` et `products.metadata` déjà existants ; ne créer aucun magasin, dépôt, caisse, catégorie, fournisseur, client ou commande fictifs.
- [ ] Ne pas réutiliser `seed_demo_catalog` / `seed-demo-data` : l'audit du 13/12/2026 confirme que ce seeder crée aussi magasin, dépôt, caisse, catégories et zone de livraison, contrairement au besoin.
- [ ] Auditer les FK produits (ventes, commandes, retours, mouvements) et concevoir un nettoyage transactionnel qui protège les fiches déjà référencées par des documents immuables.
- [ ] Écrire les tests de mapping, doublons, idempotence, RLS/RBAC, isolation inter-organisation, nettoyage du seul lot et absence d'exposition storefront.
- [ ] Vérifier qu'un build sans flag ne contient aucun accès au module ni bouton, puis exécuter toute la CI Web/Android/Windows.
- [ ] Préparer un script de désinstallation ciblé des seules fonctions SQL/Edge propres au module ; ne jamais supprimer des migrations historiques déjà appliquées ni des données sans nettoyage explicite.
- [x] Audit du projet Supabase `mevzxtxsctuxmogywwyw` : six produits de démonstration plomberie préexistants, trois par organisation (`Plomberie` et `POS`), tous marqués `is_demo=true` et `metadata.demo=true`.
- [x] Correction de visibilité : `is_public=false` appliqué aux six seules fiches correspondant simultanément à `is_demo=true`, `metadata.demo=true` et SKU `DEMO-%`. Vérification post-écriture : zéro produit démo public dans les deux organisations. Aucune suppression ni modification de stock/vente/commande.
- [ ] Implémenter une RPC/Edge Function dédiée ; ne pas réutiliser `pos_create_product` (exige store/warehouse et ne positionne pas `is_demo`) ni `seed_demo_catalog`.
- [ ] Les images de CAD/MBB/Energical restent exclues du téléchargement/ré-hébergement tant que les droits de réutilisation ne sont pas confirmés.


Spécification : `docs/DEMO_PRODUCT_IMPORT.md`. Le schéma réel contient déjà `products.is_demo` et `products.metadata`; aucun nouveau champ métier n'est requis. `pos_create_product` n'est pas adapté tel quel car il exige un magasin/dépôt et ne marque pas `is_demo`. Le nettoyage devra vérifier les FK NO ACTION vers variantes, codes-barres, prix, images, achats, ventes, paniers, commandes et stock. CAD Algérie publie 23 fiches plomberie ; les données techniques peuvent être utilisées comme source de découverte, mais les droits d'extraction en masse et de réutilisation des images ne sont pas établis. MBB et Energical sont des sources complémentaires, sous réserve de leurs conditions. Les prix absents seront synthétiques et explicitement marqués ; aucun GTIN ou SKU fabricant ne sera inventé.



## 2026-12-13 — Durcissement organisations publiques et isolation tenant

- Audit ciblé : la policy anon `organizations_public_catalog` existait encore sur `public.organizations`, alors que le rôle anon n'avait déjà aucun privilège SELECT direct. Le chemin était actuellement inerte, mais représentait une surface d'exposition future si un GRANT était réintroduit.
- Migration `20261212231042_harden_organization_public_access.sql` commitée sur `main` et appliquée au projet Supabase distant : REVOKE ALL à `PUBLIC, anon`, DROP POLICY anon obsolète. Les droits SELECT authenticated et les deux RPC publiques storefront sont préservés.
- Test `supabase/tests/tenant_isolation.sql` commitée et exécutée via Supabase distant. Transaction rollback intégrale ; deux comptes Auth confirmés/Owners dans deux organisations : chaque compte voit son organisation, magasin, membership et produits ; aucune donnée de l'autre tenant dans les tables scopées testées. Anon ne peut pas lire directement organizations, mais peut encore appeler les deux RPC storefront publiques.
- Vérification post-migration : 68 tables public / 68 avec RLS ; 204 policies ; anon SELECT organizations=false ; authenticated SELECT=true ; storefront RPC anon EXECUTE=true.
- CI du commit final à vérifier. Recette avec deux sessions navigateur et comptes non-Owner reste ouverte. La baseline des migrations distantes/locales n'est pas encore reproductible ; aucune réparation historique n'a été faite.


## 2026-12-13 — Intégration multi-panier persistante et vente atomique

- Pipeline du HEAD précédent `8af12cda81fe67b3e6b7cb9a62160df3c4e1e338` : CI Web/TypeScript/tests/builds, APK Android, tests Rust et installateur Windows NSIS = succès ; Pages = succès.
- Implémentation backend sur Supabase : idempotence client des créations de drafts, hash immuable du payload initial, rejet des collisions, contrôle de version et verrouillage de session.
- Ajout de la conversion atomique draft→vente dans `pos_finalize_sale`. Le draft doit appartenir au créateur et au magasin/caisse/session de la requête ; la liste des articles, la remise, le mode de paiement, le montant reçu et le client doivent correspondre. La vente et le passage du draft à `completed` sont dans la même transaction.
- Le rejeu après timeout retrouve la vente existante et le draft déjà complété. Le contrôle du créateur et du scope s'applique également au rejeu.
- Tests distants rollback-only exécutés et réussis :
  - création idempotente répétée → même ID ;
  - même clé avec payload différent → collision ;
  - édition du draft puis replay de la création → même draft, version courante ;
  - finalisation vente → draft non rééditable ;
  - replay de vente → même sale ID.
- UI `PosView` : brouillons visibles, suspension, nouveau ticket, reprise, abandon, sauvegarde avant checkout et transmission draft ID/version à la RPC de vente. Types RPC mis à jour.
- Migrations locales ajoutées pour les quatre versions distantes listées dans `REMAINING_WORK.md`. Baseline actuelle : 59 migrations distantes / 49 fichiers locaux ; les dix sources historiques restantes sont identifiées mais non reconstituées.
- CI et Pages du HEAD courant après ces changements doivent être relues après le commit documentaire ; les runs précédents ont été annulés par les pushes successifs. Aucun état vert ne doit être déduit des runs précédents.
- Limite explicite : la sauvegarde d'un draft intervient à la suspension, au changement de ticket et avant checkout. L'autosave de chaque modification et la recette multi-postes restent ouvertes ; une édition non encore sauvegardée peut être perdue lors d'un arrêt brutal.


## 2026-12-13 — Checkout e-commerce : jeton privé et état réel de publication

- Application distante de `20261212235209_web_order_private_tracking_token` : le checkout exige un jeton de suivi long, stocke uniquement son SHA-256 dans `web_orders`, renvoie le jeton à la confirmation et protège le replay avec la même clé et le même jeton. Le reçu d'idempotence ne contient pas le jeton brut.
- Intégration du jeton à `PublicStorefrontPage` avec clé idempotente et jeton conservés lors des retries ; ajout du test SQL rollback-only `web_order_private_tracking_token.sql`.
- Checkout interne `StorefrontView` rendu asynchrone via `pos_create_web_order`. Retrait magasin non proposé dans ce flux tant que le backend ne l'implémente pas.
- CI du commit intermédiaire `4344c7a` a identifié un défaut TypeScript sur `setFulfillmentMode`; corrigé sur `cbf4e66`. Le pipeline du nouveau HEAD reste à confirmer.
- Audit de publication : deux organisations actives, deux magasins actifs, zéro produit actif éligible, zéro storefront public activé. Aucun checkout réel ne peut être validé sans configuration commerciale réelle. Le test de bout en bout n'a pas été exécuté ; il n'a pas été remplacé par des données fictives.
- Migration baseline : 61 versions distantes et 51 fichiers locaux ; dix sources historiques absentes déjà identifiées et différences de nommage additionnelles. Aucune migration repair/reset/db push exécutée.


## Contrôle final de cette reprise — 13/12/2026

- Le HEAD avant cette note est `4e1862c16a7798e2be7ed69317a28e5e89f5e0c2`; la CI lancée sur `cbf4e66` a été annulée par les commits de documentation successifs. Un nouveau run doit être attendu après ce commit.
- Audit Supabase après migration : `authenticated` peut exécuter `pos_create_web_order(jsonb)`, `anon` ne le peut pas ; la colonne `tracking_token_hash` existe ; la fonction utilise cette empreinte et renvoie le jeton à l'appelant.
- Le test checkout rollback-only n'a pas pu être exécuté : le projet distant ne contient aucune organisation publiquement activée ni aucun produit actif éligible. Cette limite est un résultat d'audit, pas un test réussi.
- Pages build du run `49042829854` a réussi, mais son déploiement était encore en cours au dernier contrôle ; ce run ne correspond pas au HEAD final.


## 2026-12-13 — Reprise multi-panier, sécurité client/staff et CI

- Vérification du run CI `49042914977` : Web/typecheck/tests/build, Windows Rust tests + NSIS, Android APK debug et Pages sont tous verts sur `435f6a10`.
- Réexécution des tests SQL rollback multi-panier, idempotence et finalisation atomique : succès.
- Le test de clôture caisse a révélé une fixture codée en dur vers une session historique fermée. Remplacement par une fixture dynamique basée sur un Owner/Admin et une session ouverte ; le test corrigé passe sur le projet cible. Commit : `05c55181453e0ecc45a819462843687b75ace980`.
- Audit du routage : storefront et compte client hors AuthGate ; espace personnel POS derrière AuthGate et membership staff. `customer` n'est pas un rôle staff.
- Audit Supabase : aucune donnée customer/commande réelle à date ; RPC client protégées pour les utilisateurs authentifiés et scoping par identité. La recette réelle demeure bloquée par l'absence de comptes/commandes et de boutique publiée.
- CI/Pages du commit correctif : `49044019241` / `49044019195`, en cours au moment du relevé.
- Aucun binaire de production signé ni version taguée n'étant disponible, aucun artefact debug n'a été publié comme Release.


## 2026-12-13 — Audit RLS / privilèges

- Application de `20261213001257_optimize_rls_identity_lookups` sur le projet Supabase POS et miroir du fichier SQL dans `supabase/migrations` avec le timestamp exact renvoyé par Supabase.
- Policies réécrites : demande de changement de rôle, lecture des lignes de commande web et lecture des événements de tracking. Test d'isolation SQL rollback exécuté sans exception.
- Les cinq tables sans policy RLS ont été vérifiées comme server-only : aucun SELECT/INSERT anon/authenticated, accès service_role seulement.
- Aucune fonction SECURITY DEFINER n'est exécutable par anon hors les deux RPC publiques storefront intentionnelles. Les 37 fonctions authentifiées restent autorisées car les appels sont requis par les workflows et doivent être vérifiés individuellement, sans révocation globale.
- Advisors signalent toujours 8 politiques auth_rls_initplan malgré les changements ciblés ; ce point reste ouvert, sans prétendre à un gain mesuré. Aucun index n'a été supprimé sur la base de compteurs d'utilisation sans trafic réel.


## 2026-12-13 — Synchronisation `forslog/POS` (`3fe051b8`) & suite chantiers locaux

- Synchronisation complète des migrations `20261213080835`, `20261213081041`, `20261213081302`, `20261213081852`, du workflow `.github/workflows/ci.yml` et ajout de `.github/workflows/demo-catalog-scrape.yml`.
- **Chantier Demo-Scraper / Demo-Import** :
  - `scripts/scrape-demo-products.mjs` : exclusion `<nav>`/`<footer>` avant extraction des specs, URLs datées MBB `/YYYY/MM/*.html`, pagination bornée multi-pages (`extractPaginationLinks`) et couverture unitaire complète (`npm test`).
  - Preuve réseau réelle CAD Algérie : **23/23** fiches extraites (`0` erreur, `missingImage: 0`, `missingDesc: 0`). Energical répond HTTP 403 (WAF) et MBB échoue (`fetch failed`) depuis cet environnement conteneurisé.
  - Ajout de la migration `20261213090000_demo_product_batch_cleanup.sql` (`pos_cleanup_demo_products` / `private.pos_cleanup_demo_products_internal`), du test SQL `supabase/tests/demo_product_import.sql`, du typage RPC dans `src/lib/database.types.ts` et du nettoyage par lot dans `DemoProductImportPanel.tsx`.
- **Caisse POS, Inventaire & Backoffice** :
  - `PosView` / `ZReportModal` : ventilation TVA multi-taux (`computeInclusiveVatBreakdown`), autosave sérialisé des brouillons, scan HID `Enter`/`Tab` + anti-rebond 120 ms.
  - `StockCountPanel` : scan code-barres/SKU pour sauter à la ligne, édition `count_note` envoyée à `pos_record_stock_count_line` et export CSV BOM.
  - `BackofficeView`, `RoleBottomBar` et `App.tsx` : exposition des onglets persistés `orders`, `team`, `store_config`, suppression de tous les `window.alert`/`window.confirm` au profit de bannières/confirmations inline, et maintien en lecture seule des sous-modules non persistés.
- **Blocage externe constaté** : ce sandbox ne dispose ni de `.env` ni de session CLI Supabase authentifiée ; l'application distante de `20261213090000_demo_product_batch_cleanup.sql`, l'exécution de `supabase/tests/demo_product_import.sql` et le peuplement effectif de `mevzxtxsctuxmogywwyw` doivent être lancés depuis un environnement connecté à Supabase.


## 2026-12-13 — E-commerce (stock, en cours, acheté), Dashboard rentabilité & Règles métier MD

- **Règles métier & suggestions enregistrées** : ajout des sections `4.4` (règles métier obligatoires e-commerce / rentabilité / sécurité `anon`) et `5 bis` (7 chantiers d'évolution prioritaires) dans `md/AI_CONTINUATION_MASTER_PLAN.md` et mise à jour de `docs/REMAINING_WORK.md`.
- **SQL & Sécurité vitrine (`20261213100000_public_storefront_product_metrics.sql` + `supabase/tests/public_storefront_metrics.sql`)** : enrichissement de `pos_get_public_storefront(p_slug)` avec `available_stock`, `stock_by_store`, `active_order_qty`, `purchased_qty`, `track_stock` et `allow_negative_stock`, sans exposition des coûts d'achat ni données personnelles. À pousser sur `mevzxtxsctuxmogywwyw` hors sandbox.
- **Domaine & Tests (`src/domain/reports.ts`, `src/domain/rules.test.ts`)** : implémentation et validation unitaire de `computeStorefrontProductStats` et `computeProductDemandProfitAnalytics`.
- **Interfaces (`PublicStorefrontPage.tsx`, `StorefrontView.tsx`, `BackofficeView.tsx`, `App.tsx`)** : affichage par produit du stock disponible, des commandes en cours et du total acheté (avec blocage panier en rupture), tableau triable fréquence/achats/CA HT/bénéfice par article et recommandations priorisées d'augmentation pré-remplissant le réapprovisionnement ou l'édition tarifaire.
- **Tutoriel nouveaux utilisateurs (`OnboardingTutorialModal.tsx`, `docs/GUIDE_NOUVEAUX_UTILISATEURS.md`)** : ajout d’un guide interactif en 5 parcours par profil (Client e-commerce, Nouveau membre, Caisse POS, Back-office & Profit, Livreur COD) branché sur `PublicStorefrontPage`, `AuthGate` et `App`.




## 2026-12-13 — Scrape CAD, import réel, migrations, sécurité et dashboard

- Re-fetch du dépôt `forslog/POS` sur `main`. HEAD code audité avant les mises à jour documentaires : `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b`.
- Workflow `.github/workflows/demo-catalog-scrape.yml` ajusté pour exécuter la découverte jusqu'à 100 fiches par source, avec délai 500 ms, artefacts JSON et sortie compacte pour transfert. Commit `336f9e8a669493487ced4316cb80f6066c9c7edd`.
- Run scraper GitHub Actions `49088105491` : CAD Algérie = 23 fiches découvertes, 23 parsées, 0 échec. MBB = `fetch failed`, aucun fichier de données. Energical était encore en cours au dernier contrôle ; une tentative antérieure depuis le conteneur avait reçu HTTP 403/WAF. Aucune protection réseau n'a été contournée.
- Import distant réel par RPC `pos_import_demo_products` dans l'organisation Plomberie (`dc233370-8176-41cb-9b09-ff23a21bc8b0`) : lot `demo-import:20261213-cad-23-v1`, 23 créés, 0 ignoré. Organisation POS distincte non modifiée.
- Vérification post-import : 23 produits `DEMO-SCRAPE-*`, tous `is_demo=true`, `is_active=false`, `is_public=false`, prix de vente et coût à 0, aucun mouvement de stock. Les URLs images sont conservées comme métadonnées seulement ; pas de réhébergement et droits de réutilisation non confirmés.
- Application distante des migrations de nettoyage, métriques storefront et ACL anon ; versions renvoyées par Supabase : `20261213083703`, `20261213083704`, `20261213083738`. Les noms de fichiers locaux ont été réalignés sur les versions réellement appliquées.
- Le test SQL import a révélé une erreur syntaxique autour d'un `CASE` dans le test de comptage de cleanup. Correction commit `206a2550718b28ae127bfa93fcb66256cbd4e401`, puis `supabase/tests/demo_product_import.sql` exécuté sans exception (transaction rollback-only).
- Le test SQL storefront a révélé un privilège direct `anon SELECT` sur `public.sale_lines`. Révocation de tous les privilèges anon commit `49e424b3ad58b0a9eb33bf72e2d30253bb5cc105`, migration appliquée. Le test `supabase/tests/public_storefront_metrics.sql` passe ensuite ; ses assertions payload sont cependant sautées faute de boutique publique activée. Vérification ACL : anon ne peut pas SELECT `stock_balances`, `sale_lines`, `web_orders`.
- Audit logique du dashboard : les commandes web non livrées étaient comptées comme achats et bénéfices réalisés. Correction pour les conserver dans la fréquence de demande seulement, et ne comptabiliser unités/CA/COGS/bénéfice qu'après livraison/achèvement : commit `579d6747b2f2a42878c7b97fd170b7278294b499`.
- Audit du coût d'achat : le fallback arbitraire de 70 % du prix de vente pouvait inventer un bénéfice. Les articles sans coût d'achat renseigné sont désormais signalés et exclus du bénéfice calculé et des recommandations de rentabilité ; tests étendus. Commits `53638de2fb6058ecc6e3b202d1de949e065c5a43`, `0cd804375d8229e590a0c9c75ae7f0df2911ef2b`, UI `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b`.
- CI run `49088348688` et Pages run `49088348721` sur le commit `f36216b` étaient en cours au dernier contrôle. Ne pas annoncer de validation finale avant les conclusions.
- Mise à jour de la source de vérité inter-IA `md/AI_CONTINUATION_MASTER_PLAN.md`, du registre `docs/REMAINING_WORK.md` et du présent journal. Les tâches de variants, droits, Energical/MBB, recette vitrine, Owner, achats, LAN, OAuth et Release restent ouvertes.



## 2026-12-13 — Test d'intégration SQL complet des métriques vitrine

- Extension de `supabase/tests/public_storefront_metrics.sql` : fixture rollback-only avec une organisation/magasin/entrepôt/zone existants, un produit public temporaire non-démo, un solde de 12 unités dont 3 réservées, une commande ouverte de 4 unités, une commande livrée de 2 unités et une vente POS de 3 unités.
- Assertions réelles sur la RPC publique exécutée avec le rôle `anon` : `available_stock=9`, `stock_by_store=9`, `active_order_qty=4`, `purchased_qty=5` (3 POS + 2 livrées), aucune donnée personnelle ni coût d'achat.
- Test exécuté sur Supabase distant `mevzxtxsctuxmogywwyw` sans exception ; `ROLLBACK` garantit qu'aucune organisation, boutique, produit, commande, vente ou stock fixture ne persiste.
- Commit du test : `16ff425b2b1f270165995d81689274721825c174`.
- La boutique publique réelle reste désactivée ; le test ne change aucun réglage commercial persistant.


## 2026-12-13 — Boutique vide, filtres responsive et cycle de vie des organisations

- Refetch de main, audit du plan maître et du registre restant avant toute modification.
- Migration 20261213085201_public_empty_storefront_and_organization_lifecycle appliquée au projet Supabase : pos_set_public_storefront_enabled n'exige plus de produit public ni de zone active ; pos_list_public_storefronts et pos_get_public_storefront listent et servent une boutique active même avec products=[]. Le magasin actif reste requis.
- Test SQL de publication d'une boutique vide : Plomberie a été activée temporairement, son annuaire et sa route ont été vérifiés avec zéro produit, puis publication remise à false. Les deux organisations réelles restent non publiées.
- Tests distants supabase/tests/public_storefront_metrics.sql et supabase/tests/demo_product_import.sql sans exception.
- Site public : filtres recherche/catégorie/disponibilité ; stock par magasin absent interprété comme zéro (pas de fallback au stock global) ; produits en rupture grisés et CTA désactivé ; état vide de boutique publié.
- Vitrine interne : filtre disponibilité, cartes en rupture grisées et ajout désactivé.
- Dashboard : filtres catégorie/disponibilité ajoutés à la recherche et aux tris existants.
- Administration System Owner : dialogue d'archivage responsive avec confirmation exacte du slug ; RPC d'archivage logique suspend les memberships et conserve l'historique ; restauration rétablit l'état antérieur des memberships depuis un instantané d'audit ; préflight fusion en lecture seule expose les lignes impactées.
- La fusion effective est explicitement bloquée dans le RPC de préflight (can_merge=false) tant que les mappings de toutes les relations, identifiants, contraintes uniques, écritures financières et outbox ne sont pas conçus et testés. Ne pas annoncer que les organisations peuvent déjà être fusionnées.
- État distant : Plomberie et POS actives, 1 magasin actif + 1 zone active chacune ; publication false. Plomberie contient 28 produits scraper démo (23 CAD + 5 Energical), tous inactifs/non publics, sans prix/coût ni mouvements. POS n'a pas été modifiée.
- Limite de recette : le contexte SQL de test n'est pas reconnu comme System Owner ; archive/restore et merge preview n'ont pas été exécutés avec les privilèges système réels.
- Commits : 7d07886dad049fe9298366c6ed2e077581665d2e, 5f40fc5be347b488eb84ed438a50c126ecf77d9f, c2019a7f3c2ba9989a33bec6f6f84633486c6168, a3068ab8ed92caa88503afc0668077b074357c69, c64195d6413ff2c86bbfb5522c8422c49fd3ce89, 34c6756ee62aa3d5625aa44fe32b91823f16f764, 3e2050ae959ac9bcaadd90b65b918d7f5b258688, dd9fd684ffb6556acc7e4970aab41bd3cc7cf59c.
- CI HEAD dd9fd684ffb6556acc7e4970aab41bd3cc7cf59c : run 49089927199 et Pages 49089927244 en cours au dernier contrôle. Ne pas clôturer avant résultat final.

- Correctif : migration 20261213090001_restore_archived_organization_memberships capture puis restaure l'état antérieur de chaque membership ; UI de restauration alignée. Commit 3830a3ef79bdaa8f9c0f6daca4c5df5d12412f8e.


## 2026-12-13 — Audit final CI / Supabase (HEAD ac24f7ef)

- Refetch de `main` : HEAD `ac24f7ef9ee13814c40f021499d187985dd2a385`.
- CI `49090550881` : jobs Web/typecheck/tests, Windows native Rust et Android APK tous `success`.
- Pages `49090550913` : `success`. Aucune GitHub Release existante.
- Supabase projet `mevzxtxsctuxmogywwyw` : `ACTIVE_HEALTHY`, PostgreSQL 17.12, 71 migrations, dernière `20261213090241_restore_archived_organization_memberships`.
- Historique supersédé : la fonction Owner n'est plus liée à `connacri@gmail.com` ni à aucun e-mail ; voir la section System Owner : affectation manuelle.
- Advisor : 2 RPC storefront SECURITY DEFINER anon, 40 fonctions SECURITY DEFINER authenticated, 8 initplan warnings, protection mot de passe compromis désactivée. Analyse des 8 policies : expressions auth déjà encapsulées en sous-requêtes scalaires ; pas de réécriture aveugle.
- Tables RLS sans policy : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Les GRANTs effectifs restent à auditer.
- Aucune modification de données métier ou de privilèges SQL effectuée pendant cet audit. Mise à jour documentaire du plan maître et du registre restant.


## 2026-12-13 — Reprise audit Supabase + diagnostic CI Android

- Rétablissement confirmé du connecteur « POS Plomberie » ; projet `mevzxtxsctuxmogywwyw` `ACTIVE_HEALTHY`, PostgreSQL 17.12, 71 migrations distantes.
- Réconciliation du décalage de migration : version distante `20261213090241_restore_archived_organization_memberships`, fichier local auparavant horodaté `20261213090001_...`. Le fichier est renommé au timestamp distant ; son SQL n'est pas rejoué.
- Inventaire SQL réel : 44 fonctions SECURITY DEFINER dans public, 40 exécutables par authenticated, 2 par anon. Les 2 RPC anon sont les lectures storefront publiques attendues. Les fonctions authentifiées examinées appliquent des vérifications de membership, rôle, magasin, client ou System Owner ; poursuivre le contrôle exhaustif et ne pas révoquer les 40 fonctions en masse.
- Contrôle des 8 policies Advisor : les expressions `auth.uid()` / `auth.jwt()` et helpers sont déjà encapsulés dans des sous-requêtes scalaires. Pas de migration de réécriture ; suspecter un résultat Advisor en cache.
- Schémas public/private : aucun CREATE accordé à anon/authenticated. Le registre System Owner est privé, sans accès applicatif direct ; l'Owner global reste à sélectionner manuellement.
- Advisor Auth : protection contre mots de passe compromis désactivée, action manuelle requise dans Auth settings.
- Diagnostic du job Android `151010065627` : Gradle échoue à résoudre plusieurs dépendances après HTTP 429 Maven Central. Rerun du job isolé déclenché pour vérifier un incident transitoire.
- Aucune donnée métier ni aucun privilège SQL modifié pendant l'audit.


## 2026-12-13 — Compléments d'audit et tests SQL

- Comparaison migrations dépôt/Supabase : 61 fichiers locaux vs 71 versions distantes ; 10 noms distants sans fichier local, 1 nom local divergent et 5 timestamps dupliqués. Une seule migration (restore memberships) a été réalignée ; le reste exige une baseline contrôlée, sans reset ni migrations factices.
- Tests SQL réussis sans exception : security_definer_internal_acl, tenant_isolation, system_owner_security (négatifs ; positif ignoré faute de compte système), public_storefront_metrics, demo_product_import, stock_ledger_privileges, cart_draft_idempotency, cart_draft_multi_ticket, cart_draft_sale_atomicity, membership_request_workflow, register_unfinished_cart_guard, stock_count_workflow et tax_configuration.
- Le test web_order_private_tracking_token a révélé un défaut dans le test : lecture de mutation_receipts sous authenticated. Script corrigé pour utiliser une fixture temporaire rollback-only et vérifier le reçu après RESET ROLE ; réexécution bloquée par les contrôles de sécurité de l'outil, donc non validée.
- Données réelles : Plomberie 28 produits scraper démo inactifs/non publics + 3 produits seed démo actifs/non publics ; POS 3 produits seed démo actifs/non publics. Aucune boutique publiée, aucun produit test persistant.
- Inspection routage : client e-commerce séparé du flux staff ; OTP et historique client présents ; recette réelle navigateur/OTP toujours requise.
- CI Web réussi ; Android et Windows encore en cours au dernier relevé. Aucune GitHub Release ni aucun artefact final.


## 2026-12-13 — Rafraîchissement du contrat et audit de cohérence du schéma

- Supabase POS reconnecté et vérifié : projet ACTIVE_HEALTHY, PostgreSQL 17.12.
- Inventaire SQL : 68 tables publiques, RLS sur les 68, 204 policies, 44 fonctions SECURITY DEFINER, 71 entrées d'historique migrations.
- Les 5 tables RLS sans policy sont cloud_outbox, mutation_receipts, pos_cart_drafts, schema_versions, sync_cursors. Pas de policy générique ajoutée.
- Génération des types TypeScript depuis le schéma live ; 68 tables et 45 fonctions typées. Fichier src/lib/database.types.ts actualisé dans commit 6321a3ada243b236aa8ee2524ee1a86819aec308.
- Audit migration : 61 fichiers locaux contre 71 versions distantes, dix noms historiques sans fichiers correspondants, cinq timestamps dupliqués. Pas de source historique retrouvée dans l'historique Git pour ces dix noms. L'ancien fichier legacy/0001_initial_schema.sql est un schéma Firebase incompatible et n'est pas la baseline.
- Aucun DDL ni changement de données exécuté dans cette reprise. Baseline à extraire via Supabase CLI authentifiée / dump PostgreSQL autorisé avant toute migration future.
- Security Advisor : 2 RPC publiques catalogue SECURITY DEFINER, 40 fonctions métier SECURITY DEFINER accessibles à authenticated, 8 alertes initplan et protection leaked password désactivée. Aucune révocation globale ni modification Auth réalisée.
- CI commit 6321a3a : Web/TypeScript/tests et APK Android réussis ; build Windows et Pages encore en cours au dernier relevé.


## 2026-12-13 — matrice détaillée des migrations

- Produit `docs/MIGRATION_RECONCILIATION.md` avec les 71 lignes de l'historique distant et le meilleur rapprochement par nom exact/suffixe.
- Clarification : 20 entrées distantes utilisent le nom complet du fichier local comme champ name alors que leur version diffère ; 41 autres matchent le suffixe après timestamp ; 9 sources historiques sont absentes et 1 entrée de membership a un candidat de renommage non prouvé.
- Un nom distant `system_owner_initial_organization_admin_assignment` apparaît sous deux versions ; le fichier local `20261212213000_membership_requests_multi_org_scope.sql` n'a pas de correspondance exacte.
- Les cinq préfixes locaux dupliqués sont détaillés. Aucune migration distante exécutée.

## 2026-12-13 — Chantier 1 : scraper, import et métriques produit

- Re-fetch de `main`, audit de l'état Supabase et vérification des 28 produits scrapés persistants : 23 CAD + 5 Energical dans Plomberie. Tous restent démo/inactifs/non publics, sans prix/coût commercial, sans mouvements de stock ni soldes non nuls. Le scrape CAD redécouvre les mêmes 23 URLs ; aucun doublon ni nouvel import n'a été créé.
- Correction MBB : adaptateur du catalogue mono-page, références fabricant en `sourceId`, ancres de provenance `#product-<REFERENCE>`. Tests de parseur et validation source partagée UI/Edge. Le test SQL rejette une ancre dont le `sourceId` ne correspond pas.
- Migration additive appliquée via Supabase MCP : version distante `20261213110129`, nom `demo_product_import_mbb_homepage_anchor_urls`. Fichier local `20261213110000_demo_product_import_mbb_homepage_anchor_urls.sql` ; décalage de version documenté (129 secondes), aucune table ou donnée modifiée.
- Edge Function `import-demo-products` déployée version 4, active, `verify_jwt=true`.
- Exécution rollback-only réussie de `supabase/tests/demo_product_import.sql` et `supabase/tests/public_storefront_metrics.sql`.
- Dashboard : suppression du fallback arbitraire de coût d'achat 70 % ; marge marquée non calculable si coût manquant. Tests unitaires ajoutés pour coût manquant, coût réel, stock disponible, commandes actives, achats livrés, fréquence POS/Web et annulation.
- Workflow scraper `49101988334` : CAD 23/23 et artefact JSON ; Energical HTTP 403 ; MBB `fetch failed`. Le workflow marque désormais les sources bloquées en échec au lieu de renvoyer un succès trompeur.
- Vérification storefront : les deux vitrines sont actuellement activées et listées, mais les deux payloads renvoient zéro produit. Aucun flag de publication n'a été modifié.
- CI `49102015109` : TypeScript/tests/build Web verts, Android vert (APK debug 9,92 Mo), Windows NSIS en cours au dernier relevé ; Pages `49102015112` verte.
- Limites restantes : accès réseau autorisé à Energical/MBB, droits de réutilisation, import Owner/Admin d'un nouveau lot, recette visuelle staging. Aucune donnée fictive supplémentaire ni activation de produits démo.



## 2026-12-13 — Chantier Populate : générateur transactionnel de démonstration

- Recentrage confirmé : les sources CAD/Energical/MBB ne sont plus une dépendance ni une étape du POS. Les données de démo sont synthétiques et générées depuis PostgreSQL par le bouton Backoffice « Populate ».
- Ajout de src/components/PopulatePanel.tsx avec presets Petit/Standard/Complet, affichage des lots, action de génération, confirmation de nettoyage et rechargement des données POS. Le module est lazy-loaded et réservé Owner/Admin.
- BackofficeView.tsx remplace l'ancien onglet Import produits démo par Populate ; aucune exécution de scraper n'est requise par le parcours.
- Migration 20261213130000_populate_demo_data appliquée au projet Supabase mevzxtxsctuxmogywwyw : catalogue synthétique 24 références plomberie, 7 catégories, 4 marques, clients fictifs, commandes web actives/livrées, stocks et RPC sécurisées. Produits actifs/publics uniquement pour les lots Populate ; le storefront exclut les anciens produits scraper.
- Migrations correctives 20261213131500_populate_cleanup_preserve_ledger et 20261213132000_populate_cleanup_retry_status appliquées : nettoyage par compensation et archivage, jamais de DELETE sur le ledger stock append-only ; reprise des lots partiels idempotente.
- Premier test sur Plomberie refusé par la garde stock_count_in_progress car un inventaire réel est in_progress sur son dépôt. Aucun contournement. Le test rollback-only complet a ensuite réussi sur l'organisation POS : 12 produits, 6 clients, 8 commandes (6 actives, 2 livrées), 12 soldes, au moins 12 mouvements ; cleanup a supprimé 8 commandes/6 clients, archivé 12 produits et préservé le ledger. Toute la fixture a été rollbackée.
- Ajout de supabase/tests/populate_demo_data.sql, incluant une assertion de replay idempotent.
- Le cleanup conserve les produits en base en statut archivé car le ledger stock est append-only ; il retire leur visibilité et compense le solde à zéro. Les références opérationnelles ultérieures protègent commandes/produits/clients.
- Commits directs sur main : bd8a040, ad6d4c0, fdb4fe2, b5a5abd, 7de3772, 7bd2564, 2a66eee, c4c232e, 1a4186d, c1c9016, 13b0597, 9c8f0ce.
- CI final du code en cours au dernier contrôle : run 49104508807 ; Pages 49104508798. Recette UI Owner/Admin et essais Windows/Android restent ouverts.



## 2026-12-13 — Populate : durcissement final et retrait du scraper

- Alignement des commandes web générées sur fulfillment_mode='home_delivery' via migration distante 20261213114012.
- Protection du cleanup renforcée : clients référencés par carts conservés ; commandes conservées si leurs produits ont des références métier externes, afin de ne pas libérer des réservations encore légitimes. Migrations distantes 20261213114123 et 20261213114248.
- Test SQL rollback-only étendu : idempotence, RBAC, ACL anon, cohérence stock/ledger/réservations, payload storefront, cleanup complet, protection d'un panier client puis convergence du cleanup partiel après suppression de la référence. Test exécuté avec succès.
- Recette des presets Standard et Complet exécutée en rollback-only : 24 produits et 16/24 commandes, 12/20 clients ; nettoyage terminé et ledger préservé.
- Vérification de persistance après tests : zéro lot de test dans demo_population_batches et zéro produit Populate persistant dans l'organisation POS.
- Retrait du workflow de scraping, du script npm demo:scrape, des fichiers scripts/scrape-demo-products.mjs et .test.mjs, ainsi que de l'ancien panneau DemoProductImportPanel. Les documents associés sont explicitement archivés. Les fonctions SQL et Edge historiques restent uniquement pour traiter proprement les anciens lots DEMO-SCRAPE-* ; aucune dépendance du POS n'y fait appel.
- CI Web/typecheck/tests/build : runs 49105416476 et 49105475040 verts. Les jobs natifs ont été annulés par les pushes successifs ; un run complet final reste nécessaire après stabilisation.


## 2026-12-13 — Populate étendu aux fournisseurs et achats

- Ajout de trois fournisseurs synthétiques par lot, avec codes uniques, contacts non routables `example.invalid` et adresses algériennes fictives.
- Génération transactionnelle de trois bons de commande réceptionnés, douze lignes, trois réceptions et douze mouvements d'entrée `purchase_receipt`. Calcul des totaux DZD/TVA à partir des coûts de démonstration.
- Mise à jour des soldes de stock par les quantités reçues et conservation de la cohérence avec le ledger append-only.
- Extension de `demo_population_batches` pour tracer fournisseurs, bons et réceptions ; les compteurs apparaissent dans la réponse RPC et le panneau Populate.
- Nettoyage sécurisé : désactivation des fournisseurs non réutilisés, conservation des bons/réceptions/lignes et du ledger comme historique d'audit ; archivage/dépublication des produits et compensation des soldes. Les fournisseurs liés à des achats hors lot ne sont pas désactivés.
- Migrations distantes appliquées sur `mevzxtxsctuxmogywwyw` : `20261213143000`, `20261213144000`, `20261213144500`, `20261213145500` (noms documentés dans les fichiers SQL correspondants).
- Test `supabase/tests/populate_demo_data.sql` exécuté en transaction rollback-only avec succès : vérification fournisseurs, bons, lignes, réceptions, mouvements, idempotence, RBAC, métriques storefront, protection des paniers et nettoyage. Aucune donnée de test n'est conservée.
- Les jobs CI déclenchés pendant les commits intermédiaires ont été annulés ; une exécution complète sur le HEAD final reste requise.


## Synchronisation finale des types et validation — 13/12/2026

- Types Supabase régénérés depuis le schéma distant après ajout des colonnes de lots suppliers_ids, purchase_order_ids et goods_receipt_ids ; commit 512bc71d9103c99d7da1aae29ef8abbc00841932.
- Test SQL Populate complet réexécuté après les dernières migrations distantes, y compris les presets, les achats/réceptions, le nettoyage et les protections de références ; succès, rollback intégral et aucun lot de test persistant.
- CI run 49106675930 : Web/typecheck/tests/build success ; Android et Windows natifs en cours au dernier contrôle. Pages run 49106675886 en cours.


## Historique — checkout démo Populate (13/12/2026)

- Migration `populate_demo_checkout` appliquée à Supabase (version distante `20261213144313`) et fichier de migration local aligné sur cette version.
- Ajout RPC dédié, toggle Owner/Admin désactivé par défaut, contrôles de batch et garde-fou du checkout standard.
- Checkout utilise un UID client synthétique déterministe ; il ne modifie pas la fiche CRM liée à l'identité réelle.
- Cleanup étendu pour supprimer le client temporaire via lineage explicite, autoriser uniquement l'événement initial `order_placed` et compenser les mouvements de stock sans supprimer le ledger.
- Test rollback-only `supabase/tests/populate_demo_checkout.sql` exécuté deux fois sur Supabase avec succès après correction du cleanup.
- UI storefront, Backoffice et types Supabase mis à jour. Recette manuelle Owner/Admin et validation CI/natifs restent à confirmer.


## System Owner : sélection manuelle Supabase (13/12/2026)

- Correction de conception : aucun e-mail, nom de compte ou UUID de compte Owner n'est codé en dur dans l'application ou dans la fonction d'autorisation.
- Registre privé `private.system_owners` créé sur Supabase. La fonction `private.is_system_owner()` valide `auth.uid()` et l'existence de cet UUID dans le registre, ainsi que l'état Auth confirmé/non supprimé. Les claims `user_metadata` ne donnent aucun privilège.
- Le registre n'accorde aucun accès direct à `anon`, `authenticated` ou `service_role`. Seul un opérateur Supabase autorisé le modifie depuis le Dashboard/SQL Editor.
- Sélection initiale d'un compte : dans le SQL Editor, sélectionner le compte Auth souhaité par son UUID (visible dans Authentication > Users), puis insérer cet UUID dans `private.system_owners(user_id)`. Pour remplacer l'Owner, supprimer l'ancienne ligne et insérer la nouvelle dans une transaction. Ne pas utiliser une adresse e-mail comme identité persistante.
- Migration distante `20261213193000_system_owner_registry` appliquée. Le test `supabase/tests/system_owner_security.sql` est désormais indépendant de toute adresse fixe et vérifie le refus d'un faux flag `user_metadata` ainsi que l'Owner sélectionné, s'il existe.
- Aucun compte n'a été sélectionné ni ajouté automatiquement au registre. La sélection effective reste une opération manuelle de l'administrateur Supabase.


## Correctif Populate — nettoyage des inventaires vides et ledger manuel (13/12/2026)

- **Cause racine 1 :** le cleanup considérait toute ligne stock_count_lines comme une utilisation métier protégeant un produit, même si l'inventaire était vide. **Cause racine 2 :** tout mouvement hors lot protégeait le produit, y compris un ajustement manuel qui pouvait être conservé et compensé.
- Le lot réel contrôlé comportait 24 produits, 12 clients et 16 commandes. L'inventaire concerné avait 27 lignes : 24 produits Populate + 3 produits hors lot, avec 0 quantité comptée, 0 horodatage de comptage et 0 note.
- La règle corrigée annule uniquement un inventaire draft/in_progress vide qui contient au moins un produit du lot et qui a été initié par le même opérateur que le cleanup (started_by = auth.uid()). Elle conserve l'en-tête et les 27 lignes comme historique ; les 3 produits hors lot ne sont ni modifiés ni archivés.
- Le motif d'annulation d'inventaire reflète explicitement le cas mixte : l'en-tête et toutes les lignes sont conservés, y compris les 3 produits hors lot. Les mouvements source_type='manual_adjustment' ne bloquent plus l'archivage du produit démo. Ils ne sont jamais modifiés ni supprimés : le cleanup écrit une compensation append-only correspondant au solde courant, puis ramène le solde de la projection à zéro. Les autres références métier et mouvements externes continuent de protéger les produits.
- Résultat vérifié sur Supabase : lot cleaned, 16 commandes démo supprimées, 24 produits archivés/dépubliés, 12 clients démo supprimés, 7 catégories désactivées, 3 fournisseurs désactivés, 3 bons de commande et 3 réceptions conservés, 1 inventaire vide annulé, 27 lignes d'inventaire conservées, 24 mouvements de compensation ajoutés, solde démo restant = 0.
- Le mouvement manuel identifié (quantity_delta=+10, is_demo=false, source_type=manual_adjustment) est toujours présent à l'identique dans le ledger. Les écritures d'entrée/sortie du lot et l'historique des achats/réceptions restent conservés.
- Migrations distantes appliquées et fichiers synchronisés : 20261213184426_populate_cleanup_empty_count_manual_adjustments.sql et 20261213184538_populate_cleanup_cancel_operator_owned_empty_stock_count.sql et 20261213184935_populate_cleanup_count_reason_accuracy.sql.
- supabase/tests/populate_demo_data.sql étendu pour couvrir un inventaire mixte vide, un produit réel conservé, un mouvement manuel conservé, la compensation du stock et la confidentialité des métriques storefront. Test exécuté sur Supabase dans une transaction ROLLBACK : succès ([], aucune exception, aucune donnée de fixture persistante).
- Les runs CI 49149199744 et Pages 49149199737 sur le commit intermédiaire ont été annulés par la migration de correction du motif. Le commit consolidé test+documentation qui suit doit être contrôlé dans GitHub Actions ; aucune CI verte n'est présumée.
- **Recette restante :** recharger le Backoffice et vérifier l'affichage cleaned du lot dans l'interface. Le résultat serveur et les invariants DB sont vérifiés ; la recette UI navigateur n'est pas encore attestée.


## Suite — contrôle checkout replay et inventaire migrations actualisé (13/12/2026)

- Refetch main : HEAD avant ces changements `fd6f046913f42c54f2cfc58ed238cdfd42984ba5`. Arbre SQL : 92 fichiers de migration locaux et 20 scripts SQL de test.
- Inventaire distant rafraîchi : 102 migrations, 92 sources locales, 10 sources distantes absentes, 1 fichier local sans correspondance, six préfixes locaux dupliqués, aucune version distante dupliquée. Le nom `system_owner_initial_organization_admin_assignment` existe deux fois sous des versions distinctes. Détail dans `docs/MIGRATION_RECONCILIATION.md`.
- Défaut checkout précisé : le trigger bloque une nouvelle insertion quand le storefront est désactivé, mais le replay `mutation_receipts` précède tout contrôle explicite de `public_storefront_enabled`. Un client authentifié qui possède le token et la clé d'idempotence peut donc récupérer la réponse d'une commande précédente après désactivation.
- Patch exact de la fonction live préparé hors migrations : `supabase/patches/checkout_storefront_replay_guard.sql`. Il ajoute le contrôle après chargement de l'organisation, avant verrou/replay. Non appliqué.
- Test rollback-only ajouté : `supabase/tests/checkout_storefront_disabled_replay.sql`. Attendu : échec sur le code live actuel, succès après patch. Non exécuté à ce stade.
- Aucun DDL exécuté, aucune migration distante modifiée, aucun nettoyage de données. La conversion du patch en migration additive attend la baseline reproductible.


## Suite — réception d'achats et contrôle d'intégrité (13/12/2026)

- Migration `20261213200000_persistent_supplier_purchase_receipts.sql` vérifiée sur main ; version distante confirmée `20261213193004` / `persistent_supplier_purchase_receipts`. Totaux courants : 103 migrations distantes, 93 fichiers locaux, 10 sources distantes absentes, 1 fichier local sans correspondance, six préfixes locaux dupliqués.
- Audit du nouveau code : trois RPC SECURITY DEFINER postgres, search_path vide, authenticated uniquement ; table goods_receipt_lines RLS + SELECT scoped, aucune écriture directe client.
- Test `supabase/tests/purchase_receipt_rpc_workflow.sql` exécuté et réussi en rollback-only : fournisseur, PO, idempotence, réception partielle, replay, deuxième réception, 2 lignes et 2 mouvements. Contrôle après rollback : aucun fournisseur/PO/réception de test résiduel.
- Le test a été corrigé pour comparer la projection stock à la somme du ledger, car le stock_balances absent est initialisé par le trigger `stock_balances_initialize_from_ledger`. Ce comportement a été validé ; pas de double comptage.
- Corrections futures à préparer sans modifier la migration appliquée : statut actif organisation dans PO/réception, validation stricte des lignes, devise issue de l'organisation, prise en charge variant_id, lineage démo des goods_receipt_lines.
- Le correctif checkout replay reste non appliqué et son test n'est pas encore exécuté. Baseline toujours bloquée ; aucun historique distant réparé.

- Test checkout exécuté pré-correctif : `checkout_storefront_disabled_replay.sql` échoue sur l'assertion exacte `disabled_storefront_idempotency_replay_was_accepted`, confirmant que le replay contourne la désactivation. Transaction rollbackée et contrôles post-run à zéro produit/commande/client de test. Le patch reste non appliqué.


## Suite — tests de surface sécurité et RLS (13/12/2026)

- Catalogue Supabase actualisé après la migration achats : 70/70 tables publiques ont RLS activé ; 6 n'ont aucune policy mais n'accordent aucun privilège direct à anon/authenticated. 51 fonctions SECURITY DEFINER publiques, aucune sans search_path ; 2 exécutables par anon (RPC storefront prévues) et 46 par authenticated.
- Tests SQL exécutés avec succès sur la base : `security_surface_regression.sql`, `security_definer_internal_acl.sql`, `stock_ledger_privileges.sql`.
- `tenant_isolation.sql` non validé : le projet ne possède pas deux utilisateurs Auth confirmés actifs dans deux organisations différentes. Le test s'est arrêté sur son prérequis de fixture ; ce n'est pas un échec d'isolation démontré.
- Supabase Security Issues : avertissements 2 RPC anon storefront (usage public attendu), 46 RPC authenticated (API métier, à revoir individuellement), et protection contre mots de passe compromis désactivée. Aucun changement Auth effectué.
- Checkout replay : test pré-correctif confirme le contournement; patch non appliqué. Baseline toujours bloquée.


## Suite — validation du mode recette Populate (13/12/2026)

- `supabase/tests/populate_demo_checkout.sql` exécuté et réussi sur Supabase en transaction rollback-only après correction de son fixture : le test active le storefront uniquement dans la transaction avant d'activer le flag recette.
- Parcours validé : Populate, produits du batch, checkout recette, idempotence, client synthétique distinct du client réel, lineage commande/lignes/mouvements, refus du checkout standard pour produits démo, refus du checkout recette après désactivation, nettoyage du lot avec compensation stock et conservation du ledger.
- Contrôle après rollback : `public_storefront_enabled=false`, `demo_checkout_enabled=false`, 0 batch de test, 0 produit POP récent, 0 commande test. Les données de test ne persistent pas.
- Le test checkout désactivé par replay reste rouge pré-correctif (contournement confirmé). Le patch est préparé mais non appliqué tant que la baseline reste bloquée.


## Mise à jour audit achats / checkout — 13 décembre 2026, HEAD e8956084

### CI sur le HEAD vérifié
- Web : TypeScript, tests domaine et build production réussis.
- Android : build APK debug réussi.
- Windows : format Rust et tests unitaires réussis ; build NSIS encore en cours lors du dernier relevé.
- GitHub Pages : build PWA et upload artifact réussis ; déploiement encore en cours.
- Ces jobs ne constituent pas une recette physique Windows/Android ni un parcours E2E authentifié.

### Vérifications SQL live, sans modification du schéma
- Test rollback-only de réception avec une ligne valide et un identifiant de ligne d'achat inconnu : la RPC a accepté le payload et retourné une réception d'une ligne, en ignorant l'élément inconnu. Transaction annulée ; vérification post-run : 0 fournisseur de test et 0 mutation_receipt de test.
- `pos_create_purchase_order` : contrôle de rôle et de périmètre magasin/dépôt présents ; contrôle explicite organisation active absent. Devise `DZD` codée en dur. La création de ligne n'intègre pas `variant_id`.
- `pos_receive_purchase_order` : contrôle rôle et périmètre présent, mais pas de revalidation explicite de l'état actif de l'organisation, du magasin et du dépôt. Les lignes inconnues et doublons ne sont pas strictement rejetés ; la sélection d'une ligne de payload utilise `LIMIT 1`. Devise `DZD` codée en dur. Le mouvement stock conserve `variant_id`, mais `goods_receipt_lines` ne le conserve pas.
- Ces défauts sont à corriger par migration additive, sans modifier la migration achats déjà appliquée.

### Checkout storefront : vulnérabilité replay toujours ouverte
- Lecture de la définition live de `pos_create_web_order(jsonb)` : la première occurrence du contrôle `public_storefront_enabled` est située après le calcul du hash/idempotence (`position 7219` contre `3209`). Le contrôle n'est donc pas exécuté avant la branche de replay.
- Le patch préparé `supabase/patches/checkout_storefront_replay_guard.sql` n'est pas appliqué. Le test de régression dédié reste requis après correction.
- Priorité P1. Aucune DDL appliquée pendant cette vérification.

### Baseline
La baseline Supabase demeure bloquée. Ne pas lancer `db push`, `migration repair`, `db reset` ni appliquer les patchs DDL tant que les sources historiques et le snapshot complet ne sont pas réconciliés.


## Décision validée — Founder, comptes acheteurs et organisations (13/12/2026)

L'utilisateur a confirmé le modèle hiérarchique suivant :

- **Founder / system_owner** : fondateur du logiciel, accès global et exclusif au plan de contrôle éditeur (clients, licences, provisioning et administration système).
- **Compte acheteur** : entité commerciale indépendante pouvant regrouper plusieurs organisations.
- **account_admin** : administrateur global du compte acheteur ; il gère toutes les organisations rattachées à ce compte, sans accès à un autre compte client.
- **admin local** : administrateur limité à une organisation.
- **manager / cashier / courier** : rôles opérationnels limités à leur organisation et à leurs permissions.
- L'Admin global peut créer de nouvelles organisations sous son compte, dans la limite du quota de la licence active.
- Un compte acheteur peut avoir plusieurs administrateurs globaux ; chaque utilisateur peut aussi recevoir des memberships locaux indépendants.
- Une organisation appartient à un seul compte acheteur. Le compte commercial, les organisations et les memberships organisationnels sont des entités séparées.

### Audit de l'existant sur main

- HEAD refetch avant cette décision : `fb89ccca16fe01e22e877e23636322397984a40e`.
- Le registre privé `private.system_owners` existe ; `private.is_system_owner()` est la source d'autorité du Founder.
- Le parcours actuel AuthGate réserve l'écran de création d'organisation à `system_owner`. La RPC `pos_create_organization(text)` refuse tout appel qui n'est pas Founder et ne crée pas de membership.
- La RPC `pos_assign_organization_admin(uuid,text)` permet au Founder d'affecter un Admin initial à une organisation.
- `subscriptions` est actuellement lié directement à `organization_id` et ne fournit pas de quota d'organisations par compte acheteur.
- `organization_members` ne représente que des memberships organisationnels. Aucun modèle de compte acheteur / membership global client n'a été identifié dans les tables inspectées.
- Le modèle actuel ne permet donc pas encore à un acheteur d'administrer un portefeuille d'organisations ni de créer lui-même de nouvelles organisations.

### Architecture cible à implémenter

1. Introduire un compte commercial client et ses memberships `account_admin`, distincts des memberships `organization_members`.
2. Rattacher chaque organisation à un seul compte commercial.
3. Introduire une entitlement/licence au niveau du compte avec au minimum `max_organizations`, état, période de validité et journal d'audit. Ne pas détourner silencieusement `subscriptions`, actuellement au niveau organisation.
4. Créer une RPC transactionnelle de création d'organisation : authentifier l'utilisateur, vérifier `account_admin` sur le compte, verrouiller l'entitlement pour sérialiser les créations concurrentes, vérifier le quota, créer l'organisation, ses rôles/permissions et son Admin local, puis journaliser le tout.
5. Exposer un RPC de liste des organisations accessibles qui inclut les organisations du compte pour `account_admin` et les organisations des memberships locaux ; adapter AuthGate et le sélecteur d'organisation à cette source serveur.
6. Étendre les helpers RLS/RBAC et auditer chaque RPC SECURITY DEFINER, policy, Storage et Realtime pour inclure le scope du compte sans créer de chemin cross-client.
7. Préserver le Founder via `private.system_owners`. Le Founder peut provisionner le compte acheteur, définir/renouveler/révoquer sa licence et désigner le premier `account_admin`. Les clients ne peuvent jamais s'attribuer le rôle Founder.
8. Prévoir une migration de compatibilité des organisations existantes. Ne pas rattacher arbitrairement les organisations actuelles à un compte client et ne pas convertir les memberships `owner` sans mapping vérifié.

### Statut et blocage

- **Statut : SPECIFICATION VALIDÉE — IMPLÉMENTATION NON DÉMARRÉE.**
- Le schéma distant actuel a été inspecté en lecture seule : `organizations.owner_uid`, `organization_members`, `roles`, `role_permissions` et `subscriptions(organization_id, plan_code, status, starts_at, ends_at, ...)`.
- La baseline Supabase reste non reproductible : 103 migrations distantes, 93 fichiers locaux, 10 sources distantes absentes et 6 préfixes locaux dupliqués selon le dernier relevé documenté. Aucune DDL persistante ne doit être appliquée avant réconciliation et snapshot officiel.
- Aucun code applicatif, rôle, licence ou schéma distant n'a été modifié dans ce chantier. La suite exige la réconciliation de la baseline puis une migration additive et ses tests RLS/RBAC A/B.
- Les commits documentaires de ce chantier ne constituent pas une preuve d'implémentation.


## Autorisation de remise à zéro des données de test (13/12/2026)

Le propriétaire produit confirme que toutes les données actuellement présentes dans Supabase sont fictives, y compris les comptes Auth de test, et qu'une remise à zéro complète est autorisée. La conservation des données n'est donc plus une exigence.

La remise à zéro doit néanmoins être préparée et exécutée de façon contrôlée :
- reconstruire d'abord une baseline SQL complète et reproductible dans le dépôt ;
- inventorier les objets Storage et la configuration Auth/OAuth ;
- supprimer les données et comptes de test, sans supprimer par inadvertance la configuration du projet ni les providers OAuth ;
- reprovisionner le Founder exclusivement par une procédure serveur sécurisée ;
- rejouer les migrations depuis une base propre, puis exécuter les tests RLS/RBAC et les parcours applicatifs.

**Statut :** reset autorisé par le propriétaire produit, non exécuté. Le blocage restant est la reconstruction du schéma/migrations, pas la conservation des données.


## Audit d'exécution modèle de comptes — 13/12/2026 22:02 CET

- HEAD refetché : `c20b57a29c489e8ac088f9698b72ce1d2038669b`.
- Contrôle Supabase en lecture seule : 103 migrations distantes / 94 fichiers SQL locaux ; 10 migrations distantes sans source locale identifiable.
- Schéma observé : 70 tables publiques, 201 policies RLS, 80 fonctions public/private, 99 triggers, 357 index, 5 buckets Storage ; 9 comptes Auth et 1 Founder enregistré.
- Le schéma ne possède pas encore `customer_accounts`, `customer_account_members`, `customer_account_licenses` ni `organizations.customer_account_id`. Le scope account_admin n'est donc pas implémenté.
- La colonne historique `organization_members.firebase_uid` contient les UUID Supabase Auth comparés au JWT `sub`; renommage à différer jusqu'à inventaire complet des dépendances.
- Security Advisor : 8 tables RLS sans policy, 2 RPC storefront anon SECURITY DEFINER, 46 RPC authenticated SECURITY DEFINER et leaked-password protection désactivée. Pas de révocation globale appliquée.
- Reset des données de test toujours autorisé mais non exécuté. Aucun DDL persistant, aucun utilisateur Auth, objet Storage, provider OAuth ou paramètre projet modifié.
- Blocage concret : les 10 sources SQL manquantes empêchent de garantir un replay complet. Le connecteur ne fournit pas de dump PostgreSQL natif ni de projet jetable pour valider une baseline. La suite nécessite les sources historiques ou un dump schema officiel et un replay isolé.
- Rapport détaillé : `docs/ACCOUNT_MODEL_EXECUTION_STATUS_2026-12-13.md`.
- Ne pas appliquer de migration additive ni lancer le reset tant que la baseline n'a pas passé le replay isolé. Les docs de spécification ne constituent pas une preuve d'implémentation.


## Implémentation additive du modèle compte acheteur — 13/12/2026

- Trois migrations additives appliquées au projet Supabase et versionnées dans `supabase/migrations` : `20261213211033_customer_account_tenancy_and_account_admin.sql`, `20261213211133_harden_customer_account_assignment_and_owner_boundary.sql`, `20261213211246_founder_customer_account_provisioning_by_email.sql`. Une quatrième migration appliquée et versionnée : `20261213211355_customer_account_admin_management_and_fk_indexes.sql`.
- Tables `customer_accounts`, `customer_account_licenses`, `customer_account_members`, FK nullable `organizations.customer_account_id`, RLS, quotas de licence, helper d'autorisation, RPC Founder de création de compte acheteur, RPC account_admin de création transactionnelle d'organisation, RPC Founder d'affectation d'organisation legacy, ajout d'administrateurs account_admin.
- Le compte acheteur est distinct de l'organisation et du Founder. Les anciens enregistrements organisationnels restent non assignés ; aucune migration implicite des clients historiques.
- Garde-fous : affectation du compte réservée au Founder ; attribution du rôle organisationnel `owner` réservée au Founder ; compte client ne peut pas s'auto-provisionner ; quota sérialisé par verrou de ligne licence.
- UI : console Founder pour créer un compte acheteur depuis l'e-mail d'un utilisateur Auth confirmé et définir le quota ; écran account_admin pour créer la première organisation ; sélecteur multi-organisation persistant desktop/mobile ; AccountPanel pour ajouter des account_admin supplémentaires.
- Types Supabase TypeScript régénérés depuis le schéma distant dans `src/lib/database.types.ts`.
- Tests SQL transactionnels rollback-only exécutés : provisioning Founder -> account_admin -> organisation ; limite quota ; visibilité RLS account/organisation ; refus de provisioning par non-Founder ; refus de promotion owner ; refus de réaffectation organisation ; ajout d'un second account_admin et création d'organisation par ce second admin. Les transactions ont été annulées, aucune donnée de test n'a été ajoutée.
- Security Advisor relancé. Les nouveaux RPC SECURITY DEFINER sont explicitement ACL authenticated et vérifient le rôle dans leur corps ; l'Advisor les classe dans ses avertissements génériques de RPC SECURITY DEFINER. Les 8 tables RLS sans policies sont des tables existantes/internes ; les 2 RPC anon sont les endpoints storefront publics intentionnels.
- CI du commit initial AuthGate `363d87a` a échoué au typecheck parce que les types générés étaient obsolètes. Types régénérés depuis Supabase ; le CI du HEAD plus récent est en cours, à recontrôler après fin du workflow.
- La baseline complète reste non reproductible (10 sources SQL historiques distantes manquantes). Reset des données et comptes Auth toujours non exécuté. Google OAuth et configuration du projet préservés.


## Reprise autonome — réconciliation de la documentation PostgreSQL locale (13/12/2026)

- HEAD refetché sur `main` avant intervention : `2b731149c13ccec20e0878747df9a952c2e48cff`.
- L'audit a révélé que `docs/LOCAL_POSTGRESQL.md` décrivait encore un futur PostgreSQL Windows service comme s'il s'agissait de l'état du dépôt, et affirmait à tort que le runtime PostgreSQL local n'existait pas.
- Réécriture du document pour distinguer le runtime réellement présent (PostgreSQL 18 embarqué, identité persistante, secrets locaux, rôles SQL séparés, migrations SQLx, API health loopback) de la cible LAN non livrée (authentification, pairing, service Windows, routes métier, backup/restore, réplication).
- Aucun changement de schéma Supabase ou de données métier dans ce chantier.
- CI déclenchée sur le HEAD de départ `2b731149` : run `49167071134`, encore pending au moment de l'audit. La validation de cette mise à jour documentaire ne prouve pas les builds natifs ni le fonctionnement réel du runtime.
- Prochaine action : auditer le contrat d'authentification côté frontend/Rust et les permissions réelles Supabase avant d'ajouter la première session locale ; aucune route métier ne doit être exposée avant ce prérequis.


## Reprise chantier — correctifs checkout, achats et tests sécurité (13/12/2026)

- Dépôt refetché sur `main`. Le schéma Supabase est à 115 migrations distantes ; 106 fichiers SQL locaux. Dix sources historiques restent absentes : les sept migrations fondatrices, deux migrations membership et la migration initiale multi-panier. Deux fichiers locaux n'ont pas de correspondance distante directe (`membership_requests_multi_org_scope`, `harden_purchase_receipt_and_storefront_replay`) et une migration distante historique est dupliquée sous le même nom. Aucun reset ni `migration repair` n'a été exécuté.
- Défaut confirmé : `pos_create_web_order(jsonb)` acceptait un replay d'idempotence après désactivation de la boutique, car le contrôle `public_storefront_enabled` n'était pas exécuté avant la lecture de `mutation_receipts`. Migration `20261213213356_checkout_storefront_disabled_replay_guard.sql` appliquée et alignée sur la version distante. Test `checkout_storefront_disabled_replay.sql` : PASS après correction ; le test pré-correctif avait reproduit le contournement. Les commandes, produits et clients de test sont rollbackés.
- Défauts achats confirmés : `pos_receive_purchase_order(jsonb)` verrouillait le bon avant l'autorisation du membre ; `pos_create_purchase_order(jsonb)` codait la devise DZD au lieu de reprendre la devise de l'organisation ; les lignes de réception ne conservaient pas la variante et la lignée Populate.
- Migration `20261213213740_purchase_receipt_authorization_and_currency_hardening.sql` appliquée et alignée sur la version distante. Elle ajoute les colonnes de variante/lignée démo aux lignes de réception, leurs contraintes et index d'unicité, le trigger de marquage Populate, puis remplace les RPC d'achat/réception. L'autorisation Owner/Admin/Gérant est maintenant vérifiée avant le verrou `FOR UPDATE` du bon ; la devise organisationnelle est propagée à la commande et au ledger ; les réceptions gardent variante et lignée démo.
- Tests rollback-only exécutés après les corrections : `purchase_receipt_rpc_hardening.sql` PASS ; `purchasing_rpc_hardening.sql` PASS ; `purchase_receipt_rpc_workflow.sql` PASS ; `tenant_isolation.sql` PASS ; `customer_account_tenancy.sql` PASS ; `system_owner_security.sql` PASS ; `web_order_private_tracking_token.sql` PASS ; `public_storefront_privacy.sql` PASS ; `demo_checkout_rpc_boundary.sql` PASS ; `populate_demo_checkout.sql` PASS ; `populate_demo_data.sql` PASS ; `stock_count_workflow.sql` PASS ; `keepalive_insert_only.sql` PASS.
- `cart_draft_multi_ticket.sql` a été rendu autonome : il choisit un membre actif, un magasin/caisse/produit disponibles, ouvre une session de caisse dans la transaction du test puis valide deux tickets indépendants (park/resume/version/contenu). Le test passe en rollback-only ; la session et les brouillons sont annulés en fin de test.
- Le test Owner a révélé que le Founder historique possède encore des memberships organisationnels hérités (dont certains suspendus). Le test retire ces lignes uniquement dans sa transaction rollback-only pour prouver que l'accès global Founder ne dépend pas de ces memberships. Aucune suppression persistante de ces memberships n'a été exécutée.
- CI : le typecheck, les tests métier et les builds Web root/Pages passent sur le dernier run vérifié. Un job Windows a échoué uniquement sur un espace blanc Rust ; deux corrections de formatage ont été commitées sur `main`. Le run déclenché sur le HEAD le plus récent doit encore confirmer Rust tests + installateur Windows et Android. Aucun binaire signé ni GitHub Release n'est déclaré.
- Advisors après migrations : 8 tables sans policy RLS (tables privées/internes sans grants API), 2 RPC storefront SECURITY DEFINER exposées à anon (accès public intentionnel), 52 RPC SECURITY DEFINER authentifiées à revoir sémantiquement, protection Auth contre mots de passe compromis désactivée. Performance : 3 FK sans index, 8 findings auth_rls_initplan et 79 index non utilisés ; aucun index n'a été supprimé sans données de trafic.
- Le modèle compte acheteur reste déployé et testé. Le Founder dispose de la création initiale du compte et de son quota ; le renouvellement/suspension/annulation depuis une console Founder reste à compléter.
- Blocages de clôture : baseline Supabase non reproductible faute de dix sources SQL historiques ; absence de replay Supabase isolé ; reset global des données/Auth autorisé mais non exécuté ; configuration Google OAuth conservée. La remise à zéro reste interdite tant que la baseline n'a pas été rejouée et validée.


## Sécurité du serveur loopback — CORS (13/12/2026)

- Le serveur Axum local n'expose pour l'instant que `GET /health`, et il écoute uniquement sur `127.0.0.1:8765`.
- La couche CORS permissive (`Any` pour les origines et les en-têtes) n'avait aucune utilité : l'interface Tauri lit l'état du runtime via IPC, pas par fetch HTTP.
- Suppression des en-têtes CORS permissifs et de la dépendance `tower-http/cors`. L'API ne publie plus d'autorisation cross-origin pour les sites web ouverts dans le navigateur.
- Cette réduction de surface ne remplace pas l'authentification : avant toute route métier ou écoute LAN, il faudra une session Rust vérifiée, une autorisation tenant/store, une protection CSRF/origin appropriée et des tests de sécurité.
- Modification poussée sur `main` : `ed329e6` (runtime) et `f86dd03` (dépendance). CI à suivre sur le HEAD courant ; aucune route de vente ou de paiement n'a été exposée.


## Optimisation FK et correction du typage des licences (13/12/2026)

- Security Definer : introspection SQL de toutes les fonctions `SECURITY DEFINER` du schéma `public` : 59 fonctions, 0 sans `search_path` fixé. Seules les deux RPC de lecture du catalogue public sont exécutables par `anon`, ce qui est intentionnel pour le storefront. 54 RPC sont exécutables par `authenticated` et doivent rester auditées par rôle/tenant ; le nombre seul n'est pas une vulnérabilité.
- Performance : quatre FK étaient dépourvues d'index couvrant leur préfixe exact : `demo_population_batches(organization_id,store_id)`, `goods_receipt_lines(demo_population_batch_id)`, `goods_receipt_lines(organization_id,product_id)`, `goods_receipt_lines(organization_id,variant_id)`.
- Migration `20261213215000_index_demo_and_receipt_foreign_keys.sql` appliquée et vérifiée en base ; les quatre index existent avec les colonnes dans l'ordre exact des FK.
- Le Security Advisor continue de signaler 8 policies `auth_rls_initplan`. L'introspection de leurs expressions montre que les appels directs `auth.uid()` / `auth.jwt()` sont déjà enveloppés dans `SELECT` dans ces policies. Aucun changement de policy n'a été fait sans cause prouvée ; l'avertissement semble venir des fonctions de helper imbriquées ou de l'analyse statique.
- CI a identifié une erreur TS sur `p_expires_at` dans `pos_manage_customer_account_license` : la fonction accepte explicitement NULL pour une licence sans date d'expiration, mais le type client généré ne l'autorisait pas. Le type a été corrigé en `string | null` sur `main` (commit `db7a69f`). Le workflow CI sur ce SHA est en cours ; les runs précédents ont échoué sur ce seul diagnostic de typecheck, donc ne sont pas verts.
- `customer_account_license_lifecycle.sql` exécuté sur le projet connecté, transaction rollback-only : PASS. Aucun changement de données persistant.
- La protection des mots de passe compromis doit être activée dans les paramètres Auth du projet (hors SQL et hors outils connectés disponibles). Ne pas prétendre qu'elle est activée.


- Reprise du test multi-paniers : fixture transactionnelle autonome, création d'une session de caisse via RPC, deux brouillons créés puis park/resume, isolation des versions et quantités. `cart_draft_multi_ticket.sql` exécuté sur Supabase : PASS, transaction rollbackée.


## Réconciliation des migrations locales/distance (13/12/2026)

- Nouveau comptage : 118 migrations distantes, 108 fichiers actifs locaux.
- Les 10 migrations distantes sans source locale restent les sept migrations fondatrices, deux migrations membership et la migration multi-panier ; leurs définitions ne sont pas reconstruites artificiellement.
- Les deux fichiers locaux hors historique ont été déplacés vers `supabase/patches/archive/` après comparaison avec les fonctions live. Ils ne seront pas pris en compte par `supabase db push`.
- Les deux migrations les plus récentes ont été renommées pour correspondre exactement aux versions attribuées par Supabase (`20261213214129`, `20261213214413`).
- Contrôle de correspondance : toutes les migrations locales actives sont appariées à l'historique distant par nom/version ; aucun reset ou repair n'a été exécuté. Baseline encore bloquée par les 10 sources manquantes.


## Validation native et correction rustfmt — 13/12/2026

- Sur le HEAD `c09b21d07fd98c0506d874e8386620cd895b2865`, le job Web (lint, tests domaine et build) est PASS. Le déploiement GitHub Pages du même SHA est PASS.
- Le job Windows natif a échoué avant compilation Rust : `cargo fmt -- --check` a détecté uniquement un bloc de tuple dans le test `health_status_distinguishes_ready_from_degraded` qui ne respectait pas rustfmt. Aucun diagnostic de compilation n'a encore été obtenu sur ce run.
- Correction purement formatage commitée sur `main` : `db03b6c6fd08aceb1788b8e60c79d641f3b75719`. Le workflow du nouveau HEAD doit confirmer le passage de rustfmt puis de la compilation native.
- Le job Android du run précédent était encore en cours au dernier relevé ; son statut final reste à contrôler. Ne pas considérer Android validé sur la seule base de ce run.
- Le runtime local reste volontairement limité à `GET /health`. L'authentification Rust, la vérification du membership et des magasins, les sessions locales et les opérations métier ne sont pas encore livrées. Aucun endpoint de vente/COD n'est exposé.


## Alignement exact des versions SQL — résultat vérifié (13/12/2026)

- Après comparaison exacte du nom de fichier `<version>_<name>.sql` avec les lignes Supabase, les 56 fichiers qui avaient un préfixe local différent ont été renommés atomiquement en une opération Git sur `main`.
- État final du contrôle : **118** entrées de migration distantes, **106** fichiers actifs locaux, **0** fichier local non apparié, **12** entrées distantes sans source locale exacte (**11 noms distincts**).
- Les 12 entrées absentes : 7 fondatrices, 2 membership, 2 versions dupliquées `system_owner_initial_organization_admin_assignment`, 1 multi-panier.
- Les trois fichiers historiques non sûrs ou ambigus restent archivés hors de `supabase/migrations`. Aucun `db push`, `migration repair`, reset DB/Auth/Storage n'a été exécuté.
- Cette correction rend le mapping des sources présentes exact, mais ne remplace pas les douze sources historiques absentes ; la baseline n'est donc toujours pas déclarée reproductible.


## Contrôle d'accès multi-organisation à l'initialisation de session — 13/12/2026

- Audit de `AuthGate.refreshSession` : la décision d'accès opérationnel ne regardait que `memberships[0]`. Un utilisateur membre de plusieurs organisations pouvait être bloqué si la première organisation n'avait aucun magasin actif alors qu'une autre en avait un ; inversement, un rôle courier dans la première organisation pouvait court-circuiter le contrôle des magasins pour les autres memberships.
- Correction de `src/auth/AuthGate.tsx` : séparation des memberships courier (accès aux commandes explicitement assignées) et des memberships staff ; vérification des magasins actifs sur l'ensemble des organisations staff via un filtre `IN`. Les memberships restent tous présents dans le contexte et aucun scope magasin n'est inventé.
- Contrôle Supabase en lecture seule : la table `member_store_scopes` existe, mais aucune ligne de scope n'est actuellement provisionnée. La correction n'interprète donc pas une liste vide comme une autorisation globale et ne change pas les permissions serveur/RLS.
- Tests ciblés : à confirmer par le workflow CI du commit ; aucune validation navigateur multi-comptes n'a été exécutée.

## Validation native Windows — correctif UUID SQLx (13/12/2026)

- Le pipeline du commit `a8d8fdd` confirme : typecheck TypeScript, tests domaine, build Web root/Pages et build APK Android réussis ; la compilation/tests Rust Windows échouent.
- Cause isolée dans `src-tauri/Cargo.toml` : le code COD et le runtime lient des `uuid::Uuid` aux requêtes PostgreSQL SQLx, mais la feature `uuid` de SQLx n'était pas activée.
- Correctif ciblé : activation de la feature SQLx `uuid`. Aucun changement de logique métier ni exposition d'endpoint.
- Validation attendue : relancer l'ensemble du pipeline sur `main`; ne pas considérer la correction validée avant succès des tests Rust Windows et de l'installateur natif.


## Validation native complète et clarification Android — 13/12/2026

- Sur le commit applicatif `913ab9a6b9d20c28f08f46cc5b21bac67350cf1b`, les trois jobs du workflow CI `49170425758` sont terminés avec succès : validation TypeScript/tests/build Web, tests Rust + installateur Windows NSIS, build APK Android.
- Le déploiement Pages `49170425780` du même SHA est également PASS. Le défaut SQLx UUID a donc été corrigé et la compilation native Windows est maintenant démontrée par CI.
- Un audit de `.github/workflows/ci.yml`, `package.json` et `src-tauri/src/lib.rs` confirme que le job Android utilise Capacitor 8 + Gradle et ne compile pas le runtime Tauri/Rust. Le runtime PostgreSQL embarqué est démarré par le shell Tauri desktop ; l'APK Android généré ne fournit donc pas encore de base locale PostgreSQL ni de client API LAN.
- Documentation corrigée dans `docs/LOCAL_POSTGRESQL.md` (commit `78ccc0d`) pour expliciter cette limite et éviter d'assimiler un APK compilé à un terminal Android local-first opérationnel.
- L'introspection RLS live confirme que `stores` est filtrée par `private.has_store_access` et que `member_store_scopes` possède ses propres politiques de lecture/écriture. Aucun changement de permissions n'a été appliqué sans scénario de test et besoin prouvé.
- État non terminé : aucune session locale Rust vérifiée, aucune API métier, aucun accès LAN, aucune transaction vente/stock/ledger, aucune synchronisation complète ni recette physique Android/Windows. Le COD reste un service interne non exposé. Ne pas ouvrir de route métier avant le pont d'authentification et les scopes tenant/store.


## Durcissement du workflow de release — 13/12/2026

- Revue de `.github/workflows/release.yml` : la version fournie par `workflow_dispatch` était interpolée directement dans un script Bash via `\u0024{{ inputs.version }}`. Le flux utilise maintenant des variables d'environnement et valide strictement le format SemVer `vMAJOR.MINOR.PATCH[-prerelease]` avant de produire les artefacts. Les tags sont également validés.
- Contrôle de cohérence documentaire : `docs/RELEASE_PIPELINE.md` indiquait encore qu'un APK debug pouvait être généré pour une release, alors que le workflow exige désormais un keystore et vérifie signature, alignement et taille. Le document précise maintenant que toute absence de secret ou échec de vérification bloque la publication.
- Commits sur `main` : `f3abbd2` (workflow) et `b4ace9e` (documentation). La CI complète précédente reste PASS sur `913ab9a6`; les commits récents modifient le workflow de release et la documentation, et doivent être revus avant toute création de tag. Aucune release n'a été publiée.


## Reprise par chantier — vérification configuration boutique (14/12/2026)

- Vérification du code sur `main` : `ShopSettingsPanel` est bien monté dans l'onglet `store_config`; les callbacks `onSaveShopConfig` et `onResetShopConfig` appellent `pos_update_shop_brand_settings` et ne confirment le succès qu'après réponse serveur.
- Vérification SQL du projet Supabase connecté : `pos_get_shop_brand_settings(uuid)` et `pos_update_shop_brand_settings(uuid,jsonb)` existent, sont `SECURITY DEFINER` avec `search_path` vide, et contrôlent l'identité authentifiée ainsi que le rôle Owner/Admin (Founder système autorisé).
- La RPC d'écriture valide les champs autorisés, les longueurs, le type du drapeau logo et l'URL du logo, verrouille l'organisation, met à jour `organizations.settings.shop_brand` et écrit un événement dans `audit_logs`.
- La RPC publique storefront ne renvoie que les champs de marque destinés au public (nom, slogan, logo, wilaya, commune, adresse, téléphone, email) ; les champs fiscaux et notes internes de ticket ne sont pas exposés dans le JSON public.
- La configuration boutique est donc considérée implémentée côté code et base. La recette manuelle avec un vrai compte Owner puis un compte non autorisé reste à exécuter avant clôture fonctionnelle complète.
- Chantier suivant engagé : zones et tarifs de livraison. L'écran Backoffice les affiche actuellement en lecture seule ; le handler local `handleUpsertZone` ne persiste rien et le callback n'est pas consommé par le formulaire. Le schéma actuel `delivery_zones` ne stocke que `name`, `country_code`, `regions`, `price_minor`, `is_active` ; les champs métier `freeThresholdMinor`, `minOrderMinor` et délai estimé ne sont pas persistés.
- Aucun changement de données métier ni de schéma n'a été effectué pendant cet audit.


## Clôture technique du chantier zones de livraison — 14/12/2026

- Schéma Supabase étendu de façon additive : seuil de gratuité, minimum de commande et délai estimé. La RPC `pos_upsert_delivery_zone` persiste les créations, modifications et désactivations ; elle vérifie le rôle Owner/Admin/Gérant ou Founder système, verrouille l'organisation, empêche les doublons actifs sur une même paire wilaya/commune (comparaison insensible à la casse) et écrit l'audit log. Exécution interdite à `anon`.
- Les zones peuvent couvrir une commune précise ou toute une wilaya (commune vide). La lecture Backoffice charge aussi les zones inactives afin de pouvoir les réactiver ou les modifier.
- Checkout serveur : correspondance exacte de commune avec repli sur la zone « toutes communes », contrôle transactionnel du minimum, calcul du seuil de livraison gratuite et snapshot du tarif réellement appliqué sur la commande.
- Catalogue public : expose uniquement les conditions commerciales nécessaires (frais, minimum, seuil gratuit, délai), sans données internes. La page storefront publique affiche le délai, le seuil gratuit et bloque la confirmation sous le minimum.
- Interface Backoffice : ajout, modification et désactivation de zones ; montants saisis en DZD et convertis en centimes ; zones visibles pour le magasin actif alors que leur configuration reste organisationnelle. L'aperçu checkout local est aligné sur la sélection de commune et préfère une zone précise à une zone globale.
- Migrations versionnées et présentes dans le dépôt : `20261213232600_delivery_zone_persistence.sql`, `20261213232702_checkout_delivery_zone_rules.sql`, `20261213233059_delivery_zone_commune_and_public_projection.sql`.
- Tests Supabase rollback-only exécutés avec succès : `delivery_zone_persistence.sql` (insert/update, désactivation, doublons case-insensitive, droits, zones toute-wilaya et projection publique), `populate_demo_checkout.sql` (minimum refusé et livraison gratuite), `public_storefront_privacy.sql`, `public_storefront_metrics.sql`.
- CI run `49179198774` sur le commit `4203d5a` : typecheck, tests métier et build Web PASS ; déploiement Pages `49179198925` PASS. Les jobs natifs Windows/Android de ce run ont été annulés par les pushes successifs. Une nouvelle validation complète est attendue après le dernier changement de formulaire « toute la wilaya ».
- Recette réelle avec comptes Owner/Admin/Gérant et utilisateur non autorisé, puis commande navigateur publique de bout en bout, reste à faire. Aucun jeu de données métier permanent n'a été créé par les tests SQL.

## Fiabilité Populate — 14/12/2026

- Audit du flux de création/nettoyage : chaque clic produisait auparavant une nouvelle clé d'idempotence. En cas de timeout réseau après commit serveur, une relance pouvait donc créer une nouvelle demande au lieu de rejouer la transaction initiale.
- PopulatePanel conserve maintenant la clé par organisation/magasin/preset dans sessionStorage jusqu'à confirmation du RPC. Le nettoyage conserve séparément sa clé par organisation/lot. Une erreur de transport ne renouvelle pas la clé ; si le stockage de session est bloqué, un cache mémoire maintient la même clé pendant la durée de vie du panneau.
- Après création ou nettoyage confirmé, le panneau rafraîchit la liste des lots et appelle refreshWorkspace pour actualiser les produits, commandes, fournisseurs et stocks du Backoffice. Un échec de rafraîchissement local est signalé explicitement sans prétendre que la mutation serveur a échoué.
- Commits sur main : bda2b8ce83368c7426af49f99ac7e06e4e6fab72 (idempotence + rafraîchissement) et c85e1782cf8115037015c6ff9b44c8aea7d99bb9 (fallback mémoire si sessionStorage indisponible).
- Le job CI a été relancé par les commits COD concurrents sur main. La validation du code Populate doit être lue sur un run qui termine sur un SHA contenant ces commits ; aucune validation CI complète n'est revendiquée ici.
- Limite restante : la recette navigateur réelle du clic Populate → catalogue public → nettoyage → catalogue actualisé reste à effectuer avec un compte Owner/Admin. Les tests SQL rollback-only ne remplacent pas cette recette.

## Idempotence des encaissements COD livreur — 14/12/2026

- Audit du formulaire livreur : la clé d'idempotence était régénérée à chaque ouverture de la modale et n'était conservée qu'en mémoire. Un timeout après commit serveur suivi d'un rechargement pouvait donc rejouer le paiement avec une nouvelle clé.
- La clé est maintenant persistée par organisation, membership livreur et commande dans sessionStorage ; elle reste identique après fermeture/réouverture de la modale et après erreur réseau. Un fallback mémoire est utilisé si sessionStorage est indisponible. La clé est supprimée uniquement après confirmation de la RPC serveur, puis une nouvelle clé sera créée pour un encaissement partiel ultérieur sur la même commande.
- Commit : e0cd5a23d66af6925c18709e371d99ac59c40d9f. Validation TypeScript/tests/build et build natif en attente du pipeline déclenché sur main.
- Recette externe toujours requise : simuler un timeout après commit, recharger la page, rejouer le même encaissement et vérifier qu'une seule ligne de collecte et un seul mouvement ledger existent. Le test SQL Rust/rollback ne remplace pas cette preuve de bout en bout.

## Corrections CI — typage COD et membership livreur optionnel — 14/12/2026

- Le premier pipeline après la persistance de la clé COD a détecté deux erreurs TypeScript : accès non gardé à la liste optionnelle `members` dans le rapprochement, et inférence trop étroite du type UUID de `useState` après élargissement de la clé récupérée depuis sessionStorage.
- Corrections : `members?.find(...)` et `useState<string>(...)`. Aucun contournement du compilateur ni assouplissement des contrôles. Commits : `6b0571a31fb22b790332e88ab4a563b9f07e37d5`, `91968783fc5aaad169585ca547abe5992c07f394`.
- Les runs intermédiaires ont été annulés par les commits successifs. Le pipeline sur le HEAD `9196878` est en attente ; validation finale à relever sur ce SHA ou un descendant contenant les deux corrections.

## Test de rejeu COD historique — correction et preuve live — 14/12/2026

- L'extension du test COD avait ciblé la mauvaise clé dans `mutation_receipts` : le checkout standard ajoute le préfixe `web:` à la clé de démonstration. Le test supprime maintenant le champ OTP avec la clé complète `web:demo:<batch>:<key>`, puis vérifie qu'un rejeu historique réémet un OTP et persiste son hash privé.
- L'assertion de confidentialité du bucket référence explicitement `storage.buckets.public` via un alias qualifié.
- `supabase/tests/cod_collection_and_reconciliation.sql` a été exécuté sur le projet Supabase connecté après correction : PASS, transaction rollback-only. Les scénarios incluent OTP invalide/valide, rejeu de collecte, sur-encaissement, rapprochement idempotent et refus des permissions non autorisées.
- Commit du test : `fd99ebb2220670bc07d811956ff1d3fef21d5e02`. Le pipeline CI du HEAD doit encore être vérifié après les derniers commits.

## Réconciliation des sources de migrations Supabase — 14/12/2026

- Nouvel audit exact du dépôt `main` et de l'historique Supabase : 118 fichiers SQL locaux actifs pour 130 entrées distantes. Après correction, 0 migration locale non appliquée et 0 mismatch version/nom ; 12 entrées distantes restent sans source locale exacte.
- Trois sources shop-brand ont été renommées pour retrouver les versions réellement appliquées : `20261213232100_shop_brand_settings_read_api`, `20261213232146_shop_logo_storage_only`, `20261213232208_shop_brand_member_read`.
- La migration distante `20261213233059_delivery_zone_commune_and_public_projection` avait pour source appliquée le contenu complet de l'ancien fichier local `20261213232800` (qui incluait aussi la correction checkout). Le fichier local `33059` avait été réduit à deux fonctions et ne représentait donc pas fidèlement la migration exécutée. La source complète a été restaurée sous le nom/version distant `33059`, et le doublon `32800` retiré du répertoire actif. Aucune migration n'a été appliquée, réparée ou rejouée pendant cette réconciliation.
- Les 12 sources historiques absentes sont : 7 migrations fondatrices POS, 2 membership, 2 versions de l'attribution initiale de l'admin système, et 1 migration multi-panier. Elles restent volontairement non reconstituées : le dépôt ne doit pas fabriquer de SQL historique à partir du seul nom distant.
- La preuve de contenu du journal Supabase repose sur l'historique version/nom et le contexte d'application précédent ; les sources historiques manquantes empêchent toujours de déclarer une baseline reproductible complète. Les tests COD, checkout, populate, zones, confidentialité publique et surface sécurité ont été exécutés séparément en rollback-only.
- Commits de réconciliation sur `main` : `92db7fdd`, `abed1a15`, `f1ee1c8f`, `c196fad2` (les commits create/replace intermédiaires sont conservés dans l'historique Git). Le pipeline doit être contrôlé sur le HEAD final.

## Immutabilité des preuves COD — 14/12/2026

- Le test SQL a démontré que la policy UPDATE conditionnelle ajoutée précédemment ne protégeait pas réellement les signatures déjà enregistrées : sa sous-requête sur `cod_collections` était soumise au RLS de la table et laissait passer une modification. La policy a été retirée entièrement plutôt que remplacée par une fonction de contournement RLS.
- La bucket `delivery-proofs` ne conserve que les policies INSERT et SELECT scoped au livreur affecté ou au management ; `storage.objects` a RLS activé et aucune policy UPDATE n'existe pour ce bucket. Le frontend utilise `upload(..., upsert:false)` ; une signature redessinée utilise une nouvelle clé et un nouveau chemin, sans modifier la preuve précédente.
- Migration appliquée sur Supabase : `20261213235838_block_cod_proof_updates.sql`. Le test `cod_collection_and_reconciliation.sql` passe après cette migration (rollback-only), et l'introspection live confirme : RLS `storage.objects=true`, 0 policy UPDATE COD, 2 policies INSERT/SELECT requises.
- Contrôle des résidus après tests COD : 0 collecte de test, 0 rapprochement de test, 0 mutation receipt de test, 0 commande COD de test, 0 preuve de test dans Storage.
- Audit exact post-réconciliation : 120 fichiers SQL locaux, 132 migrations distantes, 0 migration locale non appliquée, 0 mismatch version/nom ; les 12 sources historiques manquantes restent les mêmes que listées dans la section précédente.
- Limite de preuve : l'outil SQL a bloqué la tentative directe UPDATE utilisée comme sonde de test ; l'absence de policy UPDATE a été vérifiée par introspection. Le test SQL versionné vérifie la configuration de policy et tous les scénarios COD transactionnels.


## Chantier COD livreur — clôture technique en attente de CI finale — 14/12/2026

- Checkout Web : génération d'un OTP de remise à 4 chiffres par source aléatoire cryptographique ; seule l'empreinte SHA-256 et le compteur d'essais sont conservés dans `private.web_order_delivery_secrets`. Le code est renvoyé uniquement à la confirmation client, sur le storefront public et le storefront connecté. Un rejeu d'un ancien reçu idempotent sans OTP réémet un code et persiste son empreinte.
- Encaissement : la RPC `pos_record_cod_collection` verrouille la commande, vérifie le livreur affecté, le code OTP (5 erreurs maximum avant verrouillage temporaire), le solde restant, la clé d'idempotence et l'existence d'une preuve PNG privée. Elle met à jour le paiement/livraison, écrit l'événement de suivi et l'audit. Le livreur affecté est distingué de l'utilisateur qui a enregistré l'encaissement (`courier_uid` / `recorded_by_uid`).
- Preuve : bucket privé `delivery-proofs`, policies INSERT/SELECT limitées au livreur affecté et au management, aucun droit UPDATE pour rendre la preuve append-only. Le frontend utilise `upsert:false`, une clé stable par commande et un nouveau chemin lors d'une nouvelle signature ; les URLs signées sont temporaires.
- Rapprochement : la RPC `pos_reconcile_courier_cod` verrouille le périmètre magasin/livreur, calcule le total non rapproché, exige une justification en cas d'écart, marque les collectes et écrit l'audit dans une transaction idempotente. Le Backoffice expose le formulaire, le montant attendu et l'historique ; les collectes et rapprochements sont rechargés et diffusés par Realtime.
- Recette SQL rollback-only exécutée après les migrations : `cod_collection_and_reconciliation.sql`, `demo_checkout_rpc_boundary.sql`, `populate_demo_checkout.sql`, `public_storefront_privacy.sql`, `public_storefront_metrics.sql`, `delivery_zone_persistence.sql` — toutes PASS. Le test COD couvre OTP invalide/valide, réémission legacy, hash privé, limite de montant, idempotence/rejeu/conflit, preuve privée append-only, attribution acteur/livreur, rapprochement avec justification, RLS et refus des permissions non autorisées.
- Limite restante avant clôture définitive : le pipeline CI doit être relu sur le HEAD actuel de `main`. Le run précédent a échoué sur un test de rejeu de domaine avant le correctif qui place désormais la vérification d'idempotence avant le contrôle du solde ; il ne constitue pas la validation du HEAD actuel. La recette navigateur réelle avec un compte livreur et un compte manager reste à effectuer.


## Populate — revalidation intégrée génération → catalogue → checkout → nettoyage — 14/12/2026

- Relecture de `src/components/PopulatePanel.tsx` sur `main` : les presets petit/standard/complet, l'appel RPC de génération, la liste des lots, le nettoyage par lot, les clés d'idempotence conservées après erreur réseau et le rafraîchissement du workspace sont câblés. Le nettoyage informe explicitement que le ledger append-only est préservé et que les entités utilisées par des opérations métier sont protégées.
- Réexécution sur le projet Supabase connecté des scripts versionnés, sans erreur SQL :
  - `supabase/tests/populate_demo_data.sql` : génération transactionnelle, rejeu idempotent, catégories/marques/produits, fournisseurs, bons de commande/réceptions, stocks/ledger, commandes, projection storefront publique (12 produits du preset small), absence de métriques internes exposées, droits anon, nettoyage, conservation du ledger, protection des références panier et convergence d'un nettoyage partiel.
  - `supabase/tests/populate_demo_checkout.sql` : génération, disponibilité du produit et stock, refus du minimum de livraison, application du seuil livraison gratuite, commande COD de démonstration, rejeu idempotent sans double mouvement stock, isolation client/tenant, refus du checkout standard pour produit demo, désactivation du checkout demo, nettoyage complet et compensation ledger.
  - `supabase/tests/demo_checkout_rpc_boundary.sql` : frontière RPC sous rôle authenticated, refus du checkout standard sur produit demo et autorisation limitée de la RPC demo.
- Contrôle post-tests en lecture seule : aucun lot de test résiduel, aucune commande de checkout de test, aucun lot de test de frontière RPC. Les données préexistantes de l'organisation boutique sont inchangées : son lot Populate actif et ses commandes préexistantes sont toujours présents ; le second tenant reste sans magasin. Les flags storefront/checkout n'ont pas été modifiés durablement.
- CI et déploiement sur le HEAD `42d7464b28276a188e563d2fc9a75d3dd7205769` : CI run `49235009597` PASS ; déploiement Pages `49235009689` PASS ; workflow CD `49235022522` PASS.
- Limite bloquante pour la clôture E2E complète : aucun tenant jetable avec magasin/dépôt et zone de livraison n'est disponible. L'organisation avec ces prérequis est déjà une boutique publique et contient un lot demo actif ; le second tenant ne possède ni magasin ni dépôt. Une recette persistante ou un clic navigateur sur le tenant public risquerait de toucher les données et commandes visibles. Aucun navigateur authentifié / session Owner de test n'est disponible dans cette exécution. Les tests SQL rollback-only valident le contrat serveur complet mais ne prouvent pas encore le parcours visuel réel dans le navigateur.
- Statut : **clôture serveur et CI validée ; parcours navigateur Owner → génération → storefront/catalogue → checkout → nettoyage reste ouvert**. Ne pas créer de données persistantes ni nettoyer le lot actif existant pour forcer la clôture. Préparer un tenant de recette isolé (magasin, dépôt, zone, compte Owner) puis exécuter la recette navigateur et contrôler les résidus après suppression.


## Reprise du chantier Populate — 14/12/2026

- Reprise vérifiée directement sur `main` : HEAD avant cette entrée `353534f80a43b770cc6b798cca996e6324c23364`. Le commit contient des corrections documentaires de l'audit Owner/Sessions ; le commit Populate précédent `6f3aece` reste dans son historique. Aucun changement de code métier ni mutation persistante de données n'a été réalisé pendant cette reprise.
- Inventaire Supabase en lecture seule : 6 organisations, 3 magasins, 3 dépôts et 3 lots Populate. Une seule organisation active possède magasin/dépôt et vitrine publique ; elle possède déjà un lot Populate actif et un lot nettoyé. L'autre organisation active ne possède ni magasin ni dépôt. Les autres organisations sont archivées. **Aucune cible jetable et isolée n'est disponible** ; ne pas utiliser la boutique publique existante ni réactiver une organisation archivée pour une recette.
- Les RPC de création confirment le verrou d'accès : `pos_create_organization` exige une session `private.is_system_owner()`; `bootstrap_organization` est explicitement désactivée (`self_service_owner_bootstrap_disabled`). Une organisation de test persistante ne peut donc pas être créée proprement sans compte Owner authentifié et parcours autorisé. Aucun contournement SQL n'a été tenté.
- Le dépôt ne déclare pas Playwright ni un script E2E navigateur dans `package.json` ; le répertoire `tests/` ne contient qu'un dossier `fixtures/`. Aucun outil de navigateur authentifié n'est disponible dans la session. Les tests SQL rollback-only déjà consignés valident les invariants serveur, mais ne remplacent pas la recette Owner → génération → storefront → checkout → nettoyage dans un navigateur réel.
- Vérification CI du SHA `353534f` au moment de cette reprise : job Web (TypeScript, tests domaine/unitaires et build Web) PASS ; Pages PASS ; jobs Windows Rust et Android encore en cours. Ne pas déclarer la CI complète avant la fin des deux jobs natifs.
- Contrôle complémentaire de l'advisory Supabase : `private.web_order_delivery_secrets` a RLS désactivé. Le contrôle effectif des privilèges n'a observé aucun accès de table SELECT/INSERT/UPDATE pour `anon` ou `authenticated` ; `anon` n'a pas USAGE sur le schéma `private`, et seuls les privilèges du rôle `postgres` sont présents sur la table. L'alerte RLS reste à traiter comme durcissement en défense en profondeur, mais les preuves actuelles ne confirment pas l'exposition directe annoncée par le texte générique de l'advisory. **Aucune activation automatique de RLS sans politiques vérifiées.**
- **Statut Populate : BACKEND_SQL_VALIDATED / BROWSER_E2E_BLOCKED_EXTERNAL.** Le chantier reste ouvert uniquement sur la recette navigateur isolée et l'obtention d'une CI complète sur le SHA final. Les données métier existantes sont intactes ; aucun lot existant n'a été nettoyé.
- Prochaine action unique : disposer d'un compte Owner de recette et d'une cible de test dédiée (ou d'un environnement Supabase de staging), puis exécuter le parcours navigateur complet et vérifier l'absence de résidus après nettoyage.


## Correctif authentification Google Android — 14/12/2026

- Diagnostic confirmé dans `src/auth/googleNative.ts` : `initializeGoogleNative()` lit `import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID` au runtime. La valeur doit donc être injectée au build Vite ; la seule activation `google: true` dans Capacitor ne fournit pas le Client ID.
- Le workflow CI Android transmettait déjà `VITE_GOOGLE_WEB_CLIENT_ID` depuis `vars` ou `secrets`, mais n'en vérifiait pas la présence. Un APK pouvait donc être construit avec une valeur vide et échouer seulement au démarrage de l'authentification.
- Corrections commitées directement sur `main` :
  - `.github/workflows/ci.yml` : échec explicite avant build Android si le Client ID Web est absent.
  - `.github/workflows/release.yml` : même garde avant génération de l'APK de release.
  - `scripts/prepare-android.mjs` : vérification bloquante pour les builds Android locaux et CI, avant modification des fichiers natifs.
  - `src/auth/googleNative.ts` : message runtime précisant qu'il faut le Client ID OAuth de type **Application Web**, et non le Client ID Android.
- Configuration attendue : GitHub → Settings → Secrets and variables → Actions → Variables → New repository variable : nom `VITE_GOOGLE_WEB_CLIENT_ID`, valeur du client OAuth **Web** Google Cloud se terminant généralement par `.apps.googleusercontent.com`. Cette valeur est un identifiant client public, pas un secret. Le même nom doit être présent dans le `.env.local` des builds locaux (le fichier est ignoré par Git).
- La configuration Google Cloud doit aussi contenir un client OAuth Android pour le package `<ANDROID_APPLICATION_ID>` et les empreintes SHA-1 debug/release correspondantes ; les clients Web et Android doivent être autorisés dans le fournisseur Google de Supabase.
- Limite : l'outil GitHub connecté ne permet pas de lire ou créer les variables Actions (endpoints sensibles non exposés). La valeur réelle de `VITE_GOOGLE_WEB_CLIENT_ID` n'a donc pas pu être vérifiée ni ajoutée par cette intervention. Le prochain build Android échouera volontairement avec un message explicite tant que la variable ne sera pas renseignée.
- Validation : revue des chemins d'injection CI/release, du module d'authentification natif et du script de préparation. Les workflows du SHA final doivent encore être exécutés ; aucune réussite de build APK n'est revendiquée à ce stade.


## Reprise — CI authentification native et audit du runtime local — 14/12/2026

- HEAD de `main` revalidé : `efac9a4f6a5994e1da0bc65651812b3478a530f1` (`fix: format Tauri command handler`).
- CI run `49291806525` (#1533), déclenché sur ce SHA : **SUCCESS**. Les trois jobs sont terminés avec succès : lint/tests domaine/build Web, build Android natif APK, build Windows Rust natif. Les runs précédents annulés ne sont pas utilisés comme preuve ; c'est bien le run du HEAD actuel qui valide ces trois jobs.
- Audit du runtime dans `src-tauri/src/local_runtime.rs` et `src-tauri/src/lib.rs` :
  - PostgreSQL embarqué version majeure 18, base locale `pos_local`, compte applicatif `pos_app`, pool SQLx et arrêt gracieux sont déjà présents.
  - L'API Axum est actuellement liée à `127.0.0.1:8765` ; elle n'est donc pas encore exposée au LAN.
  - La seule route HTTP actuellement enregistrée est `GET /health`. Elle contrôle `SELECT 1` et retourne l'état PostgreSQL.
  - Aucun middleware/session locale, aucune route métier HTTP, aucun pairing LAN ni mécanisme de révocation n'est encore raccordé à cette API.
  - Le frontend Tauri peut lire le statut du runtime via la commande `get_local_runtime_status`. La vérification Supabase Auth native renvoie une identité vérifiée, mais le code observé ne crée pas encore de session POS locale persistante à partir de cette identité.
- Audit de la frontière LAN : `src-tauri/src/server_role.rs` ne fait qu'évaluer des annonces de serveurs par organisation/cluster. Son commentaire précise qu'une annonce Active n'est pas une preuve de fencing/lease et ne doit pas autoriser des écritures. Aucun protocole d'élection ou de lease n'est implémenté par ce module.
- Audit licence : le vérificateur Ed25519 de `src-tauri/src/license.rs` est présent et vérifie signature, installation, empreinte de clé, challenge, quotas et dates. Les fixtures de test emploient encore des identifiants textuels `tpm-key-fingerprint-test` ; ce sont des données de test, mais ce vocabulaire est à nettoyer/aligner avec la décision projet **sans TPM**. Aucune activation ni licence persistante n'a été créée pendant cet audit.
- Aucun accès SQL Supabase ni mutation de données métier n'a été effectué pendant cette reprise. Aucune route métier locale n'a été activée.
- Prochaine étape technique : concevoir et implémenter d'abord le cycle de session locale (échange d'identité vérifiée contre jeton opaque aléatoire, stockage de hash côté serveur, expiration, révocation, rotation et scope organisation/magasin), avec tests unitaires et sans exposer l'API au LAN. L'exposition LAN et les écritures métier restent interdites tant que pairing, authentification client et lease/fencing ne sont pas démontrés.
- Statut : **CI_NATIVE_AUTH_GREEN / LOCAL_POSTGRES_READY_HEALTH_ONLY / LOCAL_SESSION_NOT_IMPLEMENTED / LAN_NOT_EXPOSED**.


## Session locale native — première tranche implémentée — 14/12/2026

- Ajout de la migration `20261214100000_local_sessions.sql` : table persistante `pos_local_sessions`, hash SHA-256 unique du jeton, utilisateur Auth UUID, dates de création/expiration/dernière activité et révocation. Index partiel pour les sessions actives. Le rôle local `pos_app` reçoit les privilèges nécessaires.
- Ajout de `src-tauri/src/local_session.rs` : jeton opaque de 64 caractères hexadécimaux issu de deux UUIDv4 indépendants, seul son hash SHA-256 est persisté ; TTL fixe de 8 heures ; validation de forme, authentification avec rejet des jetons expirés/révoqués, mise à jour de dernière activité, révocation liée au propriétaire.
- `LocalRuntimeControl` publie le pool PostgreSQL uniquement après initialisation et le retire à l'arrêt. Les commandes Tauri `create_local_session`, `verify_local_session` et `revoke_local_session` utilisent ce pool.
- Le frontend Windows vérifie toujours le bearer Supabase dans Rust, échange ensuite l'identité confirmée contre une session locale, réutilise uniquement une session locale non expirée appartenant au même utilisateur et révoque la session lors de la déconnexion. Le jeton reste en mémoire React et est transmis via le contexte d'organisation ; aucun stockage localStorage/sessionStorage du jeton.
- Tests unitaires ajoutés pour la génération, l'entropie/format et le hash du jeton ; les scénarios DB (expiration, révocation, propriétaire, persistance après redémarrage) restent à exécuter contre PostgreSQL 18 en CI/intégration.
- Nettoyage des fixtures de licence : suppression des chaînes de test TPM, remplacées par un identifiant de clé d'installation. Aucun TPM n'est requis ni introduit.
- **Limite de sécurité explicite :** cette session prouve l'identité locale, mais n'accorde aucun tenant, magasin, rôle ni droit d'écriture. Les commandes métier, routes API et accès LAN ne doivent pas se baser sur cette session seule. La prochaine tranche doit lier l'autorisation aux memberships réels et aux magasins actifs, avec résolution serveur et tests d'isolation, avant toute route de mutation.
- Aucune donnée métier existante n'a été modifiée ; aucune donnée de recette persistante n'a été créée.
- Statut : **LOCAL_SESSION_IDENTITY_IMPLEMENTED / TENANT_SCOPE_NOT_GRANTED / BUSINESS_API_CLOSED / LAN_CLOSED**.


## Revalidation session locale après refetch — 14/12/2026

- Refetch GitHub `main` : branche active confirmée, HEAD après corrections locales `994e52f24250545b7ffae64a6b6a5d3e4d22678b`.
- Le run #1545 sur le commit initial de session a été annulé par les pushes successifs ; il ne prouve donc pas la compilation du nouveau backend. Son job Web a réussi et son job Android a réussi avant annulation ; le job Windows n'a pas atteint la compilation de `src-tauri`.
- Défaut de compilation anticipé à partir du code : les structures de session dérivent `Serialize` et contiennent `Uuid`, mais la dépendance `uuid` n'activait pas sa feature `serde`. Correction : feature `serde` ajoutée dans `src-tauri/Cargo.toml`.
- Tests unitaires améliorés : validation stricte extraite dans `validate_token`, avec tests réels des longueurs incorrectes, caractères non hexadécimaux, LF et format valide. Le test précédent vérifiait seulement des expressions booléennes locales et ne testait pas la fonction de production.
- Correction du cycle de vie : la session native est désormais aussi révoquée lors d'un événement Supabase `SIGNED_OUT` déclenché hors du bouton de déconnexion (expiration/fermeture de session externe). L'échec de révocation ne bloque pas la déconnexion ; le TTL de 8 h reste le filet d'expiration.
- Limites restantes : pas encore de test d'intégration PostgreSQL pour expiration/révocation/persistance après redémarrage ; pas de liaison d'autorisation organisation/magasin ; le jeton reste en mémoire du processus React et n'est pas restauré après redémarrage (une nouvelle session est créée après reconnexion). Aucun endpoint métier ni écoute LAN activés.
- Validation actuelle : les runs #1548 (CI) et #1525 (Pages) sont déclenchés sur le HEAD ci-dessus mais encore en attente au moment de cette note. Ne pas annoncer le build Rust réussi avant la fin du job Windows et du sous-étape `cargo test --manifest-path src-tauri/Cargo.toml`.
- Aucun accès Supabase distant ni mutation de données métier effectué. Aucune donnée de recette persistante créée.
- Statut : **LOCAL_SESSION_CODE_HARDENED / WEB_AND_ANDROID_PRIOR_RUNS_GREEN / WINDOWS_RUST_VALIDATION_PENDING / TENANT_AUTHORIZATION_NOT_IMPLEMENTED**.


## Correctif de validation locale — 14/12/2026

- La revue du refetch a révélé un défaut introduit dans l'extraction du validateur : `validate_token` s'appelait récursivement au lieu d'appliquer la vérification de longueur/hexadécimal. Correction sur `main` : le helper réalise désormais le contrôle strict et `authenticate_session` l'appelle directement.
- Le cas de test LF a été corrigé pour injecter un véritable caractère de nouvelle ligne, et non les deux caractères littéraux antislash+n.
- Les tests unitaires précédemment présents ne doivent pas être considérés comme passés avant exécution CI sur le nouveau HEAD. Le run #1549 concernait le HEAD précédent et a été interrompu lors des pushes ; les runs du nouveau HEAD doivent confirmer Rust Windows.
- Statut : **TOKEN_VALIDATOR_RECURSION_FIXED / NEWLINE_CASE_FIXED / CI_PENDING**.


## Reprise CI session locale — correction du formatage Rust — 14/12/2026

- Refetch confirmé : `main` était au commit `bf079418ad161e7d69e6f789e688d9b65db813b3`.
- Le run CI #1557 a confirmé le lint, les tests métier Web, les builds Web et Android, ainsi que les tests `pos-core`, `pos-infra` et `desktop-native`. Le job Windows a échoué avant les tests `src-tauri` : `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` signalait uniquement le formatage de l'appel à `database_pool()` dans `src-tauri/src/lib.rs`.
- Correction ciblée du formatage dans `src-tauri/src/lib.rs`. Aucun changement fonctionnel ni accès aux données.
- Les tests `src-tauri` et le build Tauri Windows restent non vérifiés ; le run #1557 est rouge et doit être remplacé par une CI verte sur le commit correctif.
- PostgreSQL d'intégration, cycle persistant de session et recette sur poste Windows réel restent ouverts. Aucun droit organisation/magasin ni accès LAN n'est accordé par ce travail.
- Statut : **RUST_FMT_ROOT_CAUSE_IDENTIFIED / FORMAT_FIX_COMMITTED_PENDING_CI / LOCAL_SESSION_DB_INTEGRATION_OPEN**.


## Revalidation complète CI et livraison v1.0.9 — 14/12/2026

- Refetch de `main` confirmé : HEAD `08b5b4bc7a629f3485250e896919fc1beaa82dfa`.
- CI #1560 terminée avec succès sur ce HEAD : lint/typecheck, tests Web, builds Web (racine et sous-chemin Pages), build APK Android, formatage Rust, tests `pos-core`, `pos-infra`, `desktop-native` et tests `src-tauri` tous réussis.
- Le job Windows a exécuté avec succès `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` et `cargo test --manifest-path src-tauri/Cargo.toml`. Cela clôt le défaut de formatage précédent et confirme la compilation/test Rust de ce backend, mais ne constitue pas une recette sur poste Windows physique.
- Pages #1537 : succès. CD #15 : succès pour Web/PWA, APK Android, binaire Windows natif et publication de la release versionnée.
- Release GitHub `v1.0.9` publiée avec les artefacts Windows portable ZIP/EXE, APK Android et archives Web. Les sommes SHA-256 sont présentes dans les métadonnées des artefacts.
- Limite inchangée : les tests unitaires Rust ne remplacent pas les tests d'intégration PostgreSQL. Les scénarios DB de session (hash seul, expiration, révocation, mauvais propriétaire, mise à jour last_seen, persistance après redémarrage) ne sont pas encore démontrés par un PostgreSQL éphémère en CI.
- Aucun endpoint métier local, aucun pairing LAN, aucune réplication ni autorisation tenant/magasin n'a été activé par cette livraison.
- Aucun accès Supabase distant, aucune mutation de données métier et aucune donnée de démonstration persistante créés.
- Statut : **CI_1560_GREEN / PAGES_1537_GREEN / CD_15_GREEN / V1_0_9_RELEASE_PUBLISHED / LOCAL_SESSION_DB_INTEGRATION_OPEN**.

## Reprise Populate — contrôle live après CI v1.0.9 — 14/12/2026

- Refetch direct de `main` : HEAD `8b9ef116f5b274caccac9714eb23e1564c04baad`. Le dépôt ne contient qu'une branche autorisée, `main`.
- CI #1561 sur ce SHA : PASS pour lint/typecheck, tests domaine, builds Web racine/Pages, APK Android, formatage/tests Rust (`pos-core`, `pos-infra`, `desktop-native`, `src-tauri`) et build Windows natif. Les trois jobs du workflow sont terminés avec succès.
- Release GitHub `v1.0.9` présente : EXE Windows, ZIP portable, APK Android, archives Web et fichier SHA256SUMS publiés. Aucun test sur appareil/poste physique n'est déduit de ces artefacts.
- Projet Supabase `mevzxtxsctuxmogywwyw` : `ACTIVE_HEALTHY`, PostgreSQL 17.12. Lecture seule avec le rôle `postgres` : 1 utilisateur Auth, 0 membership, 0 organisation, 0 magasin, 0 produit, 0 lot Populate. `public.demo_population_batches` est vide. L'historique Supabase retourne 149 migrations appliquées.
- Ce snapshot contredit les relevés antérieurs consignés dans ce fichier (6 organisations / 3 magasins / 3 lots à une reprise précédente). La cause de l'écart n'est pas établie ; ne pas conclure à une suppression intentionnelle ni tenter de restaurer/seed automatiquement.
- Le test `populate_demo_data.sql` exige une organisation active, un magasin, un dépôt et un Owner/Admin sans inventaire ouvert ; `populate_demo_checkout.sql` exige en plus une zone de livraison. Ces prérequis ne sont pas présents dans le snapshot live. Les tests SQL rollback-only et la recette persistante ne peuvent donc pas être revalidés sur ce projet à cet instant sans environnement/cible de recette.
- Aucun SQL DDL/DML, seed, activation de vitrine/checkout, création d'organisation, nettoyage de lot ou changement Auth n'a été exécuté pendant cette reprise. Les contrôles ont été strictement en lecture seule.
- `get_issues(type=all,severity=critical)` retourne 0 finding critique ; les contrôles sécurité/performance/santé sont marqués complets. Cela ne remplace pas les tests Populate qui requièrent un tenant.
- **Statut : CODE_CI_RELEASE_GREEN / POPULATE_UI_AND_RPC_PRESENT / LIVE_TENANT_PRECONDITION_MISSING / BROWSER_E2E_BLOCKED_EXTERNAL.** Le prochain pas sûr est de rétablir ou fournir un tenant de recette autorisé (organisation, magasin, dépôt, zone et compte Owner/Admin) ou de connecter un projet Supabase de staging ; ensuite seulement relancer les tests rollback-only et la recette navigateur complète. Ne pas utiliser une boutique de production ni nettoyer un lot préexistant.


## Audit approfondi du dépôt et correctif APK Android — 14/12/2026

- Refetch de main avant cette intervention : 6d96f270efec2f1ef3dbed6b4d124b14e382b421. Aucun issue GitHub ouvert ni pull request ouverte ; la branche main n'a pas de protection ni de checks requis.
- Analyse de l'APK réel issu du workflow CD run 49309115070 / run number 16 : artefact android-apk de 8 810 533 octets, package <ANDROID_APPLICATION_ID>, versionName 1.0.10, versionCode manifeste 1 alors que le workflow injectait ANDROID_VERSION_CODE=16. La signature APK v2 est valide, zipalign passe, un seul signataire est présent. Empreinte certificat SHA-256 e57980e5f0f4835c0d8113c2de1536a2c0aba0199f3788c4440dcc5067d37f62, SHA-1 6fbd7e301cd344c907bb144f33c3b5ecfb08cb53. Le job précédent v1.0.9 utilise le même certificat : aucun changement de keystore/certificat entre ces deux builds.
- Cause racine code identifiée : scripts/prepare-android.mjs utilisait une expression de remplacement versionCode incorrectement échappée ; elle ne modifiait pas la valeur Gradle par défaut. Le script vérifiait versionName uniquement et laissait passer un APK dont le manifeste avait toujours versionCode=1. En plus, la release utilisait le numéro de run GitHub alors que les builds locaux utilisaient une formule sémantique proche de 1 000 000 pour la version 1.0.0 ; une release à code 1 ou 16 pouvait donc être refusée comme downgrade face à un APK debug/local. Le code d'erreur exact affiché par le téléphone n'a pas été fourni, donc l'attribution de toute tentative d'installation à cette seule cause reste à confirmer sur appareil.
- Correctifs committés sur main :
  - ajout de scripts/android-version.mjs avec calcul sémantique unique du versionCode (major × 1 000 000 + minor × 1 000 + patch) et validation stricte du versionName ;
  - ajout de scripts/android-version.test.mjs couvrant la syntaxe Groovy, la syntaxe avec =, les déclarations manquantes et les codes invalides ;
  - scripts/prepare-android.mjs appelle le helper et échoue si les versions ne sont pas appliquées ;
  - .github/workflows/release.yml vérifie le package, le versionCode sémantique et le versionName dans le manifeste APK final avec aapt, puis installe et lance l'APK sur un émulateur API 35 avant publication ;
  - .github/workflows/ci.yml installe et lance également l'APK debug sur un émulateur API 35 ;
  - README et docs/RELEASE_PIPELINE.md réalignés sur les artefacts Windows réellement produits.
- Le premier test CI de la nouvelle fonction a détecté une vérification post-patch trop stricte pour la syntaxe Gradle avec =. Le helper a été corrigé pour supporter les deux formes. Le run 49310953962 (#1571) est donc un échec de test attendu avant cette correction, pas une validation du code final. Le run déclenché sur le SHA 6d96f270 (#1575) doit être vérifié avant de déclarer le correctif validé.
- Limite APK : l'artefact v1.0.10 déjà produit n'est pas corrigé rétroactivement. Le prochain build v1.0.11 doit confirmer dans le manifeste versionCode=1000011 (supérieur au code sémantique 1000010 de v1.0.10), puis réussir l'installation émulateur et une recette sur appareil physique. Aucun nouveau tag n'a été créé pendant cette intervention.
- Limite Android restante : le test émulateur vérifie l'installation et le démarrage du paquet ; il ne remplace pas la recette sur le téléphone réel, l'authentification Google native, les mises à jour depuis chaque version distribuée, ni la vérification du message Android exact en cas d'échec.
- Compatibilité de signature : un APK debug est signé avec le certificat debug et un APK de release avec le keystore de release. Android refusera la mise à jour par-dessus un APK debug si les certificats diffèrent ; une désinstallation peut alors être nécessaire et efface potentiellement les données locales. Les releases v1.0.9 et v1.0.10 partagent bien le même certificat release.
- Audit Supabase en lecture seule : projet mevzxtxsctuxmogywwyw, ACTIVE_HEALTHY, PostgreSQL 17.12 ; snapshot actuel : 1 utilisateur Auth, 0 organisation, 0 magasin, 0 dépôt, 0 lot Populate, 1 entrée dans private.system_owners. Aucune donnée métier ni migration n'a été modifiée.
- L'advisory private.web_order_delivery_secrets signale RLS désactivé. Introspection SQL : aucune policy sur cette table ; aucun privilège SELECT/INSERT/UPDATE pour anon ou authenticated ; aucun USAGE de private pour anon. Le rôle authenticated possède USAGE sur private mais aucun privilège sur cette table. Le risque d'accès direct par les rôles API n'est donc pas démontré, mais le RLS reste une défense en profondeur absente. Ne pas activer RLS sans examiner les fonctions d'accès et définir les politiques appropriées.
- Autres constats Supabase : 2 fonctions SECURITY DEFINER exécutables par anon (RPC storefront prévues publiques), 71 fonctions SECURITY DEFINER exécutables par authenticated à revoir sémantiquement une par une sans révocation globale, 8 alertes initplan RLS, 3 FK sans index couvrant, 76 index signalés inutilisés (à corréler avec la charge réelle avant toute suppression). Les tables privées sans policy et tables internes RLS sans policy sont intentionnelles si les grants restent absents.
- Migrations Supabase : rapprochement exact après renommage des 8 fichiers de compte client vers leurs versions distantes effectives. Le dépôt contient 137 fichiers actifs pour 149 entrées distantes ; 0 mismatch version/nom et 0 migration locale non appliquée ; 12 sources historiques distantes restent sans fichier local. Renommages committés dans 8ac9b65e4b6714ca042d87e6134355fa349d1d75. La baseline globale n'est pas reproductible tant que les 12 sources manquantes ne sont pas récupérées.
- Chantiers métier toujours ouverts : Populate génération → catalogue → checkout → nettoyage est validé côté SQL/CI mais recette navigateur Owner/storefront/checkout/nettoyage bloquée par l'absence de tenant isolé ; COD livreur et zones de livraison attendent une recette navigateur avec livreur/manager/Owner ; tests Storage/Realtime et isolation multi-tenant avec deux sessions réelles restent à faire ; System Owner doit être confirmé par l'opérateur.
- Chantier local-first : session locale native implémentée (hash seul, TTL, révocation) mais aucun scope tenant/magasin/rôle accordé ; API métier locale non exposée, LAN/pairing/lease/fencing fermés ; intégration PostgreSQL des scénarios expiration/révocation/propriétaire/persistance après redémarrage à ajouter ; réplication et tests de coupure/rejeu/conflits non livrés.
- Chaîne de livraison : le workflow Windows publie actuellement un binaire Rust/egui et un ZIP portable ; il ne génère pas d'installateur Tauri/NSIS malgré d'anciennes mentions documentaires, corrigées dans README et docs/RELEASE_PIPELINE.md. Le dépôt n'a pas de package-lock.json ; les workflows utilisent npm install, donc les dépendances ne sont pas verrouillées de façon reproductible.
- Recommandations de gouvernance : activer une protection de main avec checks CI requis et revue avant merge si compatible avec la politique de travail direct sur main ; créer/committer un package-lock.json via npm réel ; maintenir un staging isolé pour E2E ; ne pas ouvrir l'API LAN avant autorisation tenant + pairing + lease/fencing + tests A/B.
- Statut au moment de cette entrée : APK_VERSIONCODE_ROOT_CAUSE_FIXED_IN_CODE / CI_FINAL_PENDING / RELEASE_V1_0_11_NOT_BUILT / POPULATE_BROWSER_E2E_BLOCKED_EXTERNAL / LOCAL_BUSINESS_API_NOT_IMPLEMENTED.
- Prochaine action unique : attendre et vérifier la CI complète sur le HEAD stabilisé, corriger tout échec avant de produire le prochain APK de release.


## Correctif Google Sign-In — 14/12/2026

- Investigation des journaux Supabase Auth : plusieurs callbacks OAuth Web échouent en HTTP 500 avec \`invalid_client\` / \`The provided client secret is invalid\`. Des connexions Android par \`grant_type=id_token\` ont toutefois abouti en HTTP 200.
- Diagnostic distinct : au moment du contrôle, 3 utilisateurs Google avaient été créés/connectés dans les dernières 24 h, sans membership organisationnel actif ; aucune organisation active n'était présente. Le compte lié à la tentative suivie est enregistré dans \`private.system_owners\`. Le succès Auth doit donc être suivi d'une actualisation explicite des droits dans le client.
- \`src/auth/googleNative.ts\` : évite l'étape Google API Authorization susceptible de rester suspendue, car POS n'utilise que l'ID token ; supprime les scopes OIDC par défaut redondants ; exige une session Supabase persistée après \`signInWithIdToken\`.
- \`src/auth/AuthGate.tsx\` : après connexion Android, relit la session et appelle explicitement \`refreshSession\` ; affiche également les erreurs OAuth de callback et identifie le Client Secret invalide.
- Documentation de diagnostic et d'exploitation mise à jour dans \`docs/SUPABASE_AUTH_SETUP.md\`.
- Correctifs committés sur main : \`b554adf\`, \`e6ba45d\`, \`72abfa1\`, documentation \`0d3e018\`.
- Limite externe restante : le Client Secret Google Web enregistré dans Supabase doit être remplacé dans le Dashboard par la valeur active du client OAuth Web Google Cloud. Cette valeur secrète n'est pas accessible via le dépôt et ne doit jamais être commitée ou exposée en variable Vite.
- Validation CI déclenchée sur main ; attendre la fin des jobs avant de déclarer le build certifié. Une recette réelle sur Android et une nouvelle connexion PWA après correction du secret restent nécessaires.


## Refonte UX de l’administration Founder — 14/12/2026

- Interface de la console Founder restructurée sur `main` : en-tête avec état Founder vérifié, indicateurs alimentés par les listes chargées, schéma hiérarchique Founder → compte acheteur → organisations et stepper en quatre étapes.
- Ajout d’explications contextuelles pour la création d’un compte acheteur, la portée des rôles, les quotas/licences, le cycle de vie des organisations et les limites de la prévisualisation de fusion.
- Les handlers Supabase, RPC, formulaires, règles d’autorisation, archivage/restauration, attribution Admin et déconnexion sont conservés ; aucune mutation métier ni migration SQL n’a été introduite.
- Animations d’entrée et pulsation discrète limitées à `opacity/transform`, avec désactivation via `prefers-reduced-motion`.
- Commits applicatifs sur `main` : `f271bcd079e0753e8bab1b3a181ec46847afc3d4` (structure visuelle), puis `75774cee660a38bcd1b36c4261372ebd13af79af` (explications détaillées).
- Validation : HEAD vérifié sur le second commit. Aucun run GitHub Actions ni statut de commit n’a été retourné pour ce SHA ; build/typecheck et recette navigateur restent donc **NON VALIDÉS**. Vérifier la console aux largeurs mobile/tablette/desktop avant de clôturer le chantier.


## 2026-12-14 — Session sans revalidation sur renouvellement et identité Brico Yaïci
- AuthGate : vérification complète de l’identité/memberships à la connexion explicite ou mise à jour du profil ; le simple événement TOKEN_REFRESHED ne relance plus le contrôle métier. Le client Supabase continue le renouvellement normal des jetons et RLS reste appliqué à chaque requête.
- Stabilisation du cycle AuthGate : le jeton de session locale Windows est lu via une ref, afin qu’un changement de ce jeton ne réinstalle pas le listener Auth et ne relance pas getSession()/la vérification initiale.
- Marque : wordmark Brico Yaïci intégré dans l’en-tête e-commerce et fallback du logo de gestion ; favicon source et nom de fenêtre desktop mis à jour. Génération des icônes natives Android/Windows et validation build à confirmer.


## 2026-12-14 — Assets Brico Yaïci officiels
- Wordmark : assets/logoBrico1.png ; emblème : assets/iconbrico.png. Copies web sous public/brand-logo.png et public/brand-icon.png.
- E-commerce public et gestion POS utilisent le wordmark officiel comme fallback ; les logos propres à une boutique restent prioritaires.
- Favicon, Apple touch icon, manifest PWA et icônes source Tauri utilisent l'emblème officiel. Capacitor porte le nom Brico Yaïci.
- Vérification du build web/Android/Windows encore requise ; dimensions exactes de l'icône Android et intégration de l'icône dans l'exécutable Windows Rust restent à valider.



## 2026-12-15 — Reprise du chantier Sécurité / System Owner après abandon de Populate

Périmètre : audit ciblé du registre Founder, de la vérification JWT, des autorisations plateforme et des surfaces SQL associées. Contrôles Supabase effectués en lecture seule ; aucune donnée, permission, migration ou session n'a été modifiée.

- État live : 5 utilisateurs Auth ; 1 ligne dans `private.system_owners`. Le compte Founder attendu est maintenant présent dans le registre et son adresse est confirmée côté Auth. Les anciens constats « compte Founder absent / attribution bloquée » des snapshots précédents sont historiques et ne décrivent plus l'état courant.
- Test positif ciblé : avec le JWT de l'utilisateur enregistré (sub correspondant à auth.uid()), `private.is_system_owner()` retourne TRUE et `public.pos_is_system_owner()` retourne TRUE.
- Test négatif ciblé : un autre utilisateur Auth avec `user_metadata.system_owner=true` reçoit FALSE des deux fonctions. Le flag client modifiable ne permet donc pas de s'octroyer le rôle Founder.
- Définition SQL vérifiée : `private.is_system_owner()` est SECURITY DEFINER, `search_path` vide, lie `auth.jwt()->>'sub'` à `auth.uid()`, exige un utilisateur confirmé et non supprimé, et consulte exclusivement `private.system_owners`. Les RPC Founder contrôlées sont exécutables par authenticated, pas par anon, avec `search_path` vide.
- Frontend : `AuthGate` vérifie `pos_is_system_owner` avant de charger les memberships opérationnels ; le statut Founder ouvre la console plateforme indépendante d'un membership d'organisation. La console charge les organisations et les comptes acheteurs via la RPC Founder dédiée.
- RLS : `private.system_owners` a RLS activé, sans accès SELECT direct anon/authenticated. `organizations`, `customer_accounts` et `customer_account_members` ont RLS activé. `private.web_order_delivery_secrets` reste sans RLS, mais l'introspection confirme absence de USAGE du schéma pour anon, absence de privilèges SELECT/INSERT pour anon et authenticated, et aucune policy. L'advisory automatique RLS est donc à traiter comme défense en profondeur à examiner, pas comme preuve d'accès direct via Data API. Ne pas activer RLS ni créer de policy avant revue des deux fonctions SECURITY DEFINER qui utilisent cette table (`pos_create_web_order`, `pos_record_cod_collection`).
- Supabase `get_issues(type=security,severity=critical)` : aucun finding critique retourné ; couverture security marquée complete. Cela ne remplace pas les tests fonctionnels.
- CI HEAD `cfa2c465eedc7e5bfffbbdd91ca83275da544255` : les jobs TypeScript/tests/build Web, Rust, Windows natif et Android debug sont verts selon le run contrôlé dans GitHub Actions.
- Non validé : parcours Google OAuth réel dans navigateur/Windows/Android, revue de deux sessions navigateur réelles avec séparation inter-organisation et recette responsive de la console Founder. Le test SQL complet `supabase/tests/system_owner_security.sql` a ensuite été exécuté via le runner transactionnel avec son `BEGIN` / `ROLLBACK` explicite ; il a réussi, et les contrôles après rollback confirment qu'aucune ligne de test n'a persisté.

Statut : `SYSTEM_OWNER_REGISTRY_PRESENT` / `JWT_POSITIVE_AND_METADATA_SPOOF_NEGATIVE_CHECKS_PASS` / `FOUNDER_AUTH_GATE_AND_RPC_SCOPE_REVIEWED` / `REAL_DEVICE_AND_MULTI_SESSION_E2E_OPEN`.

Prochaine étape de ce chantier : exécuter les tests rollback-only et E2E dans un environnement de recette isolé, puis auditer Storage/Realtime et les RPC SECURITY DEFINER liées aux données privées avant de déclarer la sécurité clôturée.


### Complément de vérification — test SQL, Storage et Realtime

- La base de recette courante ne contient aucun membership `owner` non-System-Owner (1 organisation, 0 fixture Owner organisationnel). Le test `supabase/tests/system_owner_security.sql` a donc été adapté pour sélectionner un utilisateur Auth confirmé non-Founder en fallback, exécuter les assertions plateforme qui restent applicables, et signaler explicitement le skip des seules assertions de mutation d'un membership Owner lorsqu'aucune fixture n'existe.
- Le script rollback-only modifié a été exécuté sur le projet connecté via le runner transactionnel. Résultat sans exception ; contrôle après rollback : 1 entrée System Owner, 1 organisation, 0 membership de test, 0 modification du champ `owner_uid` de test. Aucun effet persistant.
- La RPC `pos_list_customer_accounts_for_founder` retourne le compte acheteur attendu sous l'identité Founder ; l'appel sous une autre identité authentifiée est refusé par la garde `private.is_system_owner()`.
- Storage : six buckets présents ; `product-images` est public en lecture, les cinq autres sont privés. Les policies Storage observées limitent les accès aux rôles authenticated et au préfixe d'organisation/commande attendu. Aucun objet Storage n'existe encore dans le projet, donc le contrôle des objets réels et les essais upload/download restent à faire.
- Realtime : 13 tables publiées ; les 13 ont RLS activé et au moins une policy ; aucune n'accorde SELECT à anon. C'est une vérification de configuration, pas un test de diffusion entre deux sessions réelles.
- Les deux fonctions SECURITY DEFINER exécutables par anon sont `pos_get_public_storefront` et `pos_list_public_storefronts`. Elles sont les endpoints publics de lecture du storefront, utilisent un `search_path` vide et filtrent les organisations actives avec vitrine explicitement activée. Aucun autre SECURITY DEFINER accessible à anon n'a été observé.
- Le warning advisory sur `private.web_order_delivery_secrets` (RLS désactivé) reste ouvert en défense en profondeur : aucun USAGE du schéma pour anon, aucun privilège SELECT/INSERT pour anon ou authenticated, aucune policy. Les fonctions SECURITY DEFINER qui manipulent cette table ont été inspectées ; ne pas modifier RLS avant tests dédiés des flux OTP/COD.

## Diagnostic Google OAuth natif — callback d'erreur — 15/12/2026

- Symptôme rapporté sur le véritable exécutable Rust/egui : le navigateur système s'ouvre pour Google puis se ferme/revient sans que POS quitte l'état « Connexion en cours… ».
- Cause applicative confirmée dans `crates/pos-infra/src/protocol.rs` : le listener loopback ne reconnaissait que `code` + `state`. Les retours OAuth d'échec documentés (`error`, `error_description`, `state`) étaient traités comme des requêtes invalides et ignorés jusqu'au délai de 180 secondes. L'utilisateur ne recevait donc pas le motif d'échec.
- Correctif livré sur `main` : prise en charge des paramètres d'erreur OAuth, vérification obligatoire du `state` avant d'accepter et d'afficher l'erreur, réponse HTTP d'échec au navigateur et propagation du motif lisible vers l'écran POS. Ajout d'un test unitaire couvrant erreur valide, description décodée et rejet d'un state incorrect.
- Commits : `faf2ec7` (gestion du retour d'erreur) puis `712659e` (framing HTTP corrigé).
- Ce correctif améliore le diagnostic et supprime l'attente silencieuse pour les erreurs qui atteignent le callback loopback ; il ne peut pas réparer une erreur Google/Supabase survenue avant la redirection vers loopback.
- Point de configuration à vérifier si le message reçu est `invalid_client` : le Client Secret OAuth Web enregistré dans Supabase → Authentication → Sign In / Providers → Google doit correspondre à la valeur active du client Web Google Cloud. Ne jamais placer ce secret dans le binaire ou dans Git.
- Validation : CI du SHA final à contrôler ; test OAuth réel sur le poste Windows de l'utilisateur toujours requis. Statut provisoire : `CALLBACK_ERROR_VISIBILITY_FIXED / WINDOWS_OAUTH_E2E_BLOCKED_EXTERNAL`.

## Chantier distinct — fonctionnement offline et activation par QR de licence — 15/12/2026

- Rappel confirmé par la spécification existante `docs/LOCAL_LICENSE_ACTIVATION.md` : le POS doit pouvoir être installé et activé sans Internet par échange QR/PIN, puis fonctionner localement selon les droits et la fenêtre hors ligne de sa licence.
- Le parcours attendu comprend : identité d'installation et paire de clés d'appareil ; QR de demande avec nonce ; scan dans Founder ; attribution de licence ; PIN aléatoire à usage unique de 10 chiffres ; QR de réponse contenant un paquet signé Ed25519 ; vérification locale Rust de la signature, du nonce, de l'installation, de la clé matérielle, des dates et quotas ; stockage local et déverrouillage.
- La spécification distingue licence abonnement / à vie, monoposte / multipostes, période offline, grâce, renouvellement, transfert et révocation différée. Les données métier ne doivent jamais être supprimées à l'expiration.
- État constaté : `src-tauri/src/license.rs` contient un vérificateur Ed25519 et des tests, mais le journal confirme que `src-tauri` n'est pas le binaire Windows natif distribué. Le binaire utilisé par l'utilisateur est `apps/desktop-native` (egui) avec `crates/pos-infra`. Aucun parcours QR/PIN complet n'a été confirmé dans cet exécutable natif ni dans l'application Founder.
- Le mécanisme de ventes offline/queue locale existant ne vaut pas activation de licence offline : ce sont deux exigences différentes. De même, le QR de licence est distinct du scan QR produit/code-barres de la caisse.
- **Statut : SPECIFIED / NATIVE_WINDOWS_IMPLEMENTATION_NOT_VERIFIED / FOUNDER_ISSUER_NOT_VERIFIED.** Chantier explicitement ouvert, à traiter séparément de l'authentification Google/Supabase.
- Ordre de réalisation à conserver : (1) inventaire des capacités offline déjà présentes dans le binaire natif ; (2) portage/intégration du moteur de licence et du fournisseur de clé appareil TPM ; (3) écran natif QR demande + PIN + import QR signé ; (4) émission/scanner/gestion des licences dans Founder avec clé privée KMS côté serveur ; (5) persistance, anti-rejeu, quotas monoposte/multipostes et renouvellement/grâce ; (6) tests sans réseau, altération, clonage, recul horloge et recette sur Windows réel.
- Aucun secret de signature ne doit être ajouté au dépôt ou au binaire. Le PIN seul n'est jamais une licence. Ne pas déclarer le chantier terminé avant les critères d'acceptation de `docs/LOCAL_LICENSE_ACTIVATION.md`.

## Décision produit — POS local-first avec Google facultatif — 15/12/2026

- Clarification utilisateur : le POS Caisse doit être utilisable localement hors ligne dès lors qu'une licence QR valide a été activée. La licence, et non Google/Supabase, est la condition d'accès à la caisse.
- Au premier démarrage sans licence : écran d'activation QR/PIN, sans blocage sur Supabase et sans proposer Google comme substitut de licence.
- Avec licence valide : ouverture directe de la caisse locale, même sans Internet.
- Si Internet est détecté : afficher un onglet distinct pour lancer volontairement Google Sign-In / les services cloud. Cet onglet est secondaire et ne doit jamais bloquer ou fermer la caisse.
- Google auth, état réseau et état de licence sont trois états indépendants. Annulation/échec OAuth, navigateur indisponible ou panne cloud ne doivent jamais bloquer le mode local.
- Renouvellement cloud éventuel : récupérer un paquet de licence signé puis continuer localement selon la fenêtre offline. Aucun appel cloud par vente.
- Spécification mise à jour dans `docs/LOCAL_LICENSE_ACTIVATION.md`, commit `8ffc57a`.
- **Statut : REQUIREMENT_CONFIRMED_AND_SPECIFIED / IMPLEMENTATION_AUDIT_PENDING.** Ne pas présenter ce comportement comme livré avant audit et recette du binaire `apps/desktop-native`.

## Exigence confirmée — Démo 15 jours + générateur licence Android Owner — 15/12/2026

- Première installation / premier lancement sans licence commerciale : POS démarre en mode Démo local pendant 15 jours calendaires, sans dépendance Internet. Affichage du temps restant et action d'activation QR disponible dès le premier jour.
- À expiration : état `demo_expired`, blocage des opérations métier de création/vente, mais maintien de l'écran d'activation et de l'accès nécessaire à la récupération/export ; aucune suppression/chiffrement des données.
- L'essai doit être lié à l'installation/appareil et protégé contre réinstallation, effacement des fichiers et recul d'horloge ; les limites TPM/secure storage doivent être explicites.
- L'activation est émise depuis l'application Android POS via une fonction « Générateur de licences » visible uniquement au rôle Owner. Owner scanne le QR de demande, attribue une licence, puis l'app affiche le PIN 10 chiffres à usage unique et le QR de réponse signé.
- La clé privée de signature reste dans le backend/KMS ; l'APK Owner ne signe jamais localement. Autorisation vérifiée côté serveur et audit de chaque émission.
- POS importe le QR/PIN et vérifie localement la signature, l'installation, le nonce, l'appareil, les quotas et les dates ; Internet n'est pas nécessaire sur le poste caisse.
- Mise à jour de `docs/LOCAL_LICENSE_ACTIVATION.md` : spécification fonctionnelle seulement, pas preuve de livraison.
- **Statut : REQUIREMENT_SPECIFIED / IMPLEMENTATION_NOT_AUDITED.** Étape suivante : audit du moteur de démo dans `apps/desktop-native`, du générateur dans l'application Android Owner et du service backend d'émission.

## Correction des règles d'accès — demo_expired et espaces par rôle — 15/12/2026

- Correction demandée : en état `demo_expired`, seul l'écran d'activation reste accessible. Aucune consultation, vente, exportation ou récupération des données via l'application n'est permise. Les données restent conservées localement sans suppression automatique ; l'accès revient après activation valide.
- Le bouton « Espace établissement » doit être visible uniquement dans « Mon compte », après authentification ; suppression de son emplacement dans l'en-tête/navigation globale à réaliser.
- Après authentification, l'interface est résolue selon le rôle et l'organisation avec autorisation serveur :
  - Owner : gestion avec contrôle total du périmètre Owner + onglet site e-commerce.
  - Admin général : gestion de plateforme selon ses droits + onglet e-commerce.
  - Admin Organisation : gestion de son organisation selon ses droits + onglet e-commerce.
  - Caissier : application Caisse POS uniquement.
  - Livreur : application Livraison (suivi et réception/prise en charge) uniquement.
  - Visiteur e-commerce : site e-commerce uniquement.
- Admin général et Admin Organisation sont deux rôles distincts à modéliser/vérifier ; ne pas assimiler automatiquement le rôle actuel `admin` aux deux.
- Les espaces non autorisés doivent être masqués et surtout refusés côté API/RLS/RPC, même par URL directe ou état frontend falsifié.
- Spécification fonctionnelle mise à jour dans `docs/LOCAL_LICENSE_ACTIVATION.md`; le comportement n'est pas encore certifié comme livré dans le frontend Web/Android ou le binaire natif.
- **Statut : REQUIREMENTS_UPDATED / IMPLEMENTATION_AND_AUTHORIZATION_AUDIT_PENDING.**

## Correction des règles d'accès — demo_expired et espaces par rôle — 15/12/2026

- En état `demo_expired`, seul l'écran d'activation reste accessible. Aucune consultation, vente, exportation ou récupération des données via l'application n'est permise. Les données restent conservées localement sans suppression automatique ; l'accès revient après activation valide.
- Le bouton « Espace établissement » doit être visible uniquement dans « Mon compte », après authentification ; suppression de son emplacement dans l'en-tête/navigation globale à réaliser.
- Après authentification, l'interface est résolue selon le rôle et l'organisation avec autorisation serveur :
  - Owner : gestion avec contrôle total du périmètre Owner + onglet site e-commerce.
  - Admin général : gestion de plateforme selon ses droits + onglet e-commerce.
  - Admin Organisation : gestion de son organisation selon ses droits + onglet e-commerce.
  - Caissier : application Caisse POS uniquement.
  - Livreur : application Livraison (suivi et réception/prise en charge) uniquement.
  - Visiteur e-commerce : site e-commerce uniquement.
- Admin général et Admin Organisation sont deux rôles distincts à modéliser/vérifier ; ne pas assimiler automatiquement le rôle actuel `admin` aux deux.
- Les espaces non autorisés doivent être masqués et refusés côté API/RLS/RPC, même par URL directe ou état frontend falsifié.
- Spécification fonctionnelle mise à jour ; implémentation non certifiée.
- **Statut : REQUIREMENTS_UPDATED / IMPLEMENTATION_AND_AUTHORIZATION_AUDIT_PENDING.**

### Première correction UI livrée — entrée Espace établissement — 15/12/2026

- Le bouton « Espace établissement » a été retiré de l'en-tête global et ajouté dans le panneau authentifié « Mon compte ».
- L'action ferme le panneau et ouvre l'espace par défaut du rôle actif, via `getDefaultSpaceForRole`.
- Commits : `fef4327` (App) et `e03377a` (AccountPanel).
- La matrice complète des espaces n'est pas encore livrée : le menu actuel expose encore le storefront à tous les rôles authentifiés, et le rôle « Admin général » n'est pas encore distingué explicitement de « Admin Organisation ». Le parcours Livreur doit aussi être vérifié dans la navigation principale et la bottom bar.
- Les restrictions `demo_expired` sont spécifiées mais leur enforcement runtime n'est pas encore implémenté/audité.

## Navigation des espaces par rôle — première implémentation frontend — 15/12/2026

- `src/domain/rules.ts` : accès exclusif appliqué dans le modèle de navigation. Visiteur/client : storefront uniquement ; Caissier : POS uniquement ; Livreur : Livraison uniquement ; Admin organisation : backoffice + storefront ; Owner : backoffice + POS + storefront ; Manager conserve backoffice + POS + storefront selon le rôle déjà présent.
- `src/App.tsx` : les onglets principaux et la navigation mobile sont désormais générés uniquement à partir de `canAccessSpace`; l'onglet e-commerce n'est plus exposé aux caissiers/livreurs. La barre d'action panier est aussi conditionnée à l'accès storefront. Le bouton « Espace établissement » reste dans « Mon compte » (commit antérieur).
- `src/components/RoleBottomBar.tsx` : le visiteur/client ne voit plus les actions de suivi/commandes staff/client ; uniquement boutique et panier.
- `src/domain/rules.test.ts` : matrice de tests renforcée pour vérifier l'isolement des espaces.
- Commits de ce lot : `72eb20e`, `a291e3c`, `5c53b9f`, `c0a67a9`, `dc27256`, `cf32cfcc`.
- Admin général : le code le représente actuellement par l'état d'accès spécial `system_owner` dans `AuthGate` (Console Founder), distinct du rôle `admin` qui est Admin d'organisation. Le lien/onglet vers le site e-commerce dans cette console n'est pas encore raccordé à une URL publique configurée ; ne pas le simuler avec une URL inventée.
- Sécurité serveur : cette modification règle la navigation frontend ; elle ne remplace pas l'audit/contrôle RLS et RPC. Les accès serveur restent à vérifier pour chaque espace et rôle.
- Mode `demo_expired` : aucun gate runtime n'a été trouvé dans le véritable exécutable Windows `apps/desktop-native`; le moteur de licence est dans `src-tauri`, qui n'est pas le binaire natif egui. La règle de verrouillage complet reste non implémentée dans l'exécutable distribué.
- CI : aucun workflow run/status n'est retourné pour le SHA final de ce lot ; les tests n'ont donc pas été confirmés exécutés par GitHub Actions.
- **Statut : FRONTEND_ROLE_NAV_IMPLEMENTED / TESTS_AND_SERVER_AUTHZ_PENDING / NATIVE_DEMO_EXPIRY_NOT_IMPLEMENTED.**

## Reprise des deux points ouverts — Founder storefront et moteur Démo natif — 15/12/2026

- Founder : ajout d'une section/entrée « Site e-commerce » dans `src/auth/AuthGate.tsx`, visible uniquement dans le rendu `system_owner`. Elle lit `VITE_STOREFRONT_URL`, valide une URL HTTPS avant d'afficher le lien externe, et indique clairement quand la variable n'est pas configurée. Commit `42aee40`.
- POS Windows natif : confirmé que `apps/desktop-native` est un exécutable eframe/egui indépendant, sans WebView, et ne dépend pas de `src-tauri`. Le vérificateur Ed25519 de `src-tauri/src/license.rs` ne peut donc pas être supposé actif dans ce binaire.
- Tentative d'un minuteur d'essai isolé dans le coffre Windows annulée avant livraison : sans liaison préalable à un état de licence commerciale signé et persistant, ce minuteur aurait pu verrouiller des clients déjà licenciés après 15 jours. Le code de garde UI et le helper isolé ont été retirés. Aucun verrouillage démo incomplet n'est conservé.
- Le véritable chantier natif doit d'abord intégrer un cycle complet licence/installation : identité d'installation, challenge/QR demande, vérification Ed25519 dans un module partagé, stockage sécurisé du paquet signé, état trial/active/expired, horloge monotone protégée et test de reprise après redémarrage. Le contrôle `demo_expired` doit ensuite entourer toutes les actions et tous les écrans, en laissant uniquement le parcours d'activation.
- Statut : **FOUNDER_STOREFRONT_LINK_IMPLEMENTED / VITE_STOREFRONT_URL_REQUIRED / NATIVE_LICENSE_RUNTIME_NOT_YET_IMPLEMENTED**. Pas de test Windows natif réussi déclaré pour ce lot.


## Administration générale des rôles organisationnels — 15/12/2026

- Console `system_owner` : ajout d'une vue transversale des membres de toutes les organisations non archivées, avec édition du rôle (Owner, Admin, Manager, Caissier, Livreur), de l'état actif/suspendu et des magasins autorisés.
- Deux RPC dédiées ajoutées : `pos_list_platform_organization_members()` et `pos_platform_update_organization_member(jsonb)`. Elles vérifient exclusivement `private.is_system_owner()` ; un Admin d'organisation ne reçoit pas ce droit transversal.
- Garde-fous : validation du rôle et des magasins du même tenant, affectation obligatoire d'au moins un magasin à un membre opérationnel actif, protection du dernier Owner actif, interdiction de modifier son propre rôle/état, contrôle optimiste `updated_at` et journalisation `platform.organization_member.updated`.
- Migration appliquée au projet Supabase `mevzxtxsctuxmogywwyw` et versionnée dans `supabase/migrations/20261215205048_platform_system_owner_member_role_management.sql`.
- Vérifications SQL rollback-only : la RPC de liste retourne les 5 memberships au System Owner enregistré ; l'update d'un Manager a été exécuté dans une transaction annulée, sans modifier les données persistées. Le contrôle `private.is_system_owner()` retourne false pour une identité non enregistrée.
- CI du commit UI interrompue avant les étapes TypeScript/tests/build lors de l'installation des dépendances ; aucun PASS CI ni déploiement Pages n'est déclaré à ce stade.
- Statut : **FEATURE_AND_DATABASE_MIGRATION_IMPLEMENTED / SQL_ROLLBACK_TESTS_PASS / CI_PENDING**.


## Démarrage effectif du service magasin Rust indépendant — 16/12/2026

- HEAD de départ vérifié : `f97e79fd3304c5dc5eafddba92210a51f456fad3` sur `main`.
- Création du crate autonome `apps/store-server`, indépendant de Tauri : binaire Axum, connexion PostgreSQL configurable, arrêt gracieux, endpoints `GET /health`, `GET /ready` et `GET /api/v1/sync/status` (comptage des états de l'outbox existante).
- Le serveur refuse volontairement toute écoute non-loopback tant que TLS LAN et appairage ne sont pas implémentés. Aucun client LAN ne doit être connecté à ce jalon.
- CI mise à jour pour exécuter rustfmt et cargo test sur le nouveau crate Windows.
- Aucun changement de schéma ou de donnée Supabase/PostgreSQL n'a été appliqué. Le worker cloud, les flux descendants (articles, quantités, notifications, livraisons, licences), le pairing et TLS ne sont pas encore implémentés.
- Commits de ce jalon : `93a9b54f176aca0637a08c126a1b8d97e3760be6`, `fa186f578cdfb9109db9386898aa71da6f2edebe`, `41090aed45bd2abbb0feea67334268dc5d96ac0a`, `70e076d35595fbaa8e6292f60d2521c71f7a18e8`.
- **Statut : SERVICE_SCAFFOLD_COMMITTED / CI_PENDING / LAN_AND_SYNC_NOT_IMPLEMENTED.**

## Clarification utilisateur — licence non transférable entre PC — 16/12/2026

- Exigence confirmée : une licence générée pour un poste ne doit fonctionner que sur ce poste physique. La copie vers un autre PC doit être refusée, même sans Internet et sans réseau LAN.
- La vérification est locale et cryptographique : liaison du paquet signé à l'identité d'installation et à la clé privée non exportable du TPM/élément sécurisé. Le mode hors ligne ne contourne pas cette liaison.
- Un transfert vers un autre PC passe par une réémission/transfert explicite Founder ; une révocation distante d'un poste totalement hors ligne ne peut prendre effet qu'à sa reconnexion ou à l'expiration de sa fenêtre offline.
- Pour le multipostes, seul le serveur hôte reçoit la licence serveur ; chaque terminal LAN est enrôlé individuellement et consomme un quota, sans pouvoir réutiliser la licence serveur comme licence autonome.
- Documentation mise à jour dans `docs/LOCAL_LICENSE_ACTIVATION.md`.
- **Statut : EXIGENCE_CONFIRMÉE_ET_DOCUMENTÉE / CONTRÔLE_MATÉRIEL_NON_IMPLÉMENTÉ_ET_NON_VALIDÉ_DANS_LE_BINAIRE_WINDOWS.**

## Clarification utilisateur — mode Démo LAN limité à 3 postes et verrouillage total — 16/12/2026

- Pendant l'essai de 15 jours, autoriser le fonctionnement multiposte sur le LAN avec un quota maximal de 3 postes.
- À l'expiration, bloquer l'ensemble du logiciel et les connexions LAN, y compris les opérations d'import/export dans l'application. Seul le parcours d'activation reste accessible.
- Conserver les données sur disque sans suppression automatique ; elles redeviennent accessibles après activation valide.
- Le contrôle doit être appliqué par le serveur Rust à toutes les requêtes, y compris les sessions LAN déjà ouvertes, et non seulement par l'interface.
- Le sens exact du quota (serveur hôte inclus ou non) reste à confirmer.
- **Statut : EXIGENCE_DOCUMENTÉE / IMPLÉMENTATION_RUNTIME_ET_TESTS_NON_LIVRÉS.**

## Implémentation initiale de la politique Démo — 16/12/2026

- Convention retenue pour avancer sans ambiguïté : **3 appareils au total, serveur inclus**, donc hôte + deux clients LAN maximum pendant les 15 jours.
- Ajout de `apps/store-server/src/demo_policy.rs` avec calcul de période de 15 jours, refus des opérations métier avant démarrage/après expiration, exception limitée à l'activation et à la santé technique, et plafond de trois appareils.
- Tests unitaires ajoutés pour l'instant exact d'expiration, le blocage métier et le quatrième appareil.
- Limite importante : la politique est actuellement une fonction Rust pure testable, pas encore reliée au stockage persistant, au registre d'appareils ni à un middleware qui bloque toutes les routes. Le serveur reste loopback-only tant que TLS LAN et pairing ne sont pas livrés. Le verrouillage complet n'est donc pas déclaré opérationnel.
- **Statut : POLICY_CODE_ADDED / RUNTIME_PERSISTENCE_PAIRING_AND_ENFORCEMENT_OPEN.**

## Correction utilisateur — les 15 jours ne dépendent pas de l'horloge PC — 16/12/2026

- Exigence : aucune lecture de l'heure Windows/Android ni timestamp client ne peut déterminer la validité de la Démo.
- Source temporelle cible : attestation signée par l'autorité de licence, liée à l'installation et vérifiée côté serveur ; horloge monotone limitée à la mesure du temps écoulé pendant que le processus fonctionne ; état anti-rollback persistant.
- Limite incontournable : après arrêt complet, hors ligne, un PC standard/TPM ne sait pas prouver combien de temps il est resté éteint. Pour respecter une durée calendaire de 15 jours sans horloge PC, il faut une attestation à chaque redémarrage (donc réseau/autorité disponible) ou un RTC matériel sécurisé et attestable. Sans preuve, accès métier refusé jusqu'à nouvelle attestation.
- Code : paramètre de la politique renommé `trusted_now`, avec contrat explicite qu'il provient d'une attestation vérifiée ; aucune lecture de l'horloge système dans le module.
- Correction de déclaration de module Rust dans `main.rs` : le précédent ajout avait introduit des séquences littérales `\\n`; remplacées par de véritables séparateurs de ligne et un unique `mod demo_policy;`.
- **Statut : REQUIREMENT_DOCUMENTED / PURE_POLICY_ACCEPTS_TRUSTED_TIME / SIGNED_TIME_ATTESTATION_AND_PERSISTENT_ENFORCEMENT_NOT_IMPLEMENTED.**


## Correction utilisateur — essai suspendu lorsque le PC est éteint — 16/12/2026

- Décision produit : les 15 jours sont des jours d'utilisation effective du service POS, pas 15 jours calendaires. PC éteint = compteur suspendu ; le temps restant reprend au redémarrage, même hors ligne.
- Cela remplace l'exigence précédente d'attestation horaire distante au redémarrage : aucune source d'heure murale Windows ni connexion cloud n'est nécessaire pour reprendre.
- Mise à jour de `apps/store-server/src/demo_policy.rs` : la fonction pure reçoit désormais `Option<u64>` représentant les secondes cumulées d'exécution. Elle retourne le temps restant ou l'état expiré. Tests ajoutés pour la limite exacte et la suspension/reprise.
- Limite restante : la politique n'est pas encore branchée à un compteur monotone persistant et protégé contre rollback, ni au middleware serveur. La gestion des arrêts brutaux doit être traitée par checkpoints fréquents ; la fenêtre depuis le dernier checkpoint peut sinon ne pas être comptabilisée.
- **Statut : ACTIVE_RUNTIME_POLICY_UPDATED / SECURE_PERSISTENCE_AND_SERVER_ENFORCEMENT_OPEN.**


## Compteur de Démo local — première tranche runtime — 16/12/2026

- Ajout d'un état local JSON configurable par `POS_DEMO_STATE_PATH` (défaut `pos-demo-state.json`) : démarrage explicite, secondes d'exécution cumulées et reprise au redémarrage.
- Le serveur mesure uniquement le temps où son processus fonctionne via `std::time::Instant`. Le PC éteint ne consomme donc pas le quota.
- Checkpoint toutes les 10 secondes, écriture temporaire + synchronisation du fichier, et checkpoint final à l'arrêt gracieux. Le démarrage du trial est sauvegardé avant que l'API confirme son succès.
- API ajoutée : `GET /api/v1/demo/status` et `POST /api/v1/demo/start`. Le statut expose `not_started`, `active` avec `remaining_seconds`, ou `expired`.
- Tests unitaires ajoutés pour la reprise sans progression lorsque le service est arrêté.
- Limites non résolues : fichier JSON ordinaire modifiable/copiable, donc pas de protection TPM/anti-rollback ; perte possible d'au plus environ 10 secondes lors d'un arrêt brutal ; aucune middleware ne bloque encore les routes métier/sessions LAN ; pas encore de branchement du compteur dans le header Web ou dans l'interface Windows native ; le serveur reste loopback-only.
- **Statut : RUNTIME_COUNTER_AND_STATUS_API_ADDED / HARDWARE_PROTECTION_BUSINESS_ENFORCEMENT_UI_BINDING_AND_CI_VALIDATION_OPEN.**


## Verrouillage API à expiration — 16/12/2026

- Ajout d'un middleware Axum qui renvoie HTTP 423 avec le code `DEMO_EXPIRED` lorsque le trial est expiré.
- Le middleware est appliqué au routeur `business_routes`; la route métier actuellement existante `GET /api/v1/sync/status` est protégée.
- Les routes santé/disponibilité et statut/démarrage de Démo restent accessibles afin de permettre diagnostic et activation.
- Toute future route métier doit obligatoirement être ajoutée dans `business_routes`.
- Limite explicite : il n'existe pas encore de routes de vente/stock/caisse/import-export dans ce serveur scaffold, ni de mécanisme de révocation des sessions LAN. La licence commerciale n'est pas encore chargée dans l'état serveur ; le middleware bloque l'expiration Démo mais ne constitue pas une politique complète d'entitlement.
- **Statut : EXISTING_SYNC_API_EXPIRY_GATED / FULL_BUSINESS_ROUTE_COVERAGE_LICENSE_ENTITLEMENT_LAN_SESSION_REVOCATION_OPEN.**


## Durcissement du runtime Démo — 16/12/2026

- Le middleware refuse désormais aussi l'accès métier lorsque la Démo n'a pas été démarrée (`DEMO_NOT_STARTED`), au lieu de ne bloquer que l'état expiré. La route sync actuelle est ainsi fermée par défaut tant qu'aucune période Démo n'a été lancée.
- Correction d'un défaut de checkpoint : l'ancre monotone et les secondes cumulées ne sont plus avancées en mémoire avant que l'écriture durable ait réussi. Une erreur disque ne jette donc plus la progression non sauvegardée.
- Ajout d'un test asynchrone qui simule un échec de remplacement du fichier et vérifie que l'état runtime reste intact.
- **Limite importante :** aucun parcours de licence commerciale n'est encore connecté au serveur Rust. Ce gate ne peut donc pas encore reconnaître une licence valide ; la route d'activation de licence n'est pas encore implémentée. Il protège uniquement les routes déjà placées dans le routeur métier.
- **Statut : DEFAULT_DENY_BEFORE_TRIAL_AND_CHECKPOINT_FAILURE_SAFE / LICENSE_ENTITLEMENT_TPM_ROLLBACK_LAN_REVOCATION_ALL_BUSINESS_APIS_UI_BINDING_OPEN.**


## Migration Windows React Native — 16/12/2026

- Décision utilisateur confirmée : aucune protection TPM ne doit être exigée ni ajoutée au POS. L'ADR-002 comporte désormais cette décision et précise les limites de sécurité qui en découlent.
- Création de `apps/desktop-react-native` avec React Native 0.85.3 et React Native Windows 0.85.4, alignés sur RNW 0.85 / Fabric.
- Ajout du point d'entrée, de la configuration TypeScript/Babel, du README d'initialisation Windows et d'un premier shell natif avec navigation de base et vérification du health endpoint Rust.
- Le shell n'effectue aucune vente simulée et n'accède pas directement à Supabase.
- **Non livré à ce stade :** projet natif `windows/` généré par la CLI Microsoft, compilation Visual Studio, portage des écrans métier, authentification/session, API transactionnelles Rust, périphériques, tests et release.
- L'exécutable egui actuel reste inchangé et demeure la version Windows distribuable jusqu'à la parité complète.
- Référence de versions : React Native Windows 0.85.4 / React Native 0.85.3. Pré-requis documentés par Microsoft : Visual Studio 2026, .NET 10, Windows App SDK 1.8.
- **Statut : RNW_FOUNDATION_COMMITTED / WINDOWS_NATIVE_PROJECT_GENERATION_AND_BUSINESS_MIGRATION_OPEN.**


## Portage RNW — client Windows connecté aux premières API Rust — 16/12/2026

- Audit du code réel : serveur magasin limité à `/health`, `/ready`, `/api/v1/demo/status`, `/api/v1/demo/start` et `/api/v1/sync/status`. La dernière route est protégée par la gate Démo ; aucune API de vente, paiement, stock, clôture, pairing ou authentification n'existe encore dans ce service.
- Ajout de `app.json` et `react-native.config.js` pour permettre la génération du projet RNW Windows.
- Ajout d'un client API TypeScript typé pour les routes réellement présentes. L'interface interroge maintenant santé, readiness PostgreSQL et statut Démo, et peut démarrer la Démo si PostgreSQL est prêt. Les erreurs HTTP sont affichées ; aucune vente n'est simulée.
- Ajout d'une CI Windows dédiée : installation des dépendances RNW, vérification TypeScript, génération du projet natif et build Release.
- Mise à jour de ce README, du README racine et de l'ADR/registre pour distinguer précisément le shell migré des parcours métier encore ouverts.
- Aucun TPM, aucune modification Supabase et aucun changement de l'exécutable egui publié.
- **À valider par CI :** génération du projet natif et build Release RNW ; aucun résultat vert ne peut être revendiqué avant la fin du workflow.
- **Statut : RNW_SHELL_CONNECTED_TO_EXISTING_STORE_APIS / BUSINESS_PORTING_PENDING / WINDOWS_BUILD_PENDING.**


## Correction CI migration RNW — 16/12/2026

- Analyse des deux jobs CI du commit `2b864cda` : le typecheck racine incluait par erreur `App.tsx` RNW sans dépendance `react-native` au niveau racine ; le job Windows échouait car `@react-native-community/cli-platform-windows` n'existe pas dans le registre npm.
- Correction du `tsconfig.json` racine pour isoler le projet RNW, qui conserve son propre typecheck dans son dossier.
- Remplacement de la dépendance CLI Windows inexistante par le paquet officiel `@react-native-windows/cli` version 0.85.1, qui fournit les commandes RNW. La version RNW runtime reste 0.85.4.
- Correction du README racine : inventaire des routes du serveur aligné sur le code réel (health, readiness, Démo et sync status), au lieu de l'ancien résumé limité à health.
- La CI doit être relancée pour confirmer installation, typecheck, génération Windows et build Release. Aucun succès de compilation n'est revendiqué avant ce nouveau résultat.
- **Statut : CI_FAILURES_ROOT_CAUSED_AND_PATCHED / RNW_WINDOWS_BUILD_REVALIDATION_PENDING.**


## Correction du typecheck RNW — 16/12/2026

- CI du commit `e053816101d238792b035dcec5d14ae6ae51ebb2` : job Web (lint, tests domaine, build) terminé avec succès.
- Job RNW : installation npm réussie, puis échec TypeScript car le preset `@react-native/typescript-config` référence les définitions Jest et le paquet `@types/jest` n'était pas installé. La génération Windows et le build Release ont donc été ignorés, sans compilation native validée.
- Correctif poussé sur `main` : ajout de `@types/jest` en dépendance de développement du client RNW. La CI du nouveau commit doit confirmer le correctif avant d'avancer sur le build natif.
- **Statut : WEB_CI_GREEN / RNW_TYPECHECK_CAUSE_PATCHED / WINDOWS_NATIVE_BUILD_PENDING.**


## Audit du portage transactionnel cloud vers le serveur local — 16/12/2026

- Lecture des migrations transactionnelles existantes : `pos_open_register_session`, `pos_close_register_session`, `pos_finalize_sale`, `pos_create_product`, `pos_update_product`, `pos_adjust_stock` sont déjà définies côté Supabase. Elles contiennent des validations d'organisation/magasin, rôles, verrouillage et clés d'idempotence.
- Ces RPC reposent sur `auth.uid()`, les JWT Supabase et `organization_members.firebase_uid`. Elles ne peuvent pas être réutilisées telles quelles dans le PostgreSQL local, qui n'a ni contexte JWT Supabase ni session utilisateur appairée implémentée.
- Le serveur local ne possède actuellement qu'une connexion PostgreSQL et une gate Démo. Le seul endpoint métier enregistré est `/api/v1/sync/status`; pas d'authentification, pairing, autorisation tenant, catalogue, caisse, vente ou stock local.
- Ajout d'une note explicite dans `apps/store-server/README.md` : avant le portage, livrer le schéma local versionné et la résolution session utilisateur/appareil → organisation/magasin → rôles/scopes. Ensuite réécrire les opérations en transactions locales avec tests concurrence/idempotence/isolation.
- Aucune migration cloud/Supabase ni donnée réelle n'a été modifiée. Aucun endpoint fictif ajouté.
- **Statut : CLOUD_TRANSACTIONAL_RPCS_AUDITED / LOCAL_IDENTITY_AND_SCHEMA_BLOCKING / BUSINESS_API_IMPLEMENTATION_OPEN.**


## Décision produit — comptes utilisateurs locaux hors ligne et liaison cloud différée — 16/12/2026

- Exigence confirmée : le magasin peut créer des comptes utilisateurs alors que le POS est hors ligne ; ces comptes sont utilisables localement sans Supabase Auth ni Internet.
- Lorsque le cloud est actif, un compte local peut être lié à une identité cloud existante, au moyen d'une preuve d'authentification cloud ou d'un code de liaison à usage unique. Le nom/e-mail/téléphone seuls ne constituent jamais une preuve suffisante.
- La liaison est distincte de l'authentification locale : elle ne remplace pas le mot de passe local, ne supprime pas l'historique et doit être atomique, idempotente et auditée. Les comptes non liés restent opérationnels localement.
- Les rôles et périmètres organisation/magasin sont validés par le serveur Rust ; conflit ou identité non prouvée = refus par défaut. Mot de passe local Argon2id, sessions opaques stockées hashées, révocation et file de synchronisation locale à livrer.
- Audit technique : le schéma pos_local_sessions existe dans src-tauri/migrations/20261214100000_local_sessions.sql, mais aucune table utilisateur locale ni FK n'est présente ; apps/store-server n'a pas encore d'API de création/connexion/liaison. La migration locale reste encore sous src-tauri/migrations et son transfert au service Rust est à traiter.
- CI RNW : typecheck et génération du projet natif réussissent ; build Release échoue car le CLI ne trouve pas le fichier solution (react-native.config.js ne déclare que sourceDir). Correctif de configuration à appliquer puis revalider.
- **Statut : EXIGENCE ET ARCHITECTURE VALIDÉES / IMPLÉMENTATION LOCALE ET LIAISON CLOUD OUVERTES.**

## Spécification étendue — comptes locaux et liaison cloud facultative — 16/12/2026

- L'utilisateur confirme que les comptes doivent pouvoir être créés hors ligne et rester locaux sans rattachement obligatoire.
- Rattachement facultatif à Google Sign-In ou à un compte cloud e-mail/mot de passe, à la création ou ultérieurement. Toute liaison exige une preuve d'authentification cloud ; jamais de rapprochement automatique par nom/e-mail/téléphone.
- Gestion du cycle de vie demandée : création, changement de mot de passe, récupération, réinitialisation locale administrateur, changement de profil/rôle/permissions, révocation des sessions, désactivation/réactivation, déliaison cloud et suppression contrôlée.
- Distinguer révocation cloud, révocation de sessions locales, désactivation du compte local et suppression logique. Une révocation cloud ne supprime pas implicitement le compte local ; une suppression ne doit pas effacer les références d'auteur ni l'historique métier.
- Le changement/récupération cloud suit les mécanismes du fournisseur lorsqu'il est joignable. En mode hors ligne, la récupération du mot de passe local relève d'un administrateur local autorisé et révoque les sessions existantes.
- Audit du code : le serveur Rust indépendant ne fournit actuellement aucune API de compte ; la migration historique pos_local_sessions est située sous src-tauri/migrations et ne possède ni table utilisateur ni FK utilisateur. Aucune fonctionnalité de ce cycle de vie n'est donc déclarée livrée.
- Prochaine réalisation : modèle local versionné users + memberships/roles/scopes + cloud identity links + sessions + audit/outbox ; routes Rust et tests d'isolation tenant, permissions, révocation, suppression logique, liaison idempotente et reprise hors ligne ; puis écran RNW.
- **Statut : SPÉCIFICATION VALIDÉE / IMPLÉMENTATION NON DÉMARRÉE.**

## Complément utilisateur — création des comptes par l'administrateur avec rôles — 16/12/2026

- Les comptes utilisateurs locaux peuvent être créés par un administrateur ; l'administrateur choisit un rôle POS et les magasins/périmètres autorisés. Le compte doit être utilisable immédiatement hors ligne.
- La gestion est contrôlée côté serveur : seul un administrateur habilité peut créer/modifier les comptes dans son tenant ; l'élévation Owner est réservée à un Owner autorisé ; aucune auto-attribution de privilèges.
- Changement de rôle, permissions, périmètre, désactivation/réactivation, révocation des sessions et réinitialisation locale sont audités. Un mot de passe initial administrateur peut imposer un changement à la première connexion.
- **Statut : règle produit ajoutée à la spécification ; implémentation API, schéma, matrice de rôles et interface admin toujours ouvertes.**


## Nouveau chantier — caisse complète, établissement et fiscalité configurable — 16/12/2026

- Demande : caisse avec fonctions POS complètes, paramétrage TVA/devise, identité et en-tête détaillés, informations fiscales dès la création de l'établissement, puis édition ultérieure.
- Audit du dépôt : TVA hiérarchique organisation/catégorie/article déjà présente dans la web app et les migrations ; panneau de configuration TVA déjà présent. Paramètres de marque existants (nom boutique, slogan, logo, wilaya/commune, adresse, téléphone, e-mail, NIF, RC, notes en-tête/pied, logo sur ticket) via RPC sécurisé et audité.
- Limites constatées : pas de parcours unique de création couvrant fiscalité/devise ; le client Windows natif ne présente pas d'écran complet d'édition établissement/fiscalité ; pas de preuve d'un moteur multi-taxes et multi-devises complet, de snapshots et de séquences légales universelles ni d'adaptateur fiscal homologué par pays.
- Création de `docs/POS_CAISSE_FISCALITE_SPEC.md` : exigences d'onboarding, édition, moteur fiscal/devise, fonctions caisse, documents, sécurité, gaps et étapes de réalisation.
- **Statut : spécification enregistrée ; implémentation de l'assistant, des modèles complets, de l'édition native et des adaptateurs pays encore ouverte.** Ne pas revendiquer une conformité fiscale universelle.
## Première installation et arbitrage de deux serveurs POS sur le LAN — 16/12/2026

- Nouvelle exigence utilisateur : la première installation isolée devient le serveur POS local ; une installation ultérieure détectant ce serveur propose de le rejoindre comme client avec confirmation. Deux installations initialisées séparément hors du même LAN doivent afficher une grande alerte de conflit lorsqu'elles se découvrent, puis demander le choix explicite du serveur principal ; l'autre installation devient client.
- Règle de sécurité ajoutée à ADR-002 §10 : découverte ≠ confiance ; confirmation + appairage à usage unique requis ; aucune élection silencieuse ; aucune fusion automatique des bases ; sauvegarde vérifiée du cluster qui devient client ; conservation/export de ses données ; transfert atomique avec fencing/epoch pour interdire deux autorités d'écriture.
- Les deux interfaces doivent afficher le conflit et les candidats (poste, IP LAN, cluster, établissement, santé). Les organisations différentes ou identités non vérifiées sont bloquées et nécessitent une association distincte.
- Audit du code actuel : src-tauri/src/server_role.rs classe déjà les annonces et sait différencier absence d'autorité, autorités multiples et clusters multiples, mais n'implémente pas la découverte réseau, les dialogues, le transfert ni le fencing. src-tauri/src/local_runtime.rs provisionne PostgreSQL local et une API de santé loopback uniquement ; aucun serveur LAN indépendant n'est encore livré.
- Modifications de ce commit : documentation ADR-002 §10 et présent registre de chantier. Aucun code d'exécution, schéma, base de données ou rôle d'installation n'a été modifié ; ne pas annoncer la fonctionnalité comme opérationnelle.
- **Statut : REQUIREMENT_SPECIFIED / IMPLEMENTATION_PENDING.**
- Prochaine séquence : (1) identité cluster/établissement et états persistés d'installation, (2) découverte LAN authentifiée + UX de confirmation, (3) export/sauvegarde et restauration vérifiée, (4) protocole de transfert avec lease/epoch/fencing transactionnel, (5) appairage client et API LAN TLS, (6) tests multi-postes et crash/reprise.

## Chantier — Élection serveur/client LAN et profil fiscal Algérie — 16/12/2026

### Exigences confirmées
- Première installation : découvrir un serveur POS sur le LAN ; sans serveur détecté, proposer de faire de ce poste le serveur ; serveur existant : proposer un rattachement client avec confirmation.
- Deux installations autonomes qui se rencontrent : alerte prioritaire bloquant les synchronisations ; choix explicite du serveur ; autres postes clients après confirmation et migration sûre.
- Pas de fusion, écrasement, bascule de rôle ou synchronisation métier automatique. La découverte ne révèle aucune donnée sensible.
- Profil fiscal initial Algérie (DZA), DZD, Africa/Algiers, français/arabe RTL, régime à sélectionner, TVA 19 % et 9 % selon éligibilité, IFU sans TVA par défaut, exonérations motivées et datées.
- Loi de finances 2026, article 58 créant l’article 51 bis du CTCA : sécurité, inaltérabilité, conservation/archivage et preuve éditeur/certification selon applicabilité. Aucune certification ne sera revendiquée sans preuve réelle.

### Audit du code
- apps/store-server rejette tout bind non-loopback. Aucun module de découverte LAN, pairing, TLS, identité de poste ou rôle serveur/client n'est présent.
- Le LAN reste désactivé intentionnellement : ouvrir HTTP sans TLS/pairing exposerait les données métier.
- Le panneau TVA web et les réglages de marque (NIF, RC, wilaya/commune, entête/pied) ne constituent pas encore un profil fiscal algérien ni un assistant unifié.
- L'assistant création/édition, IFU/réel/simplifié, DZD comme devise paramétrée, classification 9 % contrôlée, snapshots et dossier article 51 bis ne sont pas implémentés.

### Sources réglementaires consultées
- DGI TVA, mise à jour 23/02/2026 : https://www.mfdgi.gov.dz/fr/professionnels/services-pro/regime-reel/la-taxe-sur-la-valeur-ajoutee
- DGI IFU : https://www.mfdgi.gov.dz/fr/professionnels/services-pro/regime-forfaitaire-unique/ifu
- Loi n° 25-17 du 14/12/2025, LF 2026, article 58 : https://www.dgb.mf.gov.dz/wp-content/uploads/2026/01/LF-2026.pdf

### Livraison documentaire sur main
- docs/fiscal/ALGERIA_DZA_2026.md : profil fiscal, régime, TVA, IFU, article 51 bis, snapshots et tests.
- docs/LAN_SERVER_ELECTION.md : découverte, confirmation, conflit entre serveurs, migration, sécurité et tests.
- Aucune fonction n'est déclarée livrée par ces documents. Le serveur reste loopback-only jusqu'à livraison TLS/pairing.


## Décision UX — validation simple et permanente des postes LAN — 16/12/2026

- Le serveur doit valider chaque poste client et rester l'autorité centrale d'accès métier.
- Premier rattachement : demande au serveur, approbation explicite simple par l'administrateur (bouton ou code local à usage unique), puis justificatif d'appareil opaque, protégé et révocable.
- Reconnexions automatiques sans saisie/confirmation répétée ; le serveur valide le justificatif sur chaque requête métier ou session courte renouvelée automatiquement.
- Interface d'administration : liste, renommage, désactivation/réactivation et révocation ; révocation invalide les sessions et bloque les requêtes suivantes.
- Pas de MFA obligatoire, pas de compte cloud/Internet pour le pairing LAN, pas de code à chaque démarrage. Comptes et rôles des utilisateurs restent séparés de l'autorisation du terminal.
- La simplicité ne supprime ni la validation serveur ni le chiffrement TLS ; le listener reste loopback-only tant que TLS, pairing et révocation ne sont pas livrés.
- Documentation mise à jour dans docs/LAN_SERVER_ELECTION.md. Implémentation toujours en attente.

 
## Implémentation initiale — registre des postes approuvés — 16/12/2026

- Ajout de `apps/store-server/src/devices.rs` : registre JSON persistant, états pending/authorized/revoked, justificatif aléatoire opaque, stockage du seul SHA-256, rotation à chaque approbation, révocation immédiate et test d'absence du secret brut sur disque.
- Ajout dans `main.rs` : demande de pairing, liste, approbation, révocation et middleware qui refuse les opérations métier sans identifiant de poste + justificatif valide.
- Le registre est configurable via `POS_DEVICE_REGISTRY_PATH`, avec `pos-devices.json` par défaut.
- Les endpoints d'administration sont actuellement accessibles uniquement parce que le serveur reste loopback-only. Ils ne doivent pas être exposés sur le LAN avant TLS, interface d'approbation administrateur protégée, limitation de débit, audit et tests bout en bout.
- Cette première tranche n'est pas le pairing LAN complet : pas encore de découverte réseau, UI d'approbation, TLS, sessions utilisateur/roles ni gestion transactionnelle du registre JSON multi-processus.
- Tests unitaires ajoutés dans le module ; exécution CI/build non encore confirmée.


## Durcissement du pairing des postes — 16/12/2026

- Vérification des justificatifs appareil durcie : comparaison des empreintes SHA-256 à longueur fixe sans sortie anticipée dépendante du contenu.
- Test de régression ajouté : justificatif valide, justificatif altéré et longueur incorrecte.
- Limite conservée explicitement : cela ne constitue pas l'interface d'approbation administrateur et n'autorise pas l'ouverture LAN. Le listener reste loopback-only jusqu'à la protection de l'admin, TLS, stockage client et tests E2E de révocation.
- **Statut : CREDENTIAL_COMPARISON_HARDENED / LAN_PAIRING_NOT_READY.**


## Correctifs CI et durcissement de l'administration locale des postes — 16/12/2026

- Analyse des runs CI du commit f384234 : les tests store-server révélaient un test de rejet de newline mal écrit (il testait les deux caractères backslash+n), le formatage pos-core avait une ligne vide superflue, et le build RNW construisait windows/windows/ForslogPosWindows.sln.
- Corrections poussées : test avec véritable échappement newline, formatage du test de règles, et solutionFile relative au sourceDir Windows.
- Le registre des postes ne réécrit plus son JSON à chaque requête métier ; last_seen_at est mis à jour en mémoire.
- Les routes de gestion des postes (liste, approbation, révocation) exigent désormais POS_LOCAL_ADMIN_TOKEN (minimum 32 caractères) via x-pos-admin-token ; secret absent = HTTP 503, secret absent/incorrect = HTTP 401. La demande de pairing reste séparée et ne donne aucun accès métier.
- Comparaison du secret administrateur sans sortie anticipée et test unitaire des valeurs valides/altérées/tronquées.
- README store-server documente la configuration et les limites. Le serveur reste strictement loopback-only ; aucune exposition LAN n'est autorisée.
- **Statut : CI_REPAIR_PUSHED / LOCAL_ADMIN_GATE_IMPLEMENTED / STORE_SERVER_CI_PENDING.** La compilation/test CI doit confirmer les modifications avant d'annoncer un résultat vert. L'UI d'administration native, TLS, rate limiting, audit persistant, découverte LAN, client credential storage, réactivation/renommage/désactivation et fencing restent ouverts.

- Après le premier run du durcissement, rustfmt a signalé deux ajustements de mise en forme dans le middleware administrateur ; ils ont été corrigés sur main (commit 90c2886). Le nouveau run correspondant est attendu ; aucun statut vert n'est revendiqué à cette étape.


## Cycle de vie des postes et traçabilité locale — 16/12/2026

- Ajout des états `disabled` et des opérations renommage, désactivation et réactivation explicite. La réactivation d'un poste désactivé/révoqué le replace en attente ; une nouvelle approbation est obligatoire pour émettre un nouveau justificatif.
- L'approbation est désormais limitée aux postes `pending`, afin d'empêcher la rotation accidentelle d'un secret actif par un second clic.
- Ajout d'événements d'audit persistés avec horodatage, action, cible et marqueur d'acteur administrateur local.
- Routes protégées par `POS_LOCAL_ADMIN_TOKEN` : `POST /api/v1/devices/rename`, `/disable`, `/reactivate`.
- Tests unitaires du cycle de vie : invalidation immédiate du secret, réactivation en attente, nouvelle approbation, révocation et conservation de l'audit.
- Limites non levées : acteur d'audit non nominatif, journal JSON non inviolable, registre non multi-processus, absence d'UI native, stockage sécurisé côté client, limitation de débit, TLS, découverte LAN, identité d'installation stable, fencing et tests E2E. Le serveur reste loopback-only.
- **Statut : DEVICE_LIFECYCLE_IMPLEMENTED_PENDING_CI / LAN_PAIRING_NOT_READY.**


## Vérification CI et persistance de l'audit — 16/12/2026

- Sur le run CI `49787669792` (commit `20f3aac`), le job Windows a terminé avec succès le formatage Rust, les tests `pos-core`, `pos-infra` et le contrôle + tests du serveur indépendant `pos-store-server`. Les tests `desktop-native` étaient encore en cours au dernier relevé.
- Le build Android APK et le job Web/TypeScript/tests domaine sont passés sur ce run.
- Le build React Native Windows échoue à l'étape d'autolinking, après génération du projet : `project.projectFile invalid`, « Project is required but not specified in react-native.config ». Le typecheck et la génération Windows sont néanmoins passés. Ce problème RNW est distinct du serveur LAN et reste à corriger.
- Ajout d'une assertion de test vérifiant que les événements d'audit et l'état Pending du poste survivent au rechargement du registre JSON. **Ce nouveau test attend son propre résultat CI.**
- Statut : `DEVICE_LIFECYCLE_IMPLEMENTED_CI_BASELINE_PASSED_PENDING_NEW_TEST`; `LAN_PAIRING_NOT_READY`.

- Ajout de `GET /api/v1/devices/audit`, protégé par le même contrôle administrateur local, pour consulter les événements persistés du cycle de vie des postes.
- Le journal reste un historique JSON local modifiable par l'administrateur système : il n'est pas inviolable et ne remplace pas un journal de sécurité externe.


## Tests d'intégration HTTP de l'administration des postes — 16/12/2026

- Ajout d'un utilitaire de test Tower pour exercer le vrai routeur Axum sans démarrer PostgreSQL : pool SQLx lazy, registre et runtime de démonstration isolés dans le répertoire temporaire.
- Test de routes : secret admin non configuré = HTTP 503 ; header absent ou incorrect = HTTP 401 ; header correct = HTTP 200.
- Test de séparation : la demande de pairing reste accessible sur loopback sans secret admin et retourne HTTP 202, sans pour autant approuver le poste ni émettre de credential.
- Ajout de la dépendance de test Tower uniquement dans `[dev-dependencies]`.
- README store-server mis à jour avec la route d'audit, les scénarios couverts et les limites.
- Les commits de code déclenchent une nouvelle CI ; résultat en attente de vérification. Aucun test n'est déclaré vert avant le retour GitHub Actions.
- Les prochaines lacunes restent : TLS, discovery LAN, stockage sécurisé du credential côté client, UI native d'approbation, limitation de débit, identité nominative de l'administrateur, audit inviolable, registre multi-processus et tests E2E de révocation. Le serveur reste loopback-only.
- **Statut : ROUTER_TESTS_ADDED / CI_PENDING / LAN_PAIRING_NOT_READY.**


## Correctif de configuration RNW — autolinking Windows — 16/12/2026

- La documentation officielle React Native Windows 0.84/0.85 indique que `project.windows.project` est obligatoire et doit déclarer `projectFile`, chemin relatif à `sourceDir` (exemple documenté : `MyApp\\MyApp.vcxproj`). Source : https://microsoft.github.io/react-native-windows/docs/config/
- Le workflow CI exécute `npm run windows:init` avant le build : le dossier Windows est donc généré pendant le workflow et n'est pas nécessairement présent dans Git.
- Le nom d'application déclaré dans `app.json` est `ForslogPOSWindows`. La configuration déclare désormais `ForslogPOSWindows.sln` et `ForslogPOSWindows/ForslogPOSWindows.vcxproj`, au lieu de laisser le CLI déduire un projet incomplet.
- **Statut : CONFIGURATION CORRIGÉE SELON LE SCHÉMA OFFICIEL / BUILD WINDOWS EN ATTENTE DE CI.** Le chemin doit encore être confirmé par le build généré sous Windows ; si le template RNW 0.85 produit un autre chemin, corriger selon la sortie réelle, sans déclarer le build réussi par anticipation.


- **Retour CI intermédiaire :** le workflow store-server du commit `7f3c232` a échoué uniquement à l'étape `cargo fmt --check` ; les tests et le build ont été ignorés. Le diff rustfmt a été relevé et les lignes signalées dans `main.rs` ont été reformattées dans le commit `0129b70`. Il ne s'agit pas d'un échec de test fonctionnel. Une nouvelle exécution doit confirmer le formatage, la compilation et les tests du routeur.


## Persistance atomique du cycle de vie des postes — 16/12/2026

- Correction d'un défaut de cohérence : les mutations du registre n'étaient auparavant appliquées en mémoire qu'après leur modification, puis persistées. Un échec disque pouvait donc laisser l'état runtime divergent du fichier durable (notamment une révocation non durable susceptible de disparaître au redémarrage).
- Les opérations pairing, approbation, révocation, renommage, désactivation et réactivation travaillent désormais sur une copie candidate ; le fichier est écrit/synchronisé/remplacé avant publication de l'état en mémoire.
- Si l'écriture échoue, l'ancien état reste actif en mémoire et sur disque. Le secret nouvellement généré lors d'une approbation échouée n'est jamais retourné.
- Test de régression ajouté : échec simulé d'écriture pendant approbation puis révocation, vérification de l'état Pending/Authorized, de la validité du credential et du dernier fichier durable.
- **CI dédié serveur sur `d2438fa` : rustfmt PASS, tests PASS, build Release PASS.**
- Le module de licence affiche encore des avertissements de code non utilisé : le vérificateur de licence n'est pas encore branché à la protection des routes métier.
- **Statut : DEVICE_REGISTRY_ATOMIC_PERSISTENCE_VERIFIED / LAN_PAIRING_NOT_READY.**



## Revalidation du chantier Populate — 16/12/2026

- Reprise directe sur `main`, HEAD testé : `314e4f0fae29004c4732cfe7ad1382a33a71f804`.
- Vérification Supabase : projet actif sur PostgreSQL 17.12 ; migrations distantes présentes jusqu'à `20261215205711_normalize_auth_rls_initplan_subqueries`. Les fonctions Edge `import-demo-products` (v4) et `seed-demo-data` sont actives ; le seeder historique `seed-demo-data` n'est pas le parcours Populate actuel et ne doit pas être réutilisé pour cette recette.
- Tests SQL rollback-only exécutés sur le projet connecté, sans erreur :
  - `supabase/tests/populate_demo_data.sql` : génération, idempotence, catalogue, achats/réceptions, stock/ledger, lineage, droits, nettoyage et reprise partielle.
  - `supabase/tests/populate_demo_checkout.sql` : checkout COD démo, isolation client, garde checkout public, désactivation et nettoyage/compensation.
  - `supabase/tests/demo_checkout_rpc_boundary.sql` : refus du checkout standard sur produits démo et autorisation de la RPC dédiée.
- Contrôle post-tests en lecture seule : 2 lots existants (1 actif, 1 nettoyé), aucun lot de test et aucune commande de test résiduelle. Aucun nettoyage du lot actif ni changement durable des flags checkout/storefront n'a été effectué.
- CI du HEAD `314e4f0` : Web (typecheck/tests/build) PASS ; Android APK PASS ; Windows Rust/serveur PASS ; Pages PASS. Le job React Native Windows échoue uniquement car le runner ne possède pas le Windows SDK `10.0.22621.0` (`MSB8036`) ; le typecheck RNW et la génération du projet passent. Ce défaut d'image runner est distinct de Populate.
- **Statut Populate : BACKEND_SQL_AND_CHECKOUT_VALIDATED / BROWSER_E2E_BLOCKED_EXTERNAL.** Le parcours navigateur Owner → génération → storefront/catalogue → checkout → nettoyage n'est pas encore prouvé en session réelle. Le dépôt n'a pas de test E2E navigateur configuré et aucun tenant jetable isolé avec magasin, dépôt et zone de livraison n'est disponible. La boutique active contient déjà des données et commandes réelles/démo : ne pas la détourner pour une recette persistante et ne pas nettoyer son lot actif.
- Prochaine étape bloquante : fournir un tenant de staging isolé et une session Owner/Admin de recette, puis exécuter le parcours navigateur complet. Ne pas créer de ressources payantes ou modifier les données existantes pour contourner ce blocage.



## Populate — contrôle de sécurité storefront après reprise — 16/12/2026

- **Correction du constat de configuration** : une lecture directe du projet Supabase actif révèle que l'unique organisation `PLOMBERIE` (`585591cf-5a24-471b-b306-e4613ea8afc5`) possède un storefront public activé et `demo_checkout_enabled=true` au moment du contrôle. Le magasin associé est nommé `Magasin de démonstration`. Ce constat actuel contredit l'état historique documenté précédemment (`demo_checkout_enabled=false`) ; ne pas considérer cette valeur historique comme l'état courant.
- L'organisation possède un seul magasin, un dépôt, une zone de livraison, un lot Populate actif et un lot nettoyé. Il n'existe donc pas de tenant/boutique séparé permettant de faire une recette persistante isolée sans toucher à l'environnement public actuel.
- Le lot actif `140faf93-6a02-406b-91f3-f45cd9a516bf` porte 24 produits actifs/publics et 16 commandes démo. Répartition des commandes : 4 terminées/livrées avec statut de paiement `collected`, 3 acceptées/planifiées, 3 placées/non planifiées, 3 en préparation/planifiées, 3 prêtes à expédier/en transit. Aucun montant COD collecté n'est enregistré sur ces 16 lignes au moment du contrôle.
- Ces commandes ont franchi des transitions métier et sont donc protégées par les règles de cleanup. **Ne pas nettoyer le lot actif, ne pas réinitialiser ces commandes et ne pas basculer le flag checkout sans décision explicite de l'exploitant**, car cela pourrait modifier le comportement d'une boutique actuellement publiée.
- Le checkout démo est un mode COD de test et ne déclenche aucun prestataire de paiement, mais l'état activé sur un storefront public mérite une vérification opérationnelle par l'Owner. Aucune mutation Supabase n'a été réalisée pendant ce contrôle.
- Conclusion de sûreté : le blocage de recette navigateur persiste et est renforcé par l'absence de tenant isolé. Le prochain environnement requis doit être un projet/tenant staging non publié, avec compte Owner/Admin et compte client de test distincts ; la production actuelle ne doit pas servir de terrain de recette.


## Populate — revue des alertes SECURITY DEFINER — 16/12/2026

- Relecture des alertes Supabase Security Advisor et des définitions/ACL PostgreSQL en lecture seule.
- Les deux fonctions accordées à `anon` sont les endpoints de lecture du storefront public : `pos_get_public_storefront(text)` et `pos_list_public_storefronts()`. Elles sont `SECURITY DEFINER` avec `search_path = ''`; leurs requêtes filtrent les organisations dont la boutique est publiée et ne retournent que les données de catalogue explicitement publiques. Leur exécution anonyme est cohérente avec le storefront public attendu. Ne pas retirer ce droit sans remplacer le contrat public.
- La fonction storefront détail expose notamment le booléen `demo_checkout_enabled`, les zones de livraison et les produits publics. Ne pas y ajouter de données privées ; toute évolution de ce payload doit rester revue comme une surface API anonyme.
- L'alerte « authenticated SECURITY DEFINER » remonte 73 fonctions. Pour les fonctions Populate examinées, `pos_list_demo_populations`, `pos_create_demo_web_order` et `pos_set_demo_checkout_enabled` vérifient explicitement l'authentification et/ou le rôle Owner/Admin ; leurs ACL n'accordent pas `EXECUTE` à `anon`. Les wrappers `pos_populate_demo_data` et `pos_cleanup_demo_population` sont `SECURITY INVOKER`, avec droits `authenticated`/service role.
- Conclusion : l'alerte Supabase est un signal de revue d'exposition, pas la preuve qu'une fonction est exploitable sans contrôle métier. Aucun REVOKE global ni changement de mode SECURITY n'a été appliqué : cela risquerait de casser des RPC métier légitimes. La revue exhaustive des 73 fonctions reste un chantier sécurité distinct et doit vérifier chaque garde d'accès et chaque appel frontend avant modification.
- `auth_leaked_password_protection` reste volontairement non traité, conformément à la contrainte de plan Supabase communiquée par l'exploitant.
- **Statut : POPULATE_RPC_ACL_REVIEWED / NO_UNSAFE_GRANT_CHANGES / STAGING_BROWSER_E2E_BLOCKED.**



## Audit sécurité PostgreSQL — inventaire des fonctions privilégiées — 16/12/2026

- Contrôle en lecture seule du projet Supabase actif : 78 fonctions `SECURITY DEFINER` dans `public` et 24 dans `private`. Toutes les fonctions recensées ont un `search_path` explicite ; aucune ACL n'a été modifiée.
- Dans `public`, 73 fonctions sont exécutables par `authenticated` et 2 par `anon`. Les deux seules fonctions anon sont `pos_get_public_storefront(text)` et `pos_list_public_storefronts()`, endpoints de lecture publique du storefront ; elles restent à contrôler comme API publique, sans retirer leur contrat d'accès par défaut.
- Première classification des 73 fonctions authenticated : 63 utilisent directement le contexte Auth (`auth.uid()` / `auth.jwt()`), 8 s'appuient sur les helpers d'autorisation du schéma privé, et les 2 fonctions restantes sont les lectures publiques storefront.
- Les helpers centraux examinés (`private.is_system_owner`, `has_customer_account_role`, `has_customer_account_organization_role`, `has_org_role`, `has_store_access`, `has_warehouse_access`) utilisent l'identité Auth et les tables d'appartenance/registre ; ils ne prennent pas les rôles depuis `user_metadata`. Les références à `user_metadata` repérées dans les fonctions publiques servent à préremplir un nom d'affichage, pas à accorder un rôle.
- Les fonctions `SECURITY DEFINER` du schéma `private` n'accordent pas EXECUTE à `anon`. Les grants `authenticated` de helpers privés doivent rester évalués dans le contexte de leur appel et ne sont pas, seuls, une preuve de faille.
- Le Security Advisor signale toujours 2 endpoints storefront anon et 73 fonctions authenticated : ce sont des alertes d'exposition à examiner individuellement, pas une justification de REVOKE global. Aucun changement SQL durable n'a été exécuté.
- **Limite / prochaine étape :** cet inventaire statique n'est pas encore l'audit sémantique complet des 73 corps de fonctions, de leurs tables touchées, de leurs contrôles tenant/store, ni des scénarios positifs/négatifs multi-utilisateurs. Le chantier Sécurité PostgreSQL reste ouvert jusqu'à cette revue et aux tests de non-régression. `auth_leaked_password_protection` reste volontairement hors périmètre.
- **Statut : SECURITY_DEFINER_INVENTORY_READ_ONLY / NO_GRANT_CHANGES / SEMANTIC_REVIEW_AND_MULTI_SESSION_TESTS_OPEN.**


## CI React Native Windows — sélection du SDK installé — 16/12/2026

- Le run `49825520961` a confirmé que l'installation npm, le typecheck TypeScript, la génération du projet RNW 0.85 et l'autolinking passent.
- L'échec natif est précisément `MSB8036` : le template généré cible Windows SDK `10.0.22621.0`, absent de l'image `windows-latest` utilisée par le runner.
- Le workflow sélectionne désormais la version la plus récente du Windows SDK effectivement installée (avec Include et Lib x64 présents) et retarget les projets générés `.vcxproj`, `.wapproj` et `.props` avant compilation. Aucun fichier applicatif généré n'est commité.
- Cette adaptation doit être confirmée par un nouveau run CI ; elle ne vaut pas preuve de compilation réussie tant que le job natif n'est pas vert.


## Validation du build Windows natif — 16/12/2026

- Workflow CI : [49863398916](https://github.com/forslog/POS/actions/runs/49863398916), commit source `f1b99ff7408f63acbb83e33cda0841b0d385a5a8`, branche `main`.
- Conclusion globale GitHub Actions : `completed / success`.
- Job `Build React Native for Windows (native)` : installation npm, typecheck, génération RNW, retarget du SDK Windows installé, compilation Release, vérification de l'exécutable et upload de l'artefact : tous `success`.
- Job `Build Windows Rust native (egui, no WebView)` : formatage, tests pos-core, pos-infra, store-server, desktop-native, ancien backend Tauri, compilation native et upload : tous `success`.
- Job Web : typecheck, tests domaine et builds de production : `success`.
- Job Android : compilation et upload APK debug : `success`.
- Artefacts présents et non expirés : `windows-react-native-release` (130 160 octets), `windows-rust-native` (7 196 998 octets), `android-debug-apk` (10 916 903 octets).
- Commit de tête de `main` vérifié : `f1b99ff7408f63acbb83e33cda0841b0d385a5a8`.
- **Clôture limitée : BUILD_WINDOWS_CI_VERIFIED.** Cette preuve valide la compilation des deux cibles et la production de leurs artefacts, mais ne valide pas la parité métier ni une recette interactive sur poste Windows réel.
- **Migration Windows complète toujours ouverte selon ADR-002 :** RNW n'est encore qu'un shell avec navigation, santé/readiness et Démo ; les espaces métier ne sont pas encore raccordés. Le serveur magasin n'expose pas encore les API transactionnelles métier, le LAN reste volontairement loopback-only, pairing/TLS/synchronisation et retrait de egui restent à faire. Ne pas annoncer la migration Windows complète.
- Prochaine séquence de migration : M0 contrats et modèle de sécurité ; M1 serveur magasin indépendant/installation et persistance ; M2 API métier transactionnelle ; M3 outbox/synchronisation ; M4 client RNW (pairing, auth, écrans métier) ; M5 parité et validation périphériques/installation ; M6 retrait des anciennes cibles seulement après critères de sortie.
- La demande Digital Signage est conservée comme chantier fonctionnel distinct à réaliser sur la cible Windows retenue : détection du deuxième écran, fenêtre publicitaire indépendante, playlists images/vidéos en boucle, gestion des campagnes et activation/désactivation explicite. Quand le signage est désactivé, l'écran secondaire doit être libéré pour un autre usage sans fermer une application externe ni perturber la caisse.


## Serveur magasin — répertoire de données persistant par plateforme — 16/12/2026

- Le serveur Rust ne place plus ses fichiers d'identité d'installation, registre des postes et état Démo dans le répertoire courant du processus, qui peut changer selon le raccourci, le service Windows ou l'environnement de lancement.
- Nouveau répertoire par défaut : `%PROGRAMDATA%/Forslog/POS` sur Windows ; `$XDG_STATE_HOME/forslog-pos` si XDG est configuré ; sinon `$HOME/.local/state/forslog-pos` sur Unix.
- `POS_STORE_DATA_DIR` permet de fixer explicitement le répertoire, notamment lors du provisionnement du service Windows. Les overrides individuels `POS_DEMO_STATE_PATH`, `POS_DEVICE_REGISTRY_PATH` et `POS_INSTALLATION_STATE_PATH` restent prioritaires.
- Aucun fichier de données existant n'est déplacé ni supprimé automatiquement. Les installations qui utilisaient les anciens chemins relatifs doivent définir les variables de chemin ou migrer leurs fichiers avec une procédure de sauvegarde contrôlée avant la mise en service.
- Sécurité inchangée : API HTTP loopback-only ; aucune ouverture LAN tant que TLS, pairing, authentification utilisateur et fencing ne sont pas implémentés.
- Commit code : `7d3d656244c0bfaef28670c2c5f72e8043e565af`. Documentation : `a0403a04e7e1fc7baca3330878648aec50ef95ea`. CI de cette tranche à confirmer.
- **Statut : STORE_SERVER_PLATFORM_STATE_PATH_IMPLEMENTED / CI_PENDING / WINDOWS_SERVICE_PROVISIONING_OPEN.**


## Validation du répertoire de données plateforme du serveur magasin — 16/12/2026

- Implémentation sur `main` : `7d3d656244c0bfaef28670c2c5f72e8043e565af`.
- Correction de formatage/configuration : `17562a6532d94eb8e97d9cc7e775b4ff55913b5d`.
- Répertoire par défaut stable : `%PROGRAMDATA%/Forslog/POS` sous Windows ; `$XDG_STATE_HOME/forslog-pos` ou `$HOME/.local/state/forslog-pos` sous Unix ; `POS_STORE_DATA_DIR` permet le provisionnement explicite. Les overrides individuels sont conservés.
- Aucun déplacement automatique des anciens fichiers : les chemins historiques doivent être migrés avec sauvegarde contrôlée ou configurés explicitement.
- CI dédiée serveur `49868658590` : formatage, tests et build Release PASS.
- CI intégrée `49868658236` : Web, Android, React Native Windows Release et Rust/egui Windows PASS ; artefacts Windows et Android présents.
- Déploiement Pages `49868658592` : build et publication PASS.
- **Statut : STORE_SERVER_PLATFORM_STATE_PATH_VERIFIED / CI_GREEN.**
- **Limites M1 encore ouvertes :** installation et supervision Windows Service, provisionnement PostgreSQL local, readiness réelle du service au démarrage, sauvegarde/restauration et migration contrôlée des anciens fichiers. Le serveur reste loopback-only.
- **M2 non commencé :** les RPC Supabase transactionnelles existantes ne sont pas directement portables (elles dépendent de `auth.uid()` et du contexte JWT). Il faut d'abord définir l'identité/session locale, les rôles et périmètres, puis porter les invariants transactionnels en SQL local ; aucun proxy de RPC Supabase ne doit être exposé.


## Assainissement cible Windows — React Native Windows natif offline-first — 16/12/2026

- Décision utilisateur confirmée : **React Native Windows offline-first, sans WebView**. La cible graphique Windows est RNW natif ; aucune WebView/WebView2, Tauri ou egui.
- Suppression de l'application graphique abandonnée `apps/desktop-native` (manifestes, sources et polices) de `main`. Les crates `pos-core`, `pos-infra` et le service `apps/store-server` sont conservés : ils portent le domaine et l'autorité métier locale.
- Workflow CI : suppression du job qui compilait/testait/publiait l'exécutable egui ; conservation de la validation Rust du domaine, de l'infrastructure et du serveur magasin ; build RNW natif maintenu.
- Workflow release : suppression de la cible Rust egui et de ses exigences de publication Windows trompeuses. La release Web/Android ne prétend plus fournir un exécutable Windows egui. Le packaging installable RNW doit être défini et validé avant d'être ajouté à la release.
- README RNW et ADR-002 corrigés pour refléter l'abandon effectif de egui.
- Commits d'assainissement : `c65a3ef` (CI), suppressions successives sous `apps/desktop-native`, `15aee67` (release).
- À faire dans le même chantier : audit des dépendances et scripts Tauri résiduels, audit des imports WebView, paquet RNW installable/MSIX, premier écran QR/PIN + essai local, fonctionnement sans Internet et suppression des chemins legacy non utilisés après vérification.
- **Statut : EGUI_CLIENT_REMOVED_FROM_MAIN_AND_PIPELINES / RNW_NATIVE_OFFLINE_FIRST_TARGET_CONFIRMED / CLEANUP_IN_PROGRESS.**


## Assainissement Tauri / RNW — 16/12/2026

- La CI a révélé des imports Tauri résiduels dans `src/auth/AuthGate.tsx`. Ils ont été retirés ; les adaptateurs `src/auth/localRuntime.ts` et `src/auth/tauriOAuth.ts` sont supprimés. Le flux Google Capacitor Android et le flux web Supabase sont conservés.
- Suppression de l'ancien backend `src-tauri` (manifestes Cargo, runtime embarqué, sessions et configuration Tauri). Les migrations SQL utiles ont été déplacées vers `apps/store-server/migrations`.
- Aucun démarrage automatique des migrations n'a été ajouté : elles restent non appliquées tant que le provisionnement de rôle PostgreSQL, la sauvegarde et le plan de migration ne sont pas définis. Aucune mutation implicite d'une base existante.
- Suppression de l'ancien client egui et de ses workflows déjà effectuée précédemment. Le serveur magasin indépendant, `pos-core` et `pos-infra` sont conservés.
- La CI initiale du nettoyage a échoué sur les imports Tauri manquants ; les imports et modules orphelins ont ensuite été retirés. Une nouvelle CI est nécessaire sur le dernier HEAD pour valider l'ensemble.
- **Statut : TAURI_BACKEND_AND_AUTH_REMOVED / SQL_MIGRATIONS_EXTRACTED / RNW_ONLY_WINDOWS_UI / CI_REVALIDATION_PENDING.**
- Restes ouverts : intégrer les migrations au cycle de vie du serveur avec procédure de sauvegarde/restauration ; fournir un packaging RNW installable (MSIX) ; remplacer le shell RNW par l'accueil QR/PIN et les parcours métier ; assurer l'offline-first et la synchronisation.


## Digital Signage — persistance locale et API de configuration — 16/12/2026

- Le commit de domaine multi-écrans 2449884 est bien ancêtre de main. Ses workflows CI ont été annulés par des pushes suivants ; aucun résultat vert n'est revendiqué pour ce SHA.
- Ajout de la migration locale 20261216190000_digital_signage_config.sql : configuration singleton par installation, révision monotone, journal d'audit, index et grants pos_app.
- Ajout des routes Rust protégées par POS_LOCAL_ADMIN_TOKEN : lecture config, remplacement transactionnel avec contrôle expected_revision et lecture des 100 derniers événements.
- Validation obligatoire via pos-signage::SignageConfig::validate() avant écriture. Les conflits renvoient HTTP 409 ; les configurations invalides HTTP 422. Configuration et audit partagent la même transaction.
- Dépendance locale pos-signage raccordée au store-server.
- La migration locale n'est pas auto-appliquée au démarrage ; elle doit être appliquée avec la procédure PostgreSQL avant utilisation. L'API échoue fermée si le schéma manque.
- Non livré : console RNW, inventaire natif DisplayConfig, fenêtres Win32, décodage WIC/Media Foundation, player isolé, cache offline et sync Supabase. Le serveur reste loopback-only.
- Statut : SIGNAGE_LOCAL_CONFIG_API_IMPLEMENTED / MIGRATION_PENDING / CI_PENDING / NATIVE_PLAYER_NOT_STARTED.


## RNW — premier lancement natif — 16/12/2026

- La page d'entrée par défaut est désormais Accueil (au lieu de Caisse).
- Ajout de l'accueil première installation, des raccourcis Contact / À propos et d'une présentation honnête du parcours QR/PIN : activation non disponible tant que le service sécurisé d'émission/vérification n'est pas implémenté ; aucun QR/PIN fictif.
- L'essai de 15 jours peut être lancé depuis l'accueil lorsque le serveur local et PostgreSQL sont prêts ; le client interroge le service au montage et rafraîchit l'état local.
- Suppression de la formulation trompeuse selon laquelle l'ancien binaire egui resterait en production.
- Les coordonnées Contact restent à configurer par l'éditeur ; aucune coordonnée inventée.
- **Statut : RNW_FIRST_RUN_SHELL_DELIVERED / COMMERCIAL_QR_PIN_BACKEND_NOT_IMPLEMENTED / CI_PENDING.**


## Digital Signage — intégration du player au pipeline de release — 16/12/2026

- Ajout du job Windows `build-signage-player` dans `.github/workflows/release.yml`. Il publie `apps/signage-player` en .NET 8 self-contained pour `win-x64`, vérifie la présence de `SignagePlayer.exe`, puis archive le dossier publié dans un ZIP versionné.
- Le job de publication GitHub Release attend désormais le build du player signage. Le ZIP est inclus dans le même lot que les autres artefacts et reçoit automatiquement une entrée dans `SHA256SUMS.txt`.
- `docs/RELEASE_PIPELINE.md` documente le nouvel artefact et précise qu'il s'agit d'un ZIP autonome séparé, pas d'un installateur POS ni d'un démarrage automatique.
- Commits : `72812ff` (pipeline) et `b5962e4` (documentation).
- Validation : commit présent sur `main`. La CI et Pages ont été déclenchées sur le dernier commit et étaient encore en attente au moment de cette entrée. Le workflow de release n'a pas été déclenché, car cela publierait une nouvelle version/tag ; le build signage autonome précédent avait réussi dans Actions.
- **Statut : SIGNAGE_PLAYER_INCLUDED_IN_VERSIONED_RELEASE_PIPELINE / RELEASE_BUILD_PENDING / NOT_INSTALLER_INTEGRATED.**
- Bloqueurs de clôture : identification physique stable via DisplayConfig, découverte et affectation des écrans dans la console RNW, gestion hot-plug, préflight codec/fallback observable, cache/offline/synchronisation Supabase, supervision, intégration au packaging et au cycle de vie POS, migration contrôlée, tests automatisés et recette multi-écrans. Aucun test matériel n'est revendiqué.
## Recettes E2E navigateur — préparation du tenant de recette et harnais Playwright — 16/12/2026

- Chantier : débloquer les recettes E2E navigateur bloquées (Populate, storefront demo COD, COD livreur) dont le verrou externe est l'absence de tenant de recette isolé.
- Cause racine : aucun outil de provisionnement ni harnais navigateur n'existaient ; chaque tentative restait bloquée sur la préparation manuelle du tenant.
- Livrables :
  - `supabase/staging/provision_staging_tenant.sql` — provisionnement idempotent du tenant `RECETTE E2E STAGING` (organisation, rôles/permissions owner..courier, membership Owner depuis `auth.users`, abonnement free, magasin `RECETTE-STORE-01`, dépôt `RECETTE-WH-01`, caisse `RECETTE-POS-01`, zone de livraison, drapeaux `public_storefront_enabled` + `demo_checkout_enabled`, audit log). Exécution psql avec `set app.staging_owner_uuid = '<uuid>'` ; réservé à un projet Supabase de staging.
  - `supabase/staging/verify_staging_tenant.sql` — assertions post-provisioning (org active, drapeaux, magasin+dépôt, zone, membership Owner) qui échouent explicitement si un prérequis manque.
  - `tests/e2e/` — harnais Playwright : `playwright.config.ts`, `helpers/staging.ts` (sessions de recette via `auth.admin.generateLink`, garde `E2E_STAGING_MODE=1`, service_role staging uniquement), `owner-populate.spec.ts` (étapes 1-3 : sign-in Owner, visibilité du panier Populate, génération + idempotence + nettoyage derrière `E2E_ENABLE_POPULATE=1`), `storefront-demo-checkout.spec.ts` (étapes 4-7 : catalogue de recette, ajout panier, checkout démo COD, confirmation + OTP, visibilité côté compte client), `README.md`, `.env.example`, `tsconfig.json` dédié.
  - `package.json` : script `test:e2e` + devDependency `@playwright/test` ; `tsconfig.json` racine exclut `tests/e2e` ; `.gitignore` ignore `test-results/` et `playwright-report/` (`.env.e2e` déjà couvert par `.env*`).
  - `docs/POPULATE_STAGING_E2E_RUNBOOK.md` : section « Ready-to-use artifacts » ajoutée, statut passé à provisioning+harnais prêts, exécution toujours gated sur le projet de staging.
- Commandes/tests : `npm install` OK ; `npm run lint` (tsc --noEmit) OK ; `npm test` OK (37/37). Le harnais E2E n'est pas exécuté : aucun projet de staging n'existe (verrou externe inchangé), et aucun test E2E n'est branché dans la CI pour éviter tout accès involontaire.
- Statut : `STAGING_PROVISIONING_AND_BROWSER_HARNESS_READY / BROWSER_E2E_STILL_BLOCKED_EXTERNAL` — le blocage restant est la création du projet Supabase de staging, de ses deux comptes Auth (Owner + client) et de son URL d'hébergement.
- Prochaine action unique : créer le projet Supabase de staging, créer les deux comptes Auth, exécuter `provision_staging_tenant.sql` + `verify_staging_tenant.sql`, puis lancer `npm run test:e2e` avec la configuration `.env.e2e`.


## Correction CI — désactivation du déploiement RNW sur le runner — 16/12/2026

- Chantier : CI verte sur `main` après livraison du harnais E2E staging (`7df3eb2`/`ebad41e`, rebasé en `7df3eb2` poussé puis corrigé).
- Cause racine : le job « Build native Windows Release » utilisait `react-native run-windows --release --no-packager`, qui tente de **déployer** l'app sur le runner après un build pourtant réussi. Le déploiement échoue systématiquement en CI avec `FileLoadException: System.Text.Json, Version=9.0.0.0` (runner sans rôle de déploiement UWP). Échec identique et préexistant sur le run `49887858891` (commit `897daa6`), avant l'ajout du harnais E2E.
- Correctif : `.github/workflows/ci.yml` — ajout de `--no-deploy` à la commande `run-windows` avec commentaire explicatif. Le build MSB reste la validation native ; le packaging est couvert par l'étape « Build unsigned Windows MSIX package ».
- Validation : build local non applicable (runner Windows requis) ; correction validée par relecture des logs des runs `49889295417` et `49887858891` (même erreur, build « ✔ Building Solution » puis échec « Deploying »).
- Prochaine action unique : vérifier la CI verte sur le SHA final après push.


## Digital Signage — durcissement du player natif et installation utilisateur — 16/12/2026

- Moniteurs : le player utilise désormais le chemin périphérique DisplayConfig au lieu de persister le nom GDI. Une sortie physique déjà affectée est réservée et ne peut pas être réutilisée par une deuxième affectation `any_secondary` ou `device_path`. Les conflits et absences sont consignés ; la configuration reste conservée.
- Reconfiguration : la signature runtime inclut les items, repeat, shuffle, fit, transition et audio ; un changement d'option relance donc correctement le rendu au lieu de ne modifier que les bannières.
- Exploitation : ajout d'un journal local borné à 2 Mio sous `%LOCALAPPDATA%\Forslog\POS\signage\logs\player.log`, d'une sortie d'urgence globale Ctrl+Shift+F12 et de fenêtres signage Topmost sur les écrans explicitement affectés.
- Installation : ajout de `install.ps1` et `uninstall.ps1`. L'installation copie le player autonome dans le profil utilisateur et crée une tâche planifiée au logon ; le cache et les logs sont préservés à la désinstallation. Les scripts et README sont intégrés aux artefacts du workflow `signage-player` et au ZIP versionné de release.
- Documentation : `apps/signage-player/README.md`, `docs/SIGNAGE_SPEC.md` et `docs/RELEASE_PIPELINE.md` distinguent maintenant le ZIP compagnon du véritable installateur POS. La doc release ne prétend plus qu'un binaire Windows POS est livré par le workflow release actuel.
- Correctif CI Windows : l'étape de packaging MSIX échouait parce que `msbuild` n'était pas dans le PATH. Le workflow utilise maintenant `vswhere.exe` pour localiser l'installation Visual Studio et son MSBuild.
- Preuves : build WPF self-contained réussi sur le commit `9201862` (workflow `49892725260`). La CI complète avait réussi les jobs Web, Android et Rust sur `603d4b8`, mais le packaging MSIX avait échoué sur la résolution de MSBuild ; le correctif `8971202` est intégré. Le dernier run CI du commit `bb91924` était encore en attente ; la validation complète du SHA courant reste requise.
- Limites non résolues : la migration signage reste à appliquer dans la base PostgreSQL locale ; l'inventaire/affectation des chemins physiques n'est pas encore exposé dans la console RNW ; le player n'est pas intégré au cycle de vie ni à l'installateur POS ; la synchronisation Supabase des médias/configs, le préflight codec et la recette multi-écrans restent ouverts. Aucun test sur matériel physique, signature Authenticode ou installateur POS complet n'est revendiqué.
- **Statut : NATIVE_PLAYER_BUILD_VERIFIED / PER_USER_COMPANION_INSTALLER_ADDED / WINDOWS_MSIX_PIPELINE_FIX_PENDING_VALIDATION / NOT_PRODUCTION_READY.**


## Digital Signage — reprise hors ligne du dernier état connu — 16/12/2026

- Le player persiste désormais atomiquement les réponses valides de `screens` et `now?screen=...` sous `%LOCALAPPDATA%\Forslog\POS\signage\state`, indexées par SHA-256 du chemin API.
- En cas d'indisponibilité du store-server, timeout ou réponse HTTP invalide, il recharge le dernier snapshot JSON valide. Le cache média SHA-256 existant permet de continuer la lecture des assets déjà téléchargés ; un média absent reste en attente de téléchargement.
- Le timeout des appels de configuration est limité à cinq secondes afin qu'une indisponibilité locale ne bloque pas le cycle de réconciliation plusieurs minutes. Le téléchargement média conserve son timeout long.
- Le fallback offline est journalisé. Le snapshot est remplacé par écriture temporaire puis renommage atomique ; une erreur de cache n'empêche pas d'utiliser une réponse serveur valide.
- Documentation mise à jour dans `apps/signage-player/README.md` et `docs/SIGNAGE_SPEC.md`.
- Validation : compilation du player sur le commit précédent `9201862` réussie ; la compilation du nouveau fallback offline est déclenchée par le workflow `signage-player` run `49893261428` et reste à confirmer.
- **Limites :** pas de quota/LRU, pinning média, sync Supabase, préchargement ou préflight codec. Si le snapshot est absent et le store-server indisponible au premier lancement, le player ne peut pas inventer une configuration d'écran.
- **Statut : LAST_KNOWN_STATE_OFFLINE_RECOVERY_IMPLEMENTED / BUILD_PENDING / NOT_PRODUCTION_READY.**


## Digital Signage — inventaire des moniteurs dans la console — 16/12/2026

- Le player Windows publie les moniteurs actifs à partir de DisplayConfig + Screen.AllScreens : chemin périphérique stable, nom GDI, libellé, position, résolution et écran principal.
- Le store-server conserve l'inventaire en mémoire, valide les dimensions/chemins et rejette les doublons. Le POST player est disponible uniquement sur le serveur loopback ; le GET console est protégé par le jeton administrateur local.
- Heartbeat toutes les 30 secondes, publication immédiate lors d'un changement d'inventaire et expiration côté serveur après 90 secondes sans heartbeat. Le redémarrage du serveur provoque une republication périodique.
- La console RNW affiche les moniteurs détectés et permet d'affecter la playlist courante à un chemin device stable. Les validations Rust empêchent les sélecteurs physiques dupliqués ; le player réserve chaque sortie physique à une seule fenêtre.
- Les appels de publication d'inventaire ont un timeout de cinq secondes ; l'indisponibilité du serveur n'interrompt pas la boucle de lecture.
- L'installateur compagnon arrête maintenant l'ancienne instance avant la mise à jour des fichiers, puis relance le player après réenregistrement de la tâche planifiée.
- Validation : `cargo fmt`, tests et build store-server réussis sur `41e525f` (workflow `49894025669`). Build WPF .NET 8 self-contained réussi sur `dc6a0aa` (workflow `49894003181`) ; artefact `pos-signage-player-win-x64`, 71 915 527 octets, SHA-256 `072cffadc6c7cc9a720d745bb9942acd2d05348155c4b55cdd30b343b81fe861`. La CI générale du SHA `41e525f` a été annulée par des pushes suivants ; la CI finale du SHA courant doit encore passer.
- Limites : inventaire local en mémoire et non synchronisé ; pas encore d'EDID complet, DPI/orientation, hot-plug événementiel, états détaillés ni recette matérielle. Le player reste un composant compagnon et n'est pas intégré à l'installateur POS.
- **Statut : NATIVE_MONITOR_INVENTORY_AND_PHYSICAL_ASSIGNMENT_IMPLEMENTED / STORE_SERVER_BUILD_VERIFIED / FINAL_CI_PENDING / NOT_PRODUCTION_READY.**


## Correction CI — SolutionPath pour le packaging MSIX RNW — 16/12/2026

- Chantier : CI verte sur `main` (suite du chantier recettes E2E / livraison production).
- Cause racine : après la correction MSBuild (`8971202`), l'étape « Build unsigned Windows MSIX package » échoue avec `RequireSolution.targets(12,5): error : The property SolutionPath is not defined` (run `49894566691`, commit `2310f2d`). `react-native-windows` exige que les projets soient construits via un fichier solution valide ; le step msbuild le `.wapproj` directement sans `/p:SolutionPath`.
- Correctif : `.github/workflows/ci.yml` — découverte du `.sln` RNW et passage de `/p:SolutionPath=<sln>` à l'invocation msbuild du packaging.
- Validation : relecture du log du run `49894566691` (erreur exacte RequireSolution.targets) ; vérification CI sur le SHA final après push.
- Prochaine action unique : CI verte sur le SHA final.


## Sécurité des paniers et attribution des accès — 17/12/2026

- **Isolation POS par utilisateur :** le chargement des tickets brouillons, leur création, mise à jour et transition sont déjà filtrés côté RPC par `created_by = auth.uid()`. Le client réinitialise désormais le panier et les tickets en mémoire lorsque l'identité staff ou la session de caisse change ; le composant POS est remonté avec une clé d'identité staff pour éviter la réutilisation d'état React entre comptes.
- **Isolation storefront :** les clés localStorage du panier et de la demande de facture sont désormais indexées par identité Auth Supabase ; les invités utilisent un identifiant de session distinct. Le chargement est bloqué tant que le bon espace de stockage n'est pas chargé, et les données transitoires de checkout sont réinitialisées au changement de compte.
- **Accès organisation/boutique :** ajout de la RPC `pos_assign_organization_member_by_email(jsonb)`, exécutée en `SECURITY DEFINER` avec `search_path = ''`. Founder peut affecter dans toute organisation active ; un Owner/Admin local ne peut affecter que dans sa propre organisation. Les rôles opérationnels exigent au moins une boutique autorisée ; l'Owner reste réservé au Founder. Les comptes cibles doivent exister dans Supabase Auth et avoir confirmé leur e-mail.
- La RPC vérifie l'appartenance à l'organisation, les boutiques actives du bon tenant, sérialise les affectations concurrentes, protège les memberships Owner, écrit audit et notification, et refuse anon. Vérification ACL live : anon = refusé, authenticated = autorisé.
- UI ajoutée dans la console Founder et le panneau d'administration des membres. Type Supabase généré mis à jour. Migration appliquée au projet `mevzxtxsctuxmogywwyw`.
- Test transactionnel live : affectation d'un compte existant à une boutique confirmée par la RPC ; transaction annulée par `ROLLBACK`, aucune modification de données conservée.
- Validation de build frontend encore en attente de la CI du SHA courant. Le test SQL d'affectation avec un nouvel utilisateur non membre n'a pas trouvé de fixture libre dans l'organisation actuelle ; le parcours d'affectation sur un compte existant a, lui, été exercé dans une transaction annulée.
- **Statut : CART_IDENTITY_ISOLATION_IMPLEMENTED / ACCESS_ASSIGNMENT_IMPLEMENTED_AND_MIGRATED / CI_PENDING.**


## Intégration du player Signage au déploiement POS — 17/12/2026

- Le paquet Windows Store Server inclut désormais l'archive autonome du player WPF .NET 8 produite par le job `build-signage-player`. Le job Store Server dépend explicitement du succès de ce build et échoue si l'archive ou `SignagePlayer.exe` manque.
- `install-windows.ps1` installe les binaires player dans le dossier utilisateur POS, crée la tâche de démarrage automatique, démarre le Store Server puis lance le player supervisé. `uninstall-windows.ps1` retire les tâches et binaires player ; le cache, les médias, l'état hors ligne et les logs restent préservés.
- L'espace « Affichage » de la console Windows est aussi visible aux administrateurs dont le droit `store.manage` est limité au magasin sélectionné, et pas uniquement aux memberships d'organisation.
- **Limites non masquées :** la PWA/Android n'a toujours pas de console Signage. Le serveur local reste loopback-only ; aucun pilotage mobile LAN ou cloud, aucune synchronisation cloud des campagnes/médias n'est livré. Le câblage de la release Windows doit être validé par le job de release (non déclenché pendant cette modification) et la recette multi-écrans reste à faire sur matériel réel.
- **Statut : WINDOWS_PLAYER_BUNDLED / STORE_SCOPED_NAVIGATION_FIXED / MOBILE_AND_CLOUD_SIGNAGE_OPEN / HARDWARE_E2E_BLOCKED_EXTERNAL.**


## Audit complet Web/POS et reprise de stabilité WinUI — 19/12/2026

- Audit de bout en bout actualisé dans `docs/WEB_FEATURE_RULES_DEEP_AUDIT_2026-12-19.md` : espaces Web/public, rôles et permissions, caisse, tickets, catalogue, TVA, stock/inventaire, fournisseurs/achats, commandes, livraison/COD, retours, rapports, équipe, publication boutique, licences, sécurité, backup/sync et matrice de parité WinUI.
- Mise à jour de `docs/WINDOWS_WINUI_MIGRATION_PLAN.md` avec l'état réel par module et les priorités P0/P1/P2. Mise à jour du README pour retirer les affirmations obsolètes qui décrivaient RNW/egui/Tauri comme architecture Windows cible.
- Le contrôle CI WinUI a révélé trois groupes de problèmes et ils ont été corrigés sur `main` :
  1. fermeture manquante de la grille PageHost XAML (`0bd1d0be`) ;
  2. propriétés de défilement attachées incorrectement au TextBox (`85ec469b`) ;
  3. huit champs fournisseurs/achats/rapports déclarés deux fois dans MainWindow (`76a53c40`).
- La validation précédente `50418189434` a échoué sur les doublons C# ; après correction, le workflow `50418385266` sur le commit `76a53c40` a réussi : Restore, Build Debug et Build Release x64 PASS.
- Constats majeurs : l'onglet Commandes WinUI est encore sans panneau ; retours, livraison/COD, impression physique, mouvements de caisse, équipe, backup et Signage ne sont pas portés dans WinUI ; la TVA WinUI est globale seulement ; le paiement mixte n'enregistre pas encore les montants espèces/carte séparés ; les achats API acceptent plusieurs lignes mais l'écran courant ne crée qu'une ligne.
- PostgreSQL reste la base cible. L'installateur final EXE hors ligne n'est pas produit et les packages historiques demandant PostgreSQL installé séparément ne satisfont pas l'exigence de distribution.
- **Statut : WEB_AND_BUSINESS_RULES_AUDITED / WINUI_PARITY_GAPS_DOCUMENTED / README_AND_MIGRATION_PLAN_ALIGNED / XAML_AND_DUPLICATE_FIELDS_FIXED / WINUI_DEBUG_AND_RELEASE_BUILD_PASS / CLEAN_MACHINE_RUNTIME_PENDING.**
