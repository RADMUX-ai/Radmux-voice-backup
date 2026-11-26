import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import healthHandler, {type NodeRequestLike, type NodeResponseLike} from './api/health.ts';
import identityBootstrapHandler, {
  type NodeRequestWithBodyLike,
} from './api/v1/identity/bootstrap.ts';
import identityMeHandler from './api/v1/identity/me.ts';
import v1RouterHandler from './api/v1/router.ts';
import eventsStreamHandler, {type SseResponseLike} from './api/v1/events/stream.ts';

import {resolveViteAllowedHosts} from './server/dev/vite-allowed-hosts.ts';
import {collectProductionPublicAssets} from './server/dev/public-assets.ts';

function ensureLocalFirebaseProjectEnv(): void {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) return;
  try {
    const configPath = path.resolve(import.meta.dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
        projectId?: string;
      };
      if (parsed.projectId?.trim()) {
        process.env.FIREBASE_PROJECT_ID = parsed.projectId.trim();
      }
    }
  } catch {
    // Ignore read/parse errors; server handlers still fail closed if unconfigured
  }
}

function radmuxLocalApiHealthPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      fn: (
        req: NodeRequestLike & NodeRequestWithBodyLike,
        res: SseResponseLike,
        next: () => void,
      ) => void,
    ) => void;
  }) => {
    const sendMiddlewareJsonFallback = (
      req: NodeRequestLike & NodeRequestWithBodyLike,
      res: SseResponseLike,
    ) => {
      const streamState = res as { headersSent?: boolean; writableEnded?: boolean };
      if (streamState.headersSent || streamState.writableEnded) return;
      const incomingIdRaw = req.headers?.['x-request-id'];
      const incomingId = Array.isArray(incomingIdRaw) ? incomingIdRaw[0] : incomingIdRaw;
      const correlationId =
        incomingId && /^[A-Za-z0-9_.-]{4,64}$/.test(incomingId.trim())
          ? incomingId.trim()
          : `rmx-mw-${Date.now().toString(36)}`;
      res.statusCode = 500;
      if (typeof res.setHeader === 'function') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Radmux-Api-Origin', 'radmux-vite-middleware');
        res.setHeader('X-Radmux-Request-Id', correlationId);
      }
      if (typeof res.end === 'function') {
        res.end(
          JSON.stringify({
            ok: false,
            code: 'INTERNAL_API_DISPATCH_ERROR',
            error: {
              code: 'INTERNAL_API_DISPATCH_ERROR',
              message: 'خطای داخلی در پردازش درخواست API رخ داد.',
            },
          }),
        );
      }
    };

    middlewares.use((req, res, next) => {
      const requestPath = (req.url ?? '').split('?')[0];
      if (requestPath === '/api/health' || requestPath === '/api/health/') {
        healthHandler(req, res);
        return;
      }
      if (
        requestPath === '/api/v1/identity/bootstrap' ||
        requestPath === '/api/v1/identity/bootstrap/'
      ) {
        void Promise.resolve(identityBootstrapHandler(req, res)).catch(() =>
          sendMiddlewareJsonFallback(req, res),
        );
        return;
      }
      if (requestPath === '/api/v1/identity/me' || requestPath === '/api/v1/identity/me/') {
        void Promise.resolve(identityMeHandler(req, res)).catch(() =>
          sendMiddlewareJsonFallback(req, res),
        );
        return;
      }
      if (
        requestPath === '/api/v1/events/stream' ||
        requestPath === '/api/v1/events/stream/'
      ) {
        void Promise.resolve(eventsStreamHandler(req, res)).catch(() =>
          sendMiddlewareJsonFallback(req, res),
        );
        return;
      }
      if (requestPath.startsWith('/api/v1/')) {
        void Promise.resolve(v1RouterHandler(req, res)).catch(() =>
          sendMiddlewareJsonFallback(req, res),
        );
        return;
      }
      next();
    });
  };

  return {
    name: 'radmux-local-api-health',
    configureServer(server) {
      ensureLocalFirebaseProjectEnv();
      // Fail-closed Preview/Dev security contract:
      // NEVER auto-enable RADMUX_ENABLE_V1_SANDBOX in Google AI Studio Preview or local dev.
      // Sandbox mode is strictly explicit opt-in (`RADMUX_ENABLE_V1_SANDBOX=true`) for
      // isolated local automated tests only.
      if (process.env.NODE_ENV !== 'production') {
        const fixturesDir = path.resolve(import.meta.dirname, 'tests', 'fixtures');
        const widgetFixturePath = path.resolve(fixturesDir, 'widget-external-host.html');
        server.middlewares.use((req, res, next) => {
          const requestPath = (req.url ?? '').split('?')[0];
          if (
            requestPath === '/__dev__/widget-external-test.html' &&
            widgetFixturePath.startsWith(fixturesDir + path.sep) &&
            fs.existsSync(widgetFixturePath)
          ) {
            const html = fs.readFileSync(widgetFixturePath, 'utf-8');
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(html);
            return;
          }
          next();
        });
      }
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(previewServer) {
      ensureLocalFirebaseProjectEnv();
      // Production preview must NEVER serve dev-only fixture endpoints.
      previewServer.middlewares.use((req, res, next) => {
        const requestPath = (req.url ?? '').split('?')[0];
        if (requestPath === '/__dev__' || requestPath.startsWith('/__dev__/')) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end('Not Found');
          return;
        }
        next();
      });
      attachMiddleware(previewServer.middlewares);
    },
  };
}

/**
 * Vite's default publicDir copy is intentionally disabled for production builds.
 * This plugin emits the safe public allowlist while excluding internal AI Studio
 * source documents and archived ZIP snapshots from customer-facing deployments.
 */
function radmuxFilteredProductionPublicAssetsPlugin(): Plugin {
  return {
    name: 'radmux-filtered-production-public-assets',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const publicRoot = path.resolve(import.meta.dirname, 'public');
      const existingOutputPaths = new Set(Object.values(bundle).map((item) => item.fileName));

      for (const asset of collectProductionPublicAssets(publicRoot)) {
        if (existingOutputPaths.has(asset.fileName)) {
          throw new Error(`PUBLIC_ASSET_OUTPUT_COLLISION: ${asset.fileName}`);
        }

        this.emitFile({
          type: 'asset',
          fileName: asset.fileName,
          source: fs.readFileSync(asset.absolutePath),
        });
        existingOutputPaths.add(asset.fileName);
      }
    },
  };
}

export default defineConfig(({command}) => {
  const allowedHosts = resolveViteAllowedHosts(process.env);
  return {
    // Expose only the explicitly public Supabase URL and publishable/anon keys
    // already configured on the connected Vercel project. Never expose any
    // generic NEXT_PUBLIC_* variable or Supabase secret/service-role key.
    envPrefix: [
      'VITE_',
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    ],
    // Production builds use the explicit allowlist plugin below; dev keeps Vite's normal publicDir behavior.
    publicDir: command === 'build' ? false : 'public',
    plugins: [
      react(),
      tailwindcss(),
      radmuxLocalApiHealthPlugin(),
      ...(command === 'build' ? [radmuxFilteredProductionPublicAssetsPlugin()] : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts,
    },
  };
});
