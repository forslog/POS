# Cahier des charges --- POS multi-postes, e-commerce et applications multiplateformes

**Version :** 1.0 --- 11 décembre 2026\
**Statut :** spécification initiale --- décisions structurantes
définies, paramètres métier à confirmer\
**Public cible :** agents IA de développement (OpenCode, Codex, Claude
Code, Gemini, etc.), architectes et développeurs\
**Langue de travail :** français pour la documentation ; noms techniques
en anglais dans le code.

------------------------------------------------------------------------

## 0. Instructions impératives pour l'agent IA

Tu interviens comme architecte logiciel senior, ingénieur Rust,
spécialiste PostgreSQL, systèmes distribués, applications offline-first,
sécurité et CI/CD.

Ta mission est de concevoir, implémenter, tester et documenter un
produit commercial complet comprenant :

1.  un logiciel de caisse POS multi-postes ;
2.  un back-office de gestion commerciale ;
3.  un site web e-commerce ;
4.  une application e-commerce Android ;
5.  une application de caisse/gestion utilisable sur Windows, Web et PWA
    ;
6.  une infrastructure de données synchronisée, tolérante aux coupures
    réseau et adaptée à plusieurs utilisateurs simultanés.

### Règles non négociables

-   **Rust est le langage principal et unique du métier.** Les règles
    métier, modèles, validation, calculs, synchronisation, accès aux
    données, permissions et traitements doivent être écrits en Rust.
-   Ne pas introduire Node.js, Python, PHP, Java ou C# comme backend
    métier.
-   Les composants imposés sont Firebase Authentication pour l'identité,
    et Supabase pour PostgreSQL, API de données, Realtime et Storage.
-   Aucune clé `service_role`, clé privée Firebase ou secret
    d'administration ne doit être embarqué dans une application cliente.
-   Le fonctionnement local doit continuer pendant une coupure Internet,
    dans les limites explicitement définies par les règles de sécurité
    et de stock.
-   Une opération commerciale confirmée ne doit jamais disparaître
    silencieusement.
-   Toute mutation locale doit être transactionnelle et enregistrée dans
    une Outbox durable avant d'être considérée comme persistée.
-   Toute mutation distante doit être autorisée par RLS et/ou par une
    fonction SQL transactionnelle sécurisée.
-   Pas de synchronisation naïve « dernier arrivé gagnant » pour les
    ventes, paiements, mouvements de stock ou écritures financières.
-   Pas de données de démonstration, établissement fictif ou compte
    administrateur codé en dur dans les builds de production.
-   Ne pas déclarer une fonctionnalité terminée sur la seule base d'une
    compilation réussie.
-   Chaque chantier doit avoir des critères d'acceptation, des tests
    reproductibles et des preuves.
-   Ne pas remplacer une technologie ou modifier le modèle de données
    sans documenter le motif, les impacts, la migration et les tests.
-   Ne jamais lancer une migration destructive sans sauvegarde,
    stratégie de restauration et test de migration.
-   Toute décision incertaine doit être inscrite dans
    `docs/DECISIONS.md`, avec options, risques et décision proposée. Ne
    pas inventer une réponse métier.

### Méthode de travail attendue

1.  Inspecter le dépôt existant avant toute modification.
2.  Identifier les contraintes du projet, les outils, les versions et
    les conventions déjà en place.
3.  Créer ou mettre à jour `docs/PROJECT_SPEC.md`,
    `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`,
    `docs/SYNC_PROTOCOL.md`, `docs/SECURITY.md`, `docs/TEST_PLAN.md` et
    `docs/DECISIONS.md`.
4.  Définir les contrats et schémas avant de développer les écrans.
5.  Implémenter par vertical slices : base de données → domaine Rust →
    synchronisation → UI → tests.
6.  Compiler et tester chaque étape, puis exécuter la suite complète.
7.  Mettre à jour `docs/WORKLOG.md` avec les chantiers `À faire`,
    `En cours`, `Bloqué`, `Terminé`, les commits, résultats de tests,
    risques et prochaine action.
8.  Ne pas masquer un test en échec, désactiver un lint ou réduire une
    assertion pour obtenir artificiellement un build vert.
9.  À chaque session, relire le dépôt et le worklog réel avant de
    poursuivre. Ne pas se fier à une ancienne synthèse.
10. Livrer des versions testables et des notes de version. Une
    compilation CI n'est pas une publication.

------------------------------------------------------------------------

## 1. Vision du produit

Construire une plateforme de commerce unifiée, simple pour un débutant,
mais robuste pour une activité professionnelle.

Le même catalogue, les mêmes clients, les mêmes stocks, les mêmes tarifs
et les mêmes commandes doivent alimenter :

-   les ventes en magasin via POS ;
-   la gestion de plusieurs caisses et terminaux ;
-   le site e-commerce public ;
-   l'application mobile e-commerce ;
-   les tableaux de bord du propriétaire et des gérants.

Le produit doit pouvoir commencer avec un seul poste et évoluer vers
plusieurs postes, utilisateurs, magasins et dépôts sans réécriture de
l'architecture.

### Principes produit

-   Interface compréhensible sans formation technique.
-   Parcours de vente extrêmement court.
-   Recherche instantanée de produits et clients.
-   Actions fréquentes accessibles en un ou deux gestes.
-   Mode tactile et clavier/scanner.
-   Indication claire de l'état réseau et de synchronisation.
-   Aucune perte de vente en cas de fermeture brutale de l'application.
-   Permissions explicites, appliquées aussi côté serveur.
-   Performances stables sur du matériel Windows et Android courant.
-   Accessibilité, responsive design, internationalisation et formats
    locaux.

### Périmètre fonctionnel

**POS :** ouverture/fermeture de caisse, ventes, retours,
remboursements, remises, paiements, reçus, tiroir-caisse, sessions de
caisse, mouvements de stock, historique et rapports.

**Gestion :** produits, variantes, catégories, marques, codes-barres,
fournisseurs, achats, réceptions, inventaires, clients, utilisateurs,
rôles, magasins, dépôts, taxes, promotions, dépenses et rapports.

**E-commerce :** catalogue public, recherche, filtres, fiches produits,
panier, commande, compte client, adresses, suivi de commande, coupons et
gestion du contenu.

**Administration :** abonnement éventuel, quotas, magasins, appareils,
utilisateurs, journal d'audit, paramètres, sauvegardes et supervision de
synchronisation.

------------------------------------------------------------------------

## 2. Architecture technologique proposée

### 2.1 Choix de référence

  -----------------------------------------------------------------------
  Domaine                 Choix proposé           Rôle
  ----------------------- ----------------------- -----------------------
  Langage                 Rust stable             Métier, domaine,
                                                  persistance, sync et
                                                  services

  UI multiplateforme      Dioxus                  UI partagée Web,
                                                  Windows et Android

  Web                     Dioxus Web + WASM       Back-office et
                                                  storefront

  PWA                     Dioxus Web + manifest + Installation et cache
                          Service Worker          applicatif

  Windows                 Dioxus Desktop          Application de caisse
                                                  et gestion

  Android                 Dioxus Mobile           POS mobile et
                                                  application e-commerce

  DB serveur LAN          PostgreSQL local        Base opérationnelle
                                                  multi-utilisateur

  Cache client natif      SQLite                  Cache et Outbox offline

  Cache client Web/PWA    IndexedDB ou SQLite      Cache navigateur et
                          WASM/OPFS                Outbox offline limitée

  DB cloud                Supabase PostgreSQL     Données cloud et
                                                  e-commerce

  Authentification        Firebase Authentication Connexion, identité et
                                                  sessions

  API serveur LAN         Service HTTP Rust       CRUD métier et
                                                  transactions locales

  API cloud               Supabase Data           Synchronisation cloud,
                          API/PostgREST et        e-commerce et RPC SQL
                          fonctions SQL RPC       

  Temps réel LAN          WebSocket/SSE Rust      Notifications aux clients

  Temps réel cloud        Supabase Realtime       Notifications cloud

  Fichiers                Supabase Storage        Images et documents
                                                  distants

  Sérialisation           Serde                   Contrats de données

  Accès SQL natif         SQLx ou rusqlite selon  Requêtes locales et
                          validation de           migrations
                          compatibilité           

  Tests                   cargo test, tests       Validation
                          d'intégration, tests    
                          E2E                     

  CI/CD                   GitHub Actions          Qualité, builds et
                                                  releases
  -----------------------------------------------------------------------

### 2.2 Pourquoi Dioxus

Dioxus permet de partager une grande partie de l'interface et du code
Rust entre WebAssembly, Windows et Android. Il réduit le risque de
maintenir quatre interfaces indépendantes.

**Réserve technique :** le rendu Desktop/Mobile peut utiliser une
WebView selon la cible. Le Web nécessite WebAssembly et les PWA
dépendent des API du navigateur. « Rust partout » signifie donc : 100 %
du domaine métier et des traitements applicatifs en Rust, avec
uniquement le minimum de glue nécessaire aux API natives, au navigateur,
au Service Worker et aux SDK imposés. Ne pas promettre une absence
absolue de JavaScript dans le navigateur.

Avant de figer la version de Dioxus, réaliser un spike technique sur les
quatre cibles : impression, scanner code-barres, stockage offline,
caméra, téléchargement d'images, notifications, clavier, packaging
Windows et APK. Si une fonction indispensable n'est pas fiable sur une
cible, documenter le contournement minimal.

### 2.3 Choix de la base : PostgreSQL local central + Supabase PostgreSQL + cache client SQLite

Le modèle retenu est **client–serveur centralisé sur le réseau local**, sans P2P.

- **PostgreSQL local sur le premier ordinateur installé** : base opérationnelle centrale de l'établissement. Toutes les caisses et tous les utilisateurs du LAN écrivent dans cette base via l'API Rust du serveur.
- **Supabase PostgreSQL** : base cloud distante. Le serveur LAN synchronise les données métier nécessaires, tandis que le storefront e-commerce utilise les services cloud selon les règles de cohérence définies.
- **SQLite sur Windows/Android clients** : cache local, données de consultation utiles et Outbox locale pour les actions offline autorisées. La base client ne devient jamais une autorité indépendante.
- **IndexedDB ou SQLite WASM/OPFS sur Web/PWA** : cache navigateur et file offline limitée, selon les capacités réellement validées des navigateurs.

PostgreSQL est choisi comme base centrale car son MVCC, ses transactions ACID, ses verrous de lignes, ses contraintes et sa gestion de connexions conviennent mieux aux écritures concurrentes de plusieurs caisses. Il ne garantit pas l'absence absolue de contention : l'API doit utiliser des transactions courtes, des index adaptés, un pool de connexions dimensionné et des opérations atomiques.

SQLite reste pertinent sur les clients car il est embarqué, léger, mature et transactionnel. Il n'est pas utilisé comme base partagée sur un dossier réseau : SQLite ne doit jamais être ouvert simultanément par plusieurs postes via SMB/NFS.

**Conséquence d'exploitation :** le premier ordinateur devient un serveur indispensable au fonctionnement LAN. Il doit rester allumé, connecté au réseau et protégé contre les arrêts non maîtrisés. Prévoir sauvegarde automatique, restauration documentée, supervision, démarrage automatique du service et procédure de migration vers un autre ordinateur. La haute disponibilité/failover automatique n'est pas incluse dans la première version.

### 2.3.1 Rôle du premier installateur et enrôlement des clients

