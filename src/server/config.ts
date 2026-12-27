import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Load .env for local development without making it mandatory in production.
try {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const loadEnvFile = (process as NodeJS.Process & { loadEnvFile?: (p?: string) => void }).loadEnvFile;
    if (typeof loadEnvFile === 'function') loadEnvFile(envPath);
  }
} catch {
  // Ignore malformed .env here; required values are validated below.
}

function intEnv(name: string, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return !['0', 'false', 'off', 'no'].includes(raw.toLowerCase());
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test' || process.env.VITEST === 'true';

const configuredJwtSecret = process.env.JWT_SECRET || '';
// Never fall back to a fixed secret: production must configure one, development gets an ephemeral
// per-process secret so tokens cannot be forged with a value known from source code.
const jwtSecret = configuredJwtSecret || (isProduction ? '' : crypto.randomBytes(32).toString('hex'));
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 characters (required in production).');
}
if (!configuredJwtSecret && !isProduction) {
  console.warn('[config] JWT_SECRET is not set; using an ephemeral random secret for this development process.');
}

const databaseUrl =
  process.env.DATABASE_URL ||
  (isProduction ? '' : 'postgres://krikbuzz:krikbuzz_dev@127.0.0.1:5432/krikbuzz');
if (!databaseUrl) throw new Error('DATABASE_URL is required in production.');

const explicitProvider = (process.env.LLM_PROVIDER ?? '').toLowerCase();
const groqKey = process.env.GROQ_API_KEY ?? '';
const geminiKey = process.env.GEMINI_API_KEY ?? '';
const llmProvider: 'groq' | 'gemini' | 'none' =
  explicitProvider === 'groq' || explicitProvider === 'gemini'
    ? explicitProvider
    : explicitProvider === 'none'
      ? 'none'
      : groqKey
        ? 'groq'
        : geminiKey
          ? 'gemini'
          : 'none';

export const config = {
  nodeEnv,
  isProduction,
  isTest,
  port: intEnv('PORT', 8080, 1, 65535),
  databaseUrl,
  databasePoolMax: intEnv('DB_POOL_MAX', 20, 1, 100),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  trustProxy: boolEnv('TRUST_PROXY', false),

  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.dev').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@12345',
  adminName: process.env.ADMIN_NAME || 'Krikbuzz Admin',
  fanEmail: (process.env.FAN_EMAIL || 'fan@krikbuzz.dev').trim().toLowerCase(),
  fanPassword: process.env.FAN_PASSWORD || 'Fan@12345',
  fanName: process.env.FAN_NAME || 'Demo Fan',

  simEnabled: boolEnv('SIM_ENABLED', true),
  simIntervalMs: intEnv('SIM_INTERVAL_MS', 2000, 500, 10000),
  simulatorUseLeaderLock: boolEnv('SIM_LEADER_LOCK', true),

  redisUrl: process.env.REDIS_URL || '',

  llmProvider,
  groqKey,
  groqModel: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b',
  groqBaseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
  geminiKey,
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  geminiBaseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
  llmTimeoutMs: intEnv('LLM_TIMEOUT_MS', 4500, 500, 30000),
  llmMaxCallsPerMinute: intEnv('LLM_MAX_CALLS_PER_MINUTE', 18, 0, 600),
  llmCommentaryEnabled: boolEnv('LLM_COMMENTARY_ENABLED', true),
  llmModerationEnabled: boolEnv('LLM_MODERATION_ENABLED', true),
  llmAskEnabled: boolEnv('LLM_ASK_ENABLED', true),
  llmSummaryEnabled: boolEnv('LLM_SUMMARY_ENABLED', true),

  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.dev',

  wsHeartbeatMs: intEnv('WS_HEARTBEAT_MS', 15000, 3000, 60000),
  wsMaxBufferedBytes: intEnv('WS_MAX_BUFFERED_BYTES', 2 * 1024 * 1024, 65536, 64 * 1024 * 1024),
  chatWindowMs: 10_000,
  chatMaxMessages: 5,
  chatMaxLength: 280,
  askRateLimitPerMinute: intEnv('ASK_RATE_LIMIT_PER_MINUTE', 30, 1, 1000),
  publicDir: process.env.PUBLIC_DIR || ''
} as const;

export type AppConfig = typeof config;

export function llmEnabled(): boolean {
  return (
    config.llmProvider === 'groq' ? Boolean(config.groqKey) : config.llmProvider === 'gemini' ? Boolean(config.geminiKey) : false
  );
}
