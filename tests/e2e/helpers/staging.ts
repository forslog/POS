import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Garde-fous du harnais E2E : exécution réservée au tenant de recette isolé.
 *
 * Règles (non négociables, issues de md/AI_HANDOFF_POS.md §5) :
 *  - aucun service_role dans le frontend/bundle : la clé n'est utilisée QUE par le harnais,
 *    jamais commitée, uniquement via variable d'environnement d'un environnement de staging ;
 *  - aucune donnée d'organisation réelle ne doit être touchée : le harnais exige
 *    E2E_STAGING_MODE=1 et un slug de boutique de recette dédié.
 */

export interface StagingConfig {
  baseUrl: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  storefrontSlug: string;
  customerEmail: string;
  ownerEmail: string;
}

export function loadStagingConfig(): StagingConfig | null {
  if (process.env.E2E_STAGING_MODE !== '1') return null;
  const required: Array<[keyof StagingConfig, string]> = [
    ['baseUrl', 'E2E_BASE_URL'],
    ['supabaseUrl', 'E2E_SUPABASE_URL'],
    ['serviceRoleKey', 'E2E_SUPABASE_SERVICE_ROLE_KEY'],
    ['storefrontSlug', 'E2E_STOREFRONT_SLUG'],
    ['customerEmail', 'E2E_CUSTOMER_EMAIL'],
    ['ownerEmail', 'E2E_OWNER_EMAIL'],
  ];
  const values: Record<string, string> = {};
  for (const [key, envName] of required) {
    const value = process.env[envName]?.trim();
    if (!value) {
      throw new Error(`E2E staging: variable manquante ${envName} (voir tests/e2e/.env.example).`);
    }
    values[key] = value;
  }
  if (!/^[0-9a-z-]+$/i.test(values.storefrontSlug)) {
    throw new Error('E2E staging: E2E_STOREFRONT_SLUG invalide (slug de boutique de recette attendu).');
  }
  return values as unknown as StagingConfig;
}

function stagingAdminClient(config: StagingConfig): SupabaseClient {
  return createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Fabrique un lien magic-link admin pour un compte de recette, puis le convertit en URL
 * que le navigateur peut suivre : la page cible reçoit la session via le fragment implicite.
 * Le compte client de recette est créé/confirmé par ce magic link (shouldCreateUser côté app).
 */
export async function stagingSessionUrl(config: StagingConfig, email: string, redirectTo: string): Promise<string> {
  const admin = stagingAdminClient(config);
  const { data, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: email.trim().toLowerCase(),
    options: { redirectTo },
  });
  if (error || !data?.properties?.action_link) {
    throw new Error(`E2E staging: impossible de générer le lien de session pour ${email} : ${error?.message ?? 'action_link absent'}`);
  }
  return data.properties.action_link;
}

export function storefrontUrl(config: StagingConfig): string {
  const base = config.baseUrl.endsWith('/') ? config.baseUrl : `${config.baseUrl}/`;
  return `${base}#/shop/${encodeURIComponent(config.storefrontSlug)}`;
}