- Le programme d'installation propose deux modes : `Installer le serveur` et `Connecter un poste client`.
- Le premier poste configuré pour un établissement initialise PostgreSQL local, le service Rust, les migrations, l'identifiant d'établissement et les paramètres réseau.
- Le serveur affiche une adresse LAN et un code d'appairage à usage limité (PIN/QR) pour enrôler les nouveaux clients.
- Un client ne peut rejoindre qu'un établissement après authentification Firebase et validation du code d'appairage par le serveur.
- Le serveur attribue un `device_id`, enregistre l'appareil, son rôle technique et ses autorisations. Révocation possible par Owner/Admin autorisé.
- L'adresse du serveur doit être stable : réservation DHCP ou IP fixe configurée, découverte LAN facultative et saisie manuelle toujours disponible.
- Les communications LAN doivent être authentifiées et chiffrées lorsque possible (HTTPS avec certificat local géré proprement, ou tunnel sécurisé). Ne jamais considérer le réseau Wi-Fi comme une zone de confiance.
- Un deuxième serveur ne doit pas s'initialiser spontanément pour le même établissement. La restauration ou migration serveur doit suivre une procédure explicite avec contrôle d'identité et sauvegarde.

### 2.3.2 Répartition des responsabilités

**Serveur LAN Rust :** API métier, validation des permissions, transactions PostgreSQL locales, gestion des sessions de caisse, stock, ventes, audit, cache média et synchronisation cloud.

**Clients :** interface Dioxus, authentification Firebase, cache local, lecture optimisée, Outbox locale temporaire en cas de perte de liaison LAN, impression/scanner selon les capacités de l'appareil.

**Supabase Cloud :** Firebase Auth fédéré, PostgreSQL cloud, RLS, Realtime, Storage, commandes e-commerce et données accessibles hors LAN.

Les clients ne se connectent jamais directement à PostgreSQL local ni ne reçoivent les identifiants SQL. Ils appellent exclusivement l'API Rust du serveur LAN. Les applications publiques e-commerce ne doivent jamais dépendre d'une adresse IP privée du magasin.

### 2.3.3 Comportement en cas de panne

- **Internet coupé, serveur LAN actif :** POS et gestion LAN continuent ; le serveur conserve une Outbox cloud durable et synchronise à la reconnexion.
- **Client déconnecté du LAN :** le client peut consulter son cache et mettre en attente uniquement les commandes explicitement autorisées offline. À la reconnexion, il les soumet au serveur avec idempotence et contrôle de version.
- **Serveur LAN arrêté :** les clients ne peuvent plus effectuer les opérations centrales. Ils passent en lecture cache ou mode dégradé contrôlé. Ne pas promettre une caisse multi-postes complète si le serveur est indisponible.
- **Supabase indisponible :** les opérations LAN continuent ; la synchronisation cloud est différée.
- **Serveur perdu ou disque défaillant :** restauration depuis sauvegarde. La procédure et le RPO/RTO doivent être définis et testés.

### 2.4 Bibliothèques à évaluer avant décision finale

-   `sqlx` : requêtes asynchrones et typées, migrations et compatibilité
    PostgreSQL/SQLite selon features.
-   `rusqlite` : accès SQLite direct pour les caches clients natifs, mature et simple ; vérifier le modèle d'exécution choisi.
-   `sqlx` PostgreSQL : accès à PostgreSQL local du serveur et éventuellement Supabase via API serveur ; ne jamais exposer les connexions SQL aux clients.
-   `sea-query` : construction de requêtes si une abstraction multi-SGBD
    est réellement nécessaire.
-   `serde` : sérialisation.
-   `uuid` : identifiants distribués.
-   `chrono` ou `time` : dates, avec stockage UTC.
-   `reqwest` ou client HTTP compatible WASM : API REST.
-   client WebSocket compatible avec chaque cible : Realtime.
-   `image` : traitement d'images côté Rust si nécessaire.

Ne pas multiplier les abstractions. Choisir une seule stratégie d'accès
local, une seule stratégie HTTP et une seule représentation des modèles.
Toute bibliothèque doit être évaluée sur licence, maintenance, taille
binaire, sécurité, support WASM et Android/Windows.

------------------------------------------------------------------------

## 3. Authentification et sécurité Firebase / Supabase

### 3.1 Répartition stricte

**Firebase Authentication uniquement :** - inscription et connexion ; -
email/mot de passe et fournisseurs externes si activés ; - récupération
de compte ; - renouvellement et validation de session ; - identité
Firebase UID.

**Supabase uniquement pour les données :** - PostgreSQL ; - RLS ; - Data
API ; - Realtime ; - Storage ; - RPC SQL transactionnelles.

Ne pas utiliser Firestore, Firebase Storage, Firebase Functions ou
Firebase Database pour les données métier.

### 3.2 Intégration officielle Firebase Auth → Supabase

Configurer l'intégration Third-Party Auth Firebase dans le projet
Supabase. Les requêtes Supabase doivent présenter le Firebase ID token
comme Bearer token. Vérifier le token à chaque renouvellement selon les
règles du SDK/API.

Points impératifs issus de la documentation Supabase :

-   le Firebase UID est le claim `sub` et doit être stocké en `text`,
    pas supposé être un UUID ;
-   le JWT doit contenir le claim `role: authenticated` pour être traité
    comme utilisateur authentifié par les APIs Supabase ;
-   activer l'intégration Firebase dans les paramètres Third-Party Auth
    du projet ;
-   créer les politiques RLS avec le bon `sub` ;
-   ne jamais faire confiance à un rôle reçu depuis le client sans
    contrôle serveur.

La gestion du custom claim `role` doit être définie dès le provisioning
des utilisateurs. Utiliser un processus d'administration fiable avec
Firebase Admin SDK exécuté dans un environnement privé, ou un mécanisme
Firebase officiellement supporté. Ne jamais placer le secret Admin SDK
dans le client. Si une Cloud Function est envisagée, elle doit être
limitée à l'administration des claims et ne doit pas devenir le backend
métier.

### 3.3 Modèle d'autorisation

Le rôle applicatif n'est pas le claim technique `role: authenticated`.

Le rôle métier est stocké dans les tables d'organisation et d'adhésion,
par exemple `organization_members.role`. Les permissions doivent être
vérifiées : 1. dans l'interface pour guider l'utilisateur ; 2. dans les
cas d'usage Rust ; 3. dans les politiques RLS et les fonctions SQL pour
empêcher les accès directs non autorisés.

Le client ne peut jamais s'attribuer un rôle, changer son abonnement,
augmenter ses quotas ou modifier les limites d'un autre utilisateur.

### 3.4 Sécurité minimale

-   RLS activée sur toutes les tables exposées.
-   Isolation stricte par `organization_id` et contrôle d'appartenance.
-   Vérification de l'appartenance au magasin/dépôt pour les opérations
    concernées.
-   Buckets privés par défaut ; images publiques uniquement si elles
    sont destinées au storefront.
-   URLs signées pour les médias privés.
-   Validation MIME, extension, taille, dimensions et empreinte des
    fichiers.
-   Protection contre IDOR, injection SQL, rejeu, doublons et élévation
    de privilèges.
-   Secrets uniquement dans les variables sécurisées du CI et les
    environnements serveur.
-   Journal d'audit append-only pour les opérations sensibles.
-   Rate limiting et protection anti-abus pour le storefront et les
    endpoints exposés.
-   Sauvegardes PostgreSQL et procédure de restauration testée.
-   Chiffrement des données sensibles en transit et au repos selon les
    capacités des services.
-   Les logs ne doivent pas contenir de tokens, mots de passe, secrets
    ou données de paiement sensibles.

------------------------------------------------------------------------

## 4. Organisation multi-entreprise et multi-magasins

Le système doit supporter plusieurs organisations indépendantes dans une
même installation logicielle.

Hiérarchie proposée :

``` text
Organization
 ├── Members (utilisateurs et rôles)
 ├── Stores (magasins / points de vente)
 │    ├── Registers (caisses)
 │    └── Devices (terminaux)
 ├── Warehouses (dépôts)
 ├── Products / Categories / Variants
 ├── Customers / Suppliers
 ├── Orders / Sales / Payments
 ├── Stock movements
 └── Subscription / Entitlements
```

Un utilisateur peut appartenir à plusieurs organisations si le besoin
est confirmé. Un magasin peut avoir plusieurs caisses et plusieurs
appareils. Les stocks doivent être localisés par dépôt ou magasin, et
non stockés uniquement dans une colonne globale du produit.

Toute table métier doit porter le périmètre d'isolation approprié :
`organization_id`, et lorsque nécessaire `store_id`, `warehouse_id`,
`register_id` ou `created_by`.

Les clés étrangères composites ou les contraintes SQL doivent empêcher
de relier accidentellement des entités de deux organisations
différentes.

------------------------------------------------------------------------

## 5. Rôles et limites d'utilisation

### 5.1 Rôles demandés

  -----------------------------------------------------------------------
  Rôle                    Portée                  Responsabilités
  ----------------------- ----------------------- -----------------------
  Super Admin / Owner     Organisation entière    Paramètres, abonnement,
                                                  utilisateurs, magasins,
                                                  droits, rapports
                                                  globaux et
                                                  configuration

  Admin                   Organisation ou         Gestion opérationnelle,
                          magasins autorisés      produits, stocks,
                                                  utilisateurs selon
                                                  délégation, rapports

  Gérant                  Un ou plusieurs         Caisse, équipe,
                          magasins                inventaire, achats,
                                                  dépenses, remises selon
                                                  limites, rapports du
                                                  magasin

  Vendeur                 Caisses/magasins        Vente, recherche
                          affectés                produit, client,
                                                  paiement, ticket,
                                                  retours selon
                                                  autorisation
  -----------------------------------------------------------------------

**Décision à confirmer :** « Super Admin » peut désigner soit le
propriétaire d'une organisation, soit l'administrateur global de la
plateforme SaaS. Ces deux identités doivent être séparées. Le
propriétaire (`owner`) administre son entreprise ; le
super-administrateur plateforme est un rôle interne extrêmement
restreint, non attribuable depuis l'interface client.

### 5.2 Matrice de permissions initiale

  ------------------------------------------------------------------------------
  Fonction                    Owner          Admin         Gérant        Vendeur
  ------------------ -------------- -------------- -------------- --------------
  Voir les ventes            Toutes          Selon    Son magasin   Ses ventes /
                                         périmètre                       session

  Créer une vente               Oui            Oui            Oui            Oui

  Annuler une vente       Politique     Permission     Permission Non par défaut
  finalisée                  dédiée      explicite        limitée 

  Remboursement                 Oui     Permission         Limité Non par défaut

  Remise             Sans limite ou        Plafond        Plafond  Petit plafond
                            plafond   configurable   configurable   configurable
                       configurable                               

  Gérer les produits            Oui            Oui          Selon            Non
                                                       permission 

  Modifier les prix             Oui            Oui          Selon Non par défaut
                                                       permission 

  Gérer les stocks              Oui            Oui  Son périmètre   Consultation
                                                                   ou ajustement
                                                                        autorisé

  Gérer les                     Oui     Délégation      Équipe du            Non
  utilisateurs                                            magasin 

  Gérer les rôles               Oui     Délégation            Non            Non
                                           limitée                

  Configurer                    Oui Non par défaut            Non            Non
  l'organisation                                                  

  Consulter les             Globaux          Selon        Magasin         Résumé
  rapports                               périmètre                      autorisé

  Gérer                         Oui            Non            Non            Non
  abonnement/quota                                                

  Exporter les                  Oui     Permission         Limité            Non
  données                                                         
  ------------------------------------------------------------------------------

