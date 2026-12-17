# POS — Architecture multi-clients et modèle commercial

**Statut :** décision d'architecture proposée pour validation technique progressive  
**Date :** 12 décembre 2026  
**Dépôt :** `forslog/POS` — branche `main`  
**Périmètre :** produit POS multi-clients, déploiements hybrides, personnalisations séparées, licences, abonnements et migration sans perte.

> Ce document définit la cible et l'ordre d'évolution. Il ne certifie pas que les fonctionnalités sont déjà implémentées. Les statuts réels et les preuves restent dans `docs/WORKLOG.md`.

## 1. Décisions structurantes

1. Le produit est distribué sous forme d'une version standard commune, installée indépendamment chez chaque client.
2. Chaque client possède son propre serveur local PostgreSQL, son service API Rust, ses utilisateurs, ses établissements, ses appareils, ses sauvegardes et son périmètre cloud.
3. Un plan de contrôle éditeur central gère uniquement les clients contractuels, installations, licences, abonnements, versions, mises à jour et support. Il ne doit pas être nécessaire au fonctionnement quotidien de la caisse locale.
4. Le cloud métier d'un client est isolé de celui des autres clients. Cible initiale : projet Supabase dédié par client, distinct du projet du plan de contrôle. Toute mutualisation future exige un audit RLS et des tests négatifs d'isolation.
5. Les personnalisations sont des extensions ou modules optionnels séparés, activés par client et versionnés indépendamment. Aucun fork durable du cœur produit.
6. Le cœur métier local reste utilisable en cas de perte Internet ou d'indisponibilité du plan de contrôle, selon les droits de licence mis en cache et une période de grâce définie.
7. Aucune migration destructive, aucun clonage de données de production et aucune bascule sans sauvegarde vérifiée, comparaison et procédure de retour arrière.
8. Une fonctionnalité ne peut être vendue comme disponible qu'après tests automatisés, validation des plateformes concernées et recette métier.

## 2. Architecture logique

### 2.1 Plan de contrôle éditeur (Control Plane)

Service cloud distinct du backend métier client. Il gère :
- registre des entreprises clientes et contrats ;
- installations, identifiants d'instance et appareils autorisés ;
- SKU de licence, options, quotas et dates de validité ;
- abonnements, échéances, paiements et factures selon le système commercial retenu ;
- canaux de versions, manifests signés, mises à jour et compatibilités ;
- demandes de support et état technique minimal ;
- révocation et renouvellement des licences.

Il ne stocke pas les ventes, lignes de vente, paiements POS, prix d'achat, données personnelles des clients finaux ou soldes de stock. Les métriques envoyées sont minimales, configurables et documentées.

Composants possibles à implémenter dans le dépôt :
- tables `publisher_customers`, `installations`, `devices`, `license_products`, `license_entitlements`, `subscriptions`, `subscription_events`, `release_channels` ;
- Edge Functions/RPC privilégiées pour activation, renouvellement, révocation et synchronisation des droits ;
- portail opérateur protégé par rôle éditeur, indépendant du rôle Owner d'un client.

Le compte éditeur n'est jamais un Owner implicite d'une organisation cliente. Les rôles et jetons ne sont pas interchangeables.

### 2.2 Environnement indépendant de chaque client

Pour chaque acheteur :
- un compte commercial immuable `customer_account_id` et exactement une organisation métier `organization_id` ;
- plusieurs boutiques `store_id` sous cette organisation unique ;
- plusieurs serveurs locaux éventuels, chacun rattaché à une boutique, et plusieurs caisses POS par boutique ;
- un poste hôte Windows qui exécute PostgreSQL local et le service Rust ; les autres postes Windows/Android accèdent aux données uniquement via l'API Rust authentifiée ;
- un environnement cloud métier propre au client, connecté à la même organisation et à ses boutiques ;
- des comptes Supabase Auth, memberships, rôles et permissions limités à l'organisation et aux boutiques autorisées ;
- ses sauvegardes, secrets, journaux, paramètres et politique de rétention.

Le mode réseau est indépendant du modèle métier : une boutique peut être Online ou Offline. Un serveur local connecté au Cloud continue d'être l'autorité opérationnelle du LAN et doit continuer à vendre lorsque l'accès Internet disparaît.

