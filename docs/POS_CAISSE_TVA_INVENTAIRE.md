# POS — Spécification fonctionnelle caisse, fiscalité et stock

Date : 12 décembre 2026
Branche : main
Statut : exigences acceptées, implémentation progressive. Aucune fonction ne doit être déclarée opérationnelle avant persistance transactionnelle et tests.

## 1. Fiscalité / TVA

Ordre de priorité strict : taux article explicite, taux catégorie, taux global organisation, puis compatibilité historique. Un taux hérité (NULL) doit être distinct d'une exemption explicite (0). Stockage en points de base (1900 = 19 %), bornes validées, isolation par organisation. Chaque ligne de vente fige le taux effectif et sa provenance dans tax_rate_snapshot et metadata. Modifier le paramétrage ne recalcule jamais les ventes historiques.

La caisse affiche sous-total, remise, détail TVA par taux et total TTC. Le backend recalcule les taxes depuis les données persistées ; aucune valeur fiscale du navigateur n'est fiable. Le code SQL actuel calcule une taxe incluse dans le prix et garde le total égal au montant de ligne moins remise. Ne pas changer cette convention sans décision explicite HT/TTC.

## 2. Caisse / scanner

- Desktop : catalogue/recherche et lignes panier à gauche ; ticket détaillé et paiement à droite.
- Total à payer avec typographie dominante, montants DZD tabulaires.
- Mobile : disposition empilée et accès au ticket sans perte de contexte.
- Champ scanner clavier HID toujours prêt tant que la caisse est ouverte ; focus restauré après ajout, quantité, suppression, dialogue et paiement.
- Normaliser Enter/Tab, éviter double ajout ; anti-doublon caméra ; flux caméra stable pendant les mises à jour panier.
- QR : décoder puis résoudre uniquement SKU, code-barres, identifiant produit ou URL interne reconnue. Ne jamais exécuter le contenu d'un QR.
- Scan inconnu/ambigu : message visible, aucun article ajouté.

## 3. Navigation responsive

- Mobile : barre basse.
- Tablette et desktop : navigation latérale de type drawer.
- Conserver les contrôles d'accès par rôle ; aucun onglet masqué ne doit être accessible par changement d'état.

## 4. À propos

Afficher l'identité éditeur : Ramzi — FORSLOG LTD. Coordonnées (adresse, téléphone, email, site) depuis paramètres explicites de l'éditeur ou absentes. Ne pas réutiliser les coordonnées du magasin. Version, build, commit et licences tierces consultables.

## 5. Inventaire et clôture annuelle

- Session d'inventaire persistante par organisation, magasin et dépôt, avec période, statut, initiateur et périmètre.
- Photographie du stock théorique au démarrage, comptages physiques, saisie/import, écarts calculés côté serveur.
- Validation avec autorisation dédiée, motif obligatoire et audit.
- Génération atomique des mouvements d'ajustement et verrouillage de la session clôturée.
- Reprise après interruption sans perte ni double comptage ; validation idempotente.
- Inventaire annuel : clôture de période, snapshot quantités/valorisation selon méthode de coût approuvée, export et rapprochement. Ne pas appeler cela clôture comptable avant validation des règles de valorisation/comptabilité.
- Mouvements validés immuables ; corrections par mouvements compensatoires.

## 6. Alertes de stock et WhatsApp

- Seuil minimum et seuil de réapprovisionnement par article et dépôt.
- Disponible calculé depuis soldes/réservations persistés, jamais depuis un panier React.
- Alertes in-app dédupliquées, état ouvert/résolu, horodatage et seuil déclencheur.
- WhatsApp facultatif et administrateur : destinataire, modèle, activation, consentement et fournisseur/API configurés côté serveur. Aucun token dans le bundle frontend.
- Envoi asynchrone via outbox, idempotence, retry/backoff, journal et état d'échec ; ne bloque jamais vente ou mouvement de stock.
- Ne pas prétendre qu'un message est envoyé sans accusé fournisseur.

## 7. Sécurité, qualité et critères de sortie

- Mutations atomiques PostgreSQL/Supabase, RLS/RBAC, scope organisation/magasin/dépôt, audit et idempotence.
- Aucun état React/localStorage comme source de vérité.
- Tests unitaires : priorité fiscale, exemption, arrondis, prix TTC/HT, scans inconnus/dupliqués, focus, seuils, écarts, double validation et reprise.
- Tests d'intégration : vente concurrente, stock insuffisant, coupure réseau, redémarrage, rejeu idempotent, RLS inter-organisations, outbox WhatsApp.
- CI verte ne vaut pas recette matérielle : tester scanner HID et caméra sur desktop/Android réels.
- Modules non persistés cachés ou explicitement lecture seule ; aucune mutation de stock sans transaction backend.

## 8. Caisse multi-paniers et tickets simultanés

- Disposition de référence : liste des paniers/tickets à gauche, catalogue et scan au centre, ticket actif et encaissement à droite ; montant à payer très visible.
- Sections distinctes : en cours, suspendus, payés. Switch entre paniers sans mélange d'articles, client, remise ou paramètres de paiement. Suspension ne constitue jamais une vente ; seul le commit serveur marque un ticket payé.
- Les brouillons doivent être persistés côté serveur et scopés organisation/magasin/caisse/appareil, avec RLS, version/concurrence, audit et idempotence. Les ventes payées restent immuables et liées au ledger.
- Responsive : 3 zones en desktop/tablette paysage ; drawer/onglet en portrait/mobile. Focus scanner conservé après les opérations de panier.
- Détail des exigences et tests dans `docs/REMAINING_WORK.md`.
