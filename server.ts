import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type { CloudIntegrationConfig, ServerSecretsReadiness } from './src/domain/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.data');
const CONFIG_PATH = path.resolve(DATA_DIR, 'integrations.json');
const SYNC_LEDGER_PATH = path.resolve(DATA_DIR, 'sync-ledger.json');
const MIGRATION_PATH = path.resolve(__dirname, 'supabase', 'migrations', '0001_initial_schema.sql');

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function validateSafeHttpsUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'L’URL doit obligatoirement utiliser HTTPS.' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, error: 'Hôte réseau privé ou loopback interdit pour des raisons de sécurité.' };
    }
    return { ok: true, url: parsed.origin };
  } catch {
    return { ok: false, error: 'Format d’URL invalide (ex: https://xyzcompany.supabase.co).' };
  }
}

interface SyncLedgerRecord {
  syncedIds: string[];
  lastSyncedAt: string;
  mode: 'supabase' | 'local-ledger';
  totalAcked: number;
}

function readSyncLedger(): SyncLedgerRecord {
  try {
    if (fs.existsSync(SYNC_LEDGER_PATH)) {
      const raw = fs.readFileSync(SYNC_LEDGER_PATH, 'utf-8');
      return JSON.parse(raw) as SyncLedgerRecord;
    }
  } catch {
    // Fallback
  }
  return { syncedIds: [], lastSyncedAt: '', mode: 'local-ledger', totalAcked: 0 };
}

function writeSyncLedger(ledger: SyncLedgerRecord): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SYNC_LEDGER_PATH, JSON.stringify(ledger, null, 2), 'utf-8');
}

const INITIAL_CONFIG: CloudIntegrationConfig = {
  firebase: {
    enabled: Boolean(process.env.FIREBASE_PROJECT_ID),
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    authDomain: process.env.FIREBASE_PROJECT_ID
      ? `${process.env.FIREBASE_PROJECT_ID}.firebaseapp.com`
      : '',
    appId: '',
    providers: {
      emailPassword: true,
      phoneOtp: false,
      google: false,
    },
    customRoleClaim: 'authenticated',
    uidStorageType: 'text',
  },
  supabase: {
    enabled: Boolean(process.env.SUPABASE_URL),
    projectUrl: process.env.SUPABASE_URL || '',
    projectRef: '',
    region: 'eu-west-3',
    dbSchema: 'public',
    publicBucket: 'catalog-media',
    privateBucket: 'delivery-proofs',
    realtimeEnabled: true,
    thirdPartyFirebaseAuthEnabled: true,
    outboxBatchSize: 25,
    syncIntervalSeconds: 15,
  },
  updatedAt: new Date().toISOString(),
  updatedBy: 'server-init',
};

function readConfig(): CloudIntegrationConfig {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
      return JSON.parse(raw) as CloudIntegrationConfig;
    }
  } catch {
    // Fallback to initial config if file is unreadable
  }
  return INITIAL_CONFIG;
}

function writeConfig(config: CloudIntegrationConfig): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

function getReadiness(): ServerSecretsReadiness {
  return {
    hasFirebaseAdminEnv: Boolean(
      process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY,
    ),
    hasSupabaseServiceRoleEnv: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    hasSupabaseAnonEnv: Boolean(process.env.SUPABASE_ANON_KEY),
    hasSupabaseUrlEnv: Boolean(process.env.SUPABASE_URL),
  };
}


interface AuthenticatedMemberContext {
  uid: string;
  memberships: Array<{ organizationId: string; role: string }>;
}

interface SupabaseAuthUser {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string; name?: string };
}

async function verifySupabaseAccessToken(token: string): Promise<SupabaseAuthUser> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    throw Object.assign(new Error('supabase_auth_unavailable'), { statusCode: 503 });
  }
  try {
    const response = await fetch(new URL('/auth/v1/user', supabaseUrl), {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw Object.assign(new Error('invalid_token'), { statusCode: 401 });
    }
    const user = await response.json() as SupabaseAuthUser;
    if (typeof user.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) {
      throw Object.assign(new Error('invalid_token'), { statusCode: 401 });
    }
    return user;
  } catch (error) {
    if (Number((error as { statusCode?: number }).statusCode) === 401 ||
        Number((error as { statusCode?: number }).statusCode) === 503) throw error;
    throw Object.assign(new Error('supabase_auth_unavailable'), { statusCode: 503 });
  }
}

