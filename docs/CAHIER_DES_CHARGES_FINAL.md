# Cahier des Charges Final — POS Multi-Postes, E-Commerce, COD & Gestion Commerciale

**Version :** 2.0 (Consolidée) — 11 décembre 2026  
**Statut :** Cahier des charges cible ; implémentation partielle, non certifiée production  
**Langues prises en charge :** Français (par défaut), Arabe (RTL), Anglais  
**Devise :** Dinar Algérien (DZD), stockée exclusivement en unités mineures entières (centimes)

---

## 1. Vision & Périmètre du Produit

Le produit est une plateforme commerciale unifiée dédiée au commerce de quincaillerie et plomberie, partageant un domaine métier unique entre cinq espaces sécurisés :

1. **Boutique publique (E-Commerce)** : catalogue, recherche instantanée, filtres par catégorie, fiches produits, panier persistant, retrait magasin (`click_and_collect`) et livraison à domicile avec **paiement en espèces à la livraison (COD)**.
2. **Espace Client & Suivi de Commande** : suivi public protégé par jeton aléatoire non devinable (`tracking_token`), historique des commandes, adresses de livraison et demandes de retour.
3. **Caisse POS Web / Desktop** : ouverture et clôture de session de caisse avec comptage et justification d’écart, scan code-barres, raccourcis clavier (`/` recherche, `F2` encaissement), remises plafonnées par rôle, tickets de caisse et **immutabilité absolue des ventes finalisées**.
4. **Back-Office de Gestion** : tableau de bord, catalogue & journal de stock append-only, traitement des commandes web, zones tarifaires par wilaya, rapprochement caisse livreur, pipeline des retours, matrice RBAC/quotas, console Outbox/Sync et **Panneau d’Administration Supabase**.
5. **Application Livreur** : tournée strictement limitée aux livraisons affectées, progression ordonnée des étapes, preuve de remise avec code OTP, encaissement COD idempotent et fonctionnement hors ligne via Outbox.

---

## 2. Direction Artistique & Ergonomie

- **Identité visuelle (Ghibli-inspired & Artisanale)** : atmosphère chaleureuse et rassurante pour la boutique, l’accueil et les états vides (palette naturelle crème `#F9F7F2`, vert forêt/sauge `#2F684E`, terracotta `#B85D3B`, typographie éditoriale `Fraunces` + `Plus Jakarta Sans` + `IBM Plex Sans Arabic`).
- **Interface POS & Back-Office** : sobre, épurée, à fort contraste, chiffres tabulaires (`JetBrains Mono`), sans illustrations décoratives dans les zones critiques d’encaissement.
- **Intégrité des médias** : distinction explicite entre photographie réelle du produit vendu et schéma technique atelier ; fallback sans image cassée garanti.
- **Accessibilité & Thèmes** : prise en charge du mode clair/sombre (`@custom-variant dark`), navigation clavier, cibles tactiles adaptées au mobile et bascule dynamique LTR / RTL pour l’arabe.

---

## 3. Modèle de Données & Invariants Non Négociables

### 3.1 Immutabilité absolue des ventes finalisées
- Une vente POS finalisée (`status = 'completed'`) et ses lignes (`sale_lines`) sont **strictement immuables** pour tous les rôles (`Owner`, `Admin`, `Gérant`, `Vendeur`), tant dans le domaine applicatif que par triggers PostgreSQL (`prevent_finalized_sale_mutation`).
- Toute correction après finalisation passe exclusivement par un document compensatoire séparé (**retour / remboursement / avoir**) référençant la vente d’origine.

### 3.2 Journal de stock append-only
- Les soldes par dépôt (`warehouse_id`) sont calculés par somme des mouvements traçables (`purchase_receipt`, `pos_sale`, `web_reservation`, `web_release`, `return_restock`, `adjustment`, `transfer`).
- Un article retourné ne réintègre le stock disponible qu’après réception et inspection confirmée (`resellable`).

### 3.3 Séparation des statuts E-Commerce & Règles COD
- Chaque commande web maintient trois dimensions indépendantes :
  - `order_status` (`draft`, `placed`, `accepted`, `preparing`, `ready_for_dispatch`, `completed`, `cancelled`, `rejected`)
  - `delivery_status` (`not_scheduled`, `scheduled`, `assigned`, `picked_up`, `in_transit`, `out_for_delivery`, `delivered`, `delivery_failed`, `return_in_progress`, `returned_to_store`)
  - `payment_status` (`pending_collection`, `partially_collected`, `collected`, `collection_failed`, `refunded`, `cancelled`)
