# POS — Dossier de passation pour les IA et développeurs

> Date de référence : 13 décembre 2026  
> Dépôt : https://github.com/forslog/POS  
> Branche de travail : **main uniquement**  
> Dernier HEAD vérifié lors de la rédaction : 725c2c5adca759a23b1bfd2e541866ebab5630f3  
 > Document de reprise opérationnelle. Le suivi actif est exclusivement dans docs/WORKLOG.md ; docs/REMAINING_WORK.md est un pointeur de compatibilité et AI_CONTINUATION_MASTER_PLAN.md une archive d'architecture. Ce document donne les règles d'exécution pour les IA.

## 1. Mission de l'agent qui reprend

Continuer le développement du POS jusqu'à la clôture réelle des chantiers. Ne pas se limiter à produire un audit ou une liste de recommandations : exécuter les tâches dans le dépôt, corriger les causes racines, ajouter les tests, lancer la CI, documenter les preuves et committer sur main.

L'objectif est un POS multi-organisation utilisable en conditions réelles, avec :
- Web/PWA et e-commerce public sur Supabase ;
- application Windows native Tauri 2 + Rust ;
- application Android native via Capacitor 8 ;
- PostgreSQL local Windows pour le POS local ;
- API Rust authentifiée pour les clients LAN ;
- synchronisation locale/Supabase fiable, idempotente et sans perte ;
- gestion commerciale, caisse, stock, achats, commandes Web, livraison et rentabilité.

Ne jamais annoncer « terminé » sur la seule base d'un écran présent ou d'un build réussi. Un chantier est clos uniquement lorsque le parcours métier complet, la persistance serveur, les autorisations, les erreurs, les tests et la CI sont vérifiés. Pour les scénarios nécessitant un vrai appareil, un vrai compte ou une action externe, documenter précisément le blocage et terminer toutes les parties automatisables.

## 2. Procédure obligatoire de reprise

Avant toute modification :

1. Re-fetcher le dépôt et la branche main. Ne jamais se fier au SHA indiqué ici sans le vérifier.
2. Lire ce document, docs/WORKLOG.md, docs/REMAINING_WORK.md, md/AI_CONTINUATION_MASTER_PLAN.md, README.md, docs/CAHIER_DES_CHARGES_FINAL.md, docs/DECISIONS.md et les ADR/documents pertinents.
3. Comparer ces documents avec le code réel, les migrations locales, l'état Supabase et les workflows GitHub Actions.
4. Examiner les commits récents et les changements non documentés depuis le dernier état de suivi.
5. Choisir un seul chantier prioritaire, identifier sa cause racine et ses dépendances.
6. Implémenter le parcours complet, ajouter les tests et exécuter les contrôles ciblés.
7. Exécuter les tests complets, lint/typecheck et builds pertinents.
8. Vérifier l'état réel des migrations distantes avant toute opération Supabase.
9. Mettre à jour ce document et docs/WORKLOG.md dans le même commit significatif.
10. Committer directement sur main, puis vérifier le commit et ses workflows.

Ne pas créer de branche, de workspace fictif, d'organisation artificielle ou de données de production pour contourner un blocage. Ne pas demander à l'utilisateur de répéter des informations déjà présentes dans les documents.

## 3. Règles non négociables

### 3.1 Git et livraison

- Branche main uniquement ; aucun PR/branche de travail.
- Re-fetch avant chaque chantier important et après tout commit externe (Google AI Studio, autre IA ou développeur).
- Ne pas écraser le travail d'un autre contributeur : comparer le HEAD et le diff avant d'écrire.
- Chaque commit doit être cohérent, testé et documenté.
- Une release distribuable doit être une GitHub Release contenant les binaires pertinents, notes de version et checksums SHA-256. Un artefact CI ou un build local ne constitue pas une release.
- Ne jamais déclarer une release publiée sans vérifier son URL et ses assets.

### 3.2 Architecture

