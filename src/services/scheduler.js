'use strict';

/**
 * In-process background jobs (notification scans, housekeeping). Each run is recorded in job_runs; a failed
 * run raises a CRITICAL notification for administrators. On hosts that suspend idle processes, these jobs
 * only run while the app is awake; scans also run after relevant transactions.
 */
const db = require('../database/pool');
const logger = require('../utils/logger');
const notifications = require('./notificationService');

const timers = [];

async function runJob(name, fn) {
  const r = await db.query("INSERT INTO job_runs (job_name, status) VALUES (?, 'RUNNING')", [name]);
  try {
    await fn();
    await db.query("UPDATE job_runs SET status = 'SUCCEEDED', finished_at = UTC_TIMESTAMP() WHERE id = ?", [r.insertId]);
    await notifications.resolve(null, `job_failed:${name}`);
  } catch (err) {
    logger.error({ err, job: name }, 'background job failed');
    await db.query("UPDATE job_runs SET status = 'FAILED', finished_at = UTC_TIMESTAMP(), error_message = ? WHERE id = ?", [String(err.message).slice(0, 500), r.insertId]);
    await notifications.raise(null, {
      type: 'JOB_FAILED', severity: 'CRITICAL', permission: 'settings.manage', dedupeKey: `job_failed:${name}`,
      title: `Background job failed: ${name}`, message: `The ${name} job failed: ${String(err.message).slice(0, 200)}`, email: true,
    });
  }
}

async function housekeeping() {
  await db.query('DELETE FROM idempotency_records WHERE created_at < UTC_TIMESTAMP() - INTERVAL 2 DAY');
  await db.query('DELETE FROM password_reset_tokens WHERE expires_at < UTC_TIMESTAMP() - INTERVAL 7 DAY');
  await db.query('DELETE FROM job_runs WHERE started_at < UTC_TIMESTAMP() - INTERVAL 90 DAY');
}

function start() {
  const safe = (name, fn) => () => runJob(name, fn).catch((err) => logger.error({ err }, 'job bookkeeping failed'));
  setTimeout(safe('notification-scan', notifications.scanAll), 5000).unref();
  timers.push(setInterval(safe('notification-scan', notifications.scanAll), 15 * 60 * 1000));
  timers.push(setInterval(safe('housekeeping', housekeeping), 6 * 60 * 60 * 1000));
  timers.forEach((t) => t.unref());
}

function stop() {
  while (timers.length) clearInterval(timers.pop());
}

module.exports = { start, stop, runJob, housekeeping };