Le mode monoposte utilise la même API et la même base en loopback. Le mode multiposte autorise les appareils du LAN sans changer de moteur. Aucun poste client ne reçoit de mot de passe PostgreSQL et le port SQL n'est jamais exposé aux terminaux.

### 2.3 Cloud par client : décision et compromis

**Cible initiale recommandée : un projet Supabase métier par client**, plus un projet Supabase distinct pour le plan de contrôle. Avantages : isolation forte des données, clés, quotas, incidents, sauvegardes et migrations. Inconvénients : coût par projet, automatisation du provisioning, supervision et maintenance plus complexes.

Ne pas promettre un coût cloud illimité inclus dans un petit abonnement. Définir les limites et refacturer les consommations hors forfait.

Une base Supabase mutualisée n'est autorisée qu'après :
- audit exhaustif des tables, vues, fonctions, triggers, Storage, Realtime et policies ;
- RLS activée et testée sur chaque table exposée ;
- absence de chemin privilégié permettant de changer arbitrairement d'organisation ;
- tests automatisés positifs et négatifs entre deux tenants ;
- tests Storage et Realtime inter-tenant ;
- audit des fonctions SECURITY DEFINER, search_path, ACL et secrets ;
- plan d'incident et export complet d'un tenant.

Ne pas confondre l'existence de `organization_id` et une isolation prouvée.

### 2.4 Flux métier et réplication

- POS local : PostgreSQL local + API Rust ; source de vérité des opérations POS faites sur le LAN.
- E-commerce et compte client : backend cloud du client ; source de vérité des commandes créées en ligne.
- Réplication : Outbox transactionnelle écrite dans la même transaction que la mutation locale, avec `event_id`, `idempotency_key`, `payload_hash`, version de schéma, agrégat, séquence et statut.
- Le consommateur cloud applique l'événement idempotemment. L'ACK n'est retourné qu'après commit cloud durable.
- Rejeu au moins une fois, backoff, dead-letter, observabilité et reprise après redémarrage.
- Les conflits vente/paiement/stock/COD ont des règles métier explicites ; pas de last-write-wins global.
- Le système doit distinguer « local confirmé », « en attente de réplication », « cloud confirmé » et « échec/reprise ».

La réplication ne doit pas être activée en production tant que les scénarios de perte réseau, crash entre commit et ACK, doublon, collision de clé, ordre d'événements, conflit et restauration n'ont pas passé les tests.

## 3. Isolation et sécurité multi-clients

### 3.1 Identité et rôles

- `founder` / `system_owner` : fondateur du logiciel, identité globale unique protégée par un registre privé serveur. Il contrôle le produit, les comptes clients et les licences ; ce rôle n'est jamais attribué par un client.
- `account_owner` : propriétaire principal du compte acheteur, créé exclusivement par le Founder lors du provisioning ; il contrôle l'organisation unique, les boutiques, les licences déléguées et les équipes de son compte.
- `account_admin` : administrateur de compte délégué par l'Owner ; il agit uniquement dans le même compte acheteur et la même organisation unique.
- `owner` : rôle organisationnel historique conservé pour compatibilité ; le propriétaire commercial reste `account_owner`, sans confusion avec `system_owner`.
- `admin` : administrateur opérationnel de l'organisation unique, avec droits limités par les permissions et les boutiques.
- `manager`, `cashier`, `courier`, `customer`, `visitor` : rôles opérationnels selon permissions métier et périmètre boutique.
- Le compte commercial et l'organisation sont deux niveaux distincts, mais chaque compte acheteur ne peut être lié qu'à une seule organisation. Les boutiques sont les unités multiples d'exploitation. Les droits sont dérivés côté serveur, jamais d'un rôle ou tenant envoyé librement par le frontend.
- Toute opération vérifie côté serveur l'identité, le compte commercial, l'organisation, le magasin, le rôle, les permissions et le périmètre de ressource.

### 3.2 Frontières d'isolation obligatoires

