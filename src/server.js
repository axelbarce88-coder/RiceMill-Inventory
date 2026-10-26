'use strict';

const config = require('./config');
const logger = require('./utils/logger');
const { createApp } = require('./app');
const db = require('./database/pool');
const scheduler = require('./services/scheduler');

async function main() {
  try {
    await db.query('SELECT 1');
  } catch (err) {
    logger.fatal({ err: { message: err.message, code: err.code } }, 'Cannot connect to MySQL. Check DB_* settings in .env and that the server is running.');
    process.exit(1);
  }
  const pending = await db.query("SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'");
  if (!Number(pending[0].c)) {
    logger.fatal('Database schema not found. Run "npm run migrate" first.');
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(config.port, () => logger.info(`RiceMill Pro listening on http://localhost:${config.port} (${config.env})`));
  scheduler.start();

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    scheduler.stop();
    server.close(async () => {
      try {
        app.locals.store.close();
        await db.closePool();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
