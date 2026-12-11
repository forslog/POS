# Décisions d'architecture & questions ouvertes (`docs/DECISIONS.md`)

## Décisions actées (11 décembre 2026)
- **ADR-001 — Devise et unités monétaires** : Tous les montants sont stockés en entiers mineurs (centimes de DZD, `1 DZD = 100 centimes` ou affichage formaté en DZD entier pour lisibilité) sans nombres à virgule flottante.
- **ADR-002 — Immutabilité des ventes finalisées** : Aucun rôle (`Owner`, `Admin`, `Gérant`, `Vendeur`) ne peut modifier ni supprimer une vente finalisée. Toute correction passe par un document de retour / remboursement compensatoire lié à la vente d'origine.
- **ADR-003 — Séparation des statuts e-commerce** : Chaque commande web sépare explicitement `order_status`, `delivery_status` et `payment_status` (jamais `paid` avant confirmation d'encaissement COD).
- **ADR-004 — Authentification & Données** : Firebase Auth pour l'identité (`sub` UID en texte, custom claim `role: 'authenticated'`), Supabase PostgreSQL + Storage + Realtime pour les données cloud. Aucune clé `service_role` ou clé privée Admin SDK côté client.
- **ADR-005 — Langues** : Français par défaut, support Arabe RTL (`dir="rtl"`) et Anglais.
- **ADR-006 — Panel Admin Firebase & Supabase** : Configuration des identifiants publics de projet (Firebase `projectId`, `authDomain`, `appId`, fournisseurs Auth ; Supabase `url`, `projectRef`, `storageBucket`, paramètres Realtime/Outbox) persistée via l'API serveur `/api/integrations/*`, avec vérification d'état des secrets serveur via `process.env` sans exposer ni saisir de clé `service_role` dans le navigateur.
