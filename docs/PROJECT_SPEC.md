# Spécification Produit & Décisions — Maison Selsebil (POS, E-Commerce & Gestion)

Ce répertoire implémente les règles métier, modèles, machines à états, permissions RBAC, intégration Firebase Auth / Supabase et invariants issus du cahier des charges (`POS_MultiPoste_Rust_Cahier_des_Charges_IA`).

## Espaces unifiés
1. **Boutique publique (E-Commerce)** : Catalogue plomberie & quincaillerie, recherche, filtres, panier persistant, checkout Paiement à la livraison (COD) et Retrait magasin, calcul tarifaire par wilaya/commune.
2. **Suivi commande & Espace client** : Accès par jeton aléatoire non devinable (`tracking_token`), profil client, adresses, historique des commandes, demandes de retour.
3. **POS Caisse** : Sessions d'ouverture/clôture de caisse, vente rapide tactile/clavier, remises plafonnées par rôle, paiements, tickets, **immutabilité absolue des ventes finalisées**.
4. **Back-Office Gestion** : Tableau de bord, catalogue & journal de stock append-only, commandes & livraison, retours & remboursements compensatoires, équipe/quotas, console Outbox & Sync, **Panel Admin Firebase Auth & Supabase**.
5. **Espace Livreur** : Tournée affectée uniquement, progression des états logistiques, preuve de livraison, encaissement COD idempotent et rapprochement caisse magasin.

## Note d'adaptation environnement
L'environnement d'exécution du sandbox AI Studio étant Node.js / Vite / React / TypeScript (sans chaîne de compilation `cargo`/`rustc` ni base PostgreSQL locale installée), l'architecture hexagonale (domaine pur découplé de l'UI, cas d'usage, protocole Outbox/Idempotence, schémas SQL Supabase/RLS, API proxy Express) est fidèlement implémentée en TypeScript strict avec tests unitaires `node:test`, accompagnée du schéma SQL cible PostgreSQL/Supabase (`supabase/migrations/0001_initial_schema.sql`).
