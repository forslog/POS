# Spécification Produit & Décisions — POS universel

Ce répertoire implémente les règles métier, modèles, machines à états, permissions RBAC, intégration Supabase Auth / PostgreSQL et invariants issus du cahier des charges (`POS_MultiPoste_Rust_Cahier_des_Charges_IA`).

## Principe de neutralité métier\nLe cœur applicatif ne dépend d'aucun secteur (plomberie, alimentation, habillement, pharmacie, etc.). Le type d'activité, les catégories, unités, taxes, attributs produit, parcours et modules sont des données de configuration propres à l'organisation. Changer l'activité ne doit pas laisser d'ancien nom de secteur, de catalogue, de texte, d'image, de filtre ou de règle métier dans l'interface ou les données de démonstration. Les connecteurs sectoriels éventuels sont des modules facultatifs isolés, désactivés par défaut.\n\n## Espaces unifiés
1. **Boutique publique (E-Commerce)** : Catalogue configurable par organisation : familles, catégories, unités, variantes, prix, taxes, images et disponibilité ; recherche, filtres, panier persistant, paiement à la livraison (COD) et retrait magasin selon activation.
2. **Suivi commande & Espace client** : Accès par jeton aléatoire non devinable (`tracking_token`), profil client, adresses, historique des commandes, demandes de retour.
3. **POS Caisse** : écran tactile/clavier configurable, sessions d'ouverture/clôture, vente rapide, remises plafonnées par rôle, paiements, tickets, **immutabilité absolue des ventes finalisées**.
4. **Back-Office Gestion** : Tableau de bord, catalogue & journal de stock append-only, commandes & livraison, retours & remboursements compensatoires, équipe/quotas, console Outbox & Sync, **Panel Admin Supabase**.
5. **Espace Livreur** : Tournée affectée uniquement, progression des états logistiques, preuve de livraison, encaissement COD idempotent et rapprochement caisse magasin.

## Note d'adaptation environnement
L'environnement d'exécution du sandbox AI Studio étant Node.js / Vite / React / TypeScript (sans chaîne de compilation `cargo`/`rustc` ni base PostgreSQL locale installée), l'architecture hexagonale (domaine pur découplé de l'UI, cas d'usage, protocole Outbox/Idempotence, schémas SQL Supabase/RLS, API proxy Express) est fidèlement implémentée en TypeScript strict avec tests unitaires `node:test`, accompagnée du schéma SQL cible PostgreSQL/Supabase (`supabase/migrations/0001_initial_schema.sql`).
