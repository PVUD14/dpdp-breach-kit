# Self-hosted shared records

The optional Node service stores incident backups and privacy workspaces for teams. Deploy it on an organisation-controlled HTTPS origin. Public practice and the static Breach Guide build continue to work independently. Staff download a single case or workspace, edit it locally in the existing app, then upload their revision.

## Configure and run

Use Node 22.13 or later, npm, a dedicated service account, and a filesystem that supports SQLite locking and hard links. Install and build the normal repository with `npm ci` and `npm run build`. Keep the database, certificates, keys and configuration outside any web-served directory. Restrict filesystem permissions to the service account. Initialise the parent data directory before starting.

The operator supplies a server certificate/key, a trusted client CA, and a unique client certificate for each person. Generate the storage key and a separate backup key with two independent runs of `openssl rand -hex 32`, saving each output to a protected key file. Obtain each client fingerprint with `openssl x509 -in client.pem -noout -fingerprint -sha256`. Manage key recovery, client certificate issuance, renewal and revocation within your organisation. Back up keys separately from data archives.

Sample `config.json`. All paths resolve relative to this file.

```json
{
  "host": "127.0.0.1",
  "port": 8443,
  "tlsCert": "server.pem",
  "tlsKey": "server.key",
  "clientCA": "client-ca.pem",
  "storageKey": "storage.hex",
  "database": "data/records.sqlite",
  "retentionDays": 365,
  "maxRecordBytes": 1000000,
  "principals": [
    {
      "fingerprint": "REPLACE_WITH_THE_SHA256_CLIENT_CERTIFICATE_FINGERPRINT",
      "actor": "privacy-lead",
      "tenant": "organisation-a",
      "role": "custodian"
    }
  ]
}
```

Run `npm run shared -- /private/path/config.json`. Import the client identity into the operator's browser and visit the configured HTTPS origin. The service terminates mutual TLS itself. Preserve the client TLS connection through any network routing. Set a retention period appropriate for the records and your approved policy. The default upload limit is 1 MB. Set maxRecordBytes to a reviewed larger limit if the team transfers large case backups. Restart after changing the certificate allowlist or roles.

## Roles and records

- Readers can list and download records and review the tenant's change history.
- Editors can also create shared records and save revisions.
- Custodians can also set retention deadlines, place or release a hold, and purge eligible expired records.

Every record has a generated ID and revision. Downloading returns both and a standard backup file. Preserve the revision reference with your checkout. An upload referencing a stale revision is rejected. Download the newer copy and reconcile the changes before resubmitting. Cross-tenant lookup uses the tenant assigned to the client certificate.

A hold freezes content changes and purge. A custodian records the authority reference when changing retention or hold state. Purge requires a matching revision, expiry and release of any hold. The service stores sealed record content with AES-256-GCM, binding tenant, record ID, revision and policy metadata. Change events record the actor, certificate fingerprint, time and reference, with encrypted bodies linked in sequence. The service verifies stored chains and live revisions when it opens the database. Opaque record references and storage indices remain visible to filesystem administrators. A privileged administrator able to replace the database with an old valid snapshot can roll it back. Use independent protected backups and external checkpoints to detect and recover from that scenario.

## Backup and recovery

Use `node --experimental-sqlite shared/backup.mjs backup records.sqlite snapshot.enc backup.hex` to take an encrypted, consistent snapshot. Run `node --experimental-sqlite shared/backup.mjs restore snapshot.enc restored.sqlite backup.hex storage.hex` to authenticate and verify it in a new database. Both commands require a fresh destination path. Point a separate test instance at the restored file, then check one record, its hold or expiry, and its change history before performing an operational cutover. Apply your retention policy to all backup copies and temporary local downloads. Practise recovery with your organisation's operators and keys before live use.

## Verification

`npm run test:shared` exercises two isolated tenants using temporary certificates issued for the test, real mutual-TLS requests, reader/editor/custodian permissions, concurrent updates, retention, holds, encrypted backup and restoration. It requires OpenSSL in PATH. Independent operational and production security review remain release tasks.
