# POS — Dossier de passation opérationnelle pour les IA

> Référence : 13 décembre 2026. Dépôt : https://github.com/forslog/POS. Branche de travail : main uniquement.
> **Le registre actif et la source unique de vérité sont [docs/WORKLOG.md](../docs/WORKLOG.md).** Ne pas recréer un backlog parallèle.

## 1. Mission

Continuer le développement du POS jusqu'à la clôture réelle des chantiers : Web/PWA e-commerce Supabase, Windows Tauri 2 + Rust, Android Capacitor 8, POS local PostgreSQL et API LAN, caisse, stock, achats, commandes Web, livraison et synchronisation fiable.

Ne pas se limiter à un audit. Exécuter les corrections possibles, ajouter les tests, vérifier les environnements, documenter les preuves et committer directement sur main.

## 2. Procédure obligatoire à chaque reprise

1. Re-fetch main et relever le SHA exact. Examiner les commits récents, les fichiers modifiés et les workflows.
2. Lire [docs/WORKLOG.md](../docs/WORKLOG.md), ce document, README, les décisions et les migrations/code/tests concernés.
3. Vérifier les faits dans le code, la base distante et la CI. Les états historiques du plan directeur ne font pas foi.
4. Choisir un chantier et définir un critère de sortie vérifiable.
5. Corriger la cause racine, ajouter tests ciblés, lancer les tests/builds disponibles, vérifier les migrations distantes si concerné.
6. Mettre à jour docs/WORKLOG.md et les documents de décision dans le même chantier.
7. Committer directement sur main ; pas de branche.
8. Vérifier la CI sur le SHA final et confirmer les fichiers effectivement présents sur main.

Un chantier n'est DONE que si le parcours métier, les autorisations, la persistance, les cas d'erreur, les tests et la CI sont vérifiés. Un test rollback ne prouve pas une persistance durable. Un build ne prouve pas une recette appareil ou navigateur. Marquer BLOCKED_EXTERNAL ce qui exige un vrai compte, un vrai appareil ou un réglage externe.

## 3. Invariants techniques non négociables

- Web/e-commerce : React + TypeScript + Vite, Supabase Auth/PostgreSQL/RLS/Storage/Realtime.
- Windows : Tauri 2 + Rust ; Android : Capacitor 8.
- POS local Windows : PostgreSQL local. SQLite est interdit dans l'architecture cible.
- Clients Windows/Android : API Rust LAN authentifiée, jamais de connexion SQL directe.
- Le storefront Web reste sur Supabase, jamais sur PostgreSQL LAN.
- Realtime transporte des notifications, pas une réplication transactionnelle.
- Aucun secret service-role, SQL ou clé privée dans le frontend, VITE_* ou bundle.
- Mutations métier via RPC/API transactionnelles, tenant-scoped, RBAC/RLS, idempotence et audit. Les ACK ne sont émis qu'après commit durable.
- Ledger financier et stock append-only ; corrections par écritures compensatoires.
- Aucun LWW pour ventes, paiements ou stock.
- Pagination/lazy loading, filtres serveur, requêtes bornées, re-renders minimisés.
- Aucune donnée démo ne doit être créée dans une organisation fictive ni publiée involontairement en production.
- Pas de reset, migration repair, écrasement ou suppression de données sans preuve, sauvegarde et autorisation explicite.

## 4. État critique P0 — sécurité Supabase

Le 13/12/2026, le durcissement suivant a été appliqué sur le projet Supabase et versionné dans le dépôt :

- 69/69 tables publiques ont RLS ; 200 policies publiques restent.
- Toutes les tables public sont en lecture seule pour authenticated au niveau des grants directs. Les mutations passent par RPC.
- anon n'a aucun accès direct aux tables public, sauf INSERT contrôlé sur keepalive_pings.
- Les deux seules RPC exécutables par anon sont pos_get_public_storefront(text) et pos_list_public_storefronts().
- Le storefront ne révèle plus les quantités exactes, les commandes en cours ou les volumes achetés ; seules les disponibilités booléennes sont exposées.
- Les grants TRUNCATE/TRIGGER/REFERENCES/MAINTAIN sont retirés aux rôles API.
- Les default privileges du rôle applicatif postgres sont durcis.
- Les 48 fonctions SECURITY DEFINER publiques ont un search_path explicite ; 10 ont été passées à search_path vide.
- Les tests SQL de surface de sécurité, storefront, heartbeat, isolation tenant, Owner négatif, ACL internes et ledger passent.

Migrations concernées : 20261213170721, 20261213170809, 20261213170828, 20261213171051, 20261213171224, 20261213171338, 20261213172216. Le RPC standard pos_create_web_order refuse désormais les produits démo sans le contexte du wrapper pos_create_demo_web_order ; le test positif et négatif est rollbacké. Le détail et les limites sont dans docs/WORKLOG.md et docs/SECURITY_TENANT_MATRIX.md.

