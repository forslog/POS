# Populate — traçabilité et nettoyage des données de démonstration

## Règle de données

Chaque enregistrement métier créé par le RPC Populate porte désormais :

- `is_demo = true`
- `demo_population_batch_id = <UUID du lot>`

Les deux champs sont ajoutés aux entités générées et aux lignes dépendantes : catégories, marques, produits, clients, fournisseurs, commandes fournisseurs, lignes d'achat, réceptions, commandes e-commerce, lignes de commande, soldes de stock, mouvements, réservations, transferts, événements de suivi, historique de statut, journaux d'audit et reçus d'idempotence.

Les tables conservent `is_demo = false` par défaut pour les données normales. Un index partiel par organisation et lot facilite les recherches et le nettoyage.

## Attribution automatique

Le RPC Populate définit un contexte transactionnel local contenant l'organisation et l'UUID du lot. Le trigger `private.stamp_populate_demo_row()` marque les INSERT exécutés sous le contexte privilégié, y compris les lignes créées par les triggers SQL secondaires.

Le contexte est réinitialisé avant le retour du RPC. Une erreur SQL annule toute la transaction et donc les enregistrements ainsi que le contexte.

## Nettoyage

Le registre `public.demo_population_batches` reste la source de vérité des lots et de leurs identifiants. Les RPC existants permettent de lister les lots et de nettoyer un lot précis :

- `public.pos_list_demo_populations(organization_id)`
- `public.pos_cleanup_demo_population({ organization_id, batch_id, idempotency_key })`

Le nettoyage s'appuie maintenant sur `is_demo` et `demo_population_batch_id` pour les produits, clients, fournisseurs, catégories et commandes. Les enregistrements encore référencés par des opérations métier non démo restent protégés. Les commandes de démonstration supprimables sont retirées ; les produits sont archivés et dépubliés ; les commandes fournisseurs, réceptions et écritures de stock append-only sont conservées comme historique.

## Historique append-only

Les lignes historiques déjà présentes dans `stock_movements` et `audit_logs` ne sont pas réécrites pour leur ajouter le flag : leurs triggers append-only interdisent toute modification. Une table privée `private.demo_population_ledger_refs` conserve donc une association explicite entre chaque écriture immuable et son lot. Elle est alimentée par trigger pour les nouvelles écritures et backfillée à partir de `source_type/source_id` et `entity_type/entity_id` pour les anciens lots. Les écritures append-only restent intactes, mais sont retrouvables sans ambiguïté par UUID de lot.

## Vérification

Le test d'intégration `supabase/tests/populate_demo_data.sql` vérifie le marquage du lot et de ses lignes dépendantes, l'idempotence, la visibilité du catalogue, les gardes d'accès et le nettoyage. Il s'exécute dans une transaction annulée afin de ne pas conserver de données de test.
