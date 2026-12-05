#!/usr/bin/env bash
# Image server for 360Eye Interior Studio on an Ubuntu VPS (Hostinger KVM 1).
#   Garage v2.6.0 (S3-compatible storage, one node) + Caddy (HTTPS) + ufw firewall.
#   https://img.360eye.tech  public, read only: visitors load images (put Cloudflare's CDN in front)
#   https://s3.360eye.tech   S3 API for uploads from the admin / scripts (needs the access key)
#
# Before running: DNS A records for img.360eye.tech and s3.360eye.tech -> this VPS's IP,
# "DNS only" (grey cloud) if the domain is on Cloudflare, so Caddy can get its certificates.
#
# Run as root:
#   bash setup-image-server.sh                 Garage + Caddy + ufw (only on a VPS with nothing else on ports 80/443)
#   bash setup-image-server.sh --garage-only   Garage only, on internal ports 3900-3903; nothing else on the VPS is
#                                              touched (no web server, no firewall change). Add the two domains to the
#                                              web server you already run (nginx, Traefik, Caddy ...): see the README.
#   BIND_HOST=172.17.0.1 bash setup-image-server.sh --garage-only
#                                              when that web server runs in Docker and cannot reach 127.0.0.1
# Safe to run again: it keeps the existing config, data, bucket and key.
set -euo pipefail

GARAGE_VERSION="v2.6.0"
IMG_DOMAIN="img.360eye.tech"
S3_DOMAIN="s3.360eye.tech"
BUCKET="$IMG_DOMAIN"          # Garage serves a bucket whose name equals the Host header
KEY_NAME="eyeconic-upload"
CAPACITY="40G"                 # ignored by Garage on a single node; the real limit is the free disk space
BIND_HOST="${BIND_HOST:-127.0.0.1}"
GARAGE_ONLY=0
[ "${1:-}" = "--garage-only" ] && GARAGE_ONLY=1

[ "$(id -u)" = 0 ] || { echo "Run as root (sudo bash $0)."; exit 1; }

echo "== Checks"
if [ "$GARAGE_ONLY" = 0 ] && ss -tln | grep -qE ':(80|443)\s'; then
  echo "Ports 80/443 are already in use on this VPS:"; ss -tlnp | grep -E ':(80|443)\s' || true
  echo "Nothing changed. Run again with --garage-only and add the domains to that web server."
  exit 1
fi
if ! systemctl is-active --quiet garage 2>/dev/null; then
  if ss -tln | grep -qE ":(3900|3901|3902|3903)\s"; then
    echo "Ports 3900-3903 (Garage) are already in use:"; ss -tlnp | grep -E ':(3900|3901|3902|3903)\s' || true
    echo "Nothing changed."; exit 1
  fi
fi
df -h / | tail -1 | awk '{print "Free disk space: " $4}'

echo "== Packages"
apt-get update -y
if [ "$GARAGE_ONLY" = 1 ]; then
  apt-get install -y curl openssl
else
  apt-get install -y curl openssl ufw debian-keyring debian-archive-keyring apt-transport-https gnupg
fi

echo "== Garage $GARAGE_VERSION"
if ! /usr/local/bin/garage --version 2>/dev/null | grep -q "${GARAGE_VERSION#v}"; then
  curl -fsSL -o /usr/local/bin/garage "https://garagehq.deuxfleurs.fr/_releases/${GARAGE_VERSION}/x86_64-unknown-linux-musl/garage"
  chmod +x /usr/local/bin/garage
fi
/usr/local/bin/garage --version || true

if [ ! -f /etc/garage.toml ]; then
  cat > /etc/garage.toml <<EOF
metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "lmdb"
replication_factor = 1

# internal ports only; the web server in front is the only way in from outside
rpc_bind_addr = "127.0.0.1:3901"
rpc_public_addr = "127.0.0.1:3901"
rpc_secret = "$(openssl rand -hex 32)"

[s3_api]
s3_region = "garage"
api_bind_addr = "${BIND_HOST}:3900"

[s3_web]
bind_addr = "${BIND_HOST}:3902"

[admin]
api_bind_addr = "127.0.0.1:3903"
admin_token = "$(openssl rand -base64 32)"
metrics_token = "$(openssl rand -base64 32)"
EOF
  echo "Wrote /etc/garage.toml"
else
  echo "Keeping existing /etc/garage.toml"
fi

