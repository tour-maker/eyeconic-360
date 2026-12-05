#!/usr/bin/env bash
# Studio website + admin on the VPS (replaces Vercel). Run as root on the VPS; safe to run again.
# Does NOT touch other services: it adds one system user, one systemd service (port 127.0.0.1:4010)
# and one nginx site. HTTPS: certbot for studio.360eye.tech only.
#   /opt/eyeconic/web/dist, dist-server   built site and server (replaced on every deploy)
#   /opt/eyeconic/studio, web/public/studio   live catalogue and rooms the admin writes (never overwritten by a deploy)
#   /opt/eyeconic/leads                   visitor leads (until they move to Supabase)
#   /etc/eyeconic.env                     secrets, readable by root and the service only
set -euo pipefail
DOMAIN="studio.360eye.tech"
APP=/opt/eyeconic
PORT=4010
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }

if ! systemctl is-active --quiet eyeconic-studio 2>/dev/null && ss -tln | grep -qE "127.0.0.1:$PORT\s"; then
  echo "Port $PORT is in use by something else. Nothing changed."; exit 1
fi

id eyeconic >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$APP" --shell /usr/sbin/nologin eyeconic
mkdir -p "$APP/web/dist" "$APP/web/dist-server" "$APP/web/public" "$APP/studio" "$APP/leads"
chown -R eyeconic:eyeconic "$APP"

[ -f /etc/eyeconic.env ] || { touch /etc/eyeconic.env; }
chown root:eyeconic /etc/eyeconic.env; chmod 640 /etc/eyeconic.env

cat > /etc/systemd/system/eyeconic-studio.service <<EOF
[Unit]
Description=360Eye Interior Studio (site + admin API)
After=network-online.target
Wants=network-online.target

[Service]
User=eyeconic
Group=eyeconic
WorkingDirectory=$APP/web
EnvironmentFile=/etc/eyeconic.env
Environment=PORT=$PORT HOST=127.0.0.1 NODE_ENV=production LEADS_DIR=$APP/leads
ExecStart=/usr/bin/node $APP/web/dist-server/server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable eyeconic-studio

if [ ! -e /etc/nginx/sites-available/$DOMAIN ]; then
cat > /etc/nginx/sites-available/$DOMAIN <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    client_max_body_size 60m;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
EOF
  ln -sf /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
  if nginx -t; then systemctl reload nginx; else rm -f /etc/nginx/sites-enabled/$DOMAIN; echo "nginx test failed: site removed, nothing changed"; exit 1; fi
  certbot --nginx --non-interactive --redirect --cert-name $DOMAIN -d $DOMAIN
  nginx -t && systemctl reload nginx
else
  echo "nginx site for $DOMAIN already exists: left as it is."
fi
# daily keep-awake for the Supabase free plan (it pauses after ~7 days without activity)
echo "17 3 * * * root curl -fsS -m 30 http://127.0.0.1:$PORT/healthz/db >> /var/log/eyeconic-ping.log 2>&1" > /etc/cron.d/eyeconic-ping
chmod 644 /etc/cron.d/eyeconic-ping
echo "Setup done. Now deploy from your PC: bash tools/vps/deploy.sh --seed"
