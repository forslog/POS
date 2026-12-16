import { expect, test, type Page } from '@playwright/test';
import { loadStagingConfig, stagingSessionUrl } from './helpers/staging';

/**
 * Recette E2E navigateur — parcours Owner (runbook étapes 1 à 3 et 8 à 9).
 *
 * Étapes 2/3 (génération + idempotence) et 8/9 (nettoyage) créent et suppriment des
 * données DANS LE TENANT DE STAGING UNIQUEMENT. Elles sont derrière E2E_ENABLE_POPULATE=1
 * pour éviter toute création involontaire ; le test de visibilité reste actif sans ce flag.
 */
const config = loadStagingConfig();
const populateEnabled = process.env.E2E_ENABLE_POPULATE === '1';

test.skip(!config, 'E2E désactivé : E2E_STAGING_MODE!=1 ou configuration staging absente.');

async function signInAsOwner(page: Page): Promise<void> {
  const cfg = config!;
  const appUrl = `${cfg.baseUrl.replace(/\/$/, '')}/`;
  const sessionUrl = await stagingSessionUrl(cfg, cfg.ownerEmail, appUrl);
  await page.goto(sessionUrl);
  await page.goto(appUrl);

  // Étape 1 du runbook : la session Owner de recette voit l'espace staff.
  await expect(page.getByRole('button', { name: /^Gestion$/ }).or(page.getByText('Back-Office'))).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Gestion$/ }).or(page.getByText('Back-Office')).first().click();

  // Onglet Populate (réservé Owner/Admin).
  await page.getByRole('button', { name: /^Populate · Démonstration$/ }).click();
  await expect(page.getByRole('button', { name: /Populate la base de démonstration/ })).toBeVisible({ timeout: 30_000 });
}

test.describe('Populate staging — génération, idempotence, nettoyage', () => {
  test('le panier Populate du tenant de recette est accessible', async ({ page }) => {
    await signInAsOwner(page);
  });

  test.describe.configure({ mode: 'serial' });

  test('génération du lot, idempotence, puis nettoyage', async ({ page }) => {
    test.skip(!populateEnabled, 'Génération/nettoyage désactivés : E2E_ENABLE_POPULATE!=1.');
    test.setTimeout(300_000);

    await signInAsOwner(page);

    // Étape 2 du runbook : génération d'un petit lot de démonstration.
    await page.getByRole('button', { name: /Populate la base de démonstration/ }).click();
    await expect(page.getByText('Génération transactionnelle…')).toBeVisible({ timeout: 10_000 });
    // Une carte de lot actif apparaît avec ses compteurs produits.
    await expect(page.getByText(/produits · \d+ fournisseurs/).first()).toBeVisible({ timeout: 120_000 });

    // Étape 3 du runbook : idempotence — regénérer ne crée pas un second lot.
    const countsBefore = await page.getByText(/produits · \d+ fournisseurs/).count();
    await page.getByRole('button', { name: /Populate la base de démonstration/ }).click();
    await expect(page.getByText(/produits · \d+ fournisseurs/)).toHaveCount(countsBefore, { timeout: 120_000 });

    // Étapes 8/9 du runbook : nettoyage du lot (dialogue de confirmation accepté).
    page.on('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: /^Nettoyer$/ }).first().click();
    await expect(page.getByRole('button', { name: /^Nettoyer$/ })).toHaveCount(0, { timeout: 180_000 });
  });
});