# its own system user: it can read the config (secrets), other services cannot
id garage >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /var/lib/garage --shell /usr/sbin/nologin garage
chown root:garage /etc/garage.toml
chmod 640 /etc/garage.toml

cat > /etc/systemd/system/garage.service <<'EOF'
[Unit]
Description=Garage Data Store
After=network-online.target
Wants=network-online.target

[Service]
Environment='RUST_LOG=garage=info' 'RUST_BACKTRACE=1'
ExecStart=/usr/local/bin/garage server
User=garage
Group=garage
StateDirectory=garage
StateDirectoryMode=0750
ProtectHome=true
NoNewPrivileges=true
LimitNOFILE=42000
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now garage
systemctl restart garage
for i in $(seq 1 30); do garage status >/dev/null 2>&1 && break; sleep 1; done
garage status

echo "== Layout (one node)"
if [ ! -f /root/.garage-layout-done ]; then
  NODE_ID="$(garage node id 2>/dev/null | head -n1 | cut -d@ -f1)"
  garage layout assign -z dc1 -c "$CAPACITY" "$NODE_ID"
  garage layout apply --version 1
  touch /root/.garage-layout-done
else
  echo "Layout already set."
fi

echo "== Bucket and key"
garage bucket info "$BUCKET" >/dev/null 2>&1 || garage bucket create "$BUCKET"
garage bucket website --allow "$BUCKET"
if ! garage key info "$KEY_NAME" >/dev/null 2>&1; then
  garage key create "$KEY_NAME" | tee /root/garage-upload-key.txt
  chmod 600 /root/garage-upload-key.txt
fi
garage bucket allow --read --write --owner "$BUCKET" --key "$KEY_NAME"

if [ "$GARAGE_ONLY" = 0 ]; then
echo "== Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
cat > /etc/caddy/Caddyfile <<EOF
# Public images: read only (GET/HEAD), cached for a year (URLs carry ?v=<version>),
# CORS open so the studio can draw them on a canvas and the offline worker can store them.
$IMG_DOMAIN {
	encode zstd gzip
	@write not method GET HEAD OPTIONS
	respond @write 405
	header {
		Access-Control-Allow-Origin "*"
		Access-Control-Allow-Methods "GET, HEAD, OPTIONS"
		Cache-Control "public, max-age=31536000, immutable"
		X-Content-Type-Options "nosniff"
		-Server
	}
	@preflight method OPTIONS
	respond @preflight 204
	reverse_proxy 127.0.0.1:3902
}

# S3 API for uploads (signed requests only; Garage checks the key).
$S3_DOMAIN {
	request_body {
		max_size 50MB
	}
	reverse_proxy 127.0.0.1:3900
}
EOF
caddy fmt --overwrite /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

echo "== Firewall"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status
fi

# No backups: decided 2026-12-05 (limited VPS storage). Images can be re-uploaded from studio/catalogue/;
# AI-generated images that exist only here would be lost with the VPS.

if [ "$GARAGE_ONLY" = 1 ]; then
cat <<EOF

== Garage is running (internal only)
Check:   curl -sI -H 'Host: $IMG_DOMAIN' http://$BIND_HOST:3902/   (a 404 is fine until images are uploaded)
Next: in the web server you already run, add
  $IMG_DOMAIN -> http://$BIND_HOST:3902   (keep the Host header; GET/HEAD only; see the README)
  $S3_DOMAIN  -> http://$BIND_HOST:3900   (keep the Host header; allow uploads up to 50 MB)
For nginx: tools/vps/nginx-images.conf, then certbot --nginx -d $IMG_DOMAIN -d $S3_DOMAIN
Upload key: /root/garage-upload-key.txt
EOF
exit 0
fi

cat <<EOF

== Done
Check:   curl -I https://$IMG_DOMAIN/   (a 404 is fine until images are uploaded)
Upload key (also saved in /root/garage-upload-key.txt): copy "Key ID" and "Secret key" into web/.env:
  S3_ENDPOINT=https://$S3_DOMAIN
  S3_REGION=garage
  S3_BUCKET=$BUCKET
  S3_ACCESS_KEY_ID=<Key ID>
  S3_SECRET_ACCESS_KEY=<Secret key>
  IMAGES_PUBLIC_URL=https://$IMG_DOMAIN
Then switch $IMG_DOMAIN to "Proxied" (orange cloud) in Cloudflare, SSL/TLS mode "Full (strict)".
Keep $S3_DOMAIN "DNS only".
EOF
