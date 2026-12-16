import { defineConfig } from '@playwright/test';

/**
 * Configuration Playwright pour les recettes E2E navigateur du tenant de staging.
 *
 * Sécurité : les tests refusent de s'exécuter sans E2E_STAGING_MODE=1.
 * Voir tests/e2e/README.md et docs/POPULATE_STAGING_E2E_RUNBOOK.md.
 */
const stagingMode = process.env.E2E_STAGING_MODE === '1';

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:4173',
    locale: 'fr-FR',
    timezoneId: 'Africa/Algiers',
    trace: 'retain-on-failure',
  },
  metadata: {
    stagingMode,
    gate: stagingMode
      ? 'E2E_STAGING_MODE=1 : exécution autorisée (staging uniquement)'
      : 'E2E_STAGING_MODE absent : tous les tests E2E sont ignorés',
  },
});
