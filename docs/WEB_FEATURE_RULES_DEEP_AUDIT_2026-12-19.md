# Audit fonctionnel approfondi — FORSLOG POS Web, Caisse et migration WinUI

- Date : 19 décembre 2026
- Branche de référence : `main`
- Périmètre : site Web/PWA, parcours public e-commerce, espace staff, règles métier, sécurité, API Rust/PostgreSQL, fonctions natives existantes et nouveau client WinUI 3.
- Méthode : lecture des composants React, du domaine TypeScript, des contrats API Rust, des migrations/tests présents et des documents de spécification. Les termes **Livré dans le code**, **Partiel**, **Désactivé/non accessible**, **Spécifié mais non prouvé** et **Bloqué** sont volontairement distingués.

> Cet audit est une analyse du dépôt et de ses preuves automatisées. Il ne constitue pas une certification fiscale, comptable, de sécurité ou de conformité légale, ni une recette physique des périphériques.

## 1. Conclusion exécutive

FORSLOG POS n'est pas uniquement une caisse : le dépôt réunit un POS, un back-office commercial, un catalogue/stock/achats, un canal e-commerce public multi-boutiques, le suivi client, la livraison COD, l'administration des comptes/licences, des fonctions de reprise/sauvegarde et un module d'affichage dynamique.

Le site Web/PWA est l'implémentation de référence de plusieurs parcours métier, mais il n'est pas le seul client natif du dépôt. Un client Windows React Native existant dialogue déjà avec le Store Server Rust. Le nouveau projet **WinUI 3 / C#** ajouté dans `apps/desktop-winui/` est encore un shell de navigation : à ce jour il sait vérifier `/health` et `/ready`, afficher l'état de l'API et de PostgreSQL, et compiler en Debug/Release x64. Il ne possède pas encore les écrans métier, l'authentification ou les commandes nécessaires pour être utilisé en caisse.

La migration ne doit donc pas recopier aveuglément les écrans du Web. Le Web utilise Supabase (Auth, PostgreSQL, RLS, Storage et Realtime). Le client desktop local doit utiliser le Store Server Rust et son PostgreSQL local. Les deux canaux doivent garder des contrats et une propriété des données explicites. Le site public doit rester accessible sur le Web ; il ne doit pas être remplacé par une WebView dans WinUI.

## 2. Cartographie réelle du produit

### 2.1 Routes et espaces Web

| Entrée | Fonction | État constaté |
|---|---|---|
| `#/` | Annuaire public de boutiques | Livré dans `PublicStorefrontPage` |
| `#/shop/:slug` | Boutique publique, catalogue et commande | Livré dans `PublicStorefrontPage` |
| `#/account` | Espace compte client et historique de commandes | Livré dans `CustomerAccountPage` |
| `#/staff` et autres routes privées | Authentification et workspace du personnel | Protégé par `AuthGate` / `App` |
| `AppSpace: storefront` | Vitrine interne du magasin dans le workspace connecté | Livré, distinct du storefront public |
| `AppSpace: pos` | Caisse du personnel | Livré sur Web |
| `AppSpace: backoffice` | Gestion commerciale | Livré partiellement selon rôle et onglets actifs |
| `AppSpace: courier` | Espace livreur | Livré sur Web |
| `AppSpace: client` | Composant de suivi client interne | **Non accessible par la règle actuelle** : `canAccessSpace` n'accorde jamais l'espace `client`; la navigation depuis `StorefrontView` échoue donc au contrôle |

Le routage public est séparé de l'application staff. Le répertoire de boutiques et les pages `#/shop/:slug` sont servis sans ouvrir l'espace de gestion. Le compte client est une autre route publique. Il ne faut pas confondre l'espace personnel du compte acheteur/Owner avec le compte des clients finaux d'une boutique.

### 2.2 Rôles et espaces

Les rôles métier observés dans le modèle TypeScript et le Store Server sont : Owner, Admin, Manager, Cashier/Caissier et Courier/Livreur. Les acteurs e-commerce sont Customer et Guest.

| Rôle | Espaces Web autorisés par `canAccessSpace` |
|---|---|
| Owner | Back-office, POS, vitrine interne |
| Admin | Back-office, vitrine interne |
| Manager | Back-office, POS, vitrine interne |
| Caissier | POS uniquement |
| Livreur | Livraison uniquement |
| Client / invité | Boutique publique uniquement |

La règle d'accès à l'espace `client` n'est pas alignée avec la déclaration du type `AppSpace` ni avec le composant `ClientTrackingView`. Il faut corriger ce point ou retirer le chemin mort, sans accorder de rôle staff à un client final.

### 2.3 Onglets back-office constatés

| Onglet | Contrôle visible dans `BackofficeView` |
|---|---|
| Tableau de bord | Visible |
| Catalogue & Stock | Nécessite `products.manage` |
| Populate / données de démonstration | Owner/Admin |
| TVA & Fiscalité | Owner/Admin |
| Inventaire physique | Owner/Admin/Manager |
| Fournisseurs & Achats | Owner/Admin/Manager |
| Commandes Web | Permissions d'acceptation, préparation ou affectation |
| Ventes & Retours | **Désactivé dans le menu** (`allowed: false`) |
| Rapports & Exports | Nécessite `sales.view_all` |
| Équipe & Demandes | Owner/Admin |
| Sync & Outbox | **Désactivé dans le menu** |
| Boutique publique | Owner/Admin |
| Supabase / intégrations | **Désactivé dans le menu** |

Les composants Tax, Inventaire, Populate, Publication boutique, Paramètres de boutique, Équipe et Intégrations existent. La présence d'un composant ne signifie pas que son parcours complet est accessible ni que la fonction est validée en production. Les onglets Retour, Sync et Intégrations ne doivent pas être annoncés comme fonctionnalités Web actives depuis ce menu.

## 3. Référentiel détaillé des fonctionnalités Web

### 3.1 POS / caisse

Fonctions présentes dans `src/components/PosView.tsx` et ses appels métier :

- Ouverture d'une session de caisse avec fond initial.
- Affichage de l'état de session ; encaissement bloqué sans session ouverte.
- Catalogue filtrable, recherche produit, catégories, ajout au ticket et quantités.
- Lecture code-barres par scanner clavier HID ; ouverture d'un scanner caméra lorsque le navigateur le permet.
- Résolution de codes à partir des identifiants reconnus (SKU, code-barres, ID ou URL interne autorisée), détection des rafales en double et message explicite pour un scan invalide.
- Tickets multiples, brouillons persistants, statuts ouverts/suspendus/payés, reprise d'un ticket, abandon, autosauvegarde et contrôle de version.
- Prix, remise panier, plafond de remise du membre, motif/contrôle côté métier.
- Paiements cash, card et mixed ; montant reçu et rendu monnaie selon la méthode. **Limite comptable identifiée :** le contrat conserve un seul `amount_tendered_minor` et un enum `payment_method=mixed`, sans deux montants distincts (part espèces et part carte). Le Web/RNW exposent donc `Mixte` comme catégorie, mais ne permettent pas de rapprocher les deux composantes. Cette ventilation devra être ajoutée au modèle de vente et au rapport Z avant de qualifier le paiement mixte de réconciliable.
- Validation de vente via mutation serveur ; historique, recherche et filtres par période/paiement.
- Aperçu/impression du ticket et rapport Z ; journal d'opération et test d'immutabilité.
- Clôture de session avec comptage du cash et justification d'écart.