Chaque requête métier doit être scoppée par tenant et, lorsque pertinent, établissement, dépôt, caisse, session, appareil et utilisateur. Le tenant ne doit jamais être accepté comme seule preuve depuis un paramètre fourni par le client : il doit être dérivé/validé depuis la session et le membership serveur.

Contrôles obligatoires :
- RLS sur toutes les tables cloud accessibles aux rôles clients ;
- aucun secret service-role dans Web, APK, EXE ou variables VITE ;
- fonctions SECURITY DEFINER minimales, search_path vide ou verrouillé, ACL explicites ;
- Storage privé et chemins scoppés au tenant ;
- Realtime filtré et testé entre tenants ;
- API Rust : authentification appareil/session, autorisation serveur, TLS sur réseau non fiable, limitation de débit et audit ;
- clés d'installation propres à chaque client, rotation et révocation ;
- secrets locaux protégés par le système d'exploitation, jamais embarqués dans le binaire ;
- logs sans tokens, secrets, données de paiement ou données personnelles inutiles.

### 3.3 Tests de non-régression sécurité

Créer au minimum deux comptes acheteurs A et B, chacun avec une organisation unique et plusieurs boutiques. Tester qu'aucun utilisateur de A ne peut lire, rechercher, modifier, supprimer, exporter, suivre ou recevoir par Realtime/Storage une donnée de B, ni accéder à une boutique non autorisée de son propre compte. Tester aussi les RPC, fonctions Edge, vues, fonctions SECURITY DEFINER, API Rust, tâches planifiées et exports.

Les tests doivent couvrir anon, authenticated, chaque rôle, Owner, appareil révoqué, membership suspendu et tenant supprimé/expiré. Une UI qui masque une action ne constitue pas un contrôle de sécurité.

## 4. Licences et abonnements

### 4.1 Unité de licence

Modèle recommandé :
- licence attribuée à un compte acheteur avec une organisation unique ;
- quotas séparés : boutiques, serveurs locaux, caisses POS, terminaux et modules ;
- extensions de capacité facturées selon le nombre de boutiques, serveurs, caisses et terminaux ;
- transfert d'installation soumis à procédure de désactivation/réactivation ;
- droits de licence vérifiés côté serveur lors des actions sensibles, avec cache local signé pour continuité hors ligne.

Une licence n'est pas un compte utilisateur. L'abonnement ne doit pas modifier les droits de propriété des données du client.

### 4.2 Machine à états

États contractuels : `trial`, `active`, `grace_period`, `past_due`, `suspended`, `expired`, `revoked`.

Règles :
- licence signée contenant installation, produit, modules, quotas, dates, identifiant de licence, version de format et expiration du cache ;
- validation en ligne périodique, par exemple tous les 7 jours ;
- période de grâce configurable, par exemple 30 jours après incident de paiement ou d'accès réseau ;
- aucune coupure brutale de la caisse locale ni suppression de données en cas d'expiration ;
- après expiration, bloquer seulement les nouvelles fonctions sous licence ou les opérations administratives non essentielles, selon contrat ; conserver lecture, export et accès aux données ;
- aucune révocation destructive à distance ; une révocation bloque les nouvelles activations et l'accès aux services cloud payants après préavis contractuel ;
- journaux d'activation, renouvellement et révocation auditables.

Le comportement hors ligne doit être défini contractuellement et techniquement. Une licence locale signée peut être vérifiée sans Internet, mais ne permet pas une révocation instantanée d'un poste déconnecté : cette limite doit être assumée.

### 4.3 Abonnements et facturation

Séparer sur devis/facture :
1. licence d'utilisation du logiciel ;
2. abonnement de maintenance, mises à jour et support ;
3. services cloud et stockage/consommation ;
4. installation, migration, formation et matériel ;
5. personnalisations et intégrations ;
6. interventions hors contrat.

Ne pas présenter le contrôle de licence comme un mécanisme de verrouillage des données du client. Prévoir export et réversibilité.

## 5. Modèle commercial indicatif — Algérie

Tarifs de départ à tester sur les prospects, pas une étude statistique du marché ni un tarif définitif. Prix en DZD hors matériel, installation lourde et développements spécifiques.

