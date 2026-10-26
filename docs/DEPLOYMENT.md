# Deployment

## Topology

```
browser ──HTTPS──> reverse proxy (nginx / Caddy / IIS, TLS) ──HTTP 127.0.0.1:3000──> node src/server.js ──TLS?──> MySQL 8
                                                                     │
                                                       persistent disk: UPLOAD_DIR, BACKUP_DIR, logs
```

The app process is stateless apart from `UPLOAD_DIR`. Sessions, notifications and all business data live in MySQL.

## Linux server (Ubuntu example)

```bash
sudo adduser --system --group ricemill
sudo mkdir -p /opt/ricemill-pro /var/lib/ricemill/{uploads,backups}
sudo chown -R ricemill:ricemill /opt/ricemill-pro /var/lib/ricemill
sudo chmod 700 /var/lib/ricemill/backups
# deploy code to /opt/ricemill-pro, then as the ricemill user:
npm ci --omit=dev        # tailwindcss/chart.js/lucide are devDependencies: build on a build machine or run `npm ci` + `npm run build` first
NODE_ENV=production npm run build
npm run migrate && npm run db:grants && npm run setup:admin
```

`.env` (mode 0600, owner ricemill): `NODE_ENV=production`, `PORT=3000`, `TRUST_PROXY=1`, `APP_BASE_URL=https://mill.example.ph`, `UPLOAD_DIR=/var/lib/ricemill/uploads`, `BACKUP_DIR=/var/lib/ricemill/backups`, plus the DB and secrets settings.

**systemd** `/etc/systemd/system/ricemill.service`:

```ini
[Unit]
Description=RiceMill Pro
After=network.target mysql.service

[Service]
User=ricemill
WorkingDirectory=/opt/ricemill-pro
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
Environment=NODE_ENV=production
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=/var/lib/ricemill

[Install]
WantedBy=multi-user.target
```

**nginx** (TLS from Let's Encrypt/certbot):

```nginx
server { listen 80; server_name mill.example.ph; return 301 https://$host$request_uri; }
server {
  listen 443 ssl http2;
  server_name mill.example.ph;
  ssl_certificate     /etc/letsencrypt/live/mill.example.ph/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/mill.example.ph/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  client_max_body_size 6m;            # slightly above UPLOAD_MAX_MB
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Request-Id $request_id;
  }
}
```

## Windows server

- Install Node.js LTS and MySQL 8, clone or copy the app to `C:\ricemill-pro`, and complete README steps 2–6.
- Run as a service with [NSSM](https://nssm.cc): `nssm install RiceMillPro "C:\Program Files\nodejs\node.exe" src\server.js`, set *AppDirectory* to `C:\ricemill-pro` and add `NODE_ENV=production` to its environment.
- Terminate TLS with IIS (URL Rewrite + ARR reverse proxy) or Caddy for Windows. Set `TRUST_PROXY=1`.
- Schedule backups with Task Scheduler (BACKUP_AND_RECOVERY.md).

## Hosted Node.js and MySQL services

The app runs on any host that provides a long-running Node.js 22 process and a MySQL 8 database, for example a VPS, a container platform, or a PaaS with a managed MySQL add-on.

- **Persistence:** many PaaS and container hosts have an *ephemeral filesystem* that is wiped on restart or redeploy. Never keep `UPLOAD_DIR` or backups there. Use a persistent volume, or change the attachment storage to object storage before relying on such a host. Business data must live in the managed MySQL, not on the container disk.
- **Scheduled jobs:** in-process notification scans only run while the process is awake. Hosts that sleep idle apps delay them. Backups must be scheduled with the platform's cron or scheduler feature, or from another machine.
- **MySQL:** set `DB_SSL=true` (and `DB_SSL_CA` if the provider gives a CA bundle). Create separate owner and runtime users if the provider allows it. Some managed services restrict `GRANT`; in that case give the runtime user the narrowest rights the provider supports, and note that the audit-log protection then relies on the triggers and the application.
- **Free tiers:** availability, database size and persistence, connection limits, sleeping behaviour, backup retention and pricing **depend on the provider and change over time**. Check the current terms before relying on a free tier for business records, and do not use one without tested off-site backups.

## Upgrades

1. Take a backup (`npm run db:backup`).
2. Deploy the new code, then run `npm ci` and `npm run build`.
3. Run `npm run migrate`, then `npm run db:grants`.
4. Restart the service and check `GET /health` and the dashboard.
5. If something goes wrong: restore the backup and redeploy the previous version (BACKUP_AND_RECOVERY.md → Migration rollback strategy).
