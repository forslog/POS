> État courant : consulter en priorité la section « État vérifié après reprise du chantier 1 » en fin de document. Elle remplace les snapshots historiques antérieurs lorsque les états de publication, les compteurs de migration ou les exécutions CI ont évolué.

# POS — Registre central des travaux restants

> Dernière révision : 13 décembre 2026 (spécification UX caisse multi-paniers).
> Dépôt : https://github.com/forslog/POS
> Branche autorisée : `main` uniquement.
> Ce fichier est le document de reprise prioritaire pour toute IA ou développeur qui continue le projet. Le `docs/WORKLOG.md` conserve l'historique ; ce registre décrit l'état courant, les tâches ouvertes et les critères de clôture.
> Règle : mettre à jour ce fichier dans le même commit que chaque chantier significatif. Ne jamais cocher une tâche sans preuve reproductible.

## 0. Instructions obligatoires pour l'agent qui reprend

1. Lire ce fichier, puis `docs/WORKLOG.md`, `README.md`, `docs/POS_CAISSE_TVA_INVENTAIRE.md`, les migrations Supabase et le code réellement présent sur `main`. Ce registre peut être ancien : vérifier les faits avant d'agir.
2. Travailler directement sur `main`. Ne pas créer de branche ni de workspace fictif.
3. Exécuter une séquence autonome : auditer → corriger la cause racine → ajouter/adapter tests → exécuter tests ciblés → exécuter toute la CI → contrôler les migrations distantes → documenter les preuves → commit → vérifier CI du commit → passer au chantier suivant.
4. Après chaque commit, mettre à jour ce fichier : état, commit SHA, tests, CI, éventuels risques et prochaine action. Ne pas attendre une demande de l'utilisateur.
5. Ne jamais prétendre qu'un chantier est terminé si seul le frontend a changé, si une mutation reste en mémoire React, si une RPC n'est pas transactionnelle, si les tests ne couvrent pas le scénario, ou si le build CI n'est pas vert.
6. Ne jamais supprimer, écraser, réinitialiser ou réinterpréter les données métier existantes. Toute migration destructive est interdite sans stratégie de sauvegarde, compatibilité, vérification et rollback.
7. Les tests sur matériel, appareils, OAuth réels ou comptes utilisateurs ne peuvent pas être inventés. Les marquer « bloqués — recette physique/externe requise », fournir la procédure exacte et terminer tout ce qui est testable automatiquement.
8. En cas d'échec, diagnostiquer la cause racine, corriger, relancer. Ne pas masquer par `|| true`, tests désactivés, assertions affaiblies ou faux ACK.
9. Toute mutation métier doit être autorisée côté serveur (RLS/RBAC), scoped à l'organisation et au dépôt, transactionnelle, idempotente si elle peut être rejouée et auditée.
10. Respecter les règles d'architecture ci-dessous. Ne pas introduire SQLite, Firebase, Electron, un état React présenté comme persistant, ou une synchronisation réputée réussie sans ACK durable.
11. Toute release distribuable (stable, beta, alpha, RC) doit être une GitHub Release contenant les binaires pertinents, notes de version et checksums. Un artefact CI seul n'est pas une release.
12. Si un secret, une action humaine, une validation réglementaire ou un appareil est indispensable, avancer sur les parties indépendantes puis consigner précisément le blocage. Ne pas demander d'autorisation pour les opérations normales de développement, tests et corrections.

## 1. État de la branche et preuves connues

- HEAD vérifié sur `main` le 13/12/2026 : `877c3b9b8e62ef877544c9d38222fa88cac875d1` — migration de durcissement organisations, test SQL tenant isolation et registres actualisés.
- CI `49038677756` sur ce HEAD : `queued` au dernier contrôle ; Pages `49038677632` : `pending`. Ne pas considérer la CI comme verte avant conclusion finale.
- CI/Pages vertes sur des commits précédents ne valident pas ce HEAD.
- La CI verte valide les tâches exécutées par le pipeline, pas les installations réelles, OAuth Google, scanner HID physique, caméra sur appareils ou recette métier.
- Commit VAT : `fbe5f226c9d596ebd917542cc4cd76d018e98bb8`; migration distante appliquée et tests transactionnels rollback vérifiés.
- Commit UI caisse / aperçu TVA / total : `554dad71a7261e096a7bffb09da1e6f3ee9879e`.
- Commit architecture/TVA documentation : `e1ae0857a3478bfb6a173adfa69e4dee5026a354`.
- Commit préférences locales : `6fe2a1c93a71859a33c5b95e2d2e1b549a4d580f`.
- Les SHA ci-dessus sont des points de repère ; toujours vérifier l'état actuel de `main` et les runs associés.

## 2. Décisions d'architecture non négociables

- Web/PWA : React + Vite.
- Windows : Tauri 2 + Rust.
- Android : Capacitor 8 + Google Sign-In natif.
- Backend central : Supabase Auth, PostgreSQL, RLS, Storage, Realtime.
- POS local : PostgreSQL local sur le poste hôte Windows. SQLite interdit.
- Clients Windows/Android : API Rust authentifiée sur le LAN ; aucun accès SQL direct depuis les clients.
- Web/PWA/e-commerce : Supabase PostgreSQL.
- Supabase Realtime est une notification, pas un protocole de réplication.
- Aucun secret service-role/SQL dans le frontend.
- Aucune donnée métier de démonstration dans le bundle.
- Aucune vente, opération de stock, clôture, remise ou remboursement ne doit être confirmée uniquement dans l'état React.
- Une synchronisation n'est ACK qu'après commit durable distant.
- Les montants financiers et le stock ne doivent pas utiliser une résolution « last write wins ».
- Aucun basculement de serveur LAN sans autorité exclusive vérifiable (lease/epoch/fencing) et sauvegarde.
- `main` uniquement.

## 3. Priorités — à traiter dans cet ordre

### P0 — Sécurité critique : rôle Owner système (non conforme à l'audit)

**État : PARTIALLY_VALIDATED — frontière serveur appliquée et tests négatifs transactionnels passés ; validation positive du compte système et CI finale encore ouvertes.**

Exigences :
- L'identité Owner système est déterminée exclusivement côté serveur Supabase. L'adresse `forslog@gmail.com` ne doit jamais être codée dans le frontend, bundle, variables Vite publiques ou logique client.
- Seul un compte authentifié dont le JWT porte exactement cette adresse, lié à son propre `sub`, et dont l'adresse est confirmée dans `auth.users`, obtient le statut Owner système. Ne pas faire confiance à `user_metadata` ou à une adresse fournie par le client.
- Le Owner système accède à toutes les organisations sans membership conventionnel.
- Un administrateur d'organisation ne peut ni créer, promouvoir, modifier, rétrograder ni supprimer un membership `owner` existant.
- Les propriétaires d'organisations clientes existants restent inchangés.
- Un Owner système n'est pas une adhésion organisationnelle synthétique.

Constats audités :
- `AuthGate.tsx` ne recherche que les memberships actifs et traite l'absence de membership comme `no_membership`.
- L'écran actuel propose à tout utilisateur sans membership de créer une organisation et devenir `owner`.
- `public.bootstrap_organization(...)` est SECURITY DEFINER et permet actuellement à un utilisateur authentifié de créer une organisation et s'insérer comme rôle `owner` (vérifie surtout le JWT subject). C'est incompatible avec les exigences Owner.
- `private.has_org_role(...)` ne consulte que les memberships actifs ; aucun bypass Owner système.
- Policies constatées : `members_delete_owner`, `members_insert_admin`, `members_select_self_or_admin`, `members_update_admin`, `organizations_select_member`, `organizations_update_admin`.
- Au dernier audit, `forslog@gmail.com` n'était pas présent dans `auth.users`. Il faudra effectuer le premier login réel avant de valider le compte Owner ; ne pas créer une identité de remplacement.
- Ne pas toucher aux memberships propriétaires actuels `connacri@gmail.com` et `la3youne.oran@gmail.com`.

Travail :
- [x] Premier audit des helpers, policies membership/organizations, bootstrap RPC, Edge Function, triggers et grants. Audit global des autres fonctions SECURITY DEFINER encore à terminer.
- [x] Ajouter `private.is_system_owner()` SECURITY DEFINER, search_path vide, égalité exacte du claim JWT email, binding sub/auth.uid, correspondance `auth.users` et email confirmé.
- [x] Faire évoluer `private.has_org_role` : bypass Owner système sans membership ; les memberships Owner d'organisations existantes conservent leur accès.
- [x] Trigger BEFORE INSERT/UPDATE/DELETE protégeant tout membership `role='owner'` contre les modifications non Owner système ; protection supplémentaire de `organizations.owner_uid` et suppression d'organisation.
- [x] Désactiver l'ancien `bootstrap_organization` (aucun utilisateur/service-role ne peut s'auto-attribuer Owner) ; ajouter `pos_create_organization` Owner-only, sans membership Owner conventionnel. Le parcours onboarding normal reste à construire.
- [x] Premier tri des 199 policies : 166 s'appuient sur `has_org_role`, 42 sur `has_store_access`/`has_warehouse_access` (recouvrement possible) ; policies directes Owner/owner_uid auditées, trigger de protection présent. Aucun droit CREATE sur schema public pour anon/authenticated ; schema private non exposé à anon.\n- [ ] Terminer l'audit sémantique des 199 policies et des 14 policies sans référence textuelle à `has_org_role`/`has_store_access`. Exception `keepalive_anon_all` : policy ALL=true et grants larges, table contient 3 pings ; probablement endpoint de maintien en vie, mais appelant externe non identifié. Ne pas casser avant identification ; limiter les privilèges après preuve du contrat.
- [x] Exposer la RPC `pos_is_system_owner()` ; son résultat sert uniquement au routage, les protections restent côté DB.
- [x] AuthGate distingue `system_owner` sans fabriquer de membership ; premier écran plateforme listant les organisations et création Owner-only. Les fonctions d'administration plateforme restent à développer.
- [x] Tests SQL rollback-only exécutés sur le projet cible : spoof user_metadata/JWT refusé, owner membership INSERT/UPDATE/DELETE refusés à un Owner d'organisation ordinaire, owner_uid non modifiable, bootstrap et création plateforme refusés à un non-Owner. Compte Owner absent : test positif automatiquement sauté.
- [ ] Tests positifs : Owner confirmé accède à plusieurs organisations sans membership et ne modifie pas implicitement les rôles clients.
- [x] Migration `20261212193000_system_owner_security_boundary.sql` appliquée ; fonctions/triggers présents, ACL bootstrap retirée, nombre de memberships Owner existants toujours 2 après tests rollback.
- [x] Types DB, test SQL `supabase/tests/system_owner_security.sql`, AuthGate, Edge Function et registre mis à jour. CI finale de la dernière révision à confirmer.
- [ ] Premier login réel du compte Owner puis recette d'accès transversal.

Critères de sortie : tests négatifs/positifs passés, aucune fuite de l'adresse Owner dans le frontend compilé, RLS validée sur plusieurs organisations, migration versionnée et appliquée, CI verte. À ce stade, tests négatifs passés ; recherche GitHub du code frontend ne trouve aucune occurrence de l'adresse ; le compte réel n'existe pas encore dans auth.users. Restent bloqués : premier login/confirmation Owner, tests positifs réels, test cross-org avec JWT réel, recette dashboard et CI verte.

### P1 — Caisse POS : parcours de vente et scanner

**État : PARTIELLEMENT INTÉGRÉ ; recette et compléments ouverts.**

Déjà présents (à revérifier sur HEAD) :
- Catalogue et ticket côte à côte dans la caisse desktop.
- Total à payer agrandi.
- Champ scan/search qui reprend le focus après ajout d'article et certaines mises à jour du panier.
- Navigation drawer desktop/tablette et barre basse mobile.
- Résolution code brut, barcode/SKU, UUID produit, QR JSON et URL avec paramètres reconnus.
- Caméra BarcodeDetector pour EAN/UPC/Code128/QR avec arrêt du flux à fermeture et déduplication.
- Le ticket garde lignes, quantités, remise et paiement.

Demandes et tâches restantes :
- [ ] Auditer le composant caisse actuel et vérifier qu'il correspond à la demande : liste des articles scannés avec quantités/prix/remises/taxes, ticket visible à côté du catalogue, total dû très visible en desktop.
- [ ] Garantir que le focus clavier reste dans le champ scanner lorsque la caisse est active après toutes les actions : ajout, suppression, quantité, remise, paiement annulé/terminé, dialogue fermé, changement de catégorie, retour caisse. Ne pas voler le focus lorsqu'un champ de saisie métier est volontairement actif.
- [ ] Gérer proprement les scanners HID clavier avec suffixes Enter et Tab, timing inter-caractères, buffer, codes longs, caractères spéciaux et nettoyage du buffer.
- [ ] Éviter double ajout lors de répétition scanner/caméra ; définir la déduplication sans bloquer deux scans légitimes successifs du même article.
- [ ] Vérifier le comportement quand le produit est inconnu, inactif, hors organisation, ambigu, ou sans code ; message clair, aucun ajout silencieux.
- [ ] Vérifier responsive desktop/tablette/mobile, tailles tactiles, scroll indépendant du catalogue et ticket, drawer, focus et accessibilité clavier.
- [ ] Vérifier calcul total, remises, TVA multi-taux et arrondis avant paiement.
- [ ] Tests unitaires/domaines, tests composants et tests d'intégration de caisse.
- [ ] Recette matérielle scanner USB/Bluetooth HID et caméra Android/Windows ; consigner modèles, OS, navigateur, résultats.