**Comportement hors ligne observé dans le POS Web :** l'autosauvegarde d'un ticket exige `isOnline` et affiche une erreur si Supabase est inaccessible. `handleCheckout` bloque également toute validation avec le message « la sauvegarde du ticket et son encaissement exigent une connexion Supabase ». Le catalogue peut laisser ajouter au panier un article avec `allowOfflineSale` lorsque le réseau est coupé, mais cela ne permet pas d'encaisser : il s'agit d'un état de panier, pas d'une vente offline. Le Web ne doit donc pas être présenté comme une caisse hors ligne. WinUI doit utiliser le Store Server + PostgreSQL local et les permissions de son domaine Rust, sans reproduire ce blocage cloud.

**Écart important :** le composant Web reçoit `allowReturns = false` par défaut et l'appel depuis `App.tsx` ne fournit pas cette propriété. Le parcours de retour POS n'est donc pas exposé dans cet écran, même si les fonctions de retour existent dans le domaine et dans le back-end Rust. Le retour doit être ajouté comme workflow autorisé, pas comme édition d'une vente.

### 3.2 Catalogue produits

Le back-office Web permet la création et la modification des données produit utilisées par le POS et la vitrine : SKU, code-barres, nom, catégorie, description, unité, prix de vente, coût, TVA, stock initial, image et provenance de l'image, indicateur de photo exacte, vente hors ligne et visibilité publique. La modification de prix est contrôlée par permission. Les composants de démo/import existent, avec une surface de contrôle spécifique.

À reprendre dans WinUI : liste paginée/recherchable, fiche produit complète, création/édition autorisée, statut actif/public, image et source, unité, catégories, SKU/code-barres, prix et coût, TVA héritée/surcharge, disponibilité par dépôt. Les mises à jour doivent utiliser l'API Rust et ne jamais modifier PostgreSQL depuis l'interface.

### 3.3 Stock, inventaires et alertes

- Solde de stock dérivé des mouvements persistés, par dépôt et produit.
- Historique des mouvements et ajustements avec raison et référence métier.
- Réception d'achat, vente POS, réservation/libération Web, retour revendable et ajustement alimentent le journal.
- Comptage physique persistant avec photographie initiale, comptages par ligne, notes, recherche et scan.
- Finalisation d'inventaire sous autorisation, création atomique des mouvements d'écart et verrouillage du comptage terminé.
- Annulation contrôlée des comptages en cours et export CSV.

Les mouvements validés doivent être append-only : correction par mouvement compensatoire, jamais par modification du passé. Les seuils de réapprovisionnement, alertes in-app et messages WhatsApp apparaissent dans la spécification, mais leur automatisation complète n'est pas démontrée par le client Web actuel. Les messages WhatsApp nécessitent un fournisseur/API serveur, consentement, outbox et accusé réel.

### 3.4 Fournisseurs et achats

- Création et mise à jour fournisseur : coordonnées, wilaya, NIF, statut actif.
- Création de bons d'achat avec lignes produit/quantité/coût.
- Édition du bon avec contrôle de version/état et validation des lignes.
- Annulation motivée.
- Réception partielle ou complète par ligne.
- Réception persistée et mouvements stock correspondants.
- États observés : draft, ordered, partially_received, received, cancelled.

La migration WinUI doit couvrir les brouillons, les modifications, l'annulation, la réception partielle, les erreurs de concurrence, le suivi historique et les permissions. Un simple bouton « créer un achat » ne constitue pas la parité.

### 3.5 Commandes Web et livraison

Les états sont indépendants et ne doivent jamais être fusionnés :

- Commande : `draft → placed → accepted → preparing → ready_for_dispatch → completed`, avec chemins contrôlés vers `cancelled` ou `rejected`.
- Livraison : `not_scheduled → scheduled → assigned → picked_up → in_transit/out_for_delivery → delivered`, avec `delivery_failed`, tentative suivante et retour magasin possibles.
- Paiement : `pending_collection`, `partially_collected`, `collected`, `collection_failed`, `refunded`, `cancelled`.

Fonctions présentes : zones de livraison par wilaya/commune, frais, minimum de commande et seuil éventuel de livraison gratuite ; commande Web ; transitions commande/livraison ; affectation livreur ; tentatives de livraison ; OTP ; collecte COD ; liste des collectes ; rapprochement du montant remis par le livreur et historique de rapprochement.

Le parcours livreur Web filtre les commandes affectées au livreur connecté, propose des onglets actif/livré/échec/synthèse, progression d'étapes, motif d'échec, OTP et saisie d'une preuve de signature. Le client ne doit pas pouvoir choisir son propre livreur ni modifier une transition logistique interdite.

### 3.6 COD et preuves de livraison

- Une commande COD confirmée reste à recouvrer jusqu'à l'encaissement effectif.
- La collecte est liée à une commande, au livreur, au montant, au destinataire, à l'OTP et à une preuve de remise.
- La clé d'idempotence empêche un double encaissement ; même clé et payload différent = conflit.
- Les montants partiels doivent faire évoluer le statut de paiement sans déclarer la commande entièrement payée.
- Le rapprochement compare les collectes non remises au montant déclaré par le livreur.
- Tout écart doit avoir une justification écrite.
- Les preuves COD validées sont immuables ; corrections par événement compensatoire ou procédure autorisée.

La vue Web indique qu'Internet est nécessaire pour valider et conserver la preuve COD. Le mode hors ligne de la livraison n'est donc pas équivalent au mode local POS et ne doit pas être annoncé comme garanti.

### 3.7 Retours, remboursements et inspection

Le domaine définit un retour référencé à une vente POS ou une commande Web, avec motif obligatoire, produits et quantités, contrôle du cumul déjà retourné et montant calculé depuis les lignes d'origine. Un retour Web ne peut pas contourner le cycle livraison/collecte. Les étapes incluent demande, approbation/rejet, inspection, remboursement et réintégration du stock si l'article est revendable. Les droits de remboursement sont plafonnés par membre ; les étapes sensibles sont autorisées et auditées.

**État UI Web :** la navigation back-office des retours est désactivée et l'écran POS ne reçoit pas `allowReturns=true`. Le serveur et le domaine disposent de fonctions plus riches que l'interface Web effectivement exposée. La migration doit donc livrer le workflow complet, pas reproduire cette désactivation.

