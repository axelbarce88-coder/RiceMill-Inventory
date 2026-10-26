'use strict';

/**
 * Duplicate-submission guard for critical POSTs (payments, confirmations, completions). Each form carries a
 * one-time `_idem` key. The first request with a key claims it (unique per user); a repeat while processing
 * gets 409, and a repeat after success is redirected to the original result instead of re-executing.
 * Failed attempts release the key so the user can correct the form and resubmit.
 * Business services additionally guard state transitions (e.g. WHERE status = ...), so this is defence in depth.
 */
const db = require('../database/pool');

function idempotent(scope) {
  return async (req, res, next) => {
    const key = req.body && typeof req.body._idem === 'string' ? req.body._idem : '';
    if (!/^[A-Za-z0-9-]{16,64}$/.test(key) || !req.user) return next();

    try {
      await db.query('INSERT INTO idempotency_records (idem_key, user_id, scope) VALUES (?, ?, ?)', [key, req.user.id, scope]);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
      const prior = await db.queryOne('SELECT status, response_location FROM idempotency_records WHERE user_id = ? AND idem_key = ?', [req.user.id, key]);
      if (prior && prior.status === 'COMPLETED' && prior.response_location) {
        req.session.flash = { type: 'info', message: 'This request was already processed. Showing the original result.' };
        return res.redirect(303, prior.response_location);
      }
      res.status(409);
      return next(Object.assign(new Error('This request is already being processed. Please wait.'), { status: 409, expose: true }));
    }

    res.on('finish', () => {
      const location = res.get('Location');
      const ok = res.statusCode >= 300 && res.statusCode < 400 && location;
      const sql = ok
        ? db.query("UPDATE idempotency_records SET status = 'COMPLETED', response_location = ? WHERE user_id = ? AND idem_key = ?", [location.slice(0, 255), req.user.id, key])
        : db.query('DELETE FROM idempotency_records WHERE user_id = ? AND idem_key = ?', [req.user.id, key]);
      sql.catch(() => {});
    });
    return next();
  };
}

module.exports = { idempotent };