- Web/PWA/e-commerce : React + TypeScript + Vite, backend Supabase PostgreSQL/Auth/RLS/Storage/Realtime.
- Windows : Tauri 2 + Rust.
- Android : Capacitor 8 + intégration Google Sign-In native.
- POS local : PostgreSQL local Windows. **SQLite est interdit** dans l'architecture cible.
- Les clients Windows/Android communiquent avec PostgreSQL local uniquement via l'API Rust authentifiée sur le LAN ; aucun accès SQL direct depuis les clients.
- Le site Web/e-commerce reste sur Supabase ; il ne se connecte jamais au PostgreSQL du LAN.
- Supabase Realtime est un mécanisme de notification, pas un protocole de réplication.
- Aucun secret service-role, clé privée ou secret OAuth dans le frontend, les variables VITE_* ou le bundle.
- Aucun jeu de données métier embarqué dans le frontend comme substitut à la persistance.

### 3.3 Intégrité métier et sécurité

- Toute mutation métier critique est autorisée côté serveur par RLS/RBAC, scoped à l'organisation et au dépôt, validée et transactionnelle.
- Toute mutation rejouable doit être idempotente ; une même clé avec un payload différent doit être rejetée.
- Aucun succès affiché avant confirmation durable côté serveur.
- Une synchronisation n'est acquittée qu'après commit durable du destinataire.
- Ventes, paiements, écritures de stock et historiques validés sont immuables ; corriger par opérations compensatoires.
- Pas de last-write-wins pour les montants financiers, paiements ou stocks.
- Les suppressions synchronisées utilisent des tombstones ou un mécanisme empêchant la résurrection.
- Aucun reset de production, écrasement de données, migration destructive ou réparation aveugle de l'historique migrations.
- Ne pas masquer un test défaillant avec des assertions affaiblies, tests désactivés, faux ACK ou commandes de type « ignore error ».
- Ne pas inventer de résultat de test, d'installation physique, de connexion OAuth ou d'opération Supabase.

### 3.4 Performance et interface

- Privilégier les listes paginées/lazy, requêtes limitées, filtres côté serveur et chargement différé.
- Éviter les téléchargements complets de tables et les recalculs globaux à chaque interaction.
- Limiter les re-renders React ; utiliser des sélecteurs et mises à jour ciblées.
- Préserver une interface responsive desktop/tablette/mobile, avec zones de scroll maîtrisées.
- Ne pas remplacer un vrai workflow par des boutons décoratifs ou des mutations locales React.

## 4. État du dépôt au point de passation

Dépôt public : https://github.com/forslog/POS  
Branche par défaut : main  
Dernier HEAD observé : 725c2c5adca759a23b1bfd2e541866ebab5630f3.

Au contrôle précédent de ce HEAD :
- workflow CI : trois jobs de build/validation rapportés réussis ;
- GitHub Pages : déploiement rapporté réussi ;
- build Windows NSIS et APK debug rapportés dans la CI ;
- aucune GitHub Release finale n'a été vérifiée.

Ces résultats doivent être recontrôlés sur le HEAD actuel. Ils ne prouvent pas les tests physiques, OAuth réel, installation Windows vierge, scanner HID, caméra, ni recette métier en environnement réel.

### Documents de suivi existants

- docs/WORKLOG.md : registre historique important, mais son en-tête et plusieurs états sont antérieurs aux derniers commits du 13 décembre.
- docs/REMAINING_WORK.md : backlog détaillé ; vérifier les doublons et les états.
- md/AI_CONTINUATION_MASTER_PLAN.md : décisions, invariants et roadmap détaillés.
- README.md : architecture générale et commandes de développement.

Les documents existants peuvent se contredire. Le code, les migrations, les tests et les workflows actuels priment sur une case cochée ou une ancienne affirmation. Lorsqu'une contradiction est trouvée, la corriger dans les registres avec une preuve et une date.

## 5. Chantiers prioritaires ouverts