### 3.8 Rapports, audit et exports

- Tableau de bord ventes et revenus.
- Rapports marge (revenu HT, coût des ventes, marge brute, pourcentage ; données incomplètes explicitement signalées).
- Analytics de demande/profit et recommandations de priorité (stock, fréquence, achats, marge).
- Rapport Z par session, ventes, taxes, moyens de paiement, cash attendu, versements/retraits et écart.
- Export CSV ventes, stock/mouvements, commandes et audit.
- Export JSON de sauvegarde du workspace côté Web.
- Journal des actions, acteur, rôle, entité, résumé et date.

Les rapports ne doivent pas déduire une marge fiable si les coûts produits sont manquants. Le rapport Z d'une session clôturée doit être reproductible et basé sur ses lignes et mouvements persistés.

### 3.9 TVA, fiscalité et établissement

Le panneau TVA Web gère un taux global organisation, des taux par catégorie et des exceptions par article. Les valeurs sont stockées en points de base (ex. 1900 = 19 %). L'absence de taux hérité (`NULL`) doit rester distincte d'une exonération explicite à 0 %. La priorité spécifiée est : override article → catégorie → global organisation → compatibilité historique. Chaque vente doit conserver le taux effectif, sa provenance, la base, le montant et les règles d'arrondi utilisés.

Les exigences de la caisse complète vont au-delà du panneau actuellement visible :
- raison sociale, nom commercial, forme juridique, secteur, juridiction, langue, fuseau et adresses ;
- identifiants légaux déterminés par le profil pays (NIF, RC, TVA, etc.) ;
- devise ISO 4217, précision et format, dates d'effet ;
- taxes multiples si la juridiction le permet, inclusives/exclusives, exonérations et règles d'arrondi ;
- numérotation immuable des tickets/factures/avoirs ;
- modes de paiement, acomptes, paiement fractionné, imprimantes, largeur et mentions sur ticket ;
- snapshots légaux/fiscaux à la date de la vente.

La conformité légale algérienne doit être validée dans un profil fiscal DZA versionné par un spécialiste et par les textes en vigueur. Il ne faut jamais écrire « certifié fiscalement » sans homologation.

### 3.10 Paramètres boutique et publication

Le Web offre :
- nom, tagline, titres/sous-titres de vitrine ;
- logo, couleurs, coordonnées, wilaya/commune/adresse ;
- téléphone, e-mail, NIF/RC ;
- notes d'en-tête/pied de ticket, affichage logo sur ticket ;
- publication explicite de la boutique publique via un slug ;
- option séparée d'activation du checkout de démonstration.

La publication est gérée par Owner/Admin et doit rester désactivée tant que le catalogue, les informations publiques, les frais et le parcours checkout ne sont pas validés.

### 3.11 Site public multi-boutiques et compte client

Le répertoire public permet de découvrir des boutiques publiées. Une boutique publique expose son catalogue autorisé, catégories, recherche, filtres disponibilité et tri, fiches et images produit, panier persistant (visiteur ou compte), modification des quantités, frais de livraison et progression vers un éventuel seuil de livraison gratuite.

Le checkout public prend en charge les coordonnées client, wilaya, commune, adresse/repère, mode de livraison, paiement COD et demande facultative de facture. La migration récente `20261218120523_web_order_optional_invoice_vat` persiste `requires_invoice` et calcule la TVA de la commande uniquement lorsque la facture est demandée.

Le suivi s'appuie sur un jeton privé aléatoire non devinable. La page compte client expose l'identité, la connexion et l'historique des commandes. Le canal public Web doit rester indépendant de l'API loopback et ne doit jamais recevoir les identifiants PostgreSQL local.

### 3.12 Administration utilisateurs, organisation et compte commercial

Le compte acheteur possède une seule organisation métier. Les unités exploitées sont les boutiques, caisses, serveurs et terminaux, dans les quotas de licence. Les rôles opérationnels sont attribués à l'organisation et aux boutiques autorisées. Les fonctions incluent invitations, acceptation, révocation, statut membre, limites de remise et remboursement, scopes boutique, demandes de changement de rôle, notifications, délégation d'un Admin principal et création de boutiques/caisses par Owner.

Le Founder/éditeur est un rôle de plateforme distinct du Owner client. Les quotas ne doivent jamais être modifiables par un client sans autorisation de licence. Une simple valeur de rôle envoyée par le frontend n'est pas une preuve d'autorisation.

### 3.13 Démo, licences, sauvegarde et récupération

Le Store Server local possède des routes pour l'identité d'installation, le statut de licence, challenge/activation d'un paquet signé, statut/activation Démo, bootstrap du premier Owner, login, changement/réinitialisation mot de passe, gestion utilisateurs, audit, pairing d'appareil, sauvegarde, vérification et restauration.

La spécification locale décrit un essai de 15 jours, utilisable hors ligne, puis un état expiré qui bloque les opérations de démonstration tout en conservant l'export et la restauration. La licence commerciale, l'essai, l'état réseau et l'identité Cloud sont des états distincts.

### 3.14 Affichage dynamique (Digital Signage)

Le dépôt inclut un domaine et une API de signalétique : moniteurs détectés, écrans affectés, playlists, médias, campagnes, fenêtres horaires, priorité, simulation, publication, audit, cache et libération d'écrans. Le player est un processus séparé. Le crash ou le téléchargement d'un média ne doit jamais bloquer la caisse. Les médias doivent être vérifiés SHA-256 et conservés en cache local pour lecture hors ligne.

La console de signalétique a été développée côté client Windows React Native ; elle n'est pas un onglet Web back-office actif. La migration WinUI doit la traiter comme un module natif séparé, optionnel et protégé par `signage.view` / `signage.manage`.

## 4. Règles métier non négociables

