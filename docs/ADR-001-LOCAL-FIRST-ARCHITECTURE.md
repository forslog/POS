# ADR-001 — Architecture locale prioritaire (Local-first)

- Statut : accepté comme règle d'architecture cible
- Date : 2026-12-13
- Portée : toutes les éditions du POS (Windows, Android, PWA si prise en charge)

## Décision

Le moteur métier et les données opérationnelles appartiennent au serveur local de l'installation. Supabase n'est jamais le moteur transactionnel du POS : il est uniquement un service distant de synchronisation, de sauvegarde distante et, si le client l'active, de publication des données explicitement autorisées.

### Source de vérité

1. PostgreSQL local est la source de vérité pour les opérations du magasin.
2. L'API locale Rust est la seule frontière d'accès aux opérations métier.
3. Le client React/TypeScript ne contient que la présentation, la validation ergonomique et l'état d'interface. Il ne décide jamais de l'autorisation finale et ne réalise aucune écriture métier directe.
4. Une opération validée localement est immédiatement disponible, même sans Internet.
5. La synchronisation distante est asynchrone, rejouable, idempotente et observable. Une panne Supabase ne bloque jamais la vente locale.

## Responsabilités

### Serveur local Rust

- Authentification locale et sessions/appareils.
- Autorisations et contrôle multi-tenant côté serveur.
- API versionnée pour catalogue, variantes, prix, taxes, stock, achats, ventes, paiements, retours, remboursements, sessions de caisse, clôtures, rapports et audit.
- Transactions SQL atomiques, contraintes, clés d'idempotence et journal d'audit.
- Outbox/inbox transactionnelle pour la synchronisation.
- Sauvegarde et restauration locales.
- Contrôle de santé, migrations locales et diagnostics.

Aucune commande de vente, réception, retour, remboursement, mouvement de stock ou clôture ne doit dépendre d'un RPC Supabase.

### Supabase

- Transport et stockage de synchronisation distante.
- Réplication des entités explicitement synchronisables et de leurs versions.
- Sauvegarde distante chiffrée selon la politique du client.
- Realtime uniquement comme signal de disponibilité de changements distants, jamais comme mécanisme d'autorité transactionnelle locale.
- Provisionnement du cloud et gestion des identités cloud uniquement si ces modules sont activés.

Supabase ne doit pas héberger la logique transactionnelle primaire du POS. Les Edge Functions/RPC cloud ne remplacent pas les commandes du serveur local.

## Contrat de synchronisation

- Outbox écrite dans la même transaction PostgreSQL que l'opération métier.
- Identifiant global stable, tenant, appareil, version de schéma et version d'entité.
- Clé d'idempotence stable et hash du payload.
- États explicites : pending, in_flight, acked, conflict, dead_letter.
- Reprises avec backoff, limites et visibilité dans l'administration.
- Détection de conflits explicite ; aucune stratégie last-write-wins pour les ventes, paiements, remboursements ou mouvements de stock.
- Accusé de réception distant persistant localement.
- Synchronisation reprenable après arrêt brutal, perte réseau ou redémarrage.
- Un événement déjà acquitté ne doit jamais être rejoué comme une seconde opération financière.
- Secrets Supabase stockés dans le coffre de l'OS / configuration sécurisée, jamais dans le dépôt ni dans le bundle public. Seules les clés publiques autorisées peuvent être présentes dans le client, si l'architecture de synchronisation les exige.

## Multi-commerce et multi-clients

- Le schéma et le cœur métier sont génériques et pilotés par la configuration tenant : secteur, catégories, unités, taxes, attributs, moyens de paiement, libellés, workflows et modules.
- Aucun nom, catalogue, taxe, unité ou workflow d'un commerce donné ne doit être codé en dur dans le cœur.
- Chaque client possède son identifiant tenant et sa base locale isolée.
- Chaque client peut choisir son propre projet cloud Supabase ou désactiver la synchronisation.
- La configuration cloud est un profil de synchronisation, distinct de l'initialisation et du fonctionnement local.
- Changer de projet cloud ne doit ni recréer ni migrer destructivement la base locale.

## Interdictions

