# Operating the private DPDP service

Run this service on an organisation-managed private host. The reference units use Linux/systemd, a Node 22.13+ executable at `/usr/bin/node`, and filesystems supporting SQLite locks and hard links. The offline application remains available separately. Configure certificate identities and access policy according to [the shared service guide](../shared/README.md).

## Install and switch releases

1. Have an administrator install an exact Git commit into `/opt/dpdp/releases/<full-commit>`. Build it in a clean checkout with `npm ci`, `npm test` and `npm run build`. Check that `git rev-parse HEAD` matches the directory name. Keep the release directories read-only to service users. Install `ops/release.mjs` as the stable, administrator-owned `/opt/dpdp/release.mjs`.
2. Provision dedicated `dpdp` and `dpdp-probe` system accounts. Keep config and service keys under `/etc/dpdp`, persistent SQLite data under `/var/lib/dpdp`, and backup storage under `/var/backups/dpdp`. Set owner-only data/key permissions and grant each account access only to its configuration and credentials. For example, `/etc/dpdp/config.json` can refer to `/var/lib/dpdp/records.sqlite`. Use an organisation certificate covering the selected origin. Keep the mTLS connection intact through routing.
3. Select the build with `node /opt/dpdp/release.mjs select /opt/dpdp FULL_COMMIT`. Selection checks required build artifacts and atomically updates the active release file. Copy the five units in [systemd](systemd/) to the host's system-unit directory. Run `systemctl daemon-reload` and `systemctl enable --now dpdp.service dpdp-probe.timer dpdp-backup.timer` after configuring backups and probes. The service defaults to loopback; expose the approved private address through the service's host setting.
4. For an upgrade, pause writes and stop the service. Take a verified backup, record the previous release ID, select the candidate, and start the service. Exercise readiness, sign-in, one authorised record and an independent review on a rehearsal instance before reopening writes. Use the same steps to select a previously tested compatible release. The release pointer does not replace the database.
5. Rehearse older binaries against a restored copy before rollback. Release versions can differ in access rules, schema and accepted records. In particular, older writers can bypass newer visibility rules. Reverting to a pre-policy binary requires a separate, isolated recovery instance and restricted operator access. Preserve all writes made since the snapshot and reconcile them before any live switch.

## Health and operational alerts

Assign a dedicated certificate `monitoring: true` with a reader role in a separate, empty tenant. The authorised endpoints are `GET /ops/live` for the running process, `GET /ops/ready` for a SQLite read and `GET /ops/metrics` for aggregate requests, conflicts, server errors, aborted requests and responses taking at least one second. Counters cover the current minute and previous four minute buckets. They count authenticated workspace traffic, exclude probe calls, and reset on restart. TLS handshake failures need monitoring at the host.

Configure `/etc/dpdp/probe.json` for the probe account. Example thresholds are operational choices. The probe exits with status 1 for threshold exceedance, readiness failure or connection failure.

```json
{
  "origin": "https://dpdp.internal.example",
  "ca": "server-ca.pem",
  "cert": "monitor.pem",
  "key": "monitor.key",
  "maximum": {"errors": 0, "aborted": 3, "slow": 20, "conflicts": 30}
}
```

Run `systemctl start dpdp-probe.service` and inspect the result with `journalctl -u dpdp-probe.service`. Route failed units and missing probe/backup runs to the company's on-call channel using the existing monitoring agent. These units publish aggregate data to the private service journal. Configure destination, owner, access and retention there.

## Backup, recovery and key custody

Create `/etc/dpdp/backup.json`. The archive directory must already exist and be writable only by the service account and designated backup operators.

```json
{
  "database": "/var/lib/dpdp/records.sqlite",
  "archiveDirectory": "/var/backups/dpdp",
  "backupKey": "backup.hex",
  "storageKey": "storage.hex"
}
```

The timer runs daily at 02:00 UTC, with catch-up after host downtime. Run `systemctl start dpdp-backup.service` for an immediate backup. Each successful run takes a SQLite snapshot, encrypts it and restores it to a private temporary database. Restore verifies SQLite integrity, encrypted records and audit chains. Only a verified archive is linked into the archive directory. The journal receives its filename, SHA-256 and verification timestamp.

Copy the encrypted archive and its receipt to independently protected storage, and keep an independent, append-only copy of the expected receipts. Separately back up and version the keys, ACL configuration, client/server CA and service configuration. Apply company retention and holds to archive copies. Establish recovery-point and recovery-time targets and tune the schedule accordingly. A restored older snapshot can resurrect purged records or revoked access; reconcile retention and reapply the current access policy before admitting users.

For a recovery drill, use the restore command from [the backup guide](../shared/README.md#backup-and-recovery) with a fresh destination, recorded archive hash, and the corresponding backup and storage key versions. Start an isolated service against it. Verify a known revision, hold and audit history, the scope of a restricted reader, and a review receipt; record elapsed time and the latest recovered checkpoint. Rehearse with authorised operators before production.

Rotate TLS identities by issuing replacements, updating the access policy and revoking old fingerprints. Rotate the backup encryption key by switching to a new independently generated 32-byte key for future archives. Retain recoverable, separately protected historic key versions for each archive's retention period. The existing storage key authenticates every record and event. Replacing its file directly prevents opening the database. A storage-key change requires a controlled, tested re-encryption migration. Keep it under protected custody until such a migration is performed.
# Individual portal service

Install `dpdp-portal.service` only when enabling the individual-facing HTTPS origin. Create a separate `dpdp-portal` service account and keep its keys and configuration in `/etc/dpdp-portal/`, readable only by that account. Grant its staff-side service certificate access to the designated privacy workspace. The portal service account needs read access to the selected application release and no filesystem access to the shared database or storage keys. Restart both services after selecting a release. Portal configuration and identity mapping are described in [the portal guide](../docs/PORTAL.md).