1. **Montants** : calculs financiers en unités mineures entières, jamais en flottants comme autorité comptable. Devise et précision viennent des paramètres établis.
2. **TVA** : priorité article → catégorie → organisation ; `NULL` = hérité, 0 explicite = exemption. Arrondis déterministes et traçables.
3. **Remises** : permissions et plafonds du membre contrôlés côté serveur ; une UI qui masque un bouton ne suffit pas.
4. **Ventes finalisées** : immuables pour tous les rôles, y compris Owner/Admin. Toute correction utilise retour/avoir compensatoire.
5. **Stock** : journal append-only ; soldes calculés depuis les mouvements persistés. Aucun panier ou cache frontend ne constitue le solde officiel.
6. **Disponibilité** : réservation, stock négatif, ventes offline et concurrence sont décidés par le serveur, pas par le navigateur.
7. **Tickets** : brouillons persistants, versionnés, scopés à l'utilisateur/magasin/caisse/appareil, idempotence ; suspension ≠ vente.
8. **Clôture** : ne pas fermer une caisse avec brouillons actifs ; rapport Z reproductible ; tout écart significatif exige justification.
9. **Commandes** : états commande, livraison et paiement sont trois machines indépendantes.
10. **COD** : collecte idempotente, OTP et preuve de remise ; rapprochement avec justification d'écart.
11. **Retours** : limite cumulée par ligne, source d'origine obligatoire, approbation suivant les plafonds, inspection ; seul un article revendable réintègre le stock.
12. **Achats** : contrôle des transitions, lignes et réception partielle ; réception appliquée une seule fois.
13. **Isolation** : chaque requête vérifie identité, organisation, boutique, rôle, permission et scope côté serveur/DB.
14. **Audit** : acteur, date, entité, action, référence et raison pour les opérations sensibles.
15. **Panne réseau** : pas de faux succès ni d'ACK inventé ; reprise idempotente et traitement des conflits explicite.
16. **Historique** : changement de fiscalité, prix ou identité boutique n'altère jamais les snapshots des ventes passées.
17. **Paiement mixte** : les montants espèces/carte doivent être séparément persistés et totaliser le reste dû ; tant que ce contrat n'existe pas, le statut `mixed` n'est pas une ventilation comptable.

## 5. Architecture et frontière de données

| Canal | Frontend | Source de données | Autorité |
|---|---|---|---|
| Site Web/PWA et boutique publique | React/Vite | Supabase PostgreSQL/Auth/Storage/Realtime | RPC, Edge Functions, RLS |
| Client natif Windows historique | React Native Windows | API HTTP locale Store Server | Rust + PostgreSQL local |
| Nouveau Windows | WinUI 3 / C# .NET 10 | À connecter au Store Server | Doit rester Rust + PostgreSQL, pas de DB directe |
| Signalétique | Console + player natif séparé | API Store Server | Rust/PostgreSQL |
| Android actuellement publié | Capacitor autour du Web/PWA | Backend Web Supabase | Ne pas le confondre avec un client LAN natif |

**Aucune connexion directe à PostgreSQL depuis WinUI.** Toute commande métier doit passer par l'API Rust authentifiée. Le navigateur ne doit jamais se connecter à PostgreSQL local et le site public ne doit jamais être routé vers `127.0.0.1`.

### Surface API Rust existante

Le Store Server expose déjà des familles de routes pour :
- santé/readiness, installation, licence et démo ;
- bootstrap, login/logout, utilisateur courant, mot de passe, utilisateurs, memberships, magasins et audit Auth ;
- pairing/approbation/révocation des terminaux ;
- registres, session active, ouverture/clôture, mouvements cash, sessions historiques et rapports Z ;
- ventes, brouillons persistants, reçus, impressions, retours et transitions retour ;
- produits, scan, stock, ajustements, inventaires et fournisseurs ;
- bons d'achat, annulations et réceptions ;
- zones de livraison, commandes, transitions, tentatives, COD et rapprochements ;
- marges, analytics, CSV, audit magasin et paramètres ;
- médias, campagnes et administration Digital Signage ;
- export, vérification et restauration de sauvegardes ;
- primitives Outbox/Inbox locales.

La présence d'une route ne prouve pas que l'interface WinUI l'appelle, que toutes les règles sont complètes ou que le workflow est validé sur matériel.

## 6. Sécurité, réseau et état des intégrations

- Supabase applique le contrôle utilisateur/tenant via Auth, RLS, RPC et Storage. Les clés de service doivent rester côté serveur.
- Le Store Server local utilise des sessions, Argon2 pour les mots de passe, scopes organisation/magasin et contrôles de permissions. Les routes métier passent par les guards d'authentification, d'appareil et d'entitlement. Le scan catalogue a été corrigé sur `main` pour exiger `pos.access` seul (et non `products.manage`) : lire/scanner un article pour une vente doit être permis au caissier, tandis que créer/modifier le catalogue reste protégé par `products.manage`. Validation Rust du correctif en cours.
- PostgreSQL n'est jamais une API pour le frontend.
- Le Store Server reste lié à `127.0.0.1:8765`. Pas de TLS/mTLS LAN ni de découverte/pairing réseau complet démontré ; ne pas ouvrir le port au LAN.
- L'Outbox avec lease, claim token et ACK avec reçu est une primitive locale. Le worker Supabase push/pull complet, les cursors, tombstones, mapping d'événements et conflits bout-en-bout ne sont pas livrés.
- Les exigences offline Web/PWA sont plus limitées que le POS local : Workbox met en cache les ressources statiques, pas des mutations métier privées. Dans `PosView`, l'autosauvegarde et le checkout sont bloqués lorsque `isOnline=false`, même si certains articles peuvent être ajoutés au panier via `allowOfflineSale`. Ce drapeau ne prouve pas une vente hors ligne end-to-end.
- Les tests automatisés ne remplacent pas la recette d'une douchette, d'une imprimante, d'un tiroir, de l'USB, du DPI, du multi-écran, du clavier AZERTY ni du RTL.

## 7. Écarts documentaires et contradictions à résoudre

1. **PostgreSQL livré vs objectif autonome** : la matrice RC5 décrit PostgreSQL 17 préinstallé et des identifiants migrateur/runtime distincts. L'objectif utilisateur est un seul EXE hors ligne ne demandant aucune installation manuelle. Il faut embarquer les binaires/outils PostgreSQL et configurer le service de manière sûre, ou prouver une distribution équivalente. Le setup actuel ne doit pas être présenté comme satisfaisant cet objectif.
2. **Documentation PostgreSQL historique** : `docs/LOCAL_POSTGRESQL.md` décrit un ancien runtime Tauri PostgreSQL 18 limité à `/health`, alors que `apps/store-server` actuel est un serveur Rust métier configuré par URL PostgreSQL et la recette RC5 exige PostgreSQL 17. Cette documentation doit être rebasée sur l'architecture actuellement publiée avant la production.
3. **WinUI vs client RNW** : le client React Native Windows contient déjà plusieurs écrans métier et un client API ; le nouveau WinUI n'en a pas encore. La migration doit reprendre les contrats et cas d'usage, pas supprimer RNW avant parité.
4. **Web vs serveur local** : les workflows Web utilisent Supabase tandis que les écrans RNW utilisent Store Server local. Les deux implémentations n'ont pas la même base ni le même état de validation ; une parité UI ne prouve pas une réplication Cloud correcte.
5. **Retours Web** : domaine/API existent, mais menu de retour caché et `allowReturns` non activé dans le POS Web.
6. **Suivi client interne** : `ClientTrackingView` existe mais `canAccessSpace` ne permet pas l'espace `client`; vérifier/corriger cette route.
7. **Modules désactivés** : Sync, Intégrations/Supabase et Ventes & Retours ne doivent pas être qualifiés de modules Web exposés tant que leurs permissions, UI et parcours end-to-end ne sont pas activés.
8. **Conformité fiscale** : les spécifications fiscales sont des exigences configurables ; aucune homologation légale universelle n'est prouvée dans le dépôt.
9. **Multi-postes** : la liaison LAN reste bloquée tant que TLS/mTLS, identité de terminal et pairing réseau complet ne sont pas livrés et testés.

