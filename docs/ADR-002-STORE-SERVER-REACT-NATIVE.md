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
- Retirer `apps/desktop-native` (egui) seulement après parité des parcours, validation des périphériques (scanner, imprimante, tiroir-caisse), tests d'accessibilité et release Windows native validée.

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

**Statut : ADR_ACCEPTED / IMPLEMENTATION_NOT_STARTED.** La présence de PostgreSQL, Axum, sessions ou évaluateur LAN ne vaut pas livraison du serveur multiposte. Les migrations et les bascules doivent être livrées progressivement, testées et documentées sans supprimer les parcours existants prématurément.