Critères de sortie : tests automatiques verts, pas de perte/double scan, focus prévisible, calcul de ticket cohérent, UI testée sur breakpoints. Le matériel reste bloquant uniquement pour la certification finale.

### P1 — TVA configurable hiérarchique

**État : PARTIALLY_VALIDATED — backend, UI globale/catégorie/article et tests transactionnels intégrés ; CI et recette navigateur restent à valider.**

Implémentation connue :
- Migration `supabase/migrations/20261212180000_hierarchical_vat_configuration.sql` appliquée.
- `organizations.default_tax_bps` (défaut 1900), `categories.tax_bps` nullable, `products.tax_bps_override` nullable.
- `products.tax_bps` reste la valeur effective/cache lue par la RPC de vente.
- Héritage : override article > override catégorie > défaut organisation > 1900 bps.
- Les taux produits préexistants ont été copiés dans les overrides pour préserver leur comportement. NULL = hériter ; 0 = exonération.
- RPC `public.pos_set_tax_configuration(p_request jsonb)`, Owner/Admin, journal d'audit.
- La finalisation vente fige le taux dans `sale_lines`.
- Tests transactionnels rollback validés : catégorie 550 bps, global 550 bps, catégorie 0, article override 1900 bps. Ventes historiques préservées au contrôle effectué.
- Preview TVA et total proéminent dans l'écran caisse, commit `554dad7`.

Tâches restantes :
- [x] Créer `TaxSettingsPanel.tsx` : configuration globale organisation, catégorie, article ; affichage du taux effectif et de sa source.
- [x] Intégrer le panneau dans Backoffice Owner/Admin ; RPC vérifie le rôle côté serveur et accepte aussi l'Owner système vérifié.
- [x] Produits chargés par pages de 30 ; catégories chargées avec limite 500 ; rechercher/faire évoluer la pagination catégorie si le volume réel dépasse cette limite.
- [x] Sauvegarde via `pos_set_tax_configuration`, validation 0–100 %, feedback et audit. Le rafraîchissement recharge la page courante.
- [x] Mettre à jour `src/lib/database.types.ts` pour les colonnes TVA et RPC.
- [x] Corriger `private.recompute_org_product_tax` : version + 1 et updated_at pour produits hérités dont le taux effectif change ; migration catégorie archivée incluse.
- [x] Remise ticket allouée au prorata des lignes, avec distribution déterministe des centimes restants ; TVA recalculée sur chaque montant TTC net remisé ; snapshot ligne et entête synchronisés avant insertion immuable.
- [x] Tests transactionnels rollback exécutés : changement catégorie/global, archivage catégorie, incrément version, vente multi-taux avec remise répartie, somme des remises, total net et TVA ligne/entête. Restent tests exhaustifs quantité décimale, taux 0/max, concurrence et toutes variantes d'interface.
- [ ] Vérifier les règles fiscales applicables à la juridiction cible avant d'imposer un taux par défaut réglementaire ; ne pas inventer de conformité.
- [ ] Vérifier qu'une vente ancienne conserve ses snapshots même après changement de configuration.
- [ ] Vérifier les permissions Admin/Manager/Cashier (aucune modification TVA par rôle non autorisé).

Critères de sortie : UI complète, backend autoritatif, cache effectif cohérent/versionné, tests domaine/RPC/arrondis/remises passés, historique inchangé. Les tests SQL rollback sont passés sur Supabase ; build/typecheck du dernier commit et recette visuelle restent à confirmer.

### P1 — Inventaire physique, mouvements et clôture annuelle

**État : PARTIALLY_VALIDATED — RPC atomiques et interface intégrées sur `main`; durcissement des privilèges client appliqué sur Supabase. Recette métier rollback et CI finale encore à compléter.**

Éléments connus :
- Tables `stock_counts` et `stock_count_lines` présentes, vides lors du dernier audit.
- `stock_movements` contient des mouvements ; ledger source de vérité.
- `stock_balances` projection potentiellement vide/incomplète ; reconstruire depuis ledger après inspection, ne pas écraser arbitrairement.
- Variantes produits présentes.

Tâches :
- [x] Réinspecter colonnes, contraintes, index, triggers, grants, RLS, scopes dépôt et données réelles avant migration (audit du 12/12/2026).\n- [x] Ajouter les RPC `pos_start_stock_count`, `pos_record_stock_count_line`, `pos_finalize_stock_count`, `pos_cancel_stock_count` avec verrouillage transactionnel du dépôt, snapshot ledger, idempotence, contrôle de lignes comptées, mouvements d'écart et audit.\n- [x] Ajouter l'interface `StockCountPanel` avec pagination 30 lignes, sélection dépôt, historique, saisie de comptage et finalisation/annulation par RPC.\n- [x] Restreindre les tables `stock_counts`, `stock_count_lines`, `stock_balances`, `stock_movements` à la lecture côté client ; toutes les écritures passent par les RPC SECURITY DEFINER. Migration `20261212205500_stock_ledger_client_privilege_hardening.sql` appliquée ; test de privilèges `supabase/tests/stock_ledger_privileges.sql` ajouté.\n- [x] Vérifier sur Supabase : `authenticated` conserve SELECT sur les 4 tables ; `anon` n'a plus de privilège sur ces tables ; aucun droit INSERT/UPDATE/DELETE/TRUNCATE/trigger client n'est conservé sur les tables critiques ; EXECUTE conservé sur les 4 RPC.
- [ ] Définir workflow session de comptage : brouillon → comptage en cours → soumis → validé/annulé ; une seule session active par organisation/dépôt, sauf décision métier documentée.
- [x] RPC start : idempotence/payload hash, verrou exclusif organisation+dépôt, snapshot depuis ledger, lignes base/variantes et utilisateur initiateur.
- [x] RPC record line : quantité, opérateur, horodatage, note, validation et snapshot attendu immuable.
- [x] RPC finalize : toutes lignes requises, contrôle ledger inchangé, verrou exclusif commun, mouvements immuables source stock_count, projection, audit et état final atomiques.
- [x] RPC cancel idempotente et auditée, sans effacer lignes ni mouvements.
- [x] Trigger bloque les mouvements pendant le comptage ; ventes et ajustements prennent un verrou partagé avant les lignes de balance ; start/finalize/cancel prennent le verrou exclusif.
- [x] Idempotence de démarrage/finalisation/annulation, clé déterministe des mouvements et index unique NULLS NOT DISTINCT pour les identités base/variante.
- [x] Reconstitution des projections manquantes depuis le ledger : 6 groupes de mouvements, 6 balances, 0 projection manquante, 0 écart quantité ; réservations existantes conservées.
- [x] UI `StockCountPanel` par dépôt, historique, pagination 30 lignes, recherche, saisie comptée, écarts, progression, validation/annulation par rôle. Scan caméra/HID et édition note par ligne restent à ajouter.
- [ ] Ajouter export rapport et historique auditable.
- [ ] Définir méthode de valorisation, coût, devise et règles d'arrondi avant implémentation ; ne pas choisir une méthode comptable sans décision documentée.
- [ ] Clôture annuelle : date de coupure, rapprochement, inventaire validé, valorisation, export, sauvegarde, verrouillage de période ; jamais reset/suppression du ledger.
- [ ] Exécuter et compléter `supabase/tests/stock_count_workflow.sql` sur un fixture contrôlé ; le test actuel requiert un utilisateur confirmé non membre et doit couvrir aussi le refus d'accès, idempotence start, comptage partiel, retry, variantes et rollback.\n- [ ] Tests concurrence vente vs comptage, doubles validations, timeout/retry, variantes, produits non comptés, stock négatif et rollback.\n- [ ] Vérifier l'alignement du snapshot ledger et de `stock_balances` pour tous les produits/variantes ; les lignes de comptage actuelles prennent leur quantité attendue depuis le ledger.
- [ ] Recette sur une organisation/dépôt de test isolé avant données réelles.

Critères de sortie : cohérence ledger/projection, transactions atomiques, sessions immuables et auditables, RLS/RBAC, tests concurrence et reprise passés. Tests rollback exécutés sur Supabase : démarrage, blocage mouvement, saisie, finalisation, replay, annulation, ledger/balance ; test avec rôle SQL authenticated passé ; privilèges directs de stock retirés. CI web/typecheck du commit précédent passée ; CI native du HEAD à confirmer. Recette visuelle et concurrence multi-session réelle restent ouvertes. Le backend et l'UI sont présents mais le chantier reste partiellement validé jusqu'aux tests d'intégration et de concurrence, recette réelle et CI verte.

### P1 — Authentification, onboarding et gestion des membres

**État : PARTIALLY_VALIDATED — workflow SQL + UI intégrés ; CI native et recette utilisateur réelle restantes.**

- [x] Supprimer le parcours self-service qui donnait automatiquement le rôle Owner à tout utilisateur sans membership ; aucun bootstrap libre n'est autorisé.
- [x] Parcours d'accès : utilisateur authentifié sans membership → choisit une organisation active → demande pending ; aucune permission métier avant approbation.
- [x] Tables Supabase `membership_requests` et `admin_notifications`, contraintes, index, RLS, grants lecture seule et Realtime sur notifications.
- [x] RPC sécurisées : liste organisations rejoignables, demande idempotente, lecture demandes personnelles/admin, approbation/rejet, lecture notifications et marquage lu.
- [x] L'admin doit être Owner/Admin de l'organisation ; le rôle est choisi côté serveur parmi admin/manager/cashier/courier. Toute tentative d'attribuer `owner` est rejetée ; le demandeur ne peut pas approuver sa propre demande.
- [x] Notifications persistantes envoyées aux Owner/Admin actifs, notification au demandeur après décision, journalisation `audit_logs`.
- [x] UI AuthGate de demande d'accès et affichage de statut ; UI Backoffice onglet Équipe pour consulter les demandes, attribuer le rôle, approuver/refuser, lire les notifications et recevoir les nouveaux événements Realtime.
- [x] Suppression du formulaire d'ajout/modification membre qui ne modifiait que l'état React et affichait une fausse réussite ; le tableau membres est désormais lecture seule en attendant un workflow transactionnel complet.
- [x] Owner système peut désigner le premier Admin d'une organisation créée, via RPC `pos_assign_organization_admin` strictement Owner-only ; compte cible doit exister dans Auth et email confirmé. Aucun membership Owner système synthétique n'est créé.
- [x] Test rollback `supabase/tests/membership_request_workflow.sql` exécuté : membre d'une autre organisation autorisé à demander l'accès à une seconde, replay idempotent, notifications admin et demandeur, refus de self-approval, refus d'attribuer Owner, approbation manager, listes filtrées, marquage lu. Après rollback : 0 demande, 0 notification, memberships inchangés (2), audit inchangé (1).
- [x] Test négatif `supabase/tests/system_owner_security.sql` étendu : Owner d'organisation ordinaire ne peut pas utiliser la RPC d'attribution Admin initial ; test exécuté sans exception.
- [ ] Tests positifs avec vrai compte Owner système : attribution Admin initial, accès transversal, création org et parcours admin ; bloqué car `forslog@gmail.com` n'est pas encore provisionné/confirmé dans `auth.users`.
- [ ] Clarifier le modèle de serial : l'historique confirme qu'il doit être stocké dans Supabase, mais l'utilisateur n'a pas encore confirmé s'il est global ou par organisation, ni s'il sert à l'accès organisationnel ou à l'enrôlement appareil. Ne pas coder une hypothèse. Ajouter rotation/révocation/expiration/limite d'utilisation et audit après décision.
- [ ] Définir l'enrôlement appareil et l'association organisation/magasin/dépôt/caisse.
- [ ] Recette navigateur et appareils réels, notification temps réel entre deux sessions, rôles et multi-organisation.
- [ ] Valider CI complète sur HEAD (Web verte ; Android/Windows encore en cours au dernier contrôle).

Critères de sortie : aucun auto-Owner, demandes pending durables, notification admin, approbation auditée, refus serveur des rôles interdits, CI complète et recette réelle.

### P1 — Fonctions métier encore non persistées / e-commerce

**État : INCOMPLET ; certains écrans sont masqués ou fail-closed pour éviter de fausses confirmations.**

- [ ] Auditer `App.tsx`, tous les views, handlers et repositories ; dresser matrice lecture/écriture/persistance par module.
- [ ] Raccordement transactionnel des fournisseurs, commandes d'achat, réceptions, retours/remboursements, commandes Web, transitions de commande/livraison, affectation livreur, COD, rapprochements, zones, membres, adresses client et paramètres boutique.
- [ ] Pour chaque module : schéma/migration, RPC atomique, RLS, RBAC, idempotence, audit, erreurs, tests et UI.
- [ ] Conserver le checkout fail-closed tant que RPC de commande Web n'existe pas ; ne pas simuler de confirmation.
- [ ] Séparer storefront public et entrée POS/staff protégée ; vérifier le routage actuel dans `src/main.tsx` et `App.tsx`.
- [ ] Ajouter un accès staff discret au POS sans protéger le storefront public par AuthGate.
- [ ] Tests e-commerce : panier, disponibilité, prix/taxes, création commande, idempotence, paiement, stock réservé, annulation, livraison et COD.
- [ ] Masquer/désactiver les fonctions qui ne sont pas réellement opérationnelles ; afficher clairement les états non disponibles.

