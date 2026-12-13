# POS — Registre central des travaux restants

> Dernière révision : 12 décembre 2026 (spécification UX caisse multi-paniers).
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

- Dernier commit connu au 12/12/2026 : `1ff98198ed6645cd07e9ca9780b971d513a46e96` — audit ACL SECURITY DEFINER, tri RLS et registre onboarding.
- GitHub Pages du commit ci-dessus : succès, workflow `49006555080`.
- CI `49006555041` sur le même SHA : encore `in_progress` au dernier contrôle. Recontrôler avant de conclure.
- CI précédente `dfcb4098f8435d666ce0d54acfed7f29209aa086` : succès ; Pages également succès.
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

**État : AUDIT PARTIEL, BASELINE NON REPRODUCTIBLE.**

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
- Vérification Auth Owner : compte confirmé `forslog@gmail.com` absent. Le code `private.is_system_owner()` vérifie explicitement UID + claims sub/email + présence et confirmation Auth ; aucune modification de ce garde-fou.
- Advisor : 2 RPC storefront SECURITY DEFINER anon, 40 fonctions SECURITY DEFINER authenticated, 8 initplan warnings, protection mot de passe compromis désactivée. Analyse des 8 policies : expressions auth déjà encapsulées en sous-requêtes scalaires ; pas de réécriture aveugle.
- Tables RLS sans policy : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Les GRANTs effectifs restent à auditer.
- Aucune modification de données métier ou de privilèges SQL effectuée pendant cet audit. Mise à jour documentaire du plan maître et du registre restant.


## 2026-12-13 — Reprise audit Supabase + diagnostic CI Android

- Rétablissement confirmé du connecteur « POS Plomberie » ; projet `mevzxtxsctuxmogywwyw` `ACTIVE_HEALTHY`, PostgreSQL 17.12, 71 migrations distantes.
- Réconciliation du décalage de migration : version distante `20261213090241_restore_archived_organization_memberships`, fichier local auparavant horodaté `20261213090001_...`. Le fichier est renommé au timestamp distant ; son SQL n'est pas rejoué.
- Inventaire SQL réel : 44 fonctions SECURITY DEFINER dans public, 40 exécutables par authenticated, 2 par anon. Les 2 RPC anon sont les lectures storefront publiques attendues. Les fonctions authentifiées examinées appliquent des vérifications de membership, rôle, magasin, client ou System Owner ; poursuivre le contrôle exhaustif et ne pas révoquer les 40 fonctions en masse.
- Contrôle des 8 policies Advisor : les expressions `auth.uid()` / `auth.jwt()` et helpers sont déjà encapsulés dans des sous-requêtes scalaires. Pas de migration de réécriture ; suspecter un résultat Advisor en cache.
- Schémas public/private : aucun CREATE accordé à anon/authenticated. Compte Auth `forslog@gmail.com` absent ; la recette System Owner reste bloquée sans contournement.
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
