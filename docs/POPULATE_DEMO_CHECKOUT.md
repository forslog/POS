# Checkout de démonstration Populate

## Objectif et périmètre

Le checkout de démonstration permet de tester le parcours e-commerce avec les produits créés par Populate sans autoriser ces produits dans le checkout public normal.

Le mode est **désactivé par défaut** au niveau organisation. Il est activable/désactivable par Owner ou Admin depuis Backoffice → Publication e-commerce → Checkout de démonstration. La boutique doit être publiée et disposer d'au moins un lot Populate actif contenant des produits publics.

Le flux est limité au paiement à la livraison (COD) en mode test. Aucun prestataire de paiement ni paiement réel n'est appelé.

## Contrôles serveur

- `public.pos_set_demo_checkout_enabled(organization_id, enabled)` contrôle le rôle Owner/Admin, l'état de publication et l'existence d'un lot actif avec des produits publics.
- `public.pos_create_demo_web_order(p_request)` exige un utilisateur authentifié, une organisation active, une boutique active, un lot actif rattaché à cette boutique et un checkout démo explicitement activé.
- Toutes les lignes du panier doivent référencer des produits `is_demo=true` du même `demo_population_batch_id`. Le mélange réel/démo ou multi-lot est refusé.
- Le RPC standard `pos_create_web_order` continue de refuser les produits démo. Les triggers de garde appliquent la même séparation même si le client tente d'appeler directement l'ancienne RPC.
- Les prix, la TVA, le stock disponible, la zone de livraison et les frais restent calculés/validés par la fonction serveur existante. Les données de prix envoyées par le navigateur ne sont pas utilisées.
- La clé d'idempotence est préfixée par lot. Le jeton privé de suivi garde le même contrôle et n'est conservé qu'en empreinte côté serveur.

## Isolation client et données

Le RPC crée une identité client synthétique déterministe pour chaque combinaison utilisateur/lot/clé d'idempotence. Il ne réutilise ni ne modifie la fiche CRM réelle liée à l'identité Google du client. La commande, le client temporaire, les lignes, les événements de suivi, les mouvements de stock, les reçus de mutation et les écritures d'audit sont marqués `is_demo=true` et `demo_population_batch_id`.

Les identifiants de commande, client, mouvements et soldes affectés sont ajoutés au registre du lot. Les mouvements append-only ne sont jamais modifiés ou supprimés. Le nettoyage supprime les commandes et clients temporaires non utilisés, archive les produits, compense le stock et conserve les écritures immuables ainsi que leurs références privées.

Une commande qui a fait l'objet d'une collecte COD, d'un retour, d'une transition de statut/livraison ou d'une autre activité métier reste protégée par les gardes du nettoyage. La seule trace initiale `order_placed` générée à la création ne bloque pas le nettoyage.

## Frontend

- Le storefront récupère le flag d'organisation et le marqueur de lot dans `pos_get_public_storefront`.
- Un panier mélangeant produits réels et démo est refusé avant l'appel RPC.
- Un panier de produits démo de plusieurs lots est refusé.
- Les paniers réels continuent d'utiliser `pos_create_web_order`.
- Les paniers démo utilisent `pos_create_demo_web_order` uniquement si le mode est activé.
- Les erreurs de mode désactivé ou de lot inactif sont présentées avec un message explicite.

## Tests

Le test transactionnel `supabase/tests/populate_demo_checkout.sql` vérifie :

1. Génération d'un lot Populate.
2. Activation Owner/Admin du checkout démo.
3. Création d'une commande COD de démonstration.
4. Isolation du client temporaire (aucune modification du client réel).
5. Marquage de la commande, des lignes, du client et du mouvement de stock.
6. Références de ledger et mise à jour des identifiants du lot.
7. Refus du produit démo par le checkout public standard.
8. Refus d'une nouvelle commande après désactivation du mode démo.
9. Nettoyage complet, compensation du stock et conservation des mouvements append-only.

Le script s'exécute dans une transaction terminée par `ROLLBACK`. Il n'ajoute aucun enregistrement de recette durable.

## Activation pour une recette

1. Se connecter avec un compte Owner/Admin.
2. Vérifier qu'un lot Populate actif contient des produits publics et que la boutique est publiée.
3. Backoffice → Publication e-commerce → Activer le checkout test.
4. Ouvrir le storefront, se connecter avec un compte client de test, commander uniquement des produits d'un seul lot.
5. Vérifier la commande dans Backoffice et le mouvement de stock.
6. Nettoyer le lot depuis Populate après la recette, si aucune transition métier ni collecte COD n'a été effectuée.
7. Désactiver le checkout test après la recette.

Ne pas activer ce mode sur une boutique destinée à recevoir de vraies commandes. Il est réservé à une boutique de recette non annoncée publiquement.
