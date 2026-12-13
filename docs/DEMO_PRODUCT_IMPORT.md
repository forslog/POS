# ARCHIVÉ — remplacé par Populate

Ce document décrit l'ancien import de produits depuis des catalogues externes. Il n'est plus le parcours de démonstration à développer ou exécuter. Le parcours courant est le bouton Backoffice « Populate », qui génère localement dans PostgreSQL les produits, stocks, clients et commandes fictifs. Consulter la section « État prioritaire — chantier Populate » dans docs/REMAINING_WORK.md et le dernier bloc Populate dans md/AI_CONTINUATION_MASTER_PLAN.md. Conserver uniquement les instructions de nettoyage des anciens lots DEMO-SCRAPE-* si leur audit est nécessaire.

---

# Import de produits de démonstration — plomberie & sanitaire

## Objectif

Permettre à un Owner/Admin de charger un catalogue JSON issu de sources algériennes, de prévisualiser les fiches puis d'importer un lot strictement isolé dans son organisation POS. Les produits importés sont des fiches de test en attente de validation commerciale : aucun prix de vente, stock, vente ou publication boutique n'est créé.

Périmètre : plomberie et sanitaire uniquement — robinetterie, raccords, tubes, vannes, clapets, chauffe-eau, équipements de salle de bain, évacuation et accessoires liés à l'eau.

## Sources identifiées

1. **CAD Algérie** — catalogue plomberie avec 23 fiches techniques, gammes BORSAN, CONFORT et TDM BRASS. Index : https://www.cad-dz.com/produits/plomberie/ . Exemple : https://www.cad-dz.com/produits/plomberie/confort-tube-multicouche/ .
2. **Energical** — catalogue e-commerce sanitaire/plomberie, 278 références annoncées sur la catégorie française : https://energical.com/fr/categorie-produit/sanitaire-et-plomberie/ . Exemple : https://energical.com/fr/produit/mitigeur-douche-confort/ .
3. **MBB Algérie** — fabricant local de produits de plomberie et sanitaire : https://www.mbb-dz.com/ . Le site présente des produits et un catalogue téléchargeable. Le chemin de fiche /p/*.html utilisé par l'adaptateur doit encore être confirmé par une exécution réelle.

Les sources sont publiques mais cela ne vaut pas autorisation de réutilisation commerciale. Les droits d'extraction en masse et surtout de réutilisation des photos restent non vérifiés. Les images ne sont pas copiées ni réhébergées.

## État de l'implémentation — 13/12/2026

### Scraper

Fichier : scripts/scrape-demo-products.mjs

- Adaptateurs configurés : cad, energical, mbb.
- HTTPS obligatoire ; hôtes explicitement allow-listés ; refus des ports, credentials, hôtes inconnus et redirections inter-domaines.
- Lecture de robots.txt, délai minimal 500 ms, timeout 12 s, limite de 100 fiches et taille HTML maximale 2 Mo.
- Extraction JSON-LD Product, balises meta, SKU/référence, marque, GTIN candidat, prix source, image URL et caractéristiques techniques présentes dans les tableaux tr ou paires dt/dd.
- Les champs absents restent null. Aucune référence, aucun code-barres et aucun prix ne sont inventés.
- Le prix source est une donnée de référence uniquement ; il ne devient jamais le prix commercial POS.
- Les droits d'image restent unverified. Le scraper ne télécharge aucune image et n'écrit rien dans Supabase.

Exemples de commandes :
- npm run demo:scrape -- --source cad --limit 25 --out cad-demo.json
- npm run demo:scrape -- --source energical --limit 25 --out energical-demo.json
- npm run demo:scrape -- --source mbb --limit 25 --out mbb-demo.json
- npm test

Le JSON est créé avec flag wx : un fichier existant n'est jamais écrasé.

### Interface Backoffice

Fichier : src/components/DemoProductImportPanel.tsx, exposé depuis src/components/BackofficeView.tsx.

- Entrée de navigation visible uniquement aux rôles Owner/Admin.
- Activation explicite par VITE_ENABLE_DEMO_IMPORT=true, ou en mode développement.
- Import du composant en lazy loading ; sans flag en build production, le module n'est pas chargé dans le bundle initial et le code est éliminé par le build conditionnel.
- Chargement JSON, validation stricte des sources, prévisualisation des photos distantes sans réhébergement, marque, référence, code-barres candidat, prix source, sélection et limite de 50 fiches par lot.
- Liste des produits démo déjà importés, séparée du catalogue actif.
- Connexion requise ; aucune importation hors ligne.

Build staging avec activation explicite :
VITE_ENABLE_DEMO_IMPORT=true npm run build

### Import serveur