- Aucun import métier direct de `@supabase/supabase-js` dans les composants, hooks ou domaines POS.
- Aucun appel direct Supabase depuis les écrans pour lire ou écrire les données opérationnelles.
- Aucun RPC Supabase requis pour finaliser une vente, encaisser, réceptionner un achat, retourner ou rembourser un article, ajuster le stock ou clôturer une caisse.
- Aucun secret `service_role`, `sb_secret`, token personnel Supabase ou secret d'administration dans l'application cliente.
- Aucun couplage du cœur métier à un secteur commercial ou à un client.

Les modules de synchronisation peuvent utiliser le SDK Supabase dans une couche d'infrastructure isolée. Cette exception ne s'étend pas aux domaines métier ni à l'interface.

## État du code observé le 13-12-2026

L'implémentation actuelle n'est pas encore conforme à cette décision :

- `src-tauri/src/local_runtime.rs` installe PostgreSQL 18 et expose seulement `GET /health`.
- Le rôle PostgreSQL applicatif local est provisionné sans privilèges sur les tables ; le schéma métier et les routes locales ne sont pas encore installés.
- `src/auth/supabase.ts` crée un client Supabase global.
- `src/auth/AuthGate.tsx` s'appuie directement sur Supabase Auth, les memberships et les RPC cloud.
- Les écrans et `src/App.tsx` utilisent encore des lectures/écritures Supabase pour des opérations métier.

Le PostgreSQL local est donc un socle de runtime, pas encore le backend métier réellement utilisé par l'application. Il ne faut pas présenter l'application comme local-first tant que les critères ci-dessous ne sont pas satisfaits.

## Plan de migration obligatoire

1. Installer un schéma PostgreSQL local versionné, avec migrations reproductibles et contrôles d'intégrité.
2. Construire l'API Rust locale authentifiée, avec autorisation par tenant et tests négatifs.
3. Déplacer les opérations transactionnelles : ventes/paiements, stock, achats/réceptions, retours/remboursements, sessions et rapprochement de caisse.
4. Remplacer l'accès métier Supabase dans le frontend par des clients d'API typés (desktop/mobile) ; interdire les imports Supabase hors du module de synchronisation et des adaptateurs d'identité cloud autorisés.
5. Implémenter l'outbox/inbox transactionnelle et le moteur de synchronisation.
6. Ajouter le mode dégradé/hors ligne, les conflits, les reprises, les métriques et les outils de diagnostic.
7. Valider la migration de données, le backup/restore et les scénarios de coupure réseau.
8. Retirer les chemins cloud transactionnels devenus inutiles après migration et vérifier qu'aucun écran n'en dépend.

## Critères d'acceptation

- Une vente, un paiement, un retour, un remboursement, un achat, une réception, un mouvement de stock et une clôture fonctionnent avec Internet désactivé.
- Aucune de ces opérations ne produit de requête Supabase synchrone ou bloquante.
- Arrêter brutalement l'application à chaque étape ne perd ni ne duplique une transaction.
- Deux clients ne peuvent pas accéder aux données de l'autre, y compris via l'API locale et les sauvegardes.
- Les tests de concurrence prouvent qu'un stock ou un montant remboursable ne peut pas être consommé deux fois.
- La synchronisation répétée est idempotente et les conflits financiers sont mis en quarantaine pour résolution.
- Le changement ou la désactivation du projet Supabase ne modifie pas la capacité à utiliser la caisse.
- La suite de tests couvre migrations vierges, mises à niveau, restauration, permissions, intégrité et panne réseau.


## Addendum — séparation caisse locale / commandes e-commerce / application Android

Cette précision complète et prévaut sur toute formulation ambiguë de la décision initiale.

### Vente physique en magasin (POS caisse)

- La caisse du magasin est locale-first et offline-first.
- Une vente physique, son paiement, l'émission du reçu, la décrémentation du stock et l'écriture comptable locale doivent être finalisés sur le serveur local et PostgreSQL local, sans accès Internet.
- La synchronisation cloud intervient après reconnexion. Elle ne bloque ni ne retarde la confirmation locale de la vente.
- La caisse ne doit jamais afficher « vente réussie » avant le commit PostgreSQL local.
- La vente confirmée est ajoutée à l'outbox dans la même transaction SQL que les lignes de vente, le paiement, les mouvements de stock et l'audit.