| Offre | Licence initiale indicative | Abonnement mensuel indicatif | Périmètre |
|---|---:|---:|---|
| Essential | 39 000 | 2 500 | 1 établissement, 1 caisse, POS et stock de base |
| Professional | 89 000 | 5 900 | multi-caisses/utilisateurs, achats, rôles avancés, LAN |
| Enterprise | 249 000 | 14 900 | multi-établissements, e-commerce, livraison, API/audit selon modules validés |
| Corporate | Sur devis | Sur devis | déploiement complexe, SLA, intégrations et accompagnement |

Ces montants sont un point de départ commercial. Ils ne doivent pas être appliqués mécaniquement avant mesure du coût de support, du coût cloud par client, des coûts de déploiement et du temps de maintenance.

Règles commerciales :
- facturer séparément l'installation et la migration ;
- facturer les appareils/établissements/caisses additionnels ;
- prévoir une période d'essai limitée, sans données de démonstration mélangées aux données réelles ;
- offrir au premier client une licence « client fondateur » avec périmètre, durée et tarif négociés, sans cession automatique du code source ;
- conserver la propriété du cœur générique et concéder un droit d'utilisation ; les données métier appartiennent au client ;
- les développements spécifiques restent sous contrat distinct, avec propriété et droit de réutilisation explicités ;
- ne promettre aucun SLA 24/7 sans capacité opérationnelle réelle.

### 5.1 Personnalisations séparées

Chaque demande suit ce cycle :
1. spécification fonctionnelle et critères d'acceptation ;
2. devis, délai, dépendances et propriété intellectuelle ;
3. implémentation dans un module isolé ou un adaptateur ;
4. tests propres au module et tests de non-régression du cœur ;
5. compatibilité déclarée avec versions du produit ;
6. activation par entitlement/licence pour le client concerné ;
7. documentation et support contractuel.

Interdictions :
- fork client permanent ;
- modification directe du cœur pour un besoin isolé sans décision produit ;
- branche de production spécifique à un client ;
- migration SQL spécifique exécutée sans version et procédure de rollback ;
- extension capable de contourner RBAC/RLS ou l'immutabilité des ventes.

Les demandes génériques utiles à plusieurs clients peuvent être réintégrées au cœur après décision produit. Une personnalisation payée ne devient pas automatiquement une fonctionnalité standard gratuite.

## 6. Migration et onboarding sans perte de données

### 6.1 Principes

- Ne jamais réinitialiser la base de production.
- Ne jamais appliquer le vieux `0001_initial_schema.sql` signalé comme obsolète.
- Les migrations sont versionnées, séquentielles, idempotentes lorsque possible, testées sur copie et accompagnées d'un rollback ou d'une procédure de restauration.
- Les identifiants existants, historiques de ventes, mouvements de stock, paiements, commandes et journaux ne sont jamais régénérés arbitrairement.
- Une migration de schéma et une migration de données sont deux opérations distinctes.

### 6.2 Onboarding d'un nouveau client

1. Créer le client commercial dans le Control Plane.
2. Provisionner un projet cloud client, Auth, secrets et configuration.
3. Générer un identifiant d'installation et une licence signée.
4. Installer PostgreSQL et le service Rust sur le poste hôte.
5. Appliquer les migrations versionnées sur une base vide.
6. Provisionner exactement une organisation pour le compte acheteur et créer le membership Owner depuis le compte commercial ; aucun Owner codé en dur.
7. Créer les boutiques sous cette organisation, puis associer les serveurs locaux et caisses autorisés.
8. Enregistrer les appareils et vérifier les permissions.
8. Exécuter les tests smoke, backup/restore et contrôle de santé.
9. Activer les modules sous licence.
10. Former l'équipe et signer la recette.

### 6.3 Migration d'un client déjà en production

