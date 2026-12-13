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