Critères de sortie : chaque mutation annoncée est réellement persistée, transactionnelle et testée ; aucune UI ne ment sur le statut d'une commande.

### P1 — PostgreSQL local Windows et API Rust

**État : MODÈLE DE BASE PRÉSENT ; SERVICE/CLIENTS LAN NON OPÉRATIONNELS.**

Constats :
- Runtime Rust actuel démarre PostgreSQL 18 mais n'installe pas encore le schéma métier complet.
- PostgreSQL écoute actuellement `127.0.0.1`; Axum écoute `127.0.0.1:8765`.
- API exposée connue : uniquement `GET /health`.
- Pas de transport LAN authentifié ni de migrations métier locales complètes.

Tâches :
- [ ] Provisionner PostgreSQL local comme service Windows supporté, durcir ports et comptes.
- [ ] Implémenter superviseur Rust : détection version, init, migration, health, sauvegarde/restauration, rotation, upgrade et récupération après arrêt brutal.
- [ ] Définir stratégie de migrations locale reproductible, compatible avec Supabase et sans réutiliser aveuglément les migrations absentes.
- [ ] Implémenter repositories PostgreSQL local et Web Supabase séparés derrière interfaces métier cohérentes.
- [ ] Implémenter API Axum LAN : TLS ou mécanisme sécurisé documenté, identité appareil, session, RBAC, validation, transactions, audit, rate limit et tests.
- [ ] Protéger secrets et certificats via DPAPI/stockage sécurisé ; ne jamais les mettre dans le fichier d'identité.
- [ ] Ajouter clients Windows/Android via API Rust ; aucun accès direct SQL client.
- [ ] Tests d'intégration PostgreSQL, installation Windows propre, upgrade, rollback, restauration et concurrence.

Critères de sortie : installation native reproductible, données locales durables, API LAN sécurisée, tests de récupération et clients opérationnels.

### P1 — Multipostes LAN, autorité et réplication Supabase

**État : NON IMPLÉMENTÉ ; modèle de décision et identité locale initiale seulement.**

- [ ] Vérifier CI du commit `b3dda09` et l'intégration effective de l'identité persistante au démarrage.
- [ ] Enrôlement authentifié du cluster à l'organisation ; identités stables poste/serveur/cluster.
- [ ] Découverte mDNS/DNS-SD avec annonces authentifiées ; ne jamais déduire une autorité de la seule découverte réseau.
- [ ] Élection/transfert contrôlé d'hôte avec lease, epoch et fencing ; empêcher split-brain et écritures après perte de bail.
- [ ] UI d'alerte lorsque deux serveurs candidats sont détectés pour la même organisation/cluster : identités, adresses, versions, statut, autorité et dernière preuve.
- [ ] Workflow admin pour conserver l'hôte courant ou transfert contrôlé : sauvegarde, vérification cohérence, drainage écritures, révocation, promotion, audit et rollback avant bascule.
- [ ] Si clusters divergents : bloquer fusion/rétrogradation automatique ; diagnostic et import/réconciliation contrôlée après sauvegarde.
- [ ] Outbox durable dans la même transaction que chaque mutation métier.
- [ ] IDs d'événements stables, idempotence, receipts, curseurs, retry/backoff, tombstones et ACK après commit Supabase confirmé.
- [ ] Traitement des événements distants idempotent et scoped organisation/magasin.
- [ ] État UI précis : local validé, en attente, synchronisé, conflit, erreur à reprendre. Ne jamais confondre en ligne et synchronisé.
- [ ] Définir offline en cas de perte LAN pour les clients isolés : journal durable local par appareil et protocole de réconciliation. Tant que non implémenté, bloquer les transactions partagées isolées ou les laisser en brouillon non comptabilisé.
- [ ] Tests : internet off/on, LAN off/on, hôte redémarré, client redémarré, double livraison, hors ordre, tombstone, conflit même ressource, panne pendant commit, split-brain, perte de lease, transfert.
- [ ] Tests financiers/stock démontrant absence de double vente, double mouvement, perte ou ACK prématuré.

Critères de sortie : réplication durable testée, autorité exclusive prouvée, reprise sans perte, clients multipostes opérationnels et tests de panne passés.

### P2 — OAuth Google et recettes d'installation

**État : INTÉGRATION CODE PRÉSENTE, VALIDATION COMPTE/MATÉRIEL EXTERNE RESTANTE.**

- [ ] Vérifier les variables Google Cloud/OAuth et le fournisseur Google dans Supabase ; ne jamais exposer de secrets.
- [ ] Vérifier client Web, Android package `dz.selsebil.pos`, SHA-1 debug/release et redirect URLs.
- [ ] Test OAuth Windows réel : navigateur système, PKCE, protocole `pos://auth/callback`, échange code, retour app et session persistante.
- [ ] Test Google Sign-In Android réel avec Google Play Services et APK signé.
- [ ] Vérifier logout, token refresh, expiration, compte sans membership, pending et Owner système.
- [ ] Installer Windows sur VM propre, upgrade depuis version précédente, désinstallation sans perte de données, réparation et restauration.
- [ ] Installer APK sur appareils supportés ; vérifier permissions caméra, scanner, réseau et stockage.
- [ ] Documenter les appareils/OS/version et résultats.

Critères de sortie : tests réels documentés, aucune redirection cassée, aucun secret dans le client.

### P2 — Alertes stock, notifications et WhatsApp

**État : NON IMPLÉMENTÉ.**

- [ ] Seuil stock bas configurable par produit et éventuellement dépôt.
- [ ] États rupture/stock bas calculés depuis stock fiable, pas depuis état UI.
- [ ] Notifications in-app persistantes, scoped, dédupliquées, lues/non lues et Realtime.
- [ ] Interface administration pour préférences et destinataires.
- [ ] WhatsApp : commencer par lien `wa.me` avec message prérempli déclenché par l'utilisateur si adapté.
- [ ] Envoi automatique uniquement via WhatsApp Business Platform/Cloud API côté serveur ; secrets hors frontend, consentement, modèles/numéro validés.
- [ ] Outbox d'envoi, déduplication, retry/backoff, journal d'envoi et ACK fournisseur.
- [ ] Tests échec API, timeout, double retry, numéro invalide, absence de consentement et indisponibilité fournisseur.

Critères de sortie : alertes fiables et dédupliquées ; statut d'envoi exact, jamais « envoyé » sans ACK fournisseur.

### P2 — Baseline migrations et sécurité Supabase

**État : AUDIT PARTIEL, BASELINE NON REPRODUCTIBLE ; durcissement de l'accès public aux organisations appliqué sur Supabase et test SQL A/B exécuté avec succès le 13/12/2026.**

- [x] Migration incrémentale `20261212231042_harden_organization_public_access.sql` appliquée au projet distant : retrait de la policy anon obsolète `organizations_public_catalog` et révocation des privilèges directs anon/PUBLIC sur `public.organizations`. La lecture authentifiée scoped reste active ; les RPC storefront publiques restent exécutables.
- [x] Test `supabase/tests/tenant_isolation.sql` exécuté sur le projet distant en transaction rollback : anon refusé sur la table organisations mais accès RPC storefront conservé ; deux comptes Auth confirmés dans deux organisations distinctes voient leurs propres organisations/magasins/memberships/produits et aucune ligne de l'autre tenant sur les tables testées.
- [ ] Recette avec deux sessions navigateur réelles et deux comptes non-Owner distincts ; le test SQL utilise des claims JWT simulés et les deux memberships Owner existants, il ne remplace pas cette recette.
- [ ] Baseline : réconcilier encore les migrations historiques distantes/locales ; ne pas lancer `db push`, `migration repair` ou `db reset` avant preuve exhaustive.
- [ ] Récupérer les contenus exacts des migrations historiques enregistrées sur le projet distant. Sept migrations initiales étaient absentes du dépôt ; un autre audit récent mentionne huit fichiers absents : réconcilier précisément les versions avec `supabase migration list`.
- [ ] Ne pas reconstruire les migrations historiques en prétendant qu'elles sont originales. Si contenus irrécupérables, documenter une baseline snapshot vérifiable, checksum, procédure de nouvel environnement et lien au schéma distant.
- [ ] Auditer les 198 policies RLS, les policies Storage, les grants et toutes les fonctions SECURITY DEFINER.
- [ ] Corriger les alertes `auth_rls_initplan` après vérification de plans et impact.
- [ ] Examiner les policies multiples sur `devices`.
- [ ] Vérifier les 4 tables techniques RLS sans policy (`cloud_outbox`, `mutation_receipts`, `schema_versions`, `sync_cursors`) et leurs grants/chemins serveur.
- [x] Auditer les fonctions SECURITY DEFINER actuellement présentes (24 public/private) : search_path, propriétaire, ACL effective anon/authenticated/service_role ; corriger les ACL des fonctions internes. Les fonctions trigger et propagation TVA ne sont plus exécutables par anon/authenticated.\n- [ ] Auditer le contenu des 24 fonctions restantes (contrôles JWT, validation paramètres, scoping organisation/store/warehouse, privilèges indirects) et documenter les exceptions service_role.
- [ ] Activer protection contre mots de passe compromis si disponible et approprié au projet, après analyse des effets Auth.
- [ ] Ne pas supprimer les 133 index dits inutilisés sans mesures de charge, EXPLAIN et analyse des contraintes/écritures.
- [ ] Générer/mettre à jour types DB depuis le schéma réellement appliqué et vérifier absence de drift.

Critères de sortie : baseline reproductible documentée, audit des privilèges complet, tests RLS négatifs/positifs et migrations propres.

### P2 — CI, packaging et GitHub Releases

**État : PIPELINE PARTIELLEMENT VALIDÉ, RELEASE ABSENTE AU DERNIER AUDIT.**

- [ ] Recontrôler CI et Pages sur HEAD ; corriger les échecs et relancer jusqu'au vert.
- [ ] Vérifier que les jobs Web/typecheck/tests, Rust fmt/test, Windows NSIS, Android APK et Pages tournent tous depuis un commit unique.
- [ ] Vérifier les variables Supabase obligatoires et le redirect Web `https://forslog.github.io/POS/` ; ne jamais afficher les valeurs.
- [ ] Corriger warnings pertinents sans désactiver les contrôles.
- [ ] Vérifier version cohérente entre package.json, Cargo/Tauri, Android et nom d'artefacts.
- [ ] Générer APK/AAB selon pipeline et installateur Windows ; vérifier signatures/unsigned explicites.
- [ ] Tester installation et lancement sur environnements propres.
- [ ] Créer GitHub Release (stable/prerelease selon maturité) avec notes, APK/installer, checksums SHA-256 et limites connues.
- [ ] Reproduire la procédure release pour toutes les versions distribuées.

Critères de sortie : pipeline complet vert, binaires vérifiés, installateurs testés, release réelle publiée.

### P3 — Préférences et performance UI

**État : LANGUE/THÈME LOCAUX INTÉGRÉS, VALIDATION MULTI-PLATEFORME RESTANTE.**

- [ ] Vérifier `pos.device-preferences.v1` : langue fr/ar/en et darkMode persistés par appareil local, sans synchronisation cloud.
- [ ] Tests corrupt storage, unavailable storage, restart, switch language/theme.
- [ ] Vérifier RTL arabe, navigation drawer, composants caisse et dialogues.
- [ ] Auditer lazy lists/pagination et requêtes scoped ; éviter chargement complet de catalogues volumineux.
- [ ] Auditer re-renders React, subscriptions Realtime, cleanup listeners/camera, virtualisation et mémoire.
- [ ] Mesurer plutôt que supposer : profiler listes produits, clients, mouvements, commandes.
- [ ] Vérifier accessibilité clavier/focus et breakpoints.

Critères de sortie : tests persistants, RTL cohérent, listes volumineuses performantes, aucune fuite listener/caméra.

## 4. Inventaire des modules à vérifier

Pour chaque module, l'agent doit produire une matrice `UI → domaine → repository → RPC/API → DB → RLS/RBAC → audit → tests`.

- Auth / onboarding / memberships / rôles.
- Owner système / administration plateforme.
- Organisations / magasins / dépôts / caisses / appareils.
- Caisse / ventes / paiements / remises / TVA.
- Produits / catégories / variantes / codes-barres / QR.
- Clients / adresses.
- Stock / mouvements / balances / inventaires.
- Fournisseurs / achats / réceptions.
- Commandes e-commerce / livraison / livreurs / COD.
- Retours / remboursements.
- Zones / paramètres boutique.
- Notifications / WhatsApp.
- Outbox / réplication / conflits.
- Préférences locales / langue / thème.
- Packaging Windows / Android / Web.

Ne pas exposer un module dans la navigation comme opérationnel si une mutation n'est pas persistée ou si son backend est absent. Fail-closed et message explicite préférables à une fausse réussite.

## 5. Définition de « terminé »

Une tâche est `DONE` seulement si toutes les conditions applicables sont satisfaites :

