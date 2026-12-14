# Migration du logiciel Windows vers Rust natif (sans WebView)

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

## Architecture cible

```
crates/pos-core/          Logique métier Rust pure (aucune UI) :
                          types, permissions/espaces, TVA incluse,
                          stock, remise, finalisation de vente
                          idempotente, scan, format DZD fr-DZ,
                          hash de payload bit-exact avec le TS.
apps/desktop-native/      Application Windows egui/eframe :
                          écran Caisse (milestone 1), puis les
                          autres espaces écran par écran.
src-tauri/                Runtime local Rust existant (PostgreSQL
                          embarqué via sqlx + postgresql_embedded,
                          serveur axum) : réutilisé tel quel à
                          l’étape 2 (modules framework-agnostiques).
src/ (React)              Web/PWA + Android : inchangés pour l’instant.
```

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
     champ scan clavier/douchette, panier, remise, espèces/carte, monnaie à
     rendre, erreurs métier affichées avec leur code) sur un catalogue de
     démonstration **explicitement étiqueté comme tel** dans l’UI.
   - Vérifié : `cargo test` (13 tests), build Windows local, lancement réel
     (fenêtre répondante), scan Defender propre (pas de stub NSIS).
   - CI : job `Build Windows Rust native (egui, no WebView)` dans `ci.yml`.

2. **M2 — Couche données**
   - Client Rust vers Supabase (PostgREST via `reqwest`) : produits, membres,
     session de caisse, mouvements de stock, écriture des ventes/outbox.
   - Auth : email/mot de passe + Google OAuth via navigateur système (flux
     navigateur, jetons en stockage protégé DPAPI) ; plus aucun token dans un WebView.
   - Réutilisation du runtime PostgreSQL local (`src-tauri/src/local_runtime.rs`
     etc.) dans l’app native pour le mode local-first / hors-ligne.

3. **M3 — Parité fonctionnelle**
   - Port du reste de `src/domain` : commandes web, livraisons, COD,
     retours, zones, membres, achats, rapports/Z, sauvegarde workspace.
   - Écrans : Backoffice, Boutique, Livreur, Suivi client (même ordre que les vues React).
   - i18n fr/en complète ; l’arabe exigera une police arabe embarquée (la police
     par défaut d’egui ne couvre pas l’arabe).
   - Impression de ticket (crates Rust d’impression thermique à évaluer).

4. **M4 — Bascule de la release Windows**
   - `release.yml` : construire `apps/desktop-native` (`cargo build --release`)
     et publier l’exe natif (le mécanisme ZIP portable existant s’applique :
     pas de stub NSIS → le faux positif Defender `Wacatac` disparaît sur cette cible).
   - Retrait de Tauri/React du desktop uniquement après recette de parité.

5. **M5 — Décisions séparées**
   - Android : rester en Capacitor/React, ou réécrire en Rust natif (Google
     Sign-In et caméra code-barres exigeraient alors un travail JNI spécifique).
   - Web/PWA : conserver la version web React ou la retirer.

## Reste à porter depuis `src/domain/rules.ts` / `reports.ts`

- `placeWebOrder`, transitions commande/livraison, `recordCodCollection`,
  `reconcileCourierCash`, retours (`createReturnRequest`, `processReturnStep`),
  frais de livraison, zones, membres, adresses client, outbox par lots.
- `reports.ts` : création/mise à jour produit, réception d’achat, marges,
  rapport Z de session, CSV, statistiques boutique, analytics demande/profit.
