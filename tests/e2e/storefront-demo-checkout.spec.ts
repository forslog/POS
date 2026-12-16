import { expect, test } from '@playwright/test';
import { loadStagingConfig, stagingSessionUrl, storefrontUrl } from './helpers/staging';

/**
 * Recette E2E navigateur — parcours client du storefront (runbook étapes 4 à 7).
 *
 * Prérequis : tenant de staging provisionné (supabase/staging/provision_staging_tenant.sql)
 * ET un lot Populate actif généré au préalable (owner-populate.spec.ts, étapes 2 et 3 du runbook).
 */
const config = loadStagingConfig();

test.skip(!config, 'E2E désactivé : E2E_STAGING_MODE!=1 ou configuration staging absente.');

test.describe('Storefront staging — commande COD de démonstration', () => {
  test('le catalogue de recette est visible et la commande démo aboutit', async ({ page }) => {
    const cfg = config!;

    // 1. Session client de recette via magic link admin (compte dédié staging).
    const sessionUrl = await stagingSessionUrl(cfg, cfg.customerEmail, storefrontUrl(cfg));
    await page.goto(sessionUrl);
    await page.goto(storefrontUrl(cfg));

    // 2. La boutique de recette charge son catalogue public.
    const productButton = page.getByRole('button', { name: /^Ajouter un / }).first();
    await expect(productButton).toBeVisible({ timeout: 30_000 });
    const productName = (await productButton.getAttribute('aria-label'))?.replace(/^Ajouter un /, '') ?? '';
    expect(productName.length).toBeGreaterThan(0);

    // 3. Ajout au panier puis formulaire de commande.
    await productButton.click();
    await page.getByLabel(/Panier/).first().click();
    await page.getByPlaceholder('Prénom et nom').fill('Client Recette E2E');
    await page.getByPlaceholder('05 55 12 34 56').fill('0555123456');
    const wilayaSelect = page.getByLabel('Wilaya');
    await wilayaSelect.selectOption({ label: 'Oran' });
    await page.getByPlaceholder('Commune').fill('Aïn El Turk');
    await page.getByPlaceholder('N°, rue, quartier…').fill('Rue de recette E2E, n°1');

    // 4. Checkout démo COD (RPC pos_create_demo_web_order) puis confirmation.
    await page.getByRole('button', { name: 'Confirmer la commande' }).click();

    // Étape 6 du runbook : référence de commande + OTP de livraison affichés.
    await expect(page.getByText(/^Référence\s/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Ce jeton n.est affiché qu.à la confirmation/)).toBeVisible();

    // Étape 7 du runbook : la commande doit être visible côté client (espace compte).
    await page.goto(`${cfg.baseUrl.replace(/\/$/, '')}/#/account`);
    await expect(page.getByText(productName).first()).toBeVisible({ timeout: 30_000 });
  });
});