1. Inventorier les bases réelles locale et cloud, leurs schémas, migrations appliquées, volumes, contraintes, triggers, policies, fonctions et objets Storage.
2. Geler la version applicative pendant la fenêtre de migration ; établir le point de reprise et les responsabilités.
3. Faire une sauvegarde PostgreSQL complète cohérente et un export des objets Storage ; chiffrer, calculer les checksums et tester la restauration dans un environnement isolé.
4. Exécuter toutes les migrations sur une copie restaurée, jamais directement sur la seule base de production.
5. Produire un rapport de pré-migration : nombre de lignes par table, identifiants, séquences, contraintes, références orphelines, sommes financières, stocks et soldes.
6. Migrer par étapes avec journal de correspondance des IDs ; préserver les UUID et références métier existantes.
7. Comparer source et cible : row counts, checksums par lots, totaux ventes/paiements/TVA, mouvements et soldes stock, commandes, utilisateurs et pièces jointes.
8. Exécuter tests métier et tests RLS ; vérifier qu'aucune donnée du client n'est accessible par une autre organisation.
9. Si une réplication est activée, utiliser un watermark/sequence et une Outbox rejouable ; ne pas faire de double écriture non coordonnée.
10. Basculer avec une fenêtre de gel courte et une procédure de retour à l'ancien environnement.
11. Garder l'ancien environnement en lecture seule pendant une période de rétention convenue.
12. Clôturer uniquement après validation des totaux, des parcours métier et d'une sauvegarde restaurable.

### 6.4 Critères de zéro perte

- 100 % des IDs métier conservés ou mappés avec table de correspondance vérifiable ;
- aucun écart inexpliqué sur ventes, paiements, TVA, stock et commandes ;
- aucune référence étrangère orpheline nouvelle ;
- checksums et volumes rapprochés ;
- tests de restauration réussis ;
- Outbox sans événement perdu ou acquitté à tort ;
- possibilité de retour arrière démontrée avant bascule.

Un écart non expliqué bloque la migration. Ne pas corriger un écart en modifiant silencieusement les totaux ou en supprimant des lignes.

## 7. Roadmap d'évolution du dépôt existant

L'ordre est volontaire : d'abord fiabiliser l'existant, ensuite industrialiser la vente multi-clients.

### Phase 0 — Stabiliser le produit actuel (P0)

- terminer les parcours POS, stock, commandes, livraison, rôles et repositories réels ;
- finaliser les tests SQL/RLS, Rust, Windows et Android ;
- confirmer l'état réel de chaque migration distante et aligner le registre ;
- valider les sauvegardes et restaurations ;
- ne pas activer la réplication locale → cloud tant que son protocole transactionnel n'est pas validé.

**Gate :** CI complète verte, tests métier et sécurité reproductibles, recette des parcours critiques.

### Phase 1 — Formaliser le tenant et l'installation (P0)

- auditer toutes les tables et ressources cloud pour identifier leur propriétaire et leur scope ;
- définir `publisher_customer_id`, `installation_id`, `organization_id` sans doublonner inutilement l'identité existante ;
- documenter le mapping installation ↔ organisation ↔ projet Supabase ;
- séparer rôle éditeur et rôles client ;
- définir bootstrap, transfert, désactivation et suppression logique d'une installation ;
- écrire tests A/B inter-tenant.

**Gate :** aucun accès croisé via API, SQL, RPC, Storage, Realtime ou export.

### Phase 2 — Provisioning et licences (P1)

- créer le Control Plane ;
- créer catalogue de plans et entitlements ;
- implémenter licences signées et cache offline ;
- implémenter activation/réactivation/révocation et période de grâce ;
- intégrer l'écran licence/abonnement dans les applications ;
- tester expiration hors ligne et reprise Internet.

**Gate :** une installation A ne peut pas utiliser la licence ou les secrets de B ; aucune expiration ne détruit les données.

### Phase 3 — Déploiement répétable (P1)

- installer PostgreSQL, API Rust, migrations et sauvegardes via installateur ;
- configuration initiale guidée et bootstrap Owner ;
- health check, diagnostic, logs et export support ;
- manifest de release signé, checksums, compatibilité de schéma ;
- mise à jour avec backup préalable, migration contrôlée et rollback.

**Gate :** installation propre reproductible sur une machine Windows vierge et test de restauration.

### Phase 4 — Synchronisation fiable (P1)

- spécifier propriété des données, événements, séquences et conflits ;
- implémenter Outbox transactionnelle locale ;
- consommateur cloud idempotent, ACK durable, reprise et dead-letter ;
- tests crash, timeout, doublon, collision, ordre et restauration ;
- supervision de latence et backlog.

