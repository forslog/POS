# POS — Architecture et décisions historiques

> Ce document conserve le contexte d'architecture, les décisions métier et l'historique des audits antérieurs. Il n'est plus un registre de suivi actif.

**État courant, chantiers ouverts, tâches non exécutées et preuves :** [docs/WORKLOG.md](../docs/WORKLOG.md)

**Procédure de reprise pour les IA :** [md/AI_HANDOFF_POS.md](AI_HANDOFF_POS.md)

Les états et métriques présents dans l'ancien contenu ci-dessous sont des instantanés datés du 13 décembre 2026. Ils ne doivent pas être considérés comme l'état actuel sans vérification du code, des migrations, de Supabase et de la CI sur main.

## Règle de gouvernance documentaire

- Le suivi actif est exclusivement dans docs/WORKLOG.md.
- Les décisions architecturales durables sont conservées ici ; toute nouvelle décision doit être répercutée dans le registre central.
- Ne plus ajouter de backlog, cases à cocher ou statuts concurrents dans ce document.
- Re-fetch main et vérifier les faits avant de reprendre un chantier.

---

## Archive de l'ancien plan directeur

# POS — Dossier de reprise et plan d'exécution pour agent IA

> **Document de passation opérationnelle et source de vérité inter-IA.** Toute IA ou agent de code doit lire ce fichier avant toute modification, relire `docs/REMAINING_WORK.md` et les dernières entrées de `docs/WORKLOG.md`, puis y consigner ses décisions, règles métier, preuves et blocages. Ne jamais dépendre uniquement de l'historique de conversation ou d'une mémoire externe.
>
> L'agent qui reprend ce dépôt doit poursuivre les chantiers ouverts jusqu'à leur validation réelle, et non se limiter à proposer des plans ou à modifier la documentation.
>
> Dernière mise à jour de cette passation : 2026-12-13. Les états et métriques ci-dessous sont un instantané d'audit ; ils doivent être revalidés sur le HEAD courant avant toute décision.

## 1. Mission de l'agent

Tu interviens sur le dépôt **`forslog/POS`**. Ta mission est de :

1. Reprendre l'état réel du dépôt et de Supabase.
2. Identifier les tâches ouvertes, non exécutées, partiellement exécutées, bloquées ou non vérifiées.
3. Exécuter les chantiers un par un, dans l'ordre des dépendances et des risques.
4. Corriger les causes racines, pas seulement les symptômes.
5. Exécuter les tests adaptés et obtenir des preuves reproductibles.
6. Mettre à jour le registre de travaux avec les résultats, les commits, les tests et les blocages.
7. Continuer automatiquement avec le chantier suivant tant qu'une action sûre et réalisable est disponible.

**Ne demande pas une confirmation pour chaque opération courante.** En revanche, ne réalise aucune opération destructive, aucune migration risquant des données, aucune modification de secrets ou de configuration de production à risque sans sauvegarde, plan de retour arrière et autorisation explicite si nécessaire.

## 2. Règles impératives

- Travailler exclusivement sur **`main`**. Ne pas créer de branche ni de PR, sauf instruction explicite ultérieure.
- Toujours récupérer le HEAD courant avant d'intervenir. Ne jamais supposer que le SHA de l'audit est encore le HEAD.
- Ne pas écraser les commits récents ou le travail d'un autre agent.
- Ne jamais inventer un résultat de test, un état de CI, une migration appliquée, une release ou une fonctionnalité.
- Ne jamais déclarer un chantier terminé sur la seule base d'une interface, d'un type TypeScript, d'une migration présente ou d'une documentation.
- Préserver strictement les données existantes. Pas de `db reset`, suppression de données, truncate, réécriture de l'historique ou migration destructive non justifiée.
- Ne pas ajouter de données fictives dans les organisations ou boutiques de production. Les fixtures de test doivent rester isolées dans les environnements de test.
- Ne pas introduire Firebase. L'authentification retenue est Google Sign-In ; le backend distant est Supabase/PostgreSQL.
- Respecter la séparation des identités : **client e-commerce** et **personnel de l'établissement** sont deux catégories d'accès différentes.
- Maintenir l'alignement entre UI, logique métier, API/RPC, PostgreSQL, RLS/RBAC, types et tests.
- Optimiser les performances sans sacrifier la cohérence : pagination/virtualisation des longues listes, chargement différé, requêtes ciblées, abonnements Realtime nettoyés et mises à jour UI minimales.
- Pour chaque mutation, afficher un succès uniquement après confirmation durable du backend ou du stockage local faisant autorité.
- Pour la synchronisation, ne jamais envoyer un ACK avant commit durable.
- Ne jamais supprimer un index simplement parce que l'Advisor le marque inutilisé : vérifier les plans, les charges et les contraintes.
- Ne pas neutraliser une alerte de sécurité sans démontrer pourquoi elle est un faux positif ou une exposition voulue et correctement bornée.

## 3. Démarrage obligatoire à chaque reprise

### 3.1 État GitHub

1. Lire `main`, son SHA courant et les commits récents.
2. Examiner les fichiers de suivi, notamment :
   - `docs/REMAINING_WORK.md`
   - `docs/WORKLOG.md`
   - `README.md`
   - les décisions d'architecture et contrats de données existants.
3. Examiner les workflows CI, leurs derniers runs, les jobs et les logs des jobs en échec.
4. Examiner les releases et artefacts ; distinguer un artefact CI d'une véritable GitHub Release.
5. Vérifier les migrations locales, les scripts de test, les tests et les fichiers de configuration.
6. Vérifier les changements non encore consignés dans le registre.

### 3.2 État Supabase distant

Le projet observé lors de l'audit était `mevzxtxsctuxmogywwyw`, région `eu-west-1`. Vérifier qu'il s'agit toujours du bon projet avant toute opération.

Effectuer des contrôles en lecture seule en premier :
- version PostgreSQL ;
- tables, colonnes, contraintes, index, fonctions et triggers ;
- politiques RLS et privilèges effectifs ;
- migrations distantes ;
- publications Realtime ;
- buckets et policies Storage ;
- advisors sécurité, performance et santé ;
- état des données métier, avec des agrégats non sensibles.

Ne jamais exposer de tokens, mots de passe, clés privées, données personnelles ou contenus de commandes dans les logs ou le document de suivi.

### 3.3 Réconciliation des écarts

L'audit du 2026-12-13 mentionnait 62 migrations distantes, dont la dernière était `20261213001257_optimize_rls_identity_lookups`. Il signalait aussi un écart historique entre les fichiers SQL locaux et les migrations distantes.

**Ces chiffres sont un constat daté, pas une vérité permanente.** Recompter les migrations locales et distantes sur l'état courant. Comparer précisément les versions, noms et checksums disponibles. Ne pas créer de migrations factices pour faire correspondre les compteurs.

## 4. Contexte produit et architecture cible

### 4.1 Catégories d'utilisateurs

Deux domaines d'accès indépendants doivent être maintenus :

**Client e-commerce**
- Accès au site e-commerce public et à son espace client.
- Accès uniquement à ses propres données client, adresses, paniers et commandes.
- Aucun accès aux écrans POS/backoffice ni aux données internes d'un établissement par défaut.

**Personnel de l'établissement**
- Accès au POS et au backoffice selon ses rôles et permissions.
- Périmètre limité à l'organisation et, lorsque le modèle le prévoit, au magasin/établissement autorisé.
- Les rôles internes ne doivent pas être attribués par auto-inscription publique.

Un même individu peut éventuellement cumuler les deux catégories, mais les droits doivent être accordés et vérifiés séparément. Ne pas déduire un rôle staff d'un simple compte client ou d'une adresse e-mail.

### 4.2 Cible technique documentée

- Backend cloud : Supabase / PostgreSQL.
- Authentification : Google Sign-In ; pas de Firebase.
- Application Windows : Tauri 2 + Rust.
- Application Android : Capacitor 8 avec authentification Google native.
- Cible POS local : PostgreSQL local + service Rust/API LAN.
- Synchronisation future : outbox transactionnelle, idempotence, autorité/lease et réplication contrôlée vers Supabase.
- Pas de SQLite dans la cible d'architecture retenue.
- Les choix exacts doivent être confirmés dans le code et les ADR actuels avant de changer une dépendance structurante.

### 4.3 Invariants de données

- Toute mutation métier critique est atomique.
- Les clés d'idempotence sont liées à une empreinte du payload ; une réutilisation avec payload différent doit être rejetée.
- Les ventes et écritures comptables/stock validées conservent leur historique ; corriger par des opérations compensatoires plutôt que réécrire le passé.
- Les snapshots historiques (prix, TVA, libellés nécessaires) restent immuables après validation.
- Les suppressions synchronisées utilisent des tombstones ou mécanismes équivalents, jamais une suppression silencieuse qui permet la résurrection d'une donnée.
- Le scope organisation/magasin/utilisateur est vérifié côté serveur, même si l'UI masque les actions.
- La restauration d'une sauvegarde doit être testée, pas seulement la création de l'archive.

### 4.4 Règles métier obligatoires — E-commerce, Stock & Rentabilité

**Toute IA intervenant sur ce dépôt DOIT préserver et maintenir les règles métier suivantes (non négociables) :**