### Website e-commerce

- Le site e-commerce est un canal de prise de commande, pas une caisse distante et pas le système maître du stock.
- Il transmet des commandes en attente vers l'espace de synchronisation du tenant dans Supabase.
- Ces commandes sont importées dans la POS locale et/ou l'application Android du commerce.
- À réception, la POS locale crée une commande locale avec identifiant d'origine distant et idempotency key ; les répétitions de synchronisation ne créent jamais de doublons.
- Une commande web est distincte d'une vente physique : elle ne devient une vente POS qu'au moment du traitement/acceptation/encaissement défini par la configuration du commerce.
- La disponibilité affichée sur le site est indicative et datée tant qu'elle n'a pas été confirmée par la POS locale. La réservation réelle de stock doit être arbitrée par le système local ou par un protocole de réservation distant explicitement défini, jamais par une simple lecture du stock cloud.
- Les statuts et transitions des commandes web sont synchronisés avec une machine d'état documentée ; les conflits sont signalés, pas résolus par last-write-wins.

### Application Android

L'application Android peut fonctionner selon deux modes explicites :

1. **Mode connecté au serveur local** : l'Android agit comme terminal de la POS et toutes les commandes métier passent par l'API locale.
2. **Mode distant via Supabase** : l'Android peut consulter et traiter des commandes e-commerce et demander/autoriser un remboursement selon les droits du compte et les règles cloud dédiées.

Pour un remboursement initié depuis Android alors que le serveur local est inaccessible :
- Android enregistre une intention de remboursement cloud, identifiée de façon unique, avec vente d'origine, lignes, quantités, montant, devise, motif, utilisateur, appareil et preuve d'autorisation.
- Cette intention n'est pas réputée avoir modifié le stock local.
- À la prochaine synchronisation, le serveur local valide atomiquement l'intention : existence de la vente, quantités déjà remboursées/retournées, plafond remboursable, devise, statut, permissions, idempotence et éventuelle incompatibilité avec un autre remboursement.
- Le serveur local inscrit le remboursement effectif, les écritures de caisse/financières et les mouvements de stock selon la disposition du retour.
- En cas de conflit ou dépassement, la demande est mise en conflit/revue manuelle ; aucune écriture financière ou stock locale n'est appliquée partiellement.
- Si l'entreprise exige un remboursement immédiatement définitif sans connexion au serveur local, il faut une autorité transactionnelle distante dédiée avec réservation atomique des montants remboursables et un protocole de rapprochement strict. Ce mode doit être activé explicitement et ne peut pas être simulé par un simple insert Supabase.

Ainsi, « Android peut demander/autoriser » ne signifie pas que Supabase devient l'autorité du stock local. La validation finale de l'effet sur les livres locaux et le stock demeure une transaction du serveur local, sauf mode distant transactionnel explicitement choisi par le tenant.

### Synchronisation : flux et idempotence

- Les événements POS locaux vont de l'outbox locale vers Supabase après reconnexion.
- Les commandes e-commerce et les intentions Android distantes entrent dans une inbox cloud puis sont importées localement.
- Chaque message porte `tenant_id`, `origin_id`, `event_id`, `idempotency_key`, `schema_version`, `aggregate_type`, `aggregate_id`, `occurred_at`, `device_id` et un hash de payload.
- La réception, l'enregistrement dans l'inbox et l'acquittement suivent un protocole durable. Un message rejoué est reconnu et ne produit pas une seconde vente, un second remboursement ou un second mouvement.
- La synchronisation est bidirectionnelle mais les domaines ont des autorités explicites : POS locale pour ventes physiques, stock réel et clôtures ; canal e-commerce pour la création des demandes de commande ; Android distant pour les demandes/approbations autorisées ; serveur local pour l'application effective des effets sur stock et comptabilité locale.
- Supabase inaccessible ne bloque jamais les ventes physiques en magasin.

### Scénarios obligatoires de test