- Une commande COD confirmée porte `payment_status = 'pending_collection'` jusqu’à l’encaissement effectif.
- Chaque encaissement COD porte une clé d’idempotence unique ; une répétition avec un payload différent est rejetée (`ERR_IDEMPOTENCY_CONFLICT`).
- Le rapprochement de caisse livreur détecte tout écart et exige une justification écrite.

---

## 4. Modèle commercial, sécurité et architecture Supabase Auth

- **Hiérarchie client** : le Founder crée un compte acheteur et attribue une licence ; ce compte a un seul `account_owner`, une seule organisation, plusieurs boutiques, plusieurs caisses et plusieurs serveurs locaux autorisés.
- **Rôles** : l'Owner peut déléguer un Admin et inviter Admin/Manager/Caissier/Livreur dans l'organisation unique, avec permissions et périmètres boutique contrôlés côté serveur.
- **Quotas** : les licences contrôlent le nombre de boutiques, serveurs locaux, caisses POS et terminaux. Les quotas boutiques et caisses sont appliqués côté Cloud et serveur local ; les quotas multi-serveurs/terminaux restent liés au chantier de pairing Cloud.
- **Connectivité** : Online/Offline est un état de connexion de chaque boutique/serveur local. La perte d'Internet ne doit pas arrêter les opérations des caisses sur le LAN.



- **Identité** : Supabase Auth est le fournisseur d'identité de référence, avec Google comme fournisseur OAuth. Firebase Authentication n'est pas requis pour le fonctionnement métier et ne doit pas être présenté comme une dépendance active.
- **Web/PWA** : React + Vite utilise Supabase Auth PKCE/OAuth et la clé publishable/anon côté client. La clé `service_role` ne doit jamais être exposée dans le bundle, le navigateur ou l'application cliente.
- **Android** : APK Capacitor 8 avec `@capgo/capacitor-social-login` v8 ; Google Credential Manager natif retourne un ID token échangé avec Supabase via `signInWithIdToken()` et nonce SHA-256. Le package Flutter `google_sign_in` n'est pas directement compatible avec ce dépôt React.
- **Windows** : application native Tauri 2 + Rust, React/Vite embarqué, OAuth Google PKCE via navigateur système et callback `pos://auth/callback`. Le wrapper Electron a été supprimé.
- **Données Web** : le site Web/PWA/e-commerce utilise exclusivement Supabase PostgreSQL, Auth, RLS, Storage et Realtime, même lorsque le POS local est activé. Le site ne bascule jamais sur une IP LAN ni sur PostgreSQL local.
- **POS local** : le mode POS local utilise un véritable serveur PostgreSQL sur le réseau local. Un poste hôte Windows exécute PostgreSQL et le service API Rust ; les postes Windows/Android clients utilisent exclusivement l'API LAN authentifiée. Aucun client ne reçoit les identifiants PostgreSQL et le port SQL n'est pas exposé aux postes.
- **Séparation et réplication** : les données POS locales résident dans PostgreSQL local. Les données du site Web résident dans Supabase. Une synchronisation locale → Supabase est une réplication séparée, idempotente, transactionnelle et auditée ; elle ne remplace jamais le backend Web.
- **Sécurité LAN** : authentification des appareils, autorisation par organisation/rôle, validation stricte des entrées, TLS sur réseau non fiable, limitation de débit, sauvegardes automatiques et audit des opérations.
- **Identité historique** : le schéma distant conserve `organization_members.firebase_uid text`, qui contient l'UUID `auth.users.id` converti en texte pour les comptes Supabase. Les policies existantes utilisent le claim JWT `sub`. Ne pas ajouter une deuxième colonne d'identité sans plan de migration contrôlé.
- **Bootstrap Owner** : l'Edge Function `bootstrap-organization` (JWT obligatoire) vérifie l'utilisateur via Supabase Auth puis appelle le RPC existant `bootstrap_organization(p_auth_user_id, p_organization_name, p_display_name)` avec la clé service-role côté serveur. Le RPC crée organisation, membership, rôles, permissions et abonnement dans une transaction.
- **Schéma distant** : audit du 12/12/2026 : 62 tables publiques, 198 policies RLS, 5 buckets Storage et 8 migrations distantes. Le fichier `0001_initial_schema.sql` du dépôt est obsolète et ne correspond pas à cette base ; ne pas l'appliquer.
- **Backend** : GitHub Pages héberge uniquement le frontend statique. Les opérations privilégiées sont réalisées par des Edge Functions Supabase qui vérifient le JWT et les memberships ; aucun serveur Express local n'est utilisé dans les builds.
- **Secrets** : les secrets de service sont exclusivement stockés dans l'environnement serveur ou dans les secrets CI adaptés. Les valeurs `VITE_*` sont publiques et ne doivent contenir que l'URL, la clé publishable et les identifiants OAuth publics. `VITE_SUPABASE_PUBLISHABLE_KEY` et `SUPABASE_PUBLISHABLE_KEY` peuvent contenir la même clé publique ; `SUPABASE_SERVICE_ROLE_KEY` reste côté serveur.