- Code final sur `main`, commit SHA documenté.
- Tests unitaires/domaine ajoutés et passés.
- Tests d'intégration/RPC/RLS pertinents passés.
- Typecheck, lint, build et tests CI passés.
- Migration SQL versionnée, appliquée sur projet cible, état distant vérifié, aucun drift non expliqué.
- Pas de régression des données existantes ; vérification avant/après consignée.
- Sécurité : cas autorisé et refusé testés.
- UI responsive, états chargement/erreur/vide, focus et accessibilité vérifiés.
- Tests matériels/externe consignés séparément ; si impossibles, chantier reste partiellement validé.
- Documentation et ce registre mis à jour.
- Aucune fausse promesse de persistance, synchronisation, livraison ou validation.

États autorisés : `OPEN`, `IN_PROGRESS`, `BLOCKED_EXTERNAL`, `PARTIALLY_VALIDATED`, `DONE`. Ajouter une preuve datée à chaque changement d'état.

## 6. Journal des mises à jour de ce registre

| Date | Commit | Modification | Validation |
|---|---|---|---|
| 2026-12-12 | 7cae0d6 / b0ef1ed | Création du registre central et lien depuis WORKLOG | fichiers relus sur main |
| 2026-12-12 | 1ae761c / 523ae47 / 562afd9 / 01fde1a / a0dde13 / efcce79 / 94db60f | Frontière Owner système, AuthGate séparé, RPC/types, Edge Function et tests SQL rollback | migration appliquée ; tests négatifs passés ; test typecheck web réussi sur 94db60f ; Windows CI inachevée ; recette Owner réelle bloquée compte absent |
| 2026-12-12 | ab22c17 / 526ea45 / c4c68af / 23a9139 / 9e8e928 / 58d09fd / a924a0b / 7caaffb / b60f453 / e34bddf / 50f2b7d / 6aecaf7 / a4df732 / 7586d72 / 6aecaf7 / a417ca7 | UI TVA hiérarchique, navigation mobile/tablette, version cache, propagation catégorie archivée, remise ticket répartie et TVA nette | migrations TVA appliquées ; tests SQL rollback passés ; CI finale du commit a417ca7 en attente |

## 7. Prochaine action immédiate

1. Contrôler CI `49009446743` sur `94db60f` et corriger jusqu'au vert.
2. Recontrôler CI du HEAD et corriger le typecheck/build s'il échoue ; valider visuellement le panneau TVA sur desktop/tablette/mobile.
3. Continuer P1 inventaire physique et onboarding pending ; garder P0 Owner positif et audit SECURITY DEFINER en parallèle, bloqués uniquement pour la recette compte réel.
4. Mettre à jour ce registre à chaque commit et passer automatiquement au chantier suivant tant qu'aucune dépendance externe indispensable ne bloque.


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
- Données vérifiées : 2 memberships Owner organisationnels inchangés ; aucun compte confirmé `forslog@gmail.com` provisionné. Test Owner positif réel toujours bloqué par absence de compte.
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
- Recherche du code frontend : aucune occurrence de l'adresse système Owner dans les sources recherchées. Le compte réel n'existe toujours pas dans `auth.users`, donc recette positive Owner bloquée.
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


### P1 — TVA hiérarchique : versionnement des articles hérités (12/12/2026)

**État : CORRECTIF SQL APPLIQUÉ — test transactionnel passé, CI du commit à venir.**
- [x] Propagation globale/catégorie met à jour `products.tax_bps`, `version = version + 1` et `updated_at` uniquement lorsque le taux effectif change.
- [x] Suppression/restauration logique d'une catégorie déclenche le recalcul des articles qui en héritent.
- [x] Test transactionnel : article héritant catégorie (500 bps), modification catégorie (700 bps), suppression logique (héritage global), modification globale (1800 bps), contrôle des versions 1→2→3→4 ; rollback final, aucune donnée de test conservée.
- [x] Contrôle des ventes : `pos_finalize_sale_v1_internal` répartit la remise au prorata des lignes et calcule la TVA sur le net après remise ; le taux est figé sur chaque ligne.
- [x] Libellés de reporting corrigés : TVA affichée sans taux unique fixe à 19 %.
- [ ] CI complète sur le commit de correction ; recette UI et vérification des exports en environnement réel.


### Complément P1 — Prévisualisation TVA après remise (12/12/2026)

- [x] La prévisualisation de TVA dans la caisse répartit désormais la remise au prorata des montants de ligne, dans le même ordre déterministe par ID produit que le serveur, puis calcule la TVA incluse sur le net remisé de chaque ligne.
- [ ] CI du commit `8038d7c` et tests UI de remise multi-taux à valider.


### P1 — Optimisation RLS et index (12/12/2026)

**État : CORRECTIFS APPLIQUÉS — Advisors recontrôlés.**
- [x] Suppression de l'index unique redondant `stock_balances_identity_nulls_not_distinct_uidx`; conservation de `stock_balances_org_wh_product_variant_nnd_uq` (même définition, NULLS NOT DISTINCT).
- [x] Remplacement de la policy `devices_manage_admin FOR ALL` par INSERT/UPDATE/DELETE admin dédiées ; la policy SELECT scoped reste seule pour SELECT. Le warning « multiple permissive policies » a disparu.
- [x] Index couvrant les FKs `pos_cart_drafts` vers store/register/sale/session et index de lookup des paniers actifs par caisse/session. L'Advisor « unindexed foreign keys » ne signale plus ces FKs.
- [ ] Optimiser les 5 policies RLS signalées `auth_rls_initplan` (organization_members, web_orders SELECT/UPDATE, membership_requests, admin_notifications) avec sous-select initplan, après tests de non-régression.
- [ ] Ne pas supprimer les 135 index « unused » sur le seul constat de l'Advisor : vérifier d'abord les requêtes de production, plans et période d'observation.
- [ ] Les tables internes `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors` sans policy RLS sont volontairement non accessibles en écriture client ; les grants et RPC doivent rester la frontière effective.


### P1 — Fonction trigger keepalive (12/12/2026)

- [x] `public.keepalive_cap()` utilise désormais `search_path = ''` avec noms de tables qualifiés.
- [x] EXECUTE révoqué de PUBLIC/anon/authenticated ; l'attachement du trigger est conservé. Vérification SQL : trigger toujours attaché, anon/authenticated sans EXECUTE.
- [ ] Recontrôler l'Advisor sécurité après le commit ; conserver l'audit des autres RPC SECURITY DEFINER exposées (les RPC métier authentifiées sont attendues, leur validation porte sur le contrôle interne).


### P1 — Espace personnel et demandes de changement de rôle (12/12/2026)

**État : BACKEND APPLIQUÉ + UI INTÉGRÉE — validation CI et recette multi-comptes en attente.**
- [x] Migration `20261212221000_membership_role_change_requests.sql` : demandes liées à un membership existant, rôle actuel figé, rôle demandé limité à admin/manager/cashier/courier, motif facultatif, statut et reviewer.
- [x] RPC demande, historique personnel, liste Admin/Owner et décision Admin/Owner.
- [x] Refus serveur du rôle Owner, des demandes sans membership actif, de l'auto-approbation et des demandes obsolètes si le rôle a changé depuis la demande.
- [x] Notifications au personnel d'administration et au demandeur ; audit des demandes/décisions.
- [x] Espace personnel accessible depuis l'en-tête : affiche les memberships, permet de demander un rôle et de se déconnecter.
- [x] Backoffice équipe : liste et approuve/refuse les demandes de changement de rôle.
- [x] ACL contrôlées : EXECUTE refusé à anon, autorisé authenticated ; fonctions SECURITY DEFINER avec search_path vide ; RLS de lecture limitée au demandeur et aux admins/Owners.
- [ ] Tests positifs avec deux vrais comptes staff (demandeur + approbateur). Le projet ne contient actuellement que deux memberships Owner actifs, donc pas de compte non-Owner disponible pour une recette réelle.
- [ ] CI complète sur le commit courant.

### P0 — Parcours e-commerce public et suivi client (12/12/2026)

**État : FONDATION FRONTEND + BACKEND TRANSACTIONNEL APPLIQUÉE — recette réelle et COD restant.**

- [x] Entrée publique par défaut : répertoire des boutiques et catalogue via `#/shop/:slug`, données exposées par RPC SECURITY DEFINER avec champs publics explicites.
- [x] Parcours professionnel isolé sur `#/staff` ; le callback OAuth retourne vers cet espace.
- [x] Espace client indépendant des memberships staff sur `#/account`, connexion par lien e-mail Supabase et Google OAuth, retour possible à la boutique d'origine.
- [x] RPC `pos_get_public_storefront` : magasins actifs, produits publics actifs et zones/frais de livraison ; aucune lecture publique directe des colonnes privées de magasins/zones.
- [x] Panier public persistant localement par boutique ; formulaire livraison à domicile et paiement à la réception (COD).
- [x] RPC `pos_create_web_order` : authentification obligatoire, magasin/organisation actifs, zone active, produits publics actifs, prix/TVA/frais calculés côté serveur, stock verrouillé et vérifié, mouvement ledger + balance, snapshots client/adresse/lignes, audit et idempotence via `mutation_receipts`.
- [x] RPC `pos_cancel_my_web_order` : annulation client limitée au statut `placed` avant planification, restitution stock atomique et idempotente.
- [x] Historique client via `pos_list_my_web_orders`, filtré strictement par `customer_uid = auth.uid()`, sans exposer le hash de tracking.
- [x] Table `web_order_tracking_events` et trigger immuable côté client : événement initial, changements de statut commande et livraison ; publication Realtime active.
- [x] Backoffice charge les commandes persistées, lignes et timeline ; transitions serveur `placed → accepted → preparing → ready_for_dispatch`.
- [x] Affectation serveur du livreur et progression `assigned → picked_up → in_transit → out_for_delivery → delivered`, avec états d'échec et retour.
- [x] Accès courier activé dans AuthGate ; RLS lignes/événements limitée aux commandes affectées. Aucun accès global aux commandes du magasin pour le livreur.
- [x] Tests SQL transactionnels avec rollback : catalogue anon (1 magasin/3 produits/1 zone), création (1 commande/1 ligne/1 mouvement/1 événement), rejeu idempotent, stock insuffisant, annulation/restock, transitions staff, cycle livreur et isolation courier (1 commande/1 ligne/1 événement visibles sur deux commandes).
- [ ] Recette navigateur réelle : Magic Link e-mail et Google OAuth, redirect allowlist Supabase, création client réelle, commande réelle, annulation et affichage historique. Aucun compte client/staff de test durable n'a été créé.
- [ ] COD : persistance transactionnelle des encaissements, vérification de remise/collecte et rapprochement livreur. Le handler actuel de collecte COD reste local ; ne pas le présenter comme une collecte serveur validée.
- [ ] Ajouter workflow de rejet staff et retour/remboursement après prise en charge avec mouvements ledger inverses contrôlés.
- [ ] Intégration transporteur externe uniquement après contrat/API et secrets réels DHL/UPS ; le suivi actuel est interne au POS et ne prétend pas être un tracking transporteur.
- [ ] Recette avec un vrai compte courier actif et un vrai membre Admin/Manager ; la base actuelle n'offre pas de compte courier non-Owner persistant.
- [ ] Pagination serveur des très grands catalogues et historique client ; les listes backoffice actuelles sont bornées.
- [ ] Le handler historique `handlePlaceWebOrder` reste fail-closed dans l'ancien parcours applicatif ; le nouveau storefront public utilise uniquement la RPC transactionnelle.



### P1 — Audit isolation multi-organisation et grants (12/12/2026)

**État : AUDIT STRUCTUREL EFFECTUÉ — heartbeat et recette réelle inter-tenant restent ouverts.**
- [x] 68 tables public ; RLS activé sur les 68 ; 205 policies.
- [x] 4 tables sans organization_id classées : racine organizations, permissions/schema_versions globales, keepalive système.
- [x] 5 tables RLS sans policy classées server-only ; accès direct à pos_cart_drafts révoqué.
- [x] Aucun SECURITY DEFINER public sans configuration search_path ; CREATE public/private refusé à anon/authenticated.
- [x] Test RLS A/B avec deux UUID Owner distincts : magasins, stock_movements, organization_members, web_orders, web_order_lines et tracking events isolés ; toutes les données synthétiques rollbackées.
- [x] Tables web_orders/web_order_lines/web_order_tracking_events : SELECT authentifié seulement, écritures directes révoquées ; mutations RPC seulement.
- [x] Stores, delivery_zones, customers et customer_addresses non lisibles par anon ; storefront via RPC explicitement filtrées.
- [ ] keepalive_pings conserve une policy ALL anon/authenticated (USING/WITH CHECK true) ; identifier le caller avant remplacement sécurisé.
- [ ] Recette d'isolation A/B avec deux comptes réels non-Owner et deux organisations indépendantes.
- [ ] Convertir les anciennes fonctions SECURITY DEFINER à search_path public/private/pg_temp vers search_path vide après audit individuel de leurs dépendances.
- [ ] Réconcilier les 51 migrations distantes avec les 41 fichiers locaux, récupérer les sources historiques manquantes et établir la correspondance des versions avant toute utilisation de Supabase CLI en écriture.

Voir `docs/SECURITY_TENANT_MATRIX.md` pour le détail des contrôles et limites.


### P1 — Protection des paniers brouillons à la clôture caisse (12/12/2026)