## 8. Matrice de parité cible WinUI

| Module | Référence actuelle | Store Server Rust | WinUI 3 actuel | Priorité |
|---|---|---|---|---|
| Shell, navigation, thèmes, langues FR/AR/EN, RTL | Web + RNW | Contrats disponibles | Shell placeholder | P0 |
| First-run, Démo, licence, bootstrap Owner, login, mot de passe | Web Account/AuthGate + RNW LocalAuth | Routes existantes | Absent | P0 |
| Organisation, magasin, caisse active, scopes | Web AccountPanel + RNW | Routes existantes | Absent | P0 |
| Caisse : session, multi-tickets, scan, vente, paiement, ticket, Z | Web PosView + RNW PosScreen | Routes existantes | Absent | P0 |
| Catalogue et prix | Web Backoffice + RNW Catalog | Routes existantes | Absent | P0 |
| Stock, ledger, ajustements et inventaire | Web StockCount + RNW Stock | Routes existantes | Absent | P0 |
| Fournisseurs, bons d'achat et réception partielle | Web Backoffice + RNW Stock | Routes existantes | Absent | P1 |
| Retours POS et Web, approbation, inspection, remboursement | Domaine + API Rust | Routes existantes | Absent | P0 |
| Commandes Web et zones tarifaires | Storefront + RNW Orders | Routes existantes | Absent | P1 |
| Espace livreur, OTP, signature, COD | CourierView | Routes existantes | Absent | P1 |
| Rapports, marges, Z, CSV, audit | Backoffice + RNW Reports | Routes existantes | Absent | P1 |
| TVA, établissement, ticket, fiscal snapshots | TaxSettings + spécification fiscale | Paramètres partiels côté serveur ; profondeur à valider | Absent | P0 |
| Équipe, invitations, permissions, limites | AccountPanel + Backoffice | Auth locale/permissions | Absent | P1 |
| Paramètres boutique et publication | ShopSettings + Publication | Settings local ; publication publique Cloud séparée | Absent | P2 |
| Backup, vérification et restauration | RNW LocalAuth | Routes existantes | Absent | P1 |
| Device pairing, révocation et sécurité terminal | RNW LocalAuth | Routes locales, pairing LAN incomplet | Absent | P0 |
| Outbox/Inbox et Cloud sync complet | Rapports RNW / docs | Primitives, pas de worker Cloud complet | Absent | P2 / bloqué Cloud |
| Signage multi-écrans | RNW Signage + player | Routes et player séparé | Absent | P2 |
| E-commerce public multi-boutique et compte client | PublicStorefrontPage | Cloud Supabase, séparé du Store Server | Hors périmètre UI WinUI sans webview | Web maintenu |
| Android LAN natif | Spécification RN | API portable mais TLS LAN absent | Sans objet WinUI | Bloqué TLS/pairing |

### Définition du P0
Avant d'utiliser WinUI comme vraie caisse : démarrage local fiable, état licence/démo, première configuration, login, scope magasin/caisse, droits serveur, session d'encaissement, panier multi-tickets, catalogue/scan, paiement, transaction atomique, reçu, clôture Z, stock associé, retours contrôlés, impression, sauvegarde et protections anti-double validation. Aucun module financier ne doit rester en simulation.

## 9. Plan de migration fonctionnelle

### Phase A — Fondation sûre
- Stabiliser les contrats C# typés pour `/health`, `/ready`, Auth, Device et License.
- Stocker les sessions et credentials dans Windows Credential Manager/DPAPI, pas dans un fichier texte ou une préférence non protégée.
- First-run : vérifier le serveur, choisir Démo ou activation, bootstrap Owner seulement sur base non initialisée.
- Login et sélection organisation/magasin/caisse avec validation de scope depuis `/auth/me`.
- Ne jamais ouvrir des routes métier avant authentification et pairing autorisé.

### Phase B — Caisse prioritaire
- Implémenter le design desktop trois zones : tickets, catalogue/scan, ticket/paiement.
- Persistance serveur des brouillons, versions, autosave, reprise et abandon.
- Session et mouvements cash ; validation unique côté Rust avec clé d'idempotence ; receipt preview/print.
- Reprise après erreur réseau et rafraîchissement de l'état serveur avant toute confirmation visuelle.

### Phase C — Catalogue et stock
- Liste/fiche complète produit, recherche et scan.
- Stock balance/ledger, ajustements autorisés.
- Inventaire avec snapshot, comptage multi-lignes, finalisation atomique et export.
- Fournisseurs et achats complets en deuxième étape.

### Phase D — Contrôle et opérations magasin
- Retours avec source vente, approbation, inspection, refund et restock.
- Commandes, livraison, OTP/COD et rapprochement.
- Équipe, permissions, rapports, audit et CSV.
- Fiscalité et établissement paramétrables, snapshots historiques.

### Phase E — modules facultatifs
- Backup/restore testé.
- Signage player séparé et console native.
- Publication e-commerce et données cloud restent dans le Web ; intégrer les liens/états Cloud sans créer de deuxième source de vérité.
- Cloud sync uniquement après protocole complet et tests de conflits.

### Phase F — installation et recette
- EXE Inno Setup unique contenant WinUI self-contained, Windows App SDK, VC++ si requis, serveur Rust, PostgreSQL, outils de migration et ressources.
- Installation/réparation/mise à jour/désinstallation sans téléchargement Internet.
- Préserver le répertoire de données PostgreSQL à chaque upgrade ; sauvegarde vérifiée avant migration.
- Tester sur Windows propre, hors ligne, sans Visual Studio, Node, Rust, .NET SDK, PostgreSQL ou Windows App Runtime préinstallé.
- Tester scanner, imprimantes 58/80 mm, tiroir, clavier FR/EN, écrans multiples, DPI, RTL, redémarrage et coupure réseau.
- Ne retirer RNW qu'après matrice de parité signée.

## 10. Sources de code examinées

