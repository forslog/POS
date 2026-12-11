# Worklog — Maison Selsebil

## État des chantiers
- **Terminé** : Assets visuels (hero aquarelle, photos studio produits, état vide atelier)
- **Terminé** : Domaine pur (`src/domain/types.ts`, `rules.ts`, `i18n.ts`, `seed.ts`) et tests unitaires (`src/domain/rules.test.ts`)
- **Terminé** : Schéma PostgreSQL/Supabase cible avec RLS et triggers d'immutabilité (`supabase/migrations/0001_initial_schema.sql`)
- **Terminé** : Serveur Express (`server.ts`) avec routes `/api/integrations/*` (Firebase Auth & Supabase)
- **Terminé** : Interfaces unifiées (Boutique COD, Suivi & Espace Client, POS Caisse, Back-Office + Panel Admin Firebase/Supabase, Espace Livreur)
- **Terminé** : Pipelines CI/CD GitHub Actions (`ci.yml`, `release.yml`) pour Web/Pages, Windows `.exe`, Android `.apk` et GitHub Releases versionnées
- **Terminé** : Cahier des charges final (`docs/CAHIER_DES_CHARGES_FINAL.md`)

## Prochaine action pour la mise en production
- Configurer les variables d'environnement serveur (`.env`) et les secrets GitHub Actions (`ANDROID_KEYSTORE_*`, `WINDOWS_CSC_*`), puis pousser un tag `v1.0.0` pour déclencher la première GitHub Release multiplateforme.