Les états ci-dessous sont un point de départ basé sur l'audit du 13 décembre. Ils ne sont pas une certification du HEAD courant. Revalider chaque point avant de le modifier ou de le déclarer clos.

### P0 — Sécurité Owner système, RLS et SECURITY DEFINER

**État : frontière serveur partiellement implémentée ; recette positive réelle et audit global encore ouverts.**

Éléments déjà rapportés :
- helper private.is_system_owner() côté serveur ;
- vérification du claim JWT email, du sub/auth.uid et du compte auth.users confirmé ;
- protections des memberships role=owner et de organizations.owner_uid ;
- ancien bootstrap_organization désactivé ;
- RPC pos_create_organization réservée à l'Owner système ;
- AuthGate distinguant system_owner sans membership artificiel ;
- tests SQL rollback négatifs contre spoofing et auto-promotion ;
- migration 20261212193000_system_owner_security_boundary.sql appliquée selon le registre précédent.

À terminer :
- [ ] Re-fetcher et vérifier migration, fonctions, triggers, grants et tests sur le HEAD courant.
- [ ] Premier login réel du compte Owner système prévu : forslog@gmail.com ; ne pas créer de compte de substitution.
- [ ] Tester l'accès Owner à plusieurs organisations sans membership synthétique.
- [ ] Tester que les propriétaires d'organisations clientes restent inchangés.
- [ ] Terminer l'audit sémantique des 199 policies, en particulier les 14 sans référence textuelle aux helpers habituels.
- [ ] Inventorier toutes les fonctions SECURITY DEFINER, leur search_path, leurs validations, tables touchées et grants EXECUTE.
- [ ] Examiner les deux RPC publiques storefront accessibles à anon.
- [ ] Auditer les 8 alertes auth_rls_initplan, les 5 tables RLS sans policy et la policy keepalive_anon_all sans casser un contrat légitime.
- [ ] Auditer Storage, Realtime et les accès cross-tenant.
- [ ] Activer la protection contre les mots de passe compromis si applicable au parcours d'authentification.
- [ ] Vérifier qu'aucune adresse Owner ni aucun secret n'est exposé dans le bundle frontend.
- [ ] Ajouter des tests positifs/négatifs automatisés et une matrice d'accès multi-organisation.

Ne pas toucher aux memberships propriétaires existants connacri@gmail.com et la3youne.oran@gmail.com sans nécessité démontrée.

Critère de clôture : tests SQL/API positifs et négatifs, JWT réel Owner, accès multi-organisation prouvé, aucun cross-tenant, grants minimaux, CI verte.

### P1 — Populate et catalogue e-commerce

**État : code Populate avancé ; validation persistante end-to-end encore ouverte.**

Décision utilisateur :
- Les produits Populate sont considérés comme de vrais articles de test pour les essais réels du site, car le site e-commerce n'est pas encore publié.
- Les données créées par Populate doivent porter un marqueur demo permettant leur identification et leur nettoyage ultérieur.
- Le générateur doit être autonome ; ne pas dépendre d'Energical ou MBB.
- Les anciens scrapers/imports ne doivent pas être requis pour le fonctionnement normal du POS.
- Le nettoyage ne doit jamais supprimer des données métier réelles ni réécrire le ledger immuable.

Éléments rapportés comme implémentés dans les derniers commits :
- bouton Backoffice Populate ;
- presets Petit, Standard et Complet ;
- génération de catégories, marques, produits, clients, fournisseurs, achats, réceptions et données de stock ;
- transaction et idempotence ;
- marquage des lots demo et nettoyage ciblé ;
- protections empêchant le nettoyage d'objets référencés par des opérations réelles ;
- tests SQL rollback ;
- parcours de checkout de démonstration isolé et optionnel ;
- documentation et tests complémentaires.

Commits repères à recontrôler :
- 7afc02585a3de33ddfc61d23fcb07a19cc89cf65 — checkout de démonstration isolé ;
- 3e3ed098c8de3be89a7219400c7af756b37d491b — intégration storefront ;
- 725c2c5adca759a23b1bfd2e541866ebab5630f3 — derniers tests Populate connus.