- Edge Function import-demo-products, active sur Supabase, verify_jwt=true, version 2.
- Vérification JWT Supabase et validation de l'organisation, du lot (1 à 50), des URLs et des champs.
- RPC publique pos_import_demo_products(jsonb) en SECURITY INVOKER, qui délègue à un exécuteur SECURITY DEFINER situé dans le schéma non exposé private.
- La RPC revérifie auth.uid(), membership actif et rôle Owner/Admin ; elle est transactionnelle et idempotente via advisory lock + mutation receipt.
- Import dans public.products uniquement. Aucun magasin, dépôt, caisse, catégorie, marque, stock ou mouvement n'est créé.

Valeurs forcées à l'import :
- is_demo=true
- is_active=false
- is_public=false
- track_stock=false
- allow_offline_sale=false
- unit_price_minor=0
- cost_price_minor=0
- barcode=NULL
- stock_movements_created=0

Les références fabricant, GTIN candidat, marque, prix source, devise, URL d'image et URL source sont conservés dans metadata sous des clés demo_*. Les fiches ne peuvent donc pas être confondues avec des produits commerciaux actifs.

### Migrations appliquées au projet Supabase

Projet : `mevzxtxsctuxmogywwyw` (PostgreSQL 17.12, région `eu-west-1`).

Migrations distantes vérifiées :
- `20261213080835_demo_product_batch_import` — RPC transactionnelle d'import.
- `20261213081041_demo_product_import_private_executor` — exécuteur privilégié dans `private`, wrapper public invoker.
- `20261213081302_demo_product_import_sources` — allow-list CAD/Energical/MBB.
- `20261213081852_demo_product_import_mbb_urls` — validation du format des URL MBB.
- `20261213083703_demo_product_batch_cleanup` — nettoyage transactionnel par organisation/lot, idempotence, audit et protection des références métier.
- `20261213083704_public_storefront_product_metrics` — métriques de stock/commandes/achats sur la RPC publique, sans PII/coûts.
- `20261213083738_revoke_anon_sale_line_access` — révocation de tous les privilèges directs du rôle anon sur le ledger interne `sale_lines`.

Vérification SQL : wrapper public `pos_import_demo_products(jsonb)` SECURITY INVOKER, non exécutable par anon ; l'exécuteur privé revérifie `auth.uid()`, membership actif et rôle Owner/Admin. Les trois dernières migrations ont été appliquées via le projet Supabase et leurs versions distantes exactes ont été recopiées dans les noms de fichiers locaux.

## Séparation et protection des données

- SKU technique déterministe : DEMO-SCRAPE-<hash source URL>.
- Déduplication par URL source et SKU au niveau organisation.
- Aucune écriture dans les tables de vente, achat, commande, stock ou mouvements.
- Les produits sont inactifs et non publics ; le storefront public ne doit pas les retourner.
- Les images ne sont pas réhébergées. Les URLs sont des métadonnées de provenance et les photos affichées dans l'aperçu sont chargées directement depuis le domaine source.
- Nettoyage transactionnel implémenté : `pos_cleanup_demo_products(p_request)` supprime uniquement les produits démo importés correspondant à l'organisation + lot/IDs explicitement demandés. Il conserve les fiches référencées dans ventes, commandes web, achats, mouvements, inventaires, réservations, paniers et brouillons ; il vérifie aussi les soldes non nuls. Ne jamais supprimer manuellement par préfixe SKU.

## Exécution réelle — 13/12/2026

- Workflow GitHub Actions 49088105491 : CAD Algérie = 23 fiches découvertes, 23 parsées, 0 erreur ; Energical = 5 fiches parsées et importées ; MBB = échec réseau fetch failed / TLS/WAF, aucun contournement.
- Import distant via RPC Owner/Admin dans Plomberie (dc233370-8176-41cb-9b09-ff23a21bc8b0) : lot demo-import:20261213-cad-23-v1 (23 créés) et demo-import:20261213-energical-5-v1 (5 créés), 0 ignoré.
- Vérification distante : 28 produits DEMO-SCRAPE-*, tous is_demo=true, is_active=false, is_public=false, unit_price_minor=0, cost_price_minor=0, aucun mouvement de stock. POS n'a pas été modifiée.
- Les URL image sont uniquement des métadonnées de provenance. Aucun média n'est réhébergé ; les droits de réutilisation restent non confirmés.
- Les tests rollback-only demo_product_import.sql et public_storefront_metrics.sql ont été exécutés sans exception. Le test storefront vérifie available_stock=9, active_order_qty=4 et purchased_qty=5 (3 unités POS + 2 livrées), sans double comptage ni fuite de PII/coûts.
- La migration 20261213085201 permet la publication d'une boutique vide. Testé sur Plomberie : publication temporaire, présence dans l'annuaire et payload products=[] ; publication remise à false. Les deux boutiques réelles restent non publiées.
- État actuel : Plomberie = 28 fiches démo, 0 active, 0 publique ; POS = 0 fiche scraper démo. Chaque organisation a un magasin et une zone actifs.