**État : CORRECTIF BACKEND APPLIQUÉ — test SQL rollback réussi.**
- [x] La clôture de session refuse désormais register_session_has_unfinished_carts si des paniers open ou parked existent encore dans la session.
- [x] La clôture verrouille déjà la ligne de session ; l'enregistrement d'un draft verrouille cette même ligne. La vérification et l'écriture ne peuvent donc pas se croiser silencieusement.
- [x] pos_transition_cart_draft refuse de réouvrir un draft si sa session de caisse est déjà fermée.
- [x] Test supabase/tests/register_unfinished_cart_guard.sql exécuté sur deux drafts synthétiques (open + parked) : clôture refusée, annulation des deux drafts, clôture autorisée ensuite. Transaction rollbackée.
- [ ] UI : expliquer au caissier quels paniers restent à traiter avant la clôture et fournir un accès direct à la liste des paniers.
- [ ] Intégrer les RPC drafts existantes dans PosView et terminer la caisse multi-paniers selon la spécification ci-dessus.


## E-commerce public — vérification de l'état réel Supabase (12/12/2026)

**État : CODE ET RPC PRÉSENTS, MAIS AUCUNE BOUTIQUE PUBLIQUE ACTUELLEMENT OPÉRATIONNELLE.**
- [x] Routage public indépendant de AuthGate : `#/`, `#/shop/{slug}`, `#/account`; `#/staff` reste dans l'espace protégé.
- [x] Catalogue public servi par RPC dédiées ; accès direct anon aux tables organisations/produits révoqué.
- [x] Publication explicite Owner/Admin, boutique privée par défaut, validation magasin + produits publics non-démo + zone de livraison.
- [x] Checkout client authentifié, COD, prix/taxe/frais/stock recalculés côté serveur, idempotence et snapshot de commande.
- [x] Annulation client limitée avant prise en charge, restitution de stock transactionnelle.
- [x] Timeline de suivi interne et workflow d'affectation/livraison courier.
- [ ] Validation bout-en-bout avec vrai compte client, vraie boutique publiée, produits non-démo, stock et zone de livraison.
- [ ] Validation OAuth Google / Magic Link sur domaine Pages et domaines de production.
- [ ] Collecte COD et rapprochement livreur persistés de manière transactionnelle.
- [ ] Intégration DHL/UPS ou transporteur local : nécessite contrat/API et identifiants transporteur ; aucun suivi transporteur externe n'est implémenté.
- [ ] Contrôle des remboursements/retours après expédition et notification client (e-mail/SMS/WhatsApp) avant lancement commercial.

### État distant mesuré
- `pos_list_public_storefronts()` retourne `[]`.
- Deux organisations actives existent, mais `public_storefront_enabled=false` pour les deux.
- Chacune a un magasin actif et une zone active, mais aucune n'a de produit éligible (public, actif, non-démo, non-supprimé).
- Aucune activation de boutique et aucune donnée fictive n'ont été ajoutées. Le storefront est donc techniquement accessible mais le répertoire commercial est vide.


### Vérification de reprise — 2026-12-12 21:20 UTC (HEAD 7e94dfc5d4e7f75a6eb2b582ffe7de8aadb100d5)

- Le HEAD réel de `main` est `7e94dfc5d4e7f75a6eb2b582ffe7de8aadb100d5`; il est postérieur aux SHA de référence consignés dans les sections historiques ci-dessus. Ces références ne décrivent donc plus le HEAD courant.
- CI `49026740875` : succès sur ce SHA. Jobs Web (typecheck, tests domaine, builds Web/Pages), Android (APK debug) et Windows (fmt Rust, tests Rust, installateur NSIS) terminés avec succès.
- GitHub Pages `49026740893` : succès sur le même SHA.
- Le déploiement valide la compilation et la publication de l'application, pas la recette réelle OAuth, appareils, données métier ou publication d'une boutique.
- Audit storefront consigné dans WORKLOG : `pos_list_public_storefronts()` retourne actuellement une liste vide ; deux organisations actives ont `public_storefront_enabled=false` et aucun produit public actif non-démo. Ne pas activer/publier automatiquement une boutique ni créer de données de démonstration.
- La limite de fermeture caisse avec drafts open/parked a une garde SQL transactionnelle et un test rollback ; le front multi-paniers n'est pas intégré. `src/App.tsx` conserve encore un panier client en état React et désactive `showCartAction`; cela ne constitue pas une caisse multi-paniers persistante.
- Prochaine action technique prioritaire : intégrer les RPC `pos_list_cart_drafts`, `pos_save_cart_draft`, `pos_transition_cart_draft` dans le parcours caisse, en séparant explicitement les drafts de caisse des paniers e-commerce. Ajouter tests d'intégration et UI, puis vérifier les droits par rôle et la gestion des drafts lors de la clôture. Aucun draft ne doit être confirmé comme sauvegardé avant ACK Supabase.
- Blocages externes inchangés : premier login/confirmation du compte Owner système réel, recette OAuth et matériels ; ils ne justifient pas de suspendre les chantiers testables automatiquement.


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


## Reprise vérifiée — 13/12/2026 : multi-panier persistant et conversion atomique

HEAD de cette mise à jour : `9e34cac07de19d326998036cf46523b60398b45b` (branche `main`).

### Réalisé et vérifié sur Supabase distant
- [x] Création des brouillons avec une clé d'idempotence générée côté client, unique par organisation.
- [x] Hash immuable du payload de création : un rejeu identique retrouve le même draft même après que celui-ci a été modifié ; réutiliser la clé avec un payload différent est rejeté.
- [x] Contrôle de version optimiste sur les mises à jour, verrou de session de caisse et validation des produits actifs/scopés.
- [x] Finalisation d'une vente depuis un draft et transition du draft à `completed` dans la même transaction PostgreSQL ; toute erreur de scope, version ou contenu annule également la vente.
- [x] Le replay d'une vente finalisée retourne la même vente et le même draft complété ; le replay est lié au créateur et au magasin/caisse/session d'origine.
- [x] Tests rollback exécutés sur le projet distant : double création, collision de clé, édition puis replay de la création, conversion draft→vente, garde empêchant de rééditer un draft complété et replay de vente. Toutes les transactions de test ont été rollbackées.
- [x] UI `PosView` : liste des brouillons de la session, suspension/sauvegarde, création d'un nouveau ticket, reprise d'un ticket, abandon, sauvegarde avant encaissement et transmission du couple draft ID/version à la transaction de vente.
- [x] Types Supabase mis à jour pour les RPC de drafts.

Migrations appliquées au projet distant et fichiers source présents sur `main` :
- `20261212232448_pos_cart_draft_client_idempotency`
- `20261212232522_pos_cart_draft_create_payload_hash`
- `20261212232805_pos_atomic_cart_draft_sale_completion`
- `20261212233406_pos_atomic_cart_draft_owner_replay_guard`

Tests SQL versionnés : `supabase/tests/cart_draft_idempotency.sql` et `supabase/tests/cart_draft_sale_atomicity.sql`.

### Limites restantes du multi-panier
- [ ] Recette navigateur réelle avec deux caissiers/postes sur la même session : conflit de version, reprise simultanée, suspension et clôture concurrente.
- [ ] Ajouter une sauvegarde automatique à chaque modification du panier, avec file d'écritures sérialisée et récupération après perte réseau. À ce stade, la persistance est déclenchée par suspension/changement de ticket et avant encaissement ; une modification non encore sauvegardée peut être perdue si l'application s'arrête brutalement.
- [ ] Recette visuelle desktop/tablette/mobile et scanner HID avec plusieurs tickets.
- [ ] CI du HEAD ci-dessus : run CI `49040868665` et Pages `49040868689` encore en cours au dernier contrôle. Ne pas déclarer vert avant conclusion finale.

### Réconciliation migrations
- 59 versions distantes et 49 fichiers SQL locaux ; écart exact : 10.
- Les dix versions dont les sources restent absentes sont :
  - `20261211212100 pos_core_schema_and_storage`
  - `20261211212229 pos_integrity_bootstrap_and_privileges`
  - `20261211212325 pos_compat_returns_expenses_and_bootstrap`
  - `20261211212348 lock_down_admin_rpc_and_helpers`
  - `20261211212449 pos_store_scoped_rls_storefront_and_realtime`
  - `20261211212614 pos_public_catalog_and_scoped_access`
  - `20261211212831 pos_updated_at_and_ledger_immutability`
  - `20261212190030 pending_membership_requests_and_admin_notifications`
  - `20261212190052 membership_requests_allow_multi_org_and_validate_decision`
  - `20261212191404 20261212230000_pos_multi_cart_drafts`
- Les fichiers historiques ne sont pas reconstruits à partir du seul état du schéma : ce serait inventer une histoire de migration non fiable. Aucun `db reset`, `db push`, `migration repair` ou écrasement de données n'a été exécuté.

### Blocages externes qui ne peuvent pas être certifiés automatiquement
- Premier login/confirmation du compte Owner système réel puis recette d'accès transversal.
- Recette avec deux comptes non-Owner distincts et deux sessions navigateur réelles.
- Publication e-commerce : aucun storefront n'est actuellement activé et aucun produit réel public éligible n'a été constaté au dernier audit. Ne pas publier une boutique vide ni créer de données fictives.
- OAuth Google réel sur les domaines de production et appareils Android/Windows.
- Scanner physique USB/Bluetooth, caméra sur appareils et validation visuelle tactile.
- Intégration transporteur DHL/UPS ou transporteur algérien : contrat, API et identifiants du transporteur requis.
- Architecture PostgreSQL local / API Rust LAN / réplication multiposte : ne pas annoncer cette capacité comme livrée tant que l'autorité, le fencing, la reprise et les tests de panne ne sont pas réalisés.

Le multi-panier est maintenant intégré au niveau UI/backend, mais reste **partiellement validé** tant que la sauvegarde automatique, les recettes multi-postes et la CI du HEAD ne sont pas terminées.


## Reprise vérifiée — 13/12/2026 : checkout public et jeton de suivi

HEAD de cette mise à jour : `cbf4e667fa605057c5dd7d9d286262f83c9412ee` sur `main`.

### Réalisé
- [x] Migration Supabase distante `20261212235209_web_order_private_tracking_token` appliquée. La RPC `pos_create_web_order(jsonb)` exige un jeton de suivi suffisamment long, persiste uniquement son SHA-256 dans `web_orders.tracking_token_hash`, renvoie le jeton à la confirmation et vérifie le même jeton lors du replay idempotent. Le jeton brut n'est pas ajouté au résultat conservé dans `mutation_receipts`.
- [x] Fichier de migration aligné ajouté dans `supabase/migrations/20261212235209_web_order_private_tracking_token.sql`.
- [x] Test rollback-only ajouté : `supabase/tests/web_order_private_tracking_token.sql` (nécessite un vrai storefront, un compte Auth et un produit public éligible).
- [x] Page publique `PublicStorefrontPage` mise à jour pour transmettre un jeton aléatoire cryptographiquement généré, conserver la même clé et le même jeton lors des retries réseau, et afficher le jeton privé à la confirmation.
- [x] Checkout interne `StorefrontView` rendu asynchrone et relié à la RPC transactionnelle ; le retrait magasin a été retiré de ce flux tant que la RPC ne le prend pas en charge.
- [x] Le premier run CI a détecté un setter de mode de livraison manquant ; correction commise sur `main`. Le run du HEAD courant doit encore être relu.

### Blocages confirmés par les données Supabase
- [ ] Aucun storefront public actif : les deux organisations actives ont `public_storefront_enabled=false`.
- [ ] Aucun produit actif éligible dans ces organisations ; la fonction de catalogue public retourne donc une liste vide. Aucun produit ou établissement fictif ne sera créé et aucune boutique ne sera activée sans validation commerciale.
- [ ] Le test réel de checkout ne peut pas être exécuté sans boutique publique, produit réel éligible et compte client de test. Le test SQL est versionné mais non exécuté.
- [ ] Le jeton privé est retourné à la confirmation et son hash est stocké ; la consultation des commandes après reconnexion continue de passer par `pos_list_my_web_orders()` (compte client authentifié). Une recherche publique par jeton seul n'est pas encore exposée.

### Baseline des migrations et pipeline
- Supabase distant : 61 versions ; dépôt : 51 fichiers SQL de migration.
- Les dix migrations historiques déjà identifiées restent sans source SQL locale. Plusieurs migrations plus récentes ont aussi des noms distants qui incorporent leur ancien timestamp dans le champ `name`, ce qui empêche une comparaison fiable par nom seul. Aucun historique n'a été réparé ou réécrit.
- CI du commit précédent `4344c7a` a échoué au typecheck : setter `setFulfillmentMode` absent. Correction commise sur le HEAD `cbf4e66`. CI et Pages du nouveau HEAD étaient encore en attente au dernier contrôle ; ne pas déclarer le pipeline vert avant leur conclusion.


## Reprise vérifiée — 13/12/2026 : garde de clôture multi-panier et frontière client/staff

HEAD de cette mise à jour : `05c55181453e0ecc45a819462843687b75ace980` sur `main`.