1. **Transparence produit sur le site e-commerce (`PublicStorefrontPage`, `StorefrontView`, RPC `pos_get_public_storefront`) :**
   - Chaque fiche article publique et modale détail DOIT afficher :
     - **Stock disponible** (`available_stock` / `stock_by_store` sur le dépôt actif), avec blocage du bouton d'ajout au panier et plafonnement de quantité si l'article suit le stock (`track_stock = true` et `allow_negative_stock = false`) et atteint `0` ou le maximum en stock.
     - **Commandes en cours** (`active_order_qty`) : somme des quantités des commandes web en cours de traitement (`status IN ('placed','accepted','preparing','ready_for_dispatch')` et `delivery_status NOT IN ('delivered','returned_to_store')`).
     - **Quantité achetée** (`purchased_qty`) : somme des lignes de ventes POS finalisées (`sales.status = 'completed'`) + commandes web livrées (`status = 'delivered'` ou `delivery_status = 'delivered'`), **sans double comptage** des commandes en cours et en excluant toujours les commandes annulées (`status = 'cancelled'`).
   - **Frontière sécurité `anon` :** la RPC `pos_get_public_storefront(p_slug)` ne doit JAMAIS exposer de données personnelles (`customer_*`), ni de coûts d'achat (`cost_price_minor`), ni de marges internes — uniquement des compteurs numériques agrégés non sensibles par produit public actif non démo.
   - Les produits `is_demo=true`, inactifs ou non publiés ne doivent jamais apparaître sur la vitrine publique.
   - Les commandes en cours et les achats finalisés sont deux métriques distinctes : une commande en cours ne doit jamais être additionnée aux unités achetées.

