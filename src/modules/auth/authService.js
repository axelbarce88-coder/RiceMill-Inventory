'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const config = require('../../config');
const db = require('../../database/pool');
const users = require('../users/userRepository');
const settings = require('../../services/settingsService');
const audit = require('../../services/auditService');
const notifications = require('../../services/notificationService');
const mail = require('../../services/mailService');
const { ValidationError } = require('../../utils/errors');

// Dummy hash so unknown usernames take the same time as wrong passwords (no account enumeration by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-for-timing', config.bcryptRounds);

const GENERIC_FAILURE = 'Invalid username or password.';

/** Password policy: 10-128 characters, at least one letter and one digit, not the username. */
function validatePassword(password, username = '') {
  const errors = {};
  if (typeof password !== 'string' || password.length < 10) errors.password = 'Password must be at least 10 characters.';
  else if (password.length > 128) errors.password = 'Password must be at most 128 characters.';
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = 'Password must contain letters and numbers.';
  else if (username && password.toLowerCase().includes(username.toLowerCase())) errors.password = 'Password must not contain the username.';
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

async function hashPassword(password) {
  return bcrypt.hash(password, config.bcryptRounds);
}

async function recordAttempt({ username, userId = null, ip, userAgent, success, reason = null }) {
  await db.query(
    'INSERT INTO login_attempts (username_attempted, user_id, ip_address, user_agent, success, failure_reason) VALUES (?, ?, ?, ?, ?, ?)',
    [String(username).slice(0, 100), userId, ip || null, userAgent ? String(userAgent).slice(0, 255) : null, success ? 1 : 0, reason]
  );
}

/**
 * Verifies credentials. Returns the user on success or throws ValidationError with a GENERIC message.
 * Applies per-account temporary lockout after N consecutive failures (shared by all app instances).
 */
async function authenticate({ username, password, ip, userAgent }) {
  const uname = String(username || '').trim().toLowerCase();
  const pwd = String(password || '');
  const fail = (reason, userId = null) => recordAttempt({ username: uname || '(blank)', userId, ip, userAgent, success: false, reason });

  if (!uname || !pwd || uname.length > 50 || pwd.length > 128) {
    await bcrypt.compare('x', DUMMY_HASH);
    await fail('INVALID_INPUT');
    throw new ValidationError({ _form: GENERIC_FAILURE }, GENERIC_FAILURE);
  }

  const user = await users.findForLogin(uname);
  const ok = await bcrypt.compare(pwd, user ? user.password_hash : DUMMY_HASH);
  if (!user) {
    await fail('UNKNOWN_USER');
    throw new ValidationError({ _form: GENERIC_FAILURE }, GENERIC_FAILURE);
  }

  const lockedUntil = user.locked_until ? new Date(`${user.locked_until.replace(' ', 'T')}Z`) : null;
  if (lockedUntil && lockedUntil > new Date()) {
    await fail('LOCKED', user.id);
    throw new ValidationError({ _form: GENERIC_FAILURE }, GENERIC_FAILURE);
  }
  if (!ok || !Number(user.is_active)) {
    await fail(!ok ? 'BAD_PASSWORD' : 'INACTIVE', user.id);
    if (!ok) {
      const max = Number(await settings.get('security.max_failed_logins', '5'));
      const minutes = Number(await settings.get('security.lockout_minutes', '15'));
      await db.query('UPDATE users SET failed_login_count = failed_login_count + 1 WHERE id = ?', [user.id]);
      const row = await db.queryOne('SELECT failed_login_count FROM users WHERE id = ?', [user.id]);
      if (Number(row.failed_login_count) >= max) {
        await db.query('UPDATE users SET locked_until = UTC_TIMESTAMP() + INTERVAL ? MINUTE, failed_login_count = 0 WHERE id = ?', [minutes, user.id]);
        await audit.log(null, { userId: null, username: uname, ip }, { action: 'auth.account_locked', entityType: 'user', entityId: user.id, reason: `${max} consecutive failed logins` });
        await notifications.raise(null, {
          type: 'SECURITY', severity: 'CRITICAL', permission: 'users.manage', dedupeKey: `account_locked:${user.id}:${new Date().toISOString().slice(0, 13)}`,
          title: `Account temporarily locked: ${user.username}`, message: `${max} consecutive failed sign-in attempts (last from ${ip || 'unknown IP'}). Locked for ${minutes} minutes.`,
          link: `/users/${user.id}`, email: true,
        });
      }
    }
    throw new ValidationError({ _form: GENERIC_FAILURE }, GENERIC_FAILURE);
  }

  await db.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(), last_login_ip = ? WHERE id = ?', [ip || null, user.id]);
  await recordAttempt({ username: uname, userId: user.id, ip, userAgent, success: true });
  delete user.password_hash;
  return user;
}

/**
 * Changes a password and increments session_version, which invalidates every other session of the user.
 * The caller re-binds the current session to the new version.
 */
async function changePassword(tx, userId, newPassword, { mustChange = false } = {}) {
  const u = await tx.queryOne('SELECT username FROM users WHERE id = ?', [userId]);
  validatePassword(newPassword, u.username);
  const hash = await hashPassword(newPassword);
  await tx.query(
    'UPDATE users SET password_hash = ?, must_change_password = ?, session_version = session_version + 1, password_changed_at = UTC_TIMESTAMP(), failed_login_count = 0, locked_until = NULL WHERE id = ?',
    [hash, mustChange ? 1 : 0, userId]
  );
  const row = await tx.queryOne('SELECT session_version FROM users WHERE id = ?', [userId]);
  return Number(row.session_version);
}

async function verifyCurrentPassword(userId, password) {
  const row = await db.queryOne('SELECT password_hash FROM users WHERE id = ?', [userId]);
  return Boolean(row) && bcrypt.compare(String(password || ''), row.password_hash);
}

// ---------- Optional e-mail password recovery (only when SMTP is configured) ----------

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function requestPasswordReset(identifier, ip) {
  if (!mail.isConfigured()) return;
  const id = String(identifier || '').trim().toLowerCase().slice(0, 150);
  const user = await db.queryOne('SELECT id, username, email, is_active FROM users WHERE (username = ? OR email = ?) AND email IS NOT NULL', [id, id]);
  if (!user || !Number(user.is_active)) return; // Same response either way.
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND used_at IS NULL', [user.id]);
  await db.query('INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL 30 MINUTE)', [user.id, sha256(token)]);
  await audit.log(null, { userId: null, username: user.username, ip }, { action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id });
  await mail.send({
    to: user.email,
    subject: 'RiceMill Pro password reset',
    text: `A password reset was requested for ${user.username}.\n\nOpen this link within 30 minutes to choose a new password:\n${config.baseUrl}/reset-password/${token}\n\nIf you did not request this, ignore this e-mail.`,
  });
}

async function findResetToken(token) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(String(token || ''))) return null;
  return db.queryOne('SELECT * FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()', [sha256(token)]);
}

async function resetWithToken(token, newPassword, ip) {
  return db.withTransaction(async (tx) => {
    const row = await tx.queryOne('SELECT * FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP() FOR UPDATE', [sha256(token)]);
    if (!row) throw new ValidationError({ _form: 'This reset link is invalid or has expired.' });
    await changePassword(tx, row.user_id, newPassword);
    await tx.query('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [row.id]);
    await audit.log(tx, { userId: row.user_id, username: null, ip }, { action: 'auth.password_reset_completed', entityType: 'user', entityId: row.user_id });
  });
}

module.exports = { authenticate, validatePassword, hashPassword, changePassword, verifyCurrentPassword, requestPasswordReset, findResetToken, resetWithToken, GENERIC_FAILURE };