### Multi-panier — vérifications et correctif de test
- [x] Recontrôle CI du commit précédent `435f6a10e062b4fef4204ff6d588701b6b2985dd` : Web, Windows (Rust + installateur NSIS), Android (APK debug) et GitHub Pages terminés avec succès — run CI `49042914977`, Pages `49042914999`.
- [x] Réexécution sur le projet Supabase cible des tests rollback `cart_draft_multi_ticket.sql`, `cart_draft_idempotency.sql` et `cart_draft_sale_atomicity.sql` : les trois scripts terminent sans exception et rollbackent leurs écritures.
- [x] Diagnostic d'un test de garde de clôture devenu obsolète : `register_unfinished_cart_guard.sql` référençait en dur une ancienne session fermée. Le test est maintenant construit à partir d'un Owner/Admin actif et d'une session réellement ouverte, avec identifiants de brouillons générés dans la transaction.
- [x] Réexécution du test corrigé `register_unfinished_cart_guard.sql` sur Supabase : succès, transaction rollbackée. La session réelle n'a pas été fermée durablement.
- [ ] Recette navigateur concurrente avec deux caissiers/postes, conflit de version, perte réseau et reprise simultanée.
- [ ] Recette visuelle et scanner HID multi-ticket sur appareils réels.
- [ ] La sauvegarde automatique ne remplace pas une file durable hors ligne : confirmer explicitement le comportement de perte réseau/fermeture brutale et ne jamais annoncer un ACK sans réponse Supabase.

Commit correctif test : `05c55181453e0ecc45a819462843687b75ace980`. CI et Pages de ce nouveau commit : runs `49044019241` et `49044019195`, encore en cours au moment de cette mise à jour documentaire.

### Frontière identité client e-commerce / personnel
- [x] Audit du routeur réel `src/main.tsx` : `#/`, `#/shop/{slug}` et `#/account` sont servis hors `AuthGate`; les routes POS/personnel passent par `AuthGate`.
- [x] Audit `AuthGate.tsx` : seuls les memberships staff actifs sont chargés ; un compte sans membership reste sur l'écran d'accès en attente et ne reçoit pas le contexte applicatif POS.
- [x] Audit types : `StaffRole` n'inclut pas `customer`; le client n'est pas un rôle de `organization_members`.
- [x] Audit Supabase : zéro membership customer, zéro ligne customers, zéro commande et zéro ligne de commande dans le projet cible au moment du contrôle. Les RPC client `pos_list_my_web_orders`, `pos_create_web_order`, `pos_cancel_my_web_order` sont exécutables par `authenticated` seulement ; la lecture historique filtre par `auth.uid()` et l'annulation verrouille la commande du même utilisateur.
- [ ] Recette avec vrais comptes client-only, staff-only et client+staff ; commandes réelles et test cross-tenant. Aucun jeu de données client/commande fictif n'a été créé.
- [ ] Vérifier le cycle de demande de membership et de changement de rôle avec un compte staff réel, ainsi que le rejet des demandes par les rôles non autorisés.
- [ ] Le checkout réel reste bloqué tant qu'aucune boutique publique n'est activée et qu'aucun produit réel éligible n'est publié.

### Distribution
- Le run CI produit un artefact `android-debug-apk` (9,9 MB) et `windows-nsis-installer` (8,9 MB). Aucun binaire signé de production ni tag de version n'a été validé ; aucune GitHub Release n'est créée à partir de ces seuls artefacts de build.
- Le dépôt ne contient actuellement aucune GitHub Release publiée.


## Audit RLS et privilèges — 13/12/2026

- Migration appliquée sur Supabase POS : `20261213001257_optimize_rls_identity_lookups`. Fichier local correspondant : `supabase/migrations/20261213001257_optimize_rls_identity_lookups.sql`.
- Les policies SELECT sur `membership_role_change_requests`, `web_order_lines` et `web_order_tracking_events` utilisent maintenant des sous-requêtes scalaires pour les appels d'identité/autorisation. Aucun enregistrement métier n'a été modifié.
- Test `supabase/tests/tenant_isolation.sql` réexécuté après migration : aucune exception, transaction rollbackée. Comme précédemment, ce test utilise les deux membres Owner disponibles ; il ne remplace pas la recette avec deux utilisateurs non-Owner.
- Les 5 tables RLS sans policy (`cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`) ont été vérifiées : aucun privilège SELECT/INSERT pour `anon` ou `authenticated`, privilèges réservés à `service_role`. Elles sont donc server-only par conception, et l'alerte Advisor est informative dans ce cas.
- Audit des fonctions SECURITY DEFINER : 37 exécutables par authenticated, toutes avec ACL restreinte à authenticated/service_role et contrôles métier internes à approfondir fonction par fonction ; aucune fonction SECURITY DEFINER n'est exécutable par anon, sauf les deux RPC storefront publiques voulues (`pos_get_public_storefront`, `pos_list_public_storefronts`). Ne pas révoquer en masse : cela casserait les appels POS.
- Les Advisors continuent à signaler 8 policies pour auth_rls_initplan après la migration. Les trois policies ciblées ont été réécrites, mais le scanner les signale encore ; considérer ce point non clôturé jusqu'à analyse du plan SQL/confirmation de l'effet réel. 126 index déclarés inutilisés ne sont pas supprimés en l'absence de charge représentative.
- Alerte leaked-password protection désactivée : le flux d'authentification du projet est Google OAuth ; ce contrôle de mots de passe ne constitue pas un correctif applicable au parcours courant sans activation d'un fournisseur password.
- CI et Pages doivent être revérifiés après les commits de synchronisation du fichier de migration.


## Reprise vérifiée — 13/12/2026 (autorité de statut la plus récente)

Les sections historiques précédentes restent conservées comme journal. **Cette section fait autorité pour le statut actuel** et doit être réévaluée au prochain HEAD.

### DEMO-SCRAPER / DEMO-IMPORT

**Statut : NOYAU FONCTIONNEL VALIDÉ — CAD/Energical importés (28 fiches) et métriques livrées ; extension MBB/Energical bloquée par l'accès réseau et droits non confirmés.**

| Sous-tâche | Statut | Preuve / limite |
|---|---|---|
| Scraper CAD | Terminé | Workflow `49101988334` : 23 fiches découvertes, 23 parsées, 0 échec ; artefact `demo-catalog-cad-49101988334`. |
| Import CAD en base | Terminé | Organisation Plomberie `dc233370-8176-41cb-9b09-ff23a21bc8b0`, lot `demo-import:20261213-cad-23-v1`, RPC `created=23, skipped=0`. |
| Séparation des données | Terminé | 23 `is_demo=true`, `is_active=false`, `is_public=false`, prix/coût à 0, aucun mouvement de stock. Organisation POS non modifiée. |
| Nettoyage sécurisé par lot | Terminé | Migration distante `20261213083703_demo_product_batch_cleanup`, test rollback-only corrigé et exécuté sans exception. |
| Identité source MBB | Terminé côté code/DB | Migration distante `20261213110129_demo_product_import_mbb_homepage_anchor_urls` ; Edge Function `import-demo-products` version 4 active, `verify_jwt=true` ; sourceId et ancre doivent correspondre. |
| Sources complémentaires | Bloqué externe | Workflow `49101988334` : Energical HTTP 403 ; MBB `fetch failed`. Adaptateur MBB mono-page ajouté et testé unitairement, mais le runner GitHub ne peut pas télécharger la page. Ne pas contourner WAF/TLS/robots. |
| Droits de réutilisation | Bloqué externe | Conditions d'extraction et de réutilisation des textes/images non confirmées ; métadonnées `demo_reuse_rights=unverified`. |
| Variantes produit | À faire | Les 23 fiches CAD sont des pages produits ; certaines contiennent plusieurs références/dimensions non encore modélisées comme variantes. |
| Recette Backoffice staging | À faire | Vérifier `VITE_ENABLE_DEMO_IMPORT=true`, preview lazy, sélection, import et suppression par lot sur desktop/mobile. |

- [x] Parseur MBB mono-page et tests de fixtures ; la source utilise des identifiants synthétiques `#product-<REFERENCE>`, pas des URLs de fiches individuelles.
- [x] Validation partagée des sources dans panneau/Edge Function ; validation PostgreSQL indépendante et test de rejet des références MBB discordantes.
- [x] Tests rollback Supabase `demo_product_import.sql` et `public_storefront_metrics.sql` exécutés après migration sans exception.
- [ ] Accès autorisé au réseau Energical/MBB pour une extraction live ; droits d'utilisation des textes/images à confirmer.


### E-commerce — stock, commandes et achats

**Statut : CODE LIVRÉ + TESTS SQL VALIDÉS ; vitrine publique listée mais catalogue réel vide, recette commerciale réelle incomplète.**

- [x] RPC storefront enrichie par stock disponible, stock par magasin, quantités de commandes en cours et quantités achetées.
- [x] Site public par fiche : stock disponible, unités en commandes actives, unités achetées ; tests rollback confirment 9 / 4 / 5 et l'absence de fuite PII/coûts.
- [x] Frontière publique : pas de PII, coût d'achat ou marge interne dans la RPC storefront.
- [x] Migrations appliquées : `20261213083704_public_storefront_product_metrics` et `20261213083738_revoke_anon_sale_line_access`.
- [x] Test `supabase/tests/demo_product_import.sql` exécuté sans exception après correction de la comparaison CASE.
- [x] Test `supabase/tests/public_storefront_metrics.sql` exécuté sans exception après révocation du SELECT anon sur `sale_lines`.
- [x] Fixture rollback-only storefront exécutée : produit temporaire, stock 12 / réservé 3, commande ouverte 4, commande livrée 2, vente POS 3. Assertions réussies : stock disponible 9, commandes en cours 4, achetés 5, sans double comptage ni PII/coût. Commit test `16ff425b2b1f270165995d81689274721825c174`.
- [ ] Recette UI vitrine avec produit commercial réel, stock positif, stock réservé, commande en cours, commande livrée, annulation et changement de magasin.
- [ ] Ne jamais activer automatiquement les vitrines `Plomberie` ou `POS` : elles sont actuellement désactivées. Les 23 produits importés sont exclus de la vitrine.

### Dashboard — fréquence, achats, bénéfices et recommandations

**Statut : CODE CORRIGÉ ; CI du HEAD à confirmer.**

- [x] Tableau de fréquence POS + Web, unités achetées, CA HT, bénéfice et recommandations d'augmentation.
- [x] Correction : une commande web ouverte contribue à la fréquence et à la demande, mais pas aux unités achetées, CA ou bénéfice réalisés avant livraison/achèvement.
- [x] Correction : coût d'achat inconnu signalé explicitement ; article exclu du bénéfice calculé et des recommandations de rentabilité. Aucun fallback arbitraire de 70 %.
- [x] Test domaine étendu avec commande en cours, commande livrée et produit sans coût.
- [x] Test de tableau produit vérifiant stock disponible 9, commandes actives 4, achetés 5, fréquence POS/Web et exclusion des commandes annulées.
- [ ] CI run `49088348688` (commit `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b`) encore en cours au dernier contrôle ; confirmer typecheck, tests et build.
- [ ] Vérifier les calculs avec un jeu de données métier contrôlé incluant remises, TVA, commandes annulées/rejetées et retours.

### Sécurité / Supabase

- [x] Révocation de tous les privilèges directs `anon` sur `public.sale_lines`, suite à un test qui détectait un SELECT accordé.
- [x] Vérification après correction : `anon SELECT=false` sur `stock_balances`, `sale_lines`, `web_orders`.
- [ ] Auditer les privilèges effectifs `anon` sur toutes les tables publiques ; plusieurs tables ont des grants hérités/explicites mais seules les policies RLS autorisées doivent exposer les lignes publiques. Révoquer au cas par cas après vérification des appels frontend et des policies.
- [ ] Refaire l'audit Advisor (RLS initplan, keepalive, SECURITY DEFINER) après les derniers changements.

### Chantiers globaux toujours ouverts — ordre de priorité

1. **P0 Owner système** : premier login réel `forslog@gmail.com`, vérification du rôle système, tests positifs multi-organisations et audit ACL/RLS final.
2. **P1 Achats & fournisseurs** : RPC transactionnelles fournisseurs, commandes d'achat, réceptions, retours/remboursements, rapprochement COD, zones et paramètres boutique.
3. **P1 Base locale Windows** : PostgreSQL local, API Rust/Axum authentifiée/TLS, sauvegarde/restauration et schéma complet.
4. **P1 LAN multi-postes** : autorité, lease/epoch/fencing, outbox durable, idempotence, reprise et tests de panne.
5. **P2 Authentification** : Google OAuth réel Windows/Android, refresh/revocation, recettes physiques.
6. **P2 Notifications** : alertes stock, notifications persistantes/realtime, WhatsApp Business uniquement via API officielle et consentement.
7. **P2 Baseline migrations** : réconcilier les migrations historiques absentes sans reset ni réparation aveugle.
8. **P2 CI/Release** : vérifier tous les jobs, produire APK/Windows installateur, checksums et vraie GitHub Release après recette.
9. **P3 UX/performance** : virtualisation/pagination, N+1, Realtime, RTL arabe, responsive, scanner/caméra et mesures avant/après.

### Preuves de commits et exécutions de cette reprise

- `206a2550718b28ae127bfa93fcb66256cbd4e401` — correction test SQL import.
- `16ff425b2b1f270165995d81689274721825c174` — fixture storefront rollback-only et assertions stock/commandes/achetés.
- `49e424b3ad58b0a9eb33bf72e2d30253bb5cc105` — révocation anon sur sale_lines.
- `336f9e8a669493487ced4316cb80f6066c9c7edd` — workflow scrape étendu et transfert JSON.
- `579d6747b2f2a42878c7b97fd170b7278294b499`, `53638de2fb6058ecc6e3b202d1de949e065c5a43`, `0cd804375d8229e590a0c9c75ae7f0df2911ef2b`, `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b` — correction analytics et tests.
- Migrations distantes : `20261213083703`, `20261213083704`, `20261213083738`.

