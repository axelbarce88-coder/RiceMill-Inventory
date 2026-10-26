'use strict';

const config = require('../config');
const logger = require('../utils/logger');

let transporter = null;

/** True when SMTP is configured in the environment. E-mail is optional; nothing core depends on it. */
function isConfigured() {
  return config.smtp.enabled;
}

function getTransporter() {
  if (!transporter) {
    const nodemailer = require('nodemailer');
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
    });
  }
  return transporter;
}

/** Sends a plain-text e-mail. Failures are logged and reported as false; they never break the caller. */
async function send({ to, subject, text }) {
  if (!isConfigured() || !to) return false;
  try {
    await getTransporter().sendMail({ from: config.smtp.from || config.smtp.user, to, subject, text });
    return true;
  } catch (err) {
    logger.warn({ err: { message: err.message } }, 'e-mail send failed');
    return false;
  }
}

module.exports = { isConfigured, send };