**P0 n'est pas déclaré DONE :**
- Correction : aucun e-mail/UUID Owner ne doit être codé en dur. La migration `20261213193000_system_owner_registry` crée `private.system_owners`; la fonction vérifie `auth.uid()` contre ce registre. Registre vide au dernier contrôle ; l'opérateur Supabase doit sélectionner le compte manuellement. La migration 20261213190000 est historique et supersédée.
- auth_leaked_password_protection reste à activer dans Supabase Dashboard > Authentication > Settings > Password Security.
- La recette navigateur avec deux sessions réelles non-Owner reste requise.
- La revue sémantique fonction par fonction des 43 RPC SECURITY DEFINER reste à terminer. L'audit SQL Storage/Realtime est fait ; restent les essais navigateur d'upload/download et de non-fuite des subscriptions.
- Les default privileges du rôle plateforme supabase_admin ne sont pas modifiables par le rôle postgres connecté ; les migrations applicatives doivent continuer à être exécutées par postgres.

## 5. Décisions produit à respecter

- Populate est le seul mécanisme de génération de données démo ; pas de dépendance Energical/MBB/scraping au runtime.
- Les produits Populate doivent se comporter comme des produits réels de test et porter un marqueur demo/batch permettant le nettoyage contrôlé.
- Checkout démo désactivé par défaut et limité à une boutique de recette.
- Les organisations/magasins réels existants doivent être conservés. Ne pas créer de workspace ou d'organisation fictive pour rendre un test vert.
- Le suivi des tâches, priorités, risques, preuves, commits et blocages est exclusivement dans docs/WORKLOG.md.
- docs/REMAINING_WORK.md est un pointeur de compatibilité. md/AI_CONTINUATION_MASTER_PLAN.md est une archive d'architecture et de décisions, pas un backlog actif.

## 6. Format obligatoire du compte rendu

Pour chaque intervention, inscrire dans docs/WORKLOG.md :
1. chantier et cause racine ;
2. fichiers/migrations modifiés ;
3. commit SHA sur main ;
4. commandes/tests exacts et résultats ;
5. état Supabase distant si concerné ;
6. workflow CI et résultat sur le SHA final ;
7. critères clos, limites et blocages externes ;
8. prochaine action unique.

Ne jamais annoncer une réussite non observée. Ne pas laisser une CI rouge sans analyser les logs et corriger la cause avant de clôturer.


## System Owner global

- Pas d'adresse e-mail ni d'UUID codé en dur. L'affectation est manuelle dans Supabase via `private.system_owners(user_id)` depuis le Dashboard/SQL Editor, à partir de l'UUID Auth choisi.
- Fonction `private.is_system_owner()` : vérifie `auth.uid()` contre le registre privé + compte Auth confirmé/non supprimé. Les claims user_metadata sont ignorés.
- Migration `20261213193000_system_owner_registry` appliquée à distance et versionnée dans le dépôt. Aucun compte Owner n'a été inséré automatiquement.

## Populate cleanup — verified correction (13/12/2026)

- Empty stock counts no longer permanently protect Populate products. Cleanup cancels only an empty draft/in-progress count containing a product from the batch and initiated by the same authenticated operator. It preserves the count header and all count lines, including references to real products outside the batch. The cancellation reason explicitly records that mixed-product references were retained.
- External manual adjustments (source_type='manual_adjustment') are preserved as immutable ledger rows. Cleanup adds compensating demo_cleanup movements and zeroes only the batch-owned stock balance projection. Other external business references/movements still protect products.
- Live Supabase batch cleanup verified: 16 demo orders deleted, 24 products archived/unpublished, 12 demo customers deleted, 7 categories disabled, 3 suppliers disabled; 3 purchase orders and 3 goods receipts retained; 1 empty stock count cancelled with all 27 lines retained; manual +10 adjustment retained; 24 compensation movements created; demo balance 0; batch status cleaned.
- Migrations: 20261213184426_populate_cleanup_empty_count_manual_adjustments.sql, 20261213184538_populate_cleanup_cancel_operator_owned_empty_stock_count.sql, 20261213184935_populate_cleanup_count_reason_accuracy.sql.
- SQL integration test supabase/tests/populate_demo_data.sql extended and executed against Supabase in rollback transaction; passed. It also asserts storefront does not expose active-order/purchased quantity metrics.
- Earlier CI run 49149199744 and Pages run 49149199737 were cancelled by the follow-up audit-reason migration. Check the Actions runs triggered by the consolidated test+documentation commit; do not assume success. Still required: verify Backoffice refresh displays the cleaned batch and read the final CI conclusions.
