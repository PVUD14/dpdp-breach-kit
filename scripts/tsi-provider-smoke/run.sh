#!/usr/bin/env bash
# Run in a fresh Linux runner containing the pinned source, JDK 17+, Maven, Node 22 and Docker.
set -euo pipefail
provider="$(cd "${1:?Provide the checkout path for the pinned TSI provider}" && pwd)"
harness="$(cd "$(dirname "$0")" && pwd)"
test "$(git -C "$provider" rev-parse HEAD)" = '705321b6b075df747f0866f0361d313d9a3bb5b8'
cd "$provider"
# Compose supplies fixed container names. Refuse to touch an existing installation.
for name in tsi_dpdp_cms_db tsi_dpdp_cms_server; do
  if docker container inspect "$name" >/dev/null 2>&1; then echo "Use a fresh runner for this smoke test." >&2; exit 2; fi
done
export COMPOSE_PROJECT_NAME="tsi-smoke-$(openssl rand -hex 5)"
export IMAGE_NAME="$COMPOSE_PROJECT_NAME:local"
export POSTGRES_DB=tsi_cms POSTGRES_USER=tsi_admin
export APP_PORT_MAP=127.0.0.1:18080:8080 DB_PORT_MAP=127.0.0.1:15432:5432
export TSI_DPDP_CMS_ENV=local
export POSTGRES_PASSWD="$(openssl rand -hex 24)" DB_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export JWT_SECRET="$(openssl rand -hex 32)" TSI_LOOKUP_SALT="$(openssl rand -hex 32)"
export TSI_API_KEY="$(cat /proc/sys/kernel/random/uuid)" TSI_API_SECRET="$(openssl rand -hex 24)"
for key in "$TSI_API_SECRET" "$TSI_API_KEY" "$JWT_SECRET" "$POSTGRES_PASSWD" "$DB_ENCRYPTION_KEY" "$TSI_LOOKUP_SALT"; do
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then echo "::add-mask::$key"; fi
done
mvn -B -q -DskipTests package
docker build --quiet --tag "$IMAGE_NAME" .
trap 'docker compose down --volumes --remove-orphans >/dev/null; docker image rm "$IMAGE_NAME" >/dev/null' EXIT
docker compose up --detach --pull missing
ready=false
for _ in {1..60}; do
  if curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:18080/console/setup/init.html; then ready=true; break; fi
  sleep 2
done
if [[ "$ready" != true ]]; then docker compose ps; echo "TSI did not start." >&2; exit 1; fi
# Mirrors ConsentCaptureDbTest's minimal published two-purpose policy. All rows live in the test volume.
docker compose exec -T postgres_db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
  -v key="$TSI_API_KEY" -v secret="$TSI_API_SECRET" <<'SQL'
BEGIN;
INSERT INTO fiduciaries(id,name,primary_domain)
  VALUES ('bd7dc02b-a9b5-4631-b6c4-a36dc0f40c30','Synthetic fiduciary','example.test');
INSERT INTO apps(id,fiduciary_id,name)
  VALUES ('4eb06459-fef6-4695-9643-0df4c3346ad2','bd7dc02b-a9b5-4631-b6c4-a36dc0f40c30','Synthetic application');
INSERT INTO api_keys(id,key_value,fiduciary_id,app_id,status,permissions)
  VALUES (:'key',crypt(:'secret',gen_salt('bf',12)),'bd7dc02b-a9b5-4631-b6c4-a36dc0f40c30','4eb06459-fef6-4695-9643-0df4c3346ad2','ACTIVE','["READ","WRITE"]'::jsonb);
INSERT INTO consent_policies(id,version,fiduciary_id,effective_date,status,jurisdiction,policy_content,created_at,last_updated_at)
  VALUES ('policy7','1','bd7dc02b-a9b5-4631-b6c4-a36dc0f40c30',NOW() - interval '1 day','ACTIVE','IN',
    '{"en":{"data_processing_purposes":[{"id":"p1","retention_start_event":"COLLECTION","retention_duration_value":1,"retention_duration_unit":"YEARS"},{"id":"p2","retention_start_event":"COLLECTION","retention_duration_value":1,"retention_duration_unit":"YEARS"}]}}'::jsonb,NOW(),NOW());
COMMIT;
SQL
node "$harness/verify.mjs"