- Web : `src/main.tsx`, `src/App.tsx`, `src/PublicStorefrontPage.tsx`, `src/CustomerAccountPage.tsx`, `src/components/PosView.tsx`, `BackofficeView.tsx`, `CourierView.tsx`, `StorefrontView.tsx`, `ClientTrackingView.tsx`, `TaxSettingsPanel.tsx`, `StockCountPanel.tsx`, `AccountPanel.tsx`, `ShopSettingsPanel.tsx`, `StorefrontPublicationPanel.tsx`.
- Domaine : `src/domain/types.ts`, `rules.ts`, `cart.ts`, `reports.ts`, `idempotency.ts`, `src/lib/posTransactions.ts`.
- API/serveur : `apps/store-server/src/main.rs`, `auth.rs`, `pos.rs`, `catalog.rs`, `orders.rs`, `reports.rs`, `printer.rs`, `recovery.rs`, `sync.rs`, `license.rs`, `devices.rs`.
- Client Windows de référence : `apps/desktop-react-native/src/api/storeApi.ts`, `auth/LocalAuthPanel.tsx`, `pos/PosScreen.tsx`, `catalog/CatalogScreen.tsx`, `stock/StockScreen.tsx`, `orders/OrdersScreen.tsx`, `reports/ReportsScreen.tsx`, `signage/SignageScreen.tsx`.
- Architecture/recette : `docs/CAHIER_DES_CHARGES_FINAL.md`, `docs/POS_CAISSE_FISCALITE_SPEC.md`, `docs/POS_CAISSE_TVA_INVENTAIRE.md`, `docs/WORKLOG.md`, `docs/RELEASE_TEST_MATRIX_2026-12-18.md`, `docs/LOCAL_POSTGRESQL.md`, `docs/POSTGRES_LAN_CLOUD_SYNC_STATUS_2026-12-18.md`, `docs/SIGNAGE_SPEC.md`.


## 11. Avancement après audit — 19 décembre 2026

Le rapport ci-dessus décrit l'état de référence observé dans le Web et le backend. Les éléments suivants ont depuis été ajoutés au client WinUI 3, directement sur `main` :

- Socle local : `/health` et `/ready`, disponibilité PostgreSQL et migrations.
- Première configuration du propriétaire, connexion locale, contrôle `/auth/me`, changement obligatoire de mot de passe et déconnexion.
- Identité installation, demande/approbation terminal, jeton terminal protégé via Windows Credential Manager, sélection du magasin et contrôle final `/stores/{id}/access`.
- Écran de droits commerciaux : licence et démo locale interrogées avant d'autoriser l'espace métier ; démarrage de la démo et challenge/enveloppe d'activation signée.
- Première caisse native branchée sur l'API Rust : ouverture/clôture session, catalogue et scan, ticket, tickets suspendus, paiement, reprise idempotente, reçu preview et rapport Z.
- Correctif serveur de permission scan : `apps/store-server/src/catalog.rs` utilise maintenant `pos.access` seul sur `products/scan`.

**Validation :** les socles d'authentification et de pairing ont passé les builds Windows Debug/Release sur les runs `50413970228` et `50414385315`. La compilation de la caisse WinUI et les validations Rust du dernier correctif sont en cours ; ne pas les présenter comme réussies avant résultat vert.

**État de la migration après les développements du 19 décembre :** l'interface WinUI contient maintenant les premières vues Catalogue (consultation, création et modification de produit) et Stock/Inventaire (soldes, ajustements, comptage, finalisation/annulation). La compilation Windows de ces dernières vues est en cours de validation au run 50416102189 ; leur exécution et leurs flux en situation réelle ne sont pas encore testés. Les fonctions fournisseurs/achats, commandes/livraison/COD, retours, rapports complets, équipe/permissions et réglages fiscaux avancés ne sont pas encore portées dans WinUI. L'exécution sur poste Windows propre, les périphériques réels et l'installateur offline unique restent à tester. Le site Web/PWA et son e-commerce public doivent rester indépendants et maintenus.


## 12. Parité WinUI — achats et rapports — 19 décembre 2026

La branche `main` contient maintenant les contrats typés de fournisseurs, bons d'achat, réceptions partielles, sessions de caisse, rapports de marge, analyse demande/rentabilité et export CSV. La première interface WinUI expose la gestion des fournisseurs, la création de bons d'achat (première version mono-ligne), les réceptions partielles par ligne avec idempotence et le volet de rapports de caisse/marge/analyse.

**Validation à ne pas anticiper :** la compilation Windows et les tests fonctionnels de ces derniers ajouts doivent encore être contrôlés. Les endpoints Rust restent l'autorité pour les permissions, les transitions, la réception et les calculs. Les écrans achats avancés (multi-lignes avec brouillon, retours fournisseurs, factures/avoirs) restent à compléter suivant les capacités serveur.


---

# 13. Mise à jour de l'audit après l'avancement WinUI — 19/12/2026

Cette section actualise les écarts WinUI des sections précédentes. État métier vérifié dans le code sur le commit 6a92aee (paramètres fiscaux inclus), puis correctif structurel XAML poussé au commit 0bd1d0be. Le build Windows du commit 6a92aee a échoué sur une grille XAML non refermée. Le correctif est poussé sur main ; sa validation CI doit être confirmée séparément.

## 13.1 État réel du client WinUI

| Domaine | Fonction présente | Limite ou travail restant |
|---|---|---|
| Démarrage | Contrôle API /health et /ready, état PostgreSQL et migrations | Test sur Windows propre non effectué |
| Première installation | Bootstrap du premier Owner, création organisation/magasin | Recette E2E à faire |
| Authentification | Login local, lecture de l'acteur, changement obligatoire de mot de passe, logout | Session en mémoire, reconnexion au redémarrage |
| Terminal | Demande d'appairage, approbation admin, jeton dans Windows Credential Manager | Révocation/rotation à tester sur machine réelle |
| Magasin / droits | Choix des magasins et validation serveur du scope/permissions | Gestion membres/rôles non portée |
| Licence | État licence, challenge, activation signée, mode démo | Recette licence réelle et renouvellement |
| Caisse | Session, panier, recherche, remise, espèces/carte/mixte, encaissement, rendu, reçus en aperçu, brouillons, rapport Z | Pas de paiement mixte ventilé, retours, impression réelle, mouvements de caisse visibles |
| Catalogue | Recherche, création, modification versionnée, SKU/code-barres, catégorie, unité, prix/coût, TVA, actif/public, autorisation hors ligne, stock initial | Formulaire incomplet pour nom arabe, description, photos, provenance/licence et variantes |
| Stock | Soldes, ajustements, inventaire, notes, finalisation/annulation | Historique/export détaillé et multi-dépôts non à parité |
| Fournisseurs | Liste, création, modification, activation/désactivation | Fiche et validations à compléter |
| Achats | Bons multi-lignes via API, réception partielle, mise à jour du coût, annulation avant réception | UI actuelle crée une seule ligne par bon ; ajout/édition multi-lignes et réception groupée manquants |
| Rapports | Sessions, Z, marges, analytique demande/profit, recommandations, CSV ventes | Exports audit/stock/commandes et filtres avancés manquants |
| Paramètres | Adresse, téléphone, NIF, RC, NIS, ART, en-tête/pied ticket, TVA globale | TVA catégorie/article, périphériques, monnaie, langue, utilisateurs, backup non portés |
| Commandes | Onglet visible dans la navigation | Aucun panneau ni chargement métier : placeholder |
| Retours | API Rust disponible | Interface WinUI absente |
| Livraison / COD | API Rust disponible | Pas de vue livreur, OTP, signature, encaissement ou rapprochement |
| Équipe | Auth Rust gère utilisateurs, memberships, rôles et révocation | Interface de gestion d'équipe absente |
| Impression | API Rust ESC/POS, preview, test, vente et Z | Aucune commande physique raccordée au client |
| Sauvegarde | API Rust export/vérification/restauration | Aucun écran natif |
| Affichage dynamique | Module/player séparé et routes Rust | Console Signage non portée dans WinUI |
| E-commerce public | Web/PWA publique | À conserver comme canal Web ; pas nécessairement à répliquer dans l'app caisse |

