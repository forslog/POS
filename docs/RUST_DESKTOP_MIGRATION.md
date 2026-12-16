# Migration historique du logiciel Windows vers Rust natif (sans WebView)

> **Décision supersédée au 16-12-2026 :** ce document décrit la migration historique vers egui et reste utile comme inventaire de l'existant. La cible Windows n'est plus egui : l'ADR-002 retient React Native for Windows avec rendu natif sans WebView, sur un serveur magasin Rust indépendant. Ne pas étendre egui ni supprimer son implémentation avant la migration complète. Voir [ADR-002](ADR-002-STORE-SERVER-REACT-NATIVE.md).

## Décision

- **L’exécutable Windows (`.exe`) doit être impérativement 100 % Rust natif** : aucun WebView, aucun JavaScript/React embarqué.
- Framework retenu : **`egui` / `eframe`** (rendu natif direct, pas de DOM, pas de WebView2).
- Portée : **desktop Windows d’abord**. Android (Capacitor/React) et Web/PWA restent inchangés pendant la migration ; leur sort fera l’objet d’une décision séparée.

L’application Tauri actuelle (React dans WebView2) continue d’être publiée en attendant la parité fonctionnelle ; elle ne sera remplacée dans `release.yml` qu’à l’étape 4 ci-dessous.

## État actuel (audit)

| Partie | Avant migration |
|---|---|
| UI desktop | React/TS dans WebView2 (Tauri), ~14 000 lignes TSX |
| Logique métier | TypeScript (`src/domain`) : permissions, TVA, stock, remise, finalisation de vente, commandes, livraisons, COD, retours, rapports… |
| Données | 143 appels directs `supabase.*` depuis le TS |
| Rust existant | Runtime PostgreSQL local embarqué + serveur axum (`src-tauri`), 1 seule commande exposée à l’UI |

## Architecture (workspace en couches)

```
crates/pos-core/          app-core — domaine & métier PUR :
                          types, règles de validation, erreurs typées
                          (thiserror, codes stables), rapports.
                          Aucun runtime async, aucune UI, aucun I/O.
                          Seuls serde/serde_json/thiserror comme deps.
crates/pos-infra/         app-infra — accès données & async :
                          client Supabase (reqwest/rustls, timeouts),
                          commandes COD/achats, stockage local
                          (settings, file hors-ligne, retours, jeton
                          dans le gestionnaire d’identifiants windows)
                          et WORKER tokio qui exécute tout le travail
                          bloquant (réseau, disque, calculs lourds,
                          rasterisation de signature, statistiques).
apps/desktop-native/      app-ui — présentation egui uniquement :
                          ViewState (chargement, erreur, sélection),
                          formatage d’écran, envoi de Cmd typées et
                          drainage des Msg à chaque frame (try_recv).
                          Aucun appel réseau/disque, aucune règle
                          métier : DTOs d’entrée en Cmd, DTOs de
                          résumé en Msg.
src-tauri/                Ancien runtime Tauri : conservé uniquement
                          pour ses tests backend en CI.
src/ (React)              Web/PWA + Android : inchangés pour l’instant.
```

Protocole typé (`pos-infra/src/protocol.rs`) : `Cmd` (UI → worker :
`Checkout`, `RecordCod`, `LoadStats`, `WriteTextFile`, `SavePending`,
`ReturnCreate`, `ZoneUpsert`, …) et `Msg` (worker → UI :
`CheckoutDone`, `StatsLoaded`, `LocalStateLoaded`, …). L’UI ne fait
que `try_recv` par frame et met à jour son état local ; le worker
sérialise les opérations sur son runtime tokio dédié avec un client
HTTP à timeouts (connexion 10 s, requête 30 s).

## Étapes

1. **M1 — Cœur caisse + écran Caisse natif (fait)**
   - `pos-core` : port fidèle du sous-ensemble caisse de `src/domain/rules.ts`
     (table des permissions par rôle, accès par espace, `formatMoneyDzd` fr-DZ
     avec séparateur U+202F, résolution de scan EAN/SKU/JSON/URL + garde anti
     double-scan, ventilation TVA incluse, solde de stock arrondi à 3 décimales,
     validation de remise avec plafond par rôle, `finalizePosSale` complet
     incluant rejeu idempotent et conflit, vente finalisée immuable,
     `deterministicHash` compatible bit à bit — vérifié contre le TS sous Node).
   - `apps/desktop-native` : fenêtre Caisse egui (grille produits, recherche,
     champ scan clavier/douchette, panier, remise, espèces/carte/mixte, monnaie
     à rendre, erreurs métier affichées avec leur code), d’abord sur catalogue
     de démonstration, puis branchée sur Supabase à l’étape 2.
   - Vérifié : `cargo test` (13 tests), build Windows local, lancement réel
     (fenêtre répondante), scan Defender propre (pas de stub NSIS).
   - CI : job `Build Windows Rust native (egui, no WebView)` dans `ci.yml`.

