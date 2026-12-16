# ADR-002 — Serveur magasin Rust multiposte et interface React Native native

- Statut : décision acceptée, implémentation à réaliser
- Date : 16 décembre 2026
- Branche : `main`
- Remplace : les choix d'interface Windows egui et de runtime POS hébergé par le shell Tauri lorsqu'ils contredisent cette ADR.
- Complète : ADR-001 — architecture locale prioritaire.

## Décision

Le magasin possède un **serveur Rust indépendant** qui constitue l'unique autorité transactionnelle de l'installation. Il expose une API versionnée sur le réseau local, utilise PostgreSQL local comme stockage durable et gère l'appairage, les sessions, les autorisations et toute la synchronisation cloud.

La caisse utilise une **interface React Native partagée**, rendue avec des contrôles natifs sur Windows via React Native for Windows et sur mobile via React Native. Le binaire Windows ne doit embarquer ni WebView/WebView2, ni Tauri, ni egui. L'ancienne interface egui est conservée pendant la migration puis retirée après parité fonctionnelle et validation de la release.

## 1. Serveur magasin

- Créer un binaire/service Rust indépendant du client graphique (cible proposée : `apps/store-server`).
- Le service démarre avec Windows, fonctionne sans session utilisateur interactive, expose readiness/health et arrête proprement PostgreSQL.
- PostgreSQL est installé/provisionné et supervisé par le serveur. Son port écoute uniquement sur loopback ; aucun client LAN ne reçoit d'identifiants SQL.
- L'API Rust écoute sur l'interface LAN nécessaire, avec TLS, limites de débit, validation stricte, journal d'audit et versionnement.
- Le client monoposte utilise exactement la même API via loopback. Aucun chemin métier alternatif n'est autorisé.
- Une installation/tenant possède une identité serveur stable. Les décisions d'autorité et de fencing empêchent deux serveurs actifs d'accepter simultanément des écritures pour le même magasin.

## 2. Appairage des postes