**Ne clôturer aucun des chantiers marqués En cours/Bloqué/À faire sans nouvelle preuve datée et liée au HEAD courant.**


## Reprise du 13/12/2026 — boutiques vides, filtres et cycle de vie des organisations

### Terminé / preuve disponible
- [x] Migration distante 20261213085201_public_empty_storefront_and_organization_lifecycle : publication, annuaire et lecture d'une boutique sans produit ni zone de livraison. Une boutique active avec catalogue vide retourne products=[].
- [x] Test transactionnel de publication vide sur Plomberie : enablement, vérification annuaire + payload vide, désactivation en fin de test.
- [x] Tests SQL distants storefront metrics et import démo exécutés sans exception.
- [x] Filtres catégorie et disponibilité sur le site e-commerce public.
- [x] Filtres disponibilité dans la vitrine interne et filtres catégorie/disponibilité du dashboard.
- [x] Produits en rupture grisés et ajout au panier désactivé côté interface ; validation serveur conservée.
- [x] Panneau System Owner : archivage réversible par saisie du slug, restauration, préflight de fusion en lecture seule.
- [x] 28 produits de démonstration importés dans Plomberie : 23 CAD + 5 Energical. Tous inactifs/non publics et sans prix/coût/mouvement de stock. POS non modifiée.
- [x] Source de vérité inter-IA enrichie dans md/AI_CONTINUATION_MASTER_PLAN.md.

### Non terminé / ne pas déclarer clos
- [ ] CI du HEAD dd9fd684ffb6556acc7e4970aab41bd3cc7cf59c : run 49089927199 et Pages 49089927244 à contrôler. Le run précédent a révélé des erreurs TS ; corrections poussées mais non encore certifiées.
- [ ] Recette responsive mobile/tablette/desktop et accessibilité réelle sur appareils.
- [ ] Tester archivage/restauration et suspension/réactivation membership avec le vrai System Owner. Le compte utilisé pour la recette SQL n'est pas le System Owner déclaré ; ces RPC privilégiées n'ont donc pas été exécutées.
- [ ] Fusion réelle indisponible : pos_preview_organization_merge compte les dépendances et retourne can_merge=false. Implémenter mappings transactionnels par table, contraintes FK/unique, outbox, ventes/commandes/stocks, puis tests rollback.
- [ ] Vérifier qu'une organisation archivée n'est plus accessible via tous les chemins RPC/Realtime/Storage ; ajouter tests d'accès négatifs.
- [ ] Checkout : refuser toute commande quand zone absente/inactive, magasin absent, stock insuffisant ou article démo.
- [ ] Tests du dashboard avec retours, remboursements, remises, TVA et périodes ; la marge doit utiliser un coût réel connu.
- [ ] MBB / droits d'extraction / variantes CAD structurées / déduplication.
- [ ] Chantiers globaux précédents : Owner système, RLS/Advisor, achats fournisseurs, PostgreSQL Windows/API Rust, P2P LAN, OAuth, notifications, baseline migrations et Release.

### État distant revalidé
- Organisations Plomberie et POS : actives, publication publique désactivée, un magasin actif et une zone active chacune.
- Plomberie : 28 produits scraper démo, 0 actif, 0 public.
- POS : 0 produit scraper démo.
- Ne pas activer une vraie boutique sans décision commerciale explicite ; la capacité technique d'activer une boutique vide ne signifie pas qu'il faut activer les organisations réelles.

### Suggestions métier à intégrer ensuite
1. Prévision de rupture par couverture en jours (moyenne mobile 7/30 jours) et délai fournisseur.
2. Transformation d'une recommandation en brouillon de bon de commande.
3. Transfert de stock inter-dépôts avant achat fournisseur.
4. ABC/XYZ : classer les produits selon contribution au CA/bénéfice et variabilité de la demande.
5. Détection des produits dormants et de la trésorerie immobilisée.
6. Historique d'évolution du coût fournisseur et alerte d'érosion de marge.
7. Liste d'attente / notification de retour en stock, avec consentement client.
8. Gestion des promotions, prix B2B et paliers de quantité avec snapshots historiques.
9. Analyse des retours, motifs de non-livraison et taux de conversion panier -> commande.
10. Alertes de seuils et notifications persistantes/realtime, sans dépendance à des APIs non officielles.

- [ ] Tester avec System Owner l'archivage/restauration et vérifier que le snapshot des memberships restitue exactement les rôles et statuts antérieurs.


## Audit de reprise du 13/12/2026 — HEAD ac24f7ef

- [x] CI du HEAD `ac24f7ef9ee13814c40f021499d187985dd2a385` : run `49090550881` entièrement vert (Web/typecheck/tests, Windows Rust, Android APK).
- [x] Déploiement GitHub Pages `49090550913` réussi.
- [ ] Aucune GitHub Release publiée : vérifier les artefacts, checksums et notes avant création.
- [ ] Supabase : 72 migrations distantes ; dernière `20261213090241_restore_archived_organization_memberships`. Écart à réconcilier avec le nom/version local `20261213090001`, sans falsifier l'historique.
- [ ] System Owner : `forslog@gmail.com` n'a pas de compte Auth confirmé. Ne pas contourner l'identité attendue ; recette archive/restore bloquée jusqu'à provisionnement/confirmation du compte.
- [ ] Advisor actuel : 2 fonctions storefront SECURITY DEFINER exécutables par anon (exposition publique intentionnelle à vérifier), 40 SECURITY DEFINER par authenticated, 8 initplan warnings, leaked-password protection désactivée. Auditer les définitions et GRANTs individuellement ; pas de révocation en masse.
- [ ] Cinq tables RLS sans policy : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Vérifier GRANTs anon/authenticated et accès service.
- [ ] Les 8 policies initplan listées utilisent déjà des sous-requêtes scalaires dans leur définition observée. Vérifier la fraîcheur Advisor et les fonctions appelées avant toute réécriture.
- [ ] Fusion réelle d'organisations non implémentée ; le préflight seul ne permet aucune fusion.


### Vérification complémentaire des tables techniques — 13/12/2026

- [x] Contrôle des GRANTs effectifs sur `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors` : seuls les privilèges `service_role` sont présents dans `information_schema.role_table_grants`. Aucun GRANT direct à `anon`, `authenticated` ou `PUBLIC` observé. Les cinq tables RLS sans policy restent fermées aux rôles API publics ; aucune migration corrective nécessaire.
- [ ] Continuer l'audit individuel des 40 fonctions SECURITY DEFINER exécutables par authenticated ; pas de révocation en masse.


## Contrôle de reprise — 13/12/2026

| Domaine | État constaté | Action suivante |
|---|---|---|
| Supabase connexion | Rétablie Projet `mevzxtxsctuxmogywwyw` ACTIVE_HEALTHY | Continuer les vérifications sur ce projet uniquement |
| Historique migrations | 71 distantes ; dernière `20261213090241_restore_archived_organization_memberships` | Fichier local réaligné sur le timestamp distant par renommage, sans réapplication |
| SECURITY DEFINER anon | 2 RPC storefront publiques attendues ; aucune autre fonction publique anon exécutable | Tester le payload public et maintenir l'absence de PII/coûts |
| SECURITY DEFINER authenticated | 40 RPC ; contrôles de rôle/scope observés sur les fonctions examinées | Terminer la revue individuelle + tests cross-tenant ; pas de révocation en masse |
| RLS initplan | 8 alertes Advisor, mais les 8 définitions relues utilisent déjà les wrappers scalaires auth/helper | Suspecter cache/staleness ; demander nouveau scan avant correction |
| Auth System Owner | Compte `forslog@gmail.com` absent de `auth.users` | Provisionner/confirmer l'identité attendue, puis recette archive/restore |
| Leaked Password Protection | Désactivée selon Advisor | Activer dans Auth settings puis recontrôler |
| CI Android | Échec Gradle sur HTTP 429 Maven Central, non compilation source identifiée | Rerun du job seul en cours ; vérifier conclusion |
| Release | Pas de release vérifiée dans ce contrôle | Attendre CI complète + recette fonctionnelle + artefacts/checksums |

Aucune donnée métier ni aucun privilège SQL n'a été modifié pendant cet audit. Les chantiers métier déjà listés ci-dessous restent ouverts jusqu'à preuve de recette réelle.


## Compléments d'audit — 13/12/2026

- **Migration drift :** 62 fichiers SQL locaux / 72 migrations distantes ; 10 noms distants sans fichier local, 1 nom local non reconnu à distance, 5 timestamps locaux dupliqués. Stopper les nouvelles migrations de production jusqu'à reconstruction d'une baseline fiable. Aucun reset.
- **SQL tests :** 13 scripts exécutés sans exception (ACL internes, tenant isolation, tests System Owner négatifs, storefront metrics, import démo, privilèges stock, paniers, vente atomique, membership, caisse, stock count, TVA). Le test tracking token est corrigé mais reste à réexécuter ; le premier essai a échoué sur l'accès de test à `mutation_receipts`, pas sur une fuite démontrée.
- **Catalogue :** Plomberie = 28 scraper démo inactifs + 3 anciens seed démo actifs ; POS = 3 anciens seed démo actifs. Tous non publics. Les deux storefronts restent désactivés.
- **Rôles :** séparation client / personnel présente dans `src/main.tsx`, `AuthGate` et `CustomerAccountPage`; la recette navigateur/OTP réelle reste à faire.
- **Auth :** `forslog@gmail.com` absent de `auth.users`; recette positive System Owner bloquée. Leaked Password Protection reste désactivée.
- **CI :** Web réussi ; Android/Windows en cours au dernier relevé. Aucune release vérifiée.


## Vérifications complémentaires du 13/12/2026