1. Vente en magasin sans Internet, redémarrage brutal après commit, reconnexion et synchronisation : une vente et un seul mouvement de stock.
2. Rejeu du même événement local plusieurs fois : aucun doublon.
3. Commande e-commerce créée hors ligne côté magasin puis importée après reconnexion : une seule commande locale.
4. Deux appareils importent la même commande web : une seule commande locale par tenant.
5. Android demande deux fois le même remboursement : une seule intention et un seul remboursement effectif.
6. Deux remboursements concurrents dépassant ensemble le solde remboursable : un seul est accepté, l'autre est mis en conflit/refusé.
7. Remboursement Android en mode distant pendant que la POS est hors ligne : aucun mouvement de stock local avant validation/réconciliation par le serveur local.
8. Supabase désactivé : vente physique, paiements locaux, gestion du stock, retours locaux et clôture restent fonctionnels.
9. Connexion à un autre projet Supabase : aucune donnée locale n'est supprimée ni mélangée entre tenants.


## Addendum — suivi des commandes et livraisons (expérience de tracking type DHL)

Le suivi doit être disponible dans l'application Android et sur le site e-commerce, avec une page de suivi publique adaptée au mobile. Il s'agit d'une expérience de tracking de colis/commandes inspirée des standards de clarté de DHL, sans prétendre être une intégration DHL.

### Principes

- Chaque commande expédiable reçoit un numéro de suivi unique, non séquentiel et non devinable, ainsi qu'un QR code et un code-barres.
- Le client peut ouvrir le suivi depuis son compte, un lien sécurisé ou saisir le numéro de suivi sur le site.
- L'application Android des opérateurs permet de scanner le code et d'enregistrer les événements autorisés.
- Le site et l'application affichent la même chronologie synchronisée, avec statut actuel, date/heure, lieu si autorisé, événement, motif d'exception et prochaine étape lorsqu'elle est connue.
- Le suivi reste disponible en lecture sur les données cloud les plus récentes ; les événements produits sur un terminal local hors ligne sont publiés après reconnexion et portent leur heure réelle d'événement et leur heure de synchronisation.
- Ne jamais afficher au public l'adresse privée complète, le téléphone, les données de paiement, les notes internes ou les identifiants internes. Les lieux affichés doivent être des agences/points relais ou des libellés de zone configurés et autorisés.
- Les événements de tracking sont append-only : une correction est un nouvel événement d'annulation/correction avec auteur et motif, pas une modification silencieuse de l'historique.
- Un statut ne peut pas être avancé arbitrairement : chaque transition est validée selon le workflow, le rôle, l'affectation et les preuves exigées.
- Le tracking est un sous-système logistique générique, activable par tenant et indépendant du secteur d'activité.

### Cycle de vie initial configurable

Le workflow de base proposé est :
1. Commande reçue
2. Commande confirmée
3. Préparation en cours
4. Prête à expédier
5. Expédiée / prise en charge
6. En transit
7. Arrivée au centre de distribution
8. En cours de livraison
9. Livrée

États d'exception : en attente de retrait, tentative de livraison échouée, adresse à clarifier, retard, colis endommagé, retour à l'expéditeur, annulée. Le tenant peut renommer, masquer ou adapter certains jalons, sans supprimer les événements d'audit ni casser les codes d'état canoniques.

Les commandes à retrait en magasin utilisent un workflow distinct et ne doivent pas afficher des étapes de transport inexistantes.

### Données et responsabilités