Cette matrice est un point de départ. Toutes les permissions doivent
être atomiques et configurables : `sales.create`, `sales.refund`,
`discount.apply`, `products.update_price`, `stock.adjust`, etc.

### 5.3 Limites et quotas

Ne pas coder les limites en dur dans les composants UI. Créer un système
d'entitlements et de quotas côté serveur.

Exemples de limites configurables : - nombre de magasins ; - nombre de
caisses ; - nombre d'utilisateurs actifs ; - nombre d'appareils ; -
nombre de produits ; - nombre de commandes mensuelles ; - stockage
d'images ; - accès aux rapports avancés ; - export comptable ; -
historique conservé ; - nombre de terminaux offline autorisés.

Distinguer : - **permission** : l'utilisateur a-t-il le droit de faire
l'action ? - **quota** : l'organisation a-t-elle encore de la capacité
? - **limite opérationnelle** : montant maximal de remise, remboursement
ou vente offline. - **abonnement** : quelles fonctionnalités sont
disponibles ?

Les contrôles critiques de quota doivent être atomiques côté PostgreSQL
pour éviter que deux postes consomment simultanément la dernière unité
disponible.

------------------------------------------------------------------------

## 6. Modèle de données métier

Créer un schéma PostgreSQL normalisé, documenté et versionné par
migrations.

### Tables de base proposées

**Organisation et accès** - `organizations` - `organization_members` -
`stores` - `warehouses` - `registers` - `devices` - `roles` -
`permissions` - `role_permissions` - `member_store_scopes` -
`subscriptions` - `entitlements` - `usage_counters`

**Catalogue** - `products` - `product_variants` - `categories` -
`brands` - `product_barcodes` - `product_prices` - `product_images` -
`tax_rates` - `promotions`

**Inventaire** - `stock_balances` (projection/cache calculé, pas source
comptable) - `stock_movements` (journal de référence) -
`stock_reservations` - `stock_transfers` - `stock_counts` -
`stock_count_lines` - `suppliers` - `purchase_orders` -
`purchase_order_lines` - `goods_receipts`

**Ventes et paiements** - `customers` - `sales` - `sale_lines` -
`payments` - `refunds` - `refund_lines` - `register_sessions` -
`cash_movements` - `receipts` - `discounts_applied`

**E-commerce** - `carts` - `cart_lines` - `customer_addresses` -
`web_orders` - `web_order_lines` - `order_status_history` - `coupons` -
`wishlists` (optionnel) - `shipping_methods` - `delivery_zones`

**Synchronisation et audit** - `sync_devices` - `sync_cursors` -
`mutation_receipts` ou table d'idempotence - `audit_logs` -
`outbox_events` côté local - `sync_conflicts` côté local et/ou distant -
`schema_versions`

### Règles de modélisation

-   UUID généré côté client pour les objets créés offline ; ne pas
    utiliser une séquence serveur comme unique stratégie
    d'identification.
