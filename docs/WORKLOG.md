# Worklog — Maison Selsebil

## État des chantiers
- **Terminé** : Assets visuels (hero aquarelle, photos studio produits, état vide atelier) + icônes PWA (`icon.svg`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`)
- **Terminé** : Domaine pur (`src/domain/types.ts`, `rules.ts`, `reports.ts`, `i18n.ts`, `seed.ts`) et tests unitaires (`src/domain/rules.test.ts`)
- **Terminé** : Schéma PostgreSQL/Supabase cible avec RLS et triggers d'immutabilité (`supabase/migrations/0001_initial_schema.sql`)
- **Terminé** : Serveur Express (`server.ts`) avec routes `/api/integrations/*` (Firebase Auth & Supabase), garde SSRF/RBAC et relais idempotent Outbox `/api/sync/push`
- **Terminé** : Interfaces dédiées par rôle (Boutique COD, Suivi & Espace Client, POS Caisse + Scanner caméra/EAN + Ticket 80 mm + Ticket Z, Back-Office Catalogue/Fournisseurs/Rapports CSV/JSON + Panel Admin Firebase/Supabase, Espace Livreur + Signature `<canvas>`)
- **Terminé** : Support PWA installable & notification de mise à jour (`vite-plugin-pwa`, Workbox, `PWAInstallButton`)
- **Terminé** : Pipelines CI/CD GitHub Actions (`ci.yml`, `pages.yml` pour GitHub Pages sur Actions, `release.yml` pour Web, Windows `.exe`, Android `.apk` et GitHub Releases versionnées)
- **Terminé** : `README.md` racine et Cahier des charges final (`docs/CAHIER_DES_CHARGES_FINAL.md`)

## Prochaine action pour la mise en production
- Activer **GitHub Pages → Source: GitHub Actions** dans les paramètres du dépôt, configurer `.env` et les secrets GitHub (`ANDROID_KEYSTORE_*`, `WINDOWS_CSC_*`), puis pousser sur `main` ou créer un tag `v1.0.0`.
