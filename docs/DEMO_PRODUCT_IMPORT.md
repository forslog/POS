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

Projet : mevzxtxsctuxmogywwyw.

- 20261213010000_demo_product_batch_import — RPC transactionnelle d'import.
- 20261213011000_demo_product_import_private_executor — exécuteur privilégié déplacé dans private, wrapper public invoker.
- 20261213012000_demo_product_import_sources — allow-list CAD/Energical/MBB.

Vérification SQL effectuée : wrapper public SECURITY INVOKER, exécutable par authenticated, non exécutable par anon. L'exécuteur privé est accessible uniquement aux utilisateurs authentifiés et revérifie le rôle dans le corps. L'Advisor de sécurité retrouve 37 fonctions SECURITY DEFINER publiques authentifiées (état antérieur : 37) et ne signale pas cette nouvelle RPC publique comme SECURITY DEFINER.

## Séparation et protection des données

- SKU technique déterministe : DEMO-SCRAPE-<hash source URL>.
- Déduplication par URL source et SKU au niveau organisation.
- Aucune écriture dans les tables de vente, achat, commande, stock ou mouvements.
- Les produits sont inactifs et non publics ; le storefront public ne doit pas les retourner.
- Les images ne sont pas réhébergées. Les URLs sont des métadonnées de provenance et les photos affichées dans l'aperçu sont chargées directement depuis le domaine source.
- Aucun nettoyage de lot n'est encore implémenté. Ne pas supprimer manuellement par préfixe SKU. Le futur nettoyage devra vérifier toutes les FK et conserver toute fiche référencée par une donnée métier.

## Travaux encore ouverts

1. Exécuter le scraper depuis un runner réseau pour CAD et Energical ; vérifier le nombre de fiches, les liens, la pagination, les caractéristiques et les données extraites.
2. Confirmer le chemin réel des fiches MBB et vérifier son robots.txt avant de valider l'adaptateur MBB.
3. Confirmer les conditions d'utilisation et les droits d'extraction/réutilisation des données et images auprès des trois sources.
4. Vérifier la CI après les derniers commits : typecheck, tests scraper, build production sans flag, build staging avec flag.
5. Ajouter un nettoyage transactionnel par organisation + lot + is_demo=true, qui refuse ou conserve les produits référencés dans les ventes, commandes, achats, paniers, mouvements et inventaires.
6. Ajouter les tests d'intégration de l'Edge Function/RPC : non authentifié, rôle interdit, cross-tenant, doublon, replay, rollback et protection FK.
7. Recette staging avec un lot réel avant de considérer le chantier terminé.

## Statut

**EN COURS.** Le scraper multi-source, l'aperçu Backoffice et l'import sécurisé ont été ajoutés. Les migrations sont appliquées et l'Edge Function est active. Aucun nouveau produit n'a encore été importé et aucun scrape réseau réel n'a été exécuté depuis ce runner. Le nettoyage par lot et la recette complète restent à faire.
