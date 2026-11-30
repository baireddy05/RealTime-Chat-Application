#!/usr/bin/env bash
set -euo pipefail

# Add 2 GB swap first if none exists (protects 1 GB E2.1.Micro instances during npm install)
if [ "$(swapon --show | wc -l)" -le 1 ] && [ ! -f /swapfile ]; then
  echo "==> Creating 2 GB swapfile..."
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> Installing base prerequisites..."
sudo DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 install -y --no-install-recommends curl gnupg ca-certificates iptables-persistent

# Oracle Ubuntu images pre-load restrictive iptables rules that block 80/443 even after OCI Security List edits
echo "==> Opening HTTP (80) and HTTPS (443) in iptables..."
for PORT in 80 443; do
  if ! sudo iptables -C INPUT -m state --state NEW -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null; then
    REJECT_LINE=$(sudo iptables -L INPUT --line-numbers -n | awk 'NR>2 && ($2=="REJECT" || $2=="DROP") {print $1; exit}')
    if [ -n "$REJECT_LINE" ]; then
      sudo iptables -I INPUT "$REJECT_LINE" -m state --state NEW -p tcp --dport "$PORT" -j ACCEPT
    else
      sudo iptables -A INPUT -m state --state NEW -p tcp --dport "$PORT" -j ACCEPT
    fi
  fi
done
sudo netfilter-persistent save

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
fi

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 20 ]; then
  echo "==> Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Installing PM2..."
  sudo npm install -g pm2
fi

if ! command -v caddy >/dev/null 2>&1; then
  echo "==> Installing Caddy (automatic HTTPS + WebSockets)..."
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  sudo DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 update -y
  sudo DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 install -y caddy
fi

echo "==> Done! Node $(node -v), npm $(npm -v), PM2 $(pm2 -v), Caddy $(caddy version)"