Le code-behind WinUI dépasse 3 000 lignes et StoreApiClient dépasse 1 300 lignes. Extraire progressivement services, ViewModels et vues par domaine avant d'ajouter les modules restants.

## 13.2 Navigation et fonctions qui ne sont pas réellement livrées

- L'item Commandes apparaît dans MainWindow.xaml, mais le code de navigation n'active aucun panneau Orders ni méthode de chargement. Le masquer/désactiver jusqu'à livraison ou le rendre fonctionnel.
- Les vues réellement activées sont Vue d'ensemble, Caisse, Catalogue, Stock/Achats, Rapports et Paramètres.
- ClientTrackingView existe dans le Web, mais canAccessSpace refuse l'espace client à tous les rôles actuels. Le callback de suivi de boutique arrive donc sur un espace inaccessible. Réparer via une route publique à jeton privé ou une vraie permission cliente, sans ouvrir les espaces opérationnels.
- Le Backoffice Web désactive volontairement les onglets Retours, Sync et Intégrations. Une API ou un module de domaine existant ne signifie pas que l'opérateur dispose d'un écran utilisable.

## 13.3 Matrice d'espaces et rôles Web

| Profil | Espaces | Droits principaux |
|---|---|---|
| Guest / Customer | Boutique publique | Catalogue, panier et checkout selon publication |
| Owner | Backoffice, POS, Boutique | Ventes, retours, catalogue/prix, stock, équipe, magasins, achats, commandes, livraison, COD, Signage et sync |
| Admin | Backoffice, Boutique | Administration et opérations selon permissions ; droits COD/livraison plus limités |
| Manager | Backoffice, POS, Boutique | Opérations magasin, rapports, retours sous plafond, achats et commandes selon permissions |
| Cashier | POS uniquement | Ventes et remises plafonnées |
| Courier | Livraison uniquement | Tournées assignées, progression, tentatives, preuve et COD selon contrôles |

Le rôle affiché ne suffit jamais à autoriser une action. Le serveur vérifie l'état actif du compte, membership, organisation, magasin affecté, permissions, plafonds de remise/remboursement, mot de passe et terminal approuvé.

## 13.4 Catalogue fonctionnel Web à préserver

1. Boutique publique multi-organisation : annuaire, publication par slug, identité visuelle, catalogue public, disponibilité, panier, checkout COD si activé, confirmation et jeton de suivi privé.
2. Compte client : profil, coordonnées, carnet d'adresses, commandes et historique isolés par identité.
3. Caisse Web : session, fond de caisse, recherche/scan, panier, client, remise, espèces/carte/mixte, brouillons suspendus/repris, checkout, reçu, clôture et Z.
4. Catalogue : SKU, code-barres, nom, nom arabe, catégorie, description, unité, prix, coût, TVA, photo, provenance/licence, visibilité, autorisation d'ajout panier hors ligne, état actif et version.
5. Stock : ledger, ajustements, inventaire figé, scan, quantité, note, finalisation atomique, annulation, différence et CSV.
6. Achats : fournisseurs, bons multi-lignes, coûts, réception partielle/totale, idempotence, coût produit, annulation protégée.
7. Commandes : états métier, préparation, acceptation/refus/annulation, zones, frais, seuil gratuit, minimum, affectation, tentatives et états paiement séparés.
8. Livraison : ordres assignés, tentative/motif, OTP, signature, progression, COD partiel et preuve.
9. COD : collecte, idempotence, OTP, signature et rapprochement livreur.
10. Retours : origine POS ou Web, lignes/quantités, motif, plafond remboursement, approbation, réception, inspection, remboursement et remise en stock si revendable.
11. Équipe : invitations, comptes, magasins affectés, rôle, activation, plafond remise/remboursement, révocation sessions, audit et protection du dernier Owner.
12. Fiscalité : taux global, héritage catégorie/article, exonération explicite 0 %, snapshots historiques.
13. Rapports : CA, TVA, HT/TTC, COGS, marge brute, répartition paiements, retours, fréquence achat, couverture stock, recommandations et exports.
14. Paramètres boutique : marque, coordonnées, logo, identifiants fiscaux, ticket, publication et mode de checkout démo séparé du réel.
15. Populate : jeux de démonstration par lot, commandes COD de test isolées et nettoyage ciblé.
16. Licence/installation : identité locale, essai, challenge, activation signée.
17. Continuité : audit, outbox/inbox, backup versionné, checksum, vérification avant restauration.

## 13.5 Règles métier critiques et tests obligatoires

| Domaine | Invariant | Test à maintenir |
|---|---|---|
| Argent | Montants en unités mineures entières ; pas de double pour l'argent | Conversion, arrondi, limites |
| TVA | Taux en basis points ; produit > catégorie > organisation ; null hérite, 0 explicite exonère | Multi-taux, remise, snapshot |
| Remise | Permission discount.apply, montant non négatif et inférieur au sous-total, plafond membership | Dépassement par rôle |
| Vente | Session ouverte, scope magasin, prix/stock serveur | Double-clic, timeout après commit, retry idempotent |
| Vente finalisée | Immuable même pour Owner ; correction via retour compensatoire | PATCH/DELETE doivent échouer |
| Stock | Ledger serveur autoritaire, références et idempotence | Pas de double mouvement |
| Brouillon | Versionné, lié utilisateur/magasin/caisse/session ; fermeture bloquée si brouillons actifs | Conflit version, deuxième terminal |
| Paiement mixte | Deux montants séparés espèces et carte nécessaires au rapprochement | Migration à concevoir avant parité |
| Inventaire | Snapshot fixe, finalisation atomique, annulation sans mouvement | Inventaires concurrents et mouvements simultanés |
| Achat | Multi-lignes ; reçu ≤ restant ; réception idempotente ; partiellement reçu non annulable | Rejeu et concurrence |
| Commande | États commande, livraison et paiement séparés | Graphe des transitions |
| Livraison | Livreur limité aux commandes assignées, issue et motif | Accès commande non assignée |
| COD | Parcours actuel exige Internet pour confirmation, OTP et signature ; collection idempotente | OTP incorrect, partiel, doublon, offline |
| Retour | Quantité cumulée ≤ vendue, plafond approbation, remboursement idempotent, restock après inspection revendable | Demandes concurrentes, article abîmé, inventaire actif |
| Organisation | Pas de fuite tenant/store ; rôle, scope et état vérifiés serveur | Tests négatifs cross-tenant/store |
| Dernier Owner | Interdiction de supprimer/désactiver le dernier propriétaire | Cas concurrent |
| Terminal | Terminal non approuvé/révoqué : aucune route métier | Pairing, révocation, rejeu |
| Licence | Signature, challenge installation, empreinte, expiration et rejeu contrôlés | Enveloppe altérée/clonée/expirée |
| Backup | Enveloppe versionnée, checksum, vérification avant restauration | Altération et schéma inconnu |
| Publication | Boutique privée par défaut ; publication ne donne pas de droit de caisse ; checkout démo isolé | Anonyme, stock nul, démo désactivée |