async function loadMemberContext(uid: string): Promise<AuthenticatedMemberContext | null> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) throw new Error('Membership lookup configuration missing.');
  const url = new URL('/rest/v1/organization_members', supabaseUrl);
  url.searchParams.set('select', 'organization_id,role');
  url.searchParams.set('firebase_uid', `eq.${uid}`);
  url.searchParams.set('is_active', 'eq.true');
  const response = await fetch(url, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Membership lookup failed (HTTP ${response.status}).`);
  const rows = await response.json() as Array<{ organization_id?: string; role?: string }>;
  const validRows = rows.filter((row) =>
    typeof row.organization_id === 'string' &&
    ['owner', 'admin', 'manager', 'cashier', 'courier'].includes(String(row.role)),
  );
  if (validRows.length === 0) return null;
  return {
    uid,
    memberships: validRows.map((row) => ({ organizationId: row.organization_id!, role: row.role! })),
  };
}

function hasAdminRole(context: AuthenticatedMemberContext, organizationId: string | undefined): boolean {
  return Boolean(organizationId) && context.memberships.some((member) =>
    member.organizationId === organizationId && (member.role === 'owner' || member.role === 'admin'),
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Explicit allow-list for a separately hosted React/PWA frontend.
  const allowedOrigins = new Set(
    (process.env.CORS_ALLOWED_ORIGINS || process.env.APP_URL || '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/$/, ''))
      .filter(Boolean),
  );
  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin && allowedOrigins.has(origin.replace(/\/$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Organization-Id');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'pos-api', timestamp: new Date().toISOString() });
  });

  // Session and first-organization bootstrap intentionally do not require a prior membership.
  // They still require a cryptographically verified Supabase Auth access token.
  async function verifyRequestUser(req: express.Request) {
    const authorization = req.header('authorization') || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!token) throw Object.assign(new Error('missing_token'), { statusCode: 401 });
    return await verifySupabaseAccessToken(token);
  }

  app.get('/api/session', async (req, res) => {
    try {
      const decoded = await verifyRequestUser(req);
      const context = await loadMemberContext(decoded.id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        uid: decoded.id,
        memberships: context?.memberships ?? [],
      });
    } catch (error) {
      const status = Number((error as { statusCode?: number }).statusCode);
      if (status === 503) {
        res.status(503).json({ error: 'Authentification serveur indisponible.' });
      } else if (status === 401) {
        res.status(401).json({ error: 'Authentification requise.' });
      } else {
        res.status(503).json({ error: 'Impossible de charger les memberships.' });
      }
    }
  });

  app.post('/api/bootstrap', async (req, res) => {
    try {
      const decoded = await verifyRequestUser(req);
      const organizationName = typeof req.body?.organizationName === 'string'
        ? req.body.organizationName.trim()
        : '';
      if (organizationName.length < 2 || organizationName.length > 120) {
        res.status(400).json({ error: 'Le nom de l’organisation doit contenir entre 2 et 120 caractères.' });
        return;
      }
      const supabaseUrl = process.env.SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        res.status(503).json({ error: 'Bootstrap indisponible : configurez Supabase côté serveur.' });
        return;
      }

      const rpcUrl = new URL('/rest/v1/rpc/bootstrap_organization', supabaseUrl);
      const rpcResponse = await fetch(rpcUrl, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          p_firebase_uid: decoded.id,
          p_organization_name: organizationName,
          p_display_name: (decoded.user_metadata?.full_name || decoded.user_metadata?.name || decoded.email || 'Owner').slice(0, 120),
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (rpcResponse.status === 409) {
        res.status(409).json({ error: 'Ce compte possède déjà une adhésion active.' });
        return;
      }
      if (!rpcResponse.ok) {
        const detail = await rpcResponse.text();
        if (detail.includes('active_membership_already_exists')) {
          res.status(409).json({ error: 'Ce compte possède déjà une adhésion active.' });
        } else if (detail.includes('bootstrap_organization')) {
          res.status(503).json({ error: 'Appliquez la migration Supabase 0002_auth_bootstrap.sql.' });
        } else {
          res.status(502).json({ error: 'La création atomique de l’organisation a échoué.' });
        }
        return;
      }
      res.status(201).json({ ok: true });
    } catch (error) {
      const status = Number((error as { statusCode?: number }).statusCode);
      if (status === 503) {
        res.status(503).json({ error: 'Service de bootstrap non configuré.' });
      } else if (status === 401) {
        res.status(401).json({ error: 'Jeton Supabase invalide ou expiré.' });
      } else {
        res.status(503).json({ error: 'Service de bootstrap temporairement indisponible.' });
      }
    }
  });

  // Demo activation is authenticated but deliberately does not require an existing membership.
  // The RPC creates a separate demo tenant and is executable only with the server service_role key.
  app.post('/api/demo/activate', async (req, res) => {
    try {
      const decoded = await verifyRequestUser(req);
      const supabaseUrl = process.env.SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        res.status(503).json({ error: 'Activation de la démonstration indisponible : configurez Supabase côté serveur.' });
        return;
      }

      const rpcUrl = new URL('/rest/v1/rpc/activate_demo_organization', supabaseUrl);
      const rpcResponse = await fetch(rpcUrl, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          p_firebase_uid: decoded.id,
          p_display_name: (decoded.user_metadata?.full_name || decoded.user_metadata?.name || decoded.email || 'Utilisateur').slice(0, 120),
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!rpcResponse.ok) {
        const detail = await rpcResponse.text();
        if (detail.includes('activate_demo_organization')) {
          res.status(503).json({ error: 'Appliquez la migration Supabase 0003_demo_tenant.sql.' });
        } else {
          res.status(502).json({ error: 'La création du tenant de démonstration a échoué.' });
        }
        return;
      }

      const rows = await rpcResponse.json() as Array<{ organization_id?: string; created?: boolean }>;
      const result = rows[0];
      if (!result || typeof result.organization_id !== 'string') {
        res.status(502).json({ error: 'Réponse invalide du service de démonstration.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.created ? 201 : 200).json({
        ok: true,
        organizationId: result.organization_id,
        isDemo: true,
        created: Boolean(result.created),
      });
    } catch (error) {
      const status = Number((error as { statusCode?: number }).statusCode);
      if (status === 503) {
        res.status(503).json({ error: 'Service de démonstration non configuré.' });
      } else if (status === 401) {
        res.status(401).json({ error: 'Jeton Supabase invalide ou expiré.' });
      } else {
        res.status(503).json({ error: 'Service de démonstration temporairement indisponible.' });
      }
    }
  });

  // All other API endpoints require a verified Supabase Auth access token and an active DB membership.
  app.use('/api', async (req, res, next) => {
    try {
      const authorization = req.header('authorization') || '';
      const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
      if (!token) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const decoded = await verifySupabaseAccessToken(token);
      const memberContext = await loadMemberContext(decoded.id);
      if (!memberContext) {
        res.status(403).json({ error: 'Aucun accès actif à une organisation.' });
        return;
      }
      const organizationId = (req.header('x-organization-id') || '').trim();
      if (!organizationId) {
        res.status(400).json({ error: 'En-tête x-organization-id obligatoire.' });
        return;
      }
      const scopedMembership = memberContext.memberships.find(
        (membership) => membership.organizationId === organizationId,
      );
      if (!scopedMembership) {
        res.status(403).json({ error: 'Aucune adhésion active à cette organisation.' });
        return;
      }
      res.locals.organizationId = organizationId;
      res.locals.memberContext = { uid: decoded.id, memberships: [scopedMembership] } satisfies AuthenticatedMemberContext;
      next();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const status = Number((error as { statusCode?: number }).statusCode);
      if (status === 503 || message.includes('Membership lookup failed') || message.includes('Membership lookup configuration missing')) {
        res.status(503).json({ error: 'Vérification de la session ou des droits temporairement indisponible.' });
        return;
      }
      res.status(401).json({ error: 'Jeton Supabase invalide ou expiré.' });
    }
  });

  // Fail closed: integration settings and sync ledger are still stored globally on this server.
  // Do not expose cross-tenant configuration or operational metadata until persistence is tenant-scoped.
  app.use('/api/integrations', (_req, res) => {
    res.status(501).json({
      error: 'Configuration des intégrations indisponible : stockage chiffré et isolé par organisation non implémenté.',
    });
  });
  app.get('/api/sync/status', (_req, res) => {
    res.status(501).json({
      error: 'Statut de synchronisation indisponible : ledger isolé par organisation non implémenté.',
    });
  });

  app.get('/api/integrations/status', (_req, res) => {
    res.json({
      config: readConfig(),
      readiness: getReadiness(),
    });
  });

  app.put('/api/integrations/config', (req, res) => {
    const body = req.body as Partial<CloudIntegrationConfig> & { actorEmail?: string };
    const memberContext = res.locals.memberContext as AuthenticatedMemberContext;
    if (!hasAdminRole(memberContext, req.header('x-organization-id'))) {
      res.status(403).json({ error: 'Accès refusé : seuls Owner ou Admin peuvent modifier ces réglages.' });
      return;
    }
    if (!body || !body.firebase || !body.supabase) {
      res.status(400).json({ error: 'Configuration Firebase et Supabase requise.' });
      return;
    }

    const fb = body.firebase;
    const sb = body.supabase;

    if (fb.enabled) {
      const pid = String(fb.projectId || '').trim();
      if (!pid || !/^[a-zA-Z0-9-]{3,64}$/.test(pid)) {
        res.status(400).json({ error: 'Le Firebase Project ID est invalide (caractères alphanumériques et tirets uniquement).' });
        return;
      }
      const domain = String(fb.authDomain || `${pid}.firebaseapp.com`).trim();
      if (isPrivateOrLoopbackHost(domain) || !/^[a-zA-Z0-9.-]+$/.test(domain)) {
        res.status(400).json({ error: 'Domaine Firebase Auth invalide.' });
        return;
      }
    }

    let safeSupabaseOrigin = '';
    if (sb.enabled) {
      if (!String(sb.projectUrl || '').trim()) {
        res.status(400).json({ error: 'L’URL du projet Supabase est requise lorsque Supabase est activé.' });
        return;
      }
      const urlCheck = validateSafeHttpsUrl(String(sb.projectUrl));
      if (!urlCheck.ok) {
        res.status(400).json({ error: urlCheck.error });
        return;
      }
      safeSupabaseOrigin = urlCheck.url;
    } else if (String(sb.projectUrl || '').trim()) {
      const urlCheck = validateSafeHttpsUrl(String(sb.projectUrl));
      if (!urlCheck.ok) {
        res.status(400).json({ error: urlCheck.error });
        return;
      }
      safeSupabaseOrigin = urlCheck.url;
    }

    const cleanProjectId = String(fb.projectId || '').trim();
    const sanitized: CloudIntegrationConfig = {
      firebase: {
        enabled: Boolean(fb.enabled),
        projectId: cleanProjectId,
        authDomain:
          String(fb.authDomain || '').trim() ||
          (cleanProjectId ? `${cleanProjectId}.firebaseapp.com` : ''),
        appId: String(fb.appId || '').trim(),
        providers: {
          emailPassword: Boolean(fb.providers?.emailPassword),
          phoneOtp: Boolean(fb.providers?.phoneOtp),
          google: Boolean(fb.providers?.google),
        },
        customRoleClaim: 'authenticated',
        uidStorageType: 'text',
      },
      supabase: {
        enabled: Boolean(sb.enabled),
        projectUrl: safeSupabaseOrigin,
        projectRef: String(sb.projectRef || '').trim(),
        region: String(sb.region || '').trim() || 'eu-west-3',
        dbSchema: String(sb.dbSchema || '').trim() || 'public',
        publicBucket: String(sb.publicBucket || '').trim() || 'catalog-media',
        privateBucket: String(sb.privateBucket || '').trim() || 'delivery-proofs',
        realtimeEnabled: Boolean(sb.realtimeEnabled),
        thirdPartyFirebaseAuthEnabled: Boolean(sb.thirdPartyFirebaseAuthEnabled),
        outboxBatchSize: Math.max(1, Math.min(200, Number(sb.outboxBatchSize) || 25)),
        syncIntervalSeconds: Math.max(5, Math.min(300, Number(sb.syncIntervalSeconds) || 15)),
      },
      updatedAt: new Date().toISOString(),
      updatedBy: memberContext.uid.slice(0, 120),
    };

    writeConfig(sanitized);
    res.json({
      config: sanitized,
      readiness: getReadiness(),
    });
  });

  app.post('/api/integrations/test', async (req, res) => {
    if (!hasAdminRole(res.locals.memberContext as AuthenticatedMemberContext, req.header('x-organization-id'))) {
      res.status(403).json({ error: 'Droits Owner ou Admin requis.' });
      return;
    }
    const cfg = readConfig();
    const readiness = getReadiness();

    const firebaseCheck: { ok: boolean; status: string; detail: string } = {
      ok: false,
      status: 'not_configured',
      detail: 'Firebase Auth non activé.',
    };

    if (cfg.firebase.enabled && cfg.firebase.projectId) {
      const domain = cfg.firebase.authDomain || `${cfg.firebase.projectId}.firebaseapp.com`;
      const safeDomain = validateSafeHttpsUrl(`https://${domain}`);
      if (!safeDomain.ok) {
        firebaseCheck.status = 'invalid_host';
        firebaseCheck.detail = safeDomain.error;
      } else {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const resp = await fetch(safeDomain.url, { method: 'HEAD', signal: controller.signal });
          clearTimeout(timer);
          if (resp.status < 500) {
            firebaseCheck.ok = true;
            firebaseCheck.status = 'reachable';
            firebaseCheck.detail = `Domaine Firebase Auth joignable (HTTP ${resp.status}). Claim attendu : role="authenticated", sub=text.`;
          } else {
            firebaseCheck.status = 'unreachable';
            firebaseCheck.detail = `Réponse HTTP ${resp.status} depuis ${safeDomain.url}.`;
          }
        } catch (err) {
          firebaseCheck.status = 'network_error';
          firebaseCheck.detail = `Impossible de joindre ${safeDomain.url} (${err instanceof Error ? err.message : 'timeout'}).`;
        }
      }
    }

    const supabaseCheck: { ok: boolean; status: string; detail: string } = {
      ok: false,
      status: 'not_configured',
      detail: 'Supabase non activé.',
    };

    if (cfg.supabase.enabled && cfg.supabase.projectUrl) {
      const safeSb = validateSafeHttpsUrl(cfg.supabase.projectUrl);
      if (!safeSb.ok) {
        supabaseCheck.status = 'invalid_host';
        supabaseCheck.detail = safeSb.error;
      } else {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const headers: Record<string, string> = {};
          if (process.env.SUPABASE_ANON_KEY) {
            headers.apikey = process.env.SUPABASE_ANON_KEY;
          }
          const resp = await fetch(`${safeSb.url}/rest/v1/`, {
            method: 'GET',
            headers,
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (resp.status < 500) {
            supabaseCheck.ok = true;
            supabaseCheck.status = 'reachable';
            supabaseCheck.detail = `Instance Supabase joignable (HTTP ${resp.status}). ${
              readiness.hasSupabaseServiceRoleEnv
                ? 'Clé serveur service_role détectée.'
                : 'Ajoutez SUPABASE_SERVICE_ROLE_KEY dans les variables serveur pour le sync engine.'
            }`;
          } else {
            supabaseCheck.status = 'error';
            supabaseCheck.detail = `Supabase a répondu HTTP ${resp.status}.`;
          }
        } catch (err) {
          supabaseCheck.status = 'network_error';
          supabaseCheck.detail = `Échec connexion Supabase (${err instanceof Error ? err.message : 'timeout'}).`;
        }
      }
    }

    res.json({
      checkedAt: new Date().toISOString(),
      firebase: firebaseCheck,
      supabase: supabaseCheck,
      readiness,
    });
  });

  app.get('/api/integrations/migration-sql', (req, res) => {
    if (!hasAdminRole(res.locals.memberContext as AuthenticatedMemberContext, req.header('x-organization-id'))) {
      res.status(403).json({ error: 'Droits Owner ou Admin requis.' });
      return;
    }
    try {
      const sql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
      res.json({ filename: '0001_initial_schema.sql', sql });
    } catch {
      res.status(404).json({ error: 'Fichier de migration introuvable.' });
    }
  });

  app.get('/api/sync/status', (req, res) => {
    if (!hasAdminRole(res.locals.memberContext as AuthenticatedMemberContext, req.header('x-organization-id'))) {
      res.status(403).json({ error: 'Droits Owner ou Admin requis.' });
      return;
    }
    const ledger = readSyncLedger();
    res.json({
      lastSyncedAt: ledger.lastSyncedAt,
      mode: ledger.mode,
      totalAcked: ledger.totalAcked,
    });
  });

  app.post('/api/sync/push', async (req, res) => {
    const rawEvents: unknown[] | null = Array.isArray(req.body?.events) ? (req.body.events as unknown[]) : null;
    if (!rawEvents) {
      res.status(400).json({ error: 'Un tableau events est requis.' });
      return;
    }
    if (rawEvents.length > 200) {
      res.status(400).json({ error: 'Lot maximal de 200 événements par synchronisation.' });
      return;
    }

    const sanitizedEvents = rawEvents.map((event: unknown) => {
      if (!event || typeof event !== 'object') return null;
      const value = event as Record<string, unknown>;
      if (typeof value.eventId !== 'string' || !value.eventId.trim()) return null;
      return {
        eventId: value.eventId.trim().slice(0, 128),
        organizationId: String(value.organizationId || '').slice(0, 64),
        deviceId: String(value.deviceId || '').slice(0, 64),
        entityType: String(value.entityType || '').slice(0, 64),
        entityId: String(value.entityId || '').slice(0, 128),
        operation: String(value.operation || '').slice(0, 64),
        payloadHash: String(value.payloadHash || '').slice(0, 128),
        createdAt: String(value.createdAt || new Date().toISOString()),
      };
    });

    if (sanitizedEvents.some((event) => event === null)) {
      res.status(400).json({ error: 'Chaque événement doit contenir un eventId valide.' });
      return;
    }
    const validEvents = sanitizedEvents.filter((event): event is NonNullable<typeof event> => event !== null);
    if (validEvents.length === 0) {
      res.json({ ok: true, mode: 'supabase', ackedIds: [], totalAcked: readSyncLedger().totalAcked });
      return;
    }

    const memberContext = res.locals.memberContext as AuthenticatedMemberContext;
    if (validEvents.some((event) => !memberContext.memberships.some((member) => member.organizationId === event.organizationId))) {
      res.status(403).json({ error: 'Un ou plusieurs événements ciblent une organisation non autorisée.' });
      return;
    }

    // Metadata-only events cannot be safely committed as replicated business data.
    // The SQL schema requires a complete payload; do not acknowledge until the client
    // and server implement a versioned, validated payload contract.
    res.status(501).json({
      error: 'Synchronisation métier désactivée : payload complet versionné et transactionnel non implémenté. Les événements restent en attente sur cet appareil.',
    });
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code
            .replace(/transport\.connect\(createHMRHandler\(handleMessage\)\);?/g, '/* Vite WS disabled when DISABLE_HMR=true */')
            .replace(/throw new SendBeforeConnectError\("send was called before connect"\);?/g, 'return;')
            .replace(/setupForwardConsoleHandler\(transport,\s*forwardConsole\);?/g, '');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.send(patched);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Maison Selsebil server running on http://localhost:${PORT}`);
  });
}

startServer();