À terminer :
- [ ] Vérifier le code exact du générateur, le scope organisation/magasin, les RPC et le marquage demo.
- [ ] Exécuter une génération persistante dans une organisation de test explicitement prévue, sans inventer d'organisation ni toucher aux données réelles.
- [ ] Vérifier sur le site public que les produits apparaissent réellement.
- [ ] Vérifier images, nom, description, prix, catégories, statut de publication et disponibilité.
- [ ] Vérifier stock disponible, commandes en cours et quantités achetées selon les règles métier du storefront.
- [ ] Vérifier que les produits demo ne sont pas exposés publiquement si la règle is_demo=true les exclut ; définir explicitement le mode de recette contrôlé permettant de tester la vitrine sans les rendre publics par erreur.
- [ ] Vérifier le panier et le checkout de démonstration uniquement lorsque le mode de test est activé.
- [ ] Vérifier que les commandes apparaissent dans le Backoffice et que leurs transitions sont cohérentes.
- [ ] Vérifier achats, réceptions, mouvements et soldes stock.
- [ ] Exécuter plusieurs lots successifs et vérifier idempotence et absence de doublons.
- [ ] Tester nettoyage d'un lot non utilisé.
- [ ] Tester le refus de nettoyage d'un produit/lot déjà référencé par une vente, un mouvement immuable ou une commande protégée.
- [ ] Tester les presets depuis l'interface réelle, pas uniquement par SQL.
- [ ] Documenter les preuves et la procédure de nettoyage.

Attention : un test SQL rollback-only prouve une logique transactionnelle, pas la persistance durable d'un lot. La recette n'est terminée que lorsque les données sont conservées et vérifiées dans l'interface et dans les tables concernées.

Critère de clôture : Populate persistant, visible dans le parcours de test autorisé, cohérent sur toutes les entités, nettoyable sans perte, tests et CI verts.

### P1 — Modules métier et persistance serveur

**État : plusieurs écrans et modèles existent ; vérifier que chaque action est réellement persistée.**

Pour chaque module, suivre le flux UI → validation domaine → repository → RPC/API transactionnelle → RLS/RBAC → audit → tests.

À auditer et terminer :
- [ ] Fournisseurs : CRUD, contacts, statut, permissions.
- [ ] Achats : création, validation, annulation contrôlée, historique.
- [ ] Réceptions : réception partielle et complète, écarts, mouvements stock.
- [ ] Retours fournisseurs et avoirs.
- [ ] Clients : coordonnées, adresses, historique et confidentialité.
- [ ] Commandes Web : création, acceptation, préparation, annulation, livraison.
- [ ] Livraison : zones, frais, affectation, transitions et preuve de livraison.
- [ ] COD : encaissement, rapprochement, écarts et audit.
- [ ] Membres : invitations, rôles, suspension et révocation.
- [ ] Boutique : configuration persistante et publication.
- [ ] Zones de livraison et règles de frais.
- [ ] Contrôler les handlers qui modifient seulement l'état React ou affichent un succès avant la réponse serveur.

Critère de clôture de chaque module : tests CRUD, autorisations, validation, erreurs réseau, idempotence, concurrence et persistance après refresh/reconnexion.

### P1 — Caisse, multi-paniers et scanner

**État : parcours caisse intégré en partie ; recette complète ouverte.**

Demandes utilisateur :
- interface caisse desktop avec paniers en cours/suspendus/payés ;
- zone centrale catalogue et scanner ;
- ticket et encaissement visibles ;
- changement de panier sans mélange des lignes ;
- focus scanner prévisible ;
- comportement responsive.