## Travaux encore ouverts

1. MBB : confirmer les chemins réels des fiches et vérifier robots.txt/TLS depuis un réseau autorisé ; aucun contournement de WAF.
2. Confirmer les conditions d'utilisation et droits d'extraction/réutilisation des données et images auprès des trois sources.
3. Vérifier la CI du HEAD courant : typecheck, tests domaine/scraper, build production sans flag et build staging avec flag.
4. Étendre l'extraction CAD des références/dimensions de tableaux en variantes structurées ; ajouter déduplication marque/référence et validation humaine.
5. Ajouter/valider les tests d'intégration Edge Function/RPC : non authentifié, rôle interdit, cross-tenant, doublon, replay, rollback et protection FK.
6. Recette staging visuelle desktop/tablette/mobile avec VITE_ENABLE_DEMO_IMPORT=true : preview, sélection, import et cleanup par lot.
7. Maintenir les 28 produits démo inactifs/non publics jusqu'à validation commerciale et juridique ; ne pas activer les boutiques Plomberie ou POS automatiquement.
8. Ajouter des tests de régression UI des filtres disponibilité/catégorie et de la boutique vide sur mobile/tablette/desktop.

## Statut

**EN COURS.** Scrape CAD/Energical et import distant de 28 fiches vérifiés. Cleanup transactionnel et migrations métriques appliqués. Boutique vide techniquement publiable. MBB, droits de réutilisation, variantes structurées, tests Edge Function, recette UI multi-écrans et CI complète restent ouverts.

## Validation complémentaire — 13/12/2026

- Adaptateur MBB corrigé pour le catalogue mono-page : les fiches sont identifiées par leur référence fabricant et une ancre de provenance unique `#product-<REFERENCE>`. Le panneau, l'Edge Function et le RPC privé valident la correspondance entre l'ancre et `sourceId`.
- Migration additive `20261213110000_demo_product_import_mbb_homepage_anchor_urls` appliquée au projet distant. Les contrôles Owner/Admin, tenant, idempotence, transaction et isolation démo sont conservés.
- Tests rollback Supabase relancés avec succès : `demo_product_import.sql` et `public_storefront_metrics.sql`. Le second vérifie toujours stock disponible 9, commandes actives 4, achetés 5 et l'absence de fuite PII/coûts.
- Tests unitaires du parseur MBB et du rapport de marge ajoutés. Le rapport n'est plus calculé avec un coût d'achat estimé à 70 % du prix de vente : si le coût manque, la marge est affichée « Non calculable ».
- Dernier workflow scraper : CAD = 23 fiches, 0 erreur ; Energical = HTTP 403 ; MBB = `fetch failed` depuis GitHub Actions. Le runner a généré l'artefact CAD uniquement. Aucun contournement réseau.
- Le catalogue distant reste à 28 fiches scrapées (23 CAD + 5 Energical) dans Plomberie, toutes démo/inactives/non publiques/sans stock/prix commercial ; aucune donnée réelle n'a été modifiée. Le run CAD actuel redécouvre les mêmes 23 URLs et ne crée donc pas de nouveaux produits.
- La vitrine publique affiche déjà, par article, le stock disponible, les quantités en commandes actives et les quantités achetées. Le dashboard staff affiche stock, commandes en cours, fréquence POS/Web, achetés, CA HT et bénéfice/marge lorsque le coût d'achat est connu. La RPC publique est testée sans exposition des coûts ni données client.

### Blocages externes restant

1. Energical et MBB doivent être accessibles depuis un réseau autorisé ou via un export/API explicitement autorisé avant de relancer l'extraction live. Le code et les tests locaux du parseur ne remplacent pas cette autorisation.
2. Les droits de réutilisation des textes et surtout des images restent à confirmer. Les images ne sont pas réhébergées.
3. L'import en base d'un nouveau lot reste une action authentifiée Owner/Admin via Backoffice → Import produits démo. Le scraper ne détient aucun jeton utilisateur et ne peut pas contourner cette frontière.
4. La recette visuelle du panneau d'import et du storefront sur desktop/tablette/mobile reste à effectuer avec une session Owner/Admin de staging.

### État public et sécurité d'exposition — contrôle final

Les deux vitrines Plomberie et POS ont actuellement `public_storefront_enabled=true` et sont retournées par l'annuaire public. La lecture storefront de chacune renvoie néanmoins `products=[]` : aucun produit réel public. Les 28 produits scrapés restent `is_demo=true`, inactifs, non publics, sans prix/coût commercial ni stock. Aucun paramètre de publication n'a été changé pendant cette reprise.
L'Edge Function `import-demo-products` est déployée en version 4 avec `verify_jwt=true`. La migration privée MBB est enregistrée à distance en version `20261213110129`; le fichier local porte le préfixe `20261213110000`, écart d'horodatage documenté.
