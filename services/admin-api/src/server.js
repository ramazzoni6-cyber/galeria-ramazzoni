import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createGoTrue } from './gotrue.js';
import { createLogger } from './log.js';
import { SessionStore } from './sessions.js';

// Carrega services/admin-api/.env (ignorado pelo Git) quando existir; variáveis já definidas prevalecem.
try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch (e) {
  if (e?.code !== 'ENOENT') throw e;
}

const config = loadConfig();
const log = createLogger();
const gotrue = createGoTrue({
  supabaseUrl: config.supabaseUrl,
  publishableKey: config.publishableKey,
  timeoutMs: config.upstreamTimeoutMs,
});
const sessions = new SessionStore({ idleMs: config.idleMs, maxMs: config.maxMs, key: config.sessionKey });
const handler = createApp({ config, gotrue, log, sessions });

const server = createServer(handler);
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

setInterval(() => sessions.sweep(), 60_000).unref();

// Encerramento limpo (deploy/reinício): para de aceitar conexões e deixa terminar as em andamento.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    log('admin_api_stopping', { signal: sig });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}

server.listen(config.port, config.host, () => {
  log('admin_api_started', { host: config.host, port: config.port, cookieSecure: config.cookieSecure, production: config.production });
});
