# Demo Product Import — chantier isolé

## Objectif

Fournir un outil temporaire de remplissage du catalogue avec des fiches produits provenant de sources Internet autorisées, afin de tester le catalogue, la recherche, les images, les filtres, la caisse et les parcours de stock. L'outil doit être supprimable sans refonte ni migration du cœur POS.

## Décisions de conception

- Module autonome sous `src/dev/demo-product-import/`, chargé paresseusement et compilé/activé uniquement lorsque le flag de build `VITE_ENABLE_DEMO_PRODUCT_IMPORT` est explicitement activé. Valeur par défaut : désactivé.
- Bouton explicite « Charger des produits de démonstration » et action distincte « Supprimer les produits de démonstration ». Confirmation obligatoire avant import et avant suppression ; afficher le nombre et le lot ciblé.
- Fonctionnement limité aux environnements de développement / staging. Le serveur doit refuser l'opération en production même si le frontend est manipulé. Aucun secret service-role dans le navigateur.
- Aucun établissement, magasin, dépôt, caisse, catégorie, fournisseur, client, commande ou utilisateur fictif créé. Import des seules lignes `products` et, si nécessaire pour les tests POS, des mouvements initiaux strictement identifiés comme démo.
- Aucun nouveau champ ni aucune nouvelle table métier. Utiliser `products.metadata` (JSONB déjà existant) pour marquer chaque fiche avec `demo_import=true`, `demo_batch_id`, `source_name`, `source_url`, `source_license` et `imported_at`. Le SKU reçoit également un préfixe technique non ambigu `DEMO-IMPORT-`, sans être l'unique critère de suppression.
- Ne jamais utiliser `seed_demo_catalog` / `seed-demo-data` pour ce besoin : l'implémentation existante crée aussi magasin, dépôt, caisse, catégories et zone de livraison, ce qui est hors périmètre.
- Toutes les écritures et suppressions passent par une fonction serveur dédiée, authentifiée, vérifiant côté serveur un membership actif Owner/Admin sur l'organisation cible. Scoping strict par `organization_id`, validation des champs, limite de volume, idempotence par lot et transaction atomique.
- Les produits de démonstration restent `is_public=false` afin de ne jamais apparaître dans une boutique publique ni être commandables par de vrais clients. Ils sont clairement signalés « DÉMO » dans l'interface.
- L'import ne doit pas écraser un SKU, un code-barres ou une fiche existante. Les doublons sont ignorés et comptabilisés dans le résultat.
- Le nettoyage cible exclusivement `metadata.demo_import=true` et le `demo_batch_id` de l'organisation courante. Il doit refuser de supprimer un produit démo déjà référencé par une vente, une commande, un retour ou un autre document métier immuable ; ces cas sont signalés et conservés. Les mouvements initiaux associés sont supprimés uniquement si le schéma et les contraintes le permettent sans casser le ledger ; sinon utiliser une opération d'annulation dédiée et auditée.
- Pas de scraping HTML agressif ni de contournement anti-bot. Utiliser des API publiques/documentées, respecter les licences, User-Agent, quotas et conditions d'utilisation.

## Sources de données

Le module doit isoler les fournisseurs derrière des adaptateurs pour pouvoir les remplacer sans modifier le POS.

1. **DummyJSON** — catalogue général de démonstration multi-catégories, avec nom, description, marque, prix indicatif et images. Les produits sont fictifs : parfaits pour les tests UI/CRUD, mais ne doivent jamais être présentés comme des références commerciales réelles. Pagination et limite de volume obligatoires. Documentation : https://dummyjson.com/docs/products
2. **Open Food Facts** — données de produits alimentaires réels (nom, marque, code-barres, catégories et photos) via API officielle. La source ne garantit pas un prix de vente ; le prix DZD utilisé pour les scénarios POS doit donc être explicitement synthétique et marqué comme tel. Respecter l'ODbL pour la base, la licence des contenus et CC BY-SA pour les images, l'attribution, le User-Agent applicatif personnalisé et les limites d'appels. Ne pas mélanger ses données avec une base propriétaire incompatible avec le partage à l'identique. Documentation : https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/

Le sélecteur de source doit expliquer clairement « catalogue fictif multi-catégories » vs « produits alimentaires réels ». Aucune source de boutique commerciale ne sera aspirée sans vérifier ses conditions de réutilisation.

## Mapping et garde-fous métier

- Convertir les prix en unités mineures entières DZD ; ne jamais stocker de flottants financiers. Tout prix calculé pour les tests est marqué comme synthétique.
- Quantité initiale de démonstration configurable, avec valeur par défaut prudente ; mouvement de stock initial atomique et source `demo_import`.
- Catégorie conservée comme texte ou catégorie existante uniquement : ne pas créer de catégories métier automatiquement.
- Image URL conservée comme référence distante avec source/licence ; ne pas copier les images dans Storage sans validation des droits et du quota.
- Barcode/SKU normalisés et validés ; pas de faux EAN présentés comme vrais.
- `is_public=false`, pas de publication automatique, pas de commande ni de vente créée par le seeder.
- Aperçu du nombre de produits trouvés, importables, doublons et invalides avant écriture.

## Désinstallation

- Le module UI et ses adaptateurs résident dans un seul dossier indépendant.
- Une seule intégration conditionnelle/lazy dans le backoffice ; aucune dépendance du domaine, de la caisse, du catalogue ou du démarrage de l'application.
- Les fonctions serveur et leur migration sont isolées avec un script SQL de désinstallation explicite (`DROP FUNCTION` ciblé), après nettoyage des lots et vérification des dépendances.
- Supprimer le dossier UI, le flag de build, l'Edge Function, les fonctions SQL dédiées et les tests du module suffit à retirer le code. Aucune migration de table ni modification des contrats POS n'est requise.
- La désinstallation du code ne doit jamais supprimer silencieusement les produits démo déjà importés ; le bouton de nettoyage reste disponible jusqu'à ce que les lots soient vidés.

## Tests et critères de clôture

- Tests unitaires du mapping, normalisation, prix en unités mineures, attribution de source, limites, doublons, pagination et erreurs réseau.
- Tests d'intégration SQL transactionnels : import idempotent, scoping organisation, refus rôle non autorisé, rollback sur erreur, suppression du seul lot sélectionné, protection des produits liés à des documents immuables.
- Tests UI : confirmation, progression, annulation, résumé import, nettoyage, erreurs et affichage du marqueur DÉMO.
- Vérifier que les produits démo n'apparaissent jamais dans le storefront public, et que les vrais produits ne sont jamais affectés par le nettoyage.
- Vérifier le build production avec le flag absent : aucun bouton, aucun import dynamique, aucune requête externe ni dépendance runtime ajoutée.
- Exécuter lint, tests, build Web, Android et Windows/CI. Tester d'abord sur staging, jamais sur les données de production.
- Ne déclarer le chantier terminé qu'après preuve des tests, CI et contrôle du nettoyage sur un lot dédié.

## État initial

**À FAIRE — spécification créée, aucune importation exécutée, aucune donnée métier modifiée.** Le schéma existant possède déjà `products.metadata` JSONB et le POS utilise des RPC transactionnelles de création de produit ; les contrats exacts de suppression et les références FK doivent être audités avant toute implémentation.