## 5. Matrice des Rôles & Interfaces Dédiées (RBAC)

Chaque interface est dédiée à son rôle spécifique afin d’éviter toute fuite fonctionnelle :

| Espace / Capacité | Owner | Admin | Gérant | Vendeur | Livreur | Client | Visiteur |
|---|---|---|---|---|---|---|---|
| Boutique publique | Oui | Non | Non | Non | Non | Oui | Oui |
| Suivi par jeton & Compte client | Non | Non | Non | Non | Non | Oui | Jeton uniquement |
| Caisse POS, Scanner & Ticket Z 80 mm | Oui | Non | Oui | Oui (plafonné) | Non | Non | Non |
| Back-Office Gestion & Fournisseurs | Oui | Oui | Magasin | Non | Non | Non | Non |
| Rapports financiers, CSV & Backup JSON | Oui | Oui | Oui | Non | Non | Non | Non |
| Panel Supabase & intégrations | Oui | Oui | Non | Non | Non | Non | Non |
| Espace Livreur (colis affectés + signature) | Non | Non | Non | Non | Oui | Non | Non |
| Modifier/Supprimer vente finalisée | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** | **Interdit** |

---

## 6. Protocole Offline-First, PWA & Outbox Durable

- **PWA** : application Web installable via Workbox ; cache des ressources statiques uniquement tant que les repositories et les règles de synchronisation métier ne sont pas validés. Ne jamais mettre en cache des réponses privées sans stratégie tenant/session explicite.
- **Persistance POS local** : PostgreSQL local est le stockage métier durable du mode POS local, y compris en multiposte. SQLite est strictement exclu du projet. Aucun IndexedDB/localStorage ne peut devenir une base métier de remplacement.
- **Persistance Web** : Supabase PostgreSQL est le stockage métier exclusif du site Web/PWA/e-commerce, quel que soit le mode du POS local.
- **Outbox / réplication** : si la réplication POS local → Supabase est activée, chaque événement est écrit dans PostgreSQL local dans la même transaction que l'opération métier, avec `event_id`, `idempotency_key`, `payload_hash`, version de schéma et statut. Le service Rust n'acquitte qu'après commit durable. Le consommateur distant applique l'événement de façon idempotente dans Supabase.
- **Rejeu** : livraison au moins une fois, traitement idempotent côté serveur, détection des collisions de clé avec hash différent, reprise exponentielle, dead-letter et journal d'audit. Aucun ACK local ou cloud ne doit être simulé.
- **Conflits** : règles métier explicites par agrégat ; pas de last-write-wins générique pour les ventes, paiements, mouvements de stock ou encaissements COD.
- **État actuel** : le endpoint historique `/api/sync/push` a été neutralisé en HTTP 503, car il pouvait acquitter des événements sans persistance transactionnelle complète. La synchronisation réelle reste à implémenter.

## 6A. PostgreSQL local et architecture multiposte