2. **Pilotage rentabilité & recommandations au Tableau de bord Backoffice (`BackofficeView`, `src/domain/reports.ts`) :**
   - Le tableau de bord (`tab === 'dashboard'`) DOIT afficher pour chaque article :
     - le stock disponible et les unités en commandes web en cours ;
     - la **fréquence de commandes** (nombre de tickets POS + commandes web valides distincts contenant l'article) ;
     - la **quantité totale achetée** et le **chiffre d'affaires HT** (avec allocation proportionnelle déterministe des remises ticket POS) ;
     - le **bénéfice brut estimé** (DZD et taux de marge `%`).
   - La **fréquence** compte les tickets POS finalisés et les commandes web valides distinctes contenant l'article ; exclure les brouillons, annulations et rejets.
   - Les **unités achetées, CA, COGS et bénéfices web** ne sont comptabilisés qu'après livraison/achèvement confirmé. Les commandes ouvertes contribuent à la fréquence et restent visibles séparément dans `activeOrderUnits`, mais ne deviennent pas des ventes ou bénéfices réalisés.
   - Le bénéfice n'est calculable que si le coût d'achat réel (`cost_price_minor > 0`) est renseigné. **Ne jamais inventer un coût ni appliquer une marge forfaitaire de 70 %**. Signaler « coût d'achat manquant », exclure ces articles du total de bénéfice calculé et des recommandations de rentabilité jusqu'à correction du coût.
   - Il DOIT calculer et afficher les **recommandations d'augmentation prioritaires** (`Urgent`, `Prioritaire`, `Croissance`) ciblant les articles **à forte demande et fort bénéfice connu** (`increase_stock` en cas de rupture ou tension par rapport à la vélocité, `scale_winner` pour les vedettes rentables, `optimize_margin` pour les articles à forte rotation mais marge faible `< 15 %`).
   - Chaque recommandation de réapprovisionnement DOIT proposer un raccourci opérationnel pré-remplissant le produit et la quantité recommandée dans `Catalogue & Stock` (`tab === 'catalog'`).
   - Les métadonnées statiques suivent la discipline design sobre : chiffres tabulaires (`font-mono-tabular`), séparateurs typographiques `·`, sans badges/pilules décoratifs.

## 5. Priorités d'exécution

Les priorités sont des dépendances de travail. Réévaluer leur ordre si l'audit du HEAD courant révèle un risque plus urgent.

### 5 bis. Suggestions d'évolutions métier prioritaires (Roadmap recommandée)

Les évolutions suivantes étendent directement les règles de la section 4.4 pour la gestion quotidienne et la rentabilité :

1. **Seuils dynamiques basés sur la vélocité réelle** : remplacer le seuil statique d'alerte `<= 5` par un calcul de jours de couverture restants (ventes moyennes sur 7 j / 30 j et délai de réapprovisionnement par fournisseur).
2. **Conversion recommandation → Bon de commande fournisseur en 1 clic** : une fois les RPC fournisseurs/achats (`P1.6`) raccordées, pré-remplir un brouillon de `PurchaseOrder` directement depuis une recommandation du tableau de bord.
3. **Équilibrage de stock inter-dépôts / multi-magasins** : suggérer des transferts internes entre dépôts d'une même organisation lorsqu'un point de vente est en rupture sur un article fort bénéfice excédentaire ailleurs.
4. **Détection d'érosion de marge à la réception** : comparer le dernier coût fournisseur saisi lors d'une réception marchandise au `cost_price_minor` actuel et alerter si la marge nette passe sous le seuil cible de la catégorie.
5. **Analyse trésorerie dormante vs rotation rapide** : identifier les références immobilisant le plus de trésorerie (`stock * cost_price_minor`) sans vente sur 60 jours afin de financer le réapprovisionnement des articles stars.
6. **Liste d'attente client & alerte retour en stock e-commerce** : sur la vitrine publique, permettre aux clients connectés de demander une notification lors du réassort d'un article en rupture.
7. **Tarification dégressive Pro / Artisan (B2B plomberie & quincaillerie)** : paliers de remise par quantité configurables et vérifiés côté serveur (sans dégrader le snapshot historique POS/Web).

### P0 — Identité, autorisations et sécurité

#### P0.1 Owner système

Travail déjà décrit comme partiellement réalisé dans le registre :
- protection serveur de l'Owner système ;
- restrictions sur l'auto-attribution du rôle Owner ;
- protections des propriétaires d'organisations ;
- routage spécifique AuthGate.

À terminer et prouver :
- [ ] connexion réelle du compte Owner système ;
- [ ] vérification de l'identité Auth et du mécanisme d'identification Owner ;
- [ ] tests positifs et négatifs du parcours Owner ;
- [ ] tests d'accès à l'organisation unique et aux boutiques autorisées, de refus cross-boutique et de refus cross-tenant ;
- [ ] tests de changement, révocation et perte de privilèges ;
- [ ] vérifier qu'aucun utilisateur ne peut se promouvoir Owner par API, RPC, client modifié ou appel direct.

Critère de clôture : matrice de tests SQL/API automatisée, résultats positifs et négatifs, aucune élévation de privilège non autorisée.

#### P0.2 Séparation customer / staff

- [ ] Cartographier les tables, claims, rôles, memberships, customers et routes.
- [ ] Tester un compte customer uniquement.
- [ ] Tester un compte staff uniquement.
- [ ] Tester un compte ayant les deux catégories, si ce cas est autorisé.
- [ ] Tester l'accès direct aux RPC et endpoints, pas seulement la navigation UI.
- [ ] Vérifier les opérations de changement de rôle et d'adhésion.
- [ ] Vérifier l'isolation entre organisations et magasins.

Critère de clôture : matrice RBAC/RLS validée côté serveur et tests de non-régression.

#### P0.3 RLS, RPC et SECURITY DEFINER

Instantané Advisor du 2026-12-13 :
- 2 alertes WARN sur les RPC publiques storefront en SECURITY DEFINER ;
- 37 alertes WARN sur des fonctions SECURITY DEFINER accessibles à authenticated ;
- 8 alertes WARN de type `auth_rls_initplan` ;
- 5 tables avec RLS activé sans policy ;
- 126 index signalés INFO comme inutilisés ;
- protection des mots de passe compromis signalée.

Actions :
- [ ] Inventorier les fonctions SECURITY DEFINER et leurs privilèges EXECUTE réels.
- [ ] Pour chaque fonction, vérifier `search_path`, validation de l'identité, organisation, paramètres, tables touchées et escalade possible.
- [ ] Retirer EXECUTE aux rôles qui n'en ont pas besoin ; ne pas casser les RPC légitimes.
- [ ] Auditer explicitement les deux RPC storefront accessibles à anon et documenter leur exposition publique minimale.
- [ ] Corriger les 8 policies initplan en évaluant `(select auth.uid())`, `(select auth.jwt())` ou la forme appropriée, après vérification de la sémantique.
- [ ] Auditer les cinq tables sans policy et les privilèges SQL effectifs. Une table technique sans policy peut être intentionnelle si aucun rôle client ne peut la lire/écrire.
- [ ] Examiner les 14 policies mentionnées par le précédent audit comme n'utilisant pas les helpers habituels ; ce n'est pas une preuve de vulnérabilité, examiner leur logique réelle.
- [ ] Vérifier Storage et Realtime pour l'isolation inter-organisation.
- [ ] Configurer la protection des mots de passe compromis si elle est pertinente au parcours d'authentification utilisé.
- [ ] Ne supprimer aucun index sur la seule base de l'Advisor.

Critère de clôture : rapport par fonction/policy, tests d'accès anon/authenticated, tests cross-tenant, advisors recontrôlés et aucune alerte critique inexpliquée.

### P1 — Cohérence et reproductibilité PostgreSQL

#### P1.1 Historique des migrations

- [ ] Comparer tous les fichiers de migrations locaux avec les versions distantes.
- [ ] Identifier les versions manquantes, divergentes, dupliquées ou appliquées hors migration.
- [ ] Récupérer les sources historiques fiables depuis Git, sauvegardes ou environnements de référence.
- [ ] Si une source est irrécupérable, établir une baseline documentée et vérifiable sans falsifier l'historique.
- [ ] Vérifier le schéma résultant sur une base temporaire propre.
- [ ] Exécuter les tests d'isolation SQL et les migrations dans un environnement non production.
- [ ] Régénérer les types DB et vérifier les contrats API.
- [ ] Ajouter un contrôle CI empêchant les dérives non documentées.

**Interdictions :** pas de reset de production, pas de réparation aveugle de `schema_migrations`, pas de migration vide de compensation, pas de push non contrôlé.

Critère de clôture : une base vierge de test peut être construite de façon reproductible et son schéma correspond au schéma attendu ; l'historique distant est expliqué.

#### P1.2 Sauvegarde et restauration

- [ ] Définir la politique de sauvegarde cloud et locale.
- [ ] Vérifier rétention, chiffrement et contrôle d'accès.
- [ ] Automatiser un test de restauration dans un environnement isolé.
- [ ] Vérifier les volumes, séquences, contraintes, fonctions, policies et données restaurées.
- [ ] Documenter RPO/RTO réellement mesurés.

Critère de clôture : restauration réussie et preuve datée, sans modification de la production.

### P1 — Modules métier

Pour chaque module, auditer l'UI, les hooks, les repositories, RPC/API, policies, types, validations, tests et états d'erreur. Détecter les handlers qui simulent une mutation ou conservent seulement l'état React.

#### P1.3 Caisse et multi-paniers

Déjà décrits comme présents : brouillons persistants, idempotence, contrôle de version et conversion atomique en vente.

À vérifier/terminer :
- [ ] autosave à chaque mutation utile ;
- [ ] reprise après crash, refresh, fermeture et perte réseau ;
- [ ] file d'écriture durable et sérialisée ;
- [ ] concurrence de plusieurs caissiers ;
- [ ] double soumission et rejeu après timeout ;
- [ ] séparation des paniers par caissier/poste ;
- [ ] scanner HID USB/Bluetooth, Enter/Tab et codes rapides ;
- [ ] prévention des doubles scans accidentels sans supprimer deux scans légitimes ;
- [ ] tests responsive Android/Windows.

Critère de clôture : tests de concurrence et de reprise démontrant qu'aucun panier ni ticket n'est perdu ou dupliqué.

#### P1.4 TVA et facturation

- [ ] Vérifier héritage organisation/catégorie/produit.
- [ ] Vérifier permissions Owner/Admin/Manager/Cashier.
- [ ] Tester taux nuls, exonérations, limites, arrondis et quantités décimales.
- [ ] Tester changement du taux pendant une vente.
- [ ] Vérifier snapshots immuables des ventes.
- [ ] Vérifier calculs UI = calculs backend.
- [ ] Documenter les règles fiscales applicables ; ne pas revendiquer une conformité réglementaire sans validation.

#### P1.5 Inventaire

- [ ] Finaliser les sessions de comptage et leurs transitions.
- [ ] Tester comptages partiels, variantes et unités décimales.
- [ ] Tester concurrence vente/réception/comptage.
- [ ] Vérifier mouvements immuables et projections de stock.
- [ ] Ajouter scan, notes et export si absents.
- [ ] Définir la valorisation et les corrections compensatoires.
- [ ] Concevoir clôture annuelle sans réinitialiser le ledger.

#### P1.6 Fournisseurs et achats

- [ ] Fiche fournisseur et contacts persistants.
- [ ] Commandes d'achat et lignes.
- [ ] Réceptions partielles/complètes.
- [ ] Mouvements de stock liés à la réception.
- [ ] Retours fournisseurs et avoirs.
- [ ] Historique et pièces jointes.
- [ ] Permissions et audit log.
- [ ] Tests transactionnels et d'idempotence.

#### P1.7 Clients, commandes et livraison

- [ ] Adresses client et validation.
- [ ] Paramètres de boutique.
- [ ] Zones et frais de livraison.
- [ ] Transitions d'état des commandes.
- [ ] Affectation livreur.
- [ ] Paiement à la livraison (COD).
- [ ] Annulation, remboursement et retour.
- [ ] Journal d'audit et notifications.
- [ ] Contrôle strict de l'accès aux commandes du client.

### P1 — E-commerce réel

Le précédent contrôle SQL avait trouvé zéro boutique activée et zéro produit public éligible dans les données interrogées. Cela signifie que la recette publique réelle n'était pas réalisable à cet instant, pas que le code checkout était absent.

- [ ] Vérifier le modèle storefront et les fonctions publiques.
- [ ] Vérifier les tokens de suivi privé et leur non-prédictibilité.
- [ ] Vérifier réservation/libération du stock.
- [ ] Tester checkout transactionnel et idempotence.
- [ ] Tester timeout réseau et rejeu.
- [ ] Tester annulation, remboursement et COD.
- [ ] Vérifier que le client ne lit que ses propres commandes.
- [ ] Préparer la recette avec une boutique et des produits **réels**, seulement après autorisation métier.
- [ ] Ne pas créer de faux établissement ni de données de démonstration en production.

Critère de clôture : commande réelle de test explicitement autorisée, suivie de bout en bout dans un environnement adapté, sans fuite de données.

### P1 — Import de produits de démonstration (outil isolé)

Le chantier antérieur mentionnait six produits démo déjà présents, trois par organisation, dépubliés. Ne pas supprimer ces produits sans vérifier leurs références.

- [ ] Revalider l'état des six produits sur la base courante.
- [ ] Créer un module isolé `src/dev/demo-product-import/` si toujours absent.
- [ ] Limiter son activation à development/staging.
- [ ] Ajouter aperçu, validation, progression et import par lots.
- [ ] Ajouter endpoint/RPC dédié avec contrôle d'organisation et rôle.
- [ ] Rendre l'import idempotent.
- [ ] Ne jamais importer vers une organisation arbitraire.
- [ ] Protéger les produits référencés par ventes/commandes.
- [ ] Respecter licences et droits des images.
- [ ] Vérifier l'exclusion du build production.

Sources envisagées dans le travail précédent : CAD Algérie, MBB Algérie et Energical. Vérifier les références, produits, prix et droits avant usage ; ne pas inventer de SKU, prix ou image.

### P1 — POS local Windows, Rust et PostgreSQL

Le précédent registre indiquait que le service Rust existait mais que `GET /health` était le seul endpoint connu/documenté. Revalider le code avant de conclure.

- [ ] Cartographier le runtime Tauri/Rust existant.
- [ ] Installer PostgreSQL comme service Windows reproductible.
- [ ] Initialiser le schéma local sans perte des données existantes.
- [ ] Implémenter les repositories et endpoints métier manquants.
- [ ] Authentifier les appareils et utilisateurs.
- [ ] Appliquer le même modèle de permissions organisation/magasin.
- [ ] Protéger les secrets Windows avec DPAPI ou mécanisme adapté.
- [ ] Définir TLS et les règles réseau LAN.
- [ ] Implémenter sauvegarde/restauration locale.
- [ ] Tester installation, mise à jour, redémarrage, panne disque et restauration.
- [ ] Tester sur machine Windows propre.

Critère de clôture : parcours POS complet utilisable sans dépendre d'un navigateur ou d'un backend cloud pour les opérations locales prévues.

### P1 — Multipostes LAN et synchronisation cloud

Ne pas confondre Supabase Realtime avec un protocole de réplication durable.

- [ ] Définir l'identité persistante du cluster et des postes.
- [ ] Enrôler un poste par preuve/secret d'appairage contrôlé.
- [ ] Découvrir les postes sur LAN (mDNS/DNS-SD) sans faire confiance à une annonce non authentifiée.
- [ ] Définir autorité, lease, epoch et fencing pour empêcher deux autorités concurrentes.
- [ ] Définir reprise/transfert de l'autorité.
- [ ] Créer outbox transactionnelle et receipts idempotents.
- [ ] Définir ordre, causalité, tombstones et rétention.
- [ ] Répliquer uniquement après commit local durable.
- [ ] Traiter conflits et rejets avec règles métier explicites.
- [ ] Afficher les états local/en attente/synchronisé/erreur.
- [ ] Tester coupure réseau, crash, duplication, messages retardés, split-brain et reprise.
- [ ] Tester synchronisation vers Supabase et événements UI sur les autres clients.

Critère de clôture : tests de panne démontrant absence de perte, duplication non maîtrisée, ACK prématuré et double autorité.

### P2 — Google Sign-In et distribution native

- [ ] Vérifier configuration OAuth Web et Android.
- [ ] Tester le callback Windows `pos://auth/callback`.
- [ ] Tester Google Sign-In sur Android physique.
- [ ] Tester refresh, expiration et révocation de session.
- [ ] Tester les comptes customer, staff et Owner.
- [ ] Vérifier les redirect URIs et empreintes Android.
- [ ] Installer Windows sur machine propre.
- [ ] Tester mise à jour/désinstallation sans perte de données.
- [ ] Tester APK Release et signature.
- [ ] Vérifier permissions caméra/scanner.

### P2 — Notifications

- [ ] Alertes de seuil de stock et rupture.
- [ ] Notifications persistantes et Realtime.
- [ ] Déduplication et préférences par utilisateur.
- [ ] Outbox, retry, erreurs et ACK.
- [ ] Lien WhatsApp utilisateur `wa.me` si demandé.
- [ ] Préparer WhatsApp Business API seulement avec fournisseur et configuration valides.
- [ ] Ne pas présenter un lien WhatsApp comme un envoi automatique.

### P2 — CI/CD et Releases

- [ ] Vérifier workflows CI et tous les jobs, pas seulement le statut global.
- [ ] Vérifier typecheck, lint, tests unitaires/intégration, contrats et build.
- [ ] Vérifier build Windows NSIS et APK Release.
- [ ] Vérifier signature, version et provenance.
- [ ] Tester les binaires sur machines/appareils propres.
- [ ] Créer une vraie GitHub Release pour chaque version distribuable, y compris alpha/beta/RC.
- [ ] Joindre les binaires pertinents, notes de version et SHA-256.
- [ ] Ne pas confondre artefact temporaire CI et Release publiée.

### P3 — Performance, ergonomie et qualité

- [ ] Profiler les longues listes et utiliser pagination/virtualisation.
- [ ] Supprimer les fetchs redondants et N+1.
- [ ] Vérifier index à partir de plans EXPLAIN ANALYZE représentatifs.
- [ ] Optimiser RLS sans changer sa sémantique.
- [ ] Nettoyer abonnements Realtime et listeners.
- [ ] Profiler les re-renders React.
- [ ] Vérifier mémoire et cycle de vie caméra/scanner.
- [ ] Tester français, arabe, anglais et RTL.
- [ ] Vérifier responsive mobile et desktop.
- [ ] Mesurer les performances avant/après.

## 6. Protocole d'exécution chantier par chantier

Pour chaque chantier :

1. **Relecture** : examiner le code et la documentation existants. Ne pas réimplémenter ce qui existe déjà.
2. **Reproduction** : écrire ou exécuter un test qui révèle le défaut ou prouve le manque.
3. **Cause racine** : identifier la couche fautive (UI, domaine, repository, API/RPC, SQL, RLS, CI).
4. **Correction minimale cohérente** : préserver les contrats et compatibilités.
5. **Tests** : unitaires, intégration, SQL/RLS, E2E ou tests de panne selon le risque.
6. **Validation** : typecheck, lint, build et CI concernés.
7. **Revue sécurité/données** : vérifier permissions, idempotence, transaction, migrations et rollback.
8. **Commit sur main** : commit atomique, message explicite.
9. **Vérification distante** : confirmer le SHA, CI, migration distante si applicable, et release si livrable.
10. **Registre** : mettre à jour `docs/REMAINING_WORK.md` et `docs/WORKLOG.md` avec preuves.
11. **Continuité** : commencer le prochain chantier ouvert sans attendre une nouvelle demande, tant qu'il est sûr et techniquement possible.

Si un chantier dépend d'un accès externe indisponible, terminer toutes les tâches locales préparatoires, isoler précisément l'action distante manquante, fournir la commande/script reproductible et le test attendu. Marquer uniquement cette partie comme bloquée ; ne pas déclarer tout le chantier terminé.

## 7. Critères de statut

Utiliser ces statuts de manière stricte :

- **À faire** : aucune implémentation suffisante ni preuve d'exécution.
- **En cours** : implémentation partielle ou tests incomplets.
- **Bloqué** : dépendance externe ou décision réellement indispensable ; indiquer le propriétaire et l'action exacte attendue.
- **Terminé** : code livré, tests adaptés réussis, CI verte, sécurité/données vérifiées et preuve liée au commit.
- **À revalider** : ancien résultat positif qui n'a pas été vérifié sur le HEAD ou l'environnement courant.

Une tâche peut avoir des sous-tâches terminées et rester ouverte. Ne pas convertir un chantier entier en « terminé » si une seule étape essentielle manque.

## 8. Format obligatoire du registre

Pour chaque chantier, consigner :

| Champ | Contenu attendu |
|---|---|
| ID | Identifiant stable (ex. SEC-OWNER-01) |
| Statut | À faire / En cours / Bloqué / Terminé / À revalider |
| Objectif | Résultat métier/technique précis |
| État constaté | Ce qui existe réellement |
| Travail exécuté | Fichiers et comportement modifiés |
| Tests | Commandes, suites, résultats et limites |
| Sécurité/données | Contrôles RLS, transaction, sauvegarde, rollback |
| Preuve | SHA commit, run CI, migration/version ou rapport |
| Blocage | Dépendance exacte, si applicable |
| Prochaine action | Une action concrète, exécutable |

Ne pas écrire « tests OK » sans indiquer les tests réellement exécutés.

## 9. Définition de la recette globale

Le POS ne peut être considéré prêt à la production que lorsque les points suivants sont démontrés :

- [ ] Customer et staff isolés côté serveur.
- [ ] Owner système protégé et testé.
- [ ] Aucune faille critique RLS/RPC/Storage non expliquée.
- [ ] Base vierge reproductible par migrations.
- [ ] Sauvegarde et restauration vérifiées.
- [ ] Caisse, multi-paniers, vente et stock cohérents en concurrence.
- [ ] TVA et snapshots historiques cohérents.
- [ ] Achats, fournisseurs, retours et commandes réellement persistés.
- [ ] E-commerce testé de bout en bout avec données de recette autorisées.
- [ ] POS local Windows opérationnel avec PostgreSQL et API Rust.
- [ ] Synchronisation LAN/cloud résiliente aux pannes, sans perte.
- [ ] Google Sign-In testé sur les plateformes distribuées.
- [ ] APK et installateur Windows testés sur machines propres.
- [ ] CI verte sur le commit final.
- [ ] GitHub Release publiée avec binaires, notes et checksums.
- [ ] Documentation d'exploitation, sauvegarde, mise à jour et reprise disponible.

## 10. Instantané de l'audit du 2026-12-13

Ces informations proviennent des contrôles effectués à cette date et doivent être revalidées :

- Dépôt : `https://github.com/forslog/POS`.
- Branche de référence : `main`.
- SHA examiné : `639535bb247422b3c5c37c8b594148ed7a013333`.
- CI du commit : run `49044495161`, indiqué success lors de l'audit.
- Pages : run `49044495149`, indiqué success lors de l'audit.
- Aucune GitHub Release trouvée lors de l'audit.
- Projet Supabase observé : `mevzxtxsctuxmogywwyw`.
- PostgreSQL : version rapportée `17.12`.
- 68 tables publiques, 204 policies RLS et 11 tables dans la publication Realtime au moment du contrôle.
- 62 migrations distantes au moment du contrôle ; dernière version observée `20261213001257`.
- Données métier interrogées : aucune boutique active/public storefront ni produit public éligible trouvé au moment de la requête.
- Advisor : 8 alertes `auth_rls_initplan`, 37 fonctions SECURITY DEFINER accessibles à authenticated, 2 fonctions SECURITY DEFINER accessibles à anon, 5 tables RLS sans policy et 126 index INFO inutilisés.
- Les alertes Advisor sont des signaux à analyser, pas la preuve automatique d'une vulnérabilité.
- Les tables techniques RLS sans policy peuvent être correctes si les privilèges directs des rôles clients sont retirés.

Liens de référence :
- [Dépôt](https://github.com/forslog/POS)
- [Commit audité](https://github.com/forslog/POS/commit/639535bb247422b3c5c37c8b594148ed7a013333)
- [CI auditée](https://github.com/forslog/POS/actions/runs/49044495161)
- [Pages audité](https://github.com/forslog/POS/actions/runs/49044495149)
- [Registre des tâches](https://github.com/forslog/POS/blob/main/docs/REMAINING_WORK.md)
- [Journal de travail](https://github.com/forslog/POS/blob/main/docs/WORKLOG.md)

## 11. Première action à effectuer par l'agent qui reprend

**Ne commence pas par modifier le code.**

1. Re-fetch `main` et identifie son SHA courant.
2. Lis intégralement `docs/REMAINING_WORK.md` et les dernières entrées de `docs/WORKLOG.md`.
3. Vérifie les changements depuis le SHA de l'audit et les runs CI les plus récents.
4. Revalide en lecture seule les migrations, advisors et schéma Supabase.
5. Compare ces résultats à ce dossier et corrige les statuts obsolètes.
6. Sélectionne le premier chantier ouvert ayant des dépendances satisfaites.
7. Exécute-le de bout en bout selon le protocole de la section 6.
8. Mets à jour le registre et continue avec le chantier suivant.

**Objectif final : terminer le POS, pas simplement produire des rapports.** Chaque affirmation de clôture doit être accompagnée d'une preuve vérifiable.

## 12. Reprise effective — 13/12/2026 (audit distant + exécution)

### État vérifié du dépôt et du pipeline
- Dépôt `forslog/POS`, branche `main`. HEAD code vérifié avant cette mise à jour documentaire : `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b`.
- Pages run `49088348721` et CI run `49088348688` déclenchés sur ce HEAD ; état encore en cours au dernier contrôle. Ne pas marquer CI verte avant la conclusion de tous les jobs.
- Workflow de découverte `.github/workflows/demo-catalog-scrape.yml` mis à jour pour un scrape borné à 100 fiches/source, délai 500 ms, artefact JSON et journal compact de transfert.
- Run scraper `49088105491` : CAD réussi avec `discovered=23, parsed=23, failed=0`. MBB a échoué avec `fetch failed` et n'a produit aucun fichier. Energical restait en cours au dernier contrôle ; une ancienne tentative depuis le conteneur avait rencontré HTTP 403/WAF. Revalider le résultat final du job avant de fermer cette sous-tâche.

### Import CAD réellement exécuté sur Supabase
- Projet : `mevzxtxsctuxmogywwyw` (PostgreSQL 17.12, eu-west-1).
- Organisation cible choisie pour le lot plomberie : `Plomberie`, ID `dc233370-8176-41cb-9b09-ff23a21bc8b0`. L'organisation distincte `POS` n'a pas été modifiée.
- Lots idempotents : `demo-import:20261213-cad-23-v1` (23 fiches CAD) et `demo-import:20261213-energical-5-v1` (5 fiches Energical).
- Résultats RPC `pos_import_demo_products` : CAD `created=23`, Energical `created=5`, `skipped=0`, `demo_only=true`, `active=false`, `public=false`, `stock_movements_created=0`.
- Vérification SQL post-import : 28 produits `DEMO-SCRAPE-*`; 0 actif/public, 0 prix de vente non nul, 0 coût d'achat non nul. Répartition : 23 CAD + 5 Energical. Aucun mouvement de stock créé.
- Les URLs source et image sont des métadonnées de provenance uniquement ; aucune image n'a été réhébergée. Les droits de réutilisation restent non vérifiés. Ne pas activer/publiciser ces fiches ni les présenter comme prix commerciaux.

### Migrations et sécurité Supabase
- Migrations appliquées avec succès ; versions distantes renvoyées par Supabase et fichiers locaux alignés :
  - `20261213083703_demo_product_batch_cleanup`
  - `20261213083704_public_storefront_product_metrics`
  - `20261213083738_revoke_anon_sale_line_access`
- Le test `supabase/tests/demo_product_import.sql` a d'abord révélé une erreur de syntaxe PL/pgSQL dans une comparaison `CASE`. Correction versionnée au commit `206a2550718b28ae127bfa93fcb66256cbd4e401`, puis test rollback-only exécuté sans exception.
- Le test `supabase/tests/public_storefront_metrics.sql` a détecté un privilège direct SELECT de `anon` sur `public.sale_lines`. Révocation complète versionnée et appliquée ; le test rollback-only passe désormais. Vérification effective : `anon SELECT=false` sur `stock_balances`, `sale_lines` et `web_orders`.
- La recette SQL rollback-only crée une fixture temporaire non-démo, un solde de 12 dont 3 réservés, une commande ouverte de 4 unités, une commande livrée de 2 unités et une vente POS de 3 unités. Assertions passées : `available_stock=9`, `active_order_qty=4`, `purchased_qty=5`, sans exposition de PII/coûts. La transaction est rollbackée ; aucune vitrine réelle n'a été activée.

### Corrections dashboard rentabilité
- Le code initial comptait les commandes web encore ouvertes dans les unités achetées et le bénéfice réalisé. Correction : elles restent dans la fréquence de demande, mais seules les commandes livrées/achevées contribuent aux unités achetées, au CA, au COGS et au bénéfice.
- Le coût d'achat absent ne doit plus être estimé arbitrairement à 70 % du prix de vente dans les analytics dashboard. Les lignes sans coût sont signalées, exclues du bénéfice calculé et des recommandations de rentabilité.
- Commits : `579d6747b2f2a42878c7b97fd170b7278294b499` (demand vs realized purchases), `53638de2fb6058ecc6e3b202d1de949e065c5a43` (cost completeness), `0cd804375d8229e590a0c9c75ae7f0df2911ef2b` (tests), `f36216b81070b2925ea3a5a5ff6c6a5e63070c2b` (UI).
- Le test SQL de contenu storefront rollback-only a été exécuté avec une fixture stock 12/réservé 3, commande ouverte 4, commande livrée 2 et vente POS 3 : assertions passées `available_stock=9`, `active_order_qty=4`, `purchased_qty=5`, sans PII/coûts ; transaction rollbackée. Commit `16ff425b2b1f270165995d81689274721825c174`.
- CI du HEAD documentaire `c005efcfbdd22d1f723025602a946049a3b339ae` : run `49088711484` encore en cours au dernier contrôle ; Pages run `49088711514` pending. Le précédent run `49088467113` avait Web/typecheck/tests/build verts, mais Android/Windows annulés par les commits successifs.

### Chantiers encore ouverts — ordre conseillé
1. Terminer la CI du HEAD et corriger tout échec ; obtenir un run non annulé des jobs Android et Windows.
2. Confirmer les URL MBB réelles/robots.txt et ajuster son adaptateur ; MBB retourne actuellement `fetch failed`. Ne jamais contourner un WAF.
3. Vérifier les conditions d'utilisation et droits de réutilisation des descriptions/images des sources. Conserver `demo_reuse_rights=unverified` tant que non confirmé.
4. **Terminé** : test SQL rollback-only enrichi avec produit, solde, commande web ouverte, commande livrée et vente POS. Résultats vérifiés : stock disponible 9 (12 - 3 réservés), commandes en cours 4, unités achetées 5 (3 POS + 2 livrées), sans double comptage ni PII/coût. Commit test : `16ff425b2b1f270165995d81689274721825c174`.
5. Extraire les références/dimensions des tableaux techniques CAD comme variantes structurées au lieu de laisser toutes les dimensions dans une description texte ; ajouter un contrôle humain de déduplication marque/référence.
6. Vérifier l'écran Backoffice staging `VITE_ENABLE_DEMO_IMPORT=true` et le chargement lazy ; recette visuelle desktop/mobile.
7. Garder le checkout e-commerce réel bloqué tant qu'une boutique n'est pas explicitement activée et qu'un catalogue commercial réel, des prix, des stocks et des zones de livraison validés ne sont pas configurés.
8. Continuer les autres chantiers P0/P1/P2 du registre : Owner système réel, baseline historique migrations, achats/fournisseurs/retours/COD, PostgreSQL local Windows/API Rust LAN, OAuth réel, notifications, Release et tests sur appareils physiques.

**Règle de continuité :** chaque IA doit mettre à jour ce dossier, `docs/REMAINING_WORK.md` et `docs/WORKLOG.md` après chaque chantier ; ne jamais marquer une tâche terminée sans preuve commit + test + état distant lorsque concerné.


## 13. Reprise — 13/12/2026 : boutique vide, disponibilité, filtres et cycle de vie des organisations

### Règles métier permanentes — toutes les IA doivent les respecter

#### E-commerce / boutique publique
- Une boutique est une entité commerciale publiable indépendamment de la présence de produits. La publication exige une organisation active et au moins un magasin actif ; elle n'exige ni produit public, ni zone de livraison.
- Une boutique publiée avec zéro produit reste listée dans l'annuaire et sa route publique retourne une organisation, ses magasins, des zones (éventuellement vides) et un tableau products=[]. L'interface affiche alors un état vide clair, jamais une erreur « boutique indisponible ».
- La possibilité de passer commande est indépendante de la publication : le checkout reste refusé tant qu'un magasin, un produit commandable, un stock valide et une zone de livraison sont disponibles.
- Les produits en rupture ou non commandables restent consultables, mais sont visuellement grisés (opacité + désaturation), marqués « Indisponible » et ne peuvent pas être ajoutés au panier. Le serveur reste l'autorité finale sur la disponibilité.
- Sur chaque fiche publique : stock disponible pour le magasin sélectionné, quantités de commandes en cours et quantités achetées. Ne jamais exposer identité client, téléphone, adresse, coût d'achat, marge, bénéfice ou données de caisse.
- Le stock par magasin est strict : si le magasin sélectionné n'a aucune ligne de stock, la disponibilité est zéro ; ne pas retomber sur le stock global d'un autre magasin.
- Filtres obligatoires : recherche, catégorie et disponibilité (tous / disponibles / indisponibles). Sur petits écrans, les contrôles s'empilent et restent utilisables au toucher.

#### Dashboard commercial
- Distinguer fréquence de commandes, quantités réellement achetées, commandes actives, chiffre d'affaires HT, coût d'achat réel, bénéfice et marge.
- Une commande ouverte compte dans la demande/fréquence et dans les quantités en cours, jamais dans les ventes, unités achetées ou bénéfices réalisés avant livraison/achèvement.
- Les commandes annulées/rejetées sont exclues. Les retours/remboursements doivent être intégrés avant toute certification définitive du bénéfice net.
- Un coût manquant ne doit jamais être estimé arbitrairement : afficher « coût d'achat manquant », exclure le produit du bénéfice et des recommandations de rentabilité.
- Recommandations de réapprovisionnement basées sur fréquence + unités livrées + bénéfice/marge + stock disponible + commandes actives. Les seuils statiques sont provisoires ; cible future = couverture en jours et lead-time fournisseur.
- Filtres dashboard : recherche SKU/nom, catégorie, disponibilité et tris bénéfice/fréquence/achetés/stock. Les tableaux doivent rester lisibles sur mobile via cartes ou scroll horizontal contrôlé.

#### Organisations / administration plateforme
- L'archivage est une suppression logique, jamais un DELETE SQL de l'organisation : désactiver la publication, suspendre les memberships, conserver ventes, commandes, stocks, audits et références ; journaliser l'acteur et l'horodatage.
- La restauration réactive l'organisation et restaure l'état précédent des memberships depuis l'instantané enregistré lors de l'archivage.
- Seul le System Owner peut archiver/restaurer ou préparer une fusion inter-organisations. Confirmation par saisie du slug exact, dialogue accessible et responsive.
- Une fusion réelle exige un préflight puis une transaction de migration explicite : mapping produits/SKU, magasins/dépôts/caisses, utilisateurs/memberships, stocks, commandes, ventes, retours, fournisseurs, identifiants et outbox. Ne jamais fusionner par UPDATE générique de toutes les colonnes organization_id.
- Tant que les mappings de chaque FK et contrainte unique ne sont pas prouvés, la fusion doit rester bloquée ; le préflight ne doit jamais laisser croire qu'une fusion a été effectuée.

#### Qualité UI / UX transversale
- Chaque écran, dialog, sheet, formulaire, filtre, état vide, confirmation et alerte doit être testé en mobile étroit, tablette et desktop.
- Dialogs : focus visible, titre accessible, aria-modal, fermeture/annulation claire, boutons tactiles >= 40–44 px, contenu scrollable, confirmation destructive explicite.
- Sur mobile, les confirmations peuvent devenir des bottom sheets ; sur tablette/desktop, elles restent centrées et limitées en largeur.
- Utiliser états loading/empty/error/success distincts. Les alertes d'erreur doivent porter role=alert, les succès role=status. Ne pas utiliser window.alert pour les parcours critiques.
- Performance : lazy loading des vues lourdes, listes paginées/virtualisées, images loading=lazy, useMemo pour filtres/agrégations et aucune requête N+1.

### Exécution effective de cette reprise
- HEAD audité au départ : 1822dffb3474a861b53354418e61460e92e254e6. Modifications poussées directement sur main.
- Scraping/import distant : 23 fiches CAD + 5 fiches Energical = 28 produits DEMO-SCRAPE-* dans Plomberie. Tous restent is_demo=true, inactifs, non publics, prix et coût à zéro, sans mouvement de stock. POS reste séparée et inchangée. MBB non importé (échec réseau/WAF/TLS).
- État distant vérifié après la reprise : Plomberie et POS actifs, un magasin actif chacun, une zone active chacun, zéro produit commercial public, publication des deux boutiques désactivée. Ne pas activer automatiquement les vraies boutiques.
- Migration 20261213085201_public_empty_storefront_and_organization_lifecycle appliquée sur Supabase. Publication d'une boutique vide testée : RPC enablement, annuaire et route storefront retournent une boutique avec products=[] ; le flag réel a été remis à false après test.
- Tests SQL distants supabase/tests/public_storefront_metrics.sql et supabase/tests/demo_product_import.sql exécutés sans exception après migration.
- UI : filtres catégorie/disponibilité sur site public et vitrine interne ; cartes indisponibles grisées ; filtres catégorie/disponibilité dashboard ; dialogue mobile/desktop d'archivage et panneau de préflight de fusion.
- RPC ajoutées : pos_archive_organization, pos_restore_organization, pos_preview_organization_merge. Archivage/restauration sont System Owner only. Le préflight de fusion est en lecture seule et renvoie explicitement can_merge=false jusqu'à la livraison d'un moteur de mapping.
- L'archive/restore et le préflight privilégié ne sont pas encore testés avec une session réellement System Owner ; ne pas marquer ce sous-chantier terminé avant cette recette.
- Commits UI / DB / types : 7d07886dad049fe9298366c6ed2e077581665d2e, 5f40fc5be347b488eb84ed438a50c126ecf77d9f, c2019a7f3c2ba9989a33bec6f6f84633486c6168, a3068ab8ed92caa88503afc0668077b074357c69, c64195d6413ff2c86bbfb5522c8422c49fd3ce89, 34c6756ee62aa3d5625aa44fe32b91823f16f764, 3e2050ae959ac9bcaadd90b65b918d7f5b258688, dd9fd684ffb6556acc7e4970aab41bd3cc7cf59c.
- CI du HEAD dd9fd684ffb6556acc7e4970aab41bd3cc7cf59c : run 49089927199 (CI) et 49089927244 (Pages) en cours au dernier contrôle. Le HEAD précédent avait échoué au typecheck ; corrections des types AuthGate, Product et RPC engagées ensuite. Recontrôler le dernier run avant clôture.

### Chantiers encore ouverts — priorité
1. Confirmer CI du HEAD courant : typecheck, tests domaine/scraper, build web, Pages, APK Android et Windows Rust ; corriger tous les échecs et obtenir des jobs natifs non annulés.
2. Faire la recette visuelle complète mobile/tablette/desktop : boutique vide, catalogue avec stock, rupture grisée, filtres, dialog archive, états erreur/loading/empty, clavier et accessibilité.
3. Tester archive + restore + membership suspendu avec une véritable session System Owner ; vérifier que les membres d'une organisation archivée ne peuvent plus accéder à son workspace.
4. Construire le vrai moteur de fusion par domaine et par mapping, tests rollback/idempotence/FK/unique constraints/tenant isolation ; la prévisualisation seule n'est pas une fusion.
5. Recette e-commerce de stock par magasin, zéro stock, commandes ouvertes/livrées/annulées et checkout refusé sans zone de livraison.
6. Dashboard : tests remises, TVA, retours/remboursements, ventes POS/Web et périodes ; ajouter couverture en jours, lead-time, conversion recommandation -> bon d'achat.
7. Scraper : MBB robots/TLS/WAF, droits de réutilisation, variantes CAD structurées, déduplication marque/référence et import Energical/MBB si autorisé.
8. Achats/fournisseurs/retours/COD, Owner système, audit RLS/Advisor, baseline migrations, PostgreSQL local Windows + API Rust LAN, OAuth, notifications et Release restent ouverts.

Règle de reprise : refetcher main avant toute modification ; ne pas se baser sur un SHA ancien. Continuer à mettre à jour ce fichier, docs/REMAINING_WORK.md, docs/WORKLOG.md et les dossiers métier concernés après chaque chantier.

### Correctif de réversibilité des organisations — 13/12/2026
- Migration 20261213090001_restore_archived_organization_memberships appliquée : l'archivage capture un instantané des IDs, statuts et flags actifs des memberships ; la restauration rétablit ces états et journalise le nombre de memberships restaurés.
- UI AuthGate mise à jour pour refléter ce comportement.
- Commit migration : 3830a3ef79bdaa8f9c0f6daca4c5df5d12412f8e. La recette réelle reste à faire avec la session System Owner.


## Reprise de contrôle — 13/12/2026 (HEAD ac24f7ef)

### État GitHub revalidé
- HEAD `main` : `ac24f7ef9ee13814c40f021499d187985dd2a385` (`feat(admin): add responsive restore confirmation sheet`). Aucun commit plus récent n'a été observé pendant cet audit.
- CI run `49090550881` : **success**. Jobs validés : `Lint, Tests Domaine & Build Web`, `Build Windows native Rust`, `Build Android native APK`.
- GitHub Pages run `49090550913` : **success**.
- Releases GitHub : aucune release publiée (`releases=[]`). Les artefacts CI ne doivent pas être présentés comme une release signée/publiée.

### Supabase revalidé en lecture seule
- Projet `mevzxtxsctuxmogywwyw`, région `eu-west-1`, PostgreSQL `17.12.0.002`, état `ACTIVE_HEALTHY`.
- Historique distant : **71 migrations**, dernière version `20261213090241_restore_archived_organization_memberships`. La migration locale correspondante existe sous `supabase/migrations/20261213090001_restore_archived_organization_memberships.sql` ; vérifier et expliquer cet écart de timestamp avant toute réconciliation, sans falsifier l'historique distant.
- Le compte System Owner `forslog@gmail.com` n'a toujours pas de compte Auth confirmé (`email_confirmed_at IS NOT NULL` : false). Le garde-fou `private.is_system_owner()` vérifie explicitement UID, claim sub, claim email, présence du compte Auth et confirmation e-mail. **Ne pas modifier ce contrôle et ne pas attribuer Owner à une autre identité pour contourner le blocage.**
- Advisor / get_issues : contrôles Security, Performance et Health complets. Alertes WARN actuelles : 2 RPC publiques SECURITY DEFINER exécutables par anon (`pos_get_public_storefront`, `pos_list_public_storefronts`), 40 fonctions SECURITY DEFINER exécutables par authenticated, 8 alertes `auth_rls_initplan`, protection des mots de passe compromis désactivée. Ces compteurs ne prouvent pas à eux seuls une vulnérabilité : les RPC storefront anon sont intentionnelles et leur payload public doit rester minimal ; les autres fonctions doivent être auditées individuellement avant révocation.
- Les 8 policies signalées ont été relues dans `pg_policies` : les appels `auth.uid()` / `auth.jwt()` sont déjà placés dans des sous-requêtes scalaires, et les helpers `private.has_org_role` / `private.has_store_access` sont STABLE, SECURITY DEFINER avec `search_path TO ''`. Ne pas appliquer une réécriture mécanique : diagnostiquer si l'Advisor est en retard ou si un autre appel dans les policies/helpers déclenche encore le contrôle.
- 5 tables RLS sans policy identifiées : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Elles semblent techniques ; vérifier les privilèges effectifs `anon` / `authenticated` et les chemins d'accès service avant toute modification. RLS activé sans policy signifie refus par défaut, mais ne prouve pas l'absence de GRANT SQL.

### Prochaines actions obligatoires
1. Auditer les GRANTs effectifs sur les cinq tables sans policy et confirmer qu'aucun rôle API public n'a d'accès non voulu.
2. Auditer chaque fonction SECURITY DEFINER exposée à authenticated : `search_path`, identité, tenant/store scope, validation des entrées et privilèges EXECUTE. Révoquer uniquement les accès démontrés inutiles après vérification des appels applicatifs.
3. Provisionner/faire confirmer le compte Auth System Owner déclaré, puis exécuter les tests positifs/négatifs archive/restore et cross-tenant avec cette vraie session.
4. Réconcilier la différence de version de migration locale/distante (nom/version 09001 vs 090241) à partir de la source réellement appliquée ; ne pas créer de migration de compensation vide.
5. Effectuer la recette responsive réelle, puis tests e-commerce stock par magasin et calculs dashboard avec retours/remises/TVA.
6. Concevoir la fusion par domaine et la garder désactivée tant que chaque FK/unique/index/outbox n'a pas un mapping déterministe et un test rollback.
7. Publier une GitHub Release seulement après validation des artefacts et de la recette, avec checksums et notes ; aucune release n'existe à ce jour.

**Règle de sécurité :** aucun changement de privilèges ou de fonction SECURITY DEFINER ne doit être effectué sur la seule base d'un avertissement Advisor agrégé. Toute modification exige l'inventaire de la définition, des appelants, des GRANTs, des tests anon/authenticated et d'isolation inter-tenant.


### Complément de contrôle des privilèges — 13/12/2026
- Contrôle SQL effectif des cinq tables RLS sans policy (`cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`) : les seuls GRANTs explicites observés sont attribués à `service_role`. Aucun GRANT direct `anon`, `authenticated` ou `PUBLIC` trouvé. Ce sous-contrôle est clos ; conserver les tables sans policy et ne pas ajouter de policy client sans besoin métier démontré.
- Le reste de l'audit des fonctions SECURITY DEFINER demeure ouvert : examiner les 40 fonctions authenticated une par une et les deux RPC storefront anon selon leur contrat public minimal.


## Audit technique — 13/12/2026, reprise après rétablissement Supabase

### État vérifié
- Dépôt refetché sur `main` : HEAD de départ `39f98486d672fc0a4ffa2feb5845b700028688a1`. Déploiement Pages du HEAD documentaire précédent : succès. Le run CI `49091786607` a été annulé ; run `49091750077` : Web/TypeScript/tests et Windows Rust réussis, Android échoué sur des réponses HTTP 429 de Maven Central (dépendances Gradle), pas sur une erreur de compilation identifiée. Le job Android échoué a été relancé isolément ; attendre son résultat avant clôture.
- Connecteur Supabase POS Plomberie rétabli. Projet `mevzxtxsctuxmogywwyw`, région `eu-west-1`, état `ACTIVE_HEALTHY`. Historique distant : 71 migrations, dernière version `20261213090241_restore_archived_organization_memberships`.
- Correction de cohérence du dépôt : le fichier local `20261213090001_restore_archived_organization_memberships.sql` contient bien le SQL de la migration distante `20261213090241`. Le fichier local est renommé en `20261213090241_restore_archived_organization_memberships.sql` sans réappliquer le SQL distant. Ne pas ajouter une migration vide ni rejouer cette migration.

### Audit SECURITY DEFINER / ACL — lecture seule
- Inventaire SQL direct de `pg_proc` : 44 fonctions SECURITY DEFINER dans `public`; 40 exécutables par `authenticated`, 2 exécutables par `anon`. Les deux accès anon sont exclusivement `pos_get_public_storefront(text)` et `pos_list_public_storefronts()`, endpoints de vitrine publique attendus. Aucune autre fonction public SECURITY DEFINER n'est exécutable par anon.
- Les 40 RPC authentifiées ne doivent pas être révoquées en bloc : les fonctions examinées appliquent des contrôles explicites d'identité, membership/role, store scope, propriétaire système ou propriété client. Les fonctions métier principales contrôlées comprennent stock, produits, caisse, commandes, livreur, membership, notifications, demandes de rôle et archive/restore. Poursuivre la revue fonction par fonction et conserver les tests inter-tenant avant toute modification ACL.
- Les fonctions examinées utilisent `SET search_path TO ''` ou des chemins explicites `public, private, pg_temp` / `public, pg_temp`. Les rôles anon/authenticated n'ont pas le privilège CREATE sur les schémas public/private ; aucune injection d'objet par création de schéma n'a été observée.
- Les helpers `private.has_org_role`, `private.has_store_access`, `private.is_system_owner` ont `search_path TO ''` et contrôlent le JWT/membership. Les fonctions internes de scraping/cleanup exigent elles-mêmes un membre actif owner/admin ; le schéma private est utilisable par authenticated mais non par anon.
- Les 8 policies signalées par Advisor ont été relues dans `pg_policies` : tous les appels `auth.uid()`/`auth.jwt()` concernés sont déjà encapsulés dans des sous-requêtes scalaires ; les appels aux helpers sont également scalaires. L'alerte initplan semble donc stale ou issue du cache Advisor ; ne pas réécrire ces policies sans nouvelle preuve.
- Le contrôle des cinq tables techniques sans policy reste valide : seuls les GRANTs service_role avaient été observés, aucun GRANT direct anon/authenticated/PUBLIC.
- Le compte Auth `forslog@gmail.com` est toujours absent de `auth.users`. Le test System Owner archive/restore ne peut pas être exécuté ; ne pas créer une identité de substitution et ne pas affaiblir `private.is_system_owner()`.
- Le contrôle Auth Advisor indique toujours « Leaked Password Protection Disabled » ; configuration à activer dans les paramètres Auth du projet, puis à recontrôler. Aucun réglage Auth n'a été modifié par SQL.

### CI Android — diagnostic
- Logs du job `151010065627` : échec Gradle pendant la résolution de dépendances depuis `repo.maven.apache.org`, plusieurs réponses HTTP 429 Too Many Requests. Ce signal correspond à une limitation de débit du dépôt Maven, pas à une erreur source démontrée. Le job a été relancé seul pour vérifier le caractère transitoire.

### Chantiers restant ouverts
1. Attendre et vérifier le résultat du rerun Android ; relancer le pipeline complet sur le HEAD post-audit si nécessaire.
2. Provisionner/confirmer le compte Auth exact `forslog@gmail.com`, puis recette System Owner positive/négative archive/restore et isolation multi-tenant.
3. Auditer intégralement les 40 RPC SECURITY DEFINER (contrats, entrées, scopes, effets, tests cross-tenant) ; aucun retrait ACL mécanique.
4. Activer Leaked Password Protection via Auth settings et recontrôler.
5. Fusion inter-organisations réelle toujours bloquée ; le preflight `can_merge=false` reste la seule fonctionnalité livrée.
6. Recette responsive sur appareils réels, parcours e-commerce stock/checkout, dashboard retours/remises/TVA, achats/fournisseurs/COD.
7. PostgreSQL local Windows + API Rust/LAN, OAuth physique, notifications, baseline migrations et release signée/validée restent ouverts.

**Aucune donnée métier ni aucun privilège SQL n'a été modifié pendant cet audit.**


## Compléments validés — audit approfondi du 13/12/2026

### Réconciliation migrations — blocage important
Comparaison effectuée par version et nom entre le dépôt et `supabase_migrations.schema_migrations` :
- 61 fichiers SQL locaux contre 71 versions appliquées à distance.
- 10 noms de migrations distants n'ont aucun fichier local correspondant : `lock_down_admin_rpc_and_helpers`, `membership_requests_allow_multi_org_and_validate_decision`, `pending_membership_requests_and_admin_notifications`, `pos_compat_returns_expenses_and_bootstrap`, `pos_core_schema_and_storage`, `pos_integrity_bootstrap_and_privileges`, `pos_multi_cart_drafts`, `pos_public_catalog_and_scoped_access`, `pos_store_scoped_rls_storefront_and_realtime`, `pos_updated_at_and_ledger_immutability`.
- Le nom local `membership_requests_multi_org_scope` n'apparaît pas sous ce nom dans l'historique distant.
- Cinq versions locales sont dupliquées : `20261212193000`, `20261212194500`, `20261212195000`, `20261212195500`, `20261212200000`.
- Plusieurs migrations locales et distantes semblent correspondre fonctionnellement mais portent des versions différentes. Le réalignement de `restore_archived_organization_memberships` à `20261213090241` ne résout donc qu'un seul écart.

**Décision :** ne pas exécuter `db reset`, ne pas supprimer les migrations locales et ne pas fabriquer de fichiers SQL vides. Il faut reconstituer une baseline reproductible depuis une source complète et vérifier les checksums/objets SQL avant d'autoriser toute nouvelle migration de production.

### État exact du catalogue de démonstration
- Organisation Plomberie : 31 produits `is_demo=true` : 28 produits du scraper CAD/Energical (tous inactifs, non publics, prix/coût à zéro) + 3 anciens produits seed de démonstration (actifs, non publics, avec prix/coût de démonstration).
- Organisation POS : 3 anciens produits seed de démonstration (actifs, non publics).
- Aucun produit public dans les deux organisations ; les deux boutiques ont `public_storefront_enabled=false`.
- Aucun produit/organisation n'a été modifié durant les tests. La tentative de fixture tracking s'est terminée par rollback ; contrôle post-test : aucun SKU `TEST-TRACK-%`, boutiques toujours désactivées.

### Tests SQL distants
Exécutés sans exception :
- `security_definer_internal_acl.sql`
- `tenant_isolation.sql` (2 utilisateurs Auth confirmés, 2 organisations distinctes)
- `system_owner_security.sql` (tests négatifs ; le test positif System Owner est ignoré car l'identité attendue n'est pas provisionnée)
- `public_storefront_metrics.sql`
- `demo_product_import.sql`
- `stock_ledger_privileges.sql`
- `cart_draft_idempotency.sql`
- `cart_draft_multi_ticket.sql`
- `cart_draft_sale_atomicity.sql`
- `membership_request_workflow.sql`
- `register_unfinished_cart_guard.sql`
- `stock_count_workflow.sql`
- `tax_configuration.sql`

Le test `web_order_private_tracking_token.sql` a d'abord exposé un défaut de son propre script : il tentait de lire `mutation_receipts` sous `authenticated`, alors que cette table est intentionnellement inaccessible à ce rôle. Le script a été corrigé : fixture storefront temporaire et produit non-demo dans une transaction rollback-only, puis assertion sur `mutation_receipts` après `RESET ROLE`. Sa réexécution n'a pas été autorisée par les contrôles de sécurité de l'outil ; ce test reste donc **non validé**.

### Parcours rôles / e-commerce — inspection du code
- Le routeur racine expose le catalogue public et le compte client séparément des routes staff.
- Les clients utilisent `CustomerAccountPage` (OTP/magic link, commandes, suivi et annulation), tandis que `AuthGate` charge exclusivement les rôles du personnel (`owner/admin/manager/cashier/courier`).
- Un utilisateur sans membership actif qui ouvre l'espace staff reçoit le flux de demande d'accès ; il peut revenir à la boutique publique. La séparation client/personnel est présente dans le routage et les types.
- La commande publique exige une session client ; le bouton de checkout redirige vers le compte client lorsqu'elle manque.

### CI / publication
Le commit de test SQL a déclenché une nouvelle CI ; Web/TypeScript/tests domaine/build web sont réussis, Android et Windows étaient encore en cours au dernier relevé. Pages était en cours. Aucune GitHub Release ni aucun artefact de livraison n'a été constaté.


## Reprise du 13 décembre — schéma réel et contrat TypeScript

- Refetch de `main` : HEAD avant cette reprise `07503af4090c5a82d2e8bca4deb8319952c7a4d8`.
- Base réelle `mevzxtxsctuxmogywwyw`, ACTIVE_HEALTHY, PostgreSQL 17.12.
- Catalogue : 68 tables publiques, RLS activé sur les 68, 204 policies, 44 fonctions SECURITY DEFINER, 71 entrées migration.
- Tables RLS sans policy (5) : `cloud_outbox`, `mutation_receipts`, `pos_cart_drafts`, `schema_versions`, `sync_cursors`. Elles ne sont pas à ouvrir par une policy générique ; vérifier les GRANTs et les seuls chemins RPC/infrastructure.
- `src/lib/database.types.ts` a été régénéré depuis la base réelle et commité. Validation structurelle : 68 tables et 45 fonctions, noms identiques à l'ancien fichier ; le contenu reflète les colonnes/relations/retours SQL actuels.
- `supabase/legacy/0001_initial_schema.sql` est un schéma historique Firebase incompatible, pas une baseline. Son en-tête a été clarifié pour interdire toute réapplication.
- Migrations : 61 fichiers locaux contre 71 entrées distantes, 10 noms historiques sans fichier correspondant, 5 timestamps locaux dupliqués. La baseline doit être extraite via `supabase db pull` avec CLI authentifiée ou dump PostgreSQL autorisé. Aucune migration distante n'a été exécutée durant cette reprise.
- Security Advisor : 2 RPC catalogue publiques SECURITY DEFINER, 40 fonctions SECURITY DEFINER accessibles à authenticated, 8 alertes initplan, protection leaked password désactivée. Ne pas révoquer globalement les 40 RPC métier ; auditer leur contrôle interne une par une.
- CI du commit types : Web réussi, Android réussi, Windows encore en cours ; Pages en cours au dernier relevé.


### Rectification du rapprochement migrations — table exhaustive

Le rapprochement par nom exact ou suffixe révèle une nuance : 20 lignes distantes ont le nom local complet (timestamp inclus) stocké dans la colonne `name`, tandis que 41 lignes correspondent au suffixe local. Il reste 10 entrées distantes sans correspondance directe, dont un candidat de renommage possible vers `membership_requests_multi_org_scope`. Un nom distant `system_owner_initial_organization_admin_assignment` est présent sous deux versions. Le détail des 71 lignes est dans `docs/MIGRATION_RECONCILIATION.md`. Les 5 préfixes locaux dupliqués et l'unique fichier local non mappé sont explicités. La baseline n'est pas récupérable via le connecteur MCP seul : il faut un `db pull` ou dump autorisé, sans push/reset/repair.

## 2026-12-13 — Clôture fonctionnelle du noyau DEMO-SCRAPER / métriques produit

HEAD de travail avant la présente mise à jour : `9a8a8d3b15054a5d57c4f6d55b60838bd1d0e9a1` (les mises à jour documentaires sont commitées directement sur `main`).

- Catalogue Supabase confirmé : 28 fiches `DEMO-SCRAPE-*` dans Plomberie (23 CAD, 5 Energical), descriptions/images source présentes, aucune fiche active/publique, prix/coût commerciaux à zéro, aucun mouvement/solde de stock non nul. Aucun nouvel import nécessaire pour les 23 CAD redécouverts ; idempotence conservée.
- MBB : parseur mono-page ajouté, sourceId dérivé de la référence fabricant, URL de provenance `/#product-<REFERENCE>`. Validation source partagée entre UI et Edge Function, vérification indépendante du RPC privé. Tests de référence discordante.
- Migration additive appliquée : version distante `20261213110129`, nom `demo_product_import_mbb_homepage_anchor_urls`; fichier local `20261213110000_demo_product_import_mbb_homepage_anchor_urls.sql`. Le runner MCP a attribué une version distante décalée de 129 secondes ; correspondance par suffixe et contenu vérifiée. Ne pas renommer/réparer automatiquement, baseline globale toujours non reproductible.
- Edge Function `import-demo-products` déployée version 4, active, `verify_jwt=true`. Pas d'import authentifié de nouveaux produits pendant cette passe.
- Tests SQL rollback-only exécutés avec succès : `demo_product_import.sql`, `public_storefront_metrics.sql`. Assertions storefront : stock dispo 9, commandes actives 4, achetés 5, aucune PII ni coût dans le payload public.
- Dashboard : le rapport marge ne suppose plus un coût d'achat de 70 % ; marge non calculable si coûts manquants. Tests unitaires vérifient la disponibilité, les commandes actives, les achats livrés, la fréquence POS/Web et l'exclusion des commandes annulées.
- Workflow scraper run `49101988334` : CAD 23/23, Energical HTTP 403, MBB `fetch failed`. Le workflow n'absorbe plus les erreurs réseau ; run en échec pour les sources bloquées, artefact CAD conservé. Ne pas contourner WAF/TLS/robots.
- Les deux vitrines sont actuellement activées/listées publiquement (`public_storefront_enabled=true`) mais renvoient zéro produit chacune. Aucun flag de publication modifié ; les produits démo sont exclus.
- CI run `49102015109` : TypeScript, tests domaine/scraper et build Web réussis ; Android réussi (APK debug 9,92 Mo) ; Windows NSIS en cours au dernier contrôle. Pages run `49102015112` réussi.

**État : noyau fonctionnel du chantier 1 livré ; extension live MBB/Energical, droits de réutilisation et recette visuelle avec compte Owner/Admin restent bloqués par des prérequis externes.** Fournir un accès réseau/export/API explicitement autorisé pour poursuivre sans contourner les protections des sites.



## Reprise prioritaire — Populate remplace le chantier Scraper (13/12/2026)

Ne pas reprendre les anciens objectifs de scraping CAD/Energical/MBB. Le besoin validé est un bouton « Populate » dans le Backoffice qui génère les données de démonstration directement dans PostgreSQL. Les sources externes et les scrapers ne font plus partie du parcours fonctionnel.

### État du code
- src/components/PopulatePanel.tsx ajouté : presets Petit/Standard/Complet, génération, liste des lots, nettoyage confirmé et rechargement.
- src/components/BackofficeView.tsx : onglet populate, lazy loading, Owner/Admin only.
- Migration 20261213130000_populate_demo_data.sql : lots, produits/catégories/marques, stock, clients, commandes web actives/livrées, RPC Populate/list/cleanup et storefront autorisant uniquement les produits Populate.
- Migration 20261213131500_populate_cleanup_preserve_ledger.sql : conservation du stock ledger append-only et archivage des produits au nettoyage.
- Migration 20261213132000_populate_cleanup_retry_status.sql : nettoyage partiel reprenable.
- Test supabase/tests/populate_demo_data.sql exécuté en rollback-only avec succès sur l'organisation POS, y compris l'idempotence et la conservation du ledger.

### Contraintes non négociables
- Populate est autonome : pas de fetch web, scraper, API externe ou données copiées de CAD/Energical/MBB.
- RLS/RBAC et scope organisation côté serveur ; aucun service-role dans le frontend.
- Transaction PostgreSQL complète, idempotence, audit et lot identifié.
- Produits Populate actifs/publics pour la démonstration ; storefront ne les affiche que si la boutique est publiée. Les anciens produits scraper restent exclus.
- Inventaire in_progress bloque les mouvements ; ne jamais contourner stock_movements_guard_active_count.
- Le ledger stock_movements est append-only. Nettoyage = suppression des commandes sans activité, suppression des clients non référencés, mouvements compensatoires, soldes à zéro, archivage/dépublication des produits et désactivation des catégories. Ne jamais supprimer ou modifier les mouvements.
- Les commandes qui ont un tracking postérieur, un retour, une collecte COD ou un historique sont protégées ; les produits utilisés par opérations métier non-Populate sont protégés.
- Le lot historique DEMO-SCRAPE-* est distinct et doit être audité/nettoyé séparément.

### Preuves et reste à faire
- Test SQL rollback-only : 12 produits, 6 clients, 8 commandes (6 actives, 2 livrées), 12 stocks, mouvements initiaux/livraisons ; cleanup réussi et ledger conservé.
- Le dépôt Plomberie avait un inventaire en cours ; Populate a correctement échoué stock_count_in_progress. La recette a été faite sur l'organisation POS sans inventaire actif.
- Vérifier CI run 49104508807 et Pages 49104508798 sur le dernier HEAD.
- Faire la recette UI Owner/Admin authentifiée et vérifier le storefront ; tester Windows Tauri et Android APK. Ne pas déclarer ces essais réels couverts par les tests SQL/CI.
- Les ventes POS, achats et retours ne sont pas encore générés par Populate : ne pas insérer directement dans les tables financières. Ajouter ces scénarios uniquement en réutilisant les RPC métier atomiques.



## Complément final — Populate et retrait de l'ancien scraper (13/12/2026)

- Migrations supplémentaires : 20261213133000 (fulfillment_mode home_delivery), 20261213134000 (protection des clients référencés par un panier), 20261213135000 (protection des commandes dont les produits sont référencés hors Populate). Versions distantes respectives : 20261213114012, 20261213114123, 20261213114248.
- Le test SQL rollback-only vérifie désormais les trois presets, l'idempotence, les ACL anon, le refus d'un utilisateur non membre, les quantités de stock et réservations, la somme du ledger, les métriques e-commerce publiques, le nettoyage complet, la protection des paniers et la reprise d'un cleanup partiel.
- Standard et Complet testés en rollback-only avec succès ; aucune donnée de test n'est restée persistante.
- Workflow scraper, commande npm demo:scrape, scripts de scraping et panneau DemoProductImportPanel supprimés. Les docs scraper/import sont archivés. Conserver uniquement les anciennes migrations/RPC nécessaires à l'audit et au nettoyage éventuel des anciens lots DEMO-SCRAPE-*.
- CI Web/typecheck/tests/build a réussi sur runs 49105416476 et 49105475040. Les jobs Android/Windows ont été annulés par des commits ultérieurs ; déclencher et vérifier une CI complète sur le HEAD stabilisé, puis Pages.
- Ne pas lancer Populate automatiquement : l'opération est explicite depuis le Backoffice. Ne pas insérer de ventes POS ou d'achats directement ; ces scénarios devront réutiliser leurs RPC transactionnelles et avoir une stratégie d'archivage/ledger spécifique.


## Extension Populate — fournisseurs et réception d'achats (13/12/2026)

Le lot Populate couvre désormais également l'approvisionnement, en s'appuyant sur les tables métier existantes `suppliers`, `purchase_orders`, `purchase_order_lines` et `goods_receipts` (aucune table parallèle de démonstration).

- Trois fournisseurs fictifs par lot, codes uniques `POP-<batch>-SUP-xx`, contacts `example.invalid`, adresse/wilaya synthétiques et notes explicitement DEMO.
- Trois bons réceptionnés et douze lignes (quantités commandées = reçues), trois entêtes de réception et douze mouvements `purchase_receipt`.
- Coûts, TVA, sous-totaux et totaux calculés de façon cohérente en DZD. Les mouvements d'entrée alimentent le même ledger que le stock initial et les livraisons e-commerce.
- Les UUID fournisseurs/achats/réceptions sont tracés dans `demo_population_batches`; les compteurs sont visibles dans Populate.
- Cleanup ne supprime pas les documents d'achat/réception ni les mouvements append-only : il désactive seulement les fournisseurs non utilisés hors lot, archive les produits, dépublie le catalogue et compense les soldes. Une ligne d'achat hors lot protège le produit.
- Migrations appliquées : `20261213143000_populate_suppliers_and_purchases`, `20261213144000_populate_supplier_result_counts`, `20261213144500_populate_home_delivery_alignment`, `20261213145500_populate_customer_cart_guard`.
- Test SQL rollback-only complet réussi après extension. Rejouer ce test après toute évolution des statuts/relations d'achat. La CI complète et la recette UI/appareils sur le HEAD final restent à vérifier.