À terminer :
- [ ] Vérifier la disposition multi-paniers demandée et l'alignement visuel desktop/tablette/mobile.
- [ ] Tester création, sélection, suspension, reprise, paiement et historique des paniers.
- [ ] Tester isolation des paniers par caissier/poste.
- [ ] Autosave et reprise après refresh, crash, fermeture et perte réseau.
- [ ] Concurrence de deux caissiers sur le même panier.
- [ ] Sérialisation des écritures et gestion des versions/idempotence.
- [ ] Scanner HID Enter/Tab, buffer, timing inter-caractères, codes longs et caractères spéciaux.
- [ ] Empêcher les doubles scans accidentels sans bloquer deux scans légitimes successifs.
- [ ] Préserver le focus après ajout, suppression, quantité, remise, dialogue et paiement ; ne pas voler le focus d'un champ métier.
- [ ] Tester produits inconnus, inactifs, ambigus ou hors scope.
- [ ] Tester TVA, remises, arrondis, quantités décimales et total avant paiement.
- [ ] Recette sur scanner USB/Bluetooth et appareils physiques lorsque disponibles.

Critère de clôture : aucune perte/duplication de panier ou vente, calculs exacts, tests de concurrence/reprise et recette responsive.

### P1 — TVA, inventaire, ledger et rentabilité

**État : plusieurs RPC, migrations et interfaces ont été rapportées comme présentes ; recette exhaustive à terminer.**

TVA :
- [ ] Vérifier héritage organisation > catégorie > article et distinction NULL/héritage versus 0/exonération.
- [ ] Vérifier droits Owner/Admin/Manager/Cashier.
- [ ] Tester taux limites, arrondis, quantités décimales, remises et concurrence.
- [ ] Vérifier snapshots TVA des ventes historiques immuables.
- [ ] Valider les règles fiscales applicables en Algérie avec une source compétente avant de revendiquer une conformité légale.

Inventaire :
- [ ] Vérifier start/count/finalize/adjust et toutes les transitions de comptage.
- [ ] Tester comptage partiel, variantes et dépôts.
- [ ] Tester concurrence vente/réception/comptage.
- [ ] Reconstituer et comparer stock_balances depuis stock_movements sans écraser le ledger.
- [ ] Ajouter un rapport d'inventaire auditable.
- [ ] Définir méthode de valorisation et coûts.
- [ ] Concevoir la clôture annuelle sans modifier les opérations historiques.
- [ ] Tests rollback et tests d'intégration sur base isolée.

Rentabilité :
- [ ] Vérifier stock disponible et commandes en cours séparément.
- [ ] Vérifier fréquence de commandes POS + commandes Web valides distinctes.
- [ ] Vérifier unités achetées, CA HT, COGS et bénéfice uniquement après vente/livraison confirmée.
- [ ] Ne jamais inventer un coût d'achat ou appliquer une marge forfaitaire.
- [ ] Exclure les articles sans coût réel des bénéfices calculés et recommandations de rentabilité.
- [ ] Vérifier allocation déterministe des remises et snapshots.
- [ ] Vérifier recommandations Urgent/Prioritaire/Croissance et raccourcis vers le réapprovisionnement.

### P1 — PostgreSQL local Windows et API Rust LAN

**État : architecture documentée, livraison opérationnelle non prouvée.**

À réaliser :
- [ ] Service PostgreSQL local Windows installé et supervisé.
- [ ] Initialisation sécurisée et migrations automatiques contrôlées.
- [ ] Service Rust superviseur.
- [ ] API Axum LAN authentifiée.
- [ ] Identité et enrôlement des appareils.
- [ ] Secrets protégés via DPAPI ou mécanisme OS adapté.
- [ ] Sauvegarde, restauration et vérification d'intégrité.
- [ ] Mise à jour de schéma avec compatibilité et rollback.
- [ ] Client Windows Tauri connecté au service.
- [ ] Client Android connecté au service.
- [ ] Installation et mise à jour sur Windows vierge.
- [ ] Tests sans Internet, redémarrage, crash et disque plein.

Ne pas confondre le build Tauri/NSIS avec la présence d'un moteur PostgreSQL local fonctionnel.

