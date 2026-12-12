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
    hasSupabasePublishableEnv: Boolean(process.env.SUPABASE_PUBLISHABLE_KEY),
    hasSupabaseUrlEnv: Boolean(process.env.SUPABASE_URL),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'maison-selsebil-server', timestamp: new Date().toISOString() });
  });

  app.get('/api/integrations/status', (_req, res) => {
    res.json({
      config: readConfig(),
      readiness: getReadiness(),
    });
  });

  app.put('/api/integrations/config', (_req, res) => {
    res.status(503).json({
      error: 'Configuration distante désactivée : autorisation serveur Owner/Admin non implémentée.',
    });
  });

  app.post('/api/integrations/test', async (_req, res) => {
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
          if (process.env.SUPABASE_PUBLISHABLE_KEY) {
            headers.apikey = process.env.SUPABASE_PUBLISHABLE_KEY;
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

  app.get('/api/integrations/migration-sql', (_req, res) => {
    res.status(410).json({
      error: 'Le SQL historique Firebase est obsolète. Récupérez la baseline depuis le projet Supabase connecté avant toute migration.',
      documentation: 'supabase/README.md',
    });
  });

  app.get('/api/sync/status', (_req, res) => {
    res.json(readSyncLedger());
  });

  // Deliberately fail closed: the previous handler acknowledged events without
  // persisting their complete payload transactionally. Never report a sync ACK
  // until the authenticated Supabase outbox implementation is deployed.
  app.post('/api/sync/push', (_req, res) => {
    res.status(503).json({
      ok: false,
      code: 'SYNC_BACKEND_NOT_READY',
      error: 'Synchronisation désactivée : le backend transactionnel authentifié n’est pas encore déployé. Aucun événement n’a été acquitté.',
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
