# Import de produits de démonstration — plomberie

## Objectif et périmètre

Ajouter temporairement au catalogue d'une organisation des fiches de produits de plomberie issues de catalogues Internet consultables, afin de tester la recherche, les filtres, les fiches, les images autorisées et les parcours de gestion. L'outil est un module indépendant, activable explicitement et retirable sans migration du modèle métier.

Le catalogue importé est exclusivement plomberie / sanitaire : tubes et tuyaux (PVC, PPR, PER, multicouche, cuivre), raccords, coudes, tés, manchons, réductions, vannes, clapets, robinets, flexibles, évacuation, siphons, robinetterie, sanitaires, chauffe-eau, pompes et accessoires directement liés à l'eau. Aucun produit alimentaire, électronique, cosmétique ou catalogue généraliste.

## État réel audité le 13/12/2026

- Projet Supabase connecté : `mevzxtxsctuxmogywwyw` (PostgreSQL 17).
- Deux organisations présentes : `Plomberie` et `POS`.
- Six produits de démonstration préexistants : trois par organisation (robinetterie, raccords, évacuation). Ils ont `is_demo=true`, `metadata.demo=true`, SKU `DEMO-*`.
- Les six produits avaient `is_public=true`. Leur visibilité publique a été désactivée ; vérification SQL après modification : 3 produits démo dans chaque organisation, zéro produit démo publiquement visible. Aucun produit ni mouvement n'a été supprimé.
- `public.products` possède déjà `is_demo boolean not null default false` et `metadata jsonb`. Ne pas ajouter de colonne.
- Le RPC actuel `pos_create_product` exige magasin + dépôt + rôle membre et ne définit pas `is_demo` ; il n'est donc pas adapté tel quel à un import isolé sans création de ressources métier.
- Les tables de ventes, commandes, achats et stock référencent les produits par FK composite sans suppression en cascade. Le nettoyage doit vérifier toutes les références avant toute suppression physique.
- Le seeder historique `seed_demo_catalog` crée aussi magasin, dépôt, caisse, catégories et zone de livraison. Il est interdit pour ce chantier.

## Architecture isolée

- UI sous `src/dev/demo-product-import/`, import dynamique / lazy.
- Activation par `VITE_ENABLE_DEMO_PRODUCT_IMPORT=true` uniquement en développement ou staging ; flag absent par défaut. Le build production doit exclure le module.
- Le backend refuse explicitement l'import et le nettoyage en environnement production. Le contrôle serveur est obligatoire : le flag frontend n'est pas une frontière de sécurité.
- Fonctions Edge dédiées et RPC SQL dédiée, sans modifier `pos_create_product`, les RPC métier existantes ou les contrats du catalogue.
- Authentifier le JWT avec Supabase Auth puis vérifier côté serveur un membership actif Owner/Admin dans l'organisation cible. Vérification également dans la RPC ; pas de confiance dans `user_metadata`.
- Le service-role reste uniquement côté Edge Function ; aucun secret dans le navigateur.
- Boutons séparés : « Prévisualiser / importer » et « Supprimer le lot ». Afficher source, organisation, nombre détecté, importable, doublons, invalides et lot. Confirmation obligatoire avant écriture/suppression.
- Limite par lot (par défaut 50, maximum 100), pagination, délai entre requêtes, timeout, annulation et idempotence.

## Modèle de données et règles de sécurité

