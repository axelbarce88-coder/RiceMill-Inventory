'use strict';

const path = require('path');
const { z } = require('zod');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes'].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_BASE_URL: z.string().default('http://localhost:3000'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  LOG_LEVEL: z.string().default('info'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(''),
  DB_CONNECTION_LIMIT: z.coerce.number().int().positive().default(10),
  DB_SSL: bool(false),
  DB_SSL_CA: z.string().optional(),
  MIGRATION_DB_USER: z.string().optional(),
  MIGRATION_DB_PASSWORD: z.string().optional(),
  TEST_DB_NAME: z.string().default('ricemill_test'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_COOKIE_NAME: z.string().default('rmp.sid'),
  UPLOAD_DIR: z.string().default('./storage/uploads'),
  UPLOAD_MAX_MB: z.coerce.number().positive().max(50).default(5),
  BACKUP_DIR: z.string().default('./backups'),
  BACKUP_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || /^[0-9a-fA-F]{64}$/.test(v), 'BACKUP_ENCRYPTION_KEY must be 64 hex characters'),
  MYSQLDUMP_PATH: z.string().default('mysqldump'),
  MYSQL_CLIENT_PATH: z.string().default('mysql'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  ADMIN_USERNAME: z.string().optional(),
  ADMIN_FULL_NAME: z.string().optional(),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Fail fast: never start with an incomplete security configuration.
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const env = parsed.data;
const root = path.resolve(__dirname, '../..');
const isTest = env.NODE_ENV === 'test';

if (env.NODE_ENV === 'production' && /replace|change-me/i.test(env.SESSION_SECRET)) {
  throw new Error('SESSION_SECRET still contains a placeholder value');
}

module.exports = {
  env: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  isTest,
  port: env.PORT,
  baseUrl: env.APP_BASE_URL.replace(/\/$/, ''),
  trustProxy: env.TRUST_PROXY,
  logLevel: isTest ? 'silent' : env.LOG_LEVEL,
  root,
  db: {
    host: env.DB_HOST,
    port: env.DB_PORT,
    database: isTest ? env.TEST_DB_NAME : env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    connectionLimit: env.DB_CONNECTION_LIMIT,
    ssl: env.DB_SSL ? { ca: env.DB_SSL_CA ? require('fs').readFileSync(env.DB_SSL_CA) : undefined, rejectUnauthorized: true } : undefined,
  },
  migrationDb: {
    user: env.MIGRATION_DB_USER || env.DB_USER,
    password: env.MIGRATION_DB_USER ? env.MIGRATION_DB_PASSWORD || '' : env.DB_PASSWORD,
  },
  testDbName: env.TEST_DB_NAME,
  prodDbName: env.DB_NAME,
  session: {
    secret: env.SESSION_SECRET,
    cookieName: env.SESSION_COOKIE_NAME,
  },
  uploads: {
    dir: path.resolve(root, env.UPLOAD_DIR),
    maxBytes: Math.round(env.UPLOAD_MAX_MB * 1024 * 1024),
  },
  backup: {
    dir: path.resolve(root, env.BACKUP_DIR),
    encryptionKey: env.BACKUP_ENCRYPTION_KEY || null,
    mysqldump: env.MYSQLDUMP_PATH,
    mysql: env.MYSQL_CLIENT_PATH,
  },
  smtp: {
    enabled: Boolean(env.SMTP_HOST),
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    from: env.SMTP_FROM,
  },
  // First Super Admin, created at startup only while none exists (src/services/adminBootstrap.js)
  admin: {
    username: env.ADMIN_USERNAME || '',
    fullName: env.ADMIN_FULL_NAME || 'Administrator',
    email: env.ADMIN_EMAIL || null,
    password: env.ADMIN_PASSWORD || '',
  },
  bcryptRounds: isTest ? 4 : 12,
};