- PostgreSQL local est la source de vérité des expéditions préparées/prises en charge localement et des événements créés par les opérateurs du magasin.
- Le serveur local valide les transitions, les rôles, les scans, l'affectation du livreur, les preuves et l'horodatage.
- Supabase transporte les événements et expose le dernier état synchronisé pour la page publique et l'application distante ; sa panne n'empêche ni les ventes ni les scans locaux.
- Les commandes créées sur le site sont cloud-originated jusqu'à leur importation. Les commandes importées reçoivent un identifiant local stable et une correspondance avec l'identifiant cloud.
- Les événements cloud entrants (ex. mise à jour d'un transporteur externe ou action Android distante autorisée) sont d'abord validés et dédupliqués. Les événements incompatibles sont mis en conflit, pas appliqués aveuglément.
- Les intégrations transporteurs (DHL, autres transporteurs, API d'agrégateurs) sont des adaptateurs optionnels isolés. Chaque transporteur garde son propre numéro externe ; le POS conserve un numéro de suivi interne unifié.

### Preuves de livraison et confidentialité

Selon le workflow activé : scan QR/barcode, signature, nom du réceptionnaire, code OTP à usage unique, photo ou géolocalisation ponctuelle. Ces preuves sont configurables, minimisées et soumises aux règles de conservation et de consentement du tenant. Aucune géolocalisation continue du livreur ne doit être activée par défaut.

### Notifications

Notifications configurables par e-mail, SMS, push ou WhatsApp via fournisseurs connectés : commande confirmée, expédiée, en livraison, incident et livrée. Elles sont déclenchées par événements validés, envoyées via une file asynchrone avec idempotence, journal de livraison et reprise. Les notifications ne font jamais partie de la transaction critique de vente.

### Tests d'acceptation tracking

1. Création d'une commande web, import local, création du numéro de suivi et affichage de la chronologie sur site et Android.
2. Scan de colis hors ligne sur Android connecté au serveur local : événement persisté localement puis synchronisé après reconnexion, sans doublon.
3. Rejeu d'un même webhook transporteur ou scan : un seul événement.
4. Transition invalide ou utilisateur sans rôle : refus serveur et aucune modification de l'historique.
5. Livraison avec OTP incorrect : refus ; OTP valide : preuve horodatée et statut livré.
6. Tentative de consultation avec numéro aléatoire/invalide : aucune fuite d'informations ni énumération.
7. Page publique : aucune adresse complète, téléphone, paiement ou note interne.
8. Synchronisation retardée : ordre chronologique basé sur occurred_at, indication de fraîcheur et gestion des horloges décalées.
9. Annulation/correction d'événement : événement compensatoire audité, historique conservé.
10. Site et Android affichent la même chronologie après synchronisation.


### Workflow métier confirmé par le propriétaire du produit — suivi de commande

Ce workflow remplace le cycle de vie générique proposé ci-dessus pour les commandes livrées. L'ordre métier communiqué est conservé :

1. **Commande confirmée** — commande enregistrée et acceptée.
2. **Préparation en cours** — articles en cours de préparation.
3. **Livreur sélectionné** — un livreur est affecté à la commande.
4. **Aucune étape 4** — le numéro 4 provenait d'une faute de frappe dans la définition initiale ; il n'existe aucun jalon métier à cet emplacement.
5. **Colis picked et expédié** — colis pris en charge par le livreur et expédié.
6. **En transit** — événements de transport et localisation autorisée.
7. **En cours de livraison** — le livreur effectue la livraison.
8. **Livré** — confirmation et preuve de livraison.
9. **Validation ou retour complet/partiel** — après livraison, le client valide la commande ou signale un retour total/partiel. La validation et le retour sont des issues distinctes ; un retour partiel conserve les articles acceptés et les quantités retournées.
10. **Paiement** — étape de paiement à tracer avec montant, devise, moyen, statut, date et référence. Le paiement ne doit pas être supposé effectué au simple passage au statut « livré ».

Le moteur de workflow doit distinguer :
- le statut logistique de la commande/expédition ;
- la décision client (validée, contestée, retour partiel, retour complet) ;
- le statut financier (à payer, paiement partiel, payé, remboursement en attente, remboursé partiellement, remboursé).

Ces trois axes ne doivent pas être confondus dans un unique champ de statut. Chaque transition est horodatée, attribuée à un acteur, auditée et synchronisée avec une clé d'idempotence. Le retour déclenche une inspection et une décision sur le stock (remettre en stock, endommagé, rebut) ; le remboursement financier est une opération distincte, autorisée et enregistrée dans le journal financier local.

Le tracking public affiche les jalons logistiques et les mises à jour client pertinentes, mais ne divulgue pas les détails de paiement ou les notes internes.


## Décisions confirmées — choix livraison / tracking / e-commerce

Date de confirmation : 13 décembre 2026.

- **Livraison : both.** Le produit doit gérer la livraison par livreurs internes et, lorsque le commerce le configure, la remise à un transporteur externe. Le choix d'un mode est porté par chaque expédition ; une même organisation peut activer les deux.
- **Tracking : both.** Le suivi combine chronologie d'événements et GPS facultatif. Le GPS est activé par organisation et par tournée/livraison, avec consentement, permissions, rétention limitée et collecte pendant la mission uniquement. Aucun suivi continu par défaut.
- **Preuves de livraison : OTP, photo et scan.** Ces preuves sont configurables par tenant et par commande. L'OTP doit être à durée limitée, stocké sous forme de hash, limité en tentatives et invalidé après usage. Les photos sont stockées dans un stockage contrôlé avec accès privé et règles de rétention. Le scan QR/barcode atteste une étape mais ne suffit pas seul à prouver la remise au destinataire.
- **Transporteurs : internal.** Le périmètre initial est un tracking et une flotte gérés dans le produit ; aucune API DHL/FedEx/UPS ou agrégateur n'est requise pour le premier lot. Préserver une interface d'adaptateur pour de futures intégrations, sans développer ni activer ces connecteurs à ce stade.
- **E-commerce : both.** Le site transmet les commandes vers le cloud lorsque disponible et conserve une file de commandes locale côté navigateur/appareil si le réseau est indisponible. À la reconnexion, l'envoi est idempotent. La commande reste en attente jusqu'à son accusé de réception cloud, puis elle est importée par le POS local/Android. Le site ne prétend pas réserver du stock réel en cas d'indisponibilité du serveur local ; il affiche la disponibilité et son horodatage comme indicatifs.
- Les commandes importées depuis le web et les ventes physiques gardent des origines/canaux distincts. La commande web ne décrémente le stock local qu'au moment de la réservation ou de l'acceptation locale explicitement définie par le workflow.

### Conséquences d'implémentation

1. Module de flotte interne : livreurs, véhicules optionnels, disponibilité, affectations, tournées et historique d'affectation.
2. Module tracking : expédition, numéro de suivi, événements append-only, scan, coordonnées GPS ponctuelles, preuves OTP/photo, incidents et page publique de suivi.
3. API Rust locale comme autorité pour les événements de livraison générés dans le magasin ; Android distant peut mettre en file des commandes d'action signées et idempotentes.
4. Modèle de commande web avec file locale navigateur, identifiant client stable, clé d'idempotence, état de soumission, reprise et accusé cloud.
5. Synchronisation cloud uniquement comme transport ; les commandes importées sont dédupliquées dans l'inbox locale avant création des objets métier.
6. La commande, l'affectation, les scans et événements locaux ainsi que l'outbox sont écrits dans la même transaction PostgreSQL lorsque leur cohérence l'exige.
7. Les statuts logistique, décision client et statut financier restent trois axes séparés ; le paiement à la livraison doit être rapproché avec les encaissements et la caisse locale.

### Ambiguïté métier restante

Le choix « Livraison : both » est interprété comme livraison par livreur interne et expédition via un transporteur externe possible, tandis que « Transporteurs : internal » signifie que la première version ne développe que la flotte et le tracking internes, sans intégration API de transporteurs tiers. Cette interprétation devra être confirmée avant la conception finale des connecteurs.


### Décision confirmée — validation de réception et traitement des retours

Date de confirmation : 13 décembre 2026.

L'étape 4 est supprimée : elle provenait d'une faute de frappe et ne représente ni statut ni action du workflow.

Après le jalon **Livré**, la réception et les éventuels retours suivent les règles suivantes :

1. **Validation numérique par le client (voie privilégiée)** : le client peut confirmer la réception depuis le site web ou l'application Android. Il peut également signaler une anomalie et demander un retour total ou partiel. La confirmation de réception ne vaut pas renonciation aux droits de retour applicables.
2. **Remise sans accès numérique** : si le client ne dispose pas du site ou de l'application, le livreur enregistre une preuve alternative de remise. Selon la procédure activée par le tenant et les règles applicables, cette preuve peut être une photo du visage du réceptionnaire ou de sa pièce d'identité. La preuve est horodatée, liée à la livraison et à l'identité du livreur, et ne doit pas être rendue publique.
3. **Traitement administratif** : un administrateur autorisé peut ouvrir, examiner et traiter un dossier de retour, y compris un retour partiel ou complet, même si le client n'a pas utilisé le site ou l'application. Toute décision doit indiquer l'acteur, la date, le motif, les lignes et quantités concernées, l'état d'inspection et la disposition des articles.
4. **Séparation des décisions** : la preuve de remise du livreur établit la remise déclarée, mais ne constitue pas à elle seule une validation de satisfaction du client et ne déclenche pas automatiquement un paiement définitif ou le rejet d'un retour.
5. **Effets métier** : le retour est enregistré comme un dossier/événement distinct ; l'inspection détermine si chaque article est remis en stock, déclaré endommagé ou mis au rebut. Le remboursement éventuel est une opération financière distincte, soumise aux autorisations et à la validation transactionnelle du serveur local, puis synchronisée.
6. **Confidentialité et sécurité des preuves** : les photos de visage ou de documents d'identité sont des données sensibles du point de vue de la vie privée. Leur collecte doit être justifiée et configurable, limitée au strict nécessaire, protégée par stockage privé et contrôle d'accès, journalisée et soumise à une durée de conservation définie. Prévoir une alternative lorsque la collecte n'est pas autorisée ou refusée. Aucune image de pièce d'identité ou de visage ne doit apparaître dans le suivi public.

### Workflow de livraison corrigé

1. Commande confirmée
2. Préparation en cours
3. Livreur sélectionné
4. *(Aucun jalon — numéro supprimé)*
5. Colis pris en charge et expédié
6. En transit
7. En cours de livraison
8. Livré — preuve de remise enregistrée
9. Validation numérique du client, ou ouverture/traitement administratif d'un retour total ou partiel
10. Paiement et rapprochement financier selon le mode de paiement configuré

La chronologie logistique, la décision de réception/retour et l'état financier restent trois axes indépendants. Le suivi public n'expose que les événements logistiques et les informations client explicitement autorisées.


### Décision confirmée — paiement des commandes livrées (COD)

Date de confirmation : 13 décembre 2026.

Le mode de paiement retenu pour les commandes livrées est **COD (Cash on Delivery / paiement à la livraison)**.

Règles fonctionnelles :
- Le montant dû est présenté au client avant la confirmation de remise, avec devise et détail du solde.
- Le livreur collecte le montant dû au moment de la livraison, selon les moyens de paiement autorisés et configurés par le tenant (espèces et autres moyens éventuels).
- Le livreur enregistre le montant réellement collecté, le moyen de paiement, l'heure, la référence éventuelle et l'identifiant de la livraison. Une collecte partielle doit être explicitement enregistrée comme paiement partiel avec solde restant ; elle ne doit jamais être marquée « payée » par défaut.
- La preuve de remise et l'encaissement sont deux événements distincts. Une livraison peut être marquée remise sans être financièrement réglée, et un paiement ne prouve pas à lui seul la remise du colis.
- Le paiement COD est d'abord enregistré localement par le serveur POS lorsqu'il est connecté au réseau local. En mode Android distant sans serveur local, l'encaissement déclaré est une demande/événement en attente de validation et de rapprochement ; il ne devient pas une écriture comptable locale définitive avant validation idempotente par le serveur local, sauf protocole transactionnel distant dédié explicitement activé.
- À son retour, le livreur remet les fonds selon la procédure du commerce. Le système rapproche les montants collectés par livreur/livraison avec la caisse et signale les écarts, annulations, paiements manquants ou excédents.
- Les retours et remboursements sont traités séparément du paiement COD initial. Tout remboursement doit référencer le paiement d'origine, respecter le montant net remboursable et produire une écriture d'audit et financière idempotente.
- Les statuts financiers restent indépendants du tracking : à percevoir, partiellement perçu, perçu, écart à rapprocher, remboursement en attente, remboursé partiellement ou totalement.

Scénarios de test obligatoires :
1. Livraison COD avec paiement intégral : un seul encaissement et statut « perçu ».
2. Livraison COD avec paiement partiel : solde restant exact, statut partiellement perçu.
3. Livraison déclarée remise sans encaissement : la commande reste financièrement due.
4. Encaissement enregistré deux fois ou synchronisé plusieurs fois : aucun doublon financier.
5. Déclaration Android distante hors ligne : mise en attente puis rapprochement local sans double encaissement.
6. Retour partiel après paiement COD : calcul du montant remboursable à partir des lignes/quantités et du paiement d'origine.
7. Clôture de tournée/livreur : rapprochement des montants attendus et remis, avec écarts audités.