- Insérer uniquement dans `public.products`. Aucun magasin, dépôt, caisse, catégorie, marque, fournisseur, client, commande, vente ou utilisateur fictif.
- Marquage obligatoire : `is_demo=true`, `is_public=false`, SKU technique `DEMO-IMPORT-<source>-<id>`, et metadata `demo_import=true`, `demo_batch_id`, `source_name`, `source_url`, `source_license_status`, `imported_at`, `synthetic_price=true` si le prix est simulé.
- Les produits importés sont inactifs ou non publiés par défaut selon le parcours testé ; ils ne doivent jamais être visibles/commandables par le storefront client.
- Prix source absent : prix DZD de test synthétique, clairement étiqueté comme tel. Ne jamais présenter un prix synthétique comme un prix fabricant ou un tarif local vérifié. Montants en unités mineures entières.
- Ne jamais inventer un EAN/GTIN ou une référence fabricant. Garder la référence fabricant vide si elle n'est pas présente dans la source ; le SKU technique de démo ne doit pas être présenté comme une référence fabricant.
- Ne jamais écraser une fiche réelle, SKU, code-barres ou produit existant. Détecter les doublons au sein de l'organisation et les ignorer avec rapport.
- Pas de stock initial par défaut : cela évite de fabriquer des mouvements de ledger ou de dépendre d'un dépôt. Une option de stock de test ne sera ajoutée qu'avec un flux transactionnel dédié et une annulation auditée.
- Images : conserver URL source et attribution seulement. Ne pas télécharger, copier dans Storage ni réhéberger les images tant que les droits de réutilisation / conditions du site ne sont pas établis. Ne jamais associer une image générique à une référence précise.
- Respecter robots.txt, conditions d'utilisation, quotas et limites techniques ; pas de contournement anti-bot, de login ou de CAPTCHA. Les adaptateurs doivent être remplaçables et limiter les requêtes.

## Sources plomberie repérées

1. **CAD Algérie** — catalogue public de plomberie avec 23 fiches techniques, marques BORSAN, CONFORT et TDM BRASS ; le catalogue global annonce 128 fiches. Exemple documenté : tube multicouche CONFORT PEX-b / aluminium / PEX-b, Ø16/Ø20, PN10. Source : https://www.cad-dz.com/produits/plomberie/ et https://www.cad-dz.com/produits/plomberie/confort-tube-multicouche/. La page de candidature revendeur propose de contacter CAD pour convenir des gammes, références et conditions commerciales : https://www.cad-dz.com/devenir-revendeur/. Le droit de réutiliser en masse les données et surtout les images n'est pas établi ; commencer par un adaptateur de découverte limité aux fiches textuelles publiques, et demander une autorisation pour les images / exports structurés.
2. **MBB Algérie** — fabricant local de produits de plomberie, accessoires et sanitaire ; catalogue disponible sur https://www.mbb-dz.com/. Données et images à intégrer uniquement après vérification des conditions de réutilisation / accord du fabricant.
3. **Energical Algérie** — fabricant de produits sanitaires et plomberie, catalogue public : https://energical.dz/wp-content/uploads/2023/05/catalogue-sanitaire.pdf. Le PDF sert à identifier les gammes et références ; aucune extraction/republication des photos sans autorisation.

Aucune source généraliste (DummyJSON, Open Food Facts) n'est pertinente pour ce besoin et elles sont exclues.

## Import serveur et nettoyage

- Une RPC dédiée, exécutable uniquement par le service-role depuis l'Edge Function, valide à nouveau actor UID, membership actif Owner/Admin, organisation, taille du lot et forme des données. Elle insère de façon atomique, idempotente et scoped à l'organisation.
- La RPC ne doit pas appeler `seed_demo_catalog` ni créer d'autres entités.
- Nettoyage strict par `organization_id + demo_batch_id + is_demo=true + metadata.demo_import=true`. Ne jamais nettoyer par préfixe SKU seul.
- Avant suppression physique, vérifier les références dans `product_variants`, `product_barcodes`, `product_prices`, `product_images`, `purchase_order_lines`, `sale_lines`, `cart_lines`, `web_order_lines`, `stock_balances`, `stock_movements`, `stock_reservations` et `stock_count_lines`. Les FK actuelles sont NO ACTION.
- Si une fiche du lot est référencée, la conserver, la dépublier et la signaler comme « conservée — référence métier » ; ne jamais modifier ou supprimer les documents associés. Les produits non référencés peuvent être supprimés dans la même transaction après suppression ciblée des éventuelles données enfants non métier.
- La suppression d'un lot est idempotente, atomique et journalisée. Elle ne touche jamais les produits qui ne portent pas tous les marqueurs de démo attendus.

