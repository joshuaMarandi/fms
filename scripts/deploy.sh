#!/usr/bin/env bash
# Update the running app from GitHub. Run on the server from the app folder, as the site user:
#   bash scripts/deploy.sh
# Pulls main, installs dependencies (only when they changed), builds into a second folder while the
# site keeps running from the first, then reloads the app copies one at a time: no downtime.
#   FMS_RESTART=1 bash scripts/deploy.sh   stops and starts everything instead (after changing PORT)
set -euo pipefail

main() {
  cd "$(dirname "$0")/.."

  # Run as the user that owns the app folder (the CloudPanel site user), never as root.
  local owner
  owner="$(stat -c '%U' .)"
  if [ "$(id -un)" != "$owner" ]; then
    echo "Run this as the site user '$owner', not '$(id -un)':" >&2
    echo "  su - $owner -c 'cd $(pwd) && bash scripts/deploy.sh'" >&2
    exit 1
  fi

  if [ ! -f .env.local ] && [ ! -f .env ]; then
    echo "Missing .env.local. Copy .env.example to .env.local and fill it in first." >&2
    exit 1
  fi

  echo "==> Pulling latest code"
  git fetch --prune origin
  git reset --hard origin/main

  # Reinstalling removes node_modules under the running app, so only when the packages changed.
  local lock_hash
  lock_hash="$(sha256sum package-lock.json | cut -d' ' -f1)"
  if [ ! -d node_modules ] || [ "$(cat .deploy-lock-hash 2>/dev/null || true)" != "$lock_hash" ]; then
    echo "==> Installing dependencies"
    npm ci --no-audit --no-fund
    echo "$lock_hash" > .deploy-lock-hash
  else
    echo "==> Dependencies unchanged"
  fi

  if ! command -v pm2 >/dev/null 2>&1; then
    echo "==> Installing PM2 for $(id -un)"
    npm install -g pm2 --no-audit --no-fund
  fi

  # Build into the folder not in use; the running app keeps serving from the other one.
  local active next
  active="$(cat .deploy-active 2>/dev/null || echo .next)"
  next=".next-a"
  [ "$active" = ".next-a" ] && next=".next-b"
  echo "==> Building into $next (running from $active)"
  rm -rf "$next"
  NEXT_DIST_DIR="$next" NODE_OPTIONS="--max-old-space-size=3072" npm run build
  echo "$next" > .deploy-active

  # The running mode: a first deploy (or FMS_RESTART=1) starts everything afresh; afterwards each
  # copy is replaced in turn (cluster reload).
  local mode
  mode="$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s).find(p=>p.name==="fms");console.log(a?a.pm2_env.exec_mode:"none")}catch{console.log("none")}})')"
  if [ "${FMS_RESTART:-0}" = "1" ] || [ "$mode" != "cluster_mode" ]; then
    echo "==> Starting (was: $mode)"
    pm2 delete fms >/dev/null 2>&1 || true
    pm2 start ecosystem.config.cjs
  else
    echo "==> Reloading one copy at a time"
    pm2 reload ecosystem.config.cjs --update-env
    pm2 scale fms "$(node -e 'console.log(require("./ecosystem.config.cjs").apps[0].instances)')" >/dev/null || true
  fi
  pm2 save

  # The new version answers.
  local port
  port="$(node -e 'console.log(require("./ecosystem.config.cjs").apps[0].env.PORT)')"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/api/version" >/dev/null 2>&1; then
      # The single build folder of the old setup is no longer used once both copies moved on.
      if [ "$active" != ".next" ] && [ -d .next ]; then rm -rf .next; fi
      echo "==> Done. $(git log --oneline -1) — $(pm2 jlist | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).filter(p=>p.name==="fms"&&p.pm2_env.status==="online").length+" copies online"))')"
      return 0
    fi
    sleep 2
  done
  echo "The app did not answer on port $port. See: pm2 logs fms --lines 100" >&2
  exit 1
}

# Read the whole script before running it (git reset above may replace this file).
main "$@"
exit