- Schéma distant : 68 tables publiques, 68 avec RLS, 204 policies, 44 fonctions SECURITY DEFINER, 72 lignes d'historique migration.
- Cinq tables RLS sans policy : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors` (ne pas ajouter de policy large ; contrôler GRANTs et RPC).
- Types `src/lib/database.types.ts` régénérés depuis la base réelle et commité ; 68 tables / 45 fonctions typées.
- Baseline migration toujours bloquante : 62 fichiers locaux / 72 entrées distantes, 10 noms historiques sans fichier source, 5 timestamps dupliqués. Besoin d'un `db pull` contrôlé ou d'un dump autorisé. Ne pas appliquer l'ancien fichier `supabase/legacy/0001_initial_schema.sql`.
- Security Advisor : 2 RPC publiques catalogue SECURITY DEFINER (intentionnelles à confirmer), 40 fonctions métier SECURITY DEFINER exécutables par authenticated, 8 alertes initplan, leaked-password protection désactivée. Revue individuelle nécessaire.
- CI du commit types : Web et Android réussis ; Windows et Pages non terminés au dernier relevé.


## Migration reconciliation — état détaillé

Le nombre de 10 entrées distantes sans correspondance directe se décompose en 9 sources absentes et 1 candidat de renommage possible (non prouvé). Vingt lignes distantes stockent le nom du fichier local complet, timestamp inclus, alors que leur version est différente. Un même nom distant apparaît sous deux versions. Le fichier local `20261212213000_membership_requests_multi_org_scope.sql` est le seul sans correspondance exacte. Consulter `docs/MIGRATION_RECONCILIATION.md` pour les 72 lignes et la procédure de récupération. Baseline toujours bloquante.

## État vérifié après reprise du chantier 1 — 13/12/2026

- Catalogue : 28 produits scrapés persistants dans Plomberie (23 CAD + 5 Energical), tous `is_demo=true`, inactifs, non publics, prix/coût commerciaux à zéro, sans mouvements ni soldes non nuls. Aucun nouvel enregistrement ajouté lors du dernier scrape CAD : les 23 URLs sont déjà présentes.
- Les deux organisations possèdent `public_storefront_enabled=true` et sont listées publiquement, mais leurs RPC storefront renvoient zéro produit. Aucun flag de publication n'a été modifié. Les fiches démo sont exclues du catalogue public.
- Workflow scraper run `49101988334` : CAD 23/23 ; Energical HTTP 403 ; MBB `fetch failed`. Le workflow échoue volontairement si une source est bloquée au lieu de masquer l'échec.
- Edge Function `import-demo-products` active version 4 avec JWT obligatoire. Migration distante version `20261213110129`; fichier local préfixé `20261213110000` (écart horodatage documenté, ne pas réparer automatiquement).
- CI run `49102015109` : TypeScript, tests domaine/scraper et build Web réussis ; APK Android réussi (artefact debug 9,92 Mo) ; Windows NSIS encore en cours au dernier contrôle. Pages run `49102015112` réussi.
- Le chantier 1 est fonctionnellement livré pour CAD, les 28 produits existants, les métriques e-commerce et le dashboard. L'extension multi-source MBB/Energical et la recette réelle restent bloquées par l'accès réseau, les droits de réutilisation et l'import authentifié d'un nouveau lot.



## État prioritaire — chantier Populate (13/12/2026)

**Ce bloc remplace les anciens statuts Scraper/Import catalogue ci-dessus.** Le POS ne dépend plus de CAD, Energical ou MBB pour ses données de démonstration. Le chantier est désormais « Populate » : génération de données synthétiques directement par PostgreSQL, déclenchée depuis le Backoffice.

### Implémenté
- [x] Remplacement de l'onglet « Import produits démo » par « Populate · Démonstration », réservé Owner/Admin et chargé en lazy loading.
- [x] Trois presets : Petit (12 produits, 6 clients, 8 commandes), Standard (24, 12, 16), Complet (24, 20, 24).
- [x] Catalogue synthétique plomberie : catégories, marques, prix/coûts DZD, produits actifs/publics et stock initial.
- [x] Données e-commerce cohérentes : clients fictifs example.invalid, commandes actives et livrées, lignes de commande, calcul TVA/total, réservations de stock et décrément des quantités livrées.
- [x] RPC pos_populate_demo_data : transaction PostgreSQL, Owner/Admin côté serveur, contrôle organisation/magasin/dépôt, verrou advisory, clé d'idempotence et reçu mutation.
- [x] RPC pos_list_demo_populations et historique des lots par organisation.
- [x] RPC pos_cleanup_demo_population : supprime les commandes et clients démo sans références métier, archive/dépublie les produits, remet le stock à zéro par mouvement compensatoire, désactive les catégories et préserve le ledger append-only.
- [x] Storefront public : accepte uniquement les produits démo explicitement créés par Populate (marqueur demo_population_batch_id). Les anciens produits scraper restent exclus.
- [x] Test SQL rollback-only supabase/tests/populate_demo_data.sql : génération, comptages, idempotence, cleanup, visibilité produit et préservation du ledger. Exécuté avec succès sur Supabase.
- [x] Inventaire actif : Populate respecte le verrou de stock existant. Si un inventaire in_progress existe sur le dépôt, l'insertion de mouvements échoue avec stock_count_in_progress ; aucun contournement n'est permis.

### Migrations distantes appliquées
- 20261213130000_populate_demo_data.sql — table de lots, RPC Populate/list/cleanup initiale et adaptation storefront.
- 20261213131500_populate_cleanup_preserve_ledger.sql — correction du nettoyage pour respecter le ledger append-only.
- 20261213132000_populate_cleanup_retry_status.sql — statut de nettoyage convergent après reprise d'un lot partiel.

### Règles de sécurité et limites connues
- Aucun site tiers, scraper, export externe ou API fabricant n'est utilisé par Populate.
- Les produits Populate sont is_demo=true, actifs et publics pour permettre la démonstration e-commerce. Ils n'apparaissent dans le storefront que si la boutique de l'organisation est publiée.
- Le cleanup ne détruit jamais les écritures immuables de stock_movements. Les produits avec historique de stock sont archivés (is_active=false, is_public=false, deleted_at renseigné) et leur solde est compensé à zéro. Les catégories sont désactivées ; les marques référencées et le ledger sont conservés pour l'intégrité historique.
- Les commandes avec tracking supplémentaire, retour, collecte COD ou historique opérationnel sont protégées. Les produits utilisés par ventes, achats, inventaires, réservations, paniers ou mouvements non-Populate sont protégés.
- Le lot de 28 anciens produits scraper reste indépendant. Ne pas le supprimer avec le cleanup Populate ; traiter ce lot via son ancien RPC de nettoyage uniquement après audit de ses références.
- Le test rollback-only a été exécuté sur l'organisation POS sans inventaire en cours. L'organisation Plomberie avait un inventaire in_progress ; le test a confirmé le refus sûr stock_count_in_progress.

### Validation CI
- Dernier commit applicatif avec le test SQL : 9c8f0ce65380f4ba5b875998551b07c24bae43b8.
- CI run 49104508807 et Pages 49104508798 déclenchés ; leur conclusion doit être vérifiée avant clôture complète.

### Restant à faire
1. Attendre et vérifier la CI complète Web/typecheck/tests/build, Android et Windows, puis Pages sur le HEAD final.
2. Faire la recette UI authentifiée Owner/Admin dans un navigateur : Populate Petit, vérifier produits/stock/commandes dans Backoffice et storefront, puis nettoyer le lot.
3. Valider le même parcours sur le vrai poste Windows Tauri et l'APK Android ; ces tests ne sont pas prouvables par la CI seule.
4. Traiter séparément les 28 anciennes fiches DEMO-SCRAPE-* et les 6 anciens seed démo, après vérification des références métier.
5. Ajouter ultérieurement des scénarios POS ventes/retours/achats seulement via leurs transactions métier officielles. Ne pas injecter directement des ventes ou des opérations financières par Populate tant que leur workflow transactionnel n'est pas réutilisé.

**Statut : noyau Populate implémenté et testé côté SQL rollback-only ; recette UI/appareil et CI finale encore ouvertes.**



## Compléments de sécurisation Populate — 13/12/2026

- Migrations locales supplémentaires appliquées (versions distantes Supabase générées par le runner) :
  - 20261213133000_populate_fulfillment_mode_alignment.sql → distante 20261213114012 : fulfillment_mode aligné sur home_delivery.
  - 20261213134000_populate_cleanup_customer_cart_guard.sql → distante 20261213114123 : un client associé à un panier est protégé.
  - 20261213135000_populate_cleanup_preserve_referenced_orders.sql → distante 20261213114248 : une commande dont un produit a une référence opérationnelle externe est protégée, afin de conserver aussi sa réservation.
- Le test SQL a été étendu et réexécuté avec succès : vérification du fulfillment mode, du ledger et des réservations, métriques storefront, ACL anon, refus d'un non-membre, idempotence, nettoyage complet, protection d'un panier client et reprise d'un lot partiel.
- Les presets Standard et Complet ont également été exécutés en rollback-only : 24 produits, 12/20 clients et 16/24 commandes ; cleanup complet réussi pour les deux.
- Contrôle post-test : zéro lot Populate de test persistant et zéro produit Populate persistant dans l'organisation POS.
- Retrait du workflow GitHub Actions scraper, du script npm demo:scrape, des deux fichiers scripts/scrape-demo-products* et de l'ancien panneau UI DemoProductImportPanel. Les documents scraper/import sont marqués ARCHIVÉS. Les fonctions/migrations historiques restent présentes pour ne pas casser le nettoyage des 28 anciens DEMO-SCRAPE-* ; ne pas les réutiliser pour les nouveaux jeux.
- CI Web/typecheck/tests/build réussie sur run 49105416476 et run 49105475040 avec la nouvelle assertion Populate. Les jobs Android/Windows de ces runs ont été annulés par les commits successifs ; run final après stabilisation à vérifier.
- Dernier commit courant à cette mise à jour : f176d52b5ae055f53db2eeefda61a182c478f6b2. Ne pas déclarer la CI complète verte tant que les jobs natifs et Pages n'ont pas une conclusion success.


## Extension Populate — fournisseurs et achats (13/12/2026)

- [x] Chaque lot crée trois fournisseurs fictifs identifiés par code unique, email `example.invalid`, téléphone et wilaya synthétiques ; aucun contact réel ni fournisseur préexistant n'est modifié.
- [x] Chaque lot crée trois bons de commande fournisseur au statut réceptionné, douze lignes d'achat avec quantités commandées/reçues, trois réceptions et douze mouvements `purchase_receipt`.
- [x] Les coûts unitaires sont repris des coûts synthétiques des produits ; sous-total, TVA et total des bons sont calculés en DZD.
- [x] Les réceptions augmentent les soldes de stock et ajoutent leurs mouvements au même ledger append-only. Les réservations et sorties des commandes web restent prises en compte ; test de cohérence ledger/solde exécuté.
- [x] Le lot conserve les IDs des fournisseurs, bons et réceptions, ainsi que les comptages dans son résultat et son historique Backoffice.
- [x] Nettoyage : les fournisseurs générés sont désactivés s'ils ne sont pas réutilisés par des achats hors lot. Les bons, lignes, réceptions et mouvements sont conservés comme historique d'audit ; les produits restent archivés/dépubliés avec stock compensé à zéro. Les références d'achats externes protègent toujours les produits.
- [x] Test SQL rollback-only `supabase/tests/populate_demo_data.sql` exécuté avec succès après ajout des fournisseurs, bons, réceptions et contrôles de cleanup. La transaction de test est annulée ; aucune donnée de test n'est persistée.

Migrations additives appliquées sur Supabase :
- `20261213143000_populate_suppliers_and_purchases.sql` — colonnes de lot, génération transactionnelle fournisseurs/achats/réceptions et cleanup conservant l'historique.
- `20261213144000_populate_supplier_result_counts.sql` — expose les nouveaux compteurs dans le résultat RPC.
- `20261213144500_populate_home_delivery_alignment.sql` — conserve le fulfillment mode `home_delivery` après remplacement de la fonction.
- `20261213145500_populate_customer_cart_guard.sql` — conserve la protection des clients référencés par un panier.

**Limites restantes :** la recette SQL est verte. La CI complète du HEAD stabilisé, la recette UI avec Owner/Admin et les essais réels Windows/Android restent à vérifier ; ne pas les déclarer terminés sur la seule base du test SQL.


## Dernier durcissement du nettoyage Populate — 13/12/2026

- [x] Le nettoyage rapporte explicitement les fournisseurs protégés par des bons d'achat hors lot ; il ne désactive jamais un fournisseur réutilisé par une opération d'approvisionnement non démo.
- [x] Le nettoyage conserve également une commande e-commerce démo si un produit de ses lignes a été réutilisé dans une vente, un achat hors lot, un inventaire, une réservation, un panier ou un mouvement/solde externe. La réservation associée n'est donc pas libérée par suppression de commande.
- [x] Migrations additives appliquées : `20261213150000_populate_cleanup_protected_supplier_count` et `20261213151500_populate_order_product_reference_guard`.
- [x] Le test SQL rollback-only `supabase/tests/populate_demo_data.sql` a été rejoué après ces protections et passe. Les contrôles post-test confirment zéro lot, zéro produit et zéro fournisseur Populate persistants.
- [ ] CI complète sur le HEAD stabilisé après ces deux derniers correctifs ; la recette UI authentifiée Owner/Admin et les essais réels Windows/Android restent également à réaliser.


## Synchronisation finale des types et validation — 13/12/2026

- Types Supabase régénérés depuis le schéma distant après ajout des colonnes de lots suppliers_ids, purchase_order_ids et goods_receipt_ids ; commit 512bc71d9103c99d7da1aae29ef8abbc00841932.
- Test SQL Populate complet réexécuté après les dernières migrations distantes, y compris les presets, les achats/réceptions, le nettoyage et les protections de références ; succès, rollback intégral et aucun lot de test persistant.
- CI run 49106675930 : Web/typecheck/tests/build success ; Android et Windows natifs en cours au dernier contrôle. Pages run 49106675886 en cours.


## État vérifié après reprise — checkout Populate (13/12/2026)

### Terminé côté code et base
- [x] Checkout démo isolé par lot, activable uniquement par Owner/Admin et désactivé par défaut.
- [x] Garde-fous SQL sur l'organisation, la boutique, le lot actif, les produits et les lignes : aucun mélange réel/démo ni multi-lot.
- [x] Checkout public standard inchangé dans son contrat et toujours bloqué sur les produits démo.
- [x] Identité client synthétique déterministe : aucune modification de la fiche client réelle de l'utilisateur connecté.
- [x] Commande, client temporaire, lignes, mouvements, tracking, audit et reçus marqués par lot.
- [x] IDs de commandes, clients et écritures de stock ajoutés au registre du lot.
- [x] Cleanup corrigé pour les événements initiaux, clients explicites et mouvements append-only ; stock compensé.
- [x] UI storefront routant les paniers démo vers le RPC dédié, refus des paniers mixtes/multi-lots.
- [x] Backoffice Owner/Admin : toggle de mode test, désactivation possible même après dépublication de la boutique.
- [x] Types Supabase TypeScript et documentation du cycle de vie mis à jour.
- [x] Migration distante appliquée : version `20261213144313`, nom `populate_demo_checkout`; fichier local aligné sur cette version.
- [x] Test transactionnel `supabase/tests/populate_demo_checkout.sql` exécuté avec succès après application de la migration ; `ROLLBACK`, aucune donnée de recette persistante.
- [x] Contrôle ACL : rôle `anon` sans EXECUTE sur les deux nouveaux RPC ; rôle `authenticated` autorisé, avec contrôles internes.

### Configuration actuelle
- Les organisations Plomberie et POS ont la boutique publique activée ; le checkout démo reste désactivé (`demo_checkout_enabled=false`) par défaut.
- Aucune commande démo n'a été créée de façon persistante pendant les tests. Le mode n'a pas été activé automatiquement sur une boutique accessible publiquement.

### Restant à faire pour clôturer la recette
1. Attendre et vérifier CI complète (typecheck, tests, build web, Windows, Android) et déploiement Pages sur le HEAD final.
2. Recette navigateur authentifiée Owner/Admin : activer le mode sur un environnement de recette non annoncé, placer une commande COD démo, vérifier Backoffice/stock, nettoyer le lot, puis désactiver.
3. Vérifier le même parcours sur le vrai poste Windows Tauri et l'APK Android ; non simulable par CI seule.
4. Le mode démo ne doit pas être activé sur une boutique qui reçoit des commandes réelles. Les commandes ayant une transition métier, une collecte COD ou un retour sont protégées et ne sont pas nettoyées automatiquement.

**Statut du sous-chantier checkout démo : implémentation SQL/frontend et test transactionnel terminés ; CI finale et recette navigateur/appareils encore ouvertes.**
