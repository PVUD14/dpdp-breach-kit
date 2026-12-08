#!/usr/bin/env bash
set -eu -o pipefail
fixture=$(mktemp -d)
pgbin=$(pg_config --bindir)
export LISTMONK_db__host=127.0.0.1 LISTMONK_db__port=35432 LISTMONK_db__user=pilot LISTMONK_db__database=postgres
export LISTMONK_db__ssl_mode=disable LISTMONK_app__address=127.0.0.1:19091
export LISTMONK_ADMIN_USER=pilotadmin
LISTMONK_db__password=$(openssl rand -hex 24)
LISTMONK_ADMIN_PASSWORD=$(openssl rand -hex 24)
export LISTMONK_db__password LISTMONK_ADMIN_PASSWORD
umask 077
printf '%s\n' "$LISTMONK_db__password" > "$fixture/pg-password"
"$pgbin/initdb" -D "$fixture/pg" -U pilot -A scram-sha-256 --pwfile="$fixture/pg-password" > /dev/null
"$pgbin/pg_ctl" -D "$fixture/pg" -l "$fixture/postgres.log" -o "-p 35432 -h 127.0.0.1 -k $fixture" -w start
cleanup() {
  if [[ -n "${app_pid:-}" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  "$pgbin/pg_ctl" -D "$fixture/pg" -m fast -w stop
  rm -rf -- "$fixture"
}
trap cleanup EXIT
curl -fsSL --retry 3 https://github.com/knadh/listmonk/releases/download/v6.2.0/listmonk_6.2.0_linux_amd64.tar.gz -o "$fixture/app.tar.gz"
echo "ce78c89d8aac0df3ffe0e110b008e7bb5dae13e6ad0c57b43aa7094971e8698e  $fixture/app.tar.gz" | sha256sum --check --status
tar -xzf "$fixture/app.tar.gz" -C "$fixture" listmonk
"$fixture/listmonk" --config '' --install --yes
"$fixture/listmonk" --config '' >"$fixture/app.log" 2>&1 &
app_pid=$!
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:19091/admin/login >/dev/null; then break; fi
  sleep 1
done
node scripts/listmonk-smoke/verify.mjs