### P1 — Multipostes LAN et synchronisation Supabase

**État : protocole et exigences documentés ; réplication complète non démontrée.**

Exigences :
- fonctionnement monoposte par défaut ;
- activation multiposte lorsque plusieurs postes rejoignent le LAN ;
- poste hôte/autorité unique, vérifiable ;
- enrôlement sécurisé d'un nouveau poste ;
- le poste déjà authentifié affiche un PIN à 10 chiffres ; le nouveau poste le saisit pour rejoindre le cluster ;
- état de connexion/synchronisation visible ;
- réplication locale prioritaire, puis synchronisation Supabase ;
- reprise après coupure LAN/Internet sans perte.

À réaliser :
- [ ] Identité persistante cluster/poste.
- [ ] PIN à usage contrôlé, expiration, rate limit et liaison au cluster.
- [ ] Découverte mDNS/DNS-SD.
- [ ] Autorité exclusive via lease, epoch et fencing.
- [ ] Détection split-brain et transfert d'autorité.
- [ ] Outbox transactionnelle et inbox idempotente.
- [ ] ACK uniquement après commit durable.
- [ ] Tombstones et prévention de résurrection.
- [ ] Conflits métier explicites, sans last-write-wins sur ventes/stock/paiements.
- [ ] Réplication Supabase et notifications Realtime.
- [ ] Reprise après crash, reconnexion, doublon, retard et changement d'autorité.
- [ ] Tests multi-processus et multi-machines.

Ne jamais annoncer une synchronisation réussie si seul un événement Realtime a été reçu.

### P1/P2 — Migrations, sauvegardes, OAuth et packaging

Migrations :
- [ ] Refaire l'inventaire local/distants.
- [ ] Expliquer les versions manquantes, doublons, migrations appliquées hors Git et divergences.
- [ ] Construire une base de test vierge reproductible.
- [ ] Ajouter contrôle CI du contrat migrations/types.
- [ ] Ne jamais reset la production ni falsifier supabase_migrations.schema_migrations.

Sauvegardes :
- [ ] Définir rétention, chiffrement, accès et RPO/RTO.
- [ ] Tester une restauration réelle dans un environnement isolé.
- [ ] Vérifier données, contraintes, séquences, fonctions, policies et volumes.

OAuth :
- [ ] Google Sign-In Windows et Android réel.
- [ ] SHA-1 debug/release, Redirect URIs et configuration Supabase.
- [ ] Refresh/expiration et révocation.
- [ ] Tests de rôles et comptes customer/staff.

Packaging :
- [ ] Installation Windows vierge, upgrade, désinstallation et conservation des données.
- [ ] APK Android sur appareil réel.
- [ ] Scanner, caméra, réseau et permissions.
- [ ] GitHub Release avec EXE/NSIS, APK/AAB selon pipeline, notes et SHA-256.

### P2 — Fusion d'organisations, notifications et WhatsApp

Fusion :
- [ ] La prévisualisation existe selon l'audit, mais la fusion réelle n'est pas implémentée (can_merge=false).
- [ ] Construire mapping des IDs et relations.
- [ ] Traiter contraintes uniques, historiques, stocks, commandes, références externes et outbox.
- [ ] Exécuter la fusion dans une transaction ou un protocole de migration atomique vérifiable.
- [ ] Conserver audit et possibilité de reprise.
- [ ] Tests complets sur copie isolée.

Notifications :
- [ ] Alertes stock bas/rupture persistantes.
- [ ] Realtime et préférences par utilisateur.
- [ ] Destinataires et permissions.
- [ ] Historique, acquittement et retry.

WhatsApp :
- [ ] Choisir une API officielle et documenter coûts/contraintes.
- [ ] File d'envoi, idempotence, retry, journalisation et opt-in.
- [ ] Ne pas simuler un envoi si le fournisseur n'a pas confirmé.

## 6. Règles e-commerce et données produit à préserver

La vitrine publique doit utiliser la RPC et les règles serveur. Vérifier dans le code actuel, ne pas recopier aveuglément :