## 13.6 Écarts Web / serveur local

- Le Web e-commerce et le suivi public utilisent le canal Supabase/public ; WinUI doit passer par le Store Server Rust et PostgreSQL local.
- Le checkout POS Web est actuellement bloqué lorsque Supabase est hors ligne. Ne pas annoncer que la caisse Web encaisse sans Internet.
- allowOfflineSale permet certains ajouts au panier, mais ne démontre pas que le checkout offline Web est autorisé.
- Les retours sont masqués dans le Backoffice Web et l'option POS allowReturns n'est pas activée par défaut. API Rust présente ≠ écran opérateur disponible.
- La fiscalité Web supporte global/catégorie/article. WinUI ne règle actuellement que le taux global du magasin.
- Le Store Server offre reçus, imprimantes, tiroir, sauvegarde et routes admin qui ne sont pas encore toutes raccordées au client natif.

## 13.7 Priorités de parité WinUI

### P0 — Caisse sûre
1. Build XAML vert et smoke test sur Windows propre.
2. Masquer ou terminer l'onglet Commandes.
3. Retours/remboursements avec états, plafonds, inspection et restock.
4. Impression ticket/Z/test, cible, largeur papier, tiroir et gestion des erreurs.
5. Mouvements caisse, historique et clôture avec écart/motif.
6. Paiement mixte espèces/carte ventilé en base, API, rapports et reçu ; compatibilité des ventes historiques.
7. Tests double-clic, timeout, panne serveur, session fermée, stock insuffisant, remise plafonnée, brouillon et clôture.

### P1 — Opérations magasin
1. Commandes, préparation, refus/annulation et zones.
2. Livreur, commandes assignées, tentatives, motif, OTP, signature, COD partiel et rapprochement.
3. Gestion équipe/memberships, scopes magasin, plafonds, état et révocation sessions.
4. TVA globale/catégorie/article et héritage/0 %.
5. Catalogue complet (nom arabe, description, photos, variantes, provenance).
6. Bons achats multi-lignes, modification avant réception, réception multiple et ledger complet.
7. Exports audit, stock, inventaire, commandes et retours.

### P2 — Plateforme
1. Backup/restauration native avec validation et sauvegarde pré-migration.
2. Configuration scanner, imprimantes, tiroir, multi-écrans.
3. Console Signage et supervision.
4. Fonctions boutique publique depuis le poste si réellement nécessaires ; sinon conserver Web.
5. Synchronisation cloud bout-en-bout, conflits, outbox/inbox et pairing LAN sécurisé ; pas de LAN avant TLS/mTLS.
6. Thèmes, langues, RTL, DPI/tactile, clavier et profilage performances.

## 13.8 Risques architecture et packaging

- Extraire AuthService, RegisterService, CatalogService, InventoryService, PurchasingService et ReportsService, puis ViewModels et vues séparées. Le code-behind actuel est trop volumineux.
- Le workflow WinUI valide uniquement Restore/Build Debug/Release. Ajouter tests .NET, tests mapping JSON, intégration Store Server/PostgreSQL et smoke test installateur.
- Store Server écoute loopback. Le pairing local ne justifie pas d'ouvrir le port LAN ; TLS, identité, anti-rejeu et supervision réseau sont des prérequis.
- installer/windows-pos.iss pointe encore sur l'ancien ForslogPOSWindows.exe. Ce n'est pas l'installateur WinUI final.
- Les anciennes releases qui demandent PostgreSQL déjà installé ne satisfont pas l'exigence d'un EXE autonome hors ligne.
- Le package final doit embarquer WinUI, .NET/Windows App SDK, Rust service, PostgreSQL et outils, migrations, ressources, runtime VC++ éventuel, licences/notices et scripts. Il doit préserver %PROGRAMDATA%\\Forslog\\POS, installer sans téléchargement et ne supprimer les données qu'après choix explicite.
- Aucune recette physique imprimante/scanner/tiroir ni migration de données réelles vers le nouveau package n'est revendiquée.

## 13.9 Conclusion

Le socle métier est riche et les règles principales existent dans le Web, le domaine Rust et PostgreSQL. WinUI a maintenant une première version de l'authentification locale, du pairing, de la caisse, du catalogue, du stock, des achats, des rapports et des paramètres. La parité n'est cependant pas atteinte. Les trous les plus visibles sont commandes/livraison/COD, retours, impression physique, équipe, backup, TVA hiérarchique et ventilation du paiement mixte. Stabiliser d'abord la compilation, puis porter les parcours P0 avec les tests serveur avant de retirer l'ancien client.

**Statut : WEB_FEATURES_AUDITED / RUST_BUSINESS_API_RICH / WINUI_CORE_MODULES_IN_PROGRESS / FUNCTIONAL_PARITY_NOT_REACHED / SINGLE_OFFLINE_INSTALLER_NOT_DELIVERED.**


## 13.10 Résultat de compilation après corrections — 19/12/2026

- La compilation WinUI du commit 6a92aee avait révélé une grille XAML non refermée.
- La correction structurelle a été suivie par la correction des propriétés de défilement et la suppression des déclarations de champs dupliquées.
- Le workflow dédié [50418385266](https://github.com/forslog/POS/actions/runs/50418385266), sur le commit applicatif 76a53c40, est **SUCCESS** : Restore, Build Debug x64 et Build Release x64 réussis.
- Le code XAML référence des handlers présents dans MainWindow.xaml.cs ; le contrôle statique des noms d'événements n'a trouvé aucun handler manquant ni méthode dupliquée.
- Ce résultat ne valide pas encore l'exécution interactive sur un poste Windows propre, la connexion effective à un service installé, les appareils physiques ou l'installateur hors ligne.