2. **M2 — Couche données (fait pour Caisse/Backoffice/Z)**
   - Client Rust Supabase (`apps/desktop-native/src/supabase.rs`, `reqwest` + rustls) :
     mêmes tables et mêmes RPC que le web (`pos_finalize_sale`,
     `pos_open_register_session`, `pos_close_register_session`, `pos_create_product`,
     `pos_update_product`, `pos_adjust_stock`) — mapping des lignes calqué sur
     `src/App.tsx` / `src/lib/posTransactions.ts`, testé contre un faux serveur local.
   - Auth email/mot de passe + **Google OAuth natif** (PKCE dans le navigateur
     système, retour loopback `http://127.0.0.1:<port>/auth/callback`, échange
     du code dans le worker) ; jeton de rafraîchissement dans le gestionnaire
     d’identifiants windows (`keyring`), rafraîchissement automatique sur 401.
   - Durcissement : verifier PKCE et state générés par le RNG cryptographique
     du système (256 bits chacun), callback limité à /auth/callback, HTTPS
     obligatoire pour les endpoints distants et redirections HTTP désactivées.
     HTTP reste toléré uniquement sur localhost/loopback pour les tests.
     Prérequis Supabase : autoriser le retour loopback dans Authentication →
     URL Configuration (motif `http://127.0.0.1:**`), sinon Google/Supabase
     renverra une erreur de redirection non autorisée.
   - Configuration Supabase : injectée au build CI (`POS_SUPABASE_URL` /
     `POS_SUPABASE_PUBLISHABLE_KEY` depuis les variables/secrets du dépôt),
     sinon surchargeable par variables d’environnement ou par l’écran Paramètres
     (fichier `settings.json` dans `%APPDATA%\POS-NativeRust` ; clé publique uniquement).
   - Hors ligne : les ventes dont l’appel RPC échoue pour raison réseau sont
     mises en file locale (`pending_sales.json`, avec leur clé d’idempotence
     d’origine) et rejouées par « Synchroniser » — jamais de double vente.

3. **M3 — Parité fonctionnelle (en cours)**
   - Fait : rapport Z porté dans `pos-core` (`compute_session_z_report`) ;
     écrans natifs Caisse (session, panier, scan, remise, espèces/carte/mixte,
     copie du ticket), Backoffice (produits, création/édition, ajustement de
     stock) et Rapport Z avec clôture de session.
   - Fait (v1.0.2) : domaine commandes/livraisons/COD/retours/zones/membres
     porté dans `pos-core` (`src/orders.rs`, tests miroirs du TS) ; écrans
     natifs Commandes (transitions + affectation livreur via les RPC web),
     Livreur (avancement, échec motivé, encaissement COD avec OTP + signature
     PNG uploadée dans `delivery-proofs`, rapprochement de caisse livreur),
     Retours (création/inspection/remboursement/réintégration via le domaine,
     stock réintégré par `pos_adjust_stock`, demandes conservées localement
     dans `returns.json`) et Suivi client (recherche + historique).
   - Fait (v1.0.3) : rapports portés dans `pos-core` (`src/purchasing.rs` :
     création/édition d’article, réception de bon de commande, rapport de
     marge, CSV avec BOM, validation de sauvegarde, statistiques boutique
     et analytics demande/profit avec recommandations). Écrans natifs Achats
     (fournisseurs création/édition, bons de commande création/édition/
     annulation/réception via les RPC `pos_*_purchase_order`), Statistiques
     (marges, recommandations, export CSV via dialogue d’enregistrement),
     Zones (validation domaine + `pos_upsert_delivery_zone`) et Membres
     (édition rôle/plafonds/magasins via `pos_update_organization_member` ;
     la création de compte membre passe par les invitations du web).
   - Fait (v1.0.8) : traduction FR/EN/AR étendue à tous les libellés
     statiques de l’UI (285 appels `self.l`/`tr` : onglets, formulaires,
     boutons, aides de saisie, en-têtes, lignes de totaux et statuts —
     les statuts passent par des fonctions conscientes de la langue).
   - Fait (v1.0.9) : messages dynamiques traduits (notices d’opération,
     erreurs de saisie, totaux et confirmations) ; lettres arabes
     étendues (پ چ گ ڤ ک ی ں ے ھ ٹ ڈ ڑ ژ ڭ) façonnées (formes vérifiées
     contre `arabic-reshaper`) ; noms de données arabes façonnés à
     l’affichage (`display_text`). Impression aussi via le **spooler
     Windows en RAW** (imprimantes USB installées, nom configurable ou
     imprimante par défaut) en plus du TCP réseau.
   - Fait (v1.0.10) : impression **série COM** (port + débit configurables)
     en plus du TCP et du spooler Windows ; gabarits imprimés ticket et
     rapport Z localisés FR/EN (l’arabe retombe sur le français, les
     imprimantes thermiques n’ayant pas de page de codes arabe) et
     en-têtes CSV traduits. Le chantier de migration Rust de l’exe
     Windows est terminé.

4. **M4 — Bascule de la release Windows (faite pour l’exe)**
   - `release.yml` : le job Windows construit `apps/desktop-native`
     (`cargo build --release`), publie `POS-<version>.exe` (exe natif nu) et
     `POS-<version>-portable.zip` (même exe + LISEZ-MOI). Plus de stub NSIS ni
     de WebView2 dans l’exe : le faux positif Defender `Wacatac` ne s’applique
     pas à cette cible.
   - L’ancien code Tauri (`src-tauri`) reste dans le dépôt uniquement pour ses
     tests de backend (`cargo test` est conservé en CI) ; il ne produit plus
     la release Windows.

5. **M5 — Décisions séparées**
   - Android : rester en Capacitor/React, ou réécrire en Rust natif (Google
     Sign-In et caméra code-barres exigeraient alors un travail JNI spécifique).
   - Web/PWA : conserver la version web React ou la retirer.

## Reste à porter depuis `src/domain/rules.ts` / `reports.ts`

- Tout `rules.ts` est porté dans `pos-core` (`rules.rs` + `orders.rs`) :
  commandes web, transitions, COD, retours, frais de livraison, zones,
  membres, adresses client, outbox par lots.
- `reports.ts` est porté dans `pos-core` (`src/purchasing.rs` + rapport Z
  dans `src/reports.rs`) : articles, réception, marges, CSV, sauvegarde,
  statistiques boutique et analytics.
