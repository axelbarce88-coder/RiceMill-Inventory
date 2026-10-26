# Security

## Controls implemented

| Area | Implementation |
| --- | --- |
| Passwords | bcrypt (12 rounds; 4 in tests only). Minimum 10 characters with letters and numbers, and must not contain the username. Never logged or audited: `auditService.scrub` redacts password, token, session, hash, cookie and csrf keys. |
| Login | Generic failure message for unknown users and wrong passwords alike. Per-account temporary lockout after `security.max_failed_logins` failures (default 5) for `security.lockout_minutes`, shared across instances because it is stored in the DB. Per-IP rate limit of 20 attempts per 15 minutes. All attempts go to `login_attempts`, and last-login time and IP are recorded. |
| Sessions | MySQL-backed `express-session`. Cookie is HttpOnly, SameSite=Lax, and Secure in production. The id is regenerated at login, which also rotates the CSRF token. Idle timeout comes from `security.session_timeout_minutes` and is enforced on the server. Logout destroys the session. A password change or admin reset bumps `session_version`, ending all other sessions. Deactivated users are signed out on their next request. Session rows are excluded from backups. |
| Password reset | Admin reset forces a change at next login. Optional e-mail recovery (only when SMTP is configured) uses single-use, hashed, expiring tokens, rate-limited to 5 per hour. |
| Authorization | Permission codes (`src/config/permissions.js`), nine default roles, per-role editing and per-user ALLOW/DENY overrides. **Every** route calls `requirePermission` on the server, and the UI only hides what the server already blocks. Super Admin cannot be restricted, and the last active Super Admin cannot be removed or deactivated. |
| CSRF | Synchronizer token per session on every non-GET request (`_csrf` field or `X-CSRF-Token` header). Multipart forms pass it in the query string. |
| Input validation | Zod schemas for every form. Unknown fields are stripped (mass-assignment protection). Decimals stay strings with fixed scale, and dates, ids and enums are strictly validated. |
| SQL injection | Prepared statements only (`execute` with placeholders). Sort columns come from whitelists, and LIMIT/OFFSET are validated integers. LIKE wildcards in user input are escaped. |
| XSS | EJS `<%= %>` escaping for all user data. CSP `script-src 'self'` with no inline scripts or styles. Client-side HTML templates escape values. |
| Headers | Helmet: CSP, `frame-ancestors 'none'`, nosniff, `Referrer-Policy: same-origin`, HSTS in production. `X-Powered-By` is removed. Authenticated pages are sent with `Cache-Control: no-store`. |
| Uploads | Multer in memory with a size limit (`UPLOAD_MAX_MB`, default 5). Only PDF, PNG, JPEG and WebP are allowed, and the extension, declared MIME type **and** file signature must all agree. Files are stored outside `/public` under random names. Downloads go through a permission check per owning record, with `nosniff`, a sandbox CSP, and `Content-Disposition: attachment` for PDFs. Stored names are validated with a regex and paths are confined to the upload directory. |
| Errors | Clients get safe messages plus a request id. Stack traces, SQL and driver errors are only logged. |
| Request limits | Body size limits (forms 200 KB, JSON 100 KB) and a limit on the number of form fields. Separate rate limits for sensitive operations and report exports. |
| Exports | Need the `reports.export` permission, are rate-limited, are limited to `reports.max_range_days`, are capped at 20,000 rows and are audited (`report.exported`). CSV cells starting with `= + - @` are neutralised against spreadsheet formula injection. |
| Database | Separate owner (DDL) and runtime (DML) accounts. Per-table grants: the runtime user has only SELECT/INSERT on `audit_logs` and `login_attempts`. Foreign keys, `CHECK` and `UNIQUE` constraints. |
| Audit trail | Append-only `audit_logs`: user, action, entity, request id, IP, before/after (scrubbed), reason and approver. `BEFORE UPDATE/DELETE` triggers raise an error, and the runtime grants forbid UPDATE/DELETE. |
| Payments | Idempotency keys, unique active references, void-by-reversal. No card numbers or bank credentials are stored or requested. |
| Secrets | Only in `.env`, which is git-ignored and validated at start. `.env.example` contains placeholders only. Production refuses placeholder secrets. There are no default user accounts. |
| Dependencies | Exact versions pinned (package-lock). `npm run audit:deps` reported 0 known vulnerabilities in production dependencies on 26 Oct 2026. |

## Tamper evidence: limits

The audit log is protected by application permissions, restricted grants and triggers. **A database administrator with sufficient privileges (owner or root) can still drop the triggers and change or delete rows.** If you need stronger guarantees, do one or more of the following:

- ship logs to an external write-once store (for example syslog to a separate host, or object storage with object lock);
- regularly export audit rows with a hash chain or signed digests and keep them off-site;
- restrict and monitor use of the owner and root accounts, and enable MySQL audit logging or binary-log retention on the server.

## Remaining risks and limitations

1. **Single-process rate limiting.** The IP rate limiters keep their counters in memory, per process. If you run several instances behind a load balancer, put a shared store (Redis) in front of them. The per-account lockout is already shared through the DB.
2. **No multi-factor authentication.** Consider an authenticating reverse proxy or adding TOTP before exposing the app to the internet.
3. **E-mail password recovery** depends on the security of the mailbox. Leave SMTP unset to allow only administrator resets.
4. **Uploads are not malware-scanned.** Type checks stop disguised executables and HTML, but a malicious PDF is still a PDF. Downloads are attachments, never rendered in the app origin. Add ClamAV scanning if staff open files from unknown sources.
5. **Backups hold all business and personal data.** Protect `BACKUP_ENCRYPTION_KEY` and the backup directory (see BACKUP_AND_RECOVERY.md).
6. **Data retention.** Login attempts and audit logs are kept indefinitely; the Philippine Data Privacy Act (RA 10173) requires a documented retention period. Customer and supplier records can be archived but not erased, because transactions reference them. Define a retention policy, and if needed add a scheduled purge of `login_attempts` older than the policy, run with the owner account.
7. **Personal data minimisation.** Only names, contacts, address and TIN are stored for parties. Do not put sensitive personal information in free-text notes.
8. **Accounting.** Profit figures are management estimates (see BUSINESS_RULES.md), not audited statements.

## Production checklist

- [ ] `NODE_ENV=production`, a strong unique `SESSION_SECRET`, and `TRUST_PROXY` matching the proxy chain.
- [ ] HTTPS only (TLS 1.2+), with HTTP redirected to HTTPS at the proxy. Cookies are then `Secure` and HSTS is sent.
- [ ] Separate owner and runtime MySQL users with strong passwords, `npm run db:grants` run after every migration, and the runtime user restricted to the app host.
- [ ] MySQL not reachable from the internet; TLS (`DB_SSL=true`) for hosted databases.
- [ ] First admin created with `npm run setup:admin`; no demo data in production; the demo seed is never run there.
- [ ] Role permissions reviewed in Users → Roles. Self-approval stays off.
- [ ] `BACKUP_ENCRYPTION_KEY` set and stored off the server. Daily backup scheduled and a restore drill done (BACKUP_AND_RECOVERY.md).
- [ ] `UPLOAD_DIR` and `BACKUP_DIR` on persistent storage, outside the web root, readable only by the service account.
- [ ] Logs shipped and retained according to policy; alerting on `level >= 50` and on `JOB_FAILED` notifications.
- [ ] `npm run audit:deps` clean, and OS and MySQL patches applied.
- [ ] A data-retention period documented and applied (RA 10173).