**Gate :** zéro perte et zéro double comptabilisation dans les tests de panne.

### Phase 5 — Extensions et catalogue commercial (P2)

- définir API/contrats d'extension et permissions ;
- isoler les modules e-commerce, livraison et intégrations ;
- versionner les modules et leurs migrations ;
- activer les modules par entitlements ;
- définir facturation des développements spécifiques.

**Gate :** un module client ne peut pas casser le cœur ni accéder à un autre tenant.

### Phase 6 — Pilote multi-clients (P2)

- déployer d'abord sur un client pilote ;
- déployer un deuxième client avec base vide et configuration différente ;
- tester mises à jour indépendantes, licences, sauvegardes, support et isolation ;
- mesurer coûts réels par client et charge support ;
- ajuster les tarifs avant commercialisation large.

**Gate :** deux clients fonctionnent simultanément sans partage de données, de secrets ou d'état local.

## 8. Tests de sortie obligatoires

- Isolation A/B : lecture, écriture, recherche, exports, RPC, Storage et Realtime.
- RBAC : Founder/system_owner isolé, account_owner protégé, Admin/Manager/Caissier/Livreur scoppés à l'organisation unique et aux boutiques autorisées, appareil/serveur révoqué.
- Licence : activation, renouvellement, offline, grâce, expiration, révocation et réactivation.
- Déploiement : installation vierge, mise à jour, migration interrompue, rollback.
- Données : backup/restore, comparaison des totaux et conservation des IDs.
- Synchronisation : double envoi, payload modifié avec même idempotency key, panne réseau, crash après commit, rejeu et conflits.
- Plateformes : Web/PWA, Windows Tauri, Android ; tests sur matériel réel pour scanner et périphériques.
- Performance : pagination serveur, listes virtualisées/lazy, index tenant-first, pas de chargement complet des historiques, pas de re-render global au changement de caisse.
- Release : binaires versionnés, notes, SHA-256 et GitHub Release réelle.

## 9. Risques et arbitrages

| Risque | Mesure |
|---|---|
| Fuite inter-client | projets séparés au départ, RLS/API tests A/B |
| Panne Internet | fonctionnement local, licence signée en cache, Outbox |
| Panne du poste hôte | sauvegarde automatisée, procédure de restauration et poste de remplacement |
| Mise à jour destructive | backup, staging, migration versionnée, rollback |
| Coût cloud sous-estimé | quotas, métriques et refacturation hors forfait |
| Forks clients | extensions séparées et contrats de compatibilité |
| Licence expirée pendant offline | période de grâce et aucune suppression/blocage destructif |
| Réplication incohérente | transaction Outbox, ACK durable, conflits par agrégat |

## 10. État initial et limites connues au 12/12/2026

D'après le cahier des charges et le registre du dépôt :
- la base distante existante contient déjà organisations/memberships et policies RLS ; le schéma initial historique du dépôt est obsolète ;
- le POS local PostgreSQL + API Rust est la cible architecturale documentée ;
- la réplication locale → Supabase n'est pas encore implémentée et l'ancien endpoint de push a été neutralisé ;
- les builds natifs et recettes physiques restent à confirmer ;
- le checkout public et certaines fonctions de livraison ont progressé, mais des validations réelles restent ouvertes.

Ces éléments sont des points de départ à revérifier sur le HEAD courant avant chaque chantier. Ce document ne justifie aucune migration immédiate de la production.

## 11. Première séquence d'exécution recommandée

1. Auditer le schéma Supabase réel et les migrations appliquées ; produire une matrice table → propriétaire → tenant scope → accès.
2. Auditer PostgreSQL local et le service Rust ; produire la même matrice pour les données locales.
3. Comparer les deux modèles et définir la propriété de chaque agrégat avant toute réplication.
4. Écrire les tests d'isolation A/B sur les fonctions et ressources existantes.
5. Stabiliser backup/restore et la chaîne native.
6. Implémenter le Control Plane uniquement après validation du modèle d'installation et des frontières de sécurité.

**Aucune donnée de production ne doit être migrée ou modifiée dans la première séquence.**
