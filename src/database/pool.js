'use strict';

const mysql = require('mysql2/promise');
const config = require('../config');

let pool = null;

function connectionOptions(overrides = {}) {
  return {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    ssl: config.db.ssl,
    // Store and read all DATETIME values as UTC; DATE columns are business (Asia/Manila) calendar dates.
    timezone: 'Z',
    dateStrings: true,
    // DECIMAL columns are returned as strings so money and weights never pass through floating point.
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    charset: 'utf8mb4',
    multipleStatements: false,
    ...overrides,
  };
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      ...connectionOptions(),
      connectionLimit: config.db.connectionLimit,
      waitForConnections: true,
      queueLimit: 0,
      enableKeepAlive: true,
    });
    pool.on('connection', (conn) => {
      conn.query("SET time_zone = '+00:00'");
      conn.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION,ONLY_FULL_GROUP_BY'");
    });
  }
  return pool;
}

async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

/**
 * Runs fn inside a single InnoDB transaction. The callback receives a connection whose
 * query helpers mirror the pool helpers. Any thrown error rolls the whole unit back.
 */
async function withTransaction(fn, { isolation = 'READ COMMITTED', retries = 2 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runTransaction(fn, isolation);
    } catch (err) {
      // InnoDB rolled the whole transaction back; it is safe to run it again from the start.
      if (attempt < retries && (err.code === 'ER_LOCK_DEADLOCK' || err.code === 'ER_LOCK_WAIT_TIMEOUT')) continue;
      throw err;
    }
  }
}

async function runTransaction(fn, isolation) {
  const conn = await getPool().getConnection();
  const tx = {
    conn,
    async query(sql, params = []) {
      const [rows] = await conn.execute(sql, params);
      return rows;
    },
    async queryOne(sql, params = []) {
      const [rows] = await conn.execute(sql, params);
      return rows[0] || null;
    },
  };
  try {
    await conn.query(`SET TRANSACTION ISOLATION LEVEL ${isolation}`);
    await conn.beginTransaction();
    const result = await fn(tx);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      /* connection may already be broken; the original error is more useful */
    }
    throw err;
  } finally {
    conn.release();
  }
}

/** Builds a `?, ?, ?` placeholder list for IN clauses. */
function placeholders(n) {
  return new Array(n).fill('?').join(', ');
}

async function closePool() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

module.exports = { getPool, query, queryOne, withTransaction, placeholders, closePool, connectionOptions };