-   Montants en unités monétaires mineures entières (ex. centimes si la
    devise l'exige), jamais en `float`.
-   Devise explicitement stockée avec les documents financiers.
-   Horodatages en UTC (`timestamptz`) ; afficher selon le fuseau du
    magasin.
-   Quantités décimales avec précision définie pour les produits vendus
    au poids/volume.
-   Un document finalisé est immuable ; correction par annulation,
    avoir, retour ou écriture compensatoire.
-   Les lignes de vente conservent un snapshot du nom, SKU, prix, taxe
    et remise au moment de la vente.
-   Le stock est calculé à partir d'un journal de mouvements traçable ;
    le solde est une projection reconstruisible.
-   Soft delete pour les données de référence lorsque nécessaire ;
    tombstones explicites pour la synchronisation.
-   Les suppressions financières ne doivent pas effacer l'historique.
-   Index composites commençant par les clés de filtrage usuelles
    (`organization_id`, `store_id`, date, statut).
-   Contraintes `CHECK`, `UNIQUE`, clés étrangères et transactions SQL
    pour préserver les invariants.

------------------------------------------------------------------------

## 7. Synchronisation offline-first

Cette partie est critique. Elle doit être conçue et testée avant
d'étendre les fonctionnalités.

### 7.1 Modèle de fonctionnement

Le serveur LAN détient la base opérationnelle centrale PostgreSQL. Les clients lisent et écrivent via l'API Rust du serveur. Les clients peuvent avoir un cache local et une Outbox temporaire pour absorber une perte de liaison LAN, mais aucune réplication P2P n'existe.

Flux POS connecté au LAN :

```text
Client Dioxus (Windows / Android / Web / PWA)
   | HTTPS LAN + Firebase ID token + device token
   v
API Rust du serveur principal
   | validation identité / rôle / magasin / quota
   v
Transaction PostgreSQL locale
   |-- vente / paiement / stock / audit
   |-- cloud_outbox durable
   v
Sync Engine Rust du serveur
   | push/pull idempotent
   v
Supabase API / RPC / Realtime / Storage
   |
PostgreSQL Cloud + RLS
```

Flux client temporairement déconnecté du serveur :

```text
UI client -> cache SQLite/IndexedDB + client_outbox
                         |
                 reconnexion au LAN
                         |
                 API Rust du serveur
                         |
             validation + idempotence
                         |
              PostgreSQL local central
```

Une vente est confirmée uniquement après validation et commit par le serveur LAN. Si le client ne joint plus le serveur, une commande stockée dans son Outbox reste « en attente locale » et n'est pas une vente confirmée du magasin.

### 7.2 Outbox durable côté serveur et Outbox temporaire côté client

**Outbox serveur vers Supabase :** chaque transaction métier qui doit être répliquée écrit, dans la même transaction PostgreSQL locale, un événement dans `cloud_outbox` :
- `event_id` UUID ;
- `organization_id`, `store_id`, `device_id`, `actor_uid` ;
- `entity_type`, `entity_id`, `operation` ;
- payload versionné et empreinte ;
- version/agrégat source ;
- `created_at`, `attempt_count`, `next_retry_at` ;
- statut (`pending`, `in_flight`, `acked`, `conflict`, `dead_letter`) et `last_error`.

**Outbox client :** en cas de perte de connexion LAN, le client peut conserver des commandes locales explicitement autorisées, avec `command_id`, utilisateur, appareil, type, payload versionné, date et état. À la reconnexion, le serveur revalide intégralement les droits, quotas, stock et versions. Le client ne peut pas imposer une transaction financière ni contourner les règles serveur.

L'interface distingue : « enregistré sur le serveur du magasin », « en attente locale d'envoi au serveur », « en attente de synchronisation cloud » et « synchronisé cloud ».

### 7.3 Idempotence

Chaque commande envoyée au serveur porte une clé d'idempotence stable.
Le serveur enregistre le résultat de la première exécution et renvoie le
même résultat lors des répétitions.

Une même clé ne peut jamais être réutilisée avec un payload différent.
Ce cas doit produire une erreur explicite et une alerte technique,
jamais écraser la première opération.

### 7.4 Réception des changements

Le serveur LAN reçoit les changements cloud nécessaires (notamment les commandes e-commerce, clients ou catalogue partagés) via un pull incrémental avec curseur durable. Supabase Realtime sert de signal de notification, pas de journal durable unique.

Les clients reçoivent les changements opérationnels depuis le serveur LAN via WebSocket/SSE ou polling incrémental avec curseur. Une perte de notification ne doit jamais entraîner une divergence permanente : chaque client doit pouvoir rattraper les changements depuis son dernier curseur confirmé.

Utiliser des journaux de changements durables et ordonnés par séquence serveur, avec pagination. Les curseurs ne progressent qu'après application transactionnelle des données correspondantes.

### 7.5 Conflits

Ne pas appliquer une règle globale « last write wins ».

Stratégie par type : - **Ventes finalisées :** append-only ; jamais
fusionner deux ventes. - **Paiements/remboursements :** opérations
idempotentes et compensatoires. - **Stock :** mouvements signés et
journalisés ; ne pas synchroniser uniquement un solde absolu. -
**Produits :** version optimiste ; conflit si deux modifications
incompatibles sur la même version. - **Clients/adresses :** fusion par
champ possible si les règles sont définies, sinon conflit explicite. -
**Paramètres de magasin :** contrôle de version et arbitrage
Owner/Admin. - **Paniers :** stratégie distincte, moins stricte que les
documents financiers.

Chaque conflit doit conserver les deux versions ou les éléments
nécessaires à sa résolution, identifier les appareils et utilisateurs
concernés et proposer une résolution explicite à un utilisateur
autorisé.

### 7.6 Stock et ventes simultanées

Une vente créée offline ne peut pas garantir à elle seule que le stock
global reste positif si plusieurs appareils vendent le dernier article
sans réseau.

Prévoir des politiques : 1. mode connecté : validation atomique du stock
côté PostgreSQL ; 2. mode offline : stock local connu avec limite de
vente offline configurable ; 3. produits critiques : blocage de la vente
offline ou réservation préalable ; 4. retour de synchronisation :
détection de stock négatif et tâche de résolution/audit, jamais
suppression de la vente.

Pour éviter la survente, possibilité d'allouer des quotas de stock
offline par appareil/caisse. Cette allocation doit être réservée côté
serveur avant la coupure. Le choix métier (autoriser stock négatif ou
non) est à confirmer.

### 7.7 Ordre et reprise

-   Backoff exponentiel avec jitter.
-   Reprise après crash.
-   Timeout et annulation propre.
-   Limite de taille des lots.
-   Compression si utile.
-   Dead-letter queue consultable.
-   Checkpoint transactionnel du curseur.
-   Pull paginé.
-   Push avec ACK explicite.
-   Ne supprimer les événements locaux qu'après ACK durable.
-   Les tombstones doivent être conservés assez longtemps pour les
    appareils retardataires.
-   Migration locale atomique et sauvegarde avant changement de schéma.
-   Détection des versions client incompatibles.

### 7.8 Réseau local multi-postes — architecture retenue

- Un seul serveur principal par établissement en première version : le premier ordinateur installé en mode serveur.
- Tous les clients communiquent avec ce serveur via une API Rust sécurisée sur le LAN.
- Aucun P2P, aucune découverte de pair pour échanger des données, aucun leader dynamique et aucune réplication multi-maître.
- PostgreSQL local sur le serveur est l'autorité opérationnelle pour les ventes POS du magasin.
- Supabase Cloud est la destination de synchronisation et la plateforme de données du storefront e-commerce.
- Realtime informe les clients des changements ; les clients récupèrent les données manquantes via API/cursor durable.
- Le serveur doit être joignable par DNS local ou IP stable. Prévoir une page de diagnostic réseau.
- Le serveur local est un point unique de défaillance. Sauvegarde, restauration, UPS recommandé et procédure de remplacement sont obligatoires.
- Une évolution future vers un serveur de secours peut être étudiée, mais pas de bascule automatique avant une conception spécifique de réplication PostgreSQL et de fencing anti-split-brain.

------------------------------------------------------------------------

## 8. Images et fichiers : local + Supabase Storage

### 8.1 Principe

-   L'image sélectionnée est copiée dans un stockage local géré par
    l'application.
-   L'UI affiche immédiatement la copie locale.
-   Un événement d'upload est ajouté à une file durable.
-   L'image est envoyée vers Supabase Storage en tâche de fond.
-   Après confirmation, la base distante reçoit les métadonnées et le
    chemin Storage.
-   Les autres appareils téléchargent l'image à la demande et la mettent
    en cache local.

Ne jamais stocker les octets d'une image directement dans une ligne de
produit, sauf miniature très spécifique et justifiée.

### 8.2 Métadonnées

Pour chaque média : - `media_id` UUID ; - `organization_id` ; -
`entity_type` et `entity_id` ; - `bucket` ; - `object_path` ; -
`mime_type` ; - `size_bytes` ; - `width`, `height` ; - `sha256` ; -
`created_by` ; - `created_at` ; - état de synchronisation.

### 8.3 Optimisation

-   Générer des miniatures et variantes adaptées aux usages.
-   Préférer WebP/AVIF si les cibles le supportent, conserver un
    fallback.
-   Charger les images à la demande.
-   Pagination et lazy loading des listes.
-   Éviter de télécharger toutes les images au démarrage.
-   Cache LRU avec taille maximale configurable.
-   Déduplication par hash si cela ne compromet pas l'isolation.
-   Nettoyage des uploads orphelins par tâche contrôlée.
-   Ne pas supprimer un fichier distant avant validation de l'absence de
    références.
-   Reprise d'upload après coupure.
-   Afficher l'état upload/sync dans l'interface d'administration.

------------------------------------------------------------------------

## 9. UX/UI : simple pour les débutants

Les images de référence mentionnées dans la demande ne sont pas
présentes dans les pièces jointes accessibles au moment de la rédaction.
L'agent devra demander les images ou les importer dans
`docs/design/references/` avant de prétendre reproduire leur style.

### Principes UX

-   Interface claire, visuelle, sans surcharge.
-   Navigation latérale sur grands écrans ; navigation compacte sur
    mobile.
-   Actions principales visibles et cohérentes.
-   Libellés métier simples, icônes accompagnées de texte.
-   Assistant de première configuration : organisation, magasin, caisse,
    devise, taxes, premier produit et premier utilisateur.
-   Écrans vides qui expliquent quoi faire et proposent une action.
-   Confirmation uniquement pour les actions réellement destructrices ou
    sensibles.
-   Recherche globale avec raccourci clavier.
-   Formulaires courts, validation immédiate et erreurs compréhensibles.
-   Aide contextuelle et onboarding progressif.
-   Modes clair/sombre.
-   Design responsive et tactile.
-   Support clavier, scanner code-barres et navigation accessible.

### Écran POS

Disposition recommandée : - zone principale : recherche, catégories et
grille de produits ; - panneau panier toujours visible sur desktop ; -
panier en panneau/écran dédié sur mobile ; - total et action « Encaisser
» très visibles ; - choix du client facultatif ; - choix du mode de
paiement rapide ; - remise accessible selon permission ; - ticket
imprimable ou partageable ; - indicateur discret mais clair du statut
offline/sync.

Ne pas obliger le vendeur à parcourir plusieurs écrans pour une vente
standard.

### Back-office

Navigation par domaines : - Tableau de bord - Caisse / Ventes -
Produits - Stock - Achats / Fournisseurs - Clients - Commandes
e-commerce - Rapports - Équipe / Permissions - Magasins / Caisses -
Paramètres

### E-commerce

-   Mobile-first.
-   Recherche et filtres rapides.
-   Images optimisées.
-   Panier persistant.
-   Checkout court.
-   Statuts de commande compréhensibles.
-   Le catalogue public ne doit jamais exposer les données internes,
    marges, coûts ou informations personnelles.

### Performance UX

-   Pagination serveur et listes virtualisées/lazy.
-   Recherche avec debounce.
-   Pas de chargement intégral du catalogue.
-   Cache local des données fréquemment consultées.
-   États de chargement/squelette.
-   Éviter les reconstructions globales : état local par domaine et
    mises à jour ciblées.
-   Optimistic UI uniquement lorsque la compensation et l'échec sont
    gérés.
-   Mesurer le temps d'ouverture POS, recherche produit, ajout panier,
    validation vente et reprise sync.

------------------------------------------------------------------------

## 10. Modules fonctionnels et ordre de livraison

### Phase 0 --- Cadrage et validation technique

-   Inventaire du dépôt et des outils.
-   Validation Dioxus sur Web/PWA, Windows et Android.
-   Spike SQLite natif + navigateur.
-   Spike Firebase JWT → Supabase RLS.
-   Spike Supabase Realtime depuis Rust.
-   Test d'impression Windows/Android.
-   Tests de stockage et upload d'images offline.
-   ADR pour chaque choix structurant.

**Critère de sortie :** une preuve de faisabilité sur les quatre
plateformes, sans implémenter prématurément tout le produit.

### Phase 1 --- Fondations

-   Workspace Cargo organisé par crates.
-   Domaine Rust indépendant de l'UI.
-   Modèles et validations.
-   Migrations SQLite et PostgreSQL.
-   Firebase Auth.
-   Organisation, membres, rôles, magasins, appareils.
-   RLS et tests d'isolation multi-tenant.
-   CI lint, format, tests et builds.

### Phase 2 --- Catalogue et stock

-   Produits, variantes, catégories, codes-barres.
-   Prix et taxes.
-   Images locales et Storage.
-   Fournisseurs et achats de base.
-   Journal de mouvements et inventaire.
-   Recherche et listes paginées.

### Phase 3 --- POS et caisse

-   Sessions de caisse.
-   Panier.
-   Ventes et lignes snapshot.
-   Paiements.
-   Reçus.
-   Retours/remboursements contrôlés.
-   Dépenses et mouvements de caisse.
-   Raccourcis clavier et scanner.
-   Tests de concurrence et idempotence.

### Phase 4 --- Offline et synchronisation

-   Outbox/inbox.
-   Curseurs et journal serveur.
-   Realtime.
-   Retry et reprise.
-   Conflits et écran de résolution.
-   Tests coupure réseau, crash, doublons, réordonnancement et
    multi-appareils.
-   Tests de non-perte de ventes et tombstones.

### Phase 5 --- E-commerce

-   Catalogue public.
-   Panier.
-   Checkout.
-   Commandes.
-   Gestion des commandes depuis le back-office.
-   Stock et réservations.
-   Application Android e-commerce.
-   SEO, sitemap, métadonnées et performances Web.

### Phase 6 --- Rapports et administration

-   Rapports ventes/marges/stock.
-   Exports.
-   Audit.
-   Gestion des appareils et sessions.
-   Entitlements et quotas.
-   Abonnement si le modèle commercial le demande.

### Phase 7 --- Durcissement et publication

-   Tests de charge PostgreSQL.
-   Tests multi-utilisateurs.
-   Tests de restauration.
-   Tests sécurité/RLS.
-   Tests sur appareils réels.
-   Signature et packaging Windows/Android.
-   PWA installable.
-   Releases versionnées avec notes.
-   Guide utilisateur et guide d'exploitation.

------------------------------------------------------------------------

## 11. Architecture de dépôt proposée

``` text
project/
├── Cargo.toml
├── crates/
│   ├── domain/             # Entités, règles métier, invariants
│   ├── application/        # Use cases, ports, orchestration
│   ├── contracts/          # DTO, événements, versionnement
│   ├── persistence/        # SQLite, migrations locales
│   ├── sync/               # Outbox, inbox, pull/push, conflits
│   ├── auth/               # Abstraction Firebase Auth
│   ├── supabase/           # REST, Realtime, Storage
│   ├── media/              # Cache, thumbnails, uploads
│   ├── ui/                 # Composants Dioxus partagés
│   └── app/                # Composition de l'application
├── apps/
│   ├── web/
│   ├── desktop/
│   └── mobile/
├── supabase/
│   ├── migrations/
│   ├── seed-dev.sql        # Données de test uniquement
│   └── config.toml
├── docs/
│   ├── PROJECT_SPEC.md
│   ├── ARCHITECTURE.md
│   ├── DATA_MODEL.md
│   ├── SYNC_PROTOCOL.md
│   ├── SECURITY.md
│   ├── TEST_PLAN.md
│   ├── DECISIONS.md
│   └── WORKLOG.md
├── tests/
│   ├── integration/
│   ├── sync/
│   ├── security/
│   └── e2e/
└── .github/workflows/
```

Adapter cette structure à l'écosystème Dioxus et au dépôt réel. Ne pas
créer des crates vides inutiles. Garder les dépendances orientées vers
l'intérieur : `domain` ne dépend ni de Dioxus, ni de Supabase, ni de
SQLite.

------------------------------------------------------------------------

## 12. Contrats d'architecture et règles de code

-   Architecture hexagonale / Clean Architecture pragmatique.
-   Le domaine ne connaît ni l'UI ni les fournisseurs de données.
-   Les use cases sont l'unique point d'entrée des opérations métier.
-   Les composants UI ne contiennent pas de logique de calcul financière
    ou de stock.
-   Toute validation métier est réutilisable côté serveur et client
    lorsque possible.
-   Les erreurs sont typées et contextualisées ; ne pas convertir toutes
    les erreurs en chaînes génériques.
-   Pas de `unwrap()`/`expect()` dans les chemins métier de production
    sans invariant démontré.
-   Pas de `unsafe` sans justification, encapsulation et revue.
-   Pas de clones massifs ni de chargement complet de tables.
-   Pagination systématique sur les listes volumineuses.
-   Transactions SQL courtes.
-   N+1 queries interdites sur les vues principales.
-   Index justifiés par les requêtes mesurées.
-   Dates et montants sans flottants.
-   DTO versionnés pour les événements de synchronisation.
-   Compatibilité ascendante contrôlée entre versions d'application.
-   Dépendances auditées, licences compatibles et versions verrouillées.
-   `cargo fmt --check`,
    `cargo clippy --all-targets --all-features -- -D warnings` après
    stabilisation des exceptions documentées, `cargo test` et builds des
    cibles requises.

------------------------------------------------------------------------

## 13. Tests obligatoires

### Tests métier

-   Calcul des totaux, taxes, remises et arrondis.
-   Retours partiels et complets.
-   Paiements multiples si activés.
-   Sessions de caisse.
-   Stock et transferts.
-   Permissions par rôle et périmètre.
-   Quotas simultanés.

### Tests multi-utilisateurs

-   Deux vendeurs vendent simultanément le même produit.
-   Deux gérants modifient le même produit.
-   Un admin tente d'accéder à une autre organisation.
-   Un vendeur tente un remboursement non autorisé.
-   Deux appareils consomment simultanément le dernier quota.
-   Plusieurs écritures concurrentes sur un stock.
-   Vérifier absence de perte, doublon ou fuite de données.

### Tests offline/sync

-   Créer une vente sans Internet.
-   Fermer brutalement l'application avant sync.
-   Redémarrer et vérifier la présence de la vente.
-   Répéter l'envoi d'un même événement.
-   Envoyer deux fois la même clé avec payload différent.
-   Perdre la connexion pendant un upload.
-   Reconnecter après une longue période.
-   Recevoir des événements dans un ordre différent.
-   Supprimer une entité puis reconnecter un ancien appareil.
-   Mettre à jour simultanément le même produit.
-   Migrer la base locale pendant que l'Outbox contient des événements.
-   Vérifier que les curseurs ne dépassent jamais les changements
    effectivement appliqués.

### Tests sécurité

-   RLS sur chaque table exposée.
-   Accès inter-organisation refusé.
-   Token expiré ou invalide refusé.
-   UID Firebase incorrectement typé refusé.
-   Claim `role` absent : comportement contrôlé.
-   Accès Storage non autorisé refusé.
-   Modification de rôle depuis le client refusée.
-   Tests RPC avec permissions minimales.

### Tests de performance

Définir des objectifs après mesure sur matériel cible. À titre de cible
initiale à valider : - ouverture de l'écran POS depuis le cache local :
moins de 2 secondes ; - recherche locale de produit : moins de 150 ms
sur un catalogue représentatif ; - ajout au panier : réponse UI quasi
immédiate ; - aucune requête réseau bloquante pour les opérations
locales autorisées ; - listes paginées et images lazy-loaded ; - mesure
de p50/p95/p99 pour les requêtes serveur et synchronisations.

Ne jamais présenter ces objectifs comme des performances garanties avant
benchmark.

------------------------------------------------------------------------

## 14. Observabilité et exploitation

Prévoir : - logs structurés avec `trace_id`, `event_id`, `device_id` ; -
métriques de latence et d'erreurs ; - état de synchronisation par
appareil ; - nombre d'événements en attente ; - âge du plus ancien
événement pending ; - taux de conflits ; - échecs et reprises d'upload
; - erreurs RLS et RPC ; - taille du cache local ; - versions
application et schéma.

Créer un écran « État de synchronisation » accessible aux
administrateurs, avec explications compréhensibles et actions sûres :
réessayer, afficher les détails, exporter un diagnostic. Ne jamais
proposer une action « vider les données locales » sans avertissement,
sauvegarde et vérification de synchronisation.

------------------------------------------------------------------------

## 15. Améliorations recommandées

Ces fonctionnalités sont recommandées, mais doivent être priorisées avec
le propriétaire du produit.

1.  **Mode formation / bac à sable** séparé des données réelles, pour
    former les vendeurs sans polluer la comptabilité.
2.  **Clôture de caisse guidée** avec comptage, écart, justification et
    validation du gérant.
3.  **Journal d'audit immuable** pour prix, remises, remboursements,
    stock et permissions.
4.  **Alertes de stock bas** et suggestions de réapprovisionnement.
5.  **Import/export CSV/XLSX** avec prévisualisation, validation et
    rapport d'erreurs.
6.  **Scanner code-barres** caméra et lecteur USB/Bluetooth.
7.  **Impression thermique** ESC/POS, tiroir-caisse et modèles de
    tickets, après spike matériel.
8.  **Étiquettes produits** avec code-barres et QR.
9.  **Gestion des variantes** (taille, couleur, conditionnement) et
    unités.
10. **Prix par magasin**, promotions programmées et tarifs grossistes.
11. **Réservation de stock e-commerce** avec expiration et libération
    automatique.
12. **Click & collect**, livraison et zones de livraison.
13. **Notifications** de nouvelles commandes et alertes de gestion.
14. **Rapports de marge** fondés sur un coût d'achat fiable et
    historisé.
15. **Gestion des dépenses** et rapprochement des mouvements de caisse.
16. **Sauvegarde locale chiffrée** et export de récupération.
17. **Gestion des appareils** : révocation, dernier contact, version,
    statut et autorisation offline.
18. **Multi-devise et fiscalité configurable**, sans supposer les règles
    fiscales avant validation.
19. **API d'intégration** future pour comptabilité, transporteurs et
    marketplaces.
20. **Recherche unifiée** produits, clients, commandes et tickets.

### Fonctionnalités à ne pas développer trop tôt

-   P2P multi-maître entre postes.
-   Microservices multiples.
-   Kubernetes pour une première version.
-   Event sourcing intégral de toutes les tables sans justification.
-   Moteur de règles générique prématuré.
-   Synchronisation bidirectionnelle naïve de fichiers lourds.
-   Abonnement complexe avant validation du produit de base.

------------------------------------------------------------------------

## 16. Risques et décisions à ne pas masquer

  -----------------------------------------------------------------------
  Risque                  Impact                  Réponse exigée
  ----------------------- ----------------------- -----------------------
  Dioxus ou une           Écart entre plateformes Spike par plateforme,
  dépendance ne couvre                            adaptateur Rust minimal
  pas une API native                              

  SQLite Web et OPFS      Offline différent du    POC navigateur et
  selon navigateur        natif                   stratégie de fallback

  Firebase JWT sans claim Accès Supabase en rôle  Provisioning des claims
  `role`                  anon                    et test d'intégration

  Conflits de stock       Survente                Quotas offline,
  offline                                         réservations ou
                                                  politique de stock
                                                  négatif

  Événements Realtime     État divergent          Journal durable +
  manqués                                         curseur de rattrapage

  Upload interrompu       Images manquantes       Outbox média, hash,
                                                  retry et vérification

  Suppression prématurée  Réapparition            Tombstones et rétention
                          d'anciennes données     

  RLS incomplète          Fuite                   Tests négatifs
                          inter-organisation      automatisés sur chaque
                                                  table

  Impression selon        Blocage en caisse       Matrice
  matériel                                        imprimantes/scanners et
                                                  POC réel

  Dépendance à un service Limites et suspension   Quotas, alertes, export
  gratuit                                         et plan de migration
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 17. Critères de livraison globale

Le projet n'est considéré comme livrable que lorsque :

-   les quatre cibles demandées ont un build reproductible ;
-   l'authentification Firebase est opérationnelle ;
-   Supabase vérifie les tokens Firebase et RLS isole les organisations
    ;
-   les rôles et limites sont appliqués côté serveur ;
-   le POS réalise une vente complète ;
-   plusieurs utilisateurs peuvent travailler simultanément ;
-   une vente offline survit à un crash et se synchronise sans doublon ;
-   les conflits de stock et de données sont traités explicitement ;
-   les images fonctionnent en local et dans Supabase Storage ;
-   le site et l'application e-commerce utilisent le même catalogue et
    les mêmes commandes ;
-   les tests de sécurité, de synchronisation et de migration passent ;
-   les performances sont mesurées sur du matériel cible ;
-   la documentation utilisateur et technique est disponible ;
-   les builds sont publiés avec notes de version et artefacts
    pertinents.

------------------------------------------------------------------------

## 18. Questions de cadrage à trancher

L'agent IA doit présenter ces questions au propriétaire avant de figer
les règles métier. Il peut développer les fondations indépendantes de
ces réponses, mais ne doit pas inventer les choix.

1.  **Activité commerciale :** commerce généraliste, alimentation,
    vêtements, matériel, ou catalogue multi-secteurs ?
2.  **Pays et fiscalité :** Algérie uniquement au lancement ? Devise DZD
    ? TVA, timbre, facturation et numérotation à appliquer selon quelles
    règles validées ?
3.  **Organisation :** un propriétaire peut-il gérer plusieurs sociétés
    ? Une société plusieurs magasins ? Un magasin plusieurs dépôts ?
4.  **Rôle Super Admin :** propriétaire de l'entreprise (`owner`) ou
    administrateur global de la plateforme SaaS ? Faut-il les deux ?
5.  **Vendeurs :** un vendeur peut-il travailler sur plusieurs
    caisses/magasins ? Les ventes doivent-elles être attribuées
    individuellement ?
6.  **Stock offline :** autoriser la vente si le stock local est
    insuffisant ou inconnu ? Autoriser un stock négatif ? Y a-t-il des
    produits critiques ?
7.  **Paiements :** espèces uniquement au départ, ou espèces, carte,
    virement, paiement à la livraison et paiements mixtes ?
8.  **Impression :** imprimantes thermiques ESC/POS USB, Bluetooth,
    réseau ? Modèles connus ? Tiroir-caisse et afficheur client
    nécessaires ?
9.  **E-commerce :** livraison, retrait magasin, paiement en ligne,
    paiement à la livraison ? Qui confirme la commande ?
10. **Clients :** compte obligatoire ou commande invité autorisée ?
11. **Produits :** variantes, lots, dates d'expiration, numéros de
    série, IMEI, poids et unités de mesure nécessaires ?
12. **Modèle commercial logiciel :** logiciel pour une seule entreprise
    ou SaaS multi-clients avec abonnements et quotas ?
13. **Utilisateurs et quotas :** quelles limites exactes par rôle et par
    abonnement ? Les limites doivent-elles être modifiables par Owner ?
14. **Langues :** français, arabe RTL et anglais dès la première version
    ? Quelle langue par défaut ?
15. **Références UI :** fournir les captures d'écran annoncées, car
    elles ne sont pas disponibles dans les pièces jointes reçues.

------------------------------------------------------------------------

## 19. Première mission à donner à l'agent IA

Ne commence pas par générer toute l'application.

Commence par : 1. inspecter le dépôt et produire un rapport d'état ; 2.
reformuler les décisions certaines et les questions ouvertes ; 3.
vérifier la compatibilité réelle de Dioxus, SQLite, Firebase Auth et
Supabase sur Web/PWA, Android et Windows ; 4. produire un ADR sur le
stockage local Web ; 5. produire le schéma initial PostgreSQL et les
politiques RLS ; 6. concevoir le protocole Outbox/Inbox et les tests de
non-perte ; 7. créer un prototype vertical minimal : connexion Firebase,
sélection d'organisation, lecture/écriture locale, push/pull Supabase,
Realtime et état offline ; 8. démontrer le même scénario sur les quatre
cibles ; 9. attendre la validation des preuves techniques avant
d'étendre les modules POS et e-commerce.

**Livrable de cette première mission :** rapport de faisabilité,
architecture validée, schémas/migrations initiaux, protocole de
synchronisation documenté, prototype compilable et tests automatisés.

------------------------------------------------------------------------

## 20. Références techniques officielles

À vérifier à chaque mise à jour majeure de dépendance :

-   Dioxus --- plateformes :
    https://dioxuslabs.com/learn/0.7/guides/platforms/
-   Dioxus --- Web/WASM :
    https://dioxuslabs.com/learn/0.7/guides/platforms/web/
-   Dioxus --- dépôt : https://github.com/DioxusLabs/dioxus
-   Supabase --- Firebase Auth :
    https://supabase.com/docs/guides/auth/third-party/firebase-auth
-   Supabase --- Third-party Auth :
    https://supabase.com/docs/guides/auth/third-party/overview
-   Supabase --- Realtime Postgres Changes :
    https://supabase.com/docs/guides/realtime/postgres-changes
-   Supabase --- Realtime limits :
    https://supabase.com/docs/guides/realtime/limits
-   SQLite --- WAL : https://www.sqlite.org/wal.html
-   PostgreSQL --- Concurrency control :
    https://www.postgresql.org/docs/current/mvcc.html
-   SQLx : https://github.com/launchbadge/sqlx

Les liens et capacités doivent être revérifiés au moment de
l'implémentation. Ne pas figer des versions de crates sans vérifier leur
compatibilité avec la toolchain Rust et les cibles.

------------------------------------------------------------------------

**Fin du cahier des charges.**

## ADDENDUM — Direction artistique Ghibli-inspired et stratégie des images

**Décision utilisateur — 11 décembre 2026 :** adopter une direction artistique inspirée de l'animation japonaise chaleureuse, poétique et artisanale souvent associée à l'univers Ghibli, et utiliser des images récupérées légalement depuis Internet.

### A. Direction artistique

Créer une identité originale qui reprend des caractéristiques générales de cette ambiance, sans copier des personnages, scènes, logos, illustrations, compositions ou éléments protégés d'un film ou d'un studio :

- atmosphère chaleureuse, humaine, rassurante et légèrement nostalgique ;
- illustrations originales à l'aspect peint à la main, aquarelle ou gouache ;
- palettes naturelles : crème, ivoire, vert sauge, vert forêt, bleu ciel, terracotta et touches jaune soleil ;
- lumière douce, textures papier très discrètes, formes organiques et coins arrondis ;
- petites scènes illustrées de boutique, atelier, maison, jardin ou livraison pour l'accueil, l'onboarding, les états vides et les pages marketing ;
- iconographie cohérente, lisible et simple ;
- typographie très lisible, avec prise en charge du français et de l'arabe RTL.

Ne pas appliquer les illustrations décoratives aux zones critiques de caisse. Le POS doit rester sobre, rapide, à fort contraste et lisible en situation de vente. La direction Ghibli-inspired sert surtout à l'identité, au storefront, aux bannières, aux catégories, à l'onboarding et aux états vides. Les cartes produits peuvent employer une mise en scène douce, mais la photo du produit doit rester fidèle à l'article réellement vendu.

### B. Utilisation des deux références fournies

- La première référence (poster violet) sert d'inspiration secondaire pour les visuels promotionnels, annonces, campagnes et bannières, pas pour la palette dominante de l'interface POS.
- La deuxième référence (dashboard mobile minimaliste) sert de référence UX : cartes simples, hiérarchie visuelle claire, filtres accessibles, navigation compacte, espaces généreux et contrastes maîtrisés.
- La direction artistique générale du produit est désormais l'animation japonaise chaleureuse et peinte à la main, avec une interface métier minimaliste.

### C. Sources d'images Internet et conformité des licences

Sources de départ autorisées à examiner :
- Unsplash : https://unsplash.com/license
- Pexels : https://www.pexels.com/license/

Les licences consultées indiquent un usage commercial possible sous conditions. Elles interdisent notamment certaines redistributions ou ventes d'images isolées et ne garantissent pas automatiquement les droits sur les marques, œuvres, personnes reconnaissables ou propriétés représentées. Vérifier la licence et les restrictions de chaque image au moment de son acquisition ; les conditions des plateformes peuvent évoluer.

Règles obligatoires :
1. Ne pas scraper massivement les moteurs de recherche ni télécharger des images depuis Google Images sans vérifier la source et les droits.
2. Ne pas supposer qu'une image visible sur Internet est libre de droits.
3. Pour les visuels d'ambiance, privilégier les images provenant de banques dont la licence autorise explicitement l'usage commercial, comme Unsplash ou Pexels, et conserver la preuve de provenance.
4. Pour les photos des produits de plomberie, privilégier les photos officielles des fabricants/fournisseurs avec autorisation d'utilisation commerciale, ou des photos originales prises par le commerçant. Une photo de stock ne doit jamais être présentée comme une photo exacte d'un raccord, robinet, chauffe-eau ou autre référence réellement vendue.
5. Ne pas utiliser de personnages, captures, affiches ou illustrations extraits de films Ghibli. Produire des illustrations originales ou utiliser des ressources dont la licence permet explicitement cet usage.
6. Éviter les visages reconnaissables, logos et marques dans les visuels d'ambiance, sauf autorisation adaptée.
7. Conserver pour chaque média : URL source, auteur/contributeur, plateforme, licence, date de récupération, preuve/notes de licence, empreinte SHA-256 et transformations réalisées.
8. Prévoir un mécanisme de retrait/remplacement d'une image en cas de réclamation de droits.

### D. Pipeline média

- Les images sélectionnées sont téléchargées depuis leur source autorisée par un processus contrôlé, et non chargées directement depuis des URL tierces à chaque affichage.
- Valider type MIME réel, extension, taille, dimensions et intégrité ; refuser les fichiers suspects.
- Générer des variantes adaptées : miniature, carte, détail et bannière ; utiliser WebP/AVIF lorsque les cibles le supportent avec fallback.
- Enregistrer les fichiers dans le cache local du serveur et dans Supabase Storage selon le type de média et les règles de synchronisation déjà définies.
- Enregistrer les métadonnées de licence et de provenance dans une table média dédiée.
- Les clients téléchargent les médias à la demande et les conservent dans un cache LRU local ; ne pas télécharger toute la bibliothèque au démarrage.
- Prévoir des placeholders illustrés locaux pour le mode offline et les images manquantes.
- Ne jamais faire dépendre le POS d'un serveur d'images externe ou d'une connexion Internet.

### E. Recherches et mots-clés pour les visuels

L'agent peut rechercher des images de démonstration sur les banques autorisées avec des termes comme : `cozy hardware store`, `plumbing workshop`, `brass faucet product`, `water pipe fittings`, `warm countryside shop`, `botanical watercolor background`, `hand painted Japanese countryside inspired illustration`.

Ces images servent à la maquette et aux contenus d'ambiance. Les données de démonstration doivent être clairement identifiées et ne doivent pas être confondues avec le catalogue réel d'un commerçant.

### F. Critères d'acceptation design

- Le style est cohérent entre Web, PWA, Windows et Android.
- Les illustrations sont originales ou disposent d'une licence vérifiée.
- Les photos de produits représentent exactement les références vendues ou sont explicitement signalées comme illustrations génériques.
- Le POS reste lisible, rapide et utilisable sans images distantes.
- Les visuels sont optimisés, mis en cache et disponibles offline après téléchargement.
- La provenance et les droits d'utilisation sont traçables pour chaque image externe.

**Références de licences à revérifier :**
- Unsplash License : https://unsplash.com/license
- Pexels License : https://www.pexels.com/license/

**Fin de l'addendum design.**


---

# ADDENDUM — Livraison, suivi des commandes et paiement à la livraison

**Décision utilisateur — 11 décembre 2026 :** le commerce e-commerce doit proposer la livraison, le suivi de commande et le paiement en espèces à la livraison (Cash on Delivery / COD).

Cet addendum complète les modules E-commerce, POS, stock, synchronisation, rôles et sécurité. En cas de divergence avec une description générique antérieure, les règles précises de cet addendum prévalent pour le périmètre livraison/COD.

## 1. Parcours de commande client

Le parcours e-commerce doit être simple et utilisable par un client débutant :

1. Le client consulte le catalogue et ajoute des produits au panier.
2. Il renseigne son nom, son numéro de téléphone et son adresse de livraison.
3. Il choisit un mode de réception disponible : livraison à domicile ou retrait en magasin, si cette option est activée.
4. Le système calcule et affiche distinctement le sous-total, les remises, les frais de livraison et le total à payer.
5. Le client sélectionne **Paiement en espèces à la livraison**.
6. Il confirme la commande et reçoit un numéro de commande unique.
7. Il peut consulter l'état de sa commande depuis une page de suivi, avec ou sans compte client selon la politique retenue.
8. Le livreur encaisse le montant dû à la remise du colis et enregistre le résultat de la livraison.
9. Le client reçoit une confirmation de livraison et de paiement.

Ne jamais présenter une commande comme payée avant la confirmation effective de l'encaissement. Une commande COD confirmée mais non encore livrée porte un état de paiement `pending_collection`.

## 2. Modes de livraison

Prévoir une architecture extensible :

- livraison par le commerçant ;
- livraison par un livreur/employé du magasin ;
- livraison par un transporteur externe, intégration future ;
- retrait en magasin (`click_and_collect`), activable par magasin.

La disponibilité, les frais et les délais annoncés doivent être configurables par zone et par magasin. Ne pas inventer de délai garanti si aucune règle de calcul ou donnée transporteur ne le justifie.

### Zones et frais

Prévoir les entités de configuration suivantes :

- zones de livraison (wilaya, commune, secteur ou zone personnalisée) ;
- magasins desservant chaque zone ;
- frais fixes ou règles tarifaires configurables ;
- seuil éventuel de livraison gratuite ;
- montant minimum de commande ;
- délai estimé indicatif ;
- activation/désactivation par zone ;
- surcharge ou règles particulières configurables, si nécessaires.

Le calcul du tarif doit être réalisé dans un use case Rust partagé et vérifié côté serveur. Le montant, la règle et la zone appliqués doivent être enregistrés dans un snapshot de la commande afin qu'une modification ultérieure des tarifs ne change pas une commande déjà confirmée.

Pour le lancement en Algérie, prévoir la configuration DZD et la saisie structurée de l'adresse (wilaya, commune, adresse détaillée, repère, téléphone). Les règles fiscales, frais et obligations de facturation restent à valider avant production.

## 3. États de commande et suivi

Séparer le statut commercial de la commande, le statut logistique et le statut de paiement. Ne pas utiliser un seul champ `status` pour représenter ces trois dimensions.

### Statut commercial (`order_status`)

- `draft` : panier ou commande non confirmée ;
- `placed` : commande confirmée par le client ;
- `accepted` : commande acceptée par le magasin ;
- `preparing` : préparation en cours ;
- `ready_for_dispatch` : prête à être remise au livreur ;
- `completed` : commande exécutée ;
- `cancelled` : commande annulée ;
- `rejected` : commande refusée avec motif.

### Statut de livraison (`delivery_status`)

- `not_scheduled` : livraison non planifiée ;
- `scheduled` : créneau ou date planifié ;
- `assigned` : livreur affecté ;
- `picked_up` : colis pris en charge ;
- `in_transit` : en cours d'acheminement ;
- `out_for_delivery` : tournée de livraison ;
- `delivered` : remise au client confirmée ;
- `delivery_failed` : tentative échouée ;
- `returned_to_store` : colis retourné au magasin ;
- `return_in_progress` : retour en cours.

### Statut de paiement (`payment_status`)

- `pending_collection` : montant à encaisser à la livraison ;
- `partially_collected` : encaissement partiel explicitement autorisé ;
- `collected` : montant intégral encaissé ;
- `collection_failed` : encaissement impossible ;
- `refunded` : remboursement enregistré ;
- `cancelled` : paiement annulé avant encaissement.

Les transitions doivent être validées par le domaine Rust et contrôlées côté serveur. Une transition interdite doit être refusée avec une erreur explicite. Conserver un historique append-only des changements, avec acteur, date UTC, ancien état, nouvel état, motif et source de l'action.

### Page de suivi client

Fournir une page responsive présentant :

- numéro de commande ;
- résumé des articles et quantités ;
- adresse et mode de réception ;
- frais de livraison et montant à payer ;
- étape actuelle dans une timeline ;
- dernière mise à jour ;
- créneau estimé uniquement s'il est réellement disponible ;
- coordonnées du magasin pour contacter le vendeur ;
- instructions en cas de tentative échouée.

Le suivi public doit utiliser un jeton aléatoire non devinable, révocable et limité à cette commande. Ne pas exposer un identifiant séquentiel comme seul mécanisme d'accès. Masquer les données personnelles non nécessaires. Ajouter une limitation de fréquence et éviter l'énumération de commandes.

Si le client est connecté, il peut retrouver ses commandes dans son compte. Si le suivi sans compte est activé, le numéro de commande seul ne suffit jamais à accéder aux informations privées.

## 4. Gestion des livreurs

Créer une gestion des livreurs avec permissions dédiées. Un livreur ne doit accéder qu'aux livraisons qui lui sont affectées et aux informations strictement nécessaires à sa tournée.

Fonctions prévues :

- profil livreur et coordonnées ;
- activation/désactivation ;
- affectation à un magasin ;
- affectation d'une ou plusieurs livraisons ;
- liste de tournée triable ;
- consultation de l'adresse et du téléphone nécessaires ;
- mise à jour des étapes de livraison ;
- résultat de tentative et motif d'échec ;
- encaissement COD ;
- remise de caisse au magasin ;
- historique de ses livraisons et encaissements.

Le livreur ne peut pas modifier le prix des articles, les frais de livraison, les lignes de commande ou les permissions. Toute correction d'une commande passe par un utilisateur autorisé et laisse une trace d'audit.

Prévoir une interface mobile Android/PWA adaptée à une utilisation sur téléphone. Les actions de terrain doivent être utilisables avec une connexion instable : les événements sont enregistrés localement avec identifiant idempotent, puis synchronisés. Le statut affiché doit distinguer une mise à jour locale en attente de validation serveur d'une mise à jour confirmée.

## 5. Encaissement Cash on Delivery

Le COD est le moyen de paiement initial obligatoire à prendre en charge pour le lancement e-commerce, sans empêcher l'ajout futur d'autres moyens de paiement.

Règles :

- Le montant à encaisser est calculé côté serveur à partir du snapshot de commande.
- Le client voit le montant total avant confirmation.
- Le livreur ne peut enregistrer un encaissement supérieur au montant dû sans procédure de correction autorisée.
- L'encaissement est lié à la commande, au livreur, à l'appareil, à l'heure et au magasin.
- Une opération d'encaissement porte une clé d'idempotence.
- Une répétition réseau ne doit jamais créer un deuxième paiement.
- Le paiement passe à `collected` seulement après confirmation de l'opération selon la politique de validation.
- En cas de refus du colis, d'absence du client ou d'impossibilité d'encaisser, enregistrer une tentative échouée avec un motif, sans marquer la commande comme payée.
- Les encaissements du livreur doivent être rapprochés avec la caisse du magasin.
- Un écart de caisse doit être déclaré et justifié, jamais corrigé par écrasement silencieux.
- Un remboursement après encaissement est une opération distincte, autorisée et auditée.

Prévoir les montants en unités monétaires mineures entières, la devise explicite et un reçu d'encaissement. Ne jamais utiliser de nombres flottants pour les montants.

## 6. Tables supplémentaires proposées

Ajouter au modèle de données, en adaptant les noms à la convention finale :

- `delivery_zones` : zones desservies et paramètres ;
- `delivery_pricing_rules` : règles de tarification versionnées ;
- `delivery_addresses` : adresses de livraison client, avec contrôle d'accès ;
- `deliveries` : expédition liée à une commande ;
- `delivery_assignments` : affectations livreur/appareil/tournée ;
- `delivery_status_history` : historique append-only ;
- `delivery_attempts` : tentatives, résultat et motif ;
- `delivery_proofs` : preuve de remise selon la méthode activée ;
- `couriers` ou réutilisation de `organization_members` avec profil métier ;
- `cod_collections` : encaissements COD ;
- `courier_cash_reconciliations` : rapprochement des sommes remises au magasin ;
- `order_tracking_tokens` : jetons de suivi public, hashés côté serveur si possible ;
- `delivery_notifications` : notifications à envoyer et état d'envoi.

Les tables doivent porter le périmètre d'organisation et magasin approprié. Ajouter les contraintes, index et politiques RLS nécessaires. Les adresses, téléphones et preuves de livraison sont des données personnelles : limiter leur conservation, leur visibilité et leur export selon une politique documentée.

## 7. Preuve de livraison et notifications

Prévoir une preuve de livraison configurable :
- confirmation par code OTP transmis au client ;
- signature sur écran, si activée ;
- photo de preuve, uniquement si nécessaire et avec information du client ;
- nom de la personne ayant réceptionné ;
- date et heure de remise.

Ne pas rendre la géolocalisation continue obligatoire dans la première version. Si une position est collectée, demander une justification, informer les utilisateurs, limiter la collecte au contexte de livraison et définir une durée de conservation.

Notifications possibles :
- commande reçue ;
- commande acceptée ;
- commande en préparation ;
- commande remise au livreur ;
- commande en cours de livraison ;
- livraison effectuée ;
- tentative échouée ou reportée.

Prévoir au départ des notifications dans l'application et par email si le canal est configuré. SMS/WhatsApp et notifications push externes sont des intégrations futures, soumises à disponibilité, coût, consentement et conformité. Ne pas simuler l'envoi d'une notification si aucun fournisseur n'est configuré.

## 8. Intégration POS et stock

Les commandes e-commerce et les ventes POS doivent utiliser le même catalogue, les mêmes prix applicables, les mêmes règles de stock et le même journal d'audit.

- À la confirmation d'une commande, appliquer la politique de réservation configurée.
- Une réservation de stock doit avoir une expiration et une libération explicites.
- Ne pas décrémenter deux fois le stock lors de la commande puis de la livraison.
- À la préparation ou à l'expédition, convertir la réservation en mouvements selon le modèle d'inventaire défini.
- En cas d'annulation, libérer la réservation si les articles ne sont pas sortis du stock.
- En cas de livraison échouée et retour au magasin, enregistrer un mouvement de retour après contrôle physique.
- Une commande COD livrée et encaissée doit produire les écritures commerciales et de caisse prévues, sans créer une vente POS en doublon.
- Si le commerçant souhaite transformer la commande en ticket de caisse, utiliser une relation de référence unique entre commande, vente et paiement.

## 9. Offline, serveur central et synchronisation Supabase

Le serveur principal du magasin reste le point central du réseau local. Les clients LAN communiquent avec ce serveur Rust ; ils ne se synchronisent pas directement entre eux et il n'y a pas de P2P.

Pour les opérations de livraison :
- l'application livreur conserve localement les livraisons affectées et les événements de terrain nécessaires ;
- les changements offline sont enregistrés dans une Outbox durable ;
- chaque événement possède un UUID et une clé d'idempotence ;
- à la reconnexion, le serveur valide les transitions et synchronise les changements ;
- les conflits ou transitions devenues invalides sont signalés, pas écrasés ;
- les encaissements offline doivent respecter une politique explicite de risque et de plafond ;
- les preuves média sont stockées localement avant upload vers Supabase Storage ;
- l'interface indique `en attente de synchronisation` jusqu'à l'ACK durable.

Le site e-commerce public doit rester accessible via Internet même si le serveur du magasin est hors ligne. Les commandes web sont persistées dans PostgreSQL Supabase, puis récupérées par le serveur du magasin au retour de la connexion. Le serveur local ne doit pas être l'unique hébergeur du storefront public.

Attention : une commande reçue sur Supabase alors que le serveur du magasin est déconnecté ne peut pas garantir instantanément la disponibilité réelle du stock local. Prévoir une réservation centrale/stratégie de stock disponible à la vente, ou afficher une confirmation conditionnelle avant acceptation du magasin. Ne jamais promettre une disponibilité certaine sur la base d'un stock local périmé.

## 10. Rôles et permissions livraison

Ajouter au modèle de permissions :

- `orders.view`
- `orders.accept`
- `orders.reject`
- `orders.prepare`
- `orders.cancel`
- `deliveries.view`
- `deliveries.assign`
- `deliveries.update_status`
- `deliveries.record_attempt`
- `deliveries.confirm_delivery`
- `deliveries.manage_zones`
- `deliveries.manage_pricing`
- `cod.record_collection`
- `cod.reconcile`
- `cod.refund`
- `tracking.manage`

Attribution initiale recommandée :

- **Owner :** toutes les permissions et rapports consolidés.
- **Admin :** gestion des commandes, zones, tarifs, affectations et rapprochements selon délégation.
- **Gérant :** gestion des commandes et livraisons de son magasin, affectation des livreurs et rapprochement de caisse selon permission.
- **Vendeur :** consultation et préparation des commandes selon autorisation ; pas de modification des tarifs de livraison ni de validation d'encaissement livreur par défaut.
- **Livreur :** rôle opérationnel additionnel, limité aux livraisons affectées, à leurs statuts, tentatives et encaissements. Ce rôle peut être combiné à un membre existant mais ne doit pas donner automatiquement accès au back-office.

## 11. Tests et critères d'acceptation livraison/COD

Tests obligatoires :

1. Une commande COD est créée avec adresse et numéro de téléphone valides.
2. Le total affiché correspond au détail produits + remises + livraison.
3. Le client reçoit un numéro de commande et un accès de suivi non devinable.
4. Le magasin accepte, prépare et affecte la commande à un livreur.
5. Le livreur ne voit pas les commandes qui ne lui sont pas affectées.
6. Le livreur met à jour les étapes dans le bon ordre.
7. Une livraison réussie enregistre une preuve et un encaissement.
8. Le paiement n'est jamais marqué encaissé avant l'opération autorisée.
9. Une tentative échouée conserve le motif et ne valide pas le paiement.
10. Une répétition d'encaissement avec la même clé ne crée aucun doublon.
11. Un payload différent avec une clé déjà utilisée est rejeté.
12. Le rapprochement livreur/magasin détecte les écarts.
13. Une coupure réseau pendant une mise à jour ne perd pas l'événement.
14. Un crash de l'application livreur ne perd pas les événements locaux persistés.
15. Une commande web reçue pendant l'arrêt du serveur local est récupérée au redémarrage.
16. Le stock n'est ni décrémenté deux fois ni libéré incorrectement.
17. Un client ne peut consulter que sa commande ou celle autorisée par son jeton de suivi.
18. Les règles RLS interdisent l'accès inter-organisation.
19. Les notifications non configurées ne sont pas présentées comme envoyées.
20. Une commande livrée/encaissée n'est pas dupliquée dans les ventes POS.

**Critère de livraison :** le flux complet commande web → acceptation magasin → préparation → affectation → suivi → livraison → encaissement cash → rapprochement magasin fonctionne sur les cibles retenues, avec tests d'intégration et de coupure réseau.

---

**Fin de l'addendum livraison et paiement à la livraison.**


---

# ADDENDUM — Site e-commerce unifié, comptes clients, accès POS par rôle et immutabilité des ventes

**Décisions utilisateur :**
- Le logiciel doit aussi être accessible comme site e-commerce.
- Le même environnement web doit permettre aux membres autorisés de se connecter au tableau de bord de gestion et, selon leur rôle, au POS.
- Les rôles concernés sont Owner / Super Admin d'organisation, Admin, Gérant et Vendeur.
- Les clients peuvent créer un compte pour consulter l'historique de leurs commandes.
- La gestion des retours doit être prise en charge.
- **Aucun rôle, y compris Owner et Admin, ne peut modifier ou supprimer une vente clôturée ou réussie.**

## 1. Une plateforme web, plusieurs espaces sécurisés

Le site web doit proposer une expérience adaptée au type de compte connecté, sans mélanger les espaces :

- **Boutique publique :** catalogue, recherche, catégories, fiches produits, panier, checkout, livraison, paiement COD, suivi et création de compte client.
- **Espace client :** profil, adresses, historique des commandes, détails, suivi, demandes de retour et statut des remboursements.
- **Back-office :** tableau de bord, produits, catégories, prix, stock, achats, fournisseurs, clients, commandes e-commerce, livraisons, retours, rapports, utilisateurs et paramètres selon permissions.
- **POS web :** écran de caisse utilisable depuis un navigateur sur les appareils autorisés, avec les mêmes règles métier que le POS Windows et Android.

Le site peut partager le même domaine et le même frontend, mais chaque espace doit avoir ses routes, layouts, contrôles d'accès et permissions. Une session client ne doit jamais accéder au back-office ou au POS. Un membre du personnel ne doit accéder qu'aux magasins, caisses et fonctions autorisés.

Après authentification, le serveur retourne les organisations, magasins, rôles et permissions effectifs de l'utilisateur. L'interface affiche les espaces accessibles. Ne jamais considérer le masquage d'un menu comme une mesure de sécurité : chaque endpoint et chaque commande métier doit vérifier les permissions côté serveur.

## 2. Connexion du personnel et accès au POS

Les comptes Owner, Admin, Gérant et Vendeur utilisent le même mécanisme d'authentification Firebase prévu dans l'architecture. Le rôle applicatif est stocké dans le modèle métier d'organisation et vérifié par le backend Rust, indépendamment du claim technique Firebase.

| Rôle | Tableau de bord | POS | Portée |
|---|---|---|---|
| Owner de l'organisation | Oui, complet | Oui | Organisation et magasins autorisés |
| Admin | Oui, selon délégation | Oui si permission accordée | Organisation ou magasins autorisés |
| Gérant | Oui, tableau de bord magasin | Oui | Magasin(s) affecté(s) |
| Vendeur | Interface opérationnelle simplifiée, rapports limités si autorisés | Oui | Caisse(s) et magasin(s) affectés |
| Client e-commerce | Espace client uniquement | Non | Ses propres données |

Le Super Admin de la plateforme SaaS, s'il existe, est une identité interne distincte du Owner d'une boutique. Il ne doit pas être confondu avec le propriétaire de l'organisation.

L'accès au POS peut être accordé à chaque rôle du personnel, mais les actions restent limitées par les permissions, les plafonds et le périmètre du membre. Par exemple, la présence d'un bouton « POS » ne donne pas le droit de clôturer une caisse, d'accorder une remise illimitée ou d'effectuer un remboursement.

L'ouverture d'une session POS doit enregistrer le membre, le magasin, la caisse, l'appareil, l'heure d'ouverture et son statut. La clôture de caisse est une opération distincte de la finalisation d'une vente. Une vente clôturée ne peut pas être rouverte pour modification.

## 3. Comptes clients et historique des commandes

Les visiteurs peuvent commander selon la politique du magasin. La création de compte client doit être proposée au checkout et depuis le site, sans imposer un compte si le commerçant autorise les commandes invitées.

Un compte client permet :
- consulter son profil et gérer ses coordonnées ;
- gérer plusieurs adresses de livraison ;
- consulter l'historique de ses commandes e-commerce ;
- voir le détail, les statuts et le suivi de chaque commande ;
- télécharger ou consulter les justificatifs disponibles ;
- demander un retour selon la politique applicable ;
- suivre l'état d'une demande de retour et d'un remboursement ;
- recevoir les notifications activées.

Lorsqu'une commande invitée est passée, son rattachement ultérieur à un compte doit se faire par un mécanisme de vérification (authentification du téléphone/email ou preuve équivalente), jamais par simple saisie d'un numéro de commande. Éviter les doublons de profils et prévoir une procédure contrôlée de fusion de comptes.

Les règles d'isolation sont strictes : un client ne peut lire ou modifier que ses propres profils, adresses, commandes, demandes de retour et documents autorisés. Les politiques RLS Supabase et les contrôles de l'API Rust doivent appliquer cette règle. Les données privées d'un client ne sont jamais exposées dans le storefront public.

## 4. Invariant absolu : ventes réussies ou clôturées immuables

Cette règle est non négociable et s'applique à tous les rôles et toutes les interfaces, y compris les opérations administratives et les synchronisations.

Une vente est considérée comme finalisée dès que sa transaction de validation a été commitée par le serveur et qu'elle est passée à l'état métier final configuré (par exemple `completed` / `finalized`). La clôture de caisse ne rend pas la vente finalisée : elle clôture la session de caisse. Une vente réussie reste immuable même si la caisse est encore ouverte.

Après finalisation, il est interdit de :
- modifier les lignes, produits, quantités ou prix ;
- modifier les remises, taxes, frais ou totaux ;
- remplacer le client ou le vendeur attribué ;
- changer le magasin, la caisse ou la date métier ;
- modifier le moyen de paiement ou écraser les encaissements ;
- changer le statut final directement ;
- supprimer la vente, la masquer ou la soft-delete ;
- réouvrir la vente en brouillon ;
- appliquer une synchronisation distante qui écrase son contenu.

**Aucun rôle ne bénéficie d'une exception à cet invariant.** Owner, Admin, Gérant, Vendeur et Super Admin plateforme ne peuvent pas éditer ni supprimer une vente finalisée.

### Corrections autorisées : documents compensatoires séparés

Une erreur sur une vente finalisée doit être traitée par une opération métier distincte, traçable et liée à la vente d'origine :

- retour total ou partiel ;
- avoir ou note de crédit si le modèle légal/comptable retenu le prévoit ;
- remboursement total ou partiel ;
- mouvement de stock de retour après réception et contrôle physique ;
- écriture corrective/compensatoire autorisée.

La vente originale reste inchangée. La correction crée un nouveau document avec son propre identifiant, ses lignes, ses montants, son auteur, son horodatage, son motif et une référence obligatoire à la vente d'origine. Les permissions de retour et de remboursement peuvent être limitées par rôle et par plafond, mais elles ne permettent jamais de modifier la vente initiale.

Les tables et événements de ventes finalisées doivent être append-only au niveau applicatif. Ajouter des protections en base lorsque possible : privilèges SQL restreints, triggers empêchant UPDATE/DELETE sur les documents finalisés, fonctions transactionnelles contrôlées pour les compensations et tests d'intégrité. Les migrations et opérations de maintenance doivent respecter cet invariant et ne pas réécrire les ventes historiques.

## 5. Gestion des retours — POS et e-commerce

Le module de retour doit être accessible depuis le détail d'une vente POS ou d'une commande e-commerce, selon les permissions du membre et la politique de retour configurée.

Fonctions :
- rechercher une vente/commande par numéro, ticket, client ou référence ;
- vérifier l'éligibilité selon la date, le magasin, la catégorie, l'état et la politique applicable ;
- sélectionner une ou plusieurs lignes et les quantités retournées ;
- gérer retours partiels et complets ;
- saisir un motif normalisé et un commentaire ;
- distinguer produit revendable, endommagé, incomplet ou à contrôler ;
- enregistrer la réception physique et l'emplacement de remise en stock ;
- calculer le montant remboursable selon les quantités, remises et règles du document original ;
- choisir une issue autorisée : remboursement, avoir ou autre méthode prévue ;
- faire approuver les opérations dépassant le plafond du rôle ;
- consulter l'historique des retours et remboursements ;
- empêcher le retour d'une quantité supérieure à la quantité initialement vendue, diminuée des retours déjà acceptés.

Les règles de garantie, exclusions, délais et frais doivent être configurables par organisation, magasin et catégorie de produit. Ne pas coder arbitrairement une durée légale ou commerciale sans validation métier et juridique.

### Cycle de vie d'un retour

États recommandés :
- `requested` : demande créée ;
- `under_review` : vérification ;
- `approved` : retour autorisé ;
- `rejected` : refus motivé ;
- `awaiting_item` : article attendu ;
- `received` : article reçu physiquement ;
- `inspected` : article contrôlé ;
- `refund_pending` : remboursement à exécuter ;
- `refunded` : remboursement confirmé ;
- `restocked` : stock réintégré si revendable ;
- `closed` : dossier terminé ;
- `cancelled` : demande annulée avant traitement, selon permission.

Ne pas confondre retour autorisé, article reçu, remboursement effectué et stock réintégré : ce sont des événements distincts. Un article retourné ne réintègre pas automatiquement le stock disponible avant réception et contrôle.

### Retours COD et livraison

Pour une commande COD :
- avant remise au client, un refus ou un échec de livraison relève du flux livraison/retour transport, pas d'un remboursement client si aucun paiement n'a été encaissé ;
- après livraison et encaissement, toute restitution d'argent doit passer par un remboursement séparé et autorisé ;
- le livreur ne peut pas décider seul d'un remboursement ni modifier la commande ;
- les frais de livraison remboursables ou non doivent suivre une politique explicite, affichée au client et enregistrée dans le snapshot de commande ;
- le rapprochement livreur/caisse doit conserver l'encaissement initial et le remboursement comme deux opérations distinctes.

## 6. Modèle de données complémentaire

Prévoir au minimum, en respectant les conventions de nommage du schéma :
- `customer_profiles` : lien compte Firebase/client et profil métier ;
- `customer_addresses` : adresses avec propriétaire et périmètre ;
- `sales` et `sale_lines` : documents finalisés immuables ;
- `returns` : dossier de retour lié à une vente ou commande d'origine ;
- `return_lines` : lignes et quantités demandées/acceptées ;
- `return_status_history` : historique append-only ;
- `return_inspections` : état et résultat du contrôle physique ;
- `refunds` : remboursements séparés, idempotents et audités ;
- `credit_notes` : avoirs si activés ;
- `stock_movements` : mouvements de retour traçables ;
- `customer_order_access` ou relation équivalente : rattachement sécurisé des commandes invitées à un compte vérifié.

Les noms définitifs peuvent évoluer, mais les relations, invariants, clés étrangères, contraintes d'unicité, index et politiques RLS doivent être documentés. Les documents financiers ne sont jamais supprimés pour corriger une erreur.

## 7. Tests d'acceptation supplémentaires

1. Un Owner peut ouvrir le tableau de bord et le POS selon son organisation.
2. Un Admin peut accéder uniquement aux magasins et fonctions délégués.
3. Un Gérant peut accéder au tableau de bord de son magasin et utiliser le POS.
4. Un Vendeur peut utiliser le POS avec ses limites de permissions.
5. Un compte client ne peut jamais ouvrir le dashboard ou le POS.
6. Un client connecté ne voit que son historique et ses propres adresses.
7. Une commande invitée n'est rattachée à un compte qu'après vérification.
8. Une vente finalisée ne peut être modifiée par aucun des rôles.
9. Une vente finalisée ne peut être supprimée ni par API, ni par UI, ni par synchronisation.
10. Les protections base de données rejettent UPDATE/DELETE sur une vente finalisée.
11. Un retour partiel ne modifie pas les lignes de vente originales.
12. Un retour complet et plusieurs retours partiels ne peuvent pas dépasser les quantités vendues.
13. Le remboursement est une opération distincte, idempotente et auditée.
14. Le stock ne revient disponible qu'après réception et inspection conforme.
15. Les retours dépassant le plafond d'un rôle nécessitent une approbation.
16. Un retour COD avant encaissement ne déclenche aucun remboursement fictif.
17. Un remboursement après encaissement conserve la trace du paiement initial.
18. Les événements de retour et de remboursement se synchronisent sans doublon et sans écraser les ventes.
19. Les mêmes règles sont respectées sur Web, PWA, Android et Windows.
20. Les tests couvrent accès direct aux endpoints, appels concurrents, coupures réseau et rejeu d'événements.

**Critère de livraison :** le storefront, l'espace client, le dashboard et le POS partagent le même domaine métier et les mêmes règles d'autorisation. Les ventes finalisées sont immuables pour tous les rôles ; seuls des documents compensatoires distincts peuvent corriger leurs conséquences.

---

**Fin de l'addendum — site unifié, comptes clients, rôles, retours et ventes immuables.**