- Les produits is_demo=true, inactifs ou non publiés ne sont pas visibles publiquement, sauf mode de recette explicitement isolé et autorisé.
- La frontière anon ne doit jamais exposer données personnelles, coût d'achat, marges internes ou données privées.
- Stock disponible, commandes en cours et quantités achetées sont des métriques distinctes.
- Les commandes ouvertes ne sont pas des ventes réalisées.
- Les commandes annulées/rejetées sont exclues des ventes et bénéfices.
- Les ventes POS et commandes Web livrées ne doivent pas être comptées deux fois.
- Le bénéfice n'est calculé que lorsque le coût d'achat réel est connu.
- Aucun prix, coût, stock ou marge ne doit être inventé pour remplir un dashboard.

Références de code citées dans les anciens documents : PublicStorefrontPage, StorefrontView, RPC pos_get_public_storefront, BackofficeView et src/domain/reports.ts. Rechercher leurs emplacements réels sur HEAD avant modification.

## 7. Première séquence de travail recommandée

Ne pas essayer de développer simultanément tous les chantiers. Reprendre dans cet ordre, en réévaluant le risque après l'audit du HEAD :

1. Re-fetch main, relever le SHA exact, les workflows et les commits récents.
2. Réconcilier les documents de suivi : ce fichier, docs/WORKLOG.md, docs/REMAINING_WORK.md et md/AI_CONTINUATION_MASTER_PLAN.md.
3. Poursuivre Populate : recette persistante end-to-end et visibilité storefront contrôlée. C'est la demande la plus récente de l'utilisateur.
4. Terminer le P0 sécurité Owner/RLS/SECURITY DEFINER, sans modifier les identités/memberships clients existants.
5. Reprendre les modules métier en commençant par les flux nécessaires à la vente et à la gestion du stock.
6. Terminer caisse multi-paniers et inventaire.
7. Construire le runtime PostgreSQL local/Rust, puis le protocole multiposte/synchronisation.
8. Terminer les tests physiques, OAuth, packaging et release.
9. Traiter fusion, notifications et WhatsApp.

Pour chaque étape, faire un commit autonome sur main et mettre à jour les preuves.

## 8. Format obligatoire de mise à jour du registre

Pour chaque chantier, documenter :

- **État** : NOT_STARTED / IN_PROGRESS / BLOCKED_EXTERNAL / IMPLEMENTED_UNVERIFIED / TESTED / DONE.
- **Périmètre** : fichiers, migrations, RPC, écrans et modules concernés.
- **Cause racine** : problème constaté, pas seulement symptôme.
- **Changements** : description concise des corrections.
- **Tests** : commandes exactes, résultats, nombre de tests et environnement.
- **Base distante** : migration appliquée ou non, méthode de vérification, aucun secret.
- **CI** : URL du run et état pour le SHA exact.
- **Recette externe** : appareil/compte requis, procédure et résultat ; sinon BLOCKED_EXTERNAL.
- **Commit** : SHA et URL.
- **Risques restants**.
- **Prochaine action unique**.

Ne coche une tâche que si son critère de sortie est démontré. Les tests rollback ne prouvent pas la persistance durable. Les builds ne prouvent pas les opérations métier. Une CI verte ne prouve pas la recette physique.

## 9. Rapport de fin de session pour l'utilisateur

À chaque session, produire un compte rendu concis en français :
1. ce qui a été réellement modifié ;
2. les commits créés sur main ;
3. les tests exécutés et résultats ;
4. l'état des workflows ;
5. les tâches terminées avec preuves ;
6. les tâches encore ouvertes et les blocages externes ;
7. la prochaine action exécutée ou à exécuter.

Ne pas dire « tout est terminé » tant que tous les critères de sortie correspondants ne sont pas prouvés.

---
Fin du dossier de passation. Toute IA qui reprend doit commencer par re-fetcher main et vérifier les faits avant d'agir.