## Désinstallation

- Le module UI et les adaptateurs résident dans un seul dossier.
- L'intégration backoffice est conditionnelle et lazy.
- Les Edge Functions, RPC SQL et migrations propres au module sont isolées. Le script de retrait ne supprime que ces fonctions après nettoyage/contrôle des lots.
- Retirer le module ne supprime jamais automatiquement les produits importés ; le bouton de nettoyage doit rester disponible jusqu'à purge explicite des lots.
- Aucun changement de schéma métier requis.

## Tests et critères de clôture

- Tests unitaires : normalisation plomberie, mapping des dimensions/unités, prix synthétiques, provenance, licences, doublons, pagination, limites et erreurs réseau.
- Tests SQL transactionnels : import idempotent, refus d'un rôle non autorisé, isolation inter-organisation, rollback, suppression par lot, protection de chaque FK.
- Tests UI : aperçu, confirmation, progression, annulation, résumé, suppression et erreurs.
- Vérifier que `is_demo=true` implique toujours `is_public=false` pour les imports et que le storefront ne les retourne jamais.
- Build production sans flag : aucun bouton, module, appel fournisseur ou dépendance runtime importée.
- Lint, tests, build Web, Android, Windows et CI complète. Recette staging avant tout usage réel.
- Clôture uniquement après preuves de tests, CI verte et essai import/nettoyage sur un lot dédié.

## État

**EN COURS — audit GitHub/Supabase effectué, six produits démo existants rendus non publics et vérifiés. Aucun nouvel import Internet exécuté.** Les droits de réutilisation des images et les conditions d'extraction en masse restent à confirmer auprès des sources ; le code isolé, ses tests et son déploiement restent à réaliser.


## Progression d'implémentation — 13/12/2026

### Livré sur `main`
- `scripts/scrape-demo-products.mjs` : premier adaptateur de découverte CAD Algérie, sans dépendance npm supplémentaire.
- `scripts/scrape-demo-products.test.mjs` : tests de domaine autorisé, extraction JSON-LD, provenance et absence de données inventées.
- Commande `npm run demo:scrape -- --limit 25 --out demo-products.json`.
- Le collecteur vérifie HTTPS, domaine autorisé, redirections, taille HTML, `robots.txt`, délai minimal entre pages et limite de 100 fiches.
- Sortie JSON uniquement : aucun appel Supabase, aucune écriture de produit, aucun téléchargement d'image.
- Les prix, références fabricant, GTIN et images absents restent `null`. Les droits d'utilisation sont marqués `unverified`.
- Chaque fiche générée porte `isDemo=true`, `isPublic=false`, `initialStock=0`.

### Limites — chantier non terminé
- Le scraper n'a pas encore été exécuté sur CAD Algérie depuis un runner réseau ; le volume et la qualité réels des fiches ne sont donc pas confirmés.
- Aucun écran Demo n'est encore branché au Backoffice.
- Aucun endpoint Edge Function/RPC d'import ni de nettoyage par lot n'est encore livré.
- Aucun produit n'a été importé dans Supabase ; les six anciennes fiches de démonstration ne sont pas touchées.
- MBB et Energical restent des sources non activées, dans l'attente de règles de réutilisation des données et images.
- Le test local et les runs CI déclenchés par le commit doivent être vérifiés avant de considérer le collecteur validé.

### Exécution
```bash
npm run demo:scrape -- --limit 25 --delay-ms 1000 --out demo-products.json
npm test
```

Le fichier JSON est créé en mode exclusif (`wx`) : choisir un nouveau chemin ou déplacer le précédent pour éviter l'écrasement accidentel.


### Correction CI
- Le premier run CI `49084857651` a détecté une erreur de quoting dans le parseur des balises meta (`scripts/scrape-demo-products.mjs`, lignes 40–41). Le correctif est commité dans `29fbb064b3691b80caaca3dd57fd5eb8ab9ba267`.
- Le run CI du commit correctif est en attente au moment de cette note ; ne pas déclarer le parseur validé avant sa conclusion.