- **Poste hôte** : un PC Windows désigné héberge PostgreSQL local, le service Rust (API LAN) et l'interface POS Tauri. Le service Rust gère le démarrage/arrêt, la santé, les migrations versionnées, la sauvegarde/restauration et la supervision PostgreSQL.
- **Postes clients** : les postes Windows et terminaux Android découvrent/configurent l'adresse du serveur hôte puis communiquent avec l'API Rust. Ils n'accèdent jamais directement au port PostgreSQL et ne stockent aucun mot de passe SQL.
- **Transactions** : vente, lignes, paiements, mouvements de stock et clôture de caisse sont validés dans une transaction SQL unique côté PostgreSQL local. Contraintes, index, clés étrangères, verrous et fonctions SQL protègent l'intégrité concurrente.
- **Accès réseau** : API LAN authentifiée par appareil/session, autorisation côté serveur, TLS recommandé, rotation des secrets, limitation de débit et journalisation. Ne jamais exposer PostgreSQL directement au Wi-Fi/LAN utilisateur.
- **Mode autonome** : un poste seul utilise exactement la même architecture PostgreSQL + service Rust en loopback ; le passage en multiposte consiste à autoriser les clients sur le LAN, sans changer de moteur ou de schéma.
- **Mode Web** : aucune de ces connexions locales n'est utilisée par le site Web. Le Web reste connecté à Supabase, même si le POS local fonctionne simultanément sur le même établissement.
- **Synchronisation** : toute réplication entre PostgreSQL local et Supabase est un chantier séparé. Elle doit définir la propriété de chaque donnée, les conflits, les suppressions, les identifiants globaux, l'idempotence et la reprise avant activation. Pas de synchronisation bidirectionnelle implicite.

## 7. Pipeline CI/CD, GitHub Pages (Actions) & GitHub Releases

- **CI** : déclenchement sur push `main` et pull requests ; typecheck, tests et builds Web. Les validations actuellement réussies ne couvrent pas encore les migrations SQL, les tests RLS, le noyau Rust ou les builds natifs.
- **GitHub Pages** : déploiement Web statique sur Actions. GitHub Pages ne fournit ni runtime Node/Express, ni API serveur, ni stockage persistant local.
- **Release cible** : Web/PWA, APK Android et application Windows native Rust, tous versionnés et publiés dans une GitHub Release avec notes et SHA-256.
- **État actuel du workflow** : le pipeline a été remplacé par Tauri/Rust pour Windows et Capacitor 8 + Google Sign-In natif pour Android. Les jobs CI natifs sont ajoutés ; leur première exécution doit confirmer la compilation et la génération des binaires. Aucune GitHub Release de cette nouvelle chaîne n'est encore publiée.
- **Condition de livraison** : ne pas annoncer une version production tant que les artefacts ne correspondent pas aux plateformes demandées, que les tests natifs ne passent pas et que les fichiers binaires ne sont pas attachés à une GitHub Release.

## 8. Critères d'Acceptation & état de validation

Les critères ci-dessous sont des exigences de recette, pas une déclaration de conformité déjà acquise.

1. **Domaine métier** : calculs DZD en unités mineures entières, immutabilité des ventes finalisées, retours compensatoires, mouvements de stock append-only, idempotence COD, contrôle des remises et rapprochement livreur. Tests unitaires existants : partiellement présents ; couverture de production à compléter.
2. **Identité et sécurité** : connexion Google sur Web/PWA, Android et Windows ; bootstrap Owner atomique ; tests RLS positifs et négatifs sur chaque table tenant ; aucun accès inter-organisation. Edge Function déployée avec JWT obligatoire ; tests d'authentification réels et audit complet des policies RLS restent à effectuer.
3. **Données réelles** : aucune donnée `DEMO_*` ne doit être utilisée comme donnée de production. Les écrans doivent charger et persister via des repositories réels ; cette intégration n'est pas terminée.
4. **Synchronisation** : test multi-postes avec coupure réseau, rejeu, double envoi, collision d'idempotence, conflit métier, redémarrage et absence de perte. Non validé ; endpoint de push désactivé par sécurité.
5. **Plateformes** : build Web/PWA, APK Android Capacitor avec Google natif, installateur Windows Tauri/Rust. Le build Web/Pages est validé ; les builds natifs sont en cours de validation CI.
6. **CI/CD** : typecheck, tests, migrations SQL/RLS, tests Rust, build multi-plateforme, publication d'une GitHub Release avec binaires et checksums. CI Web réussie ; chaîne de release non validée de bout en bout.
7. **Recette UI** : parcours boutique, commande COD, suivi, POS, scanner, ticket, clôture Z, back-office, catalogue, stock, retours, livreur et rôles testés sur Desktop, tablette et mobile. Recette manuelle multi-écrans non effectuée.

