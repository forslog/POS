import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type { CloudIntegrationConfig, ServerSecretsReadiness } from './src/domain/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.data');
const CONFIG_PATH = path.resolve(DATA_DIR, 'integrations.json');
const MIGRATION_PATH = path.resolve(__dirname, 'supabase', 'migrations', '0001_initial_schema.sql');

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

  app.put('/api/integrations/config', (req, res) => {
    const body = req.body as Partial<CloudIntegrationConfig> & { actorEmail?: string };
    if (!body || !body.firebase || !body.supabase) {
      res.status(400).json({ error: 'Configuration Firebase et Supabase requise.' });
      return;
    }

    const fb = body.firebase;
    const sb = body.supabase;

    if (fb.enabled && !fb.projectId.trim()) {
      res.status(400).json({ error: 'Le Firebase Project ID est requis lorsque Firebase Auth est activé.' });
      return;
    }

    if (sb.enabled) {
      if (!sb.projectUrl.trim()) {
        res.status(400).json({ error: 'L’URL du projet Supabase est requise lorsque Supabase est activé.' });
        return;
      }
      try {
        const parsed = new URL(sb.projectUrl.trim());
        if (parsed.protocol !== 'https:') {
          res.status(400).json({ error: 'L’URL Supabase doit utiliser HTTPS.' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Format d’URL Supabase invalide (ex: https://xyzcompany.supabase.co).' });
        return;
      }
    }

    const sanitized: CloudIntegrationConfig = {
      firebase: {
        enabled: Boolean(fb.enabled),
        projectId: fb.projectId.trim(),
        authDomain:
          fb.authDomain.trim() ||
          (fb.projectId.trim() ? `${fb.projectId.trim()}.firebaseapp.com` : ''),
        appId: fb.appId.trim(),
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
        projectUrl: sb.projectUrl.trim().replace(/\/$/, ''),
        projectRef: sb.projectRef.trim(),
        region: sb.region.trim() || 'eu-west-3',
        dbSchema: sb.dbSchema.trim() || 'public',
        publicBucket: sb.publicBucket.trim() || 'catalog-media',
        privateBucket: sb.privateBucket.trim() || 'delivery-proofs',
        realtimeEnabled: Boolean(sb.realtimeEnabled),
        thirdPartyFirebaseAuthEnabled: Boolean(sb.thirdPartyFirebaseAuthEnabled),
        outboxBatchSize: Math.max(1, Math.min(200, Number(sb.outboxBatchSize) || 25)),
        syncIntervalSeconds: Math.max(5, Math.min(300, Number(sb.syncIntervalSeconds) || 15)),
      },
      updatedAt: new Date().toISOString(),
      updatedBy: body.actorEmail || 'owner-admin',
    };

    writeConfig(sanitized);
    res.json({
      config: sanitized,
      readiness: getReadiness(),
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
      const authDomainUrl = `https://${cfg.firebase.authDomain || `${cfg.firebase.projectId}.firebaseapp.com`}`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const resp = await fetch(authDomainUrl, { method: 'HEAD', signal: controller.signal });
        clearTimeout(timer);
        if (resp.status < 500) {
          firebaseCheck.ok = true;
          firebaseCheck.status = 'reachable';
          firebaseCheck.detail = `Domaine Firebase Auth joignable (HTTP ${resp.status}). Claim attendu : role="authenticated", sub=text.`;
        } else {
          firebaseCheck.status = 'unreachable';
          firebaseCheck.detail = `Réponse HTTP ${resp.status} depuis ${authDomainUrl}.`;
        }
      } catch (err) {
        firebaseCheck.status = 'network_error';
        firebaseCheck.detail = `Impossible de joindre ${authDomainUrl} (${err instanceof Error ? err.message : 'timeout'}).`;
      }
    }

    const supabaseCheck: { ok: boolean; status: string; detail: string } = {
      ok: false,
      status: 'not_configured',
      detail: 'Supabase non activé.',
    };

    if (cfg.supabase.enabled && cfg.supabase.projectUrl) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const headers: Record<string, string> = {};
        if (process.env.SUPABASE_ANON_KEY) {
          headers.apikey = process.env.SUPABASE_ANON_KEY;
        }
        const resp = await fetch(`${cfg.supabase.projectUrl}/rest/v1/`, {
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

    res.json({
      checkedAt: new Date().toISOString(),
      firebase: firebaseCheck,
      supabase: supabaseCheck,
      readiness,
    });
  });

  app.get('/api/integrations/migration-sql', (_req, res) => {
    try {
      const sql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
      res.json({ filename: '0001_initial_schema.sql', sql });
    } catch {
      res.status(404).json({ error: 'Fichier de migration introuvable.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maison Selsebil server running on http://localhost:${PORT}`);
  });
}

startServer();
