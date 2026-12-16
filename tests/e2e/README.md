# Recettes E2E navigateur — tenant de staging

Harnais Playwright exécutant la séquence d'acceptation décrite dans
[docs/POPULATE_STAGING_E2E_RUNBOOK.md](../../docs/POPULATE_STAGING_E2E_RUNBOOK.md).

## Sécurité

- `E2E_STAGING_MODE=1` est **obligatoire** : sans lui, tous les tests sont ignorés.
- La clé `E2E_SUPABASE_SERVICE_ROLE_KEY` ne vit **que** dans l'environnement du harnais
  (jamais dans le code, jamais dans le bundle, jamais commitée).
- Ne pointer **que** vers un projet Supabase de staging provisionné par
  `supabase/staging/provision_staging_tenant.sql`.

## Installation

```bash
npm install
npx playwright install chromium
```

## Configuration

Copier `tests/e2e/.env.example` (par exemple vers `.env.e2e`, non commité) puis renseigner :

| Variable | Rôle |
|---|---|
| `E2E_STAGING_MODE` | `1` — drapeau de sécurité obligatoire |
| `E2E_BASE_URL` | URL de base de l'app de staging (ex. `http://localhost:4173`) |
| `E2E_SUPABASE_URL` | URL du projet Supabase de staging |
| `E2E_SUPABASE_SERVICE_ROLE_KEY` | clé service_role **du projet de staging uniquement** |
| `E2E_STOREFRONT_SLUG` | slug de la boutique de recette (org `RECETTE E2E STAGING`) |
| `E2E_CUSTOMER_EMAIL` | compte client de recette |
| `E2E_OWNER_EMAIL` | compte Owner de recette |
| `E2E_ENABLE_POPULATE` | `1` pour autoriser génération + nettoyage du lot (étapes 2/3/8/9) |

## Exécution

```bash
# 1. Charger les variables puis lancer la suite
set -a; source .env.e2e; set +a
npx playwright test --config tests/e2e/playwright.config.ts

# Ordre conseillé (étapes du runbook) :
#   owner-populate.spec.ts       -> étapes 1-3 (visibilité ; génération si E2E_ENABLE_POPULATE=1)
#   storefront-demo-checkout.spec.ts -> étapes 4-7 (catalogue, commande démo COD, suivi)
#   owner-populate (nettoyage)   -> étapes 8-9
```

Le harnais ouvre les sessions de recette via des magic links admin (`auth.admin.generateLink`)
— aucun mot de passe n'est stocké, et les comptes sont dédiés au tenant de staging.

## Limites connues

- Le nettoyage joue un `window.confirm` ; le harnais l'accepte automatiquement (uniquement
  dans le tenant de staging).
- Les sélecteurs s'appuient sur les libellés français actuels de l'UI ; tout changement
  d'intitulé devra être répercuté ici.
- Aucun run n'est revendiqué tant qu'aucun projet de staging n'existe : c'est le verrou
  externe documenté dans le runbook.