- Découverte LAN (mDNS ou saisie d'adresse) = mécanisme de découverte seulement, jamais preuve d'identité.
- Le serveur affiche un QR/code d'appairage à usage unique, à durée courte, lié à l'installation et à un périmètre magasin.
- L'administrateur autorise le poste ; l'échange établit une identité d'appareil et un secret/ticket révocable. Seul le hash du secret est conservé côté serveur.
- Chaque requête vérifie séparément l'identité du poste, l'utilisateur, le tenant, le magasin, le rôle et les permissions.
- Liste d'appareils appairés : nom, dernière activité, statut, date d'appairage et révocation.
- Les changements de tenant ou de magasin ne sont jamais acceptés depuis un simple champ fourni par le client.

## 3. Autorité métier unique

Les opérations suivantes passent exclusivement par les commandes/routes du serveur magasin :
- ouverture, reprise et clôture de caisse ;
- panier finalisé, vente, paiement, reçu et annulation autorisée ;
- catalogue/prix/taxes nécessaires à la vente ;
- stock, ajustements, inventaires, réceptions et mouvements ;
- retours et remboursements ;
- rapports et audit dérivés des transactions locales.

Chaque commande métier vérifie autorisation et idempotence côté serveur. Les changements financiers et de stock sont transactionnels PostgreSQL ; la vente, ses paiements, mouvements de stock, journal d'audit et événement outbox sont validés dans une transaction cohérente. L'interface ne fait que présenter les données et les résultats du serveur.

Interdictions :
- aucun accès PostgreSQL direct depuis un poste client ;
- aucune écriture métier directe depuis React Native vers Supabase ;
- aucun fallback silencieux vers le cloud quand le serveur magasin est indisponible ;
- aucun faux succès avant commit durable PostgreSQL.

## 4. Synchronisation centralisée

- Le serveur magasin est l'unique producteur, lecteur, expéditeur et arbitre de l'outbox/inbox.
- Chaque mutation métier ajoute son événement outbox dans la même transaction PostgreSQL.
- L'outbox conserve identifiant global, tenant, magasin, appareil/acteur, type/version d'événement, clé d'idempotence, hash de payload, nombre d'essais, prochaine tentative et horodatages.
- États minimum : `pending`, `in_flight`, `acked`, `conflict`, `dead_letter`.
- Le worker Rust applique backoff, reprise après redémarrage, verrouillage contre les doubles workers et ACK seulement après confirmation de persistance distante.
- Un écran d'administration expose les envois en échec, la cause, la date, le nombre de tentatives et une action de rejeu contrôlée.
- Les conflits financiers et de stock sont mis en quarantaine ; pas de last-write-wins.
- Les postes clients n'embarquent aucun worker de synchronisation et ne parlent pas directement au projet Supabase.
- Une panne Internet ne bloque pas les opérations locales autorisées ; une panne du serveur magasin bloque les écritures des autres postes et doit être clairement signalée.

## 5. Interface unique React Native

- Cible Windows : React Native for Windows, rendu natif, sans WebView.
- Cible Android : React Native natif ; migration depuis Capacitor à réaliser sans dupliquer les écrans métier.
- Une seule base de composants, navigation, formulaires et parcours caisse. Les adaptations de plateforme restent dans les adaptateurs natifs.
- Le domaine métier reste dans `crates/pos-core` / contrats typés ; les clients RN utilisent un client API typé et ne réimplémentent pas les règles d'autorisation.
- Web/PWA reste un canal distinct si nécessaire, mais ne doit pas devenir une deuxième caisse concurrente : réutiliser les contrats et, après étude, les composants compatibles React Native Web.
- `apps/desktop-native` (egui) est retiré du dépôt et des pipelines. Aucun retour à cette interface ne doit être fait ; les validations de parité, périphériques et accessibilité s'effectuent sur React Native Windows.

## 6. Découpage d'implémentation

1. **M0 — contrats et modèle de sécurité** : API, identités serveur/appareil, pairing, permissions, idempotence, modèle de fencing.
2. **M1 — serveur magasin** : service Windows Rust, PostgreSQL, migrations, health/readiness, TLS LAN, sauvegarde/restauration.
3. **M2 — API métier** : sessions de caisse, ventes/paiements, stock, achats/réceptions, retours/remboursements, clôtures et audit.
4. **M3 — synchronisation** : outbox/inbox transactionnelle, worker serveur unique, ACK durable, conflits et console des échecs.
5. **M4 — client React Native** : pairing, authentification, catalogue, caisse, stock, clôture, états réseau et erreurs.
6. **M5 — parité et bascule Windows/Android** : périphériques, packaging, mise à jour, migration des données et tests terrain.
7. **M6 — retrait** : désactiver les chemins métier cloud directs, retirer egui/Tauri/Capacitor uniquement lorsque les critères de sortie sont satisfaits.

## 7. Critères de clôture

- Deux postes appairés voient le même état de caisse et de stock ; un poste non appairé ou révoqué est refusé.
- Le serveur reste disponible après fermeture de session Windows et redémarre correctement après panne.
- Les ports PostgreSQL ne sont pas accessibles depuis le LAN.
- Ouverture/vente/paiement/stock/retour/remboursement/clôture fonctionnent Internet coupé, avec commit PostgreSQL local.
- Aucun client ne possède de chemin d'écriture métier ou de synchronisation cloud parallèle.
- Les tests de concurrence empêchent double encaissement, stock négatif non autorisé et double remboursement.
- Chaque événement outbox est rejouable sans duplication ; les échecs sont visibles et récupérables.
- La restauration d'une sauvegarde est testée sur une installation vierge.
- Le binaire Windows est natif React Native for Windows et ne dépend d'aucun runtime WebView.
- Les parcours et périphériques sont validés avant suppression de egui.

## État initial vérifié sur main au 16-12-2026

- `src-tauri/src/local_runtime.rs` embarque PostgreSQL 18 et Axum, mais le runtime reste lié au shell Tauri, écoute sur `127.0.0.1:8765` et expose uniquement `GET /health`.
- `src-tauri/src/local_session.rs` contient une première session locale opaque, mais elle ne représente pas encore une identité d'appareil appairé ni une autorisation complète tenant/magasin/rôle.
- `src-tauri/src/server_role.rs` contient une évaluation de candidats LAN ; la découverte ne constitue pas une élection/fencing et ne doit pas autoriser les écritures.
- `apps/desktop-native` est encore l'application Windows publiée et repose sur egui/eframe.
- Le frontend racine est React/Vite ; Android est encore Capacitor. Aucun client React Native Windows n'est encore présent.
- Les commandes caisse/stock de l'exécutable egui utilisent encore les clients Supabase dans `crates/pos-infra`. L'outbox du serveur magasin n'est donc pas encore l'unique synchroniseur.

**Statut : ADR_ACCEPTED / RNW_SHELL_SCAFFOLDED / BUSINESS_PARITY_NOT_STARTED.** La présence de PostgreSQL, Axum, sessions ou évaluateur LAN ne vaut pas livraison du serveur multiposte. Les migrations et les bascules doivent être livrées progressivement, testées et documentées sans supprimer les parcours existants prématurément.


## 8. Sécurité minimale — préférence produit

L'objectif est de réduire le nombre de mécanismes, de règles et de contrôles redondants, pas de rendre les données métier publiques.

- **Une seule frontière métier :** le serveur Rust valide la session du poste/utilisateur et les permissions métier ; les clients n'accèdent pas directement à PostgreSQL local ni aux tables Supabase métier.
- **Pas de défense en profondeur redondante dans chaque écran/client.** Les contrôles métier sont centralisés côté serveur ; les clients affichent les refus et ne réimplémentent pas les règles.
- **RLS Supabase :** conserver RLS activé sur toutes les tables des schémas exposés (notamment `public`). Simplifier en supprimant progressivement les accès directs des clients aux tables métier, puis ne conserver que les politiques minimales réellement nécessaires aux surfaces publiques (ex. catalogue publié) et aux fonctions cloud explicitement utilisées. Pas de politiques permissives globales `USING (true)` sur les données privées. Les tables internes restent non exposées et sans droits `anon`/clients.
- **Pas de MFA obligatoire** pour l'usage courant des postes magasin, sauf besoin réglementaire/administratif établi. Pas de captcha, de contrôle de mot de passe compromis, de device fingerprinting ou de surveillance avancée imposés par défaut. Leaked Password Protection reste désactivé selon la contrainte de coût exprimée.
- **Authentification simple :** session de poste appairé, révocable, expiration raisonnable et reconnexion explicite ; pas de deuxième authentification à chaque vente.
- **Contrôles conservés car indispensables au fonctionnement :** TLS sur le LAN, secret d'appairage non devinable et à usage unique, révocation, isolation des magasins/organisations côté serveur, permissions de rôles simples, idempotence des paiements/commandes, transactions PostgreSQL et protection des secrets serveur.
- **Pas de désactivation RLS en masse.** Un tel changement exposerait potentiellement les tables via les clés publiques et ne serait pas une simplification acceptable.

### Audit Supabase observé le 16-12-2026

Projet connecté `mevzxtxsctuxmogywwyw` (PostgreSQL 17.12). Les tables listées dans `public` ont RLS activé ; exception relevée dans le schéma `private` : `private.web_order_delivery_secrets` a RLS désactivé. L'advisor signale aussi deux fonctions `SECURITY DEFINER` exécutables par `anon` (`pos_get_public_storefront`, `pos_list_public_storefronts`) et de nombreuses fonctions exécutables par `authenticated`. Ces fonctions ne doivent pas être supprimées en bloc : certaines servent les flux publics et les RPC applicatives. Audit complémentaire requis pour classifier leurs usages et droits effectifs avant toute simplification. Le contrôle Leaked Password Protection est désactivé et reste volontairement hors chantier.

**Aucune modification SQL ni modification des politiques RLS n'a été appliquée pendant cet audit.** L'advisor signale que `private.web_order_delivery_secrets` est sans RLS ; le SQL de remédiation proposé est `ALTER TABLE private.web_order_delivery_secrets ENABLE ROW LEVEL SECURITY;`, mais il n'a pas été exécuté. Il faut d'abord vérifier les grants et les accès requis, puis activer RLS sans politique si la table est strictement serveur/interne.


## 9. Rôle du serveur local comme passerelle LAN / cloud

Le serveur magasin Rust est le point de liaison unique entre tous les clients du réseau local et le projet Supabase. Il orchestre les échanges dans les deux sens ; les clients Windows/Android/Web ne se connectent pas directement à Supabase pour les données et fonctions magasin.

Flux descendants Supabase vers le magasin, à distribuer ensuite aux postes LAN :
- catalogue et fiches articles (création, modification, archivage, prix et paramètres commerciaux) ;
- quantités et données de stock nécessaires aux magasins, avec application ordonnée des mouvements et détection des conflits ;
- notifications destinées au magasin et à ses utilisateurs ;
- suivi des livraisons, statuts, événements et informations opérationnelles autorisées ;
- état de licence, modules activés, quotas et renouvellements.

Flux montants magasin vers Supabase :
- événements locaux nécessaires au suivi central, aux commandes et aux livraisons ;
- accusés de réception de synchronisation, état de santé du serveur et erreurs récupérables ;
- demandes de renouvellement/validation de licence et informations d'installation strictement nécessaires.

Le serveur conserve localement les dernières données cloud validées et les distribue aux postes LAN. Une perte d'Internet ne doit pas empêcher les clients de lire le catalogue, les quantités mises en cache, les notifications déjà reçues ni le suivi déjà synchronisé. Les changements cloud en attente sont appliqués à la reconnexion selon leur version et leur ordre ; les conflits de stock ne sont jamais résolus par écrasement silencieux.

La licence est vérifiée localement à partir d'un paquet signé et de clés publiques embarquées/configurées ; Supabase fournit les renouvellements et révocations à synchroniser. Une panne cloud ne doit pas transformer une licence valide en blocage immédiat : la durée hors ligne autorisée par le paquet signé reste la référence.

Le serveur local ne doit pas être un simple proxy HTTP transparent. Il valide, normalise, persiste et distribue les données synchronisées ; il expose aux clients LAN des contrats locaux versionnés et ne relaie jamais les secrets Supabase ou les jetons privilégiés.


## 10. Première ouverture et mode Démo sans licence

- Au premier lancement sans licence installée, afficher deux actions : « Activer par QR code + PIN » et « Commencer à tester ».
- « Commencer à tester » démarre un essai Démo local de 15 jours calendaires, sans connexion Internet ni authentification Supabase obligatoire. Le compteur et l'identité d'installation sont persistés par le serveur Rust.
- Pendant `demo_active`, les fonctions locales nécessaires à l'essai sont utilisables et les fonctions d'import/export des données sont autorisées. L'interface affiche distinctement le mode Démo et sa durée restante.
- À l'état `demo_expired`, bloquer les opérations métier de test mais conserver l'accès à l'activation et à un espace de récupération permettant import et export. Aucune donnée client n'est supprimée ou rendue irrécupérable à cause de l'expiration.
- L'état de Démo et les droits correspondants sont décidés et appliqués par le serveur Rust local ; les boutons masqués/désactivés dans l'interface ne sont pas une mesure d'autorisation.
- Les onglets Livraisons et Site e-commerce restent visibles mais grisés/indisponibles tant que leurs intégrations cloud ne sont pas activées. Ils ne doivent pas bloquer les fonctions locales ni simuler une intégration active.
- Une licence valide fait passer de Démo à l'exploitation licenciée sans réinstallation et sans perte des données créées pendant l'essai.


## 11. Décision de licence — pas de TPM

Décision produit confirmée : **ne pas exiger TPM ni de clé matérielle TPM** pour installer, activer ou exécuter le POS. La migration React Native Windows ne doit introduire aucune dépendance TPM. La licence reste un contrôle applicatif distinct ; ses mécanismes de signature, d'activation, de révocation et de transfert doivent être conçus sans présumer de la présence d'un TPM. Ne pas prétendre à une résistance au clonage matériel équivalente à une racine de confiance matérielle.
## 10. Première installation, découverte LAN et choix du serveur

### Démarrage d'une installation neuve

- Au premier démarrage, l'application vérifie la présence d'une autorité POS compatible sur le LAN avant d'initialiser son rôle.
- Si aucune autorité n'est découverte après la fenêtre de découverte configurée, le poste propose le mode autonome et devient le serveur principal local après initialisation réussie de sa base. Cette décision est persistée dans l'identité de cluster ; elle ne dépend pas de la présence d'Internet.
- Si une autorité compatible est découverte, l'écran présente clairement le serveur (nom du poste, adresse LAN, identité de cluster/établissement et état de santé) et demande confirmation à l'utilisateur habilité pour rejoindre ce serveur comme client. Le client ne provisionne pas une deuxième base métier active et ne reçoit aucun identifiant PostgreSQL.
- Une découverte mDNS/UDP ou une réponse réseau n'est jamais suffisante pour rejoindre : le serveur doit prouver son identité, puis l'administrateur effectue l'appairage par QR/code à usage unique. Sans confirmation et appairage valides, l'installation reste en attente et aucune écriture métier n'est autorisée.

### Deux installations initialisées séparément qui se rencontrent

- Si deux installations autonomes (clusters distincts) sont découvertes sur le même LAN, afficher sur les deux interfaces une alerte prioritaire et persistante : « Deux serveurs POS indépendants ont été détectés. Choisissez le serveur principal de ce réseau. »
- Afficher les deux candidats avec nom du poste, adresse, identifiant de cluster, établissement, dernière activité et état de santé. Ne pas choisir automatiquement le serveur ayant la plus grande version, l'adresse la plus basse, le démarrage le plus ancien ou le plus récent.
- Un administrateur autorisé choisit explicitement le cluster à conserver comme serveur principal. L'autre poste affiche la même décision et demande une confirmation explicite de son passage en client. La sélection doit être confirmée des deux côtés ou autorisée par un code de transfert signé à usage unique généré par le serveur retenu.
- Avant le rattachement, le poste qui devient client effectue une sauvegarde locale vérifiée et présente un résumé de ses données. Les bases des deux installations ne sont jamais fusionnées automatiquement. Les données du cluster retenu restent intactes ; les données du cluster abandonné sont conservées dans une sauvegarde exportable et ne sont pas supprimées. Toute migration/import ultérieur est un chantier distinct, avec prévisualisation, résolution de conflits et journal d'audit.
- Le changement de rôle est atomique et protégé par fencing/epoch : le cluster abandonné passe en état client_pending puis client, ses anciennes autorisations d'écriture sont révoquées et son API locale refuse toute écriture métier. Le serveur retenu n'accepte le nouveau client qu'après validation du transfert et nouvel appairage. En cas de panne ou d'échec à n'importe quelle étape, les deux postes restent en mode sûr sans double autorité.
- Si les candidats appartiennent à des établissements/organisations différents ou si leurs identités ne peuvent pas être vérifiées, ne pas proposer de fusion/rattachement automatique. Afficher un avertissement et demander une procédure d'association d'organisation distincte.

### États et tests d'acceptation

États minimaux de l'installation : first_run, discovery, standalone_server, join_confirmation, client_pairing, client, server_conflict, transfer_backup, transfer_pending, fenced, recovery_required.

Tests obligatoires : première installation sans réseau ; premier poste serveur puis deuxième poste client ; refus de rejoindre ; deux clusters créés hors LAN puis réunis ; confirmations manquantes ou contradictoires ; sauvegarde impossible ; perte réseau pendant transfert ; redémarrage au milieu du transfert ; ancien serveur tentant une écriture après fencing ; découverte d'un autre établissement ; rejeu d'une ancienne annonce/epoch ; serveur indisponible après appairage. Dans aucun scénario deux autorités ne doivent accepter des écritures simultanément pour le même périmètre magasin.

**Limite d'état actuelle :** le module src-tauri/src/server_role.rs sait classifier des annonces de serveurs et signaler plusieurs clusters/autorités, mais il ne fait ni découverte LAN effective, ni dialogue de confirmation, ni transfert de rôle, ni sauvegarde, ni fencing exécutoire. src-tauri/src/local_runtime.rs reste lié au shell Tauri et écoute actuellement uniquement sur loopback. Cette section est donc une exigence d'architecture et de recette, pas une fonctionnalité déjà livrée.