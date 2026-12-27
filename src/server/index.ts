import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { config, llmEnabled } from './config';
import { closeDatabase, initDatabase } from './db';
import { RealtimeHub } from './hub';
import { Simulator, logSimulatorConfig } from './simulator';
import { registerErrorHandler, registerRoutes } from './routes';

function findClientDir(): string | null {
  const candidates = config.publicDir
    ? [path.resolve(config.publicDir)]
    : [path.resolve(process.cwd(), 'dist/client'), path.resolve(process.cwd(), '../dist/client')];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

async function main(): Promise<void> {
  await initDatabase();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'font-src': ["'self'", 'data:'],
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'manifest-src': ["'self'"],
          'worker-src': ["'self'", 'blob:'],
          'object-src': ["'none'"],
          'base-uri': ["'self'"],
          'frame-ancestors': ["'none'"],
          ...(config.isProduction ? {} : { 'upgrade-insecure-requests': null })
        }
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
    })
  );
  app.use(compression());
  app.use(express.json({ limit: '32kb' }));

  const server = http.createServer(app);
  const hub = new RealtimeHub(server);
  await hub.init();
  const simulator = new Simulator(hub);
  registerRoutes(app, { hub, simulator });

  // Serve the built single-page client from the same long-running service.
  const clientDir = findClientDir();
  if (clientDir) {
    app.use(
      express.static(clientDir, {
        index: false,
        etag: true,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        }
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send('Krikbuzz Live API is running. Build the client with `npm run build` or run Vite on port 5173.');
    });
  }
  registerErrorHandler(app);

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '0.0.0.0', () => resolve());
  });

  await simulator.start();

  console.log(`[server] Krikbuzz Live listening on :${config.port} (${config.nodeEnv})`);
  console.log(
    `[server] HTTP + WS + ${clientDir ? 'client' : 'API-only'} | bus=${hub.busKind} | AI=${
      llmEnabled() ? `${config.llmProvider}:${config.llmProvider === 'groq' ? config.groqModel : config.geminiModel}` : 'not configured (deterministic fallbacks active)'
    }`
  );
  logSimulatorConfig();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received; shutting down`);
    const force = setTimeout(() => process.exit(1), 8000);
    force.unref();
    try {
      await simulator.stop();
      await hub.shutdown();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
        setTimeout(() => {
          server.closeAllConnections?.();
          resolve();
        }, 1500).unref();
      });
      await closeDatabase();
    } catch (err) {
      console.error('[server] shutdown error:', (err as Error).message);
    }
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandled rejection:', reason);
});
