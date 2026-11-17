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
        void identityBootstrapHandler(req, res);
        return;
      }
      if (requestPath === '/api/v1/identity/me' || requestPath === '/api/v1/identity/me/') {
        void identityMeHandler(req, res);
        return;
      }
      if (
        requestPath === '/api/v1/events/stream' ||
        requestPath === '/api/v1/events/stream/'
      ) {
        void eventsStreamHandler(req, res);
        return;
      }
      if (requestPath.startsWith('/api/v1/')) {
        void v1RouterHandler(req, res);
        return;
      }
      next();
    });
  };

  return {
    name: 'radmux-local-api-health',
    configureServer(server) {
      ensureLocalFirebaseProjectEnv();
      if (
        process.env.NODE_ENV !== 'production' &&
        process.env.RADMUX_ENABLE_V1_SANDBOX === undefined
      ) {
        process.env.RADMUX_ENABLE_V1_SANDBOX = 'true';
      }
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(previewServer) {
      ensureLocalFirebaseProjectEnv();
      attachMiddleware(previewServer.middlewares);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), radmuxLocalApiHealthPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
